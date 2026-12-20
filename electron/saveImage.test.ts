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
      error: '导出路径不存在，请重新设置后重试',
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

  it('decodes extended image data-URL subtypes, sanitizes unsafe filenames, and leaves no .tmp residue (N-5)', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-n5-'));
    tempDirs.push(tempDir);
    const exportDir = path.join(tempDir, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });

    const payload = Buffer.from('png-test-bytes').toString('base64');
    const result1 = await saveImageToDefaultPath({
      data: `data:image/x-png;base64,${payload}`,
      fileName: '../bad:name?.png',
      defaultPath: exportDir,
    });
    expect(result1.canceled).toBe(false);
    expect(path.dirname(result1.filePath!)).toBe(exportDir);
    expect(path.basename(result1.filePath!)).toBe('badname.png');
    expect(
      (await fs.promises.readFile(result1.filePath!)).equals(Buffer.from('png-test-bytes')),
    ).toBe(true);

    const result2 = await saveImageToDefaultPath({
      data: `data:image/svg+xml;base64,${payload}`,
      fileName: '.png',
      defaultPath: exportDir,
    });
    expect(result2.canceled).toBe(false);
    expect(path.basename(result2.filePath!)).toBe('image.png');
    expect(fs.readdirSync(exportDir).filter((name) => name.includes('.tmp'))).toEqual([]);
  });
});
