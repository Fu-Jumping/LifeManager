// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (...args: any[]) => Promise<any>>();

const listeners = new Map<string, Set<(...args: any[]) => void>>();

const ipcMainMock = Object.assign({
  handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
    handlers.set(channel, handler);
  }),
  removeHandler: vi.fn((channel: string) => {
    handlers.delete(channel);
  }),
  on: vi.fn((channel: string, listener: (...args: any[]) => void) => {
    if (!listeners.has(channel)) {
      listeners.set(channel, new Set());
    }
    listeners.get(channel)?.add(listener);
  }),
  removeListener: vi.fn((channel: string, listener: (...args: any[]) => void) => {
    listeners.get(channel)?.delete(listener);
  }),
  emit: (channel: string, ...args: any[]) => {
    listeners.get(channel)?.forEach((listener) => listener(...args));
  },
}, {});

const fsMock = {
  access: vi.fn(),
  mkdir: vi.fn(),
  readdir: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  stat: vi.fn(),
  lstat: vi.fn(),
  realpath: vi.fn(),
  rename: vi.fn(),
  rm: vi.fn(),
  unlink: vi.fn(),
};

const shellMock = {
  trashItem: vi.fn(),
  showItemInFolder: vi.fn(),
  openPath: vi.fn(),
};

const dialogMock = {
  showSaveDialog: vi.fn(),
};

const browserWindowInstances: any[] = [];

class BrowserWindowMock {
  static fromWebContents = vi.fn();

  webContents: {
    printToPDF: ReturnType<typeof vi.fn<() => Promise<Buffer>>>;
    getURL: () => string;
    isDestroyed: () => boolean;
  } = {
    printToPDF: vi.fn(async () => Buffer.from('pdf-bytes')),
    getURL: () => 'http://localhost:5173/',
    isDestroyed: () => false,
  };

  loadURL = vi.fn(async () => {});
  loadFile = vi.fn(async () => {});
  close = vi.fn();
  destroy = vi.fn();

  constructor(public options: any) {
    browserWindowInstances.push(this);
  }
}

vi.mock('node:fs/promises', () => ({
  default: fsMock,
}));

vi.mock('electron', () => {
  const electronMock = {
    ipcMain: ipcMainMock,
    app: {
      getPath: vi.fn((name: string) => {
        if (name === 'documents') return 'C:\\Documents';
        return 'C:\\UserData';
      }),
    },
    shell: shellMock,
    BrowserWindow: BrowserWindowMock,
    dialog: dialogMock,
  };

  return {
    ...electronMock,
    default: electronMock,
  };
});

const addAuthorizedMediaRootsMock = vi.fn((_rootsPath: string, roots: string[]) => roots);
const authorizeMediaFilesForSessionMock = vi.fn((filePaths: string[]) => filePaths);
const storeState = new Map<string, unknown>();

vi.mock('./mediaAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./mediaAccess')>();
  return {
    ...actual,
    addAuthorizedMediaRoots: (...args: [string, string[]]) => addAuthorizedMediaRootsMock(...args),
    authorizeMediaFilesForSession: (...args: [string[]]) => authorizeMediaFilesForSessionMock(...args),
  };
});

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn((key: string) => storeState.get(key));
    set = vi.fn((key: string, value: unknown) => {
      storeState.set(key, value);
    });
  },
}));

const makeDirent = (name: string, kind: 'file' | 'directory') => ({
  name,
  isFile: () => kind === 'file',
  isDirectory: () => kind === 'directory',
});

const createTrustedMainEvent = async () => {
  const { registerMainWindowSender } = await import('./ipcSenderGuard');
  const sender = {
    getURL: () => 'http://localhost:5173/',
    isDestroyed: () => false,
  };
  registerMainWindowSender(sender);
  return { sender, senderFrame: { parent: null } };
};

