import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type MediaSelectionKind = 'background' | 'audio';

export const MEDIA_THUMBNAIL_CACHE_VERSION = 'v2';
export const MEDIA_THUMBNAIL_FAILURE_TTL_MS = 5 * 60 * 1000;
export const MEDIA_THUMBNAIL_MIN_SIZE = 64;
export const MEDIA_THUMBNAIL_MAX_SIZE = 512;

const MEDIA_FILE_EXTENSIONS: Record<MediaSelectionKind, Set<string>> = {
  background: new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']),
  audio: new Set(['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac']),
};
const AUTO_ALLOWED_MEDIA_EXTENSIONS = new Set([
  ...MEDIA_FILE_EXTENSIONS.background,
  ...MEDIA_FILE_EXTENSIONS.audio,
]);
const ALL_LIFEMANAGER_MEDIA_EXTENSIONS = new Set([
  ...AUTO_ALLOWED_MEDIA_EXTENSIONS,
  '.svg',
]);
const UNC_HOST_SENTINEL = '__unc__';
const MAX_SESSION_AUTHORIZED_MEDIA_FILES = 10_000;

interface SessionAuthorizedMediaEntry {
  realPath: string;
  allowSvg: boolean;
}

const sessionAuthorizedMediaFiles = new Map<string, SessionAuthorizedMediaEntry>();

export const isAllowedAutoMediaExtension = (filePath: string): boolean =>
  AUTO_ALLOWED_MEDIA_EXTENSIONS.has(path.extname(filePath).toLowerCase());

export const isAllowedLifemanagerMediaExtension = (
  filePath: string,
  options?: { allowSvg?: boolean },
): boolean => {
  const ext = path.extname(filePath).toLowerCase();
  if (options?.allowSvg === false) {
    return AUTO_ALLOWED_MEDIA_EXTENSIONS.has(ext);
  }
  return ALL_LIFEMANAGER_MEDIA_EXTENSIONS.has(ext);
};

const safeDecodePathname = (pathname: string): string =>
  pathname.split('/').map(safeDecodeURIComponent).join('/');

const safeDecodeURIComponent = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const getPathImpl = (platform: NodeJS.Platform) =>
  platform === 'win32' ? path.win32 : path.posix;

const normalizeFsPath = (value: string, platform: NodeJS.Platform = process.platform) => {
  const pathImpl = getPathImpl(platform);
  const resolved = pathImpl.resolve(value);

  if (platform === 'win32' && /^[a-z]:/.test(resolved)) {
    return `${resolved[0].toUpperCase()}${resolved.slice(1)}`;
  }

  return resolved;
};

const normalizeRootList = (roots: string[], platform: NodeJS.Platform = process.platform) => {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const root of roots) {
    if (typeof root !== 'string' || root.trim().length === 0) continue;
    const resolved = normalizeFsPath(root, platform);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    normalized.push(resolved);
  }

  return normalized;
};

export const getFixedMediaRoots = (paths: { userData: string }, platform: NodeJS.Platform = process.platform) => {
  return normalizeRootList([path.join(paths.userData, 'media')], platform);
};

export interface TrustedMediaSenderOptions {
  /** 允许本地受信任的 `notes-export=1` 导出窗口调用媒体路径授权。 */
  allowNotesExport?: boolean;
  /** IPC 发送方顶层页面地址（例如 `event.sender.getURL()`）。 */
  senderUrl?: string | null;
  /** 是否来自顶层框架（传入 `false` 时拒绝子框架调用）。 */
  isMainFrame?: boolean;
  /** 可选显式允许的本地开发服务器 origin 列表。 */
  allowedOrigins?: readonly string[];
  /** 可选显式允许的本地打包入口文件绝对路径列表（如 `dist/index.html`）。 */
  allowedFilePaths?: readonly string[];
  /** 可选开发服务器地址覆写（默认非打包态读取 `process.env.VITE_DEV_SERVER_URL`）。 */
  devServerUrl?: string | null;
  /** 可选应用根目录（例如 `app.getAppPath()`），用于解析 `dist/index.html`。 */
  appPath?: string | null;
  /** 是否处于打包态（例如 `app.isPackaged`）。 */
  isPackaged?: boolean;
  /** 可选平台覆写（用于跨平台路径单元测试）。 */
  platform?: NodeJS.Platform;
}

