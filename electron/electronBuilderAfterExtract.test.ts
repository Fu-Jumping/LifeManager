// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const afterExtract = require('../scripts/electronBuilder.afterExtract.cjs') as (context: {
  electronPlatformName: string;
  appOutDir: string;
}) => Promise<void>;

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('scripts/electronBuilder.afterExtract.cjs (AUD-106)', () => {
  it('passes when all required Electron unpacked entries exist and fails when icudtl.dat / v8_context_snapshot.bin / ffmpeg.dll are missing', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-after-extract-'));
    tempDirs.push(dir);

    const requiredFiles = [
      'electron.exe',
      'resources.pak',
      'icudtl.dat',
      'v8_context_snapshot.bin',
      'ffmpeg.dll',
      'LICENSE.electron.txt',
    ];
    for (const file of requiredFiles) {
      await fs.writeFile(path.join(dir, file), Buffer.from('stub-binary-bytes'));
    }
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true });

    await expect(
      afterExtract({ electronPlatformName: 'win32', appOutDir: dir }),
    ).resolves.toBeUndefined();

    // Remove icudtl.dat -> must fail with explicit error mentioning icudtl.dat=missing
    await fs.rm(path.join(dir, 'icudtl.dat'));
    await expect(
      afterExtract({ electronPlatformName: 'win32', appOutDir: dir }),
    ).rejects.toThrow(/icudtl\.dat=missing/);
  });
});
