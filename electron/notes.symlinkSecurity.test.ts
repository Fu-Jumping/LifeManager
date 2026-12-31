// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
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

const shellMock = {
  trashItem: vi.fn(async () => undefined),
  showItemInFolder: vi.fn(),
  openPath: vi.fn(async () => ''),
};

const dialogMock = {
  showSaveDialog: vi.fn(async () => ({ canceled: true })),
};

class BrowserWindowMock {
  static fromWebContents = vi.fn(() => ({ id: 1 }));
}

vi.mock('electron', () => {
  const electronMock = {
    ipcMain: ipcMainMock,
    app: {
      getPath: vi.fn(() => path.join(os.tmpdir(), 'lm-symlink-userdata')),
    },
    shell: shellMock,
    BrowserWindow: BrowserWindowMock,
    dialog: dialogMock,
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

const tempDirs: string[] = [];
const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const createTrustedMainEvent = async () => {
  const { registerMainWindowSender } = await import('./ipcSenderGuard');
  const sender = {
    getURL: () => 'http://localhost:5173/',
    isDestroyed: () => false,
  };
  registerMainWindowSender(sender);
  return { sender, senderFrame: { parent: null } };
};

const createJunctionOrSymlink = (target: string, linkPath: string): void => {
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(target, linkPath, type);
};

let prevNotesRootEnv: string | undefined;
let prevDevServerUrlEnv: string | undefined;

describe('LM-002 notes symlink and junction security boundaries', () => {
  beforeEach(async () => {
    prevNotesRootEnv = process.env.LM_NOTES_ROOT;
    prevDevServerUrlEnv = process.env.VITE_DEV_SERVER_URL;
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173/';
    const { resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
    resetIpcSenderRegistryForTests();
    handlers.clear();
    storeState.clear();
    shellMock.trashItem.mockClear();
    shellMock.showItemInFolder.mockClear();
    shellMock.openPath.mockClear();
    dialogMock.showSaveDialog.mockClear();
  });

  afterEach(() => {
    if (prevNotesRootEnv === undefined) {
      delete process.env.LM_NOTES_ROOT;
    } else {
      process.env.LM_NOTES_ROOT = prevNotesRootEnv;
    }
    if (prevDevServerUrlEnv === undefined) {
      delete process.env.VITE_DEV_SERVER_URL;
    } else {
      process.env.VITE_DEV_SERVER_URL = prevDevServerUrlEnv;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects ..prefixed sibling names accurately without blocking legitimate ..folder names', async () => {
    const { assertNoSymlinkSegments, isWithinRealRoot } = await import('./ai/tools/notes/notesSecurity');
    const root = makeTempDir('lm-sec-root-');
    const validChild = path.join(root, '..notes');
    fs.mkdirSync(validChild, { recursive: true });
    expect(isWithinRealRoot(validChild, root)).toBe(true);
    expect((await assertNoSymlinkSegments(root, validChild)).ok).toBe(true);

    const outsideSibling = path.join(path.dirname(root), `${path.basename(root)}-evil`);
    expect(isWithinRealRoot(outsideSibling, root)).toBe(false);
    expect((await assertNoSymlinkSegments(root, outsideSibling)).ok).toBe(false);
  });

  it('blocks notes:import-folder when top-level or nested destination collides with an external junction/symlink', async () => {
    const base = makeTempDir('lm-lm002-import-');
    const notesRoot = path.join(base, 'notes');
    const externalDir = path.join(base, 'external-target');
    const srcFolder = path.join(base, 'import-me');
    const nestedSrcFolder = path.join(base, 'parent-src');
    fs.mkdirSync(notesRoot, { recursive: true });
    fs.mkdirSync(externalDir, { recursive: true });
    fs.mkdirSync(srcFolder, { recursive: true });
    fs.writeFileSync(path.join(srcFolder, 'evil.md'), '# should not escape', 'utf-8');

    // Case 1: top-level colliding directory link inside notesRoot -> externalDir
    createJunctionOrSymlink(externalDir, path.join(notesRoot, 'import-me'));

    // Case 2: nested colliding directory link inside notesRoot/parent-src/sub -> externalDir
    fs.mkdirSync(path.join(notesRoot, 'parent-src'), { recursive: true });
    fs.mkdirSync(path.join(nestedSrcFolder, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(nestedSrcFolder, 'sub', 'nested.md'), '# should not escape', 'utf-8');
    createJunctionOrSymlink(externalDir, path.join(notesRoot, 'parent-src', 'sub'));

    process.env.LM_NOTES_ROOT = notesRoot;
    const { setupNotesHandlers } = await import('./notes');
    setupNotesHandlers();
    const event = await createTrustedMainEvent();

    const importHandler = handlers.get('notes:import-folder')!;
    const topRes = (await importHandler(event, srcFolder, notesRoot)) as { success: boolean; error?: string };
    expect(topRes.success).toBe(false);
    expect(topRes.error).toMatch(/符号链接|越界|内部/);
    expect(fs.existsSync(path.join(externalDir, 'evil.md'))).toBe(false);

    const nestedRes = (await importHandler(event, nestedSrcFolder, notesRoot)) as {
      success: boolean;
      error?: string;
    };
    expect(nestedRes.success).toBe(false);
    expect(nestedRes.error).toMatch(/符号链接|越界|内部/);
    expect(fs.existsSync(path.join(externalDir, 'nested.md'))).toBe(false);
  });

  it('blocks same-root junctions targeting .lifemanager across read/write/create/rename/move/delete/reveal/import/export-pdf', async () => {
    const base = makeTempDir('lm-lm002-internal-');
    const notesRoot = path.join(base, 'notes');
    const internalDir = path.join(notesRoot, '.lifemanager');
    const conflictsDir = path.join(notesRoot, '.conflicts');
    const externalMd = path.join(base, 'import-one.md');
    fs.mkdirSync(internalDir, { recursive: true });
    fs.mkdirSync(conflictsDir, { recursive: true });
    fs.writeFileSync(path.join(internalDir, 'note-meta.json'), '{"version":1,"docs":{}}', 'utf-8');
    fs.writeFileSync(path.join(internalDir, 'secret.md'), '# internal', 'utf-8');
    fs.writeFileSync(path.join(conflictsDir, 'backup.md'), '# conflict backup', 'utf-8');
    fs.writeFileSync(externalMd, '# imported', 'utf-8');

    const linkToInternal = path.join(notesRoot, 'alias-internal');
    createJunctionOrSymlink(internalDir, linkToInternal);

    // Direct resolvePathInRoot check
    const { resolvePathInRoot } = await import('./shared/notesFsCore');
    expect(() => resolvePathInRoot(path.join(linkToInternal, 'secret.md'), notesRoot)).toThrow();
    expect(() => resolvePathInRoot(linkToInternal, notesRoot)).toThrow();

    process.env.LM_NOTES_ROOT = notesRoot;
    const { setupNotesHandlers } = await import('./notes');
    setupNotesHandlers();
    const event = await createTrustedMainEvent();

    const targetViaLink = path.join(linkToInternal, 'secret.md');
    const readRes = (await handlers.get('notes:read-file')!(event, targetViaLink)) as { success: boolean };
    const writeRes = (await handlers.get('notes:write-file')!(event, targetViaLink, 'x')) as { success: boolean };
    const createRes = (await handlers.get('notes:create')!(
      event,
      path.join(linkToInternal, 'new.md'),
      'file',
    )) as { success: boolean };
    const renameRes = (await handlers.get('notes:rename')!(
      event,
      targetViaLink,
      path.join(notesRoot, 'stolen.md'),
    )) as { success: boolean };
    const moveRes = (await handlers.get('notes:move')!(
      event,
      targetViaLink,
      path.join(notesRoot, 'moved.md'),
    )) as { success: boolean };
    const deleteRes = (await handlers.get('notes:delete')!(event, targetViaLink)) as { success: boolean };
    const revealRes = (await handlers.get('notes:reveal')!(event, targetViaLink)) as { success: boolean };
    const importRes = (await handlers.get('notes:import')!(event, externalMd, linkToInternal)) as {
      success: boolean;
    };
    const exportPdfRes = (await handlers.get('notes:export-pdf')!(event, {
      filePath: targetViaLink,
    })) as { success: boolean };

    for (const res of [
      readRes,
      writeRes,
      createRes,
      renameRes,
      moveRes,
      deleteRes,
      revealRes,
      importRes,
      exportPdfRes,
    ] as Array<{ success: boolean; error?: string }>) {
      expect(res.success).toBe(false);
      expect(res.error ?? '').toMatch(/符号链接|内部|越界/);
    }
    expect(shellMock.trashItem).not.toHaveBeenCalled();
    expect(shellMock.showItemInFolder).not.toHaveBeenCalled();

    // Legitimate non-symlink conflict backup markdown remains revealable
    const validConflictPath = path.join(conflictsDir, 'backup.md');
    const conflictRevealRes = (await handlers.get('notes:reveal')!(event, validConflictPath)) as {
      success: boolean;
    };
    expect(conflictRevealRes.success).toBe(true);
    expect(shellMock.showItemInFolder).toHaveBeenCalledWith(fs.realpathSync(validConflictPath));
  });

  it('rejects dangling symlink paths in resolvePathInRoot without falling back to parent directory', async () => {
    const base = makeTempDir('lm-lm002-dangling-');
    const notesRoot = path.join(base, 'notes');
    const missingTarget = path.join(base, 'does-not-exist-yet');
    fs.mkdirSync(notesRoot, { recursive: true });
    const danglingLink = path.join(notesRoot, 'dangling-dir');
    createJunctionOrSymlink(missingTarget, danglingLink);

    const { resolvePathInRoot } = await import('./shared/notesFsCore');
    expect(() => resolvePathInRoot(path.join(danglingLink, 'child.md'), notesRoot)).toThrow();
    expect(() => resolvePathInRoot(danglingLink, notesRoot)).toThrow();
  });

  it('blocks notes:import-folder self-import into parent directory and non-directory destination collisions', async () => {
    const base = makeTempDir('lm-import-folder-self-');
    const notesRoot = path.join(base, 'notes');
    const projectsDir = path.join(notesRoot, 'Projects');
    fs.mkdirSync(projectsDir, { recursive: true });
    fs.writeFileSync(path.join(projectsDir, 'plan.md'), '# Original Plan', 'utf-8');

    // Also prepare a regular file collision at destination and a valid external merge folder
    const collidingFile = path.join(notesRoot, 'report.md');
    fs.writeFileSync(collidingFile, '# Existing File', 'utf-8');
    const externalCollidingDir = path.join(base, 'report.md');
    fs.mkdirSync(externalCollidingDir, { recursive: true });
    fs.writeFileSync(path.join(externalCollidingDir, 'inner.md'), '# Inner', 'utf-8');

    const externalMergeDir = path.join(base, 'Shared');
    fs.mkdirSync(externalMergeDir, { recursive: true });
    fs.writeFileSync(path.join(externalMergeDir, 'incoming.md'), '# Incoming', 'utf-8');
    fs.mkdirSync(path.join(notesRoot, 'Shared'), { recursive: true });
    fs.writeFileSync(path.join(notesRoot, 'Shared', 'existing.md'), '# Existing', 'utf-8');

    process.env.LM_NOTES_ROOT = notesRoot;
    const { setupNotesHandlers } = await import('./notes');
    setupNotesHandlers();
    const event = await createTrustedMainEvent();
    const importHandler = handlers.get('notes:import-folder')!;

    // Importing notesRoot/Projects into notesRoot (explicit or default) resolves importRootDest === sourceDir
    const explicitSelfRes = (await importHandler(event, projectsDir, notesRoot)) as {
      success: boolean;
      code?: string;
    };
    expect(explicitSelfRes).toMatchObject({ success: false, code: 'INVALID_MOVE_TARGET' });

    const defaultSelfRes = (await importHandler(event, projectsDir)) as {
      success: boolean;
      code?: string;
    };
    expect(defaultSelfRes).toMatchObject({ success: false, code: 'INVALID_MOVE_TARGET' });
    expect(fs.readdirSync(projectsDir)).toEqual(['plan.md']);

    // Importing a folder whose destination collides with an existing regular file fails cleanly
    const fileCollisionRes = (await importHandler(event, externalCollidingDir, notesRoot)) as {
      success: boolean;
      code?: string;
    };
    expect(fileCollisionRes).toMatchObject({ success: false, code: 'TARGET_ALREADY_EXISTS' });
    expect(fs.readFileSync(collidingFile, 'utf-8')).toBe('# Existing File');

    // Legitimate external folder merge into an existing same-name directory still succeeds
    const validMergeRes = (await importHandler(event, externalMergeDir, notesRoot)) as {
      success: boolean;
      importedCount?: number;
    };
    expect(validMergeRes).toMatchObject({ success: true, importedCount: 1 });
    expect(fs.readdirSync(path.join(notesRoot, 'Shared')).sort()).toEqual(['existing.md', 'incoming.md']);
  });
});
