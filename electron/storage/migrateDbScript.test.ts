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

  it('AUD-115: --dump-json 遇到损坏的 JSON 行时发出警告与校验错误并非零退出（不误报通过）', async () => {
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

    let exitStatus = 0;
    let combinedOutput = '';
    try {
      execFileSync(process.execPath, [scriptPath, '--db', dbPath, '--dump-json', outPath], {
        encoding: 'utf8',
      });
    } catch (err: any) {
      exitStatus = err.status ?? 1;
      combinedOutput = `${err.stdout ?? ''}\n${err.stderr ?? ''}`;
    }

    expect(exitStatus).not.toBe(0);
    expect(combinedOutput).toContain('跳过损坏行 tasks');
    expect(combinedOutput).toContain('校验失败');
    expect(combinedOutput).not.toContain('已通过导出回读校验');
  });

  it('AUD-115: rejects missing --db arg, rejects invalid schema_version (0/-1/1.5), warns on schema_version > 2, and writes dump atomically', async () => {
    const { spawnSync } = await import('node:child_process');
    const dir = createTempDir('lm-migrate-script-aud115-');
    const dbPath = path.join(dir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.close();

    // 1. Missing --db argument followed by --dump-json
    const missingArg = spawnSync(
      process.execPath,
      [scriptPath, '--db', '--dump-json', path.join(dir, 'out.json')],
      { encoding: 'utf8' },
    );
    expect(missingArg.status).not.toBe(0);
    expect(`${missingArg.stdout}\n${missingArg.stderr}`).toContain('--db');

    // 2. Invalid schema_version values (0, -1, 1.5) must fail inspection
    for (const badVersion of ['0', '-1', '1.5']) {
      const badDbPath = path.join(dir, `bad-${badVersion}.db`);
      fs.copyFileSync(dbPath, badDbPath);
      const raw = new Database(badDbPath);
      try {
        raw.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(badVersion);
      } finally {
        raw.close();
      }
      const res = spawnSync(process.execPath, [scriptPath, '--db', badDbPath], { encoding: 'utf8' });
      expect(res.status, `schema_version=${badVersion}`).not.toBe(0);
    }

    // 3. schema_version > 2 warns clearly and fails
    const futureDbPath = path.join(dir, 'future.db');
    fs.copyFileSync(dbPath, futureDbPath);
    const futureRaw = new Database(futureDbPath);
    try {
      futureRaw.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '99')").run();
    } finally {
      futureRaw.close();
    }
    const futureRes = spawnSync(process.execPath, [scriptPath, '--db', futureDbPath], { encoding: 'utf8' });
    expect(futureRes.status).not.toBe(0);
    expect(`${futureRes.stdout}\n${futureRes.stderr}`).toMatch(/高于当前脚本|v99/);

    // 4. Clean --dump-json replaces existing file atomically with zero .tmp residue
    const outPath = path.join(dir, 'clean-dump.json');
    fs.writeFileSync(outPath, '{"stale":true}', 'utf8');
    const cleanRes = spawnSync(
      process.execPath,
      [scriptPath, '--db', dbPath, '--dump-json', outPath],
      { encoding: 'utf8' },
    );
    expect(cleanRes.status).toBe(0);
    expect(`${cleanRes.stdout}\n${cleanRes.stderr}`).toContain('已通过导出回读校验');
    const parsedDump = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    expect(Array.isArray(parsedDump.tasks)).toBe(true);
    expect(fs.readdirSync(dir).filter((f) => f.includes('.tmp'))).toEqual([]);
  });

  it('allows fts_record_ranges without warnings, supports --db <dir> + BOM db.json + nested dump path, and preserves existing outPath on corrupt dump', async () => {
    const { spawnSync } = await import('node:child_process');
    const dir = createTempDir('lm-migrate-script-r3-');
    const dbPath = path.join(dir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.close();

    // 1. fts_record_ranges optional table + UTF-8 BOM db.json in --db <dir>
    const raw = new Database(dbPath);
    try {
      raw.exec(`
        CREATE TABLE IF NOT EXISTS fts_record_ranges (
          record_type TEXT PRIMARY KEY,
          start_date TEXT NOT NULL,
          end_date TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    } finally {
      raw.close();
    }
    fs.writeFileSync(
      path.join(dir, 'db.json'),
      `\uFEFF${JSON.stringify({ tasks: [{ id: 'bom-task' }] })}`,
      'utf8',
    );

    const statusRes = spawnSync(process.execPath, [scriptPath, '--db', dir], { encoding: 'utf8' });
    expect(statusRes.status).toBe(0);
    const statusOut = `${statusRes.stdout}\n${statusRes.stderr}`;
    expect(statusOut).not.toContain('发现非预期表');
    expect(statusOut).not.toContain('预期清单之外的表');
    expect(statusOut).toContain('tasks = 1');

    // 2. --db <dir> --dump-json <nested/new/dir/out.json> creates parent directory and dumps cleanly
    const nestedOutPath = path.join(dir, 'nested', 'sub', 'dump.json');
    const dumpRes = spawnSync(
      process.execPath,
      [scriptPath, '--db', dir, '--dump-json', nestedOutPath],
      { encoding: 'utf8' },
    );
    expect(dumpRes.status).toBe(0);
    expect(fs.existsSync(nestedOutPath)).toBe(true);
    expect(Array.isArray(JSON.parse(fs.readFileSync(nestedOutPath, 'utf8')).tasks)).toBe(true);

    // 3. Corrupt DB dump must NOT overwrite existing outPath or leave .tmp residue
    const corruptRaw = new Database(dbPath);
    try {
      corruptRaw
        .prepare(
          `INSERT INTO tasks (ext_id, date, status, type, payload)
           VALUES ('t-bad', '2026-12-30', 'todo', 'normal', '{broken')`,
        )
        .run();
    } finally {
      corruptRaw.close();
    }
    const protectedOutPath = path.join(dir, 'keep-existing.json');
    fs.writeFileSync(protectedOutPath, '{"keep":"original"}', 'utf8');
    const failedDump = spawnSync(
      process.execPath,
      [scriptPath, '--db', dir, '--dump-json', protectedOutPath],
      { encoding: 'utf8' },
    );
    expect(failedDump.status).not.toBe(0);
    expect(fs.readFileSync(protectedOutPath, 'utf8')).toBe('{"keep":"original"}');
    expect(fs.readdirSync(dir).filter((f) => f.includes('.tmp'))).toEqual([]);
  });
});