describe('electron notes handlers', () => {
  beforeEach(async () => {
    const { resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
    resetIpcSenderRegistryForTests();
    handlers.clear();
    listeners.clear();
    browserWindowInstances.length = 0;
    storeState.clear();
    addAuthorizedMediaRootsMock.mockClear();
    authorizeMediaFilesForSessionMock.mockClear();
    ipcMainMock.handle.mockClear();
    ipcMainMock.removeHandler.mockClear();
    ipcMainMock.on.mockClear();
    ipcMainMock.removeListener.mockClear();
    fsMock.access.mockReset();
    fsMock.mkdir.mockReset();
    fsMock.readdir.mockReset();
    fsMock.readFile.mockReset();
    fsMock.writeFile.mockReset();
    fsMock.stat.mockReset();
    fsMock.lstat.mockReset();
    fsMock.realpath.mockReset();
    fsMock.lstat.mockImplementation(async () => ({
      isFile: () => true,
      isDirectory: () => false,
      isSymbolicLink: () => false,
      size: 0,
    }));
    fsMock.realpath.mockImplementation(async (targetPath: string) => targetPath);
    fsMock.rename.mockReset();
    fsMock.rm.mockReset();
    fsMock.unlink.mockReset();
    shellMock.trashItem.mockReset();
    shellMock.showItemInFolder.mockReset();
    shellMock.openPath.mockReset();
    dialogMock.showSaveDialog.mockReset();
    BrowserWindowMock.fromWebContents.mockReset();
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173/';
  });

  afterEach(async () => {
    const { resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
    resetIpcSenderRegistryForTests();
  });

  it('buildFileTree keeps markdown files with uppercase extensions', async () => {
    const mod = await import('./notes');
    fsMock.readdir
      .mockResolvedValueOnce([
        makeDirent('A.MD', 'file'),
        makeDirent('ignore.txt', 'file'),
        makeDirent('folder', 'directory'),
      ])
      .mockResolvedValueOnce([]);

    const tree = await mod.buildFileTree('C:\\Documents\\青竹\\Notes');

    expect(tree.map((node) => node.title)).toContain('A.MD');
    expect(tree.map((node) => node.title)).toContain('folder');
    expect(tree.map((node) => node.title)).not.toContain('ignore.txt');
  });

  it('write-file rejects writing back to a missing target', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    fsMock.access.mockResolvedValue(undefined);
    fsMock.stat.mockRejectedValue(new Error('ENOENT'));

    const writeHandler = handlers.get('notes:write-file');
    const result = await writeHandler?.(await createTrustedMainEvent(), 'C:\\Documents\\青竹\\Notes\\missing.md', 'draft');

    expect(result).toMatchObject({
      success: false,
      code: 'NOTE_TARGET_MISSING',
    });
  });

  it('move rejects dragging a directory into its own descendant', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    fsMock.access.mockResolvedValue(undefined);
    fsMock.stat.mockImplementation(async (targetPath: string) => {
      if (targetPath.endsWith('folder')) {
        return { isDirectory: () => true, isFile: () => false };
      }
      if (targetPath.endsWith('nested')) {
        return { isDirectory: () => true, isFile: () => false };
      }
      throw new Error('ENOENT');
    });

    const moveHandler = handlers.get('notes:move');
    const result = await moveHandler?.(
      await createTrustedMainEvent(),
      'C:\\Documents\\青竹\\Notes\\folder',
      'C:\\Documents\\青竹\\Notes\\folder\\nested\\folder',
    );

    expect(result).toMatchObject({
      success: false,
      code: 'INVALID_MOVE_TARGET',
    });
  });

  it('search returns title matches before content matches with relative paths and excerpts', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    fsMock.access.mockResolvedValue(undefined);
    fsMock.readdir.mockImplementation(async (dirPath: string) => {
      if (dirPath === 'C:\\Documents\\青竹\\Notes') {
        return [
          makeDirent('.hidden', 'directory'),
          makeDirent('ignore.txt', 'file'),
          makeDirent('beta.md', 'file'),
          makeDirent('folder', 'directory'),
        ];
      }

      if (dirPath === 'C:\\Documents\\青竹\\Notes\\folder') {
        return [
          makeDirent('alpha-query.md', 'file'),
          makeDirent('gamma.md', 'file'),
        ];
      }

      if (dirPath === 'C:\\Documents\\青竹\\Notes\\.hidden') {
        return [makeDirent('secret.md', 'file')];
      }

      return [];
    });

    fsMock.readFile.mockImplementation(async (filePath: string) => {
      if (filePath.endsWith('beta.md')) {
        return '# Beta\nA note with Query in the body.';
      }

      if (filePath.endsWith('alpha-query.md')) {
        return '# Alpha\nNo body match needed.';
      }

      if (filePath.endsWith('gamma.md')) {
        return '# Gamma\nAnother query inside the content.';
      }

      if (filePath.endsWith('secret.md')) {
        return '# Secret\nquery';
      }

      throw new Error(`Unexpected readFile for ${filePath}`);
    });

    const searchHandler = handlers.get('notes:search');
    const result = await searchHandler?.({}, 'query', { limit: 50 });

    expect(result).toMatchObject({
      success: true,
    });
    expect(result?.results).toEqual([
      expect.objectContaining({
        title: 'alpha-query.md',
        relativePath: 'folder\\alpha-query.md',
        matchType: 'title',
      }),
      expect.objectContaining({
        title: 'beta.md',
        relativePath: 'beta.md',
        matchType: 'content',
      }),
      expect.objectContaining({
        title: 'gamma.md',
        relativePath: 'folder\\gamma.md',
        matchType: 'content',
      }),
    ]);
    expect(result?.results[1]?.excerpt.toLowerCase()).toContain('query');
    expect(fsMock.readFile).not.toHaveBeenCalledWith(expect.stringContaining('ignore.txt'));
    expect(fsMock.readFile).not.toHaveBeenCalledWith(expect.stringContaining('secret.md'));
  });

  it('search respects the result limit after applying title-first sorting', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    fsMock.access.mockResolvedValue(undefined);
    fsMock.readdir.mockResolvedValue([
      makeDirent('b-query.md', 'file'),
      makeDirent('a-query.md', 'file'),
      makeDirent('c.md', 'file'),
    ]);
    fsMock.readFile.mockImplementation(async (filePath: string) => {
      if (filePath.endsWith('c.md')) {
        return 'query appears only in the content';
      }

      return 'title already matches';
    });

    const searchHandler = handlers.get('notes:search');
    const result = await searchHandler?.({}, 'query', { limit: 2 });

    expect(result).toMatchObject({
      success: true,
      results: [
        expect.objectContaining({ title: 'a-query.md', matchType: 'title' }),
        expect.objectContaining({ title: 'b-query.md', matchType: 'title' }),
      ],
    });
    expect(result?.results).toHaveLength(2);
  });

  it('searchNotes supports multi-keyword queries and ranks by matched token coverage', async () => {
    const mod = await import('./notes');
    const root = 'C:\\Documents\\青竹\\Notes';

    fsMock.readdir.mockImplementation(async (dirPath: string) => {
      if (dirPath === root) {
        return [
          makeDirent('partial-hit.md', 'file'),
          makeDirent('single-hit.md', 'file'),
          makeDirent('projects', 'directory'),
        ];
      }

      if (dirPath === `${root}\\projects`) {
        return [makeDirent('thesis-outline.md', 'file')];
      }

      return [];
    });

    fsMock.readFile.mockImplementation(async (filePath: string) => {
      if (filePath.endsWith('thesis-outline.md')) {
        return '# 毕业论文开题提纲\n采用中文预分词与 BM25 排序实现本地全量检索。';
      }

      if (filePath.endsWith('partial-hit.md')) {
        return '# 中文预分词笔记\n这里只讨论了 BM25 排序。';
      }

      if (filePath.endsWith('single-hit.md')) {
        return '# 杂记\n仅仅提到了 BM25 算法。';
      }

      throw new Error(`Unexpected readFile for ${filePath}`);
    });

    const results = await mod.searchNotes(root, '开题提纲 中文预分词 BM25');

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      title: 'thesis-outline.md',
      relativePath: 'projects\\thesis-outline.md',
      matchType: 'content',
    });
    expect(results[0]?.excerpt).toContain('开题提纲');
    expect(Object.keys(results[0] ?? {}).sort()).toEqual([
      'excerpt',
      'matchType',
      'path',
      'relativePath',
      'title',
    ]);
    expect(results[1]).toMatchObject({
      title: 'partial-hit.md',
      relativePath: 'partial-hit.md',
      matchType: 'content',
    });

    const punctuationResults = await mod.searchNotes(root, '开题提纲，中文预分词/BM25');
    expect(punctuationResults[0]?.relativePath).toBe('projects\\thesis-outline.md');
  });

  it('export creates a dedicated hidden window and waits for the export-ready signal before printing', async () => {
    const mod = await import('./notes');
    const parentWindow = new BrowserWindowMock({ show: true });

    const exportPromise = mod.exportNoteToPdf({
      sourceWindow: parentWindow as any,
      noteFilePath: 'C:\\Documents\\青竹\\Notes\\active.md',
      outputPath: 'C:\\exports\\active.pdf',
      notesRoot: 'C:\\Documents\\青竹\\Notes',
    });

    const exportWindow = browserWindowInstances.at(-1);
    expect(exportWindow).toBeTruthy();
    expect(exportWindow.options.show).toBe(false);
    expect(exportWindow.webContents.printToPDF).not.toHaveBeenCalled();

    ipcMainMock.emit('notes:export-view-ready', { sender: exportWindow.webContents });

    await exportPromise;

    expect(exportWindow.loadURL).toHaveBeenCalledWith(
      expect.stringContaining('notes-export=1'),
    );
    expect(exportWindow.webContents.printToPDF).toHaveBeenCalledTimes(1);
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      expect.stringMatching(/^C:\\exports\\\.lm-[0-9a-f]+\.tmp$/),
      Buffer.from('pdf-bytes'),
      { flag: 'wx' },
    );
    expect(fsMock.rename).toHaveBeenCalledWith(
      expect.stringMatching(/^C:\\exports\\\.lm-[0-9a-f]+\.tmp$/),
      'C:\\exports\\active.pdf',
    );
  });

  it('persists note tags in the .lifemanager sidecar and reads them back', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    fsMock.readFile.mockRejectedValueOnce(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    const writeMeta = handlers.get('notes:write-meta');
    expect(writeMeta).toBeTruthy();
    const meta = { version: 1 as const, docs: { 'active.md': { tags: ['学习', '复盘'] } } };
    const writeResult = await writeMeta!(await createTrustedMainEvent(), meta);

    expect(writeResult.success).toBe(true);
    expect(fsMock.writeFile).toHaveBeenCalledWith(
      expect.stringContaining('.lifemanager'),
      expect.stringContaining('"学习"'),
      { encoding: 'utf-8', flag: 'wx' },
    );

    fsMock.readFile.mockResolvedValueOnce(JSON.stringify(meta));
    const readMeta = handlers.get('notes:read-meta');
    const readResult = await readMeta!();
    expect(readResult.success).toBe(true);
    expect(readResult.meta.docs['active.md'].tags).toEqual(['学习', '复盘']);
  });

  it('migrates and cleans up .lifemanager/note-meta.json tags and starred on rename, move and delete', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    let currentMeta: {
      version: number;
      docs: Record<string, { tags: string[]; starred?: boolean }>;
    } = {
      version: 1,
      docs: {
        'draft.md': { tags: ['重点'], starred: true },
        'folder\\nested.md': { tags: ['周报'], starred: true },
      },
    };

    fsMock.access.mockImplementation(async (targetPath: string) => {
      if (targetPath.endsWith('renamed.md')) {
        throw new Error('ENOENT');
      }
      return undefined;
    });
    fsMock.stat.mockImplementation(async (targetPath: string) => {
      if (targetPath.endsWith('\\Notes') || targetPath.endsWith('\\Notes\\archive')) {
        return { isDirectory: () => true, isFile: () => false };
      }
      return { isDirectory: () => false, isFile: () => true };
    });
    fsMock.readFile.mockImplementation(async () => JSON.stringify(currentMeta));
    fsMock.writeFile.mockImplementation(async (target: string, content: string) => {
      if (target.includes('.lifemanager') && !target.includes('undo-trash')) {
        currentMeta = JSON.parse(content);
      }
    });
    fsMock.rename.mockResolvedValue(undefined);
    shellMock.trashItem.mockResolvedValue(undefined);

    const mainEvent = await createTrustedMainEvent();
    const renameHandler = handlers.get('notes:rename')!;
    const renameRes = await renameHandler(
      mainEvent,
      'C:\\Documents\\青竹\\Notes\\draft.md',
      'C:\\Documents\\青竹\\Notes\\renamed.md',
    );
    expect(renameRes.success).toBe(true);
    expect(currentMeta.docs['draft.md']).toBeUndefined();
    expect(currentMeta.docs['renamed.md']).toEqual({ tags: ['重点'], starred: true });

    const moveHandler = handlers.get('notes:move')!;
    const moveRes = await moveHandler(
      mainEvent,
      'C:\\Documents\\青竹\\Notes\\renamed.md',
      'C:\\Documents\\青竹\\Notes\\archive\\renamed.md',
    );
    expect(moveRes.success).toBe(true);
    expect(currentMeta.docs['renamed.md']).toBeUndefined();
    expect(currentMeta.docs['archive\\renamed.md']).toEqual({ tags: ['重点'], starred: true });

    const deleteHandler = handlers.get('notes:delete')!;
    const deleteRes = await deleteHandler(mainEvent, 'C:\\Documents\\青竹\\Notes\\folder');
    expect(deleteRes.success).toBe(true);
    expect(currentMeta.docs['folder\\nested.md']).toBeUndefined();
    expect(currentMeta.docs['archive\\renamed.md']).toEqual({ tags: ['重点'], starred: true });
  });

  it('allows filenames starting with double dots such as ..todo.md inside notes root', async () => {
    const mod = await import('./notes');
    const root = 'C:\\Documents\\青竹\\Notes';

    expect(mod.resolvePathInRoot('..todo.md', root)).toBe(
      'C:\\Documents\\青竹\\Notes\\..todo.md',
    );
    expect(() => mod.resolvePathInRoot('..\\outside.md', root)).toThrow();
    expect(() => mod.resolvePathInRoot('..', root)).toThrow();
  });

  it('rejects invalid note names and existing directories on create/rename/move', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    fsMock.access.mockResolvedValue(undefined);
    const createHandler = handlers.get('notes:create')!;

    const mainEvent = await createTrustedMainEvent();
    for (const invalidTarget of [
      'C:\\Documents\\青竹\\Notes\\   ',
      'C:\\Documents\\青竹\\Notes\\bad:name.md',
      'C:\\Documents\\青竹\\Notes\\bad?.md',
      'C:\\Documents\\青竹\\Notes\\.hidden.md',
      'C:\\Documents\\青竹\\Notes\\folder\\',
    ]) {
      const res = await createHandler(mainEvent, invalidTarget, 'file');
      expect(res).toMatchObject({ success: false, code: 'INVALID_PATH' });
    }

    // Creating an already existing folder must fail with TARGET_ALREADY_EXISTS
    const dupDirRes = await createHandler(mainEvent, 'C:\\Documents\\青竹\\Notes\\existing-dir', 'directory');
    expect(dupDirRes).toMatchObject({ success: false, code: 'TARGET_ALREADY_EXISTS' });
    expect(fsMock.mkdir).not.toHaveBeenCalledWith('C:\\Documents\\青竹\\Notes\\existing-dir', expect.anything());

    // Rename & move also reject invalid target names
    const renameHandler = handlers.get('notes:rename')!;
    const invalidRename = await renameHandler(
      mainEvent,
      'C:\\Documents\\青竹\\Notes\\draft.md',
      'C:\\Documents\\青竹\\Notes\\.dotfile.md',
    );
    expect(invalidRename).toMatchObject({ success: false, code: 'INVALID_PATH' });

    const moveHandler = handlers.get('notes:move')!;
    const invalidMove = await moveHandler(
      mainEvent,
      'C:\\Documents\\青竹\\Notes\\draft.md',
      'C:\\Documents\\青竹\\Notes\\bad*name.md',
    );
    expect(invalidMove).toMatchObject({ success: false, code: 'INVALID_PATH' });
  });

  it('allows case-only in-place rename on Windows without TARGET_ALREADY_EXISTS', async () => {
    if (process.platform !== 'win32') return;

    const mod = await import('./notes');
    mod.setupNotesHandlers();

    let currentMeta: {
      version: number;
      docs: Record<string, { tags: string[]; starred?: boolean }>;
    } = {
      version: 1,
      docs: {
        'note.md': { tags: ['重点'], starred: true },
      },
    };

    // Simulate case-insensitive Windows filesystem where Note.md resolves to existing note.md
    fsMock.access.mockResolvedValue(undefined);
    fsMock.stat.mockImplementation(async (targetPath: string) => {
      if (targetPath.endsWith('\\Notes')) {
        return { isDirectory: () => true, isFile: () => false };
      }
      return { isDirectory: () => false, isFile: () => true };
    });
    fsMock.readFile.mockResolvedValue(JSON.stringify(currentMeta));
    fsMock.writeFile.mockImplementation(async (target: string, content: string) => {
      if (target.includes('.lifemanager') && !target.includes('undo-trash')) {
        currentMeta = JSON.parse(content);
      }
    });
    fsMock.rename.mockResolvedValue(undefined);

    const renameHandler = handlers.get('notes:rename')!;
    const result = await renameHandler(
      await createTrustedMainEvent(),
      'C:\\Documents\\青竹\\Notes\\note.md',
      'C:\\Documents\\青竹\\Notes\\Note.md',
    );

    expect(result).toEqual({ success: true });
    expect(fsMock.rename).toHaveBeenCalledWith(
      'C:\\Documents\\青竹\\Notes\\note.md',
      'C:\\Documents\\青竹\\Notes\\Note.md',
    );
    expect(currentMeta.docs['note.md']).toBeUndefined();
    expect(currentMeta.docs['Note.md']).toEqual({ tags: ['重点'], starred: true });
  });

  it('cleans up export timer on load failure and rejects immediately on export-view-error without printing PDF', async () => {
    vi.useFakeTimers();
    const unhandledRejections: unknown[] = [];
    const rejectionListener = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', rejectionListener);

    try {
      const mod = await import('./notes');
      const parentWindow = new BrowserWindowMock({ show: true });

      // Case 1: explicit export-view-error rejects immediately without printing PDF
      const exportPromise = mod.exportNoteToPdf({
        sourceWindow: parentWindow as any,
        noteFilePath: 'C:\\Documents\\青竹\\Notes\\active.md',
        outputPath: 'C:\\exports\\active.pdf',
        notesRoot: 'C:\\Documents\\青竹\\Notes',
      });
      const exportWindow = browserWindowInstances.at(-1)!;
      ipcMainMock.emit('notes:export-view-error', { sender: exportWindow.webContents }, '加载笔记失败');

      await expect(exportPromise).rejects.toThrow('加载笔记失败');
      expect(exportWindow.webContents.printToPDF).not.toHaveBeenCalled();
      expect(fsMock.writeFile).not.toHaveBeenCalled();
      expect(exportWindow.destroy).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(6000);
      expect(unhandledRejections).toHaveLength(0);

      // Case 2: loadNotesExportWindow fails -> readyPromise timeout is cancelled and causes no unhandledRejection
      const loadSpy = vi.fn(async () => {
        throw new Error('ERR_CONNECTION_REFUSED');
      });
      const nextWindowIndex = browserWindowInstances.length;
      const origPush = browserWindowInstances.push.bind(browserWindowInstances);
      const pushSpy = vi.spyOn(browserWindowInstances, 'push').mockImplementation((...items) => {
        for (const item of items) {
          item.loadURL = loadSpy;
        }
        return origPush(...items);
      });

      try {
        const failedLoadPromise = mod.exportNoteToPdf({
          sourceWindow: parentWindow as any,
          noteFilePath: 'C:\\Documents\\青竹\\Notes\\active.md',
          outputPath: 'C:\\exports\\active2.pdf',
          notesRoot: 'C:\\Documents\\青竹\\Notes',
        });
        await expect(failedLoadPromise).rejects.toThrow('ERR_CONNECTION_REFUSED');
      } finally {
        pushSpy.mockRestore();
      }

      const secondExportWindow = browserWindowInstances[nextWindowIndex]!;
      expect(secondExportWindow.destroy).toHaveBeenCalledTimes(1);
      expect(secondExportWindow.webContents.printToPDF).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(6000);
      expect(unhandledRejections).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', rejectionListener);
      vi.useRealTimers();
    }
  });

  it('honors LM_NOTES_ROOT env override before config store and default documents directory', async () => {
    const prev = process.env.LM_NOTES_ROOT;
    const isolatedNotesPath = 'D:\\TempIsolatedNotes\\Custom';
    process.env.LM_NOTES_ROOT = isolatedNotesPath;
    try {
      const mod = await import('./notes');
      expect(mod.getNotesRoot()).toBe(isolatedNotesPath);
    } finally {
      if (prev === undefined) {
        delete process.env.LM_NOTES_ROOT;
      } else {
        process.env.LM_NOTES_ROOT = prev;
      }
    }
  });

  it('does not fall back to permanent delete when trashItem fails with EBUSY or EPERM, and succeeds on star-only meta write', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    fsMock.access.mockResolvedValue(undefined);
    fsMock.stat.mockResolvedValue({ isDirectory: () => false, isFile: () => true });

    const busyError = Object.assign(new Error('Resource busy'), { code: 'EBUSY' });
    shellMock.trashItem.mockRejectedValueOnce(busyError);

    const mainEvent = await createTrustedMainEvent();
    const deleteHandler = handlers.get('notes:delete')!;
    const deleteRes = await deleteHandler(mainEvent, 'C:\\Documents\\青竹\\Notes\\locked.md');
    expect(deleteRes.success).toBe(false);
    for (const call of fsMock.rm.mock.calls) {
      expect(String(call[0])).toContain('undo-trash');
    }
    expect(fsMock.unlink).not.toHaveBeenCalled();

    const permError = Object.assign(new Error('Permission denied'), { code: 'EPERM' });
    shellMock.trashItem.mockRejectedValueOnce(permError);
    const permRes = await deleteHandler(mainEvent, 'C:\\Documents\\青竹\\Notes\\locked.md');
    expect(permRes.success).toBe(false);
    for (const call of fsMock.rm.mock.calls) {
      expect(String(call[0])).toContain('undo-trash');
    }
    expect(fsMock.unlink).not.toHaveBeenCalled();

    const initialMeta = { version: 1 as const, docs: { 'note.md': { tags: ['重点'], starred: false } } };
    fsMock.readFile.mockResolvedValueOnce(JSON.stringify(initialMeta));
    fsMock.readdir.mockClear();
    const writeMeta = handlers.get('notes:write-meta')!;
    const metaRes = await writeMeta(mainEvent, {
      version: 1,
      docs: { 'note.md': { tags: ['重点'], starred: true } },
    });
    expect(metaRes.success).toBe(true);
    expect(fsMock.readdir).not.toHaveBeenCalled();
  });

  it('NOTES-3: rejects stale notes:write-meta whose expectedRootPath does not match active root and drains previous root queue in notes:set-root', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    const rootA = 'C:\\Documents\\青竹\\Notes';
    const rootB = 'D:\\WorkspaceB\\Notes';
    fsMock.access.mockResolvedValue(undefined);
    fsMock.stat.mockResolvedValue({ isDirectory: () => false, isFile: () => true });
    fsMock.mkdir.mockResolvedValue(undefined);
    fsMock.readdir.mockResolvedValue([]);
    fsMock.readFile.mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));

    const writeMeta = handlers.get('notes:write-meta')!;
    const setRoot = handlers.get('notes:set-root')!;

    // 1) Start a slow write-meta on RootA, then immediately call set-root(RootB).
    let releaseRootAWrite!: () => void;
    let writeCount = 0;
    const writtenPaths: string[] = [];
    fsMock.writeFile.mockImplementation(async (targetPath: string) => {
      writtenPaths.push(String(targetPath));
      writeCount += 1;
      if (writeCount === 1) {
        await new Promise<void>((resolve) => {
          releaseRootAWrite = resolve;
        });
      }
    });
    fsMock.rename.mockResolvedValue(undefined);

    const mainEvent = await createTrustedMainEvent();
    const rootAWritePromise = writeMeta(mainEvent, {
      version: 1,
      docs: { 'a.md': { tags: ['A组'], starred: true } },
      expectedRootPath: rootA,
    });
    await vi.waitFor(() => {
      expect(writtenPaths.length).toBe(1);
    });
    expect(writtenPaths[0]).toContain(rootA);

    // Calling set-root(RootB) must wait for RootA's queued write before switching notesRootPath.
    fsMock.lstat.mockResolvedValue({ isSymbolicLink: () => false, isDirectory: () => true });
    const setRootPromise = setRoot(mainEvent, rootB);
    await Promise.resolve();
    expect(mod.getNotesRoot()).toBe(rootA);

    releaseRootAWrite();
    const [rootAWriteRes, setRootRes] = await Promise.all([rootAWritePromise, setRootPromise]);
    expect(rootAWriteRes).toEqual({ success: true });
    expect(setRootRes).toEqual({ success: true, rootPath: rootB });
    expect(mod.getNotesRoot()).toBe(rootB);

    // 2) Now that active root is RootB, any late write-meta with expectedRootPath = RootA (payload or 2nd arg) must be rejected without touching RootB.
    fsMock.writeFile.mockClear();
    const stalePayloadRes = await writeMeta(mainEvent, {
      version: 1,
      docs: { 'a.md': { tags: ['脏数据'], starred: true } },
      expectedRootPath: rootA,
    });
    expect(stalePayloadRes).toMatchObject({
      success: false,
      code: 'STALE_NOTES_ROOT',
    });
    expect(fsMock.writeFile).not.toHaveBeenCalled();

    const staleArgRes = await writeMeta(
      mainEvent,
      { version: 1, docs: { 'a.md': { tags: ['脏数据2'] } } },
      rootA,
    );
    expect(staleArgRes).toMatchObject({
      success: false,
      code: 'STALE_NOTES_ROOT',
    });
    expect(fsMock.writeFile).not.toHaveBeenCalled();

    // 3) Valid write-meta matching RootB succeeds and writes ONLY to RootB (without leaking expectedRootPath to disk).
    let savedJson = '';
    fsMock.writeFile.mockImplementationOnce(async (_target: string, content: string) => {
      savedJson = content;
    });
    const validRootBRes = await writeMeta(mainEvent, {
      version: 1,
      docs: { 'b.md': { tags: ['B组'] } },
      expectedRootPath: rootB,
    });
    expect(validRootBRes).toEqual({ success: true });
    expect(JSON.parse(savedJson)).toEqual({
      version: 1,
      docs: { 'b.md': { tags: ['B组'] } },
    });
  });

  it('NOTES-5: extracts HTML <img> src attributes in linear time and pre-authorizes resized local images before PDF export', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    const sampleMarkdown = [
      '![md](C:\\Pics\\md-folder\\a.png)',
      '<img src="C:\\Pics\\resized-double\\b.jpg" width="320" />',
      "<IMG height='200' SRC='file:///D:/Pics/resized-single/c.webp'>",
      '<img alt="a > b" data-src="C:\\Pics\\ignored\\no.png" src="lifemanager-file://E/Pics/custom-proto/d &amp; e.png" />',
      '<img src=C:/Pics/unquoted/f.png width=240>',
      // Unclosed attribute must not backtrack or hang
      `<img src="${'a'.repeat(50_000)}`,
    ].join('\n');

    const startedAt = Date.now();
    const htmlSources = mod.extractHtmlImgSources(sampleMarkdown);
    const elapsedMs = Date.now() - startedAt;
    expect(elapsedMs).toBeLessThan(200);
    expect(htmlSources).toEqual([
      'C:\\Pics\\resized-double\\b.jpg',
      'file:///D:/Pics/resized-single/c.webp',
      'lifemanager-file://E/Pics/custom-proto/d & e.png',
      'C:/Pics/unquoted/f.png',
    ]);

    const combined = mod.extractNoteImageSources(sampleMarkdown);
    expect(combined).toContain('C:\\Pics\\md-folder\\a.png');
    expect(combined).toContain('C:\\Pics\\resized-double\\b.jpg');

    // End-to-end notes:export-pdf pre-authorization check
    const { registerMainWindowSender } = await import('./ipcSenderGuard');
    const sourceWindow = new BrowserWindowMock({ show: true });
    sourceWindow.webContents.getURL = () => 'http://localhost:5173/';
    sourceWindow.webContents.isDestroyed = () => false;
    registerMainWindowSender(sourceWindow.webContents);
    BrowserWindowMock.fromWebContents.mockReturnValue(sourceWindow);
    dialogMock.showSaveDialog.mockResolvedValue({
      canceled: false,
      filePath: 'C:\\exports\\resized.pdf',
    });
    fsMock.access.mockResolvedValue(undefined);
    fsMock.stat.mockResolvedValue({ isDirectory: () => false, isFile: () => true });
    fsMock.mkdir.mockResolvedValue(undefined);
    fsMock.writeFile.mockResolvedValue(undefined);
    fsMock.rename.mockResolvedValue(undefined);
    fsMock.readFile.mockResolvedValueOnce(
      [
        '# Resized Images',
        '<img src="C:\\Documents\\青竹\\Notes\\assets\\hero.png" width="420" />',
        "<img width='280' src='lifemanager-file://C/Documents/青竹/Notes/assets/photo.webp' />",
        '<img src="C:\\Users\\demo\\Pictures\\outside\\blocked.png" width="240" />',
      ].join('\n'),
    );

    const exportPdfHandler = handlers.get('notes:export-pdf')!;
    const exportPromise = exportPdfHandler(
      { sender: sourceWindow.webContents, senderFrame: { parent: null } },
      { filePath: 'C:\\Documents\\青竹\\Notes\\with-images.md' },
    );

    await vi.waitFor(() => {
      expect(browserWindowInstances.length).toBeGreaterThanOrEqual(2);
    });
    const exportWindow = browserWindowInstances.at(-1)!;
    ipcMainMock.emit('notes:export-view-ready', { sender: exportWindow.webContents });

    const exportRes = await exportPromise;
    expect(exportRes).toEqual({
      success: true,
      filePath: 'C:\\exports\\resized.pdf',
    });
    expect(addAuthorizedMediaRootsMock).not.toHaveBeenCalled();
    expect(authorizeMediaFilesForSessionMock).toHaveBeenCalledTimes(1);
    const authorizedFiles = authorizeMediaFilesForSessionMock.mock.calls[0]?.[0] ?? [];
    expect(authorizedFiles.map((p: string) => p.replace(/\\/g, '/'))).toEqual(
      expect.arrayContaining([
        'C:/Documents/青竹/Notes/assets/hero.png',
        'C:/Documents/青竹/Notes/assets/photo.webp',
      ]),
    );
    expect(authorizedFiles.map((p: string) => p.replace(/\\/g, '/'))).not.toContain(
      'C:/Users/demo/Pictures/outside/blocked.png',
    );
  });

  it('NOTES-7: treats transient note-meta.json write lock as non-fatal warning after rename/move already succeeded on disk', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      const existingMeta = {
        version: 1,
        docs: {
          'draft.md': { tags: ['重点'], starred: true },
          'renamed.md': { tags: ['重点'], starred: true },
        },
      };

      fsMock.access.mockImplementation(async (targetPath: string) => {
        if (targetPath.endsWith('renamed.md') || targetPath.endsWith('archive\\renamed.md')) {
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        }
        return undefined;
      });
      fsMock.stat.mockImplementation(async (targetPath: string) => {
        if (targetPath.endsWith('\\Notes') || targetPath.endsWith('\\Notes\\archive')) {
          return { isDirectory: () => true, isFile: () => false };
        }
        return { isDirectory: () => false, isFile: () => true };
      });
      fsMock.readFile.mockResolvedValue(JSON.stringify(existingMeta));
      fsMock.rename.mockResolvedValue(undefined);
      // Simulate AV/cloud sync locking .lifemanager/note-meta.json while note rename/move itself succeeds
      fsMock.writeFile.mockRejectedValue(Object.assign(new Error('EBUSY: note-meta locked'), { code: 'EBUSY' }));

      const mainEvent = await createTrustedMainEvent();
      const renameHandler = handlers.get('notes:rename')!;
      const renameRes = await renameHandler(
        mainEvent,
        'C:\\Documents\\青竹\\Notes\\draft.md',
        'C:\\Documents\\青竹\\Notes\\renamed.md',
      );
      expect(renameRes).toEqual({
        success: true,
        warning: expect.stringContaining('标签与星标'),
      });
      expect(fsMock.rename).toHaveBeenCalledWith(
        'C:\\Documents\\青竹\\Notes\\draft.md',
        'C:\\Documents\\青竹\\Notes\\renamed.md',
      );
      expect(warnSpy).toHaveBeenCalledWith(
        '[notes] Metadata migration after rename failed:',
        expect.objectContaining({ code: 'EBUSY' }),
      );

      warnSpy.mockClear();
      const moveHandler = handlers.get('notes:move')!;
      const moveRes = await moveHandler(
        mainEvent,
        'C:\\Documents\\青竹\\Notes\\renamed.md',
        'C:\\Documents\\青竹\\Notes\\archive\\renamed.md',
      );
      expect(moveRes).toEqual({
        success: true,
        warning: expect.stringContaining('标签与星标'),
      });
      expect(fsMock.rename).toHaveBeenCalledWith(
        'C:\\Documents\\青竹\\Notes\\renamed.md',
        'C:\\Documents\\青竹\\Notes\\archive\\renamed.md',
      );
      expect(warnSpy).toHaveBeenCalledWith(
        '[notes] Metadata migration after move failed:',
        expect.objectContaining({ code: 'EBUSY' }),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('NT-12: notes:export-pdf rejects root/internal paths and missing/non-file targets before opening Save Dialog', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    const { registerMainWindowSender } = await import('./ipcSenderGuard');
    const sourceWindow = new BrowserWindowMock({ show: true });
    sourceWindow.webContents.getURL = () => 'http://localhost:5173/';
    sourceWindow.webContents.isDestroyed = () => false;
    registerMainWindowSender(sourceWindow.webContents);
    BrowserWindowMock.fromWebContents.mockReturnValue(sourceWindow);
    fsMock.access.mockResolvedValue(undefined);
    dialogMock.showSaveDialog.mockClear();
    fsMock.readFile.mockClear();

    const exportPdfHandler = handlers.get('notes:export-pdf')!;

    // 1) Internal .lifemanager path rejected before Save Dialog and readFile
    const internalRes = await exportPdfHandler(
      { sender: sourceWindow.webContents, senderFrame: { parent: null } },
      { filePath: 'C:\\Documents\\青竹\\Notes\\.lifemanager\\note-meta.json' },
    );
    expect(internalRes.success).toBe(false);
    expect(internalRes.code).toBe('INVALID_PATH');
    expect(dialogMock.showSaveDialog).not.toHaveBeenCalled();
    expect(fsMock.readFile).not.toHaveBeenCalled();

    // 2) Notes root directory itself rejected before Save Dialog
    const rootRes = await exportPdfHandler(
      { sender: sourceWindow.webContents, senderFrame: { parent: null } },
      { filePath: 'C:\\Documents\\青竹\\Notes' },
    );
    expect(rootRes.success).toBe(false);
    expect(rootRes.code).toBe('INVALID_PATH');
    expect(dialogMock.showSaveDialog).not.toHaveBeenCalled();

    // 3) Missing file rejected with NOTE_TARGET_MISSING before Save Dialog
    fsMock.stat.mockRejectedValueOnce(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    const missingRes = await exportPdfHandler(
      { sender: sourceWindow.webContents, senderFrame: { parent: null } },
      { filePath: 'C:\\Documents\\青竹\\Notes\\deleted.md' },
    );
    expect(missingRes.success).toBe(false);
    expect(missingRes.code).toBe('NOTE_TARGET_MISSING');
    expect(dialogMock.showSaveDialog).not.toHaveBeenCalled();

    // 4) Directory target rejected with NOTE_TARGET_NOT_FILE before Save Dialog
    fsMock.stat.mockResolvedValueOnce({ isDirectory: () => true, isFile: () => false });
    const dirRes = await exportPdfHandler(
      { sender: sourceWindow.webContents, senderFrame: { parent: null } },
      { filePath: 'C:\\Documents\\青竹\\Notes\\folder' },
    );
    expect(dirRes.success).toBe(false);
    expect(dirRes.code).toBe('NOTE_TARGET_NOT_FILE');
    expect(dialogMock.showSaveDialog).not.toHaveBeenCalled();
  });

  it('T02-05 & T02-06: cleanupAllExportWindows 销毁导出窗口且 drainNotesRootQueue 排空目录写队列', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    expect(typeof mod.cleanupAllExportWindows).toBe('function');
    expect(typeof mod.drainNotesRootQueue).toBe('function');

    // Calling cleanupAllExportWindows & drainNotesRootQueue on clean state resolves safely
    mod.cleanupAllExportWindows();
    await expect(mod.drainNotesRootQueue()).resolves.toBeUndefined();

    // Enqueue serialized notes operations and ensure drainNotesRootQueue waits until all complete
    let releaseFirstWrite!: () => void;
    const firstWriteStarted = new Promise<void>((resolve) => {
      fsMock.writeFile.mockImplementationOnce(
        () =>
          new Promise<void>((resolveWrite) => {
            resolve();
            releaseFirstWrite = resolveWrite;
          }),
      );
    });

    fsMock.stat.mockResolvedValue({ isFile: () => true, isDirectory: () => false });
    fsMock.readFile.mockResolvedValueOnce('# Existing');
    const writeHandler = handlers.get('notes:write-file')!;
    const pendingWrite = writeHandler(await createTrustedMainEvent(), 'C:\\Documents\\青竹\\Notes\\queued.md', '# Queued');
    await firstWriteStarted;

    let drained = false;
    const drainPromise = mod.drainNotesRootQueue().then(() => {
      drained = true;
    });
    await Promise.resolve();
    expect(drained).toBe(false);

    releaseFirstWrite();
    await Promise.all([pendingWrite, drainPromise]);
    expect(drained).toBe(true);
  });

  it('T10-08: extractNoteImageSources 解码 &amp;，resolveNoteImageFilePath 仅允许笔记根目录内的相对图片路径', async () => {
    const mod = await import('./notes');
    const sources = mod.extractNoteImageSources(
      '![alt](assets/pic.png?w=100&amp;h=200)\n<img src="./sub/a&amp;b.jpg" />',
    );
    expect(sources).toEqual(['assets/pic.png?w=100&h=200', './sub/a&b.jpg']);

    const notesRoot = 'C:\\Documents\\青竹\\Notes';
    const noteFilePath = 'C:\\Documents\\青竹\\Notes\\folder\\note.md';
    expect(mod.resolveNoteImageFilePath('./img/a.png?v=1', noteFilePath, notesRoot)).toBe(
      'C:\\Documents\\青竹\\Notes\\folder\\img\\a.png',
    );
    expect(mod.resolveNoteImageFilePath('../shared.png#hash', noteFilePath, notesRoot)).toBe(
      'C:\\Documents\\青竹\\Notes\\shared.png',
    );
    // Traversal outside notesRoot or targeting .lifemanager must return null
    expect(mod.resolveNoteImageFilePath('../../secret.png', noteFilePath, notesRoot)).toBeNull();
    expect(
      mod.resolveNoteImageFilePath('../.lifemanager/secret.png', noteFilePath, notesRoot),
    ).toBeNull();
    expect(mod.resolveNoteImageFilePath('https://example.com/a.png', noteFilePath, notesRoot)).toBeNull();
  });

  it('T10-09: notes:import 拒绝目录（含 .md 后缀文件夹）与非 .md 文件并给出明确中文错误', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    const importHandler = handlers.get('notes:import')!;
    fsMock.stat.mockResolvedValueOnce({
      isDirectory: () => true,
      isFile: () => false,
    });

    const mainEvent = await createTrustedMainEvent();
    const dirImportRes = await importHandler(
      mainEvent,
      'C:\\Temp\\fake.md',
      'C:\\Documents\\青竹\\Notes',
    );
    expect(dirImportRes.success).toBe(false);
    expect(dirImportRes.error).toMatch(/文件夹|目录|不支持/);

    fsMock.stat.mockResolvedValueOnce({
      isDirectory: () => false,
      isFile: () => true,
    });

    const nonMdImportRes = await importHandler(
      mainEvent,
      'C:\\Temp\\readme.txt',
      'C:\\Documents\\青竹\\Notes',
    );
    expect(nonMdImportRes.success).toBe(false);
    expect(nonMdImportRes.error).toMatch(/\.md/);
  });

  it('T10-11: notes:read-file decodes UTF-16 LE/BE BOM and UTF-8 BOM buffers cleanly', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();

    fsMock.access.mockResolvedValue(undefined);
    fsMock.stat.mockResolvedValue({ isFile: () => true, isDirectory: () => false, size: 128 });

    const readHandler = handlers.get('notes:read-file')!;
    const targetPath = 'C:\\Documents\\青竹\\Notes\\unicode.md';

    // UTF-16 LE BOM (FF FE)
    const utf16LeBody = Buffer.from('# 中文笔记 UTF16LE', 'utf16le');
    fsMock.readFile.mockResolvedValueOnce(Buffer.concat([Buffer.from([0xff, 0xfe]), utf16LeBody]));
    const leRes = await readHandler({}, targetPath);
    expect(leRes).toMatchObject({ success: true, content: '# 中文笔记 UTF16LE' });

    // UTF-16 BE BOM (FE FF)
    const utf16BeBody = Buffer.from('# 中文笔记 UTF16BE', 'utf16le');
    utf16BeBody.swap16();
    fsMock.readFile.mockResolvedValueOnce(Buffer.concat([Buffer.from([0xfe, 0xff]), utf16BeBody]));
    const beRes = await readHandler({}, targetPath);
    expect(beRes).toMatchObject({ success: true, content: '# 中文笔记 UTF16BE' });

    // UTF-8 BOM (EF BB BF)
    fsMock.readFile.mockResolvedValueOnce(
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('# 中文笔记 UTF8BOM', 'utf-8')]),
    );
    const utf8BomRes = await readHandler({}, targetPath);
    expect(utf8BomRes).toMatchObject({ success: true, content: '# 中文笔记 UTF8BOM' });
  });

  it('LM-087, LM-088, LM-090: blocks out-of-root absolute image paths, oversized writes, and unsafe set-root targets', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();
    const notesRoot = 'C:\\Documents\\青竹\\Notes';
    const noteFile = 'C:\\Documents\\青竹\\Notes\\demo.md';

    expect(mod.resolveNoteImageFilePath('file:///C:/Users/sky/Pictures/id.png', noteFile, notesRoot)).toBeNull();
    expect(mod.resolveNoteImageFilePath('C:\\Users\\sky\\Desktop\\secret.png', noteFile, notesRoot)).toBeNull();
    expect(mod.resolveNoteImageFilePath('./assets/ok.png', noteFile, notesRoot)).toContain('assets');

    const mainEvent = await createTrustedMainEvent();
    const writeHandler = handlers.get('notes:write-file')!;
    const badType = await writeHandler(mainEvent, noteFile, 123 as unknown as string);
    expect(badType).toMatchObject({ success: false, code: 'INVALID_PATH' });
    const tooLarge = await writeHandler(mainEvent, noteFile, 'x'.repeat(20 * 1024 * 1024 + 1));
    expect(tooLarge).toMatchObject({ success: false, code: 'INVALID_PATH' });

    const setRootHandler = handlers.get('notes:set-root')!;
    expect(await setRootHandler(mainEvent, '   ')).toMatchObject({ success: false, code: 'INVALID_PATH' });
    expect(await setRootHandler(mainEvent, 'C:\\')).toMatchObject({ success: false, code: 'INVALID_PATH' });
    expect(await setRootHandler(mainEvent, 'C:\\Documents\\青竹\\Journals')).toMatchObject({
      success: false,
      code: 'INVALID_PATH',
    });
  });

  it('defaults to Documents/青竹/Notes on clean installs and falls back to legacy Documents/LifeManager/Notes when it exists', async () => {
    const fsReal = await import('node:fs');
    const os = await import('node:os');
    const pathMod = await import('node:path');
    const electronMod = await import('electron');
    const mod = await import('./notes');

    const prevNotesRoot = process.env.LM_NOTES_ROOT;
    delete process.env.LM_NOTES_ROOT;
    const tempDocs = fsReal.mkdtempSync(pathMod.join(os.tmpdir(), 'qingzhu-notes-root-'));
    const getPathSpy = vi.spyOn(electronMod.app, 'getPath').mockImplementation((name: string) =>
      name === 'documents' ? tempDocs : pathMod.join(tempDocs, 'UserData'));

    try {
      expect(mod.getNotesRoot()).toBe(pathMod.join(tempDocs, '青竹', 'Notes'));

      const legacyNotes = pathMod.join(tempDocs, 'LifeManager', 'Notes');
      fsReal.mkdirSync(legacyNotes, { recursive: true });
      expect(mod.getNotesRoot()).toBe(legacyNotes);

      const nextNotes = pathMod.join(tempDocs, '青竹', 'Notes');
      fsReal.mkdirSync(nextNotes, { recursive: true });
      expect(mod.getNotesRoot()).toBe(nextNotes);
    } finally {
      getPathSpy.mockRestore();
      if (prevNotesRoot !== undefined) process.env.LM_NOTES_ROOT = prevNotesRoot;
      fsReal.rmSync(tempDocs, { recursive: true, force: true });
    }
  });

  it('IPC-03 & IPC-06: blocks notes:set-root overlapping Documents/青竹/Journals and binds notes-export notes:read-file to URL filePath', async () => {
    const prevJournalRoot = process.env.LM_JOURNAL_ROOT;
    delete process.env.LM_JOURNAL_ROOT;
    const mod = await import('./notes');
    const senderGuard = await import('./ipcSenderGuard');
    const { registerMainWindowSender, registerAuxiliaryWindowSender } = senderGuard;

    const mainSender = {
      getURL: () => 'http://localhost:5173/',
      isDestroyed: () => false,
    };
    const mainEvent = { sender: mainSender, senderFrame: { parent: null } };
    registerMainWindowSender(mainSender);
    mod.setupNotesHandlers();

    try {
      const setRootHandler = handlers.get('notes:set-root')!;
      expect(await setRootHandler(mainEvent, 'C:\\Documents\\青竹\\Journals')).toMatchObject({
        success: false,
        code: 'INVALID_PATH',
      });
      expect(await setRootHandler(mainEvent, 'C:\\Documents\\青竹\\Journals\\sub')).toMatchObject({
        success: false,
        code: 'INVALID_PATH',
      });

      const root = mod.getNotesRoot();
      const targetNote = `${root}\\target.md`;
      const otherNote = `${root}\\secret.md`;
      fsMock.stat.mockResolvedValue({ isFile: () => true, size: 12, mtimeMs: 100 });
      fsMock.lstat.mockResolvedValue({ isSymbolicLink: () => false, isFile: () => true, isDirectory: () => false });
      fsMock.realpath.mockImplementation(async (p: string) => p);
      fsMock.readFile.mockResolvedValue(Buffer.from('# Target', 'utf8'));

      const exportSender = {
        getURL: () => `http://localhost:5173/?notes-export=1&filePath=${encodeURIComponent(targetNote)}`,
        isDestroyed: () => false,
      };
      registerAuxiliaryWindowSender(exportSender, 'notes-export');
      const exportEvent = { sender: exportSender, senderFrame: { parent: null } };

      const readHandler = handlers.get('notes:read-file')!;
      expect(await readHandler(exportEvent, otherNote)).toMatchObject({
        success: false,
        code: 'INVALID_PATH',
      });
      expect(await readHandler(exportEvent, targetNote)).toMatchObject({
        success: true,
        content: '# Target',
      });

      const missingParamSender = {
        getURL: () => 'http://localhost:5173/?notes-export=1',
        isDestroyed: () => false,
      };
      registerAuxiliaryWindowSender(missingParamSender, 'notes-export');
      expect(await readHandler({ sender: missingParamSender, senderFrame: { parent: null } }, targetNote)).toMatchObject({
        success: false,
        code: 'INVALID_PATH',
      });
    } finally {
      if (prevJournalRoot !== undefined) process.env.LM_JOURNAL_ROOT = prevJournalRoot;
    }
  });

  it('AUD-027: rejects unversioned notes:write-file overwrite when existing non-empty file differs', async () => {
    const mod = await import('./notes');
    const { registerMainWindowSender } = await import('./ipcSenderGuard');
    const mainSender = { getURL: () => 'http://localhost:5173/', isDestroyed: () => false };
    const mainEvent = { sender: mainSender, senderFrame: { parent: null } };
    registerMainWindowSender(mainSender);
    mod.setupNotesHandlers();
    const root = mod.getNotesRoot();
    const notePath = `${root}\\restored.md`;
    fsMock.stat.mockResolvedValue({ isFile: () => true, size: 22, mtimeMs: 100 });
    fsMock.lstat.mockResolvedValue({ isSymbolicLink: () => false, isFile: () => true, isDirectory: () => false });
    fsMock.realpath.mockImplementation(async (p: string) => p);
    fsMock.readFile.mockResolvedValue(Buffer.from('# Restored From Backup', 'utf8'));
    fsMock.mkdir.mockResolvedValue(undefined);
    fsMock.writeFile.mockResolvedValue(undefined);
    fsMock.rename.mockResolvedValue(undefined);
    const writeHandler = handlers.get('notes:write-file')!;
    const res = await writeHandler(mainEvent, notePath, '# Stale Renderer Draft');
    expect(res).toMatchObject({
      success: false,
      code: 'NOTE_EXTERNAL_CONFLICT',
    });
  });
});
