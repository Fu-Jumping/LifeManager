// @vitest-environment node
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const handlers = new Map<string, (...args: any[]) => Promise<any>>();

const ipcMainMock = Object.assign({
  handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
    handlers.set(channel, handler);
  }),
  removeHandler: vi.fn((channel: string) => {
    handlers.delete(channel);
  }),
}, {});

const fsMock = {
  access: vi.fn(),
  mkdir: vi.fn(),
  readdir: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  rename: vi.fn(),
  unlink: vi.fn(),
  rmdir: vi.fn(),
  rm: vi.fn(),
  stat: vi.fn(),
};

const shellMock = {
  openPath: vi.fn(),
  showItemInFolder: vi.fn(),
};

const journalsState = {
  data: {
    journals: {} as Record<string, {
      date: string;
      lifeLog: string;
      showInLibrary?: boolean;
      mood?: string;
      starred?: boolean;
      updatedAt?: string;
    }>,
    settings: undefined as { schedule?: { dayStartHour?: number } } | undefined,
  },
  write: vi.fn(async () => {}),
};

const enqueueMainDBWriteMock = vi.fn(<T>(task: () => Promise<T>) => task());
const broadcastDBUpdatedMock = vi.fn();
const bumpCollectionGenerationsMock = vi.fn();
const assertNoBackupInFlightMock = vi.fn();
let sqliteDbMock: unknown = null;

vi.mock('node:fs/promises', () => ({
  default: fsMock,
}));

vi.mock('electron', () => {
  const electronMock = {
    app: {
      getPath: vi.fn((name: string) => {
        if (name === 'documents') return 'C:\\Documents';
        return 'C:\\UserData';
      }),
    },
    ipcMain: ipcMainMock,
    shell: shellMock,
  };

  return {
    ...electronMock,
    default: electronMock,
  };
});

vi.mock('./db', () => ({
  getMainDB: () => journalsState,
  getMainSqliteDatabase: () => sqliteDbMock,
  enqueueMainDBWrite: enqueueMainDBWriteMock,
  broadcastDBUpdated: broadcastDBUpdatedMock,
  bumpCollectionGenerations: bumpCollectionGenerationsMock,
  assertNoBackupInFlight: assertNoBackupInFlightMock,
}));

let mainEv: { sender: { getURL: () => string; isDestroyed: () => boolean }; senderFrame: { parent: null } };