const normalizeFilePathForCompare = (
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): string => {
  const resolved = normalizeFsPath(filePath, platform);
  return platform === 'win32' || platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved;
};

export const isTrustedNotesExportSenderUrl = (
  rawUrl: string | null | undefined,
  options: Omit<TrustedMediaSenderOptions, 'allowNotesExport' | 'senderUrl' | 'isMainFrame'> = {},
): boolean => {
  if (typeof rawUrl !== 'string') {
    return false;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  if (parsed.searchParams.get('notes-export') !== '1') {
    return false;
  }

  const platform = options.platform ?? process.platform;
  const pathImpl = getPathImpl(platform);

  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    const allowedOrigins = new Set<string>();
    for (const origin of options.allowedOrigins ?? []) {
      try {
        const parsedOrigin = new URL(origin);
        if (parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:') {
          allowedOrigins.add(parsedOrigin.origin);
        }
      } catch {
        // 忽略无效的 origin 配置
      }
    }

    const devServerUrl =
      options.devServerUrl !== undefined
        ? options.devServerUrl
        : options.isPackaged === true
          ? undefined
          : process.env.VITE_DEV_SERVER_URL;
    if (typeof devServerUrl === 'string' && devServerUrl.trim().length > 0) {
      try {
        const parsedDev = new URL(devServerUrl);
        if (parsedDev.protocol === 'http:' || parsedDev.protocol === 'https:') {
          allowedOrigins.add(parsedDev.origin);
        }
      } catch {
        // 忽略无效的开发服务器地址
      }
    }

    return allowedOrigins.has(parsed.origin);
  }

  if (parsed.protocol === 'file:') {
    // 阻止 file://attacker/C:/.../dist/index.html 这类带主机名的 UNC 绕过。
    if (parsed.hostname) {
      return false;
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(parsed.pathname);
    } catch {
      return false;
    }
    if (!decodedPath || decodedPath.includes('\0')) {
      return false;
    }

    if (platform === 'win32' && /^\/[A-Za-z]:/.test(decodedPath)) {
      decodedPath = decodedPath.slice(1);
    }

    const candidateFilePaths: string[] = [];
    if (options.allowedFilePaths !== undefined) {
      candidateFilePaths.push(...options.allowedFilePaths);
    } else {
      if (typeof options.appPath === 'string' && options.appPath.trim().length > 0) {
        candidateFilePaths.push(pathImpl.resolve(options.appPath, 'dist', 'index.html'));
      }
      if (options.isPackaged !== true && platform === process.platform) {
        candidateFilePaths.push(pathImpl.resolve('dist', 'index.html'));
      }
    }

    if (candidateFilePaths.length === 0) {
      return false;
    }

    const allowedFilePaths = new Set(
      candidateFilePaths
        .filter((filePath) => typeof filePath === 'string' && filePath.trim().length > 0)
        .map((filePath) => normalizeFilePathForCompare(filePath, platform)),
    );
    return allowedFilePaths.has(normalizeFilePathForCompare(decodedPath, platform));
  }

  return false;
};

export const isNotesExportSenderUrl = (
  rawUrl: string | null | undefined,
  options: Omit<TrustedMediaSenderOptions, 'allowNotesExport' | 'senderUrl' | 'isMainFrame'> = {},
): boolean => isTrustedNotesExportSenderUrl(rawUrl, options);

export const extractNotesExportFilePathFromUrl = (
  rawUrl: string | null | undefined,
): string | null => {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  const exportParams = parsed.searchParams.getAll('notes-export');
  if (exportParams.length !== 1 || exportParams[0] !== '1') {
    return null;
  }
  const filePathParams = parsed.searchParams.getAll('filePath');
  if (filePathParams.length !== 1) {
    return null;
  }
  const filePath = filePathParams[0]!.trim();
  if (!filePath || filePath.includes('\0')) {
    return null;
  }
  return filePath;
};

export const isTrustedMediaSender = (
  senderWindowId: number | null | undefined,
  mainWindowId: number | null | undefined,
  options?: TrustedMediaSenderOptions,
): boolean => {
  if (options?.isMainFrame === false) {
    return false;
  }

  if (
    typeof senderWindowId === 'number'
    && typeof mainWindowId === 'number'
    && senderWindowId === mainWindowId
  ) {
    return true;
  }

  const allowNotesExport =
    options?.allowNotesExport === true
    || (options?.allowNotesExport !== false && typeof options?.senderUrl === 'string' && options.senderUrl.trim().length > 0);

  if (!allowNotesExport || typeof senderWindowId !== 'number') {
    return false;
  }

  return isTrustedNotesExportSenderUrl(options?.senderUrl, options);
};

