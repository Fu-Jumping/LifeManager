// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '../../..');
const protectScript = path.join(repoRoot, 'scripts/eval/eval-db-protect.mjs');

const md5 = (buf: Buffer | string) => createHash('md5').update(buf).digest('hex');

const runProtect = (args: string[]) =>
  spawnSync(process.execPath, [protectScript, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });

describe('eval-db-protect.mjs (isolated temp backup / verify / status / restore)', () => {
  it('backs up DB, config, and notes, detects tampering, and restores exact MD5s', () => {
    const workRoot = mkdtempSync(path.join(tmpdir(), 'lm-protect-test-'));
    const appDir = path.join(workRoot, 'app-data');
    const notesDir = path.join(workRoot, 'notes');
    const backupRoot = path.join(workRoot, 'backups');

    try {
      mkdirSync(appDir, { recursive: true });
      mkdirSync(path.join(notesDir, 'study'), { recursive: true });

      const origDb = Buffer.from('SQLITE_ORIGINAL_BYTES_001');
      const origCfg = JSON.stringify({ notesRootPath: notesDir, version: 1 });
      const origNote = '# 原笔记\n\n原始正文内容。\n';

      writeFileSync(path.join(appDir, 'lifemanager.db'), origDb);
      writeFileSync(path.join(appDir, 'config.json'), origCfg, 'utf8');
      writeFileSync(path.join(notesDir, 'study', 'a.md'), origNote, 'utf8');

      // 1. 备份（含笔记）
      const backupRes = runProtect([
        'backup',
        '--tag',
        'test-tag',
        '--include-notes',
        '--app-dir',
        appDir,
        '--backup-root',
        backupRoot,
      ]);
      expect(backupRes.status).toBe(0);
      const manifestPath = path.join(backupRoot, 'eval-backup-test-tag', 'manifest.json');
      expect(existsSync(manifestPath)).toBe(true);
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      expect(manifest.anchorDate).toBe('2026-12-11');
      expect(manifest.notesIncluded).toBe(true);
      expect(manifest.notesFiles).toHaveLength(1);

      // 2. status 校验通过
      const statusRes = runProtect([
        'status',
        '--tag',
        'test-tag',
        '--backup-root',
        backupRoot,
      ]);
      expect(statusRes.status).toBe(0);
      expect(statusRes.stdout).toContain('"ok":true');

      // 3. 模拟评测过程改脏数据库与笔记，并新增临时笔记
      writeFileSync(path.join(appDir, 'lifemanager.db'), Buffer.from('MUTATED_EVAL_DB'));
      writeFileSync(path.join(notesDir, 'study', 'a.md'), '# 被改坏\n');
      writeFileSync(path.join(notesDir, 'study', 'temp-eval.md'), '# 评测残留\n');

      // 4. 恢复并核对 MD5 完全回到初始状态
      const restoreRes = runProtect([
        'restore',
        '--tag',
        'test-tag',
        '--include-notes',
        '--app-dir',
        appDir,
        '--backup-root',
        backupRoot,
      ]);
      expect(restoreRes.status).toBe(0);

      expect(md5(readFileSync(path.join(appDir, 'lifemanager.db')))).toBe(md5(origDb));
      expect(readFileSync(path.join(appDir, 'config.json'), 'utf8')).toBe(origCfg);
      expect(readFileSync(path.join(notesDir, 'study', 'a.md'), 'utf8')).toBe(origNote);
      expect(existsSync(path.join(notesDir, 'study', 'temp-eval.md'))).toBe(false);

      // 5. 篡改备份文件应导致 verify / status 返回非零
      writeFileSync(
        path.join(backupRoot, 'eval-backup-test-tag', 'lifemanager.db'),
        Buffer.from('CORRUPT_BACKUP'),
      );
      const badStatus = runProtect([
        'status',
        '--tag',
        'test-tag',
        '--backup-root',
        backupRoot,
      ]);
      expect(badStatus.status).toBe(1);
    } finally {
      rmSync(workRoot, { recursive: true, force: true });
    }
  });
});
