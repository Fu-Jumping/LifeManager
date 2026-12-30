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

  it('AUD-091: uses short .lm-*.tmp temp filenames so long target paths (~235 chars) succeed cleanly', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-atomic-long-'));
    tempDirs.push(dir);
    const subA = 'segment_' + 'a'.repeat(55);
    const subB = 'segment_' + 'b'.repeat(55);
    const deepDir = path.join(dir, subA, subB);
    await fs.mkdir(deepDir, { recursive: true });
    const remaining = Math.max(24, 236 - deepDir.length - 1);
    const target = path.join(deepDir, `${'note_'.padEnd(remaining - 5, 'x')}.json`);

    const tempNames: string[] = [];
    const origRename = fs.rename.bind(fs);
    const renameSpy = vi.spyOn(fs, 'rename').mockImplementation(async (oldPath, newPath) => {
      tempNames.push(path.basename(String(oldPath)));
      return origRename(oldPath, newPath);
    });

    try {
      await atomicWriteFileSafe(target, JSON.stringify({ ok: true }));
      expect(JSON.parse(await fs.readFile(target, 'utf8'))).toEqual({ ok: true });
      expect(tempNames).toHaveLength(1);
      expect(tempNames[0]).toMatch(/^\.lm-[0-9a-f]+\.tmp$/);
      expect(tempNames[0]!.length).toBeLessThanOrEqual(24);
    } finally {
      renameSpy.mockRestore();
    }
  });

  it('BA-09: opens temp file with wx, retries on EEXIST without removing colliding file, and chmods handle before rename without post-rename chmod', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-atomic-ba09-'));
    tempDirs.push(dir);
    const target = path.join(dir, 'secret.json');
    const origOpen = fs.open.bind(fs);
    const origPlatform = process.platform;
    const callOrder: string[] = [];
    const seenFlags: string[] = [];
    let openAttempts = 0;

    const openSpy = vi.spyOn(fs, 'open').mockImplementation(async (filePath, flags, mode) => {
      openAttempts += 1;
      seenFlags.push(String(flags));
      if (openAttempts === 1) {
        const err = new Error('file exists') as NodeJS.ErrnoException;
        err.code = 'EEXIST';
        throw err;
      }
      const handle = await origOpen(filePath, flags, mode);
      const origChmod = handle.chmod.bind(handle);
      const origClose = handle.close.bind(handle);
      handle.chmod = vi.fn(async (nextMode: Parameters<typeof origChmod>[0]) => {
        callOrder.push(`handle.chmod:${nextMode}`);
        // Windows NTFS ignores POSIX mode; verify invocation without failing on unsupported fs
        return origChmod(nextMode).catch(() => undefined);
      });
      handle.close = vi.fn(async () => {
        callOrder.push('handle.close');
        return origClose();
      });
      return handle;
    });
    const origRename = fs.rename.bind(fs);
    const renameSpy = vi.spyOn(fs, 'rename').mockImplementation(async (oldPath, newPath) => {
      callOrder.push('fs.rename');
      return origRename(oldPath, newPath);
    });
    const chmodSpy = vi.spyOn(fs, 'chmod').mockImplementation(async () => {
      callOrder.push('fs.chmod');
    });
    const rmSpy = vi.spyOn(fs, 'rm');

    Object.defineProperty(process, 'platform', { value: 'linux' });
    try {
      await atomicWriteFileSafe(target, '{"ok":true}', { mode: 0o600 });
      expect(openAttempts).toBe(2);
      expect(seenFlags).toEqual(['wx', 'wx']);
      expect(callOrder).toEqual([`handle.chmod:${0o600}`, 'handle.close', 'fs.rename']);
      expect(chmodSpy).not.toHaveBeenCalled();
      expect(rmSpy).not.toHaveBeenCalled();
      expect(await fs.readFile(target, 'utf8')).toBe('{"ok":true}');
    } finally {
      Object.defineProperty(process, 'platform', { value: origPlatform });
      openSpy.mockRestore();
      renameSpy.mockRestore();
      chmodSpy.mockRestore();
      rmSpy.mockRestore();
    }
  });
});
