// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addAuthorizedMediaGrants,
  authorizeMediaFilesForSessionAsync,
  clearAuthorizedMediaGrants,
  clearSessionAuthorizedMediaFiles,
  collectAuthorizedMediaGrants,
  detectImageFormatFromBuffer,
  isMediaRequestAuthorized,
  isSensitiveMediaPath,
  isTrustedMediaSender,
  isTrustedNotesExportSenderUrl,
  isUncOrNetworkPath,
  MAX_AUTHORIZE_MEDIA_PATHS_BATCH,
  MAX_MEDIA_PATH_LENGTH,
  pruneMissingAuthorizedMediaGrants,
  readAuthorizedMediaGrants,
  revokeAuthorizedMediaGrant,
} from './mediaAccess';

const tempDirs: string[] = [];

const makeTempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-b1b-m5-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  clearSessionAuthorizedMediaFiles();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Batch 1B M5 — AUD-019 grants/SVG, AUD-021 UNC/magic-bytes/batch & AUD-022 static CSP', () => {
  it('AUD-019: separates folder vs file grants, defaults allowSvgFromRoots=false, loads legacy roots safely, and revokes/prunes grants', () => {
    const root = makeTempDir();
    const userDataDir = path.join(root, 'userData');
    const picsDir = path.join(root, 'Pics');
    const folderDir = path.join(root, 'FolderAlbum');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(picsDir, { recursive: true });
    fs.mkdirSync(folderDir, { recursive: true });

    const selectedPng = path.join(picsDir, 'chosen.png');
    const siblingPng = path.join(picsDir, 'sibling.png');
    const siblingSvg = path.join(picsDir, 'sibling.svg');
    const folderPng = path.join(folderDir, 'bg.png');
    const folderSvg = path.join(folderDir, 'vector.svg');
    fs.writeFileSync(selectedPng, 'png');
    fs.writeFileSync(siblingPng, 'png');
    fs.writeFileSync(siblingSvg, '<svg/>');
    fs.writeFileSync(folderPng, 'png');
    fs.writeFileSync(folderSvg, '<svg/>');

    const grantsPath = path.join(userDataDir, 'media-roots.json');

    // 1. Folder selection never authorizes .svg
    const folderCollect = collectAuthorizedMediaGrants(
      { filePaths: [folderPng, folderSvg], baseDir: folderDir },
      { userDataDir, allowSvg: true },
    );
    expect(folderCollect.roots).toEqual([{ path: path.resolve(folderDir), allowSvg: false }]);
    expect(folderCollect.files).toEqual([]);

    // 2. File selection authorizes ONLY selected file, NOT sibling files in same parent directory
    const fileCollect = collectAuthorizedMediaGrants(
      { filePaths: [selectedPng], baseDir: null },
      { userDataDir, allowSvg: false },
    );
    expect(fileCollect.roots).toEqual([]);
    expect(fileCollect.files).toEqual([{ path: path.resolve(selectedPng), allowSvg: false }]);

    addAuthorizedMediaGrants(grantsPath, folderCollect);
    const grants = addAuthorizedMediaGrants(grantsPath, fileCollect);

    // Folder allows .png, rejects .svg
    expect(isMediaRequestAuthorized(folderPng, { grants, userDataDir })).toBe(true);
    expect(isMediaRequestAuthorized(folderSvg, { grants, userDataDir })).toBe(false);

    // File grant allows ONLY chosen.png, rejects sibling.png and sibling.svg
    expect(isMediaRequestAuthorized(selectedPng, { grants, userDataDir })).toBe(true);
    expect(isMediaRequestAuthorized(siblingPng, { grants, userDataDir })).toBe(false);
    expect(isMediaRequestAuthorized(siblingSvg, { grants, userDataDir })).toBe(false);

    // Default allowSvgFromRoots is false even for plain roots array
    expect(isMediaRequestAuthorized(folderSvg, { roots: [folderDir], userDataDir })).toBe(false);
    expect(isMediaRequestAuthorized(folderPng, { roots: [folderDir], userDataDir })).toBe(true);

    // Legacy string[] media-roots.json loads with allowSvg: false
    const legacyPath = path.join(userDataDir, 'legacy-roots.json');
    fs.writeFileSync(legacyPath, JSON.stringify([folderDir]), 'utf-8');
    const legacyGrants = readAuthorizedMediaGrants(legacyPath);
    expect(legacyGrants).toEqual({
      version: 2,
      roots: [{ path: path.resolve(folderDir), allowSvg: false }],
      files: [],
    });
    expect(isMediaRequestAuthorized(folderSvg, { grants: legacyGrants, userDataDir })).toBe(false);

    // Revoke & prune & clear
    const afterRevoke = revokeAuthorizedMediaGrant(grantsPath, selectedPng);
    expect(isMediaRequestAuthorized(selectedPng, { grants: afterRevoke, userDataDir })).toBe(false);
    expect(isMediaRequestAuthorized(folderPng, { grants: afterRevoke, userDataDir })).toBe(true);

    fs.rmSync(folderDir, { recursive: true, force: true });
    const afterPrune = pruneMissingAuthorizedMediaGrants(grantsPath);
    expect(afterPrune.roots).toEqual([]);

    addAuthorizedMediaGrants(grantsPath, fileCollect);
    clearAuthorizedMediaGrants(grantsPath);
    expect(readAuthorizedMediaGrants(grantsPath)).toEqual({ version: 2, roots: [], files: [] });
  });

  it('AUD-021: blocks UNC paths, validates magic bytes, enforces async batch bounds, and tightens sender checks', async () => {
    const root = makeTempDir();
    const userDataDir = path.join(root, 'userData');
    fs.mkdirSync(userDataDir, { recursive: true });

    // UNC & network path detection
    for (const unc of [
      '\\\\evil-host\\share\\a.png',
      '//evil-host/share/a.png',
      '/\\evil\\share\\a.png',
      '\\/evil/share/a.png',
      '\\\\?\\UNC\\evil-host\\share\\a.png',
      '\\\\.\\PhysicalDrive0',
    ]) {
      expect(isUncOrNetworkPath(unc)).toBe(true);
      expect(isSensitiveMediaPath(unc, { userDataDir })).toBe(true);
    }
    expect(isUncOrNetworkPath('C:\\Users\\demo\\a.png')).toBe(false);
    expect(isUncOrNetworkPath('\\\\?\\C:\\Users\\demo\\a.png')).toBe(false);

    // Magic-byte verification rejects spoofed payloads
    expect(detectImageFormatFromBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('.png');
    expect(detectImageFormatFromBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('.jpg');
    expect(detectImageFormatFromBuffer(Buffer.from('GIF89a...'))).toBe('.gif');
    expect(detectImageFormatFromBuffer(Buffer.from('RIFF\x00\x00\x00\x00WEBP'))).toBe('.webp');
    expect(detectImageFormatFromBuffer(Buffer.from('BM\x00\x00'))).toBe('.bmp');
    expect(detectImageFormatFromBuffer(Buffer.from('<script>alert(1)</script>'))).toBeNull();
    expect(detectImageFormatFromBuffer(Buffer.from('plain text'))).toBeNull();

    // Async bounded batch authorization rejects UNC, >MAX_MEDIA_PATH_LENGTH, and slices >200
    expect(MAX_AUTHORIZE_MEDIA_PATHS_BATCH).toBe(200);
    const validFile = path.join(root, 'ok.png');
    fs.writeFileSync(validFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const overlongPath = `C:\\${'a'.repeat(MAX_MEDIA_PATH_LENGTH + 10)}.png`;
    const authorized = await authorizeMediaFilesForSessionAsync(
      ['\\\\evil\\share\\bad.png', overlongPath, validFile],
      { userDataDir, allowSvg: false },
    );
    expect(authorized).toEqual([fs.realpathSync(validFile)]);

    // Strict notes-export URL & main sender checks
    expect(
      isTrustedNotesExportSenderUrl('http://localhost:5173/?notes-export=1&notes-export=2', {
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);
    expect(
      isTrustedNotesExportSenderUrl('http://localhost:5173/?notes-export=1&focusFloating=1', {
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(1, 1, {
        senderUrl: 'http://localhost:5173/?focusFloating=1',
        devServerUrl: 'http://localhost:5173',
        isMainFrame: true,
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(1, 1, {
        senderUrl: 'http://localhost:5173/',
        devServerUrl: 'http://localhost:5173',
        isMainFrame: true,
      }),
    ).toBe(true);
  });

  it('AUD-022: index.html removes inline script/Google Fonts/ws:, public/lm-boot.js retains prewarm, and vite.config.ts relaxes CSP only in dev server mode', async () => {
    const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf-8');
    const bootJs = fs.readFileSync(path.resolve('public', 'lm-boot.js'), 'utf-8');
    const viteConfigMod = await import('../vite.config');

    expect(indexHtml).toContain('<script src="./lm-boot.js"></script>');
    expect(indexHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(indexHtml).not.toContain('fonts.googleapis.com');
    expect(indexHtml).not.toContain('fonts.gstatic.com');
    expect(indexHtml).not.toContain('ws:');
    expect(indexHtml).toContain("script-src 'self';");

    expect(bootJs).toContain('window.__lmRawDbSnapshotPromise');

    // Verify vite plugin only relaxes CSP when ctx.server exists (dev mode)
    const configExport = viteConfigMod.default as {
      plugins?: Array<{ name?: string; transformIndexHtml?: (html: string, ctx: { server?: unknown }) => string }>;
    };
    const cspPlugin = configExport.plugins?.find((p) => p?.name === 'lm-remove-mdxeditor-entry-preload');
    expect(cspPlugin?.transformIndexHtml).toBeTypeOf('function');

    const prodHtml = cspPlugin!.transformIndexHtml!(indexHtml, {});
    expect(prodHtml).not.toContain("'unsafe-inline'\n");
    expect(prodHtml).toContain("script-src 'self';");

    const devHtml = cspPlugin!.transformIndexHtml!(indexHtml, { server: {} });
    expect(devHtml).toContain("script-src 'self' 'unsafe-inline'");
    expect(devHtml).toContain('ws://127.0.0.1:* ws://localhost:*');
  });
});
