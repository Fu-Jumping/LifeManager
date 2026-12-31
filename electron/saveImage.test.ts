// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  isBlockedExportDirectory,
  normalizeImageExportDir,
  normalizeSavedImageExtension,
  resolveAvailableImagePath,
  sanitizeExportFileName,
  saveImageToDefaultPath,
  saveImageToDialogPath,
  validateExportDirectory,
} from './saveImage';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const makePngBytes = (tag = 'ok') => Buffer.concat([PNG_MAGIC, Buffer.from(tag, 'utf8')]);
const makePngDataUrl = (tag = 'ok') => `data:image/png;base64,${makePngBytes(tag).toString('base64')}`;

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
        data: makePngDataUrl(),
        fileName: 'summary.png',
        defaultPath: missingDir,
      }),
    ).resolves.toEqual({
      canceled: true,
      success: false,
      error: '导出路径不存在，请重新设置后重试',
      errorCode: 'ENOENT',
      errorMessage: '导出路径不存在，请重新设置后重试',
      normalizedDir: path.resolve(missingDir),
    });
  });

  it('treats defaultPath with directory semantics (AUD-092/AUD-093) and rejects non-directory or relative paths', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-'));
    tempDirs.push(tempDir);

    const nestedDir = path.join(tempDir, 'exports');
    fs.mkdirSync(nestedDir, { recursive: true });

    const pngBytes = makePngBytes('summary');
    const result = await saveImageToDefaultPath({
      data: `data:image/png;base64,${pngBytes.toString('base64')}`,
      fileName: 'summary.png',
      defaultPath: nestedDir,
    });

    expect(result).toEqual({
      canceled: false,
      filePath: path.join(nestedDir, 'summary.png'),
      normalizedDir: nestedDir,
    });

    const saved = await fs.promises.readFile(path.join(nestedDir, 'summary.png'));
    expect(saved.equals(pngBytes)).toBe(true);

    // Passing a file as defaultPath fails with ENOTDIR instead of silently writing to its parent
    const existingFile = path.join(nestedDir, 'summary.png');
    await expect(
      saveImageToDefaultPath({
        data: makePngDataUrl(),
        fileName: 'other.png',
        defaultPath: existingFile,
      }),
    ).resolves.toMatchObject({
      canceled: true,
      success: false,
      errorCode: 'ENOTDIR',
      normalizedDir: existingFile,
    });

    // Relative defaultPath is rejected cleanly with INVALID_EXPORT_DIR
    await expect(
      saveImageToDefaultPath({
        data: makePngDataUrl(),
        fileName: 'rel.png',
        defaultPath: 'relative/exports',
      }),
    ).resolves.toMatchObject({
      canceled: true,
      success: false,
      errorCode: 'INVALID_EXPORT_DIR',
      normalizedDir: '',
    });
  });

  it('does not overwrite an existing export file in the default directory', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-'));
    tempDirs.push(tempDir);

    const nestedDir = path.join(tempDir, 'exports');
    fs.mkdirSync(nestedDir, { recursive: true });
    await fs.promises.writeFile(path.join(nestedDir, 'summary.png'), Buffer.from('old'));

    const nextBytes = makePngBytes('next');
    const result = await saveImageToDefaultPath({
      data: `data:image/png;base64,${nextBytes.toString('base64')}`,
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
    expect(next.equals(nextBytes)).toBe(true);
  });

  it('AUD-093: enforces PNG-only payloads with magic bytes, sanitizes unsafe filenames, and leaves no .tmp residue', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-n5-'));
    tempDirs.push(tempDir);
    const exportDir = path.join(tempDir, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });

    const pngBytes = makePngBytes('png-test-bytes');
    const result1 = await saveImageToDefaultPath({
      data: `data:image/png;base64,${pngBytes.toString('base64')}`,
      fileName: '../bad:name?.png',
      defaultPath: exportDir,
    });
    expect(result1.canceled).toBe(false);
    expect(path.dirname(result1.filePath!)).toBe(exportDir);
    expect(path.basename(result1.filePath!)).toBe('badname.png');
    expect((await fs.promises.readFile(result1.filePath!)).equals(pngBytes)).toBe(true);

    const result2 = await saveImageToDefaultPath({
      data: `data:image/png;base64,${pngBytes.toString('base64')}`,
      fileName: '.png',
      defaultPath: exportDir,
    });
    expect(result2.canceled).toBe(false);
    expect(path.basename(result2.filePath!)).toBe('image.png');
    expect(fs.readdirSync(exportDir).filter((name) => name.includes('.tmp'))).toEqual([]);

    // Rejects non-PNG subtypes, invalid base64, and non-PNG magic headers
    for (const invalidPayload of [
      `data:image/x-png;base64,${pngBytes.toString('base64')}`,
      `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`,
      `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64')}`,
      'data:image/png;base64,not*valid*b64!',
      `data:image/png;base64,${Buffer.from('not-a-png-header').toString('base64')}`,
    ]) {
      const rejected = await saveImageToDefaultPath({
        data: invalidPayload,
        fileName: 'bad-payload.png',
        defaultPath: exportDir,
      });
      expect(rejected).toMatchObject({
        canceled: true,
        success: false,
        errorCode: 'SAVE_IMAGE_FAILED',
      });
    }
  });

  it('NT-7: preserves dotted names, enforces .png output extension, and bounds collision lookup', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-nt7-'));
    tempDirs.push(tempDir);
    const exportDir = path.join(tempDir, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });

    expect(sanitizeExportFileName('2026.12.24')).toEqual({ name: '2026.12.24', ext: '.png' });
    expect(sanitizeExportFileName('v1.2')).toEqual({ name: 'v1.2', ext: '.png' });
    expect(sanitizeExportFileName('nul.jpg')).toEqual({ name: 'export_nul', ext: '.jpg' });

    const payload = makePngDataUrl('png-bytes');

    const dottedRes = await saveImageToDefaultPath({
      data: payload,
      fileName: '2026.12.24',
      defaultPath: exportDir,
    });
    expect(dottedRes.canceled).toBe(false);
    expect(path.basename(dottedRes.filePath!)).toBe('2026.12.24.png');

    const jpgRes = await saveImageToDefaultPath({
      data: payload,
      fileName: 'export.jpg',
      defaultPath: exportDir,
    });
    expect(jpgRes.canceled).toBe(false);
    expect(path.basename(jpgRes.filePath!)).toBe('export.png');

    await fs.promises.writeFile(path.join(exportDir, 'cap.png'), Buffer.from('1'));
    await fs.promises.writeFile(path.join(exportDir, 'cap (2).png'), Buffer.from('2'));
    await expect(resolveAvailableImagePath(exportDir, 'cap.png', 2)).rejects.toThrow(/同名导出图片过多/);
  });

  it('T04-03 / AUD-093: detects unwritable directories via probe file and returns structured EACCES error', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-eacces-'));
    tempDirs.push(tempDir);
    const exportDir = path.join(tempDir, 'protected');
    fs.mkdirSync(exportDir, { recursive: true });

    const origOpen = fs.promises.open.bind(fs.promises);
    const openSpy = vi.spyOn(fs.promises, 'open').mockImplementation(async (targetPath, ...rest) => {
      if (String(targetPath).includes('.lm-p-')) {
        throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      }
      return origOpen(targetPath, ...(rest as [fs.OpenMode?, fs.Mode?]));
    });

    try {
      const result = await saveImageToDefaultPath({
        data: makePngDataUrl(),
        fileName: 'summary.png',
        defaultPath: exportDir,
      });

      expect(result).toEqual({
        canceled: true,
        success: false,
        errorCode: 'EACCES',
        errorMessage: '导出路径不可写，请重新设置后重试',
        error: '导出路径不可写，请重新设置后重试',
        normalizedDir: exportDir,
      });
    } finally {
      openSpy.mockRestore();
    }
  });

  it('T02-08 / AUD-093: normalizeSavedImageExtension appends .png to extensionless names and uses consistent (2)/(3) collision suffixes', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-t0208-'));
    tempDirs.push(tempDir);

    const noExtChoice = path.join(tempDir, 'daily');
    expect(normalizeSavedImageExtension(noExtChoice)).toBe(path.join(tempDir, 'daily.png'));

    const jpgChoice = path.join(tempDir, 'daily.jpg');
    expect(normalizeSavedImageExtension(jpgChoice)).toBe(path.join(tempDir, 'daily.png'));

    await fs.promises.writeFile(path.join(tempDir, 'daily.png'), Buffer.from('existing-0'));
    expect(normalizeSavedImageExtension(jpgChoice)).toBe(path.join(tempDir, 'daily (2).png'));
    expect(normalizeSavedImageExtension(noExtChoice)).toBe(path.join(tempDir, 'daily (2).png'));

    await fs.promises.writeFile(path.join(tempDir, 'daily (2).png'), Buffer.from('existing-1'));
    expect(normalizeSavedImageExtension(jpgChoice)).toBe(path.join(tempDir, 'daily (3).png'));

    // Explicit .png path already confirmed by OS save dialog is returned unchanged
    const explicitPng = path.join(tempDir, 'daily.png');
    expect(normalizeSavedImageExtension(explicitPng)).toBe(explicitPng);
    expect(normalizeSavedImageExtension(path.join(tempDir, 'DAILY.PNG'))).toBe(
      path.join(tempDir, 'DAILY.PNG'),
    );
  });

  it('T04-10 / RC-11: normalizeImageExportDir rejects bare drive roots (D:, D:\\) consistently, preserves .png directories with treatAsDirectory, and rejects relative paths', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-t0410-'));
    tempDirs.push(tempDir);

    expect(normalizeImageExportDir('D:')).toBe('');
    expect(normalizeImageExportDir('d:')).toBe('');
    expect(normalizeImageExportDir('D:\\')).toBe('');
    expect(normalizeImageExportDir('/')).toBe('');
    expect(normalizeImageExportDir('relative\\dir')).toBe('');

    const dotPngDir = path.join(tempDir, 'shots.png');
    fs.mkdirSync(dotPngDir, { recursive: true });
    expect(normalizeImageExportDir(dotPngDir)).toBe(dotPngDir);

    const nonexistentDotPngDir = path.join(tempDir, 'future.png');
    expect(normalizeImageExportDir(nonexistentDotPngDir, { treatAsDirectory: true })).toBe(
      nonexistentDotPngDir,
    );

    const trailingSlashDir = `${nonexistentDotPngDir}${path.sep}`;
    expect(normalizeImageExportDir(trailingSlashDir)).toBe(nonexistentDotPngDir);
  });

  it('RC-08: normalizeSavedImageExtension only strips recognized image extensions and preserves dotted dates/versions', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-rc08-'));
    tempDirs.push(tempDir);

    expect(normalizeSavedImageExtension(path.join(tempDir, '2026.12.25'))).toBe(
      path.join(tempDir, '2026.12.25.png'),
    );
    expect(normalizeSavedImageExtension(path.join(tempDir, 'v1.2'))).toBe(
      path.join(tempDir, 'v1.2.png'),
    );
    expect(normalizeSavedImageExtension(path.join(tempDir, 'report.webp'))).toBe(
      path.join(tempDir, 'report.png'),
    );
  });

  it('RC-09: writes atomically via temp file + hard link and falls back cleanly to wx when hard links are unsupported', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-rc09-'));
    tempDirs.push(tempDir);

    const linkSpy = vi.spyOn(fs.promises, 'link');
    try {
      const normalBytes = makePngBytes('atomic-link-ok');
      const res1 = await saveImageToDefaultPath({
        data: `data:image/png;base64,${normalBytes.toString('base64')}`,
        fileName: 'atomic.png',
        defaultPath: tempDir,
      });
      expect(res1.canceled).toBe(false);
      expect(linkSpy).toHaveBeenCalled();
      expect((await fs.promises.readFile(res1.filePath!)).equals(normalBytes)).toBe(true);
      expect(fs.readdirSync(tempDir).filter((name) => name.endsWith('.tmp'))).toEqual([]);

      // Simulate filesystem without hard-link support (e.g. FAT32/exFAT/EXDEV/ENOTSUP)
      linkSpy.mockRejectedValueOnce(Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }));
      const fallbackBytes = makePngBytes('wx-fallback-ok');
      const res2 = await saveImageToDefaultPath({
        data: `data:image/png;base64,${fallbackBytes.toString('base64')}`,
        fileName: 'atomic.png',
        defaultPath: tempDir,
      });
      expect(res2.canceled).toBe(false);
      expect(path.basename(res2.filePath!)).toBe('atomic (2).png');
      expect((await fs.promises.readFile(res2.filePath!)).equals(fallbackBytes)).toBe(true);
      expect(fs.readdirSync(tempDir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    } finally {
      linkSpy.mockRestore();
    }
  });

  it('RC-11: validateExportDirectory rejects drive roots with clear Chinese reason, UNC/system/userData dirs, and accepts writable dirs', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-rc11-'));
    tempDirs.push(tempDir);
    const userDataDir = path.join(tempDir, 'userdata');
    const exportsDir = path.join(tempDir, 'exports');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(exportsDir, { recursive: true });

    for (const rootCandidate of ['D:', 'D:\\', 'C:\\', '/']) {
      const rootRes = await validateExportDirectory(rootCandidate, { userDataDir });
      expect(rootRes).toMatchObject({
        ok: false,
        errorCode: 'INVALID_EXPORT_DIR',
        errorMessage: expect.stringContaining('磁盘根目录'),
      });
    }

    const uncRes = await validateExportDirectory('\\\\server\\share\\exports', { userDataDir });
    expect(uncRes).toMatchObject({ ok: false, errorCode: 'INVALID_EXPORT_DIR' });

    const userDataRes = await validateExportDirectory(userDataDir, { userDataDir });
    expect(userDataRes).toMatchObject({ ok: false, errorCode: 'INVALID_EXPORT_DIR' });

    const okRes = await validateExportDirectory(exportsDir, { userDataDir, checkWritable: true });
    expect(okRes).toEqual({
      ok: true,
      normalizedDir: path.resolve(exportsDir),
    });
  });

  it('AUD-091 & AUD-093: saveImageToDialogPath serializes writes, normalizes extension, and reports long-path errors cleanly', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-dialog-'));
    tempDirs.push(tempDir);

    // Extensionless dialog target gets .png appended and writes valid PNG bytes
    const pngBytes = makePngBytes('dialog-ok');
    const dialogRes = await saveImageToDialogPath({
      data: `data:image/png;base64,${pngBytes.toString('base64')}`,
      filePath: path.join(tempDir, 'exported-shot'),
    });
    expect(dialogRes).toEqual({
      canceled: false,
      filePath: path.join(tempDir, 'exported-shot.png'),
    });
    expect((await fs.promises.readFile(dialogRes.filePath!)).equals(pngBytes)).toBe(true);

    // Concurrent saveImageToDefaultPath calls write distinct files via exclusive 'wx' without clobbering
    const [r1, r2] = await Promise.all([
      saveImageToDefaultPath({
        data: makePngDataUrl('first'),
        fileName: 'concurrent.png',
        defaultPath: tempDir,
      }),
      saveImageToDefaultPath({
        data: makePngDataUrl('second'),
        fileName: 'concurrent.png',
        defaultPath: tempDir,
      }),
    ]);
    expect(r1.canceled).toBe(false);
    expect(r2.canceled).toBe(false);
    expect(new Set([r1.filePath, r2.filePath]).size).toBe(2);

    // Long-path ENAMETOOLONG yields distinct readable message
    const origStat = fs.promises.stat.bind(fs.promises);
    const statSpy = vi.spyOn(fs.promises, 'stat').mockRejectedValueOnce(
      Object.assign(new Error('ENAMETOOLONG'), { code: 'ENAMETOOLONG' }),
    );
    try {
      const longPathRes = await saveImageToDefaultPath({
        data: makePngDataUrl(),
        fileName: 'long.png',
        defaultPath: tempDir,
      });
      expect(longPathRes).toMatchObject({
        canceled: true,
        success: false,
        errorCode: 'ENAMETOOLONG',
        errorMessage: '保存路径过长，请换一个浅层目录或缩短文件名',
      });
    } finally {
      statSpy.mockRestore();
      void origStat;
    }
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

  it('saves large (>4MB base64) PNG payloads without regex stack overflow and still rejects invalid base64 padding', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-save-image-large-'));
    tempDirs.push(tempDir);

    // 4MB payload produces ~5.33MB base64, which previously threw RangeError: Maximum call stack size exceeded
    const largeBytes = Buffer.concat([PNG_MAGIC, Buffer.alloc(4 * 1024 * 1024, 0x42)]);
    const largeDataUrl = `data:image/png;base64,${largeBytes.toString('base64')}`;

    const largeRes = await saveImageToDefaultPath({
      data: largeDataUrl,
      fileName: 'large-summary.png',
      defaultPath: tempDir,
    });
    expect(largeRes).toEqual({
      canceled: false,
      filePath: path.join(tempDir, 'large-summary.png'),
      normalizedDir: tempDir,
    });
    const savedBytes = await fs.promises.readFile(path.join(tempDir, 'large-summary.png'));
    expect(savedBytes.equals(largeBytes)).toBe(true);

    // Malformed base64 padding must still be rejected
    for (const invalidPayload of ['AA=A', '====']) {
      await expect(
        saveImageToDefaultPath({
          data: `data:image/png;base64,${invalidPayload}`,
          fileName: 'bad.png',
          defaultPath: tempDir,
        }),
      ).resolves.toMatchObject({
        canceled: true,
        success: false,
        errorCode: 'SAVE_IMAGE_FAILED',
        error: '导出图片数据编码无效',
        errorMessage: '导出图片数据编码无效',
      });
    }
  });

  it('allows macOS realpath-resolved os.tmpdir() (/private/var/folders/...) while keeping /private/var blocked', () => {
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', {
      value: 'darwin',
      configurable: true,
    });
    const tmpdirSpy = vi.spyOn(os, 'tmpdir').mockReturnValue('/var/folders/ab/cdef/T');
    const realpathSpy = vi.spyOn(fs, 'realpathSync').mockReturnValue('/private/var/folders/ab/cdef/T');

    try {
      expect(isBlockedExportDirectory('/var/folders/ab/cdef/T/exports')).toBe(false);
      expect(isBlockedExportDirectory('/private/var/folders/ab/cdef/T/exports')).toBe(false);
      expect(isBlockedExportDirectory('/private/var/db')).toBe(true);
      expect(isBlockedExportDirectory('/System/Library')).toBe(true);
    } finally {
      tmpdirSpy.mockRestore();
      realpathSpy.mockRestore();
      if (origPlatform) {
        Object.defineProperty(process, 'platform', origPlatform);
      }
    }
  });

  it('still blocks exporting into userDataDir when userDataDir resides inside os.tmpdir() on non-Windows platforms', () => {
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', {
      value: 'darwin',
      configurable: true,
    });
    const tmpdirSpy = vi.spyOn(os, 'tmpdir').mockReturnValue('/var/folders/ab/cdef/T');
    const realpathSpy = vi.spyOn(fs, 'realpathSync').mockImplementation((target) => {
      const text = String(target);
      if (text.startsWith('/var/folders/')) {
        return `/private${text}`;
      }
      return text;
    });

    try {
      const userDataDir = '/var/folders/ab/cdef/T/isolated-userdata';
      expect(isBlockedExportDirectory('/var/folders/ab/cdef/T/isolated-userdata', userDataDir)).toBe(true);
      expect(isBlockedExportDirectory('/var/folders/ab/cdef/T/isolated-userdata/exports', userDataDir)).toBe(true);
      expect(isBlockedExportDirectory('/private/var/folders/ab/cdef/T/isolated-userdata/exports', userDataDir)).toBe(true);
      expect(isBlockedExportDirectory('/var/folders/ab/cdef/T/other-exports', userDataDir)).toBe(false);
    } finally {
      tmpdirSpy.mockRestore();
      realpathSpy.mockRestore();
      if (origPlatform) {
        Object.defineProperty(process, 'platform', origPlatform);
      }
    }
  });
});
