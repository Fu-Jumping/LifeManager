// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const {
  handlers,
  trashItemMock,
  showSaveDialogMock,
  assertMainWindowSenderMock,
} = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  trashItemMock: vi.fn(async (targetPath: string) => {
    await fs.rm(targetPath, { recursive: true, force: true });
  }),
  showSaveDialogMock: vi.fn(),
  assertMainWindowSenderMock: vi.fn(),
}));

let mockNotesRoot = '';

vi.mock('electron', () => {
  const electronMock = {
    app: {
      getPath: vi.fn(() => mockNotesRoot),
    },
    BrowserWindow: {
      fromWebContents: vi.fn(() => ({ isDestroyed: () => false })),
      getAllWindows: vi.fn(() => []),
    },
    dialog: {
      showSaveDialog: showSaveDialogMock,
    },
    ipcMain: {
      handle: vi.fn((channel: string, fn: (...args: unknown[]) => Promise<unknown>) => {
        handlers.set(channel, fn);
      }),
      removeHandler: vi.fn((channel: string) => {
        handlers.delete(channel);
      }),
      on: vi.fn(),
      removeListener: vi.fn(),
    },
    shell: {
      trashItem: trashItemMock,
      showItemInFolder: vi.fn(),
      openPath: vi.fn(async () => ''),
    },
  };
  return { ...electronMock, default: electronMock };
});

vi.mock('../safeStore', () => ({
  getSharedConfigStore: () => ({
    get: () => undefined,
    set: vi.fn(),
    delete: vi.fn(),
  }),
}));

vi.mock('../ipcSenderGuard', () => ({
  assertMainWindowSender: assertMainWindowSenderMock,
  registerAuxiliaryWindowSender: vi.fn(),
  unregisterAuxiliaryWindowSender: vi.fn(),
}));

vi.mock('../mediaAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../mediaAccess')>();
  return {
    ...actual,
    authorizeMediaFilesForSession: vi.fn(),
    isNotesExportSenderUrl: vi.fn(() => false),
  };
});

vi.mock('../db', () => ({
  isBackupOperationInFlight: () => false,
  assertNoBackupInFlight: vi.fn(),
  getMainSqliteDatabase: () => null,
}));

const mainEvent = { sender: { id: 1 } };

