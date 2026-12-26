// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupOrphanedDietMediaFiles } from './dietMediaCleanup';
import type { DietRecord } from '../src/types';

describe('dietMediaCleanup (AUD-031)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('returns zero counts cleanly when media/diet directory does not exist', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-diet-clean-empty-'));
    tempDirs.push(tempDir);

    const res = await cleanupOrphanedDietMediaFiles({
      userDataDir: tempDir,
      dietRecords: [],
    });

    expect(res).toEqual({
      scannedCount: 0,
      deletedFiles: [],
      retainedCount: 0,
    });
  });

  it('deletes unreferenced old files and expired soft-deleted refs while preserving active, fresh, and within-retention files', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-diet-clean-'));
    tempDirs.push(tempDir);
    const dietDir = path.join(tempDir, 'media', 'diet');
    fs.mkdirSync(dietDir, { recursive: true });

    const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
    const oldTime = new Date(nowMs - 5 * 60_000);
    const freshTime = new Date(nowMs - 10_000);

    const activeFile = path.join(dietDir, 'active.jpg');
    const softRecentFile = path.join(dietDir, 'soft-recent.jpg');
    const softExpiredFile = path.join(dietDir, 'soft-expired.jpg');
    const orphanOldFile = path.join(dietDir, 'orphan-old.jpg');
    const orphanFreshFile = path.join(dietDir, 'orphan-fresh.jpg');

    for (const filePath of [activeFile, softRecentFile, softExpiredFile, orphanOldFile, orphanFreshFile]) {
      fs.writeFileSync(filePath, 'img-bytes');
    }
    for (const filePath of [activeFile, softRecentFile, softExpiredFile, orphanOldFile]) {
      fs.utimesSync(filePath, oldTime, oldTime);
    }
    fs.utimesSync(orphanFreshFile, freshTime, freshTime);

    const dietRecords: DietRecord[] = [
      {
        id: 'diet-active',
        date: '2026-06-15',
        time: '12:00',
        type: 'lunch',
        name: '活跃记录',
        image: `lifemanager-file://${activeFile.replace(/\\/g, '/')}`,
        tags: [],
        createdAt: '2026-06-15T11:50:00.000Z',
        updatedAt: '2026-06-15T11:50:00.000Z',
        deletedAt: null,
      },
      {
        id: 'diet-soft-recent',
        date: '2026-06-14',
        time: '12:00',
        type: 'lunch',
        name: '近期软删',
        image: softRecentFile,
        tags: [],
        createdAt: '2026-06-14T11:00:00.000Z',
        updatedAt: '2026-06-14T12:00:00.000Z',
        deletedAt: '2026-06-13T12:00:00.000Z',
      },
      {
        id: 'diet-soft-expired',
        date: '2026-06-01',
        time: '12:00',
        type: 'lunch',
        name: '过期软删',
        image: softExpiredFile,
        tags: [],
        createdAt: '2026-06-01T11:00:00.000Z',
        updatedAt: '2026-06-02T12:00:00.000Z',
        deletedAt: '2026-06-05T12:00:00.000Z',
      },
    ];

    const result = await cleanupOrphanedDietMediaFiles({
      userDataDir: tempDir,
      dietRecords,
      nowMs,
      softDeleteRetentionMs: 7 * 24 * 60 * 60 * 1000,
      minUnreferencedAgeMs: 60_000,
    });

    expect(result.scannedCount).toBe(5);
    expect(result.deletedFiles.sort()).toEqual([orphanOldFile, softExpiredFile].sort());
    expect(result.retainedCount).toBe(2);

    expect(fs.existsSync(activeFile)).toBe(true);
    expect(fs.existsSync(softRecentFile)).toBe(true);
    expect(fs.existsSync(orphanFreshFile)).toBe(true);
    expect(fs.existsSync(softExpiredFile)).toBe(false);
    expect(fs.existsSync(orphanOldFile)).toBe(false);
  });
});
