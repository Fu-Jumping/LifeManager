// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (...args: any[]) => Promise<any>>();
const listeners = new Map<string, Set<(...args: any[]) => void>>();

const ipcMainMock = {
  handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
    handlers.set(channel, handler);
  }),
  removeHandler: vi.fn((channel: string) => {
    handlers.delete(channel);
  }),
  on: vi.fn((channel: string, listener: (...args: any[]) => void) => {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel)?.add(listener);
  }),
  removeListener: vi.fn((channel: string, listener: (...args: any[]) => void) => {
    listeners.get(channel)?.delete(listener);
  }),
};

const shellMock = {
  trashItem: vi.fn(async () => {}),
  showItemInFolder: vi.fn(),
  openPath: vi.fn(async () => ''),
};

const dialogMock = {
  showSaveDialog: vi.fn(),
};

const browserWindowInstances: any[] = [];
class BrowserWindowMock {
  static fromWebContents = vi.fn();
  static getAllWindows = vi.fn(() => browserWindowInstances);
  webContents = {
    printToPDF: vi.fn(async () => Buffer.from('pdf-bytes')),
    getURL: vi.fn(() => 'http://localhost:5173/'),
    isDestroyed: vi.fn(() => false),
    send: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  };
  loadURL = vi.fn(async () => {});
  loadFile = vi.fn(async () => {});
  on = vi.fn();
  removeListener = vi.fn();
  isDestroyed = vi.fn(() => false);
  close = vi.fn();
  destroy = vi.fn();
  constructor(public options: any) {
    browserWindowInstances.push(this);
  }
}

let tempBaseDir = '';
const storeState = new Map<string, unknown>();