export const clampThumbnailSize = (size: number | null | undefined, fallback = 128) => {
  if (!Number.isFinite(size)) return fallback;
  const normalized = Math.round(Number(size));
  return Math.max(MEDIA_THUMBNAIL_MIN_SIZE, Math.min(MEDIA_THUMBNAIL_MAX_SIZE, normalized));
};

export const createMediaThumbnailCacheKey = ({
  filePath,
  size,
  mtimeMs,
  fileSize,
  version = MEDIA_THUMBNAIL_CACHE_VERSION,
}: {
  filePath: string;
  size: number;
  mtimeMs: number;
  fileSize: number;
  version?: string;
}) => {
  return crypto
    .createHash('md5')
    .update(
      [
        version,
        normalizeFsPath(filePath).replace(/\\/g, '/'),
        clampThumbnailSize(size),
        Math.round(mtimeMs),
        fileSize,
      ].join('|'),
    )
    .digest('hex');
};

export const isSupportedMediaFilePath = (filePath: string, kind: MediaSelectionKind) => {
  return MEDIA_FILE_EXTENSIONS[kind].has(path.extname(filePath).toLowerCase());
};

export const MAX_MEDIA_SCAN_DEPTH = 20;
export const MAX_MEDIA_SCAN_FILES = 5000;

export const listMediaFilesRecursive = async (
  rootDir: string,
  kind: MediaSelectionKind,
  options?: { maxDepth?: number; maxFiles?: number },
) => {
  const files: string[] = [];
  const visitedRealDirs = new Set<string>();
  const maxDepth = options?.maxDepth ?? MAX_MEDIA_SCAN_DEPTH;
  const maxFiles = options?.maxFiles ?? MAX_MEDIA_SCAN_FILES;

  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > maxDepth || files.length >= maxFiles) {
      return;
    }

    let realDir: string;
    try {
      realDir = await fs.promises.realpath(dir);
    } catch {
      realDir = path.resolve(dir);
    }
    const dirKey = normalizeFilePathForCompare(realDir);
    if (visitedRealDirs.has(dirKey)) {
      return;
    }
    visitedRealDirs.add(dirKey);

    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((left, right) => {
      if (left.isDirectory() && !right.isDirectory()) return -1;
      if (!left.isDirectory() && right.isDirectory()) return 1;
      return left.name.localeCompare(right.name);
    });

    for (const entry of entries) {
      if (files.length >= maxFiles) {
        return;
      }
      if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath, depth + 1);
        continue;
      }
      if (entry.isFile() && isSupportedMediaFilePath(fullPath, kind)) {
        files.push(fullPath);
      }
    }
  };

  await visit(rootDir, 0);
  return files.sort((left, right) => left.localeCompare(right));
};

