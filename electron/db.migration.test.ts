// @vitest-environment node
// electron/db.migration.test.ts —— S2 首启迁移测试（临时目录真实库文件）
// （docs/plans/2026-10-18-storage-sqlite-migration-plan.md §5.3 / §8.2 步骤 4）
//
// 覆盖七组用例：happy path / 幂等跳过 / 解析失败回滚 / 校验失败回滚 /
// setupDB fallback / 全新安装种子 / 稳态损坏。
// 除 codec 注入用 vi.mock 包装（默认直通 actual）外，全部走真实文件 + 真实 better-sqlite3。
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import {
  ARRAY_COLLECTIONS,
  COLLECTION_EXTRACTORS,
  DB_COLLECTIONS,
  V2_ENTITY_TABLE_NAMES,
  V2_FTS_SHADOW_PREFIXES,
  V2_FTS_TABLE_NAMES,
} from './storage/schema';
import {
  deduplicateEntityCollections,
  encodeEntityRows,
} from './storage/collectionCodec';
import { countCollections, migrateJsonToSqlite, verifyMigration } from './storage/jsonMigrator';
import { SqliteStore } from './storage/sqliteStore';

/* ------------------------------------------------------------------ */
/* codec 包装缝：仅在 injectExtraHabitRow 打开时向 habits 实体表多注入一行  */
/* （默认直通 actual，对其余用例透明）                                    */
/* ------------------------------------------------------------------ */

const codecState = vi.hoisted(() => ({ injectExtraHabitRow: false }));

vi.mock('./storage/collectionCodec', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./storage/collectionCodec')>();
  return {
    ...actual,
    encodeEntityRows: (
      collection: Parameters<typeof actual.encodeEntityRows>[0],
      records: Parameters<typeof actual.encodeEntityRows>[1],
    ) => {
      const rows = actual.encodeEntityRows(collection, records);
      if (codecState.injectExtraHabitRow && collection === 'habits' && rows.length > 0) {
        // ext_id 与既有行不同，避开唯一部分索引，确保多出一行由「读回比对」捕获
        rows.push({
          ext_id: 'injected-extra-row',
          date: null,
          status: null,
          type: null,
          payload: rows[0]!.payload,
        });
      }
      return rows;
    },
  };
});

/* ------------------------------------------------------------------ */
/* electron mock：仅供 setupDB 组（分支选择）使用；与 db.handlers.test.ts 同构 */
/* ------------------------------------------------------------------ */

const handlers = new Map<string, (...args: any[]) => Promise<any>>();
const browserWindowInstances: any[] = [];

const ipcMainMock = {
  handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
    handlers.set(channel, handler);
  }),
};

class BrowserWindowMock {
  static getAllWindows = vi.fn(() => browserWindowInstances);

  webContents = { send: vi.fn() };
  isDestroyed = vi.fn(() => false);

  constructor() {
    browserWindowInstances.push(this);
  }
}

let currentUserData = '';

const appMock = {
  getPath: vi.fn((name: string) =>
    name === 'userData' ? currentUserData : path.dirname(currentUserData),
  ),
  getVersion: vi.fn(() => '0.0.0-test'),
};

vi.mock('electron', () => ({
  app: appMock,
  BrowserWindow: BrowserWindowMock,
  ipcMain: ipcMainMock,
}));

/* ------------------------------------------------------------------ */
/* 临时目录管理                                                         */
/* ------------------------------------------------------------------ */

const tempDirs: string[] = [];

const makeTempDir = (prefix = 'lm-db-migration-'): string => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows 下句柄可能延迟释放，清理失败不作为测试失败依据
    }
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  // 清掉单测内注册的 doMock（如 setupDB fallback 组的 jsonMigrator mock）
  vi.doUnmock('./storage/jsonMigrator');
  handlers.clear();
  browserWindowInstances.length = 0;
  currentUserData = '';
  codecState.injectExtraHabitRow = false;
});

/* ------------------------------------------------------------------ */
/* 夹具：模拟真实存量形状的 db.json（24 键，缺席 taskOccurrences / aiMemoryCards） */
/* ------------------------------------------------------------------ */

const ISO = '2026-10-18T08:00:00.000Z';