vi.mock('electron', () => {
  const electronMock = {
    ipcMain: ipcMainMock,
    app: {
      getPath: vi.fn((name: string) => {
        if (name === 'documents') return path.join(tempBaseDir, 'Documents');
        return path.join(tempBaseDir, 'UserData');
      }),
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

describe('Batch 1A M1 — Notes conflict detection, BOM/corrupt meta & export rootPath boundary (real fs)', () => {
  let notesRoot = '';
  let prevNotesEnv: string | undefined;

  beforeEach(async () => {
    vi.resetModules();
    handlers.clear();
    listeners.clear();
    browserWindowInstances.length = 0;
    storeState.clear();
    shellMock.showItemInFolder.mockReset();
    shellMock.openPath.mockReset().mockResolvedValue('');
    tempBaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-notes-b1a-'));
    notesRoot = path.join(tempBaseDir, 'Vault');
    fs.mkdirSync(notesRoot, { recursive: true });
    prevNotesEnv = process.env.LM_NOTES_ROOT;
    process.env.LM_NOTES_ROOT = notesRoot;
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173/';
  });

  afterEach(async () => {
    try {
      const { resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
      resetIpcSenderRegistryForTests();
    } catch {
      // ignore
    }
    try {
      const notesMod = await import('./notes');
      notesMod.cleanupNotesWatcher?.();
      notesMod.cleanupAllExportWindows?.();
    } catch {
      // Ignore cleanup failure in teardown.
    }
    if (prevNotesEnv === undefined) {
      delete process.env.LM_NOTES_ROOT;
    } else {
      process.env.LM_NOTES_ROOT = prevNotesEnv;
    }
    fs.rmSync(tempBaseDir, { recursive: true, force: true });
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

  it('AUD-015: detects stale expectedSha256, backs up external version to .conflicts, reveals/opens backup, and requires forceOverwrite', async () => {
    const mod = await import('./notes');
    mod.setupNotesHandlers();
    const mainEvent = await createTrustedMainEvent();

    const notePath = path.join(notesRoot, 'sub', 'daily.md');
    fs.mkdirSync(path.dirname(notePath), { recursive: true });
    fs.writeFileSync(notePath, '# Initial v1\n', 'utf-8');

    const readHandler = handlers.get('notes:read-file')!;
    const writeHandler = handlers.get('notes:write-file')!;
    const revealHandler = handlers.get('notes:reveal')!;
    const openPathHandler = handlers.get('notes:open-path')!;

    const readRes = await readHandler(mainEvent, notePath);
    const expectedSha256 = crypto.createHash('sha256').update('# Initial v1\n', 'utf-8').digest('hex');
    expect(readRes).toMatchObject({
      success: true,
      content: '# Initial v1\n',
      sha256: expectedSha256,
      rootPath: notesRoot,
    });
    expect(typeof readRes.mtimeMs).toBe('number');

    // External editor updates the file on disk
    fs.writeFileSync(notePath, '# External edit v2\n', 'utf-8');

    // Writing with stale sha256 fails with NOTE_EXTERNAL_CONFLICT and creates .conflicts backup
    const conflictRes = await writeHandler(mainEvent, notePath, '# Local draft v3\n', {
      expectedSha256,
    });
    expect(conflictRes.success).toBe(false);
    expect(conflictRes.code).toBe('NOTE_EXTERNAL_CONFLICT');
    expect(conflictRes.conflict).toMatchObject({
      kind: 'external-modified',
      filePath: notePath,
      diskContent: '# External edit v2\n',
    });
    const backupPath = conflictRes.conflict.backupPath as string;
    expect(backupPath).toContain(`${path.sep}.conflicts${path.sep}`);
    expect(fs.existsSync(backupPath)).toBe(true);
    expect(fs.readFileSync(backupPath, 'utf-8')).toBe('# External edit v2\n');
    // External disk version stays untouched until explicit forceOverwrite
    expect(fs.readFileSync(notePath, 'utf-8')).toBe('# External edit v2\n');

    // Identical content succeeds without spawning a conflict
    const sameContentRes = await writeHandler(mainEvent, notePath, '# External edit v2\n', {
      expectedSha256,
    });
    expect(sameContentRes.success).toBe(true);

    // Reveal & open-path work for .conflicts/*.md while .lifemanager remains blocked
    expect(await revealHandler(mainEvent, backupPath)).toEqual({ success: true });
    expect(shellMock.showItemInFolder).toHaveBeenCalledWith(backupPath);
    expect(await openPathHandler(mainEvent, backupPath)).toEqual({ success: true });
    expect(shellMock.openPath).toHaveBeenCalledWith(backupPath);

    const internalMetaPath = path.join(notesRoot, '.lifemanager', 'note-meta.json');
    fs.mkdirSync(path.dirname(internalMetaPath), { recursive: true });
    fs.writeFileSync(internalMetaPath, '{"version":1,"docs":{}}', 'utf-8');
    expect(await revealHandler(mainEvent, internalMetaPath)).toMatchObject({
      success: false,
      code: 'INVALID_PATH',
    });

    // forceOverwrite commits the local draft cleanly
    const forcedRes = await writeHandler(mainEvent, notePath, '# Local draft v3\n', {
      expectedSha256,
      forceOverwrite: true,
    });
    expect(forcedRes.success).toBe(true);
    expect(fs.readFileSync(notePath, 'utf-8')).toBe('# Local draft v3\n');
  });

  it('AUD-016: strips UTF-8 BOM on meta & FTS, renames corrupt JSON idempotently, rejects unreadable meta, and supports merge: true', async () => {
    const mod = await import('./notes');
    const fsCore = await import('./shared/notesFsCore');
    mod.setupNotesHandlers();
    const mainEvent = await createTrustedMainEvent();

    const noteA = path.join(notesRoot, 'a.md');
    const noteB = path.join(notesRoot, 'b.md');
    fs.writeFileSync(noteA, '# Alpha', 'utf-8');
    fs.writeFileSync(noteB, '# Beta', 'utf-8');

    const metaDir = path.join(notesRoot, '.lifemanager');
    const metaPath = path.join(metaDir, 'note-meta.json');
    fs.mkdirSync(metaDir, { recursive: true });

    // 1. UTF-8 BOM + colliding slash/case keys
    const bomMetaJson = JSON.stringify({
      version: 1,
      docs: {
        'a.md': { tags: ['重点'], starred: true },
        'b.md': { tags: ['待办'] },
      },
    });
    fs.writeFileSync(metaPath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(bomMetaJson, 'utf-8')]));

    const readMetaHandler = handlers.get('notes:read-meta')!;
    const writeMetaHandler = handlers.get('notes:write-meta')!;

    const bomReadRes = await readMetaHandler(mainEvent);
    expect(bomReadRes).toEqual({
      success: true,
      meta: {
        version: 1,
        docs: {
          'a.md': { tags: ['重点'], starred: true },
          'b.md': { tags: ['待办'] },
        },
      },
    });

    // collectNotesForFts also sees BOM-encoded tags
    const ftsDocs = await mod.collectNotesForFts(notesRoot);
    expect(ftsDocs.find((d) => d.notePath === 'a.md')?.tags).toEqual(['重点']);

    // Case/slash key collision merges tags and ORs starred
    const mergedKeys = fsCore.normalizeNotesMeta({
      version: 1,
      docs: {
        'folder/note.md': { tags: ['TagA'], starred: false },
        'folder\\note.md': { tags: ['TagB', 'TagA'], starred: true },
      },
    });
    const soleKey = Object.keys(mergedKeys.docs)[0]!;
    expect(mergedKeys.docs[soleKey]).toEqual({ tags: ['TagA', 'TagB'], starred: true });

    // 2. Incremental merge: true updates a.md & deletes b.md via null without losing others
    const mergeWriteRes = await writeMetaHandler(mainEvent, {
      version: 1,
      docs: {
        'a.md': { tags: ['归档'], starred: true },
        'b.md': null,
      },
      expectedRootPath: notesRoot,
      merge: true,
    });
    expect(mergeWriteRes).toEqual({ success: true });
    const afterMerge = await readMetaHandler(mainEvent);
    expect(afterMerge.meta.docs).toEqual({
      'a.md': { tags: ['归档'], starred: true },
    });

    // 3. Corrupt JSON renames (not copies) note-meta.json idempotently & warns
    fs.writeFileSync(metaPath, '{broken json', 'utf-8');
    const corruptRes1 = await readMetaHandler(mainEvent);
    expect(corruptRes1.success).toBe(true);
    expect(corruptRes1.warning).toBeTruthy();
    expect(corruptRes1.corruptBackupPath).toContain('note-meta.corrupt-');
    expect(fs.existsSync(corruptRes1.corruptBackupPath)).toBe(true);
    expect(fs.existsSync(metaPath)).toBe(false);

    // Second read does NOT spawn duplicate corrupt backup
    const corruptRes2 = await readMetaHandler(mainEvent);
    expect(corruptRes2.success).toBe(true);
    expect(corruptRes2.warning).toBeUndefined();
    const corruptFiles = fs.readdirSync(metaDir).filter((f) => f.startsWith('note-meta.corrupt-'));
    expect(corruptFiles).toHaveLength(1);

    // 4. Unreadable (directory-at-metaPath -> EISDIR/EACCES) fails cleanly and blocks writeMeta wipe
    fs.mkdirSync(metaPath);
    const unreadableRead = await readMetaHandler(mainEvent);
    expect(unreadableRead).toMatchObject({
      success: false,
      code: 'META_UNREADABLE',
    });
    const blockedWrite = await writeMetaHandler(mainEvent, {
      version: 1,
      docs: {},
      expectedRootPath: notesRoot,
    });
    expect(blockedWrite).toMatchObject({
      success: false,
      code: 'META_UNREADABLE',
    });
  });

  it('AUD-026: passes rootPath to export window and filters export media strictly to referenced in-root assets', async () => {
    const mod = await import('./notes');
    const mediaDir = path.join(notesRoot, 'assets');
    fs.mkdirSync(mediaDir, { recursive: true });
    const referencedImg = path.join(mediaDir, 'chart.png');
    const unreferencedImg = path.join(mediaDir, 'secret-other.png');
    const outsideImg = path.join(tempBaseDir, 'outside.png');
    fs.writeFileSync(referencedImg, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(unreferencedImg, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(outsideImg, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const notePath = path.join(notesRoot, 'report.md');
    fs.writeFileSync(
      notePath,
      `![chart](assets/chart.png)\n![escape](../outside.png)\n`,
      'utf-8',
    );

    const authorized = mod.resolveAuthorizedExportNoteMediaPaths(notePath, [
      referencedImg,
      unreferencedImg,
      outsideImg,
      'assets/chart.png', // relative candidate rejected
    ]);
    expect(authorized).toEqual([fs.realpathSync(referencedImg)]);

    // Export URL carries rootPath
    const parentWin = new BrowserWindowMock({ show: true });
    const outPdf = path.join(tempBaseDir, 'out.pdf');
    const exportPromise = mod.exportNoteToPdf({
      sourceWindow: parentWin as any,
      noteFilePath: notePath,
      outputPath: outPdf,
      notesRoot,
    });
    const exportWin = browserWindowInstances.at(-1)!;
    const readyListener = listeners.get('notes:export-view-ready');
    expect(readyListener).toBeTruthy();
    for (const fn of readyListener ?? []) {
      fn({ sender: exportWin.webContents });
    }
    await exportPromise;

    const loadedUrl = String(exportWin.loadURL.mock.calls[0]?.[0] ?? '');
    expect(loadedUrl).toContain('notes-export=1');
    expect(loadedUrl).toContain(`rootPath=${encodeURIComponent(notesRoot)}`);
  });

  it('falls back to loadFile when VITE_DEV_SERVER_URL is malformed during note PDF export', async () => {
    const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
    process.env.VITE_DEV_SERVER_URL = 'not-a-valid-url';
    try {
      const mod = await import('./notes');
      const notePath = path.join(notesRoot, 'fallback.md');
      fs.writeFileSync(notePath, '# Fallback Export', 'utf-8');

      const parentWin = new BrowserWindowMock({ show: true });
      const outPdf = path.join(tempBaseDir, 'fallback.pdf');
      const exportPromise = mod.exportNoteToPdf({
        sourceWindow: parentWin as any,
        noteFilePath: notePath,
        outputPath: outPdf,
        notesRoot,
      });

      const exportWin = browserWindowInstances.at(-1)!;
      const readyListener = listeners.get('notes:export-view-ready');
      expect(readyListener).toBeTruthy();
      for (const fn of readyListener ?? []) {
        fn({ sender: exportWin.webContents });
      }
      await exportPromise;

      expect(exportWin.loadURL).not.toHaveBeenCalled();
      expect(exportWin.loadFile).toHaveBeenCalledWith(
        expect.stringContaining(path.join('dist', 'index.html')),
        {
          query: {
            'notes-export': '1',
            filePath: notePath,
            rootPath: notesRoot,
          },
        },
      );
    } finally {
      if (prevDevUrl === undefined) {
        delete process.env.VITE_DEV_SERVER_URL;
      } else {
        process.env.VITE_DEV_SERVER_URL = prevDevUrl;
      }
    }
  });
});
