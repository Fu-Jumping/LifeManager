// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
  BrowserWindow: { getAllWindows: () => [] },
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
vi.mock('./ipcSenderGuard', () => ({
  assertMainWindowSender: vi.fn(),
}));

import { normalizeNotesMeta } from './shared/notesFsCore';

describe('Round 4 Slice E — Notes & Journal Library Main Process Hardening', () => {
  beforeEach(() => {
    handlers.clear();
    vi.clearAllMocks();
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
    expect(meta.docs[keys[0]]).toEqual({ tags: ['新'], starred: true });
  });

  it('N-13/N-14: notes:delete never silently permanently deletes on generic trashItem error, and notes:import decodes UTF-16LE BOM', async () => {
    const notesMod = await import('./notes');
    notesMod.setupNotesHandlers();

    const deleteHandler = handlers.get('notes:delete')!;
    shellMock.trashItem.mockRejectedValueOnce(new Error('Recycle bin unavailable'));
    const delRes = await deleteHandler({}, path.join(notesMod.getNotesRoot(), 'a.md')) as { success: boolean };
    if (process.platform === 'win32' || process.platform === 'darwin') {
      expect(delRes.success).toBe(false);
      expect(fsMock.rm).not.toHaveBeenCalled();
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
    const res1 = await readFileHandler({}, path.join(journalMod.getJournalRoot(), '2026', '12', '2026-12-20.md')) as {
      success: boolean;
      content?: string;
    };
    expect(res1.success).toBe(true);
    expect(res1.content).toBe('SQLite 中的真实日记');

    const res2 = await readFileHandler({}, path.join(journalMod.getJournalRoot(), '2026', '12', '2026-12-21.md')) as {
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
});
