import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../src/types';
import { DEFAULT_SETTINGS } from '../src/shared/settings';

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown> | unknown>(),
  journalRoot: '',
  mockDbData: null as unknown as DBData,
  writeCalls: 0,
}));

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) => {
      if (name === 'documents') return path.dirname(state.journalRoot);
      return state.journalRoot;
    }),
  },
  ipcMain: {
    removeHandler: vi.fn((channel: string) => {
      state.handlers.delete(channel);
    }),
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => Promise<unknown> | unknown) => {
      state.handlers.set(channel, handler);
    }),
  },
  shell: {
    openPath: vi.fn(async () => ''),
    showItemInFolder: vi.fn(),
  },
}));

vi.mock('./db', () => ({
  broadcastDBUpdated: vi.fn(),
  bumpCollectionGenerations: vi.fn(),
  enqueueMainDBWrite: vi.fn(async <T>(task: () => Promise<T>) => task()),
  getMainSqliteDatabase: vi.fn(() => null),
  isBackupOperationInFlight: vi.fn(() => false),
  assertNoBackupInFlight: vi.fn(),
  getMainDB: vi.fn(() => ({
    get data() {
      return state.mockDbData;
    },
    write: vi.fn(async () => {
      state.writeCalls += 1;
    }),
  })),
}));

import {
  buildJournalTree,
  reconcileJournalLibraryMirror,
  searchJournalEntries,
  setupJournalLibraryHandlers,
} from './journalLibrary';
import { setIpcSenderGuardBypassForTests } from './ipcSenderGuard';
import { searchNotes } from './shared/notesFsCore';

const tempDirs: string[] = [];

const createTempDir = async (prefix: string): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const createBaseDbData = (journals: DBData['journals']): DBData => ({
  tasks: [],
  focusLogs: [],
  dailyStats: [],
  habits: [],
  habitRecords: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  journals,
  weeklyReviews: [],
  reflectionLetters: [],
  progressRecords: [],
  countdowns: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  settings: {
    ...structuredClone(DEFAULT_SETTINGS),
    general: { ...DEFAULT_SETTINGS.general, theme: 'emerald' },
    schedule: { ...DEFAULT_SETTINGS.schedule, dayStartHour: 0 },
  },
});

const encodeUtf16LeWithBom = (text: string): Buffer => {
  const bom = Buffer.from([0xff, 0xfe]);
  const body = Buffer.from(text, 'utf16le');
  return Buffer.concat([bom, body]);
};

const encodeUtf16BeWithBom = (text: string): Buffer => {
  const le = Buffer.from(text, 'utf16le');
  const be = Buffer.allocUnsafe(le.length);
  for (let i = 0; i < le.length; i += 2) {
    be[i] = le[i + 1]!;
    be[i + 1] = le[i]!;
  }
  return Buffer.concat([Buffer.from([0xfe, 0xff]), be]);
};

const encodeUtf8WithBom = (text: string): Buffer =>
  Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);

