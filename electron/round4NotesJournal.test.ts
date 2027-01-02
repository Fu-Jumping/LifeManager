// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';

const { handlers, fsMock, shellMock, mockDbData } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  fsMock: {
    mkdir: vi.fn().mockResolvedValue(undefined),
    readdir: vi.fn().mockResolvedValue([]),
    readFile: vi.fn().mockResolvedValue(Buffer.from('')),
    writeFile: vi.fn().mockResolvedValue(undefined),
    unlink: vi.fn().mockResolvedValue(undefined),
    rm: vi.fn().mockResolvedValue(undefined),
    rename: vi.fn().mockResolvedValue(undefined),
    access: vi.fn().mockResolvedValue(undefined),
    stat: vi.fn().mockResolvedValue({ isDirectory: () => false, isFile: () => true, size: 12 }),
    lstat: vi.fn().mockResolvedValue({
      isDirectory: () => false,
      isFile: () => true,
      isSymbolicLink: () => false,
      size: 12,
    }),
    realpath: vi.fn(async (p: string) => p),
  },
  shellMock: {
    trashItem: vi.fn().mockResolvedValue(undefined),
    showItemInFolder: vi.fn(),
    openPath: vi.fn().mockResolvedValue(''),
  },
  mockDbData: {
    journals: {
      '2026-12-20': {
        date: '2026-12-20',
        lifeLog: 'SQLite 中的真实日记',
        showInLibrary: true,
        updatedAt: '2026-12-20T08:00:00.000Z',
      },
      '2026-12-21': {
        date: '2026-12-21',
        lifeLog: undefined as unknown as string,
        showInLibrary: true,
        updatedAt: '2026-12-21T08:00:00.000Z',
      },
    },
    settings: { schedule: { dayStartHour: 0 } },
  },
}));

vi.mock('electron', () => ({
  app: { getPath: () => 'C:\\Documents' },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
      handlers.set(channel, handler);
    },
  },
  dialog: { showOpenDialog: vi.fn() },
  shell: shellMock,
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}));
vi.mock('fs/promises', () => ({ default: fsMock, ...fsMock }));
vi.mock('fs', async () => {
  const actual = await vi.importActual<typeof import('fs')>('fs');
  return {
    ...actual,
    existsSync: () => false,
    realpathSync: (p: string) => p,
  };
});
vi.mock('./db', () => ({
  getMainDB: () => ({ data: mockDbData, write: vi.fn().mockResolvedValue(undefined) }),
  runSerializedDBWrite: async <T,>(fn: () => Promise<T>) => fn(),
}));
vi.mock('./external/ipcGuard', () => ({
  assertNoExternalWriteLease: vi.fn(),
}));
const { assertMainWindowSenderMock } = vi.hoisted(() => ({
  assertMainWindowSenderMock: vi.fn(),
}));
vi.mock('./ipcSenderGuard', () => ({
  assertMainWindowSender: assertMainWindowSenderMock,
  registerAuxiliaryWindowSender: vi.fn(),
  unregisterAuxiliaryWindowSender: vi.fn(),
}));

import { normalizeNotesMeta } from './shared/notesFsCore';

