import { afterEach, describe, expect, it, vi } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('expo-sqlite');
  vi.doUnmock('expo-media-library');
  vi.doUnmock('expo-sharing');
  vi.doUnmock('expo-file-system');
});

describe('Expo 原生桥接回归测试（SQLite / Notes FS / Media / Sharing）', () => {
  it('createExpoSqliteDriver 执行 PRAGMA、串行化 BEGIN IMMEDIATE / SAVEPOINT，并在原生打开失败时重置并抛错', async () => {
    const calls: string[] = [];
    let shouldFailOpen = true;
    let releaseFirstQuery: () => void = () => {};
    const firstQueryStarted = new Promise<void>((resolve) => {
      releaseFirstQuery = resolve;
    });
    let allowFirstQueryFinish: () => void = () => {};
    const firstQueryGate = new Promise<void>((resolve) => {
      allowFirstQueryFinish = resolve;
    });

    const fakeNativeDb = {
      async execAsync(sql: string) {
        calls.push(`exec:${sql}`);
        if (sql === 'PRAGMA journal_mode = WAL;') {
          throw new Error('WAL unsupported');
        }
      },
      async runAsync(sql: string) {
        calls.push(`run:${sql}`);
        if (sql === 'SELECT SLOW') {
          releaseFirstQuery();
          await firstQueryGate;
        }
        return { changes: 1, lastInsertRowId: 1 };
      },
      async getFirstAsync<T>() {
        calls.push('getFirst');
        return null as T | null;
      },
      async getAllAsync<T>() {
        calls.push('getAll');
        return [] as T[];
      },
      async withTransactionAsync(task: () => Promise<void>) {
        await task();
      },
      async closeAsync() {
        calls.push('close');
      },
    };

    vi.doMock('expo-sqlite', () => ({
      async openDatabaseAsync() {
        if (shouldFailOpen) {
          throw new Error('disk full');
        }
        return fakeNativeDb;
      },
    }));

    const { createExpoSqliteDriver } = await import('../sqliteDriver');
    const driver = createExpoSqliteDriver('native_test.db');

    // 打开失败必须向上抛出，不能静默回退内存库
    await expect(driver.execAsync('SELECT 1')).rejects.toThrow('disk full');
    expect(driver.backendKind).toBe('memory');

    // resolvedPromise 已重置，再次调用可成功打开并执行 PRAGMA
    shouldFailOpen = false;
    await driver.execAsync('SELECT 1');
    expect(driver.backendKind).toBe('expo-sqlite');
    expect(calls.slice(0, 3)).toEqual([
      'exec:PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;',
      'exec:PRAGMA journal_mode = WAL;',
      'exec:SELECT 1',
    ]);

    calls.length = 0;
    await driver.withTransactionAsync(async (tx) => {
      await tx.runAsync('INSERT OUTER');
      await expect(
        tx.withTransactionAsync(async (innerTx) => {
          await innerTx.runAsync('INSERT INNER');
          throw new Error('inner rollback');
        }),
      ).rejects.toThrow('inner rollback');
    });
    expect(calls).toEqual([
      'exec:BEGIN IMMEDIATE',
      'run:INSERT OUTER',
      'exec:SAVEPOINT "sp_1"',
      'run:INSERT INNER',
      'exec:ROLLBACK TO SAVEPOINT "sp_1"',
      'exec:RELEASE SAVEPOINT "sp_1"',
      'exec:COMMIT',
    ]);

    // 两个独立并发事务严格串行：txA 失败回滚时绝不卷入或吞掉 txB 的提交
    calls.length = 0;
    let notifyTxAEntered: () => void = () => {};
    const txAEntered = new Promise<void>((resolve) => {
      notifyTxAEntered = resolve;
    });
    let releaseTxA: () => void = () => {};
    const txAGate = new Promise<void>((resolve) => {
      releaseTxA = resolve;
    });
    const txA = driver
      .withTransactionAsync(async (tx) => {
        await tx.runAsync('INSERT A');
        notifyTxAEntered();
        await txAGate;
        throw new Error('txA rollback');
      })
      .catch((err: unknown) => (err instanceof Error ? err.message : String(err)));

    await txAEntered;
    const txB = driver.withTransactionAsync(async (tx) => {
      await tx.runAsync('INSERT B');
    });
    await Promise.resolve();
    expect(calls).toEqual(['exec:BEGIN IMMEDIATE', 'run:INSERT A']);
    releaseTxA();
    expect(await txA).toBe('txA rollback');
    await txB;
    expect(calls).toEqual([
      'exec:BEGIN IMMEDIATE',
      'run:INSERT A',
      'exec:ROLLBACK',
      'exec:BEGIN IMMEDIATE',
      'run:INSERT B',
      'exec:COMMIT',
    ]);

    // 独立查询与事务开始之间严格串行
    calls.length = 0;
    const slowRun = driver.runAsync('SELECT SLOW');
    await firstQueryStarted;
    const txPromise = driver.withTransactionAsync(async (tx) => {
      await tx.runAsync('INSERT AFTER');
    });
    await Promise.resolve();
    expect(calls).toEqual(['run:SELECT SLOW']);
    allowFirstQueryFinish();
    await Promise.all([slowRun, txPromise]);
    expect(calls).toEqual([
      'run:SELECT SLOW',
      'exec:BEGIN IMMEDIATE',
      'run:INSERT AFTER',
      'exec:COMMIT',
    ]);

    await driver.closeAsync();
    expect(driver.backendKind).toBe('memory');

    // closeAsync 必须等待队列中事务完成后再关闭底层连接
    calls.length = 0;
    let notifyTxEntered: () => void = () => {};
    const txEntered = new Promise<void>((resolve) => {
      notifyTxEntered = resolve;
    });
    let releaseTx: () => void = () => {};
    const txGate = new Promise<void>((resolve) => {
      releaseTx = resolve;
    });
    const inFlightTx = driver.withTransactionAsync(async (tx) => {
      await tx.runAsync('INSERT DRAIN');
      notifyTxEntered();
      await txGate;
    });
    await txEntered;
    const closePromise = driver.closeAsync();
    await Promise.resolve();
    expect(calls).not.toContain('close');
    releaseTx();
    await Promise.all([inFlightTx, closePromise]);
    const commitIdx = calls.indexOf('exec:COMMIT');
    const closeIdx = calls.indexOf('close');
    expect(commitIdx).toBeGreaterThan(-1);
    expect(closeIdx).toBeGreaterThan(commitIdx);
  });

  it('savePosterToAlbum 在 iOS addOnly 下 asset.getUri() 抛错时仍返回 ok: true 并回退 asset.id 或占位 URI', async () => {
    let returnedAsset: { id?: string; getUri?: () => Promise<string> } = {
      id: 'ph://ios-asset-99',
      async getUri() {
        throw new Error('addOnly permission cannot read URI');
      },
    };
    vi.doMock('expo-media-library', () => ({
      requestPermissionsAsync: async () => ({ granted: true }),
      Asset: {
        create: async () => returnedAsset,
      },
    }));
    const { createInMemorySqlDriver } = await import('../sqliteDriver');
    const { createSqlitePlatformAdapter } = await import('../sqlitePlatformAdapter');
    const adapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });

    const withIdFallback = await adapter.media.savePosterToAlbum(
      'file:///cache/p.png',
      'summary.png',
    );
    expect(withIdFallback.ok).toBe(true);
    expect(withIdFallback.assetUri).toBe('ph://ios-asset-99');

    returnedAsset = {
      async getUri() {
        throw new Error('scoped storage denied');
      },
    };
    const withPlaceholderFallback = await adapter.media.savePosterToAlbum(
      'file:///cache/p.png',
      'summary.png',
    );
    expect(withPlaceholderFallback.ok).toBe(true);
    expect(withPlaceholderFallback.assetUri).toBe('photos://qingzhu/summary.png');
  });

  it('notesFilesystem 在 Expo Web 存根 Directory("") 下平稳回退内存后端，且不二次解码 entry.name 中的 %20', async () => {
    // 1. Expo Web 空 URI 存根平稳回退内存后端，不抛异常
    class StubDirectory {
      uri: string;
      constructor(uri = '') {
        this.uri = uri;
      }
    }
    class StubFile {
      uri = '';
    }
    vi.doMock('expo-file-system', () => ({
      Paths: { document: new StubDirectory('') },
      Directory: StubDirectory,
      File: StubFile,
    }));

    const { createNotesFilesystem: createWebNotesFs } = await import('../notesFilesystem');
    const webFs = createWebNotesFs({ anchorDate: MOBILE_ANCHOR_DATE });
    await webFs.writeNote('Web回退.md', '# Web 回退测试');
    expect((await webFs.readNote('Web回退.md'))?.content).toBe('# Web 回退测试');

    // 2. entry.name 含字面 `%20` 时不做二次解码；缺失 entry.name 时从 URI 单次解码
    vi.resetModules();
    class PercentMockFile {
      uri: string;
      name: string;
      exists = true;
      lastModified = Date.parse(`${MOBILE_ANCHOR_DATE}T08:00:00.000Z`);
      constructor(name: string, uri: string) {
        this.name = name;
        this.uri = uri;
      }
      async text() {
        return '# pct';
      }
      create() {}
      async write() {}
      delete() {}
    }
    class PercentMockDirectory {
      uri: string;
      name: string;
      exists = true;
      private readonly entries: Array<PercentMockDirectory | PercentMockFile>;
      constructor(...parts: Array<string | PercentMockDirectory>) {
        const last = parts[parts.length - 1];
        this.name = typeof last === 'string' ? last : last.name;
        this.uri = `file:///var/mobile/docs/${this.name}`;
        this.entries = [];
        if (this.name === 'qingzhu-notes') {
          this.entries.push(
            new PercentMockFile(
              '报告%20v1.md',
              'file:///var/mobile/docs/qingzhu-notes/%E6%8A%A5%E5%91%8A%2520v1.md',
            ),
            new PercentMockFile(
              '',
              'file:///var/mobile/docs/qingzhu-notes/%E5%9B%9E%E9%80%80%2520v2.md',
            ),
          );
        }
      }
      create() {}
      list() {
        return this.entries;
      }
    }
    vi.doMock('expo-file-system', () => ({
      Paths: { document: new PercentMockDirectory('Documents') },
      Directory: PercentMockDirectory,
      File: PercentMockFile,
    }));

    const { createNotesFilesystem: createPercentNotesFs } = await import('../notesFilesystem');
    const percentFs = createPercentNotesFs({ anchorDate: MOBILE_ANCHOR_DATE });
    const tree = await percentFs.listTree();
    expect(tree.map((n) => n.path)).toEqual(['报告%20v1.md', '回退%20v2.md']);
  });

  it('savePosterToAlbum 在 expo-media-library 缺少 SDK 58 API 时返回 ok: false', async () => {
    vi.doMock('expo-media-library', () => ({
      requestPermissionsAsync: undefined,
      Asset: undefined,
    }));
    const { createInMemorySqlDriver } = await import('../sqliteDriver');
    const { createSqlitePlatformAdapter } = await import('../sqlitePlatformAdapter');
    const adapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    const res = await adapter.media.savePosterToAlbum('file:///cache/p.png', 'p.png');
    expect(res.ok).toBe(false);
    expect(res.message).toBe('当前系统不支持保存长图到相册。');
  });

  it('savePosterToAlbum 使用 Expo SDK 58 Asset.create API 并在拒权/异常时返回 ok: false；shareFile 在不可用或异常时返回 ok: false', async () => {
    let granted = true;
    let throwCreate = false;
    let sharingAvailable = true;
    let throwShare = false;
    const requestPermissionsAsync = vi.fn(async () => ({ granted }));
    const createAsset = vi.fn(async (_uri: string) => {
      if (throwCreate) throw new Error('storage error');
      return {
        async getUri() {
          return 'content://media/external/images/42';
        },
      };
    });

    vi.doMock('expo-media-library', () => ({
      requestPermissionsAsync,
      Asset: { create: createAsset },
    }));
    vi.doMock('expo-sharing', () => ({
      async isAvailableAsync() {
        return sharingAvailable;
      },
      async shareAsync() {
        if (throwShare) throw new Error('share canceled');
      },
    }));

    const { createInMemorySqlDriver } = await import('../sqliteDriver');
    const { createSqlitePlatformAdapter } = await import('../sqlitePlatformAdapter');
    const adapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });

    const saved = await adapter.media.savePosterToAlbum('file:///cache/p.png', 'p.png');
    expect(requestPermissionsAsync).toHaveBeenCalledWith(true, ['photo']);
    expect(saved.ok).toBe(true);
    expect(saved.assetUri).toBe('content://media/external/images/42');

    granted = false;
    const denied = await adapter.media.savePosterToAlbum('file:///cache/p.png', 'p.png');
    expect(denied.ok).toBe(false);

    granted = true;
    throwCreate = true;
    const createFailed = await adapter.media.savePosterToAlbum('file:///cache/p.png', 'p.png');
    expect(createFailed.ok).toBe(false);
    expect(createFailed.message).toContain('storage error');

    sharingAvailable = false;
    expect((await adapter.media.shareFile('file:///cache/p.png', '总结')).ok).toBe(false);

    sharingAvailable = true;
    throwShare = true;
    const shareFailed = await adapter.media.shareFile('file:///cache/p.png', '总结');
    expect(shareFailed.ok).toBe(false);
    expect(shareFailed.message).toContain('share canceled');
  });

  it('notesFilesystem 在 iOS /private/var 与 /var URI 不一致时仍能按目录段列出文件，并在原生初始化抛错时重置而不静默回退内存', async () => {
    let failRootCreate = true;

    class MockFile {
      uri: string;
      name: string;
      exists = true;
      lastModified = Date.parse(`${MOBILE_ANCHOR_DATE}T08:00:00.000Z`);
      constructor(...parts: Array<string | MockDirectory | MockFile>) {
        const last = parts[parts.length - 1];
        this.name = typeof last === 'string' ? last : last.name;
        this.uri = `file:///private/var/mobile/docs/${this.name}`;
      }
      async text() {
        return '# iOS 笔记';
      }
      create() {
        this.exists = true;
      }
      async write() {}
      delete() {}
    }

    class MockDirectory {
      uri: string;
      name: string;
      exists = true;
      private readonly entries: Array<MockDirectory | MockFile>;
      constructor(...parts: Array<string | MockDirectory>) {
        const last = parts[parts.length - 1];
        this.name = typeof last === 'string' ? last : last.name;
        // 故意返回不含 /private 的前缀以复现 iOS 路径不一致
        this.uri = `file:///var/mobile/docs/${this.name}`;
        this.entries = [];
        if (this.name === 'qingzhu-notes' && !failRootCreate) {
          const sub = new MockDirectory('学业');
          sub.push(new MockFile('期末复习.md'));
          this.push(sub);
        }
      }
      create() {
        if (failRootCreate) {
          throw new Error('permission denied');
        }
        this.exists = true;
      }
      list() {
        return this.entries;
      }
      push(entry: MockDirectory | MockFile) {
        this.entries.push(entry);
      }
    }

    vi.doMock('expo-file-system', () => {
      const rootDoc = new MockDirectory('Documents');
      return {
        Paths: { document: rootDoc },
        Directory: MockDirectory,
        File: MockFile,
      };
    });

    const { createNotesFilesystem } = await import('../notesFilesystem');
    const fs = createNotesFilesystem({ anchorDate: MOBILE_ANCHOR_DATE });

    await expect(fs.listTree()).rejects.toThrow('permission denied');

    failRootCreate = false;
    const tree = await fs.listTree();
    expect(tree).toEqual([
      {
        path: '学业',
        name: '学业',
        type: 'directory',
        children: [
          {
            path: '学业/期末复习.md',
            name: '期末复习',
            type: 'file',
            updatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
          },
        ],
      },
    ]);
  });

  it('R3-S02: PRAGMA 失败时关闭已打开句柄，且 closeAsync 与并发 reopen 严格串行并吞掉进行中打开异常', async () => {
    const events: string[] = [];
    let openCount = 0;
    let notifyOpen3Started: () => void = () => {};
    let open3Started = new Promise<void>((resolve) => {
      notifyOpen3Started = resolve;
    });
    let releaseFirstOpen: () => void = () => {};
    let rejectFirstOpen: (err: Error) => void = () => {};
    let releaseFirstClose: () => void = () => {};

    const createHandle = (id: number, failPragma: boolean, holdClose = false) => ({
      async execAsync(sql: string) {
        events.push(`exec#${id}:${sql}`);
        if (failPragma && sql.includes('PRAGMA foreign_keys')) {
          throw new Error('pragma failed');
        }
      },
      async runAsync() {
        return { changes: 0, lastInsertRowId: 0 };
      },
      async getFirstAsync<T>() {
        return null as T | null;
      },
      async getAllAsync<T>() {
        return [] as T[];
      },
      async withTransactionAsync(task: () => Promise<void>) {
        await task();
      },
      async closeAsync() {
        events.push(`close-start#${id}`);
        if (holdClose) {
          await new Promise<void>((resolve) => {
            releaseFirstClose = resolve;
          });
        }
        events.push(`close-end#${id}`);
      },
    });

    vi.doMock('expo-sqlite', () => ({
      openDatabaseAsync: async () => {
        openCount += 1;
        const id = openCount;
        events.push(`open-start#${id}`);
        if (id === 1) {
          // 首次打开成功后在 PRAGMA 阶段失败，必须关闭句柄
          return createHandle(id, true);
        }
        if (id === 2) {
          return createHandle(id, false, true);
        }
        if (id === 3) {
          // 第三次打开挂起，测试并发 closeAsync 与 reopen
          const gate = new Promise<void>((resolve, reject) => {
            releaseFirstOpen = resolve;
            rejectFirstOpen = reject;
          });
          notifyOpen3Started();
          await gate;
          return createHandle(id, false);
        }
        return createHandle(id, false);
      },
    }));

    const { createExpoSqliteDriver } = await import('../sqliteDriver');
    const driver = createExpoSqliteDriver('r3_s02.db');

    // 1. PRAGMA 失败必须关闭已打开句柄并保持 memory 状态
    await expect(driver.execAsync('SELECT 1')).rejects.toThrow('pragma failed');
    expect(driver.backendKind).toBe('memory');
    expect(events).toContain('close-end#1');

    // 2. 第二次打开成功，closeAsync 挂起期间发起第三次打开，第三次打开必须等 close#2 完成后才开始
    events.length = 0;
    await driver.execAsync('SELECT 2');
    expect(driver.backendKind).toBe('expo-sqlite');

    const close2a = driver.closeAsync();
    const close2b = driver.closeAsync();
    expect(close2b).toBe(close2a);
    await Promise.resolve();
    const reopen3 = driver.execAsync('SELECT 3');
    await Promise.resolve();
    expect(events.filter((e) => e === 'open-start#3')).toHaveLength(0);

    releaseFirstClose();
    await close2a;
    await open3Started;
    releaseFirstOpen();
    await reopen3;
    expect(events.indexOf('close-end#2')).toBeGreaterThan(-1);
    expect(events.indexOf('open-start#3')).toBeGreaterThan(events.indexOf('close-end#2'));
    expect(driver.backendKind).toBe('expo-sqlite');

    // 3. 在 open 挂起且随后失败时调用 closeAsync，closeAsync 吞掉打开异常并平稳结束；新打开不受旧失败影响
    await driver.closeAsync();
    expect(driver.backendKind).toBe('memory');

    events.length = 0;
    open3Started = new Promise<void>((resolve) => {
      notifyOpen3Started = resolve;
    });
    openCount = 2; // 下一次变成 id=3（可控挂起）
    const pendingExec = driver.execAsync('SELECT HANG').catch((err: unknown) =>
      err instanceof Error ? err.message : String(err),
    );
    await open3Started;
    const closeWhileOpening = driver.closeAsync();
    const reopen4 = driver.execAsync('SELECT 4');
    rejectFirstOpen(new Error('open aborted'));

    expect(await pendingExec).toBe('open aborted');
    await expect(closeWhileOpening).resolves.toBeUndefined();
    await reopen4;
    expect(driver.backendKind).toBe('expo-sqlite');
    expect(events.indexOf('open-start#4')).toBeGreaterThan(-1);
  });
});
