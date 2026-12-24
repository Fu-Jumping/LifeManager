// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
}));

describe('journal library backend', () => {
  beforeEach(() => {
    handlers.clear();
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
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
  });

  it('stores a non-empty journal under YYYY/YYYY-MM/YYYY-MM-DD.md', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\LifeManager\\Journals';

    expect(mod.getJournalMirrorPath(root, '2026-03-18')).toBe(
      path.join(root, '2026', '2026-03', '2026-03-18.md'),
    );
  });

  it('writes the raw lifeLog body to the mirror file', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\LifeManager\\Journals';

    await mod.syncJournalMirror(root, '2026-03-18', 'line 1\n\n- item');

    expect(fsMock.mkdir).toHaveBeenCalledWith(path.join(root, '2026', '2026-03'), { recursive: true });
    const targetFile = path.join(root, '2026', '2026-03', '2026-03-18.md');
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${targetFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\..+\\.tmp$`)),
      'line 1\n\n- item',
      'utf-8',
    );
    expect(fsMock.rename).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${targetFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\..+\\.tmp$`)),
      targetFile,
    );
  });

  it('deletes the mirror file when lifeLog becomes empty', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\LifeManager\\Journals';

    await mod.syncJournalMirror(root, '2026-03-18', '');

    expect(fsMock.unlink).toHaveBeenCalledWith(path.join(root, '2026', '2026-03', '2026-03-18.md'));
    expect(fsMock.writeFile).not.toHaveBeenCalled();
  });

  it('keeps an empty mirror file when the journal is explicitly visible in the library', async () => {
    const mod = await import('./journalLibrary');
    const root = 'C:\\Documents\\LifeManager\\Journals';

    await mod.syncJournalMirror(root, '2026-03-18', '', { showInLibrary: true });

    expect(fsMock.mkdir).toHaveBeenCalledWith(path.join(root, '2026', '2026-03'), { recursive: true });
    const emptyTarget = path.join(root, '2026', '2026-03', '2026-03-18.md');
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${emptyTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\..+\\.tmp$`)),
      '',
      'utf-8',
    );
    expect(fsMock.rename).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${emptyTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\..+\\.tmp$`)),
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
      {},
      path.join('C:\\Documents\\LifeManager\\Journals', '2026', '2026-03', '2026-03-18.md'),
    );

    expect(result).toEqual({ success: true, content: '' });
    const createdTarget = path.join('C:\\Documents\\LifeManager\\Journals', '2026', '2026-03', '2026-03-18.md');
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${createdTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\..+\\.tmp$`)),
      '',
      'utf-8',
    );
    expect(fsMock.rename).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${createdTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\..+\\.tmp$`)),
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
      'C:\\Documents\\LifeManager\\Journals',
      '2026',
      '2026-03',
      '2026-03-18.md',
    );
    const result = await handler!({}, filePath, '');

    expect(result).toEqual({ success: true, updatedAt: expect.any(String) });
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
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${filePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\..+\\.tmp$`)),
      '',
      'utf-8',
    );
    expect(fsMock.rename).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${filePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\..+\\.tmp$`)),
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

    const result = await handler!({}, {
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
    const result = await handler!({}, { date: '2026-03-18', mood: '开心', starred: true });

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
    const result = await handler({}, {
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
    const dirResult = await readDir({});
    expect(dirResult.todayDate).toBe('2026-06-04');

    const upsert = handlers.get('journal-library:upsert-entry')!;
    const upsertResult = await upsert({}, {
      date: '',
      lifeLog: '凌晨复盘',
      showInLibrary: true,
    });
    expect(upsertResult.success).toBe(true);
    expect(upsertResult.journal.date).toBe('2026-06-04');
    expect(broadcastDBUpdatedMock).toHaveBeenCalledWith(null, 'journals', journalsState.data.journals);

    vi.setSystemTime(new Date('2026-06-05T04:15:00'));
    const afterStart = await readDir({});
    expect(afterStart.todayDate).toBe('2026-06-05');
  });

  describe('reconcileJournalLibraryMirror', () => {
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

    it('removes stale mirror files, prunes empty month/year dirs, and writes expected visible entries', async () => {
      const mod = await import('./journalLibrary');
      const root = path.resolve('C:\\Documents\\LifeManager\\Journals');

      const vfs = createVirtualFs(
        {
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
      const root = path.resolve('C:\\Documents\\LifeManager\\EmptyJournals');
      const vfs = createVirtualFs({}, [root]);

      const result = await mod.reconcileJournalLibraryMirror(root, {});
      expect(result).toEqual({ removedFiles: 0, writtenFiles: 0 });
      expect(vfs.files.size).toBe(0);
    });

    it('rejects non-calendar dates like 2026-02-31 and removes misplaced mirror copies during reconcile (FOC-19)', async () => {
      const mod = await import('./journalLibrary');
      const root = path.resolve('C:\\Documents\\LifeManager\\Journals');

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

      expect(result).toEqual({ removedFiles: 2, writtenFiles: 1 });
      expect(vfs.files.has(path.join(root, '2026', '2026-03', '2026-04-01.md'))).toBe(false);
      expect(vfs.files.has(path.join(root, '2026', '2026-02', '2026-02-31.md'))).toBe(false);
      expect(vfs.files.get(path.join(root, '2026', '2026-04', '2026-04-01.md'))).toBe('real april entry');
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
        null,
        'C:\\Documents\\LifeManager\\Journals\\2026\\2026-12\\2026-12-19.md',
        '青柠汽水与晨跑记录',
      );
      expect(writeRes.success).toBe(true);

      const ftsRepo = createFtsIndexRepository(memDb);
      expect(ftsRepo.searchRecords({ query: '青柠汽水' }).some((r) => r.recordKey === 'journal:2026-12-19')).toBe(true);

      const upsertRes = await handlers.get('journal-library:upsert-entry')!(null, {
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

    const root = 'C:\\Documents\\LifeManager\\Journals';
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

    const writeV1Promise = writeHandler({}, filePath, 'v1-old');
    await vi.waitFor(() => {
      expect(mkdirCalls).toBe(1);
    });

    // While v1's mirror mkdir is blocked inside mirrorQueue, v2 commits to main DB
    const writeV2Promise = writeHandler({}, filePath, 'v2-latest');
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

    const readPromise = readHandler({}, filePath);
    await vi.waitFor(() => {
      expect(mkdirCalls).toBe(1);
    });

    const upsertV3Promise = upsertHandler({}, {
      date: '2026-03-18',
      lifeLog: 'v3-from-upsert',
      showInLibrary: true,
    });
    await vi.waitFor(() => {
      expect(journalsState.data.journals['2026-03-18']?.lifeLog).toBe('v3-from-upsert');
    });

    releaseReadMkdir();
    const [readRes, upsertRes] = await Promise.all([readPromise, upsertV3Promise]);
    expect(readRes).toEqual({ success: true, content: 'v2-latest' });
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

    const preRestoreWrite = writeHandler({}, filePath, 'v3-before-restore');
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

    const mainSender = { getURL: () => '', isDestroyed: () => false };
    const auxSender = { getURL: () => '', isDestroyed: () => false };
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
        'C:\\Documents\\LifeManager\\Journals\\2026\\2026-03\\2026-03-18.md',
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
});
