import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ipcHandlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>();
let tempRoot = '';
let userDataDir = '';

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'documents') return tempRoot;
      if (name === 'userData') return userDataDir;
      return tempRoot;
    },
  },
  BrowserWindow: {
    getAllWindows: () => [],
    fromWebContents: () => null,
  },
  dialog: {
    showSaveDialog: vi.fn(),
  },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown>) => {
      ipcHandlers.set(channel, handler);
    },
    removeHandler: (channel: string) => {
      ipcHandlers.delete(channel);
    },
  },
  shell: {
    trashItem: vi.fn(),
    showItemInFolder: vi.fn(),
    openPath: vi.fn(),
  },
}));

vi.mock('../safeStore', () => ({
  getSharedConfigStore: () => ({
    get: (key: string) => (key === 'notesRootPath' ? tempRoot : undefined),
    set: vi.fn(),
  }),
}));

vi.mock('../ipcSenderGuard', () => ({
  assertMainWindowSender: vi.fn(),
  registerAuxiliaryWindowSender: vi.fn(),
  unregisterAuxiliaryWindowSender: vi.fn(),
}));

vi.mock('../db', () => ({
  assertNoBackupInFlight: vi.fn(),
  isBackupOperationInFlight: () => false,
  getMainSqliteDatabase: () => null,
}));

vi.mock('../mediaAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../mediaAccess')>();
  return {
    ...actual,
    authorizeMediaFilesForSession: vi.fn(),
    isNotesExportSenderUrl: () => false,
  };
});

vi.mock('../windowNavigationGuard', () => ({
  attachWindowNavigationGuards: vi.fn(),
}));

import { validateNoteSegmentName } from '../shared/notesFsCore';
import { cleanupNotesWatcher, setupNotesHandlers } from '../notes';

const invokeHandler = async (channel: string, ...args: unknown[]) => {
  const handler = ipcHandlers.get(channel);
  if (!handler) {
    throw new Error(`Missing handler for ${channel}`);
  }
  return handler({ sender: { id: 1, getURL: () => 'http://127.0.0.1:5173/' } }, ...args) as Promise<{
    success: boolean;
    code?: string;
    error?: string;
  }>;
};

describe('Batch 3B AUD-255: Electron notesFsCore & IPC validation', () => {
  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-batch3b-notes-'));
    userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-batch3b-userdata-'));
    ipcHandlers.clear();
    setupNotesHandlers();
  });

  afterEach(async () => {
    cleanupNotesWatcher();
    ipcHandlers.clear();
    await fs.rm(tempRoot, { recursive: true, force: true });
    await fs.rm(userDataDir, { recursive: true, force: true });
  });

  it.each([
    'CONIN$',
    'CONOUT$',
    'CLOCK$',
    'COM0',
    'LPT0',
    'COM¹',
    'LPT²',
    'COM³',
    'conin$.md',
    'a'.repeat(256),
  ])('validateNoteSegmentName rejects %s', (segment) => {
    expect(() => validateNoteSegmentName(segment)).toThrow();
  });

  it('validateNoteSegmentName accepts a 255-char valid filename', () => {
    const valid = `${'a'.repeat(252)}.md`;
    expect(valid.length).toBe(255);
    expect(validateNoteSegmentName(valid)).toBe(valid);
  });

  it.each([
    'note.md:stream',
    'sub/note.md:ads',
    'trailing-dot.',
    'trailing-space ',
  ])('notes:read-file and notes:write-file reject invalid segment %s with INVALID_PATH', async (badRelativePath) => {
    const fullTarget = path.join(tempRoot, badRelativePath);
    const readRes = await invokeHandler('notes:read-file', fullTarget);
    expect(readRes.success).toBe(false);
    expect(readRes.code).toBe('INVALID_PATH');

    const writeRes = await invokeHandler('notes:write-file', fullTarget, 'content');
    expect(writeRes.success).toBe(false);
    expect(writeRes.code).toBe('INVALID_PATH');
  });

  it('notes:create rejects non-.md files while allowing directories', async () => {
    const badFileRes = await invokeHandler('notes:create', path.join(tempRoot, 'script.exe'), 'file');
    expect(badFileRes.success).toBe(false);
    expect(badFileRes.code).toBe('INVALID_PATH');

    const dirRes = await invokeHandler('notes:create', path.join(tempRoot, 'folder-no-ext'), 'directory');
    expect(dirRes.success).toBe(true);
  });

  it('notes:rename and notes:move reject non-.md targets when source is a file', async () => {
    const filePath = path.join(tempRoot, 'valid.md');
    await fs.writeFile(filePath, '# ok', 'utf8');
    const dirPath = path.join(tempRoot, 'folder');
    await fs.mkdir(dirPath, { recursive: true });

    const renameRes = await invokeHandler('notes:rename', filePath, path.join(tempRoot, 'valid.txt'));
    expect(renameRes.success).toBe(false);
    expect(renameRes.code).toBe('INVALID_PATH');

    const moveRes = await invokeHandler('notes:move', filePath, path.join(dirPath, 'valid.txt'));
    expect(moveRes.success).toBe(false);
    expect(moveRes.code).toBe('INVALID_PATH');

    const dirRenameRes = await invokeHandler('notes:rename', dirPath, path.join(tempRoot, 'folder-renamed'));
    expect(dirRenameRes.success).toBe(true);
  });
});
