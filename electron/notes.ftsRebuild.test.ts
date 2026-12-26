// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearFtsNotesRebuildPending,
  ensureSchema,
  hasFtsNotesRebuildPending,
} from './storage/schema';
import { createFtsIndexRepository } from './storage/ftsIndexRepository';

let currentSqliteDb: Database.Database | null = null;
let currentNotesRoot = '';

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) => (name === 'documents' ? currentNotesRoot : currentNotesRoot)),
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => []),
  },
  dialog: {},
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn(),
    removeHandler: vi.fn(),
  },
  shell: {},
}));

vi.mock('./db', () => ({
  getMainSqliteDatabase: vi.fn(() => currentSqliteDb),
  isBackupOperationInFlight: vi.fn(() => false),
  assertNoBackupInFlight: vi.fn(),
}));

const tempDirs: string[] = [];

afterEach(async () => {
  if (currentSqliteDb) {
    currentSqliteDb.close();
    currentSqliteDb = null;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
  vi.clearAllMocks();
  vi.resetModules();
});

describe('notes syncAllNotesFtsBestEffort rebuild clearing (AUD-087)', () => {
  it('rebuilds legacy fts_notes lacking tags_json and clears hasFtsNotesRebuildPending flag', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-notes-fts-rebuild-'));
    tempDirs.push(dir);
    currentNotesRoot = dir;
    await fs.writeFile(path.join(dir, 'study.md'), '# 图书馆学习\n\n深度工作复盘。', 'utf8');
    await fs.mkdir(path.join(dir, '.lifemanager'), { recursive: true });
    await fs.writeFile(
      path.join(dir, '.lifemanager', 'note-meta.json'),
      JSON.stringify({ version: 1, docs: { 'study.md': { tags: ['图书馆', '深度工作'] } } }),
      'utf8',
    );

    const db = new Database(':memory:');
    currentSqliteDb = db;
    db.exec(`
      CREATE VIRTUAL TABLE fts_notes USING fts5(
        note_path UNINDEXED,
        content_hash UNINDEXED,
        segmented_title,
        title,
        segmented_text,
        tags_text,
        tokenize = 'unicode61 remove_diacritics 2'
      );
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta (key, value) VALUES ('schema_version', '2');
    `);
    ensureSchema(db);
    expect(hasFtsNotesRebuildPending(db)).toBe(true);

    const notesMod = await import('./notes');
    await notesMod.syncAllNotesFtsBestEffort(dir);

    expect(hasFtsNotesRebuildPending(db)).toBe(false);
    expect(notesMod.isNotesFtsInitialized()).toBe(true);

    // Cold-cache search confirms note and original multi-char tags were rebuilt into fts_notes
    const repo = createFtsIndexRepository(db);
    const hits = repo.searchNotes({ query: '图书馆', limit: 10 });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      notePath: 'study.md',
      tags: ['图书馆', '深度工作'],
    });
    clearFtsNotesRebuildPending(db);
  });
});