describe('journal library backend', () => {
  let savedJournalRootEnv: string | undefined;

  beforeEach(async () => {
    savedJournalRootEnv = process.env.LM_JOURNAL_ROOT;
    delete process.env.LM_JOURNAL_ROOT;
    handlers.clear();
    const { registerMainWindowSender } = await import('./ipcSenderGuard');
    const mainSender = { getURL: () => pathToFileURL(path.resolve('dist/index.html')).href, isDestroyed: () => false };
    registerMainWindowSender(mainSender);
    mainEv = { sender: mainSender, senderFrame: { parent: null } };
    ipcMainMock.handle.mockClear();
    ipcMainMock.removeHandler.mockClear();
    fsMock.access.mockReset();
    fsMock.mkdir.mockReset();
    fsMock.readdir.mockReset();
    fsMock.readFile.mockReset();
    fsMock.writeFile.mockReset();
    fsMock.rename.mockReset();
    fsMock.unlink.mockReset();
    fsMock.rmdir.mockReset();
    fsMock.rm.mockReset();
    fsMock.stat.mockReset();
    shellMock.openPath.mockReset();
    shellMock.showItemInFolder.mockReset();
    journalsState.write.mockClear();
    journalsState.data.journals = {};
    journalsState.data.settings = undefined;
    enqueueMainDBWriteMock.mockClear();
    broadcastDBUpdatedMock.mockClear();
    assertNoBackupInFlightMock.mockReset();
  });

  afterEach(async () => {
    if (savedJournalRootEnv !== undefined) {
      process.env.LM_JOURNAL_ROOT = savedJournalRootEnv;
    } else {
      delete process.env.LM_JOURNAL_ROOT;
    }
    try {
      const { resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
      resetIpcSenderRegistryForTests();
    } catch {
      // ignore
    }
    vi.useRealTimers();
    vi.resetModules();
  });

  it('stores a non-empty journal under YYYY/YYYY-MM/YYYY-MM-DD.md', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\青竹\\Journals';

    expect(mod.getJournalMirrorPath(root, '2026-03-18')).toBe(
      path.join(root, '2026', '2026-03', '2026-03-18.md'),
    );
  });

  it('writes the raw lifeLog body to the mirror file', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\青竹\\Journals';

    await mod.syncJournalMirror(root, '2026-03-18', 'line 1\n\n- item');

    expect(fsMock.mkdir).toHaveBeenCalledWith(path.join(root, '2026', '2026-03'), { recursive: true });
    const targetFile = path.join(root, '2026', '2026-03', '2026-03-18.md');
    const tempPattern = new RegExp(
      `^${path.dirname(targetFile).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\\\/]\\.lm-[0-9a-f]+\\.tmp$`,
    );
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      expect.stringMatching(tempPattern),
      'line 1\n\n- item',
      { encoding: 'utf-8', flag: 'wx' },
    );
    expect(fsMock.rename).toHaveBeenCalledWith(
      expect.stringMatching(tempPattern),
      targetFile,
    );
  });

  it('deletes the mirror file when lifeLog becomes empty', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\青竹\\Journals';

    await mod.syncJournalMirror(root, '2026-03-18', '');

    expect(fsMock.unlink).toHaveBeenCalledWith(path.join(root, '2026', '2026-03', '2026-03-18.md'));
    expect(fsMock.writeFile).not.toHaveBeenCalled();
  });

  it('keeps an empty mirror file when the journal is explicitly visible in the library', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\青竹\\Journals';

    await mod.syncJournalMirror(root, '2026-03-18', '', { showInLibrary: true });

    expect(fsMock.mkdir).toHaveBeenCalledWith(path.join(root, '2026', '2026-03'), { recursive: true });
    const emptyTarget = path.join(root, '2026', '2026-03', '2026-03-18.md');
    const tempPattern = new RegExp(
      `^${path.dirname(emptyTarget).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\\\/]\\.lm-[0-9a-f]+\\.tmp$`,
    );
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      expect.stringMatching(tempPattern),
      '',
      { encoding: 'utf-8', flag: 'wx' },
    );
    expect(fsMock.rename).toHaveBeenCalledWith(
      expect.stringMatching(tempPattern),
      emptyTarget,
    );
    expect(fsMock.unlink).not.toHaveBeenCalled();
  });

  it('builds a newest-first year-month-day tree using non-empty or explicitly visible journals', async () => {
    const mod = await import('./journalLibrary');

    const tree = mod.buildJournalTree({
      '2026-03-18': { date: '2026-03-18', lifeLog: 'today' },
      '2025-01-01': { date: '2025-01-01', lifeLog: 'old' },
      '2026-02-01': { date: '2026-02-01', lifeLog: 'month' },
      '2026-03-17': { date: '2026-03-17', lifeLog: 'yesterday' },
      '2026-03-21': { date: '2026-03-21', lifeLog: '', showInLibrary: true },
      '2026-03-19': { date: '2026-03-19', lifeLog: '   ' },
    });

    expect(tree.map((node) => node.title)).toEqual(['2026', '2025']);
    expect(tree[0]?.children?.map((node) => node.title)).toEqual(['2026-03', '2026-02']);
    expect(tree[0]?.children?.[0]?.children?.map((node) => node.title)).toEqual([
      '2026-03-21.md',
      '2026-03-18.md',
      '2026-03-17.md',
    ]);
  });

  it('searches date titles before content excerpts and ignores empty journals', async () => {
    const mod = await import('./journalLibrary');

    const results = mod.searchJournalEntries(
      {
        '2026-03-18': { date: '2026-03-18', lifeLog: 'today body' },
        '2026-03-11': { date: '2026-03-11', lifeLog: 'contains body keyword' },
        '2026-02-01': { date: '2026-02-01', lifeLog: '   ' },
      },
      '03-1',
      { limit: 10 },
    );

    expect(results).toEqual([
      expect.objectContaining({ title: '2026-03-18.md', matchType: 'title' }),
      expect.objectContaining({ title: '2026-03-11.md', matchType: 'title' }),
    ]);

    const contentResults = mod.searchJournalEntries(
      {
        '2026-03-18': { date: '2026-03-18', lifeLog: 'today body' },
        '2026-03-11': { date: '2026-03-11', lifeLog: 'contains body keyword' },
      },
      'keyword',
      { limit: 10 },
    );

    expect(contentResults).toEqual([
      expect.objectContaining({ title: '2026-03-11.md', matchType: 'content' }),
    ]);
  });

  it('reads an explicitly visible empty journal file through the IPC handler', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    journalsState.data.journals = {
      '2026-03-18': { date: '2026-03-18', lifeLog: '', showInLibrary: true },
    };

    const handler = handlers.get('journal-library:read-file');
    expect(handler).toBeTruthy();

    const result = await handler!(
      mainEv,
      path.join('C:\\Documents\\青竹\\Journals', '2026', '2026-03', '2026-03-18.md'),
    );

    expect(result).toEqual(expect.objectContaining({
      success: true,
      content: '',
      sha256: expect.any(String),
    }));
    const createdTarget = path.join('C:\\Documents\\青竹\\Journals', '2026', '2026-03', '2026-03-18.md');
    const tempPattern = new RegExp(
      `^${path.dirname(createdTarget).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\\\/]\\.lm-[0-9a-f]+\\.tmp$`,
    );
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      expect.stringMatching(tempPattern),
      '',
      { encoding: 'utf-8', flag: 'wx' },
    );
    expect(fsMock.rename).toHaveBeenCalledWith(
      expect.stringMatching(tempPattern),
      createdTarget,
    );
  });

  it('keeps a journal visible when it is cleared through the journal library write handler', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    journalsState.data.journals = {
      '2026-03-18': {
        date: '2026-03-18',
        lifeLog: 'today body',
      },
    };

    const handler = handlers.get('journal-library:write-file');
    expect(handler).toBeTruthy();

    const filePath = path.join(
      'C:\\Documents\\青竹\\Journals',
      '2026',
      '2026-03',
      '2026-03-18.md',
    );
    const result = await handler!(mainEv, filePath, '');

    expect(result).toEqual(expect.objectContaining({
      success: true,
      updatedAt: expect.any(String),
      sha256: expect.any(String),
    }));
    expect(journalsState.data.journals['2026-03-18']).toEqual(
      expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '',
        showInLibrary: true,
        updatedAt: result.updatedAt,
      }),
    );
    expect(enqueueMainDBWriteMock).toHaveBeenCalledTimes(1);
    expect(broadcastDBUpdatedMock).toHaveBeenCalledWith(null, 'journals', journalsState.data.journals);
    const tempPattern = new RegExp(
      `^${path.dirname(filePath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\\\/]\\.lm-[0-9a-f]+\\.tmp$`,
    );
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      expect.stringMatching(tempPattern),
      '',
      { encoding: 'utf-8', flag: 'wx' },
    );
    expect(fsMock.rename).toHaveBeenCalledWith(
      expect.stringMatching(tempPattern),
      filePath,
    );
    expect(fsMock.unlink).not.toHaveBeenCalled();
  });

  it('reports success when the mirror write fails after the main data was saved', async () => {
    // 2026-11-12（D3）：主数据落库成功后镜像失败降级为警告——渲染层若收到整体失败
    // 会把候选卡保留并重试，导致同一段日记内容重复追加。
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    // 仅让镜像子目录（YYYY\YYYY-MM）创建失败，根目录创建保持正常。
    fsMock.mkdir.mockImplementation(async (dir: unknown) => {
      if (String(dir).includes('2026')) {
        throw new Error('disk full');
      }
      return undefined;
    });

    const handler = handlers.get('journal-library:upsert-entry');
    expect(handler).toBeTruthy();

    const result = await handler!(mainEv, {
      date: '2026-03-18',
      lifeLog: 'new body',
      showInLibrary: true,
    });

    expect(result.success).toBe(true);
    expect(journalsState.data.journals['2026-03-18']).toEqual(
      expect.objectContaining({ date: '2026-03-18', lifeLog: 'new body' }),
    );
    expect(journalsState.write).toHaveBeenCalledTimes(1);
  });

  it('persists journal mood and starred metadata without touching the mirror body', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();
    journalsState.data.journals = {
      '2026-03-18': {
        date: '2026-03-18',
        lifeLog: 'today body',
        showInLibrary: true,
        mood: '平静',
      },
    };

    const handler = handlers.get('journal-library:update-meta');
    expect(handler).toBeTruthy();
    const result = await handler!(mainEv, { date: '2026-03-18', mood: '开心', starred: true });

    expect(result.success).toBe(true);
    expect(result.updatedAt).toBe(result.journal.updatedAt);
    expect(enqueueMainDBWriteMock).toHaveBeenCalledTimes(1);
    expect(broadcastDBUpdatedMock).toHaveBeenCalledWith(null, 'journals', journalsState.data.journals);
    expect(journalsState.data.journals['2026-03-18']).toEqual(
      expect.objectContaining({
        lifeLog: 'today body',
        mood: '开心',
        starred: true,
      }),
    );
    expect(fsMock.writeFile).not.toHaveBeenCalled();

    const getMeta = handlers.get('journal-library:get-meta');
    const metaResult = await getMeta!();
    expect(metaResult.meta['2026-03-18']).toMatchObject({ mood: '开心', starred: true });
  });

  it('returns existing journal without overwriting body when upsert-entry has createIfMissing=true', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    journalsState.data.journals = {
      '2026-03-18': {
        date: '2026-03-18',
        lifeLog: '已有真实日记正文',
        showInLibrary: true,
        mood: '充实',
        updatedAt: '2026-03-18T10:00:00.000Z',
      },
    };

    const handler = handlers.get('journal-library:upsert-entry')!;
    const result = await handler(mainEv, {
      date: '2026-03-18',
      lifeLog: '# 默认模板不应覆写',
      showInLibrary: true,
      createIfMissing: true,
    });

    expect(result.success).toBe(true);
    expect(result.journal).toEqual(
      expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '已有真实日记正文',
        mood: '充实',
        updatedAt: '2026-03-18T10:00:00.000Z',
      }),
    );
    expect(journalsState.data.journals['2026-03-18']?.lifeLog).toBe('已有真实日记正文');
    expect(journalsState.write).not.toHaveBeenCalled();
    expect(broadcastDBUpdatedMock).not.toHaveBeenCalled();
  });

  it('falls back to yesterday as logical today when current hour is before dayStartHour', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-05T02:30:00'));

    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    journalsState.data.settings = { schedule: { dayStartHour: 4 } };

    const readDir = handlers.get('journal-library:read-dir')!;
    const dirResult = await readDir(mainEv);
    expect(dirResult.todayDate).toBe('2026-06-04');

    const upsert = handlers.get('journal-library:upsert-entry')!;
    const upsertResult = await upsert(mainEv, {
      date: '',
      lifeLog: '凌晨复盘',
      showInLibrary: true,
    });
    expect(upsertResult.success).toBe(true);
    expect(upsertResult.journal.date).toBe('2026-06-04');
    expect(broadcastDBUpdatedMock).toHaveBeenCalledWith(null, 'journals', journalsState.data.journals);

    vi.setSystemTime(new Date('2026-06-05T04:15:00'));
    const afterStart = await readDir(mainEv);
    expect(afterStart.todayDate).toBe('2026-06-05');
  });

  const createVirtualFs = (initialFiles: Record<string, string>, initialDirs: string[] = []) => {
    const files = new Map<string, string>(
      Object.entries(initialFiles).map(([p, content]) => [path.resolve(p), content]),
    );
    const dirs = new Set<string>(initialDirs.map((d) => path.resolve(d)));
    for (const filePath of files.keys()) {
      let cur = path.dirname(filePath);
      while (cur && !dirs.has(cur)) {
        dirs.add(cur);
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
      }
    }

    fsMock.access.mockImplementation(async (targetPath: string) => {
      const resolved = path.resolve(targetPath);
      if (!files.has(resolved) && !dirs.has(resolved)) {
        const err = new Error('ENOENT') as Error & { code?: string };
        err.code = 'ENOENT';
        throw err;
      }
    });

    fsMock.readFile.mockImplementation(async (filePath: string) => {
      const resolved = path.resolve(filePath);
      if (!files.has(resolved)) {
        const err = new Error('ENOENT') as Error & { code?: string };
        err.code = 'ENOENT';
        throw err;
      }
      return files.get(resolved)!;
    });

    fsMock.mkdir.mockImplementation(async (dirPath: string) => {
      let cur = path.resolve(dirPath);
      while (cur) {
        dirs.add(cur);
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
      }
    });

    fsMock.writeFile.mockImplementation(async (filePath: string, content: string) => {
      const resolved = path.resolve(filePath);
      dirs.add(path.dirname(resolved));
      files.set(resolved, content);
    });

    fsMock.rename.mockImplementation(async (srcPath: string, destPath: string) => {
      const src = path.resolve(srcPath);
      const dest = path.resolve(destPath);
      if (!files.has(src)) {
        const err = new Error('ENOENT') as Error & { code?: string };
        err.code = 'ENOENT';
        throw err;
      }
      const content = files.get(src)!;
      files.delete(src);
      dirs.add(path.dirname(dest));
      files.set(dest, content);
    });

    fsMock.unlink.mockImplementation(async (filePath: string) => {
      const resolved = path.resolve(filePath);
      if (!files.has(resolved)) {
        const err = new Error('ENOENT') as Error & { code?: string };
        err.code = 'ENOENT';
        throw err;
      }
      files.delete(resolved);
    });

    fsMock.rmdir.mockImplementation(async (dirPath: string) => {
      const resolved = path.resolve(dirPath);
      for (const f of files.keys()) {
        if (path.dirname(f) === resolved) {
          throw new Error('ENOTEMPTY');
        }
      }
      for (const d of dirs) {
        if (d !== resolved && path.dirname(d) === resolved) {
          throw new Error('ENOTEMPTY');
        }
      }
      dirs.delete(resolved);
    });

    fsMock.readdir.mockImplementation(async (dirPath: string) => {
      const resolved = path.resolve(dirPath);
      if (!dirs.has(resolved)) {
        throw new Error('ENOENT');
      }
      const entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }> = [];
      for (const d of dirs) {
        if (d !== resolved && path.dirname(d) === resolved) {
          entries.push({
            name: path.basename(d),
            isDirectory: () => true,
            isFile: () => false,
          });
        }
      }
      for (const f of files.keys()) {
        if (path.dirname(f) === resolved) {
          entries.push({
            name: path.basename(f),
            isDirectory: () => false,
            isFile: () => true,
          });
        }
      }
      return entries;
    });

    return { files, dirs };
  };

  const sha256 = (text: string) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

  describe('reconcileJournalLibraryMirror', () => {

    it('removes stale mirror files, prunes empty month/year dirs, and writes expected visible entries', async () => {
      const mod = await import('./journalLibrary');
      const root = path.resolve('C:\\Documents\\青竹\\Journals');

      const vfs = createVirtualFs(
        {
          [path.join(root, '.lifemanager-mirror-meta.json')]: JSON.stringify({
            version: 1,
            files: {
              '2025/2025-01/2025-01-01.md': { sha256: sha256('stale 2025'), updatedAt: '2026-01-01T00:00:00.000Z' },
              '2026/2026-02/2026-02-10.md': { sha256: sha256('stale feb'), updatedAt: '2026-02-10T00:00:00.000Z' },
              '2026/2026-03/2026-03-18.md': { sha256: sha256('old content'), updatedAt: '2026-03-18T00:00:00.000Z' },
              '2026/2026-03/2026-03-19.md': { sha256: sha256('should remove whitespace entry'), updatedAt: '2026-03-19T00:00:00.000Z' },
            },
          }),
          [path.join(root, '2025', '2025-01', '2025-01-01.md')]: 'stale 2025',
          [path.join(root, '2026', '2026-02', '2026-02-10.md')]: 'stale feb',
          [path.join(root, '2026', '2026-03', '2026-03-18.md')]: 'old content',
          [path.join(root, '2026', '2026-03', '2026-03-19.md')]: 'should remove whitespace entry',
          [path.join(root, '2026', '2026-03', 'notes.txt')]: 'unrelated non-journal file',
        },
        [root],
      );

      const result = await mod.reconcileJournalLibraryMirror(root, {
        '2026-03-18': { date: '2026-03-18', lifeLog: 'updated content' },
        '2026-03-19': { date: '2026-03-19', lifeLog: '   ' },
        '2026-03-21': { date: '2026-03-21', lifeLog: '', showInLibrary: true },
        '2026-04-02': { date: '2026-04-02', lifeLog: 'april journal' },
      });

      expect(result).toEqual({ removedFiles: 3, writtenFiles: 3 });

      expect(vfs.files.get(path.join(root, '2026', '2026-03', '2026-03-18.md'))).toBe('updated content');
      expect(vfs.files.get(path.join(root, '2026', '2026-03', '2026-03-21.md'))).toBe('');
      expect(vfs.files.get(path.join(root, '2026', '2026-04', '2026-04-02.md'))).toBe('april journal');

      // Stale files removed
      expect(vfs.files.has(path.join(root, '2025', '2025-01', '2025-01-01.md'))).toBe(false);
      expect(vfs.files.has(path.join(root, '2026', '2026-02', '2026-02-10.md'))).toBe(false);
      expect(vfs.files.has(path.join(root, '2026', '2026-03', '2026-03-19.md'))).toBe(false);

      // Non-journal file preserved
      expect(vfs.files.get(path.join(root, '2026', '2026-03', 'notes.txt'))).toBe('unrelated non-journal file');

      // Empty month/year directories pruned, non-empty 2026 kept
      expect(vfs.dirs.has(path.join(root, '2025', '2025-01'))).toBe(false);
      expect(vfs.dirs.has(path.join(root, '2025'))).toBe(false);
      expect(vfs.dirs.has(path.join(root, '2026', '2026-02'))).toBe(false);
      expect(vfs.dirs.has(path.join(root, '2026'))).toBe(true);
    });

    it('handles an empty root and empty journals map cleanly', async () => {
      const mod = await import('./journalLibrary');
      const root = path.resolve('C:\\Documents\\青竹\\EmptyJournals');
      const vfs = createVirtualFs({}, [root]);

      const result = await mod.reconcileJournalLibraryMirror(root, {});
      expect(result).toEqual({ removedFiles: 0, writtenFiles: 0 });
      expect(vfs.files.size).toBe(0);
    });

    it('rejects non-calendar dates like 2026-02-31 and removes misplaced mirror copies during reconcile (FOC-19)', async () => {
      const mod = await import('./journalLibrary');
      const root = path.resolve('C:\\Documents\\青竹\\Journals');

      expect(() => mod.getJournalMirrorPath(root, '2026-02-31')).toThrow('Invalid journal date');

      const vfs = createVirtualFs(
        {
          [path.join(root, '2026', '2026-03', '2026-04-01.md')]: 'misplaced copy',
          [path.join(root, '2026', '2026-02', '2026-02-31.md')]: 'invalid date file',
        },
        [root],
      );

      const result = await mod.reconcileJournalLibraryMirror(root, {
        '2026-04-01': { date: '2026-04-01', lifeLog: 'real april entry' },
        '2026-02-31': { date: '2026-02-31', lifeLog: 'should be ignored' },
      });

      expect(result).toMatchObject({ removedFiles: 2, writtenFiles: 1 });
      expect(vfs.files.has(path.join(root, '2026', '2026-03', '2026-04-01.md'))).toBe(false);
      expect(vfs.files.has(path.join(root, '2026', '2026-02', '2026-02-31.md'))).toBe(false);
      expect(vfs.files.get(path.join(root, '2026', '2026-04', '2026-04-01.md'))).toBe('real april entry');
    });

    it('T10-04: backs up externally modified mirror file on read-file without silently losing external edits', async () => {
      const mod = await import('./journalLibrary');
      mod.setupJournalLibraryHandlers();
      const root = path.resolve('C:\\Documents\\青竹\\Journals');
      const mirrorPath = path.join(root, '2026', '2026-03', '2026-03-18.md');
      const vfs = createVirtualFs({}, [root]);

      journalsState.data.journals = {
        '2026-03-18': { date: '2026-03-18', lifeLog: '数据库里的版本', showInLibrary: true },
      };

      // Initial write via IPC records hash in .lifemanager-mirror-meta.json
      const readHandler = handlers.get('journal-library:read-file')!;
      const firstRead = await readHandler({}, mirrorPath);
      expect(firstRead).toEqual(expect.objectContaining({
        success: true,
        content: '数据库里的版本',
        sha256: expect.any(String),
      }));
      expect(vfs.files.get(mirrorPath)).toBe('数据库里的版本');

      const metaRaw = vfs.files.get(path.join(root, '.lifemanager-mirror-meta.json'));
      expect(metaRaw).toBeTruthy();
      expect(JSON.parse(metaRaw!).files['2026/2026-03/2026-03-18.md'].sha256).toBe(sha256('数据库里的版本'));

      // External editor modifies the mirror .md file directly on disk
      vfs.files.set(mirrorPath, '用户在 VS Code 里手动追加的内容');

      const secondRead = await readHandler({}, mirrorPath);
      expect(secondRead.success).toBe(true);
      expect(secondRead.content).toBe('数据库里的版本');
      expect(secondRead.conflict).toMatchObject({
        kind: 'external-modified',
        date: '2026-03-18',
        filePath: mirrorPath,
        backupPath: expect.stringContaining(path.join(root, '.conflicts', '2026-03-18.conflict-')),
      });

      // External content is preserved in the conflict backup, while mirror stays synced to DB SoT
      expect(vfs.files.get(path.resolve(secondRead.conflict.backupPath))).toBe('用户在 VS Code 里手动追加的内容');
      expect(vfs.files.get(mirrorPath)).toBe('数据库里的版本');
    });

    it('T10-04: backs up externally modified mirror and untracked date .md, and preserves non-date external .md files during reconcile', async () => {
      const mod = await import('./journalLibrary');
      mod.setupJournalLibraryHandlers();
      const root = path.resolve('C:\\Documents\\青竹\\Journals');
      const existingMirror = path.join(root, '2026', '2026-03', '2026-03-18.md');
      const untrackedDateFile = path.join(root, '2026', '2026-03', '2026-03-25.md');
      const externalTopNote = path.join(root, 'external-diary.md');
      const externalSubNote = path.join(root, '2026', '2026-03', 'scratchpad.md');

      const vfs = createVirtualFs(
        {
          [path.join(root, '.lifemanager-mirror-meta.json')]: JSON.stringify({
            version: 1,
            files: {
              '2026/2026-03/2026-03-18.md': { sha256: sha256('旧数据库正文'), updatedAt: '2026-03-18T00:00:00.000Z' },
            },
          }),
          [existingMirror]: '外部修改过的正文',
          [untrackedDateFile]: '手动新建的 03-25 日记',
          [externalTopNote]: '外部独立随笔',
          [externalSubNote]: '月份目录里的草稿',
        },
        [root],
      );

      journalsState.data.journals = {
        '2026-03-18': { date: '2026-03-18', lifeLog: '新数据库正文', showInLibrary: true },
        '2026-03-21': { date: '2026-03-21', lifeLog: '', showInLibrary: true },
      };

      // read-dir detects unrecognized .md files without modifying or deleting them
      const readDirHandler = handlers.get('journal-library:read-dir')!;
      const dirRes = await readDirHandler({});
      expect(dirRes.success).toBe(true);
      expect(dirRes.conflicts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'unrecognized-file', date: '2026-03-25', filePath: untrackedDateFile }),
          expect.objectContaining({ kind: 'unrecognized-file', filePath: externalTopNote }),
          expect.objectContaining({ kind: 'unrecognized-file', filePath: externalSubNote }),
        ]),
      );
      expect(vfs.files.get(untrackedDateFile)).toBe('手动新建的 03-25 日记');

      // reconcile backs up externally modified/untracked date files and keeps non-date external files untouched
      const reconcileRes = await mod.reconcileJournalLibraryMirror(root, journalsState.data.journals);
      expect(reconcileRes.removedFiles).toBe(1);
      expect(reconcileRes.writtenFiles).toBe(2);
      expect(reconcileRes.conflicts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'external-modified',
            date: '2026-03-18',
            filePath: existingMirror,
            backupPath: expect.stringContaining('.conflicts'),
          }),
          expect.objectContaining({
            kind: 'unrecognized-file',
            date: '2026-03-25',
            filePath: untrackedDateFile,
            backupPath: expect.stringContaining('.conflicts'),
          }),
          expect.objectContaining({ kind: 'unrecognized-file', filePath: externalTopNote }),
          expect.objectContaining({ kind: 'unrecognized-file', filePath: externalSubNote }),
        ]),
      );

      const modConflict = reconcileRes.conflicts!.find((c) => c.filePath === existingMirror)!;
      const newDateConflict = reconcileRes.conflicts!.find((c) => c.filePath === untrackedDateFile)!;
      expect(vfs.files.get(path.resolve(modConflict.backupPath!))).toBe('外部修改过的正文');
      expect(vfs.files.get(path.resolve(newDateConflict.backupPath!))).toBe('手动新建的 03-25 日记');

      // Non-date external .md files remain intact in place
      expect(vfs.files.get(externalTopNote)).toBe('外部独立随笔');
      expect(vfs.files.get(externalSubNote)).toBe('月份目录里的草稿');

      // Mirror matches DB SoT including showInLibrary empty journal
      expect(vfs.files.get(existingMirror)).toBe('新数据库正文');
      expect(vfs.files.get(path.join(root, '2026', '2026-03', '2026-03-21.md'))).toBe('');
    });

    it('T10-04: avoids false conflicts when upgrading from pre-meta mirrors whose disk content matches DB and preserves showInLibrary', async () => {
      const mod = await import('./journalLibrary');
      const root = path.resolve('C:\\Documents\\青竹\\Journals');
      const mirror18 = path.join(root, '2026', '2026-03', '2026-03-18.md');
      const mirror21 = path.join(root, '2026', '2026-03', '2026-03-21.md');

      const vfs = createVirtualFs(
        {
          [mirror18]: '与数据库完全一致的历史镜像',
          [mirror21]: '',
        },
        [root],
      );

      const result = await mod.reconcileJournalLibraryMirror(root, {
        '2026-03-18': { date: '2026-03-18', lifeLog: '与数据库完全一致的历史镜像' },
        '2026-03-21': { date: '2026-03-21', lifeLog: '', showInLibrary: true },
      });

      expect(result).toEqual({ removedFiles: 0, writtenFiles: 2 });
      expect([...vfs.files.keys()].some((k) => k.includes('.conflicts'))).toBe(false);
      const meta = JSON.parse(vfs.files.get(path.join(root, '.lifemanager-mirror-meta.json'))!);
      expect(meta.files['2026/2026-03/2026-03-18.md'].sha256).toBe(sha256('与数据库完全一致的历史镜像'));
      expect(meta.files['2026/2026-03/2026-03-21.md'].sha256).toBe(sha256(''));
    });

    it('T10-04: surfaces conflict backup on reveal and write-file when mirror was externally edited', async () => {
      const mod = await import('./journalLibrary');
      mod.setupJournalLibraryHandlers();
      const root = path.resolve('C:\\Documents\\青竹\\Journals');
      const mirrorPath = path.join(root, '2026', '2026-03', '2026-03-18.md');
      const vfs = createVirtualFs(
        {
          [path.join(root, '.lifemanager-mirror-meta.json')]: JSON.stringify({
            version: 1,
            files: {
              '2026/2026-03/2026-03-18.md': { sha256: sha256('原始正文'), updatedAt: '2026-03-18T00:00:00.000Z' },
            },
          }),
          [mirrorPath]: '外部在资源管理器前编辑的内容',
        },
        [root],
      );

      journalsState.data.journals = {
        '2026-03-18': { date: '2026-03-18', lifeLog: '原始正文', showInLibrary: true },
      };

      const revealRes = await handlers.get('journal-library:reveal')!(mainEv, mirrorPath);
      expect(revealRes.success).toBe(true);
      expect(revealRes.conflict).toMatchObject({
        kind: 'external-modified',
        date: '2026-03-18',
      });
      expect(vfs.files.get(path.resolve(revealRes.conflict.backupPath))).toBe('外部在资源管理器前编辑的内容');

      // Another external edit before write-file from app
      vfs.files.set(mirrorPath, '保存前外部再次修改');
      const writeRes = await handlers.get('journal-library:write-file')!(mainEv, mirrorPath, '应用内新保存正文');
      expect(writeRes.success).toBe(true);
      expect(writeRes.conflict).toMatchObject({
        kind: 'external-modified',
        date: '2026-03-18',
      });
      expect(vfs.files.get(path.resolve(writeRes.conflict.backupPath))).toBe('保存前外部再次修改');
      expect(vfs.files.get(mirrorPath)).toBe('应用内新保存正文');
    });
  });

  it('skips dirty entries missing date or with invalid calendar date when building journal tree (STAT-16)', async () => {
    const mod = await import('./journalLibrary');
    const tree = mod.buildJournalTree({
      '2026-04-01': { date: '2026-04-01', lifeLog: 'valid entry' },
      'dirty-missing': { date: undefined as unknown as string, lifeLog: 'missing date' },
      '2026-02-31': { date: '2026-02-31', lifeLog: 'invalid calendar date' },
    });

    expect(tree).toHaveLength(1);
    expect(tree[0]?.title).toBe('2026');
    expect(tree[0]?.children?.[0]?.children?.map((node) => node.title)).toEqual(['2026-04-01.md']);
  });

  it('syncs fts_records after journal-library:write-file and journal-library:upsert-entry when sqlite db is available', async () => {
    const Database = (await import('better-sqlite3')).default;
    const { ensureSchema } = await import('./storage/schema');
    const { createFtsIndexRepository } = await import('./storage/ftsIndexRepository');
    const memDb = new Database(':memory:');
    ensureSchema(memDb);
    sqliteDbMock = memDb;

    try {
      fsMock.mkdir.mockResolvedValue(undefined);
      fsMock.writeFile.mockResolvedValue(undefined);

      const mod = await import('./journalLibrary');
      mod.setupJournalLibraryHandlers();

      const writeRes = await handlers.get('journal-library:write-file')!(
        mainEv,
        'C:\\Documents\\青竹\\Journals\\2026\\2026-12\\2026-12-19.md',
        '青柠汽水与晨跑记录',
      );
      expect(writeRes.success).toBe(true);

      const ftsRepo = createFtsIndexRepository(memDb);
      expect(ftsRepo.searchRecords({ query: '青柠汽水' }).some((r) => r.recordKey === 'journal:2026-12-19')).toBe(true);

      const upsertRes = await handlers.get('journal-library:upsert-entry')!(mainEv, {
        date: '2026-12-20',
        lifeLog: '琥珀晚霞散步笔记',
        showInLibrary: true,
      });
      expect(upsertRes.success).toBe(true);
      expect(ftsRepo.searchRecords({ query: '琥珀晚霞' }).some((r) => r.recordKey === 'journal:2026-12-20')).toBe(true);
    } finally {
      sqliteDbMock = null;
      memDb.close();
    }
  });

  it('NOTES-9: serializes mkdir inside mirrorQueue and reads latest DB state so concurrent write/read/reconcile never revert .md mirror', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    const root = 'C:\\Documents\\青竹\\Journals';
    const filePath = path.join(root, '2026', '2026-03', '2026-03-18.md');
    const writtenContents: string[] = [];
    let latestDiskMirror = '';
    const tempContents = new Map<string, string>();

    fsMock.writeFile.mockImplementation(async (target: string, content: string) => {
      tempContents.set(path.resolve(target), content);
    });
    fsMock.rename.mockImplementation(async (src: string, dest: string) => {
      const content = tempContents.get(path.resolve(src)) ?? '';
      tempContents.delete(path.resolve(src));
      if (path.resolve(dest) === path.resolve(filePath)) {
        latestDiskMirror = content;
        writtenContents.push(content);
      }
    });

    // Case 1: write-file v1 pauses on mkdir while write-file v2 commits to DB -> mirror must NEVER revert to v1
    let releaseFirstMkdir!: () => void;
    let mkdirCalls = 0;
    fsMock.mkdir.mockImplementation(async () => {
      mkdirCalls += 1;
      if (mkdirCalls === 1) {
        await new Promise<void>((resolve) => {
          releaseFirstMkdir = resolve;
        });
      }
    });

    const writeHandler = handlers.get('journal-library:write-file')!;
    const upsertHandler = handlers.get('journal-library:upsert-entry')!;
    const readHandler = handlers.get('journal-library:read-file')!;

    const writeV1Promise = writeHandler(mainEv, filePath, 'v1-old');
    await vi.waitFor(() => {
      expect(mkdirCalls).toBe(1);
    });

    // While v1's mirror mkdir is blocked inside mirrorQueue, v2 commits to main DB
    const writeV2Promise = writeHandler(mainEv, filePath, 'v2-latest');
    await vi.waitFor(() => {
      expect(journalsState.data.journals['2026-03-18']?.lifeLog).toBe('v2-latest');
    });

    releaseFirstMkdir();
    await Promise.all([writeV1Promise, writeV2Promise]);

    expect(latestDiskMirror).toBe('v2-latest');
    expect(writtenContents.every((content) => content === 'v2-latest')).toBe(true);

    // Case 2: read-file pauses on mkdir while upsert-entry updates DB to v3 -> read-file must NEVER overwrite mirror with stale v2
    writtenContents.length = 0;
    mkdirCalls = 0;
    let releaseReadMkdir!: () => void;
    fsMock.mkdir.mockImplementation(async () => {
      mkdirCalls += 1;
      if (mkdirCalls === 1) {
        await new Promise<void>((resolve) => {
          releaseReadMkdir = resolve;
        });
      }
    });

    const readPromise = readHandler(mainEv, filePath);
    await vi.waitFor(() => {
      expect(mkdirCalls).toBe(1);
    });

    const upsertV3Promise = upsertHandler(mainEv, {
      date: '2026-03-18',
      lifeLog: 'v3-from-upsert',
      showInLibrary: true,
    });
    await vi.waitFor(() => {
      expect(journalsState.data.journals['2026-03-18']?.lifeLog).toBe('v3-from-upsert');
    });

    releaseReadMkdir();
    const [readRes, upsertRes] = await Promise.all([readPromise, upsertV3Promise]);
    expect(readRes).toEqual(expect.objectContaining({
      success: true,
      content: 'v2-latest',
      sha256: expect.any(String),
    }));
    expect(upsertRes.success).toBe(true);
    expect(latestDiskMirror).toBe('v3-from-upsert');
    expect(writtenContents.every((content) => content === 'v3-from-upsert')).toBe(true);

    // Case 3: DB swapped & reconcileJournalLibraryMirror runs while an earlier mirror task is paused -> mirror reflects restored v4
    writtenContents.length = 0;
    mkdirCalls = 0;
    let releaseRestoreMkdir!: () => void;
    fsMock.mkdir.mockImplementation(async () => {
      mkdirCalls += 1;
      if (mkdirCalls === 1) {
        await new Promise<void>((resolve) => {
          releaseRestoreMkdir = resolve;
        });
      }
    });
    fsMock.readdir.mockResolvedValue([]);

    const preRestoreWrite = writeHandler(mainEv, filePath, 'v3-before-restore');
    await vi.waitFor(() => {
      expect(mkdirCalls).toBe(1);
    });

    journalsState.data.journals = {
      '2026-03-18': { date: '2026-03-18', lifeLog: 'v4-restored', showInLibrary: true },
    };
    const reconcilePromise = mod.reconcileJournalLibraryMirror(root, journalsState.data.journals);

    releaseRestoreMkdir();
    await Promise.all([preRestoreWrite, reconcilePromise]);
    expect(latestDiskMirror).toBe('v4-restored');
    expect(writtenContents.every((content) => content === 'v4-restored')).toBe(true);
  });

  it('NT-11: rejects non-main-window senders on journal-library:open-root and journal-library:open-path', async () => {
    const senderGuard = await import('./ipcSenderGuard');
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    const trustedBase = pathToFileURL(path.resolve('dist/index.html')).href;
    const mainSender = { getURL: () => trustedBase, isDestroyed: () => false };
    const auxSender = { getURL: () => `${trustedBase}?focusFloating=1`, isDestroyed: () => false };
    senderGuard.registerMainWindowSender(mainSender);
    senderGuard.registerAuxiliaryWindowSender(auxSender);

    try {
      const openRootHandler = handlers.get('journal-library:open-root')!;
      const openPathHandler = handlers.get('journal-library:open-path')!;

      const rootBlocked = await openRootHandler({ sender: auxSender });
      expect(rootBlocked.success).toBe(false);
      expect(shellMock.openPath).not.toHaveBeenCalled();

      const pathBlocked = await openPathHandler(
        { sender: auxSender },
        'C:\\Documents\\青竹\\Journals\\2026\\2026-03\\2026-03-18.md',
      );
      expect(pathBlocked.success).toBe(false);
      expect(shellMock.openPath).not.toHaveBeenCalled();

      const subframeBlocked = await openRootHandler({
        sender: mainSender,
        senderFrame: { parent: {} },
      });
      expect(subframeBlocked.success).toBe(false);
      expect(shellMock.openPath).not.toHaveBeenCalled();

      fsMock.access.mockResolvedValue(undefined);
      shellMock.openPath.mockResolvedValue('');
      const rootAllowed = await openRootHandler({
        sender: mainSender,
        senderFrame: { parent: null },
      });
      expect(rootAllowed).toEqual({ success: true });
      expect(shellMock.openPath).toHaveBeenCalledTimes(1);
    } finally {
      senderGuard.resetIpcSenderRegistryForTests();
    }
  });

  it('T03-06 & T10-07: journal-library:update-meta 在串行 DB 锁内完成通知与共享 FTS 同步，并清理空白 mood', async () => {
    const Database = (await import('better-sqlite3')).default;
    const { ensureSchema } = await import('./storage/schema');
    const { getSharedFtsIndexRepository } = await import('./storage/ftsIndexRepository');
    const memDb = new Database(':memory:');
    ensureSchema(memDb);
    sqliteDbMock = memDb;

    try {
      journalsState.data.journals['2026-12-24'] = {
        date: '2026-12-24',
        lifeLog: '测试串行锁与心情清理',
        mood: 'happy',
        updatedAt: '2026-12-24T08:00:00.000Z',
      };

      const events: string[] = [];
      enqueueMainDBWriteMock.mockImplementationOnce(async (task: () => Promise<unknown>) => {
        events.push('lock:enter');
        const result = await task();
        events.push('lock:exit');
        return result;
      });
      broadcastDBUpdatedMock.mockImplementationOnce(() => {
        events.push('broadcast');
      });

      const mod = await import('./journalLibrary');
      mod.setupJournalLibraryHandlers();

      const updateMeta = handlers.get('journal-library:update-meta')!;
      const res = (await updateMeta(mainEv, { date: '2026-12-24', mood: '   ' })) as {
        success: boolean;
        journal?: { mood?: string };
      };

      expect(res.success).toBe(true);
      expect(res.journal?.mood).toBeUndefined();
      expect('mood' in journalsState.data.journals['2026-12-24']).toBe(false);
      expect(events).toEqual(['lock:enter', 'broadcast', 'lock:exit']);

      // Also verifies upsert-entry trims mood and shared FTS repository reads fresh state
      const upsertEntry = handlers.get('journal-library:upsert-entry')!;
      const res2 = (await upsertEntry(mainEv, {
        date: '2026-12-24',
        lifeLog: '更新后的日记正文',
        mood: '  calm  ',
      })) as { success: boolean; journal?: { mood?: string } };
      expect(res2.success).toBe(true);
      expect(res2.journal?.mood).toBe('calm');
      expect(journalsState.data.journals['2026-12-24'].mood).toBe('calm');

      const sharedRepo = getSharedFtsIndexRepository(memDb);
      const hits = sharedRepo.searchRecords({ query: '更新后的日记正文' });
      expect(hits.some((h) => h.recordKey === 'journal:2026-12-24')).toBe(true);
    } finally {
      sqliteDbMock = null;
      memDb.close();
    }
  });

  it('AUD-028: increments journals generation on journal-library:write-file, upsert-entry, and update-meta', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    bumpCollectionGenerationsMock.mockClear();
    fsMock.access.mockResolvedValue(undefined);
    fsMock.mkdir.mockResolvedValue(undefined);
    fsMock.writeFile.mockResolvedValue(undefined);
    fsMock.rename.mockResolvedValue(undefined);
    journalsState.data.journals = {};

    await handlers.get('journal-library:upsert-entry')!(mainEv, {
      date: '2026-12-26',
      lifeLog: '测试世代递增',
    });
    await handlers.get('journal-library:write-file')!(
      mainEv,
      path.join(mod.getJournalRoot(), '2026', '2026-12', '2026-12-26.md'),
      '改写内容',
    );
    await handlers.get('journal-library:update-meta')!(mainEv, {
      date: '2026-12-26',
      mood: 'happy',
    });

    expect(bumpCollectionGenerationsMock).toHaveBeenCalledTimes(3);
    expect(bumpCollectionGenerationsMock).toHaveBeenNthCalledWith(1, ['journals']);
    expect(bumpCollectionGenerationsMock).toHaveBeenNthCalledWith(2, ['journals']);
    expect(bumpCollectionGenerationsMock).toHaveBeenNthCalledWith(3, ['journals']);
  });

  it('T10-11: resolvePathInRoot enforces fs.realpath containment against symlinks escaping journalRoot', async () => {
    const mod = await import('./journalLibrary');
    const root = path.resolve('C:\\Documents\\青竹\\Journals');
    const outside = path.resolve('C:\\OutsideSecret\\2026-03-18.md');

    const realpathMock = vi.fn(async (targetPath: string) => {
      const resolved = path.resolve(targetPath);
      if (resolved === root) return root;
      if (resolved === path.join(root, '2026', '2026-03')) {
        return path.resolve('C:\\OutsideSecret');
      }
      const err = new Error('ENOENT') as Error & { code?: string };
      err.code = 'ENOENT';
      throw err;
    });
    const lstatMock = vi.fn(async () => ({ isSymbolicLink: () => false }));

    (fsMock as Record<string, unknown>).realpath = realpathMock;
    (fsMock as Record<string, unknown>).lstat = lstatMock;

    try {
      await expect(
        mod.resolvePathInRoot(path.join(root, '2026', '2026-03', '2026-03-18.md'), root),
      ).rejects.toThrow(/outside journal root/i);

      await expect(mod.resolvePathInRoot(outside, root)).rejects.toThrow(/outside journal root/i);

      realpathMock.mockImplementation(async (targetPath: string) => path.resolve(targetPath));
      const validPath = path.join(root, '2026', '2026-03', '2026-03-18.md');
      await expect(mod.resolvePathInRoot(validPath, root)).resolves.toBe(validPath);
    } finally {
      delete (fsMock as Record<string, unknown>).realpath;
      delete (fsMock as Record<string, unknown>).lstat;
    }
  });

  it('LM-025: detects concurrent edits via expectedSha256/expectedBaseLifeLog/expectedUpdatedAt, backs up conflict, and honors forceOverwrite', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    const targetDate = '2026-03-18';
    const root = path.resolve('C:\\Documents\\青竹\\Journals');
    const filePath = path.join(root, '2026', '2026-03', `${targetDate}.md`);
    journalsState.data.journals = {
      [targetDate]: {
        date: targetDate,
        lifeLog: '外部先保存的新版',
        showInLibrary: true,
        updatedAt: '2026-03-18T12:05:00.000Z',
      },
    };

    const writeHandler = handlers.get('journal-library:write-file')!;
    const upsertHandler = handlers.get('journal-library:upsert-entry')!;
    const backupHandler = handlers.get('journal-library:save-conflict-backup')!;

    // 1) Stale base content via write-file -> JOURNAL_CONFLICT without overwriting DB
    const conflictWrite = await writeHandler(
      mainEv,
      filePath,
      '日记库旧草稿',
      { expectedBaseLifeLog: '初始基线' },
    );
    expect(conflictWrite).toMatchObject({
      success: false,
      code: 'JOURNAL_CONFLICT',
      writeConflict: {
        kind: 'concurrent-edit',
        date: targetDate,
        latestContent: '外部先保存的新版',
        latestUpdatedAt: '2026-03-18T12:05:00.000Z',
      },
    });
    expect(journalsState.data.journals[targetDate].lifeLog).toBe('外部先保存的新版');

    // 2) Stale updatedAt via upsert-entry -> JOURNAL_CONFLICT
    const conflictUpsert = await upsertHandler(
      mainEv,
      {
        date: targetDate,
        lifeLog: '每日总结旧草稿',
        expectedUpdatedAt: '2026-03-18T12:00:00.000Z',
      },
    );
    expect(conflictUpsert).toMatchObject({
      success: false,
      code: 'JOURNAL_CONFLICT',
    });
    expect(journalsState.data.journals[targetDate].lifeLog).toBe('外部先保存的新版');

    // 3) Metadata-only updatedAt change with matching content must NOT trigger conflict
    const identicalRes = await upsertHandler(
      mainEv,
      {
        date: targetDate,
        lifeLog: '外部先保存的新版',
        expectedUpdatedAt: '2026-03-18T12:00:00.000Z',
      },
    );
    expect(identicalRes.success).toBe(true);

    // 4) forceOverwrite: true succeeds and backs up overwritten version
    const forcedRes = await writeHandler(
      mainEv,
      filePath,
      '用户确认覆盖的新草稿',
      { forceOverwrite: true },
    );
    expect(forcedRes.success).toBe(true);
    expect(journalsState.data.journals[targetDate].lifeLog).toBe('用户确认覆盖的新草稿');

    // 5) Explicit save-conflict-backup works
    const backupRes = await backupHandler(
      mainEv,
      { date: targetDate, content: '被放弃的本地草稿' },
    );
    expect(backupRes.success).toBe(true);
    expect(backupRes.backupPath).toContain('.conflicts');

    // LM-088: reject non-string content on write-file and upsert-entry
    expect(await writeHandler(mainEv, filePath, null as unknown as string)).toMatchObject({
      success: false,
      code: 'INVALID_PATH',
    });
    expect(await upsertHandler(mainEv, { date: targetDate, lifeLog: 123 as unknown as string })).toMatchObject({
      success: false,
      code: 'INVALID_PATH',
    });
  });

  it('defaults to Documents/青竹/Journals on clean installs and falls back to legacy Documents/LifeManager/Journals when it exists', async () => {
    const fsReal = await import('node:fs');
    const os = await import('node:os');
    const electronMod = await import('electron');
    const mod = await import('./journalLibrary');

    const prevJournalRoot = process.env.LM_JOURNAL_ROOT;
    delete process.env.LM_JOURNAL_ROOT;
    const tempDocs = fsReal.mkdtempSync(path.join(os.tmpdir(), 'qingzhu-journal-root-'));
    const getPathSpy = vi.spyOn(electronMod.app, 'getPath').mockImplementation((name: string) =>
      name === 'documents' ? tempDocs : path.join(tempDocs, 'UserData'));

    try {
      expect(mod.getJournalRoot()).toBe(path.join(tempDocs, '青竹', 'Journals'));

      const legacyJournals = path.join(tempDocs, 'LifeManager', 'Journals');
      fsReal.mkdirSync(legacyJournals, { recursive: true });
      expect(mod.getJournalRoot()).toBe(legacyJournals);

      const nextJournals = path.join(tempDocs, '青竹', 'Journals');
      fsReal.mkdirSync(nextJournals, { recursive: true });
      expect(mod.getJournalRoot()).toBe(nextJournals);
    } finally {
      getPathSpy.mockRestore();
      if (prevJournalRoot !== undefined) process.env.LM_JOURNAL_ROOT = prevJournalRoot;
      fsReal.rmSync(tempDocs, { recursive: true, force: true });
    }
  });

  it('IPC-11: save-conflict-backup enforces lease/backup guards, 20 MB limit, and consumes sanitized label', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();

    const backupHandler = handlers.get('journal-library:save-conflict-backup')!;

    // Consumes sanitized label in filename
    const labelledRes = await backupHandler(mainEv, {
      date: '2026-03-18',
      content: '草稿内容',
      label: 'local/../draft:*1',
    });
    expect(labelledRes.success).toBe(true);
    expect(labelledRes.backupPath).toMatch(/2026-03-18\.local-draft-1\.conflict-/);

    // Rejects > 20 MB payload
    const tooLarge = 'a'.repeat(20 * 1024 * 1024 + 1);
    expect(await backupHandler(mainEv, { date: '2026-03-18', content: tooLarge })).toMatchObject({
      success: false,
      code: 'FILE_TOO_LARGE',
    });

    // Rejects while external write lease is active
    mod.setExternalWriteLeaseGuard((_channel: string) => {
      throw new Error('外部协同写入进行中');
    });
    try {
      expect(await backupHandler(mainEv, { date: '2026-03-18', content: 'draft' })).toMatchObject({
        success: false,
        error: expect.stringContaining('外部协同写入'),
      });
    } finally {
      mod.setExternalWriteLeaseGuard(null);
    }

    // Rejects while backup is in flight
    assertNoBackupInFlightMock.mockImplementation(() => {
      throw new Error('正在执行备份或恢复操作，请等待完成后再试');
    });
    try {
      expect(await backupHandler(mainEv, { date: '2026-03-18', content: 'draft' })).toMatchObject({
        success: false,
        error: expect.stringContaining('备份或恢复'),
      });
    } finally {
      assertNoBackupInFlightMock.mockReset();
    }
  });

  it('getRelativeWithinJournalRoot handles darwin/win32 case-insensitive roots without sibling collisions and stays case-sensitive on linux', async () => {
    const mod = await import('./journalLibrary');
    expect(
      mod.getRelativeWithinJournalRoot(
        '/users/alice/Journals/2026/2026-03/2026-03-18.md',
        '/Users/Alice/Journals',
        'darwin',
      ),
    ).toBe('2026/2026-03/2026-03-18.md');
    expect(
      mod.getRelativeWithinJournalRoot(
        '/users/alice/Journals-extra/2026/2026-03/2026-03-18.md',
        '/Users/Alice/Journals',
        'darwin',
      ),
    ).toBeNull();
    expect(
      mod.getRelativeWithinJournalRoot(
        'c:\\users\\alice\\Journals\\2026\\2026-03\\2026-03-18.md',
        'C:\\Users\\Alice\\Journals',
        'win32',
      ),
    ).toBe('2026\\2026-03\\2026-03-18.md');
    expect(
      mod.getRelativeWithinJournalRoot(
        '/users/alice/Journals/2026/2026-03/2026-03-18.md',
        '/Users/Alice/Journals',
        'linux',
      ),
    ).toBeNull();
  });

  it('detects and backs up case-colliding .MD journal files alongside canonical .md and strips dangerous prototype keys on write', async () => {
    const mod = await import('./journalLibrary');
    mod.setupJournalLibraryHandlers();
    const root = path.resolve('C:\\Documents\\青竹\\Journals');
    const canonicalPath = path.join(root, '2026', '2026-04', '2026-04-01.md');
    const upperExtPath = path.join(root, '2026', '2026-04', '2026-04-01.MD');

    const vfs = createVirtualFs(
      {
        [path.join(root, '.lifemanager-mirror-meta.json')]: JSON.stringify({
          version: 1,
          files: {
            '2026/2026-04/2026-04-01.md': {
              sha256: sha256('权威日记正文'),
              updatedAt: '2026-04-01T00:00:00.000Z',
            },
          },
        }),
        [canonicalPath]: '权威日记正文',
        [upperExtPath]: '大写扩展名冲突文件',
      },
      [root],
    );

    journalsState.data.journals = {
      '2026-04-01': { date: '2026-04-01', lifeLog: '权威日记正文', showInLibrary: true },
    };

    const readDirHandler = handlers.get('journal-library:read-dir')!;
    const dirRes = await readDirHandler(mainEv);
    expect(dirRes.success).toBe(true);
    expect(dirRes.conflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'unrecognized-file',
          date: '2026-04-01',
          filePath: upperExtPath,
        }),
      ]),
    );

    const reconcileRes = await mod.reconcileJournalLibraryMirror(root, journalsState.data.journals);
    expect(reconcileRes.removedFiles).toBe(1);
    expect(vfs.files.has(upperExtPath)).toBe(false);
    expect(vfs.files.get(canonicalPath)).toBe('权威日记正文');
    const collisionConflict = reconcileRes.conflicts?.find((c) => c.filePath === upperExtPath);
    expect(collisionConflict?.backupPath).toBeTruthy();
    expect(vfs.files.get(path.resolve(collisionConflict!.backupPath!))).toBe('大写扩展名冲突文件');

    // Dangerous prototype keys present in journals map must be stripped during write-file
    journalsState.data.journals = JSON.parse(
      '{"__proto__":{"date":"__proto__","lifeLog":"bad"},"constructor":{"date":"constructor","lifeLog":"bad"},"2026-04-01":{"date":"2026-04-01","lifeLog":"权威日记正文","showInLibrary":true}}',
    );
    const writeHandler = handlers.get('journal-library:write-file')!;
    const writeRes = await writeHandler(
      mainEv,
      canonicalPath,
      '更新后的安全正文',
    );
    expect(writeRes.success).toBe(true);
    expect(Object.getPrototypeOf(journalsState.data.journals)).toBe(Object.prototype);
    expect(Object.keys(journalsState.data.journals)).toEqual(['2026-04-01']);
  });
});
