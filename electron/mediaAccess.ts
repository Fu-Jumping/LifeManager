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

const safeDecodeURIComponent = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const normalizeFsPath = (value: string, platform: NodeJS.Platform = process.platform) => {
  const resolved = path.resolve(value);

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
  return normalizeRootList([paths.userData], platform);
};

export const isTrustedMediaSender = (
  senderWindowId: number | null | undefined,
  mainWindowId: number | null | undefined,
) => {
  return typeof senderWindowId === 'number'
    && typeof mainWindowId === 'number'
    && senderWindowId === mainWindowId;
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

export const listMediaFilesRecursive = async (rootDir: string, kind: MediaSelectionKind) => {
  const files: string[] = [];

  const visit = async (dir: string): Promise<void> => {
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
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath);
        continue;
      }
      if (entry.isFile() && isSupportedMediaFilePath(fullPath, kind)) {
        files.push(fullPath);
      }
    }
  };

  await visit(rootDir);
  return files.sort((left, right) => left.localeCompare(right));
};

export const collectAuthorizedMediaRoots = (selection: { filePaths: string[]; baseDir: string | null }) => {
  if (selection.baseDir) {
    return [normalizeFsPath(selection.baseDir)];
  }

  return normalizeRootList(selection.filePaths.map((filePath) => path.dirname(filePath)));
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

export const writeAuthorizedMediaRoots = (rootsPath: string, roots: string[]) => {
  const dir = path.dirname(rootsPath);
  fs.mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify(normalizeRootList(roots), null, 2);
  const tmpPath = `${rootsPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpPath, payload, 'utf-8');
    fs.renameSync(tmpPath, rootsPath);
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
  const pathname = safeDecodeURIComponent(url.pathname);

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
  const resolved = normalizeFsPath(targetPath, platform);

  return normalizeRootList(roots, platform).some((root) => {
    const relative = path.relative(root, resolved);
    if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
      return true;
    }

    if (platform === 'win32') {
      const normalizedRoot = root.toLowerCase().replace(/[\\/]+$/, '');
      const normalizedTarget = resolved.toLowerCase();
      return normalizedTarget === normalizedRoot || normalizedTarget.startsWith(`${normalizedRoot}${path.sep}`);
    }

    return false;
  });
};
