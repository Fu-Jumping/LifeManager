// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { saveImageToDefaultPath } from './saveImage';

describe('saveImageToDefaultPath', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('returns the existing readable error when the default export directory is missing', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-'));
    tempDirs.push(tempDir);

    const missingDir = path.join(tempDir, 'missing-folder');

    await expect(
      saveImageToDefaultPath({
        data: 'data:image/png;base64,AAAA',
        fileName: 'summary.png',
        defaultPath: missingDir,
      }),
    ).resolves.toEqual({
      canceled: true,
      error: '导出路径不存在，请在用户选项中重新设置',
      normalizedDir: path.resolve(missingDir),
    });
  });

  it('normalizes an image default path to its parent directory and writes the image file', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-'));
    tempDirs.push(tempDir);

    const nestedDir = path.join(tempDir, 'exports');
    fs.mkdirSync(nestedDir, { recursive: true });

    const explicitPath = path.join(nestedDir, 'old-preview.jpg');

    const result = await saveImageToDefaultPath({
      data: 'data:image/png;base64,AAAA',
      fileName: 'summary.png',
      defaultPath: explicitPath,
    });

    expect(result).toEqual({
      canceled: false,
      filePath: path.join(nestedDir, 'summary.png'),
      normalizedDir: nestedDir,
    });

    const saved = await fs.promises.readFile(path.join(nestedDir, 'summary.png'));
    expect(saved.equals(Buffer.from('AAAA', 'base64'))).toBe(true);
  });

  it('does not overwrite an existing export file in the default directory', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-'));
    tempDirs.push(tempDir);

    const nestedDir = path.join(tempDir, 'exports');
    fs.mkdirSync(nestedDir, { recursive: true });
    await fs.promises.writeFile(path.join(nestedDir, 'summary.png'), Buffer.from('old'));

    const result = await saveImageToDefaultPath({
      data: 'data:image/png;base64,AAAA',
      fileName: 'summary.png',
      defaultPath: nestedDir,
    });

    expect(result).toEqual({
      canceled: false,
      filePath: path.join(nestedDir, 'summary (2).png'),
      normalizedDir: nestedDir,
    });

    const original = await fs.promises.readFile(path.join(nestedDir, 'summary.png'));
    const next = await fs.promises.readFile(path.join(nestedDir, 'summary (2).png'));
    expect(original.equals(Buffer.from('old'))).toBe(true);
    expect(next.equals(Buffer.from('AAAA', 'base64'))).toBe(true);
  });
});