describe('Wave 2 Batch 2B — Backend Notes & JournalLibrary', () => {
  let savedJournalRootEnv: string | undefined;

  beforeEach(async () => {
    savedJournalRootEnv = process.env.LM_JOURNAL_ROOT;
    state.handlers.clear();
    state.writeCalls = 0;
    const baseDir = await createTempDir('lm-batch2b-journal-');
    state.journalRoot = path.join(baseDir, 'journals');
    await fs.mkdir(state.journalRoot, { recursive: true });
    process.env.LM_JOURNAL_ROOT = state.journalRoot;
    setIpcSenderGuardBypassForTests(true);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    setIpcSenderGuardBypassForTests(false);
    if (savedJournalRootEnv !== undefined) {
      process.env.LM_JOURNAL_ROOT = savedJournalRootEnv;
    } else {
      delete process.env.LM_JOURNAL_ROOT;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  describe('AUD-081: JournalLibrary 规范化日期键、层级校验与读锁保护', () => {
    it('canonicalizes mismatched DB key "2026-05-09" -> entry.date "2026-05-10" across tree, search, meta, read, write, upsert, and update-meta', async () => {
      state.mockDbData = createBaseDbData({
        '2026-05-09': {
          date: '2026-05-10',
          lifeLog: 'Content for May 10',
          showInLibrary: true,
          mood: 'calm',
          starred: true,
          updatedAt: '2026-05-10T12:00:00.000Z',
        },
      });

      setupJournalLibraryHandlers();

      const tree = buildJournalTree(state.mockDbData.journals, state.journalRoot);
      const leafTitles = tree.flatMap((y) => y.children?.flatMap((m) => m.children?.map((f) => f.title) ?? []) ?? []);
      expect(leafTitles).toEqual(['2026-05-10.md']);

      const searchHits = searchJournalEntries(state.mockDbData.journals, 'May 10', undefined, state.journalRoot);
      expect(searchHits).toHaveLength(1);
      expect(searchHits[0]?.title).toBe('2026-05-10.md');

      const getMeta = state.handlers.get('journal-library:get-meta')!;
      const metaRes = (await getMeta({})) as { success: boolean; meta: Record<string, { mood?: string; starred?: boolean }> };
      expect(metaRes.success).toBe(true);
      expect(metaRes.meta['2026-05-10']).toMatchObject({ mood: 'calm', starred: true });
      expect(metaRes.meta['2026-05-09']).toBeUndefined();

      const canonicalPath = path.join(state.journalRoot, '2026', '2026-05', '2026-05-10.md');
      const readFile = state.handlers.get('journal-library:read-file')!;
      const readRes = (await readFile({}, canonicalPath)) as { success: boolean; content?: string };
      expect(readRes.success).toBe(true);
      expect(readRes.content).toBe('Content for May 10');

      const updateMeta = state.handlers.get('journal-library:update-meta')!;
      const updateMetaRes = (await updateMeta({}, { date: '2026-05-10', starred: false })) as {
        success: boolean;
        journal?: { date: string; starred?: boolean };
      };
      expect(updateMetaRes.success).toBe(true);
      expect(updateMetaRes.journal?.starred).toBe(false);
      expect(state.mockDbData.journals['2026-05-10']?.starred).toBe(false);
      expect(state.mockDbData.journals['2026-05-09']).toBeUndefined();

      // Re-introduce mismatched key and verify write-file & upsert-entry canonicalize storage keys
      state.mockDbData.journals = {
        '2026-05-09': {
          date: '2026-05-10',
          lifeLog: 'Old text',
          showInLibrary: true,
          updatedAt: '2026-05-10T12:00:00.000Z',
        },
      };
      const writeFile = state.handlers.get('journal-library:write-file')!;
      const writeRes = (await writeFile({}, canonicalPath, 'Updated via write-file')) as { success: boolean };
      expect(writeRes.success).toBe(true);
      expect(state.mockDbData.journals['2026-05-10']?.lifeLog).toBe('Updated via write-file');
      expect(state.mockDbData.journals['2026-05-09']).toBeUndefined();

      state.mockDbData.journals = {
        '2026-05-09': {
          date: '2026-05-10',
          lifeLog: 'Old text 2',
          showInLibrary: true,
          updatedAt: '2026-05-10T12:00:00.000Z',
        },
      };
      const upsertEntry = state.handlers.get('journal-library:upsert-entry')!;
      const upsertRes = (await upsertEntry({}, { date: '2026-05-10', lifeLog: 'Updated via upsert' })) as {
        success: boolean;
      };
      expect(upsertRes.success).toBe(true);
      expect(state.mockDbData.journals['2026-05-10']?.lifeLog).toBe('Updated via upsert');
      expect(state.mockDbData.journals['2026-05-09']).toBeUndefined();
    });

    it('rejects flat or non-YYYY/YYYY-MM/YYYY-MM-DD.md paths with INVALID_PATH on read-file and write-file', async () => {
      state.mockDbData = createBaseDbData({
        '2026-05-10': {
          date: '2026-05-10',
          lifeLog: 'Valid entry',
          showInLibrary: true,
        },
      });
      setupJournalLibraryHandlers();

      const readFile = state.handlers.get('journal-library:read-file')!;
      const writeFile = state.handlers.get('journal-library:write-file')!;

      const flatPath = path.join(state.journalRoot, '2026-05-10.md');
      const mismatchedHierarchyPath = path.join(state.journalRoot, '2026', '2026-04', '2026-05-10.md');

      for (const badPath of [flatPath, mismatchedHierarchyPath]) {
        const rRes = (await readFile({}, badPath)) as { success: boolean; code?: string };
        expect(rRes.success).toBe(false);
        expect(rRes.code).toBe('INVALID_PATH');

        const wRes = (await writeFile({}, badPath, 'hack')) as { success: boolean; code?: string };
        expect(wRes.success).toBe(false);
        expect(wRes.code).toBe('INVALID_PATH');
      }
    });

    it('propagates EBUSY/EACCES instead of treating locked mirror files as missing and overwriting them', async () => {
      const mirrorPath = path.join(state.journalRoot, '2026', '2026-05', '2026-05-10.md');
      await fs.mkdir(path.dirname(mirrorPath), { recursive: true });
      await fs.writeFile(mirrorPath, 'External user edits on locked file', 'utf-8');

      const journals: DBData['journals'] = {
        '2026-05-10': {
          date: '2026-05-10',
          lifeLog: 'DB version',
          showInLibrary: true,
        },
      };
      state.mockDbData = createBaseDbData(journals);

      const origReadFile = fs.readFile.bind(fs);
      const readSpy = vi.spyOn(fs, 'readFile').mockImplementation(async (target, options) => {
        if (path.resolve(String(target)) === path.resolve(mirrorPath)) {
          const err = new Error('file locked') as NodeJS.ErrnoException;
          err.code = 'EBUSY';
          throw err;
        }
        return origReadFile(target, options as Parameters<typeof fs.readFile>[1]);
      });

      await expect(reconcileJournalLibraryMirror(state.journalRoot, journals)).rejects.toThrow();

      readSpy.mockRestore();
      // Original disk file content must remain intact (not overwritten by DB version)
      expect(await fs.readFile(mirrorPath, 'utf-8')).toBe('External user edits on locked file');
    });
  });

  describe('AUD-164: Notes 全文搜索支持 UTF-16 LE / UTF-16 BE / UTF-8 BOM 解码', () => {
    it('finds matches across UTF-16 LE BOM, UTF-16 BE BOM, and UTF-8 BOM markdown files without mojibake', async () => {
      const notesRoot = await createTempDir('lm-aud164-notes-');

      const textUtf16Le = '# 笔记 A\n包含 测试关键词 的 UTF-16 LE 内容';
      const textUtf16Be = '# 笔记 B\n包含 测试关键词 的 UTF-16 BE 内容';
      const textUtf8Bom = '# 笔记 C\n包含 测试关键词 的 UTF-8 BOM 内容';

      await fs.writeFile(path.join(notesRoot, 'utf16le.md'), encodeUtf16LeWithBom(textUtf16Le));
      await fs.writeFile(path.join(notesRoot, 'utf16be.md'), encodeUtf16BeWithBom(textUtf16Be));
      await fs.writeFile(path.join(notesRoot, 'utf8bom.md'), encodeUtf8WithBom(textUtf8Bom));

      const results = await searchNotes(notesRoot, '测试关键词');
      const byTitle = new Map(results.map((item) => [item.title, item]));

      expect(byTitle.has('utf16le.md')).toBe(true);
      expect(byTitle.has('utf16be.md')).toBe(true);
      expect(byTitle.has('utf8bom.md')).toBe(true);

      for (const fileName of ['utf16le.md', 'utf16be.md', 'utf8bom.md']) {
        const hit = byTitle.get(fileName)!;
        expect(hit.excerpt).toContain('测试关键词');
        expect(hit.excerpt).not.toContain('\u0000');
        expect(hit.excerpt).not.toContain('\uFEFF');
      }
    });
  });
});
