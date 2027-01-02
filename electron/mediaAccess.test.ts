// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  addAuthorizedMediaRoots,
  authorizeMediaFilesForSession,
  clampThumbnailSize,
  clearSessionAuthorizedMediaFiles,
  collectAuthorizedMediaGrants,
  collectAuthorizedMediaRoots,
  createMediaThumbnailCacheKey,
  getFixedMediaRoots,
  getSessionAuthorizedMediaFiles,
  isMediaFileAuthorizedForSession,
  isMediaRequestAuthorized,
  isSensitiveMediaPath,
  isSupportedMediaFilePath,
  isPathAllowedByRoots,
  isTrustedMediaSender,
  isTrustedNotesExportSenderUrl,
  isTrustedSummaryExportSenderUrl,
  listMediaFilesRecursive,
  parseHttpByteRange,
  readAuthorizedMediaRoots,
  resolveLifemanagerRequestPath,
} from './mediaAccess';

describe('media access helpers', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('authorizes the selected folder or parent directories of selected files', () => {
    expect(
      collectAuthorizedMediaRoots({
        filePaths: ['C:\\Users\\sky\\Pictures\\bg.png'],
        baseDir: 'C:\\Users\\sky\\Pictures',
      }),
    ).toEqual(['C:\\Users\\sky\\Pictures']);

    expect(
      collectAuthorizedMediaRoots({
        filePaths: [
          'C:\\Users\\sky\\Pictures\\bg.png',
          'C:\\Users\\sky\\Music\\rain.mp3',
          'C:\\Users\\sky\\Music\\wind.mp3',
        ],
        baseDir: null,
      }),
    ).toEqual(['C:\\Users\\sky\\Pictures', 'C:\\Users\\sky\\Music']);
  });

  it('persists authorized roots and reloads them on the next read', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-media-roots-'));
    tempDirs.push(tempDir);
    const rootsPath = path.join(tempDir, 'media-roots.json');

    addAuthorizedMediaRoots(rootsPath, ['C:\\Users\\sky\\Pictures']);
    addAuthorizedMediaRoots(rootsPath, ['C:\\Users\\sky\\Music', 'C:\\Users\\sky\\Pictures']);

    expect(readAuthorizedMediaRoots(rootsPath)).toEqual([
      path.resolve('C:\\Users\\sky\\Pictures'),
      path.resolve('C:\\Users\\sky\\Music'),
    ]);
  });

  it('allows only paths that stay within authorized roots', () => {
    const roots = ['C:\\Users\\sky\\Pictures'];

    expect(
      isPathAllowedByRoots('C:\\Users\\sky\\Pictures\\Focus\\bg.png', roots, 'win32'),
    ).toBe(true);
    expect(
      isPathAllowedByRoots('C:\\Users\\sky\\Desktop\\todo.txt', roots, 'win32'),
    ).toBe(false);
  });

  it('resolves canonical and legacy lifemanager-file request urls', () => {
    expect(resolveLifemanagerRequestPath('lifemanager-file://C/Users/sky/Pictures/bg.png', 'win32')).toBe(
      'C:\\Users\\sky\\Pictures\\bg.png',
    );
    expect(resolveLifemanagerRequestPath('lifemanager-file:///C:/Users/sky/Music/rain.mp3', 'win32')).toBe(
      'C:\\Users\\sky\\Music\\rain.mp3',
    );
  });

  it('keeps fixed media roots scoped to userData/media subdirectory only', () => {
    expect(typeof getFixedMediaRoots).toBe('function');
    if (typeof getFixedMediaRoots !== 'function') return;

    expect(
      getFixedMediaRoots({
        userData: 'C:\\Users\\sky\\AppData\\Roaming\\LifeManager',
      }),
    ).toEqual([
      path.resolve(path.join('C:\\Users\\sky\\AppData\\Roaming\\LifeManager', 'media')),
    ]);
  });

  it('trusts media IPC requests only from the main window sender', () => {
    expect(typeof isTrustedMediaSender).toBe('function');
    if (typeof isTrustedMediaSender !== 'function') return;

    expect(isTrustedMediaSender(3, 3)).toBe(true);
    expect(isTrustedMediaSender(4, 3)).toBe(false);
    expect(isTrustedMediaSender(null, 3)).toBe(false);
    expect(isTrustedMediaSender(3, 3, { isMainFrame: false })).toBe(false);
  });

  it('NOTES-5: trusts same-origin local notes-export=1 windows while rejecting external origins, subframes, and non-export views', () => {
    // Dev server origin match
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: true,
        senderUrl: 'http://localhost:5173/?notes-export=1&filePath=C%3A%5Cnotes%5Cdemo.md',
        devServerUrl: 'http://localhost:5173',
        isMainFrame: true,
      }),
    ).toBe(true);

    // Packaged Windows dist/index.html match
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: true,
        senderUrl: 'file:///C:/Program%20Files/LifeManager/resources/app.asar/dist/index.html?notes-export=1&filePath=a.md',
        appPath: 'C:\\Program Files\\LifeManager\\resources\\app.asar',
        isPackaged: true,
        platform: 'win32',
        isMainFrame: true,
      }),
    ).toBe(true);

    // Packaged POSIX dist/index.html match
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: true,
        senderUrl: 'file:///Applications/LifeManager.app/Contents/Resources/app.asar/dist/index.html?notes-export=1',
        appPath: '/Applications/LifeManager.app/Contents/Resources/app.asar',
        isPackaged: true,
        platform: 'darwin',
        isMainFrame: true,
      }),
    ).toBe(true);

    // Untrusted external origins / mismatched ports / embedded credentials
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: true,
        senderUrl: 'https://evil.example/?notes-export=1',
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: true,
        senderUrl: 'http://localhost:9999/?notes-export=1',
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: true,
        senderUrl: 'http://127.0.0.1:5173/?notes-export=1',
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: true,
        senderUrl: 'http://user:pass@localhost:5173/?notes-export=1',
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);

    // Non-export query params, subframes, missing window id, or explicit opt-out
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: true,
        senderUrl: 'http://localhost:5173/?focusFloating=1',
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: true,
        senderUrl: 'http://localhost:5173/?notes-export=1&focusLockOverlay=1',
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(3, 3, {
        senderUrl: 'http://localhost:5173/?focusLockOverlay=1',
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: true,
        senderUrl: 'http://localhost:5173/?notes-export=0',
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: true,
        senderUrl: 'http://localhost:5173/?notes-export=1',
        devServerUrl: 'http://localhost:5173',
        isMainFrame: false,
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(null, 3, {
        allowNotesExport: true,
        senderUrl: 'http://localhost:5173/?notes-export=1',
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(9, 3, {
        allowNotesExport: false,
        senderUrl: 'http://localhost:5173/?notes-export=1',
        devServerUrl: 'http://localhost:5173',
      }),
    ).toBe(false);

    // File URL bypass attempts (UNC hostname, wrong directory, traversal, NUL byte)
    expect(
      isTrustedNotesExportSenderUrl(
        'file://attacker/C:/App/dist/index.html?notes-export=1',
        { appPath: 'C:\\App', isPackaged: true, platform: 'win32' },
      ),
    ).toBe(false);
    expect(
      isTrustedNotesExportSenderUrl(
        'file:///C:/App/dist/../evil/index.html?notes-export=1',
        { appPath: 'C:\\App', isPackaged: true, platform: 'win32' },
      ),
    ).toBe(false);
    expect(
      isTrustedNotesExportSenderUrl(
        'file:///C:/Other/dist/index.html?notes-export=1',
        { appPath: 'C:\\App', isPackaged: true, platform: 'win32' },
      ),
    ).toBe(false);
    expect(
      isTrustedNotesExportSenderUrl(
        'file:///C:/App/dist/index.html%00?notes-export=1',
        { appPath: 'C:\\App', isPackaged: true, platform: 'win32' },
      ),
    ).toBe(false);

    // summary-export=1 whitelist role
    expect(
      isTrustedMediaSender(12, 3, {
        allowSummaryExport: true,
        senderUrl: 'http://localhost:5173/?summary-export=1&jobId=sumexp_1',
        devServerUrl: 'http://localhost:5173',
        isMainFrame: true,
      }),
    ).toBe(true);
    expect(
      isTrustedMediaSender(12, 3, {
        senderUrl: 'http://localhost:5173/?summary-export=1&jobId=sumexp_1',
        devServerUrl: 'http://localhost:5173',
        isMainFrame: true,
      }),
    ).toBe(false);
    expect(
      isTrustedSummaryExportSenderUrl(
        'http://localhost:5173/?summary-export=1&notes-export=1',
        { devServerUrl: 'http://localhost:5173' },
      ),
    ).toBe(false);
  });

  it('clamps thumbnail sizes and changes cache keys when file metadata changes', () => {
    expect(typeof clampThumbnailSize).toBe('function');
    expect(typeof createMediaThumbnailCacheKey).toBe('function');
    if (typeof clampThumbnailSize !== 'function' || typeof createMediaThumbnailCacheKey !== 'function') return;

    expect(clampThumbnailSize(0)).toBe(64);
    expect(clampThumbnailSize(9999)).toBe(512);

    const baseKey = createMediaThumbnailCacheKey({
      filePath: 'D:\\Focus\\bg.png',
      size: 128,
      mtimeMs: 100,
      fileSize: 2048,
    });

    expect(
      createMediaThumbnailCacheKey({
        filePath: 'D:\\Focus\\bg.png',
        size: 256,
        mtimeMs: 100,
        fileSize: 2048,
      }),
    ).not.toBe(baseKey);

    expect(
      createMediaThumbnailCacheKey({
        filePath: 'D:\\Focus\\bg.png',
        size: 128,
        mtimeMs: 100,
        fileSize: 4096,
      }),
    ).not.toBe(baseKey);
  });

  it('recognizes supported image and audio file paths by media kind', () => {
    expect(isSupportedMediaFilePath('C:\\Media\\bg.png', 'background')).toBe(true);
    expect(isSupportedMediaFilePath('C:\\Media\\bg.txt', 'background')).toBe(false);
    expect(isSupportedMediaFilePath('C:\\Media\\rain.mp3', 'audio')).toBe(true);
    expect(isSupportedMediaFilePath('C:\\Media\\rain.png', 'audio')).toBe(false);
  });

  it('collects only supported media files from nested folders', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-media-files-'));
    tempDirs.push(tempDir);

    const imageDir = path.join(tempDir, 'images');
    const nestedDir = path.join(imageDir, 'nested');
    const audioDir = path.join(tempDir, 'audio');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.mkdirSync(audioDir, { recursive: true });

    fs.writeFileSync(path.join(imageDir, 'bg.png'), 'png');
    fs.writeFileSync(path.join(nestedDir, 'cover.webp'), 'webp');
    fs.writeFileSync(path.join(imageDir, 'ignore.txt'), 'txt');
    fs.writeFileSync(path.join(audioDir, 'rain.mp3'), 'mp3');
    fs.writeFileSync(path.join(audioDir, 'wind.flac'), 'flac');

    await expect(listMediaFilesRecursive(tempDir, 'background')).resolves.toEqual([
      path.join(imageDir, 'bg.png'),
      path.join(nestedDir, 'cover.webp'),
    ]);

    await expect(listMediaFilesRecursive(tempDir, 'audio')).resolves.toEqual([
      path.join(audioDir, 'rain.mp3'),
      path.join(audioDir, 'wind.flac'),
    ]);
  });

  it('parses HTTP byte ranges safely and rejects malformed or out-of-range headers', () => {
    expect(parseHttpByteRange('bytes=0-99', 200)).toEqual({ start: 0, end: 99 });
    expect(parseHttpByteRange('bytes=50-', 200)).toEqual({ start: 50, end: 199 });
    expect(parseHttpByteRange('bytes=-40', 200)).toEqual({ start: 160, end: 199 });
    expect(parseHttpByteRange('bytes=-999', 200)).toEqual({ start: 0, end: 199 });
    expect(parseHttpByteRange('bytes=150-9999', 200)).toEqual({ start: 150, end: 199 });
    expect(parseHttpByteRange('bytes=100-500, 600-700', 1000)).toEqual({ start: 100, end: 500 });

    expect(parseHttpByteRange('bytes=0-0', 0)).toBeNull();
    expect(parseHttpByteRange('bytes=200-250', 200)).toBeNull();
    expect(parseHttpByteRange('bytes=100-50', 200)).toBeNull();
    expect(parseHttpByteRange('bytes=-0', 200)).toBeNull();
    expect(parseHttpByteRange('bytes=abc-def', 200)).toBeNull();
    expect(parseHttpByteRange('items=0-10', 200)).toBeNull();
    expect(parseHttpByteRange('bytes=-', 200)).toBeNull();
  });

  it('creates missing parent dirs and writes authorized media roots atomically without .tmp residue (N-5)', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-media-atomic-'));
    tempDirs.push(tempDir);
    const nestedDir = path.join(tempDir, 'nested', 'cfg');
    const rootsPath = path.join(nestedDir, 'authorized-media-roots.json');
    const targetFolder = path.join(tempDir, 'wallpapers');
    fs.mkdirSync(targetFolder, { recursive: true });

    const saved = addAuthorizedMediaRoots(rootsPath, [targetFolder]);
    expect(saved).toEqual([path.resolve(targetFolder)]);
    expect(readAuthorizedMediaRoots(rootsPath)).toEqual([path.resolve(targetFolder)]);
    expect(fs.readdirSync(nestedDir).filter((name) => name.includes('.tmp'))).toEqual([]);
  });

  it('NT-6: skips symlinks/junctions and enforces maxDepth and maxFiles bounds in listMediaFilesRecursive', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-media-bounds-'));
    tempDirs.push(tempDir);

    const depth1 = path.join(tempDir, 'd1');
    const depth2 = path.join(depth1, 'd2');
    const depth3 = path.join(depth2, 'd3');
    fs.mkdirSync(depth3, { recursive: true });

    fs.writeFileSync(path.join(tempDir, 'root-a.png'), 'png');
    fs.writeFileSync(path.join(tempDir, 'root-b.png'), 'png');
    fs.writeFileSync(path.join(depth1, 'level1.png'), 'png');
    fs.writeFileSync(path.join(depth2, 'level2.png'), 'png');
    fs.writeFileSync(path.join(depth3, 'level3.png'), 'png');

    // Create a cyclic junction/symlink back to tempDir if OS allows
    const loopLink = path.join(depth1, 'loop-back');
    try {
      fs.symlinkSync(tempDir, loopLink, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      // Ignore if symlink creation is restricted
    }

    const depthLimited = await listMediaFilesRecursive(tempDir, 'background', { maxDepth: 1 });
    expect(depthLimited).toEqual([
      path.join(depth1, 'level1.png'),
      path.join(tempDir, 'root-a.png'),
      path.join(tempDir, 'root-b.png'),
    ]);

    const countLimited = await listMediaFilesRecursive(tempDir, 'background', { maxFiles: 2 });
    expect(countLimited).toHaveLength(2);
  });

  it('T02-02: authorizes only existing non-SVG files in memory for session without persisting parent dirs, and blocks sensitive dirs', () => {
    clearSessionAuthorizedMediaFiles();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-media-session-'));
    tempDirs.push(tempDir);

    const userDataDir = path.join(tempDir, 'userData');
    const userDataMediaDir = path.join(userDataDir, 'media');
    const userDataSecretDir = path.join(userDataDir, 'secrets');
    const picturesDir = path.join(tempDir, 'Pictures');
    fs.mkdirSync(userDataMediaDir, { recursive: true });
    fs.mkdirSync(userDataSecretDir, { recursive: true });
    fs.mkdirSync(picturesDir, { recursive: true });

    const validPng = path.join(picturesDir, 'cover.png');
    const siblingPng = path.join(picturesDir, 'sibling-not-authorized.png');
    const svgFile = path.join(picturesDir, 'vector.svg');
    const missingPng = path.join(picturesDir, 'missing.png');
    const userDataSecretPng = path.join(userDataSecretDir, 'leak.png');
    fs.writeFileSync(validPng, 'png');
    fs.writeFileSync(siblingPng, 'png');
    fs.writeFileSync(svgFile, '<svg></svg>');
    fs.writeFileSync(userDataSecretPng, 'png');

    const authorized = authorizeMediaFilesForSession(
      [validPng, svgFile, missingPng, userDataSecretPng, picturesDir],
      { userDataDir },
    );

    expect(authorized).toEqual([fs.realpathSync(validPng)]);
    expect(getSessionAuthorizedMediaFiles()).toEqual([fs.realpathSync(validPng)]);
    expect(isMediaFileAuthorizedForSession(validPng)).toBe(true);
    // Sibling file in the same directory must NOT be authorized automatically!
    expect(isMediaFileAuthorizedForSession(siblingPng)).toBe(false);
    // Non-existent, directory, SVG, and userData secret paths must be rejected
    expect(isMediaFileAuthorizedForSession(svgFile)).toBe(false);
    expect(isMediaFileAuthorizedForSession(missingPng)).toBe(false);
    expect(isMediaFileAuthorizedForSession(userDataSecretPng)).toBe(false);

    // Explicitly selected SVG can be authorized only when allowSvg: true
    expect(authorizeMediaFilesForSession([svgFile], { userDataDir, allowSvg: true })).toEqual([
      fs.realpathSync(svgFile),
    ]);
    expect(isMediaFileAuthorizedForSession(svgFile)).toBe(true);

    // isSensitiveMediaPath blocks OS system dirs and userData internals (while permitting userData/media)
    expect(isSensitiveMediaPath('C:\\Windows\\System32\\a.png', { platform: 'win32' })).toBe(true);
    expect(isSensitiveMediaPath('/etc/passwd', { platform: 'linux' })).toBe(true);
    expect(isSensitiveMediaPath(userDataSecretPng, { userDataDir })).toBe(true);
    expect(isSensitiveMediaPath(path.join(userDataMediaDir, 'ok.png'), { userDataDir })).toBe(false);

    // collectAuthorizedMediaRoots blocks SVG by default and blocks userDataDir & OS system dirs
    expect(
      collectAuthorizedMediaRoots(
        { filePaths: [svgFile, validPng, userDataSecretPng], baseDir: null },
        { userDataDir },
      ),
    ).toEqual([path.resolve(picturesDir)]);
    expect(
      collectAuthorizedMediaRoots(
        { filePaths: [], baseDir: userDataDir },
        { userDataDir },
      ),
    ).toEqual([]);

    // isMediaRequestAuthorized validates combined roots + session files
    expect(
      isMediaRequestAuthorized(validPng, { roots: [], userDataDir }),
    ).toBe(true);
    expect(
      isMediaRequestAuthorized(siblingPng, { roots: [], userDataDir }),
    ).toBe(false);

    clearSessionAuthorizedMediaFiles();
    expect(isMediaFileAuthorizedForSession(validPng)).toBe(false);
  });

  it('LM-047 & LM-053: strips Windows \\\\?\\<Drive>: prefix for sensitive path checks and scopes managed media revocation', async () => {
    const {
      clearSessionAuthorizedMediaFilesWithinDir,
      collectAuthorizedMediaGrants,
      revokeAuthorizedMediaGrantsWithinDir,
      addAuthorizedMediaGrants,
      readAuthorizedMediaGrants,
    } = await import('./mediaAccess');

    expect(isSensitiveMediaPath('\\\\?\\C:\\Windows\\System32\\a.png', { platform: 'win32' })).toBe(true);
    expect(isSensitiveMediaPath('\\\\?\\UNC\\server\\share\\a.png', { platform: 'win32' })).toBe(true);
    expect(
      isSensitiveMediaPath('\\\\?\\C:\\Users\\demo\\AppData\\Roaming\\LifeManager\\secrets\\db.json', {
        platform: 'win32',
        userDataDir: 'C:\\Users\\demo\\AppData\\Roaming\\LifeManager',
      }),
    ).toBe(true);
    expect(
      collectAuthorizedMediaGrants(
        { filePaths: ['\\\\?\\C:\\Windows\\System32\\a.png'], baseDir: null },
        { platform: 'win32' },
      ),
    ).toEqual({ roots: [], files: [] });
    expect(
      collectAuthorizedMediaRoots(
        { filePaths: [], baseDir: '\\\\?\\C:\\Windows\\System32' },
        { platform: 'win32' },
      ),
    ).toEqual([]);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-media-lm053-'));
    tempDirs.push(tempDir);
    const managedDir = path.join(tempDir, 'userData', 'media');
    const externalDir = path.join(tempDir, 'external');
    fs.mkdirSync(managedDir, { recursive: true });
    fs.mkdirSync(externalDir, { recursive: true });
    const managedPng = path.join(managedDir, 'managed.png');
    const externalPng = path.join(externalDir, 'external.png');
    fs.writeFileSync(managedPng, 'png');
    fs.writeFileSync(externalPng, 'png');

    clearSessionAuthorizedMediaFiles();
    authorizeMediaFilesForSession([managedPng, externalPng], { userDataDir: path.join(tempDir, 'userData') });
    clearSessionAuthorizedMediaFilesWithinDir(managedDir);
    expect(isMediaFileAuthorizedForSession(managedPng)).toBe(false);
    expect(isMediaFileAuthorizedForSession(externalPng)).toBe(true);

    const rootsPath = path.join(tempDir, 'media-roots.json');
    addAuthorizedMediaGrants(rootsPath, {
      roots: [{ path: managedDir, allowSvg: false }, { path: externalDir, allowSvg: false }],
      files: [{ path: managedPng, allowSvg: false }, { path: externalPng, allowSvg: false }],
    });
    revokeAuthorizedMediaGrantsWithinDir(rootsPath, managedDir);
    const remaining = readAuthorizedMediaGrants(rootsPath);
    expect(remaining.roots.map((r) => r.path)).toEqual([path.resolve(externalDir)]);
    expect(remaining.files.map((f) => f.path)).toEqual([path.resolve(externalPng)]);
    clearSessionAuthorizedMediaFiles();
  });

  it('isPathAllowedByRoots matches case-variant roots on darwin without sibling prefix collisions and stays case-sensitive on linux', () => {
    expect(
      isPathAllowedByRoots('/users/alice/Pictures/photo.png', ['/Users/Alice/Pictures'], 'darwin'),
    ).toBe(true);
    expect(
      isPathAllowedByRoots('/users/alice/Pictures2/photo.png', ['/Users/Alice/Pictures'], 'darwin'),
    ).toBe(false);
    expect(
      isPathAllowedByRoots('/users/alice/Pictures/photo.png', ['/Users/Alice/Pictures'], 'linux'),
    ).toBe(false);
    expect(
      isPathAllowedByRoots('/Users/Alice/Pictures/photo.png', ['/Users/Alice/Pictures'], 'linux'),
    ).toBe(true);
  });

  it('defaults allowNotesExport to false when omitted and fails closed on realpath error', () => {
    expect(
      isTrustedMediaSender(2, 1, {
        senderUrl: 'http://127.0.0.1:5173/?notes-export=1',
        allowedOrigins: ['http://127.0.0.1:5173'],
        isMainFrame: true,
      }),
    ).toBe(false);
    expect(
      isTrustedMediaSender(2, 1, {
        allowNotesExport: true,
        senderUrl: 'http://127.0.0.1:5173/?notes-export=1',
        allowedOrigins: ['http://127.0.0.1:5173'],
        isMainFrame: true,
      }),
    ).toBe(true);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifemanager-media-failclosed-'));
    tempDirs.push(tempDir);
    const dir = path.join(tempDir, 'pics');
    fs.mkdirSync(dir, { recursive: true });
    const imgPath = path.join(dir, 'sample.png');
    fs.writeFileSync(imgPath, 'png');
    const origRealpathSync = fs.realpathSync;
    const origNative = (origRealpathSync as typeof fs.realpathSync & { native?: typeof fs.realpathSync }).native;
    const throwingRealpath = (() => {
      throw new Error('EACCES');
    }) as unknown as typeof fs.realpathSync & { native?: typeof fs.realpathSync };
    throwingRealpath.native = (() => {
      throw new Error('EACCES');
    }) as unknown as typeof fs.realpathSync;
    const spy = vi.spyOn(fs, 'realpathSync').mockImplementation(throwingRealpath);
    const prevNative = origNative;
    (fs.realpathSync as typeof fs.realpathSync & { native?: typeof fs.realpathSync }).native = throwingRealpath.native;
    try {
      expect(collectAuthorizedMediaGrants({ filePaths: [imgPath], baseDir: null }, {})).toEqual({
        roots: [],
        files: [],
      });
      expect(collectAuthorizedMediaRoots({ filePaths: [imgPath], baseDir: null }, {})).toEqual([]);
    } finally {
      (fs.realpathSync as typeof fs.realpathSync & { native?: typeof fs.realpathSync }).native = prevNative;
      spy.mockRestore();
    }
  });
});