const buildSourceData = (): Record<string, unknown> => {
  const contentByCollection: Record<string, unknown[]> = {
    tasks: [
      {
        id: 'task-1',
        title: '写周报',
        status: 'todo',
        planDate: '2026-10-18',
        dateMode: 'single',
        quadrant: 'q2',
        createdAt: ISO,
        updatedAt: ISO,
      },
      {
        id: 'task-2',
        title: '复习英语',
        status: 'completed',
        planDate: '2026-10-17',
        dateMode: 'recurring',
        createdAt: ISO,
        updatedAt: ISO,
      },
    ],
    habits: [
      {
        id: '1',
        title: '早起',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        timeOfDay: 'morning',
        icon: 'Sun',
        color: '#f59e0b',
        archived: false,
        createdAt: ISO,
        updatedAt: ISO,
        deletedAt: null,
      },
    ],
    focusLogs: [
      { id: 'focus-1', taskId: 'task-1', date: '2026-10-18', duration: 30, tag: '写作', createdAt: ISO },
    ],
    countdowns: [
      { id: 'cd-1', title: '考研初试', targetDate: '2026-12-19', category: '考试', createdAt: ISO },
    ],
    dietRecords: [
      {
        id: 'diet-1',
        date: '2026-10-18',
        time: '12:00',
        type: 'lunch',
        name: '番茄炒蛋',
        createdAt: ISO,
        updatedAt: ISO,
      },
    ],
    weeklyReviews: [
      {
        id: 'wr-1',
        startDate: '2026-10-12',
        endDate: '2026-10-18',
        content: '本周完成迁移切片 S2。',
        createdAt: ISO,
        updatedAt: ISO,
      },
    ],
    aiChatSessions: [
      {
        id: 'session-1',
        title: '周报助手',
        source: 'ai-assistant',
        activeDate: '2026-10-18',
        createdAt: ISO,
        updatedAt: ISO,
      },
    ],
  };

  const data: Record<string, unknown> = {};
  for (const collection of DB_COLLECTIONS) {
    if (collection === 'taskOccurrences' || collection === 'aiMemoryCards') continue;
    if (collection === 'journals') {
      data.journals = {
        '2026-10-17': { date: '2026-10-17', lifeLog: '完成 S1 存储层切片。', updatedAt: ISO },
        '2026-10-18': {
          date: '2026-10-18',
          lifeLog: '中文 "引号" 与换行\n以及 emoji 😀 保真。',
          updatedAt: ISO,
        },
      };
      continue;
    }
    if (collection === 'settings') {
      data.settings = {
        general: { username: '小付', theme: 'emerald' },
        focus: { defaultDuration: 25 },
        interface: { closeAction: 'ask' },
      };
      continue;
    }
    data[collection] = contentByCollection[collection] ?? [];
  }
  return data;
};

const md5OfBuffer = (buffer: Buffer): string => createHash('md5').update(buffer).digest('hex');

const listBackups = (dir: string): string[] =>
  readdirSync(dir).filter(
    (file) => file.startsWith('db.json.pre-sqlite-') && !file.endsWith('.md5'),
  );

const closeIfPossible = (store: unknown): void => {
  const candidate = store as { close?: () => void };
  if (candidate && typeof candidate.close === 'function') {
    candidate.close();
  }
};

interface CountRow {
  n: number;
}

const countTable = (db: Database.Database, table: string): number =>
  (db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as CountRow).n;

/* ------------------------------------------------------------------ */
/* 一至四：migrateJsonToSqlite 八步流程                                  */
/* ------------------------------------------------------------------ */

