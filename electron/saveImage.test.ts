// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as atomicFileModule from './external/atomicFile';
import {
  normalizeImageExportDir,
  normalizeSavedImageExtension,
  resolveAvailableImagePath,
  sanitizeExportFileName,
  saveImageToDefaultPath,
} from './saveImage';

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

  it('NT-7: preserves dotted names, enforces .png output extension, and bounds collision lookup', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-nt7-'));
    tempDirs.push(tempDir);
    const exportDir = path.join(tempDir, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });

    expect(sanitizeExportFileName('2026.12.24')).toEqual({ name: '2026.12.24', ext: '.png' });
    expect(sanitizeExportFileName('v1.2')).toEqual({ name: 'v1.2', ext: '.png' });
    expect(sanitizeExportFileName('nul.jpg')).toEqual({ name: 'export_nul', ext: '.jpg' });

    const payload = Buffer.from('png-bytes').toString('base64');

    const dottedRes = await saveImageToDefaultPath({
      data: `data:image/png;base64,${payload}`,
      fileName: '2026.12.24',
      defaultPath: exportDir,
    });
    expect(dottedRes.canceled).toBe(false);
    expect(path.basename(dottedRes.filePath!)).toBe('2026.12.24.png');

    const jpgRes = await saveImageToDefaultPath({
      data: `data:image/png;base64,${payload}`,
      fileName: 'export.jpg',
      defaultPath: exportDir,
    });
    expect(jpgRes.canceled).toBe(false);
    expect(path.basename(jpgRes.filePath!)).toBe('export.png');

    await fs.promises.writeFile(path.join(exportDir, 'cap.png'), Buffer.from('1'));
    await fs.promises.writeFile(path.join(exportDir, 'cap (2).png'), Buffer.from('2'));
    await expect(resolveAvailableImagePath(exportDir, 'cap.png', 2)).rejects.toThrow(/同名导出图片过多/);
  });

  it('T04-03: catches write permission errors (EACCES/EPERM) instead of rejecting and returns structured error result', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-eacces-'));
    tempDirs.push(tempDir);
    const exportDir = path.join(tempDir, 'protected');
    fs.mkdirSync(exportDir, { recursive: true });

    const writeSpy = vi.spyOn(atomicFileModule, 'atomicWriteFileSafe').mockRejectedValueOnce(
      Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }),
    );

    try {
      const result = await saveImageToDefaultPath({
        data: 'data:image/png;base64,AAAA',
        fileName: 'summary.png',
        defaultPath: exportDir,
      });

      expect(result).toEqual({
        canceled: true,
        success: false,
        errorCode: 'EACCES',
        errorMessage: '导出路径没有写入权限，请重新设置后重试',
        error: '导出路径没有写入权限，请重新设置后重试',
        normalizedDir: exportDir,
      });
    } finally {
      writeSpy.mockRestore();
    }
  });

  it('T02-08: normalizeSavedImageExtension increments _1/_2 suffix when forced .png rewrite collides with existing file', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-t0208-'));
    tempDirs.push(tempDir);

    const jpgChoice = path.join(tempDir, 'daily.jpg');
    expect(normalizeSavedImageExtension(jpgChoice)).toBe(path.join(tempDir, 'daily.png'));

    await fs.promises.writeFile(path.join(tempDir, 'daily.png'), Buffer.from('existing-0'));
    expect(normalizeSavedImageExtension(jpgChoice)).toBe(path.join(tempDir, 'daily_1.png'));

    await fs.promises.writeFile(path.join(tempDir, 'daily_1.png'), Buffer.from('existing-1'));
    expect(normalizeSavedImageExtension(jpgChoice)).toBe(path.join(tempDir, 'daily_2.png'));

    // Explicit .png path already confirmed by OS save dialog is returned unchanged
    const explicitPng = path.join(tempDir, 'daily.png');
    expect(normalizeSavedImageExtension(explicitPng)).toBe(explicitPng);
    expect(normalizeSavedImageExtension(path.join(tempDir, 'DAILY.PNG'))).toBe(
      path.join(tempDir, 'DAILY.PNG'),
    );
  });

  it('T04-10: normalizeImageExportDir normalizes bare Windows drive D: and keeps directories ending with .png', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-t0410-'));
    tempDirs.push(tempDir);

    expect(normalizeImageExportDir('D:')).toBe('D:\\');
    expect(normalizeImageExportDir('d:')).toBe('d:\\');

    const dotPngDir = path.join(tempDir, 'shots.png');
    fs.mkdirSync(dotPngDir, { recursive: true });
    expect(normalizeImageExportDir(dotPngDir)).toBe(dotPngDir);

    const trailingSlashDir = `${path.join(tempDir, 'future.png')}${path.sep}`;
    expect(normalizeImageExportDir(trailingSlashDir)).toBe(path.join(tempDir, 'future.png'));
  });

  it('AUD-052: rejects base64 image payloads exceeding MAX_SAVE_IMAGE_BASE64_LENGTH in write path', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-aud052-'));
    tempDirs.push(tempDir);

    const oversizedDataUrl = `data:image/png;base64,${'A'.repeat(70 * 1024 * 1024 + 32)}`;
    await expect(
      saveImageToDefaultPath({
        data: oversizedDataUrl,
        fileName: 'oversized.png',
        defaultPath: tempDir,
      }),
    ).resolves.toMatchObject({
      canceled: true,
      success: false,
      errorCode: 'SAVE_IMAGE_FAILED',
      error: '导出图片数据过大，无法保存',
      errorMessage: '导出图片数据过大，无法保存',
    });
  });
});
