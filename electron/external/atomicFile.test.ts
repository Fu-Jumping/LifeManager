// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { atomicWriteFileSafe } from './atomicFile';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('atomicWriteFileSafe', () => {
  it('writes concurrently to the same path without temp filename collisions or leftovers', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-atomic-'));
    tempDirs.push(dir);
    const target = path.join(dir, 'state.json');

    await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        atomicWriteFileSafe(target, JSON.stringify({ seq: idx })),
      ),
    );

    const parsed = JSON.parse(await fs.readFile(target, 'utf8')) as { seq: number };
    expect(parsed.seq).toBeGreaterThanOrEqual(0);
    expect(parsed.seq).toBeLessThan(12);
    const files = await fs.readdir(dir);
    expect(files).toEqual(['state.json']);
  });

  it('retries transient EPERM/EBUSY rename errors and cleans up temp files on permanent failure', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-atomic-retry-'));
    tempDirs.push(dir);
    const target = path.join(dir, 'retry.json');

    let attempts = 0;
    const origRename = fs.rename.bind(fs);
    const renameSpy = vi.spyOn(fs, 'rename').mockImplementation(async (oldPath, newPath) => {
      attempts += 1;
      if (attempts <= 2) {
        const err = new Error('transient lock') as NodeJS.ErrnoException;
        err.code = attempts === 1 ? 'EPERM' : 'EBUSY';
        throw err;
      }
      return origRename(oldPath, newPath);
    });

    await atomicWriteFileSafe(target, 'ok-after-retry');
    expect(attempts).toBe(3);
    expect(await fs.readFile(target, 'utf8')).toBe('ok-after-retry');

    renameSpy.mockImplementation(async () => {
      const err = new Error('permanent lock') as NodeJS.ErrnoException;
      err.code = 'EACCES';
      throw err;
    });

    await expect(atomicWriteFileSafe(target, 'should-fail')).rejects.toThrow(/permanent lock/);
    const filesAfterFail = await fs.readdir(dir);
    expect(filesAfterFail).toEqual(['retry.json']);
    renameSpy.mockRestore();
  });
});