describe('migrateJsonToSqlite 八步迁移流程', () => {
  it('happy path：迁移成功、备份与 meta 记录在位、26 表计数正确、原 db.json 删除且唯一备份在位', async () => {
    const dir = makeTempDir();
    const jsonPath = path.join(dir, 'db.json');
    const sqlitePath = path.join(dir, 'lifemanager.db');
    const source = buildSourceData();
    writeFileSync(jsonPath, JSON.stringify(source, null, 2), 'utf8');

    const store = await migrateJsonToSqlite(jsonPath, sqlitePath, { appVersion: '9.9.9-test' });
    try {
      // 内存快照与源逐集合一致
      expect(() => verifyMigration(source, store)).not.toThrow();
      expect(store.data.tasks.map((task) => (task as { id: string }).id)).toEqual(['task-1', 'task-2']);

      // 步骤 3：备份 + 同名 .md5 在位，且各只有一份（单一备份设计）
      const backups = listBackups(dir);
      expect(backups).toHaveLength(1);
      const backupName = backups[0]!;
      const backupBuffer = readFileSync(path.join(dir, backupName));
      expect(JSON.parse(backupBuffer.toString('utf8'))).toEqual(source);
      const backupMd5 = md5OfBuffer(backupBuffer);
      expect(readdirSync(dir).filter((file) => file.endsWith('.md5'))).toEqual([`${backupName}.md5`]);
      expect(readFileSync(path.join(dir, `${backupName}.md5`), 'utf8')).toBe(`${backupMd5}  ${backupName}`);

      // 步骤 7：原 db.json 已删除，唯一备份即上面那份
      expect(existsSync(jsonPath)).toBe(false);

      // 步骤 1/6：meta 中 schema_version 与 migration_from_json 完整
      const probe = new Database(sqlitePath, { readonly: true });
      expect(probe.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get()).toBeTruthy();
      const migrationRow = probe
        .prepare(`SELECT value FROM meta WHERE key = 'migration_from_json'`)
        .get() as { value: string } | undefined;
      expect(migrationRow).toBeTruthy();
      const record = JSON.parse(migrationRow!.value) as Record<string, unknown>;
      expect(record).toMatchObject({
        sourceFile: jsonPath,
        sourceMd5: backupMd5,
        backupFile: backupName,
        backupMd5: backupMd5,
        appVersion: '9.9.9-test',
      });
      expect(typeof record.migratedAt).toBe('string');
      expect(record.perCollectionCounts).toEqual(countCollections(source));

      // 步骤 4/5：26 张集合表行数与源逐集合计数一致
      expect(Object.keys(record.perCollectionCounts as Record<string, number>)).toHaveLength(26);
      for (const [collection, count] of Object.entries(countCollections(source))) {
        const table = collection === 'settings' ? 'settings_kv' : collection;
        expect(countTable(probe, table), `${table} 行数`).toBe(count);
      }
      probe.close();
    } finally {
      closeIfPossible(store);
    }
  });

  it('幂等跳过：marker 在位时二次调用直接 open，不重复导入、不产生新备份', async () => {
    const dir = makeTempDir();
    const jsonPath = path.join(dir, 'db.json');
    const sqlitePath = path.join(dir, 'lifemanager.db');
    writeFileSync(jsonPath, JSON.stringify(buildSourceData()), 'utf8');

    const firstStore = await migrateJsonToSqlite(jsonPath, sqlitePath);
    closeIfPossible(firstStore);

    // 二次调用前放一份内容不同的 db.json，验证不会被再次导入
    writeFileSync(
      jsonPath,
      JSON.stringify({ tasks: [{ id: 'intruder-task' }], habits: [] }),
      'utf8',
    );

    const secondStore = await migrateJsonToSqlite(jsonPath, sqlitePath);
    try {
      expect(secondStore.data.tasks.map((task) => (task as { id: string }).id)).toEqual([
        'task-1',
        'task-2',
      ]);
    } finally {
      closeIfPossible(secondStore);
    }

    const probe = new Database(sqlitePath, { readonly: true });
    expect(countTable(probe, 'tasks')).toBe(2);
    expect(
      probe.prepare(`SELECT COUNT(*) AS n FROM meta WHERE key = 'migration_from_json'`).get(),
    ).toBeTruthy();
    probe.close();

    expect(listBackups(dir)).toHaveLength(1);
    // 幂等跳过路径不触碰任何文件：源 db.json（伪造内容）保持原样
    expect(existsSync(jsonPath)).toBe(true);
  });

  it('解析失败回滚：坏 JSON 抛错、无 .db 残留、原 db.json 未动', async () => {
    const dir = makeTempDir();
    const jsonPath = path.join(dir, 'db.json');
    const sqlitePath = path.join(dir, 'lifemanager.db');
    const brokenContent = '{"tasks": [this is not valid json';
    writeFileSync(jsonPath, brokenContent, 'utf8');

    await expect(migrateJsonToSqlite(jsonPath, sqlitePath)).rejects.toThrow(/Failed to parse/);

    expect(existsSync(sqlitePath)).toBe(false);
    expect(readFileSync(jsonPath, 'utf8')).toBe(brokenContent);
    expect(readdirSync(dir)).toEqual(['db.json']);
  });

  it('校验失败回滚：写入行被注入多一行 → .db 被删除、db.json 保留', async () => {
    const dir = makeTempDir();
    const jsonPath = path.join(dir, 'db.json');
    const sqlitePath = path.join(dir, 'lifemanager.db');
    const source = buildSourceData();
    const sourceContent = JSON.stringify(source, null, 2);
    writeFileSync(jsonPath, sourceContent, 'utf8');

    codecState.injectExtraHabitRow = true;
    try {
      // 内存比对通过（store.data 即源对象），由「重连读回比对」捕获注入行
      await expect(migrateJsonToSqlite(jsonPath, sqlitePath)).rejects.toThrow(
        /Migration verification failed.*habits/s,
      );
    } finally {
      codecState.injectExtraHabitRow = false;
    }

    expect(existsSync(sqlitePath)).toBe(false);
    expect(readFileSync(jsonPath, 'utf8')).toBe(sourceContent);
    expect(readdirSync(dir).filter((file) => file.includes('corrupt-'))).toEqual([]);
    // STOR-7: 失败回滚且源 db.json 仍完好时，同步清理本次冗余 .pre-sqlite-* 与 .md5，避免反复堆积
    expect(listBackups(dir)).toEqual([]);
    expect(readdirSync(dir).filter((file) => file.endsWith('.md5'))).toEqual([]);
  });

  it('AUD-084: handles leading UTF-8 BOM in db.json and strips non-plain-object journals entries cleanly', async () => {
    const dir = makeTempDir('lm-aud084-bom-');
    const jsonPath = path.join(dir, 'db.json');
    const sqlitePath = path.join(dir, 'lifemanager.db');
    const source = buildSourceData() as Record<string, any>;
    source.journals = {
      ...source.journals,
      '2026-10-19': null,
      '2026-10-20': 'bad-string',
      '2026-10-21': ['bad-array'],
    };
    writeFileSync(jsonPath, `\uFEFF${JSON.stringify(source, null, 2)}`, 'utf8');

    const store = await migrateJsonToSqlite(jsonPath, sqlitePath, { appVersion: '2.3.0' });
    try {
      expect(Object.keys(store.data.journals)).toEqual(['2026-10-17', '2026-10-18']);
      expect(() => verifyMigration(source, store)).not.toThrow();
      expect(existsSync(jsonPath)).toBe(false);
    } finally {
      closeIfPossible(store);
    }
  });

  it('STOR-7：legacy db.json 含空对象 settings: {} 时首启一次迁移成功，不再校验失败循环堆积备份', async () => {
    const dir = makeTempDir();
    const jsonPath = path.join(dir, 'db.json');
    const sqlitePath = path.join(dir, 'lifemanager.db');
    const source = {
      ...buildSourceData(),
      settings: {},
    };
    writeFileSync(jsonPath, JSON.stringify(source, null, 2), 'utf8');

    const store = await migrateJsonToSqlite(jsonPath, sqlitePath, { appVersion: '2.3.0' });
    try {
      expect(store.data.settings).toBeUndefined();
      // 外部直接拿含 settings: {} 的原始 source 调 verifyMigration 同样通过
      expect(() => verifyMigration(source, store)).not.toThrow();
      expect(existsSync(jsonPath)).toBe(false);
      expect(listBackups(dir)).toHaveLength(1);
    } finally {
      closeIfPossible(store);
    }

    // 重开 SQLite 与二次调用迁移均幂等，且备份文件保持唯一一份
    const reopened = SqliteStore.open(sqlitePath);
    try {
      expect(reopened.data.settings).toBeUndefined();
      expect(reopened.data.tasks).toHaveLength(2);
    } finally {
      reopened.close();
    }

    const secondStore = await migrateJsonToSqlite(jsonPath, sqlitePath, { appVersion: '2.3.0' });
    closeIfPossible(secondStore);
    expect(listBackups(dir)).toHaveLength(1);
  });

  it('STOR-7：legacy db.json 在全部 23 个带 ext_id 集合（含数字/字符串 ID 冲突）存在重复主键时一次迁移成功', async () => {
    const dir = makeTempDir();
    const jsonPath = path.join(dir, 'db.json');
    const sqlitePath = path.join(dir, 'lifemanager.db');
    const source = buildSourceData();

    for (const collection of ARRAY_COLLECTIONS) {
      if (!COLLECTION_EXTRACTORS[collection].extId) {
        source[collection] = [
          { date: '2026-10-18', focusDuration: 25 },
          { date: '2026-10-19', focusDuration: 40 },
        ];
        continue;
      }
      source[collection] = [
        {
          id: 101,
          title: `${collection}-old-numeric`,
          updatedAt: '2026-10-01T00:00:00.000Z',
        },
        {
          id: '101',
          title: `${collection}-new-string`,
          updatedAt: '2026-10-18T00:00:00.000Z',
        },
        {
          id: `${collection}-latest-first`,
          title: 'winner-newer-earlier',
          updatedAt: '2026-10-19T00:00:00.000Z',
        },
        {
          id: `${collection}-latest-first`,
          title: 'loser-older-later',
          updatedAt: '2026-10-02T00:00:00.000Z',
        },
      ];
    }

    writeFileSync(jsonPath, JSON.stringify(source, null, 2), 'utf8');

    const store = await migrateJsonToSqlite(jsonPath, sqlitePath, { appVersion: '2.3.0' });
    try {
      expect(existsSync(jsonPath)).toBe(false);
      expect(listBackups(dir)).toHaveLength(1);
      expect(() => verifyMigration(source, store)).not.toThrow();

      for (const collection of ARRAY_COLLECTIONS) {
        const items = store.data[collection] as unknown as Array<Record<string, unknown>>;
        if (!COLLECTION_EXTRACTORS[collection].extId) {
          expect(items).toHaveLength(2);
          continue;
        }
        expect(items, `${collection} 去重后行数`).toHaveLength(2);
        expect(items[0]).toMatchObject({ id: '101', title: `${collection}-new-string` });
        expect(items[1]).toMatchObject({
          id: `${collection}-latest-first`,
          title: 'winner-newer-earlier',
        });
      }
    } finally {
      closeIfPossible(store);
    }

    // 重开后磁盘落库结果一致
    const reopened = SqliteStore.open(sqlitePath);
    try {
      expect(reopened.data.tasks).toHaveLength(2);
      expect((reopened.data.tasks[0] as unknown as Record<string, unknown>).id).toBe('101');
      expect((reopened.data.focusLogs[0] as unknown as Record<string, unknown>).id).toBe('101');
      expect((reopened.data.reflectionLetters?.[0] as unknown as Record<string, unknown> | undefined)?.id).toBe('101');
    } finally {
      reopened.close();
    }
  });

  it('STOR-7：deduplicateEntityCollections 规范化数字 ID 与去重，同时保持 encodeEntityRows 实时 UNIQUE 契约不变', () => {
    const deduped = deduplicateEntityCollections({
      tasks: [
        { id: 5 as unknown as string, title: 'numeric-newer', updatedAt: '2026-12-02T00:00:00.000Z' },
        { id: '5', title: 'string-older', updatedAt: '2026-12-01T00:00:00.000Z' },
        { id: '   ', title: 'blank-a' },
        { id: '', title: 'blank-b' },
      ] as unknown as Parameters<typeof deduplicateEntityCollections>[0]['tasks'],
    });

    const tasks = deduped.tasks as unknown as Array<Record<string, unknown>>;
    expect(tasks).toHaveLength(3);
    expect(tasks[0]).toMatchObject({ id: '5', title: 'numeric-newer' });
    expect(tasks[1]).toMatchObject({ title: 'blank-a' });
    expect(tasks[2]).toMatchObject({ title: 'blank-b' });

    // encodeEntityRows 不应静默吃掉实时写入中的重复主键，保留 SQLite UNIQUE 约束抛错契约
    const rawRows = encodeEntityRows('tasks', [
      { id: 'dup', title: 'A' },
      { id: 'dup', title: 'B' },
    ]);
    expect(rawRows).toHaveLength(2);
    expect(rawRows.map((row) => row.ext_id)).toEqual(['dup', 'dup']);
  });
});