describe('Round 4 Slice E — Notes & Journal Library Main Process Hardening', () => {
  let savedJournalRootEnv: string | undefined;

  beforeEach(() => {
    savedJournalRootEnv = process.env.LM_JOURNAL_ROOT;
    delete process.env.LM_JOURNAL_ROOT;
    handlers.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (savedJournalRootEnv !== undefined) {
      process.env.LM_JOURNAL_ROOT = savedJournalRootEnv;
    } else {
      delete process.env.LM_JOURNAL_ROOT;
    }
  });

  it('N-10: normalizeNotesMeta deduplicates POSIX/backslash keys cleanly', () => {
    const meta = normalizeNotesMeta({
      version: 1,
      docs: {
        'folder/note.md': { tags: ['旧'] },
        'folder\\note.md': { tags: ['新'], starred: true },
      },
    });
    const keys = Object.keys(meta.docs);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toBe(path.join('folder', 'note.md'));
    expect(meta.docs[keys[0]]).toEqual({ tags: ['旧', '新'], starred: true });
  });

  it('N-13/N-14: notes:delete never silently permanently deletes on generic trashItem error, and notes:import decodes UTF-16LE BOM', async () => {
    const notesMod = await import('./notes');
    notesMod.setupNotesHandlers();

    const deleteHandler = handlers.get('notes:delete')!;
    shellMock.trashItem.mockRejectedValueOnce(new Error('Recycle bin unavailable'));
    const delRes = await deleteHandler({}, path.join(notesMod.getNotesRoot(), 'a.md')) as { success: boolean };
    if (process.platform === 'win32' || process.platform === 'darwin') {
      expect(delRes.success).toBe(false);
      for (const call of fsMock.rm.mock.calls) {
        expect(String(call[0])).toContain('undo-trash');
      }
      expect(fsMock.unlink).not.toHaveBeenCalled();
    }

    // UTF-16LE BOM import test
    const utf16Content = '你好 Markdown';
    const utf16Buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(utf16Content, 'utf16le')]);
    fsMock.readFile.mockResolvedValueOnce(utf16Buf);
    fsMock.stat.mockResolvedValueOnce({ isDirectory: () => false, isFile: () => true, size: utf16Buf.length });
    const notesRoot = notesMod.getNotesRoot();
    fsMock.access.mockImplementation(async (targetPath: unknown) => {
      if (String(targetPath) === notesRoot) return undefined;
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    });
    const importHandler = handlers.get('notes:import')!;
    const importRes = await importHandler({}, 'C:\\temp\\utf16.md') as { success: boolean };
    expect(importRes.success).toBe(true);
    expect(fsMock.writeFile).toHaveBeenCalledWith(expect.any(String), utf16Content, expect.anything());
  });

  it('N-12: journal-library:read-file still returns SQLite content when mirror dir/write fails and handles non-string lifeLog', async () => {
    const journalMod = await import('./journalLibrary');
    journalMod.setupJournalLibraryHandlers();

    fsMock.mkdir.mockRejectedValue(new Error('EACCES: mirror locked'));
    const readFileHandler = handlers.get('journal-library:read-file')!;
    const res1 = await readFileHandler({}, path.join(journalMod.getJournalRoot(), '2026', '2026-12', '2026-12-20.md')) as {
      success: boolean;
      content?: string;
    };
    expect(res1.success).toBe(true);
    expect(res1.content).toBe('SQLite 中的真实日记');

    const res2 = await readFileHandler({}, path.join(journalMod.getJournalRoot(), '2026', '2026-12', '2026-12-21.md')) as {
      success: boolean;
      content?: string;
    };
    expect(res2.success).toBe(true);
    expect(res2.content).toBe('');
  });

  it('NOTES-3 & NOTES-5: rejects mismatched expectedRootPath on notes:write-meta and extracts both Markdown and HTML <img> sources', async () => {
    const notesMod = await import('./notes');
    notesMod.setupNotesHandlers();

    const writeMeta = handlers.get('notes:write-meta')!;
    const staleRes = await writeMeta({}, {
      version: 1,
      docs: { 'stale.md': { tags: ['旧工作区'] } },
      expectedRootPath: 'Z:\\AnotherWorkspace\\Notes',
    }) as { success: boolean; code?: string };

    expect(staleRes.success).toBe(false);
    expect(staleRes.code).toBe('STALE_NOTES_ROOT');
    expect(fsMock.writeFile).not.toHaveBeenCalled();

    const extracted = notesMod.extractNoteImageSources(
      '![a](C:\\img\\one.png)\n<img width="200" src="C:\\img\\two.jpg" />\n<img src=\'D:\\img\\three.webp\'>',
    );
    expect(extracted).toEqual([
      'C:\\img\\one.png',
      'C:\\img\\two.jpg',
      'D:\\img\\three.webp',
    ]);
  });

  it('T02-01: enforces assertMainWindowSender on all mutating/export notes & journal IPC handlers while keeping notes:read-file open for export', async () => {
    const notesMod = await import('./notes');
    const journalMod = await import('./journalLibrary');
    notesMod.setupNotesHandlers();
    journalMod.setupJournalLibraryHandlers();

    const fakeEvent = { sender: { id: 99 } };

    // Notes write/delete/rename/move/create/meta/export handlers all enforce assertMainWindowSender
    await handlers.get('notes:write-meta')!(fakeEvent, { version: 1, docs: {} });
    await handlers.get('notes:write-file')!(fakeEvent, path.join(notesMod.getNotesRoot(), 'a.md'), 'hi');
    await handlers.get('notes:create')!(fakeEvent, path.join(notesMod.getNotesRoot(), 'b.md'), 'file');
    await handlers.get('notes:rename')!(fakeEvent, path.join(notesMod.getNotesRoot(), 'a.md'), path.join(notesMod.getNotesRoot(), 'c.md'));
    await handlers.get('notes:delete')!(fakeEvent, path.join(notesMod.getNotesRoot(), 'a.md'));
    await handlers.get('notes:move')!(fakeEvent, path.join(notesMod.getNotesRoot(), 'a.md'), path.join(notesMod.getNotesRoot(), 'sub', 'a.md'));
    await handlers.get('notes:export-pdf')!(fakeEvent, { filePath: path.join(notesMod.getNotesRoot(), 'a.md') });

    // Journal mutating handlers all enforce assertMainWindowSender
    await handlers.get('journal-library:write-file')!(
      fakeEvent,
      path.join(journalMod.getJournalRoot(), '2026', '2026-12', '2026-12-20.md'),
      'x',
    );
    await handlers.get('journal-library:upsert-entry')!(fakeEvent, { date: '2026-12-20', lifeLog: 'x' });
    await handlers.get('journal-library:update-meta')!(fakeEvent, { date: '2026-12-20', mood: '平静' });

    const calledChannels = assertMainWindowSenderMock.mock.calls.map((c) => c[1]);
    expect(calledChannels).toEqual(
      expect.arrayContaining([
        'notes:write-meta',
        'notes:write-file',
        'notes:create',
        'notes:rename',
        'notes:delete',
        'notes:move',
        'notes:export-pdf',
        'journal-library:write-file',
        'journal-library:upsert-entry',
        'journal-library:update-meta',
      ]),
    );

    // notes:read-file must remain callable by auxiliary notes-export=1 window
    assertMainWindowSenderMock.mockClear();
    fsMock.readFile.mockResolvedValueOnce('export content');
    const readRes = await handlers.get('notes:read-file')!(
      fakeEvent,
      path.join(notesMod.getNotesRoot(), 'a.md'),
    ) as { success: boolean; content?: string };
    expect(readRes).toMatchObject({
      success: true,
      content: 'export content',
      rootPath: notesMod.getNotesRoot(),
    });
    expect(assertMainWindowSenderMock).not.toHaveBeenCalled();

    // When assertMainWindowSender rejects an unauthorized sender, write handler aborts with success: false
    shellMock.trashItem.mockClear();
    assertMainWindowSenderMock.mockImplementationOnce(() => {
      throw new Error('未授权的窗口尝试调用主窗口接口：notes:delete');
    });
    const blockedRes = await handlers.get('notes:delete')!(fakeEvent, path.join(notesMod.getNotesRoot(), 'a.md')) as {
      success: boolean;
      error?: string;
    };
    expect(blockedRes.success).toBe(false);
    expect(blockedRes.error).toContain('未授权');
    expect(shellMock.trashItem).not.toHaveBeenCalled();
  });
});
