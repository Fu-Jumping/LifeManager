import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SqliteStore } from './sqliteStore';

const scriptPath = path.resolve(__dirname, '../../scripts/migrate-db.cjs');
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('scripts/migrate-db.cjs (T03-09)', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('v2 数据库（含 FTS5 影子表与 agent_committed_idempotency）检查不触发非预期表警告', () => {
    const dir = createTempDir('lm-migrate-script-v2-');
    const dbPath = path.join(dir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.close();

    // Ensure agent_committed_idempotency exists too without causing warnings
    const raw = new Database(dbPath);
    try {
      raw.exec(`
        CREATE TABLE IF NOT EXISTS agent_committed_idempotency (
          idempotency_key TEXT PRIMARY KEY,
          result_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
    } finally {
      raw.close();
    }

    const stdout = execFileSync(process.execPath, [scriptPath, '--db', dbPath], {
      encoding: 'utf8',
    });
    expect(stdout).not.toContain('发现非预期表');
    expect(stdout).not.toContain('缺少预期表');
  });

  it('--dump-json 遇到损坏的 JSON 行时发出警告并跳过，不中断导出', async () => {
    const dir = createTempDir('lm-migrate-script-corrupt-');
    const dbPath = path.join(dir, 'lifemanager.db');
    const outPath = path.join(dir, 'dump.json');
    const store = SqliteStore.open(dbPath);
    try {
      store.data = {
        ...store.data,
        tasks: [
          {
            id: 't-ok',
            title: '正常任务',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-24T08:00:00.000Z',
            updatedAt: '2026-12-24T08:00:00.000Z',
          },
        ],
      };
      await store.write();
    } finally {
      store.close();
    }

    const raw = new Database(dbPath);
    try {
      raw.prepare(
        `INSERT INTO tasks (ext_id, date, status, type, payload)
         VALUES ('t-bad', '2026-12-24', 'todo', 'normal', '{corrupt')`,
      ).run();
    } finally {
      raw.close();
    }

    const stdout = execFileSync(
      process.execPath,
      [scriptPath, '--db', dbPath, '--dump-json', outPath],
      { encoding: 'utf8' },
    );
    expect(stdout).toContain('已通过导出回读校验');
    const dumped = JSON.parse(fs.readFileSync(outPath, 'utf8')) as {
      tasks: Array<{ id: string }>;
    };
    expect(dumped.tasks.some((t) => t.id === 't-ok')).toBe(true);
    expect(dumped.tasks.some((t) => t.id === 't-bad')).toBe(false);
  });
});
