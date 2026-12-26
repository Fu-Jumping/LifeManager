// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureSchema } from './storage/schema';
import { createFtsIndexRepository } from './storage/ftsIndexRepository';

const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
let tempRoot = '';
let notesRoot = '';
let externalImportDir = '';
let sqliteDb: Database.Database | null = null;
const storeState = new Map<string, unknown>();

const ipcMainMock = {
  handle: vi.fn((channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
    handlers.set(channel, handler);
  }),
  removeHandler: vi.fn((channel: string) => {
    handlers.delete(channel);
  }),
  on: vi.fn(),
  removeListener: vi.fn(),
};

vi.mock('electron', () => {
  const electronMock = {
    ipcMain: ipcMainMock,
    app: {
      getPath: vi.fn((name: string) => {
        if (name === 'documents') return path.join(tempRoot, 'Documents');
        return path.join(tempRoot, 'UserData');
      }),
    },
    shell: {
      trashItem: vi.fn(async (targetPath: string) => {
        await fs.rm(targetPath, { recursive: true, force: true });
      }),
      showItemInFolder: vi.fn(),
      openPath: vi.fn(),
    },
    BrowserWindow: class {},
    dialog: { showSaveDialog: vi.fn() },
  };
  return { ...electronMock, default: electronMock };
});

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn((key: string) => storeState.get(key));
    set = vi.fn((key: string, value: unknown) => {
      storeState.set(key, value);
    });
  },
}));

vi.mock('./db', () => ({
  getMainSqliteDatabase: vi.fn(() => sqliteDb),
}));

let mainEv: { sender: { getURL: () => string; isDestroyed: () => boolean }; senderFrame: { parent: null } };

describe('notes UI handlers FTS5 sync and atomic writes', () => {
  beforeEach(async () => {
    handlers.clear();
    storeState.clear();
    const { registerMainWindowSender } = await import('./ipcSenderGuard');
    const mainSender = { getURL: () => pathToFileURL(path.resolve('dist/index.html')).href, isDestroyed: () => false };
    registerMainWindowSender(mainSender);
    mainEv = { sender: mainSender, senderFrame: { parent: null } };
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-notes-fts-'));
    notesRoot = path.join(tempRoot, 'Notes');
    externalImportDir = path.join(tempRoot, 'Import');
    await fs.mkdir(notesRoot, { recursive: true });
    await fs.mkdir(externalImportDir, { recursive: true });
    storeState.set('notesRootPath', notesRoot);

    sqliteDb = new Database(':memory:');
    ensureSchema(sqliteDb);
  });

  afterEach(async () => {
    try {
      const { resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
      resetIpcSenderRegistryForTests();
    } catch {
      // ignore
    }
    if (sqliteDb) {
      sqliteDb.close();
      sqliteDb = null;
    }
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
      tempRoot = '';
    }
  });

  it('syncs fts_notes across create, write-file, write-meta, rename, move, import, delete, and set-root', async () => {
    const notesMod = await import('./notes');
    notesMod.setupNotesHandlers();
    const ftsRepo = createFtsIndexRepository(sqliteDb!);

    const createHandler = handlers.get('notes:create')!;
    const writeHandler = handlers.get('notes:write-file')!;
    const writeMetaHandler = handlers.get('notes:write-meta')!;
    const renameHandler = handlers.get('notes:rename')!;
    const moveHandler = handlers.get('notes:move')!;
    const importHandler = handlers.get('notes:import')!;
    const deleteHandler = handlers.get('notes:delete')!;
    const setRootHandler = handlers.get('notes:set-root')!;

    // 1. 新建文件并写入内容
    const createdPath = path.join(notesRoot, 'alpha.md');
    expect(await createHandler(mainEv, createdPath, 'file')).toMatchObject({ success: true });
    expect(await writeHandler(mainEv, createdPath, '今天研究量子纠缠笔记内容')).toMatchObject({ success: true });
    expect(ftsRepo.searchNotes({ query: '量子纠缠' }).map((r) => r.notePath)).toEqual(['alpha.md']);

    // 确保无临时 .tmp 文件残留
    const rootEntries = await fs.readdir(notesRoot);
    expect(rootEntries.filter((name) => name.endsWith('.tmp'))).toEqual([]);

    // 2. 更新标签元数据后立即可按标签检索
    expect(
      await writeMetaHandler(mainEv, { version: 1, docs: { 'alpha.md': { tags: ['物理前沿'] } } }),
    ).toMatchObject({ success: true });
    expect(ftsRepo.searchNotes({ query: '物理前沿' }).map((r) => r.notePath)).toEqual(['alpha.md']);

    // 3. 重命名单文件：移除旧路径、写入新路径且保留标签
    const renamedPath = path.join(notesRoot, 'beta.md');
    expect(await renameHandler(mainEv, createdPath, renamedPath)).toMatchObject({ success: true });
    expect(ftsRepo.searchNotes({ query: '量子纠缠' }).map((r) => r.notePath)).toEqual(['beta.md']);
    expect(ftsRepo.searchNotes({ query: '物理前沿' }).map((r) => r.notePath)).toEqual(['beta.md']);

    // 4. 移动单文件进子文件夹
    const archiveDir = path.join(notesRoot, 'archive');
    expect(await createHandler(mainEv, archiveDir, 'directory')).toMatchObject({ success: true });
    const movedPath = path.join(archiveDir, 'beta.md');
    expect(await moveHandler(mainEv, renamedPath, movedPath)).toMatchObject({ success: true });
    expect(ftsRepo.searchNotes({ query: '量子纠缠' }).map((r) => r.notePath)).toEqual(['archive/beta.md']);

    // 5. 重命名文件夹：整批刷新子文件索引路径
    const renamedDir = path.join(notesRoot, 'saved');
    expect(await renameHandler(mainEv, archiveDir, renamedDir)).toMatchObject({ success: true });
    expect(ftsRepo.searchNotes({ query: '量子纠缠' }).map((r) => r.notePath)).toEqual(['saved/beta.md']);

    // 6. 导入外部 Markdown 文件
    const externalMd = path.join(externalImportDir, 'imported-note.md');
    await fs.writeFile(externalMd, '导入文档包含火星探测记录', 'utf-8');
    expect(await importHandler(mainEv, externalMd, notesRoot)).toMatchObject({ success: true });
    expect(ftsRepo.searchNotes({ query: '火星探测' }).map((r) => r.notePath)).toEqual(['imported-note.md']);

    // 7. 删除单文件与删除文件夹：清除幽灵索引
    expect(await deleteHandler(mainEv, path.join(notesRoot, 'imported-note.md'))).toMatchObject({ success: true });
    expect(ftsRepo.searchNotes({ query: '火星探测' })).toEqual([]);

    expect(await deleteHandler(mainEv, renamedDir)).toMatchObject({ success: true });
    expect(ftsRepo.searchNotes({ query: '量子纠缠' })).toEqual([]);

    // 8. 切换笔记根目录：按新目录全量重刷索引
    const nextRoot = path.join(tempRoot, 'NextNotes');
    await fs.mkdir(nextRoot, { recursive: true });
    await fs.writeFile(path.join(nextRoot, 'welcome.md'), '新目录包含木星观测日志', 'utf-8');
    expect(await setRootHandler(mainEv, nextRoot)).toMatchObject({ success: true });
    expect(ftsRepo.searchNotes({ query: '木星观测' }).map((r) => r.notePath)).toEqual(['welcome.md']);
  });
});