const isFilesystemRootPath = (
  dirPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean => {
  const pathImpl = getPathImpl(platform);
  const normalized = pathImpl.resolve(dirPath);
  const parsed = pathImpl.parse(normalized);
  return normalizeFilePathForCompare(parsed.root, platform) === normalizeFilePathForCompare(normalized, platform);
};

const isPathEqualOrWithinDir = (
  targetPath: string,
  dirPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean => {
  const pathImpl = getPathImpl(platform);
  const normTarget = normalizeFilePathForCompare(targetPath, platform);
  const normDir = normalizeFilePathForCompare(dirPath, platform).replace(/[\\/]+$/, '');
  if (!normDir) {
    return false;
  }
  if (normTarget === normDir) {
    return true;
  }
  const sep = pathImpl.sep;
  return normTarget.startsWith(`${normDir}${sep}`);
};

export interface SensitiveMediaPathOptions {
  userDataDir?: string | null;
  platform?: NodeJS.Platform;
  /** 是否允许 userData/media 固定目录通过检查（默认 true；写入 media-roots.json 时传 false）。 */
  allowUserDataMediaSubdir?: boolean;
}

const getSystemSensitiveDirectories = (platform: NodeJS.Platform): {
  exactOnly: string[];
  recursive: string[];
} => {
  if (platform === 'win32') {
    const winDir = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const programData = process.env.ProgramData || 'C:\\ProgramData';
    const driveRoot = path.win32.parse(winDir).root || 'C:\\';
    return {
      exactOnly: [path.win32.join(driveRoot, 'Users')],
      recursive: [winDir, programFiles, programFilesX86, programData],
    };
  }
  if (platform === 'darwin') {
    return {
      exactOnly: ['/Users'],
      recursive: [
        '/System',
        '/Library',
        '/Applications',
        '/bin',
        '/sbin',
        '/usr',
        '/etc',
        '/var',
        '/dev',
        '/private/etc',
        '/private/var',
      ],
    };
  }
  return {
    exactOnly: ['/home'],
    recursive: [
      '/etc',
      '/var',
      '/bin',
      '/sbin',
      '/usr',
      '/proc',
      '/sys',
      '/dev',
      '/boot',
      '/lib',
      '/lib64',
      '/root',
      '/run',
    ],
  };
};

export const isSensitiveMediaPath = (
  targetPath: string,
  options: SensitiveMediaPathOptions = {},
): boolean => {
  if (typeof targetPath !== 'string' || targetPath.trim().length === 0 || targetPath.includes('\0')) {
    return true;
  }
  const platform = options.platform ?? process.platform;
  const pathImpl = getPathImpl(platform);
  const resolved = normalizeFsPath(targetPath, platform);
  if (isFilesystemRootPath(resolved, platform)) {
    return true;
  }

  const compareTarget = normalizeFilePathForCompare(resolved, platform);
  const { exactOnly, recursive } = getSystemSensitiveDirectories(platform);
  for (const exactDir of exactOnly) {
    if (compareTarget === normalizeFilePathForCompare(exactDir, platform)) {
      return true;
    }
  }
  for (const sysDir of recursive) {
    if (isPathEqualOrWithinDir(resolved, sysDir, platform)) {
      return true;
    }
  }

  if (typeof options.userDataDir === 'string' && options.userDataDir.trim().length > 0) {
    const userDataMediaDir = pathImpl.join(options.userDataDir, 'media');
    if (isPathEqualOrWithinDir(resolved, options.userDataDir, platform)) {
      if (options.allowUserDataMediaSubdir === false) {
        return true;
      }
      if (!isPathEqualOrWithinDir(resolved, userDataMediaDir, platform)) {
        return true;
      }
    }
  }

  return false;
};

export interface AuthorizeSessionMediaOptions extends SensitiveMediaPathOptions {
  /** 是否显式允许授权 `.svg` 文件；自动预授权场景必须保持 `false`。 */
  allowSvg?: boolean;
}

/**
 * 仅在当前进程内存中授权具体、真实存在的非敏感媒体文件，不向 `media-roots.json` 持久化目录。
 */
export const authorizeMediaFilesForSession = (
  filePaths: readonly string[],
  options: AuthorizeSessionMediaOptions = {},
): string[] => {
  if (!Array.isArray(filePaths) || filePaths.length === 0) {
    return [];
  }
  const platform = options.platform ?? process.platform;
  const allowSvg = options.allowSvg === true;
  const authorized: string[] = [];
  const seenInCall = new Set<string>();

  for (const rawPath of filePaths) {
    if (typeof rawPath !== 'string' || rawPath.trim().length === 0 || rawPath.includes('\0')) {
      continue;
    }
    const normalized = normalizeFsPath(rawPath, platform);
    if (!isAllowedLifemanagerMediaExtension(normalized, { allowSvg })) {
      continue;
    }
    if (isSensitiveMediaPath(normalized, options)) {
      continue;
    }

    let realPath: string;
    try {
      const stat = fs.statSync(normalized);
      if (!stat.isFile()) {
        continue;
      }
      realPath = normalizeFsPath(fs.realpathSync(normalized), platform);
    } catch {
      continue;
    }

    if (!isAllowedLifemanagerMediaExtension(realPath, { allowSvg })) {
      continue;
    }
    if (isSensitiveMediaPath(realPath, options)) {
      continue;
    }

    const compareKey = normalizeFilePathForCompare(realPath, platform);
    const existing = sessionAuthorizedMediaFiles.get(compareKey);
    if (existing) {
      if (allowSvg && !existing.allowSvg) {
        existing.allowSvg = true;
      }
    } else {
      if (sessionAuthorizedMediaFiles.size >= MAX_SESSION_AUTHORIZED_MEDIA_FILES) {
        const oldestKey = sessionAuthorizedMediaFiles.keys().next().value;
        if (oldestKey !== undefined) {
          sessionAuthorizedMediaFiles.delete(oldestKey);
        }
      }
      sessionAuthorizedMediaFiles.set(compareKey, { realPath, allowSvg });
    }

    if (!seenInCall.has(compareKey)) {
      seenInCall.add(compareKey);
      authorized.push(realPath);
    }
  }

  return authorized;
};

export const isMediaFileAuthorizedForSession = (
  targetPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean => {
  if (typeof targetPath !== 'string' || targetPath.trim().length === 0 || targetPath.includes('\0')) {
    return false;
  }
  const normalized = normalizeFsPath(targetPath, platform);
  const directKey = normalizeFilePathForCompare(normalized, platform);
  let entry = sessionAuthorizedMediaFiles.get(directKey);
  if (!entry) {
    try {
      const realPath = normalizeFsPath(fs.realpathSync(normalized), platform);
      const realKey = normalizeFilePathForCompare(realPath, platform);
      entry = sessionAuthorizedMediaFiles.get(realKey);
    } catch {
      return false;
    }
  }
  if (!entry) {
    return false;
  }
  return isAllowedLifemanagerMediaExtension(normalized, { allowSvg: entry.allowSvg });
};

export const getSessionAuthorizedMediaFiles = (): string[] =>
  Array.from(sessionAuthorizedMediaFiles.values(), (entry) => entry.realPath);

export const clearSessionAuthorizedMediaFiles = (): void => {
  sessionAuthorizedMediaFiles.clear();
};

export const collectAuthorizedMediaRoots = (
  selection: { filePaths: string[]; baseDir: string | null },
  options: AuthorizeSessionMediaOptions = {},
) => {
  const platform = options.platform ?? process.platform;
  const pathImpl = getPathImpl(platform);
  const allowSvg = options.allowSvg === true;
  const sensitiveCheckOptions: SensitiveMediaPathOptions = {
    ...options,
    platform,
    allowUserDataMediaSubdir: false,
  };

  if (selection.baseDir) {
    const normalizedBase = normalizeFsPath(selection.baseDir, platform);
    if (isSensitiveMediaPath(normalizedBase, sensitiveCheckOptions)) {
      return [];
    }
    return [normalizedBase];
  }

  return normalizeRootList(
    selection.filePaths
      .filter((filePath) => isAllowedLifemanagerMediaExtension(filePath, { allowSvg }))
      .map((filePath) => pathImpl.dirname(normalizeFsPath(filePath, platform)))
      .filter((dir) => !isSensitiveMediaPath(dir, sensitiveCheckOptions)),
    platform,
  );
};

export const readAuthorizedMediaRoots = (rootsPath: string) => {
  try {
    if (!fs.existsSync(rootsPath)) return [];
    const parsed = JSON.parse(fs.readFileSync(rootsPath, 'utf-8'));
    return Array.isArray(parsed) ? normalizeRootList(parsed) : [];
  } catch {
    return [];
  }
};

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_RETRY_DELAYS_MS = [20, 50, 100] as const;

const sleepSyncBrief = (delayMs: number): void => {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
  } catch {
    const deadline = Date.now() + delayMs;
    while (Date.now() < deadline) {
      // fallback wait
    }
  }
};

export const writeAuthorizedMediaRoots = (rootsPath: string, roots: string[]) => {
  const dir = path.dirname(rootsPath);
  fs.mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify(normalizeRootList(roots), null, 2);
  const tmpPath = `${rootsPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpPath, payload, 'utf-8');
    for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        fs.renameSync(tmpPath, rootsPath);
        return;
      } catch (renameErr) {
        const code =
          typeof renameErr === 'object' && renameErr !== null && 'code' in renameErr
            ? String((renameErr as { code?: unknown }).code ?? '')
            : '';
        if (attempt < RENAME_RETRY_DELAYS_MS.length && RETRYABLE_RENAME_CODES.has(code)) {
          sleepSyncBrief(RENAME_RETRY_DELAYS_MS[attempt]!);
          continue;
        }
        throw renameErr;
      }
    }
  } catch (error) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup failure
    }
    throw error;
  }
};

export const addAuthorizedMediaRoots = (rootsPath: string, roots: string[]) => {
  const merged = normalizeRootList([...readAuthorizedMediaRoots(rootsPath), ...roots]);
  writeAuthorizedMediaRoots(rootsPath, merged);
  return merged;
};

export const resolveLifemanagerRequestPath = (
  requestUrl: string,
  platform: NodeJS.Platform = process.platform,
) => {
  const url = new URL(requestUrl);
  const host = safeDecodeURIComponent(url.host);
  const pathname = safeDecodePathname(url.pathname);

  if (host === UNC_HOST_SENTINEL) {
    const uncRest = pathname.replace(/^\/+/, '');
    if (platform === 'win32') {
      return `\\\\${uncRest.replace(/\//g, '\\')}`;
    }
    return `//${uncRest}`;
  }

  if (platform === 'win32') {
    if (/^[a-zA-Z]$/.test(host)) {
      return normalizeFsPath(`${host.toUpperCase()}:${pathname}`, platform);
    }

    if (/^[a-zA-Z]:$/.test(host)) {
      return normalizeFsPath(`${host[0].toUpperCase()}:${pathname}`, platform);
    }

    if (pathname.startsWith('/') && /^[a-zA-Z]:/.test(pathname.slice(1))) {
      return normalizeFsPath(pathname.slice(1), platform);
    }
  }

  return normalizeFsPath(pathname, platform);
};

export const parseHttpByteRange = (
  rangeHeader: string,
  fileSize: number,
): { start: number; end: number } | null => {
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0) {
    return null;
  }
  const trimmed = rangeHeader.trim();
  const match = /^bytes=([^,]+)/i.exec(trimmed);
  if (!match) {
    return null;
  }
  const spec = match[1].trim();
  const dashIndex = spec.indexOf('-');
  if (dashIndex === -1) {
    return null;
  }
  const startRaw = spec.slice(0, dashIndex).trim();
  const endRaw = spec.slice(dashIndex + 1).trim();

  if (startRaw === '' && endRaw === '') {
    return null;
  }

  if (startRaw === '') {
    if (!/^\d+$/.test(endRaw)) return null;
    const suffixLength = Number(endRaw);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return null;
    const start = Math.max(0, fileSize - suffixLength);
    return { start, end: fileSize - 1 };
  }

  if (!/^\d+$/.test(startRaw)) return null;
  const start = Number(startRaw);
  if (!Number.isSafeInteger(start) || start >= fileSize) return null;

  if (endRaw === '') {
    return { start, end: fileSize - 1 };
  }

  if (!/^\d+$/.test(endRaw)) return null;
  const rawEnd = Number(endRaw);
  if (!Number.isSafeInteger(rawEnd) || rawEnd < start) return null;

  return { start, end: Math.min(rawEnd, fileSize - 1) };
};

export const isPathAllowedByRoots = (
  targetPath: string,
  roots: string[],
  platform: NodeJS.Platform = process.platform,
) => {
  const pathImpl = getPathImpl(platform);
  const resolved = normalizeFsPath(targetPath, platform);

  return normalizeRootList(roots, platform).some((root) => {
    const relative = pathImpl.relative(root, resolved);
    if (relative !== '..' && !relative.startsWith(`..${pathImpl.sep}`) && !pathImpl.isAbsolute(relative)) {
      return true;
    }

    if (platform === 'win32') {
      const normalizedRoot = root.toLowerCase().replace(/[\\/]+$/, '');
      const normalizedTarget = resolved.toLowerCase();
      return normalizedTarget === normalizedRoot || normalizedTarget.startsWith(`${normalizedRoot}${pathImpl.sep}`);
    }

    return false;
  });
};

export interface MediaRequestAuthorizationOptions extends SensitiveMediaPathOptions {
  roots: readonly string[];
  allowSessionFiles?: boolean;
  allowSvgFromRoots?: boolean;
}

export const isMediaRequestAuthorized = (
  targetPath: string,
  options: MediaRequestAuthorizationOptions,
): boolean => {
  const platform = options.platform ?? process.platform;
  if (isSensitiveMediaPath(targetPath, { userDataDir: options.userDataDir, platform })) {
    return false;
  }

  if (options.allowSessionFiles !== false && isMediaFileAuthorizedForSession(targetPath, platform)) {
    return true;
  }

  if (
    isPathAllowedByRoots(targetPath, [...options.roots], platform)
    && isAllowedLifemanagerMediaExtension(targetPath, { allowSvg: options.allowSvgFromRoots ?? true })
  ) {
    return true;
  }

  return false;
};