/* ------------------------------------------------------------------ */
/* 五至七：setupDB backend 选择（三分支 + 统一回退）                       */
/* ------------------------------------------------------------------ */

describe('setupDB backend 选择', () => {
  it('setupDB fallback：迁移失败时经统一回退分支走 legacy JSON 路径且读写仍工作', async () => {
    vi.resetModules();
    const dir = makeTempDir();
    currentUserData = dir;
    const jsonPath = path.join(dir, 'db.json');
    writeFileSync(jsonPath, JSON.stringify(buildSourceData()), 'utf8');

    vi.doMock('./storage/jsonMigrator', () => ({
      migrateJsonToSqlite: vi.fn(async () => {
        throw new Error('simulated migration failure');
      }),
      archiveCorruptSqliteFile: vi.fn((target: string) => `${target}.corrupt-mocked`),
    }));

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const mod = await import('./db');
    await mod.setupDB();

    const { migrateJsonToSqlite: mockedMigrate } = await import('./storage/jsonMigrator');
    expect(mockedMigrate).toHaveBeenCalledWith(jsonPath, path.join(dir, 'lifemanager.db'), {
      appVersion: '0.0.0-test',
    });

    // 半成品库不存在，应用回退 legacy JSON 路径并明确输出
    expect(existsSync(path.join(dir, 'lifemanager.db'))).toBe(false);
    expect(
      errorSpy.mock.calls.some((call) =>
        call.some((arg) => String(arg).includes('falling back to legacy JSON')),
      ),
    ).toBe(true);

    // JSON 路径写读仍工作：db:write 后 db:read 可见（写读 round-trip）。
    // 注：lowdb v7 在 NODE_ENV=test 下使用 Memory 适配器（JSONFilePreset 内部按环境切换），
    // 文件落盘与既有 db.json 读取行为不适用本环境，由 npm run dev 真实启动验证承担。
    const { registerMainWindowSender, resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
    const mainSender = {
      getURL: () => pathToFileURL(path.resolve('dist/index.html')).href,
      isDestroyed: () => false,
    };
    registerMainWindowSender(mainSender);
    const mainEv = { sender: mainSender, senderFrame: { parent: null } };
    try {
      const writeHandler = handlers.get('db:write')!;
      expect(writeHandler).toBeTruthy();
      const snapshot = await writeHandler(mainEv, { tasks: [{ id: 'after-fallback-task', title: '回退后写入' }] });
      expect(
        (snapshot as { tasks: Array<{ id: string }> }).tasks.some((task) => task.id === 'after-fallback-task'),
      ).toBe(true);

      const readHandler = handlers.get('db:read')!;
      const readBack = (await readHandler(mainEv)) as { tasks: Array<{ id: string }> };
      expect(readBack.tasks.map((task) => task.id)).toContain('after-fallback-task');
    } finally {
      resetIpcSenderRegistryForTests();
    }
  });

  it('全新安装种子：空目录 setupDB → SQLite 26 集合表齐备且 habits 含三个 starter', async () => {
    vi.resetModules();
    const dir = makeTempDir();
    currentUserData = dir;

    const mod = await import('./db');
    await mod.setupDB();

    const sqlitePath = path.join(dir, 'lifemanager.db');
    expect(existsSync(sqlitePath)).toBe(true);
    expect(existsSync(path.join(dir, 'db.json'))).toBe(false);

    const probe = new Database(sqlitePath, { readonly: true });
    const tables = probe
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
      .all() as Array<{ name: string }>;
    const logicalTables = tables
      .map((table) => table.name)
      .filter((name) => !V2_FTS_SHADOW_PREFIXES.some((prefix) => name.startsWith(prefix)) && name !== 'fts_record_ranges');
    // 36 张核心逻辑表 = 26 个集合表 + meta + 6 张 v2 常规表 + 3 张 v2 FTS5 虚拟表（另有按需伴生区间表 fts_record_ranges）
    expect(logicalTables).toHaveLength(36);
    expect(new Set(logicalTables)).toEqual(
      new Set([
        ...DB_COLLECTIONS.map((collection) => (collection === 'settings' ? 'settings_kv' : collection)),
        'meta',
        ...V2_ENTITY_TABLE_NAMES,
        ...V2_FTS_TABLE_NAMES,
      ]),
    );

    const habitPayloads = probe
      .prepare('SELECT payload FROM habits ORDER BY seq')
      .all() as Array<{ payload: string }>;
    expect(habitPayloads.map((row) => (JSON.parse(row.payload) as { title: string }).title)).toEqual([
      '早起',
      '运动',
      '阅读',
    ]);
    probe.close();

    const readHandler = handlers.get('db:read')!;
    const snapshot = (await readHandler()) as { habits: unknown[] };
    expect(snapshot.habits).toHaveLength(3);

    closeIfPossible(mod.getMainDB());
  });

  it('稳态损坏：meta 被破坏后重开 → 归档 .corrupt-<ts>、建新空库并有明确错误输出', async () => {
    vi.resetModules();
    const dir = makeTempDir();
    currentUserData = dir;

    const mod = await import('./db');
    await mod.setupDB();
    const sqlitePath = path.join(dir, 'lifemanager.db');
    closeIfPossible(mod.getMainDB());

    // 破坏幂等 marker（meta.schema_version）
    const corruptor = new Database(sqlitePath);
    corruptor.prepare(`DELETE FROM meta WHERE key = 'schema_version'`).run();
    corruptor.close();

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await mod.setupDB();

    // 归档文件在位，且正是那份损坏库（schema_version 仍缺失）
    const corruptArchives = readdirSync(dir).filter((file) => file.includes('lifemanager.db.corrupt-'));
    expect(corruptArchives).toHaveLength(1);
    const archiveProbe = new Database(path.join(dir, corruptArchives[0]!), { readonly: true });
    expect(
      (archiveProbe.prepare(`SELECT COUNT(*) AS n FROM meta WHERE key = 'schema_version'`).get() as CountRow).n,
    ).toBe(0);
    archiveProbe.close();

    // 新空库在位：schema_version 已恢复；分支①按计划建空库（不种 starter habits）
    const probe = new Database(sqlitePath, { readonly: true });
    expect(
      (probe.prepare(`SELECT COUNT(*) AS n FROM meta WHERE key = 'schema_version'`).get() as CountRow).n,
    ).toBe(1);
    expect(countTable(probe, 'habits')).toBe(0);
    probe.close();

    // 明确错误输出：包含归档路径与从 db.json.pre-sqlite-<ts> 恢复的指引
    const errorText = errorSpy.mock.calls.flat().map(String).join('\n');
    expect(errorText).toContain(corruptArchives[0]!);
    expect(errorText).toContain('NEW EMPTY');
    expect(errorText).toContain('pre-sqlite');

    const readHandler = handlers.get('db:read')!;
    const snapshot = (await readHandler()) as { habits: unknown[] };
    expect(snapshot.habits).toEqual([]);

    // AUD-085: corrupt SQLite without db.json records consumable StartupDatabaseRecoveryNotice (including newest pre-sqlite backup)
    const notice = mod.consumeStartupRecoveryNotice();
    expect(notice).toMatchObject({
      reason: 'corrupt-sqlite',
      userDataPath: dir,
      archivedPath: path.join(dir, corruptArchives[0]!),
      latestPreSqliteBackupPath: null,
    });
    expect(mod.consumeStartupRecoveryNotice()).toBeNull();

    closeIfPossible(mod.getMainDB());
  });

  it('AUD-085: zero-byte SQLite without db.json records zero-byte notice with latestPreSqliteBackupPath, and branch ③ removes orphan DB on initial write failure', async () => {
    // 1. Zero-byte lifemanager.db + existing db.json.pre-sqlite-* backup
    vi.resetModules();
    const dir1 = makeTempDir('lm-aud085-zero-');
    currentUserData = dir1;
    const sqlitePath1 = path.join(dir1, 'lifemanager.db');
    writeFileSync(sqlitePath1, '', 'utf8');
    const preSqliteOld = path.join(dir1, 'db.json.pre-sqlite-20261018-080000');
    const preSqliteNew = path.join(dir1, 'db.json.pre-sqlite-20261019-090000');
    writeFileSync(preSqliteOld, '{}', 'utf8');
    writeFileSync(preSqliteNew, '{}', 'utf8');
    writeFileSync(`${preSqliteNew}.md5`, 'abc', 'utf8');

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const mod1 = await import('./db');
    await mod1.setupDB();

    const zeroNotice = mod1.consumeStartupRecoveryNotice();
    expect(zeroNotice).toMatchObject({
      reason: 'zero-byte-sqlite',
      userDataPath: dir1,
      latestPreSqliteBackupPath: preSqliteNew,
    });
    expect(zeroNotice?.archivedPath).toContain('lifemanager.db.corrupt-');
    expect(mod1.consumeStartupRecoveryNotice()).toBeNull();
    closeIfPossible(mod1.getMainDB());
    warnSpy.mockRestore();

    // 2. Branch ③ initial store.write() failure removes orphan lifemanager.db cleanly
    vi.resetModules();
    const dir2 = makeTempDir('lm-aud085-branch3-');
    currentUserData = dir2;
    const sqlitePath2 = path.join(dir2, 'lifemanager.db');
    const realSqliteModule = await vi.importActual<typeof import('./storage/sqliteStore')>('./storage/sqliteStore');
    const openSpy = vi.spyOn(realSqliteModule.SqliteStore, 'open').mockImplementationOnce((targetPath) => {
      const realStore = realSqliteModule.SqliteStore.open(targetPath);
      vi.spyOn(realStore, 'write').mockRejectedValueOnce(new Error('SQLITE_FULL: disk full on first write'));
      return realStore;
    });
    vi.doMock('./storage/sqliteStore', () => ({
      ...realSqliteModule,
      SqliteStore: {
        ...realSqliteModule.SqliteStore,
        open: openSpy,
      },
    }));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const mod2 = await import('./db');
      await mod2.setupDB();
      // Branch ③ deleted orphan lifemanager.db before fallback so it does not remain on disk
      expect(existsSync(sqlitePath2)).toBe(false);
    } finally {
      vi.doUnmock('./storage/sqliteStore');
      openSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('AUD-084: setupDB JSONFilePreset fallback strips UTF-8 BOM from valid db.json instead of archiving it as .corrupt-*', async () => {
    vi.resetModules();
    const dir = makeTempDir('lm-aud084-fallback-bom-');
    currentUserData = dir;
    const jsonPath = path.join(dir, 'db.json');
    const validBomJson = `\uFEFF${JSON.stringify(buildSourceData())}`;
    writeFileSync(jsonPath, validBomJson, 'utf8');

    // Force migrateJsonToSqlite to fail without touching db.json, entering JSONFilePreset fallback
    vi.doMock('./storage/jsonMigrator', () => ({
      migrateJsonToSqlite: vi.fn(async () => {
        throw new Error('simulated migration failure for fallback test');
      }),
      archiveCorruptSqliteFile: vi.fn((target: string) => `${target}.corrupt-mocked`),
    }));

    // Simulate JSONFilePreset throwing SyntaxError on BOM-prefixed file until BOM is stripped
    vi.doMock('lowdb/node', async () => {
      const actual = await vi.importActual<typeof import('lowdb/node')>('lowdb/node');
      return {
        ...actual,
        JSONFilePreset: vi.fn(async (targetPath: string, defaultData: unknown) => {
          const content = readFileSync(targetPath, 'utf8');
          if (content.charCodeAt(0) === 0xfeff) {
            throw new SyntaxError('Unexpected token \uFEFF in JSON at position 0');
          }
          const parsed = JSON.parse(content);
          return {
            data: parsed ?? defaultData,
            write: vi.fn(async () => undefined),
          };
        }),
      };
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const mod = await import('./db');
      await mod.setupDB();

      expect(readdirSync(dir).filter((f) => f.includes('db.json.corrupt-'))).toEqual([]);
      expect(readFileSync(jsonPath, 'utf8').charCodeAt(0)).not.toBe(0xfeff);
      expect(mod.getMainDB().data.tasks.map((t: { id: string }) => t.id)).toEqual(['task-1', 'task-2']);
    } finally {
      vi.doUnmock('lowdb/node');
      vi.doUnmock('./storage/jsonMigrator');
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});