describe('Wave 0 notes IPC contracts (A-15, A-16, B-12, B-14)', () => {
  let tmpBase = '';
  let notesRoot = '';
  let prevEnvRoot: string | undefined;
  let notesMod: typeof import('../notes');

  beforeEach(async () => {
    tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-wave0-notes-'));
    notesRoot = path.join(tmpBase, 'notes');
    mockNotesRoot = notesRoot;
    prevEnvRoot = process.env.LM_NOTES_ROOT;
    process.env.LM_NOTES_ROOT = notesRoot;
    await fs.mkdir(notesRoot, { recursive: true });
    handlers.clear();
    trashItemMock.mockClear();
    showSaveDialogMock.mockReset();
    assertMainWindowSenderMock.mockReset();

    vi.resetModules();
    notesMod = await import('../notes');
    notesMod.setupNotesHandlers();
  });

  afterEach(async () => {
    notesMod.cleanupNotesWatcher();
    if (prevEnvRoot === undefined) {
      delete process.env.LM_NOTES_ROOT;
    } else {
      process.env.LM_NOTES_ROOT = prevEnvRoot;
    }
    await fs.rm(tmpBase, { recursive: true, force: true });
  });

  it('B-12: notes:delete stages undo backup and notes:undo-delete restores file + metadata while hiding .lifemanager', async () => {
    const notePath = path.join(notesRoot, 'memo.md');
    await fs.writeFile(notePath, '# Hello Undo\n内容测试', 'utf8');
    await notesMod.writeNotesMeta({
      version: 1,
      docs: { 'memo.md': { tags: ['重要'], starred: true } },
    });

    const delRes = (await handlers.get('notes:delete')!(mainEvent, notePath)) as {
      success: boolean;
      undoToken?: string;
    };
    expect(delRes.success).toBe(true);
    expect(delRes.undoToken).toMatch(/^[a-f0-9-]{8,64}$/i);
    await expect(fs.access(notePath)).rejects.toThrow();

    // `.lifemanager/undo-trash` 绝不出现在文件树与搜索中
    const tree = await notesMod.buildFileTree(notesRoot);
    expect(tree).toEqual([]);
    const searchHits = await notesMod.searchNotes(notesRoot, 'Hello Undo');
    expect(searchHits).toEqual([]);

    // 非法 token 拒绝路径穿越
    const badUndo = (await handlers.get('notes:undo-delete')!(mainEvent, '../escape')) as {
      success: boolean;
    };
    expect(badUndo.success).toBe(false);

    // 恢复文件与侧车元数据
    const undoRes = (await handlers.get('notes:undo-delete')!(mainEvent, delRes.undoToken!)) as {
      success: boolean;
      restoredPath?: string;
    };
    expect(undoRes.success).toBe(true);
    expect(undoRes.restoredPath).toBe(notePath);
    expect(await fs.readFile(notePath, 'utf8')).toBe('# Hello Undo\n内容测试');
    const meta = await notesMod.readNotesMeta();
    expect(meta.docs['memo.md']).toEqual({ tags: ['重要'], starred: true });
  });

  it('A-15: notes:delete-folder-keep-notes moves files with collision numbering and notes:undo-delete restores folder structure', async () => {
    const folderPath = path.join(notesRoot, 'projects');
    const nestedDir = path.join(folderPath, 'sub');
    await fs.mkdir(nestedDir, { recursive: true });
    await fs.writeFile(path.join(notesRoot, 'alpha.md'), '根文件', 'utf8');
    await fs.writeFile(path.join(folderPath, 'alpha.md'), '文件夹内同名文件', 'utf8');
    await fs.writeFile(path.join(nestedDir, 'beta.md'), '深层子文件', 'utf8');
    await notesMod.writeNotesMeta({
      version: 1,
      docs: {
        'projects/alpha.md': { tags: ['项目'], starred: true },
        'projects/sub/beta.md': { tags: ['深层'] },
      },
    });

    const keepRes = (await handlers.get('notes:delete-folder-keep-notes')!(
      mainEvent,
      folderPath,
    )) as { success: boolean; movedCount?: number; undoToken?: string };
    expect(keepRes.success).toBe(true);
    expect(keepRes.movedCount).toBe(2);
    expect(keepRes.undoToken).toBeTruthy();

    await expect(fs.access(folderPath)).rejects.toThrow();
    expect(await fs.readFile(path.join(notesRoot, 'alpha.md'), 'utf8')).toBe('根文件');
    expect(await fs.readFile(path.join(notesRoot, 'alpha (2).md'), 'utf8')).toBe('文件夹内同名文件');
    expect(await fs.readFile(path.join(notesRoot, 'beta.md'), 'utf8')).toBe('深层子文件');

    const metaAfter = await notesMod.readNotesMeta();
    expect(metaAfter.docs['alpha (2).md']).toEqual({ tags: ['项目'], starred: true });
    expect(metaAfter.docs['beta.md']).toEqual({ tags: ['深层'] });

    // 完整还原回原文件夹与原文件名
    const undoRes = (await handlers.get('notes:undo-delete')!(mainEvent, keepRes.undoToken!)) as {
      success: boolean;
      restoredCount?: number;
    };
    expect(undoRes.success).toBe(true);
    expect(undoRes.restoredCount).toBe(2);
    expect(await fs.readFile(path.join(folderPath, 'alpha.md'), 'utf8')).toBe('文件夹内同名文件');
    expect(await fs.readFile(path.join(nestedDir, 'beta.md'), 'utf8')).toBe('深层子文件');
    const metaRestored = await notesMod.readNotesMeta();
    expect(metaRestored.docs['projects/alpha.md']).toEqual({ tags: ['项目'], starred: true });
    expect(metaRestored.docs['projects/sub/beta.md']).toEqual({ tags: ['深层'] });
    expect(metaRestored.docs['alpha (2).md']).toBeUndefined();
  });

  it('A-16: notes:duplicate creates numbered copies with metadata and notes:export-markdown handles save/cancel', async () => {
    const srcPath = path.join(notesRoot, '周记.md');
    await fs.writeFile(srcPath, '# 本周回顾', 'utf8');
    await notesMod.writeNotesMeta({
      version: 1,
      docs: { '周记.md': { tags: ['复盘'], starred: true } },
    });

    const dup1 = (await handlers.get('notes:duplicate')!(mainEvent, srcPath)) as {
      success: boolean;
      duplicatedPath?: string;
    };
    expect(dup1.success).toBe(true);
    expect(path.basename(dup1.duplicatedPath!)).toBe('周记 副本.md');
    expect(await fs.readFile(dup1.duplicatedPath!, 'utf8')).toBe('# 本周回顾');

    const dup2 = (await handlers.get('notes:duplicate')!(mainEvent, srcPath)) as {
      success: boolean;
      duplicatedPath?: string;
    };
    expect(dup2.success).toBe(true);
    expect(path.basename(dup2.duplicatedPath!)).toBe('周记 副本 2.md');

    const meta = await notesMod.readNotesMeta();
    expect(meta.docs['周记 副本.md']).toEqual({ tags: ['复盘'], starred: true });

    showSaveDialogMock.mockResolvedValueOnce({ canceled: true, filePath: undefined });
    const cancelRes = (await handlers.get('notes:export-markdown')!(mainEvent, srcPath)) as {
      success: boolean;
      canceled?: boolean;
    };
    expect(cancelRes).toEqual({ success: true, canceled: true });

    const outPath = path.join(tmpBase, 'exported.md');
    showSaveDialogMock.mockResolvedValueOnce({ canceled: false, filePath: outPath });
    const exportRes = (await handlers.get('notes:export-markdown')!(mainEvent, srcPath)) as {
      success: boolean;
      savedPath?: string;
    };
    expect(exportRes).toEqual({ success: true, savedPath: outPath });
    expect(await fs.readFile(outPath, 'utf8')).toBe('# 本周回顾');
  });

  it('B-14: notes:import-folder copies nested markdown, skips ignored dirs/non-md, and avoids overwriting', async () => {
    const srcFolder = path.join(tmpBase, 'ExternalPack');
    await fs.mkdir(path.join(srcFolder, 'sub'), { recursive: true });
    await fs.mkdir(path.join(srcFolder, '.git'), { recursive: true });
    await fs.mkdir(path.join(srcFolder, 'node_modules', 'pkg'), { recursive: true });
    await fs.writeFile(path.join(srcFolder, 'root.md'), '# 顶层', 'utf8');
    await fs.writeFile(path.join(srcFolder, 'sub', 'child.md'), '# 子层', 'utf8');
    await fs.writeFile(path.join(srcFolder, 'ignore.txt'), 'not markdown', 'utf8');
    await fs.writeFile(path.join(srcFolder, '.git', 'HEAD.md'), 'git hidden', 'utf8');
    await fs.writeFile(path.join(srcFolder, 'node_modules', 'pkg', 'README.md'), 'pkg readme', 'utf8');

    const res1 = (await handlers.get('notes:import-folder')!(mainEvent, srcFolder)) as {
      success: boolean;
      importedCount?: number;
      skippedCount?: number;
      importedPaths?: string[];
    };
    expect(res1.success).toBe(true);
    expect(res1.importedCount).toBe(2);
    expect(res1.skippedCount).toBeGreaterThanOrEqual(3);
    expect(await fs.readFile(path.join(notesRoot, 'ExternalPack', 'root.md'), 'utf8')).toBe('# 顶层');
    expect(await fs.readFile(path.join(notesRoot, 'ExternalPack', 'sub', 'child.md'), 'utf8')).toBe('# 子层');

    // 二次导入同名目录时不静默覆盖原文件
    const res2 = (await handlers.get('notes:import-folder')!(mainEvent, srcFolder)) as {
      success: boolean;
      importedCount?: number;
    };
    expect(res2.success).toBe(true);
    expect(res2.importedCount).toBe(2);
    expect(await fs.readFile(path.join(notesRoot, 'ExternalPack', 'root (2).md'), 'utf8')).toBe('# 顶层');
  });

  it('enforces external write lease guard on new mutating notes IPC channels', async () => {
    notesMod.setExternalWriteLeaseGuard((ch) => {
      throw new Error(`外部代理写入锁定：${ch}`);
    });
    try {
      const undoBlocked = (await handlers.get('notes:undo-delete')!(
        mainEvent,
        '11111111-1111-1111-1111-111111111111',
      )) as { success: boolean; error?: string };
      expect(undoBlocked.success).toBe(false);
      expect(undoBlocked.error).toContain('外部代理写入锁定');

      const dupBlocked = (await handlers.get('notes:duplicate')!(
        mainEvent,
        path.join(notesRoot, 'a.md'),
      )) as { success: boolean; error?: string };
      expect(dupBlocked.success).toBe(false);
      expect(dupBlocked.error).toContain('外部代理写入锁定');
    } finally {
      notesMod.setExternalWriteLeaseGuard(null);
    }
  });
});
