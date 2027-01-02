const WINDOWS_ABSOLUTE_PATH_RE = /^[a-zA-Z]:[\\/]/;
const WINDOWS_UNC_PATH_RE = /^\/\/[^/]+\/[^/]+/;
const EXPLICIT_URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const RELATIVE_MEDIA_EXTENSION_RE = /\.(?:png|jpe?g|webp|gif|bmp|svg|avif|ico|tiff?|mp3|wav|ogg|m4a|flac|aac|mp4|webm)$/i;
const UNC_HOST_SENTINEL = '__unc__';

export interface LocalMediaResolveOptions {
  baseDir?: string | null;
  rootDir?: string | null;
  requireRootDir?: boolean;
}

const safeDecodeURIComponent = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const safeDecodePathname = (pathname: string) =>
  pathname.split('/').map(safeDecodeURIComponent).join('/');

const encodeUriSegmentStrict = (segment: string) =>
  encodeURIComponent(segment).replace(/\(/g, '%28').replace(/\)/g, '%29');

const normalizeSlashes = (filePath: string) => String(filePath).replace(/\\/g, '/');

const stripWindowsExtendedPathPrefix = (normalizedSlashPath: string): string => {
  if (/^\/\/\?\/UNC\//i.test(normalizedSlashPath)) {
    return `//${normalizedSlashPath.slice(8)}`;
  }
  const drivePrefixMatch = /^\/\/\?\/([a-zA-Z]:(?:\/|$).*)$/.exec(normalizedSlashPath);
  if (drivePrefixMatch) {
    return drivePrefixMatch[1]!;
  }
  return normalizedSlashPath;
};

const APP_ASSET_PATH_PREFIXES = ['/assets/', '/src/assets/', '/@fs/'];

const isBundledAppAssetUrl = (value: string) => {
  if (APP_ASSET_PATH_PREFIXES.some((prefix) => value.startsWith(prefix))) return true;
  try {
    const url = new URL(value, window.location.href);
    return APP_ASSET_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
  } catch {
    return false;
  }
};

const encodePathSegments = (filePath: string) =>
  normalizeSlashes(filePath)
    .split('/')
    .map((segment) => encodeUriSegmentStrict(segment))
    .join('/');

const toCanonicalLifeManagerUrl = (filePath: string) => {
  const normalized = stripWindowsExtendedPathPrefix(normalizeSlashes(filePath));
  if (WINDOWS_UNC_PATH_RE.test(normalized)) {
    const uncRest = normalized
      .replace(/^\/+/, '')
      .split('/')
      .filter(Boolean)
      .map(encodeUriSegmentStrict)
      .join('/');
    return `lifemanager-file://${UNC_HOST_SENTINEL}/${uncRest}`;
  }

  const driveMatch = /^([a-zA-Z]):\/?(.*)$/.exec(normalized);

  if (driveMatch) {
    const drive = driveMatch[1].toUpperCase();
    const rest = driveMatch[2]
      .replace(/^\/+/, '')
      .split('/')
      .filter(Boolean)
      .map(encodeUriSegmentStrict)
      .join('/');

    return rest ? `lifemanager-file://${drive}/${rest}` : `lifemanager-file://${drive}`;
  }

  const encoded = normalized
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map(encodeUriSegmentStrict)
    .join('/');

  return `lifemanager-file:///${encoded}`;
};

const decodeUrlToPath = (urlString: string): string | null => {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return null;
  }
  const host = safeDecodeURIComponent(url.host);
  const pathname = safeDecodePathname(url.pathname);

  if (host.toLowerCase() === UNC_HOST_SENTINEL) {
    const cleanRest = pathname.replace(/^\/+/, '');
    return cleanRest ? `//${cleanRest}` : null;
  }

  if (/^[a-zA-Z]$/.test(host)) {
    return `${host.toUpperCase()}:${pathname}`;
  }

  if (/^[a-zA-Z]:$/.test(host)) {
    return `${host[0].toUpperCase()}:${pathname}`;
  }

  if (url.protocol === 'lifemanager-file:' && host) {
    return null;
  }

  if (host && url.protocol === 'file:' && !/^localhost$/i.test(host)) {
    return `//${host}${pathname}`;
  }

  if (pathname.startsWith('/') && /^[a-zA-Z]:/.test(pathname.slice(1))) {
    return pathname.slice(1);
  }

  return pathname;
};

const SAFE_EXTERNAL_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
export const MAX_SAFE_DATA_IMAGE_URL_LENGTH = 7_000_000;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif|bmp);base64,[a-z0-9+/=\s]+$/i;

/**
 * 校验外部或锚点链接：仅允许 http:/https:/mailto: 或页内 # 锚点，
 * 显式拒绝协议相对路径（//...）、根路径（/...）、file:、javascript: 等危险链接。
 */
export const isSafeExternalLinkUrl = (rawHref?: string | null): boolean => {
  const trimmed = String(rawHref ?? '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return true;
  if (trimmed.startsWith('//') || trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return SAFE_EXTERNAL_LINK_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
};

/**
 * 判断图片地址是否为仅在当前页面会话有效的临时 blob: URL（禁止持久化进数据库）。
 */
export const isEphemeralBlobUrl = (rawSrc?: string | null): boolean =>
  String(rawSrc ?? '').trim().toLowerCase().startsWith('blob:');

/**
 * 校验导出/渲染的图片 src 白名单：仅允许 http:/https:/lifemanager-file: 或安全 base64 图片数据。
 */
export const isSafeImageSrc = (rawSrc?: string | null): boolean => {
  const trimmed = String(rawSrc ?? '').trim();
  if (!trimmed || isEphemeralBlobUrl(trimmed)) return false;
  if (/^data:image\//i.test(trimmed)) {
    if (trimmed.length > MAX_SAFE_DATA_IMAGE_URL_LENGTH) return false;
    return SAFE_DATA_IMAGE_RE.test(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return true;
    }
    if (parsed.protocol === 'lifemanager-file:') {
      return localMediaSourceToFilePath(trimmed) !== null;
    }
    return false;
  } catch {
    return false;
  }
};

export const resolveAppAssetUrl = (relativePath: string) => {
  const clean = String(relativePath).replace(/^\/+/, '');
  return new URL(clean, window.location.href).toString();
};

export const filePathToFileUrl = (filePath: string): string => {
  const normalized = stripWindowsExtendedPathPrefix(normalizeSlashes(filePath));
  if (WINDOWS_UNC_PATH_RE.test(normalized)) {
    const uncRest = normalized
      .replace(/^\/+/, '')
      .split('/')
      .filter(Boolean)
      .map(encodeUriSegmentStrict)
      .join('/');
    return `file://${uncRest}`;
  }
  const stripped = normalized.replace(/^\/+/, '');
  return `file:///${encodePathSegments(stripped)}`;
};

/**
 * @deprecated 请改用 `filePathToFileUrl`（返回 `file:///...`）或 `filePathToCanonicalLifeManagerUrl`（返回 `lifemanager-file://...`）。
 */
export const filePathToLifeManagerFileUrl = (filePath: string): string =>
  filePathToFileUrl(filePath);

export const filePathToCanonicalLifeManagerUrl = (filePath: string): string =>
  toCanonicalLifeManagerUrl(filePath);

const stripQueryAndHash = (value: string): string => {
  const qIdx = value.indexOf('?');
  const hIdx = value.indexOf('#');
  let cut = value.length;
  if (qIdx >= 0 && qIdx < cut) cut = qIdx;
  if (hIdx >= 0 && hIdx < cut) cut = hIdx;
  return value.slice(0, cut);
};

interface ParsedAbsolutePath {
  rootKey: string;
  rootPrefix: string;
  segments: string[];
  caseInsensitive: boolean;
}

const parseAbsolutePathRootAndSegments = (rawDir: string): ParsedAbsolutePath | null => {
  const normalized = stripWindowsExtendedPathPrefix(normalizeSlashes(rawDir).trim());
  if (!normalized || normalized.includes('\0')) return null;

  let rootKey: string;
  let rootPrefix: string;
  let rest: string;
  let caseInsensitive: boolean;

  if (WINDOWS_UNC_PATH_RE.test(normalized)) {
    const uncMatch = /^\/\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(normalized);
    if (!uncMatch) return null;
    const host = uncMatch[1]!;
    const share = uncMatch[2]!;
    rootKey = `//${host.toLowerCase()}/${share.toLowerCase()}`;
    rootPrefix = `//${host}/${share}`;
    rest = uncMatch[3] ?? '';
    caseInsensitive = true;
  } else {
    const driveMatch = /^([a-zA-Z]):(?:\/(.*))?$/.exec(normalized);
    if (driveMatch) {
      const drive = driveMatch[1]!;
      rootKey = `${drive.toLowerCase()}:`;
      rootPrefix = `${drive.toUpperCase()}:`;
      rest = driveMatch[2] ?? '';
      caseInsensitive = true;
    } else if (normalized.startsWith('/') && !normalized.startsWith('//')) {
      rootKey = '/';
      rootPrefix = '';
      rest = normalized.slice(1);
      caseInsensitive = false;
    } else {
      return null;
    }
  }

  const segments: string[] = [];
  for (const part of rest.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(part);
  }

  return { rootKey, rootPrefix, segments, caseInsensitive };
};

const hasAsciiControlChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 31 || code === 127) {
      return true;
    }
  }
  return false;
};

const resolveRelativeLocalMediaPath = (
  source: string,
  options?: LocalMediaResolveOptions,
): string | null => {
  const baseDir = options?.baseDir?.trim();
  if (!baseDir) return null;
  if (!source || source.includes('\0')) return null;
  if (source.startsWith('#') || source.startsWith('//') || source.startsWith('/') || source.startsWith('\\')) {
    return null;
  }
  if (EXPLICIT_URI_SCHEME_RE.test(source)) {
    return null;
  }

  const cleanRelative = stripQueryAndHash(source).trim();
  if (!cleanRelative) return null;
  const decodedRelative = normalizeSlashes(safeDecodePathname(cleanRelative));
  if (
    !decodedRelative
    || hasAsciiControlChar(decodedRelative)
    || decodedRelative.includes(':')
    || decodedRelative.startsWith('/')
  ) {
    return null;
  }
  if (!RELATIVE_MEDIA_EXTENSION_RE.test(decodedRelative)) {
    return null;
  }

  const parsedBase = parseAbsolutePathRootAndSegments(baseDir);
  if (!parsedBase) return null;

  const stack = [...parsedBase.segments];
  let hasFileSegment = false;
  for (const part of decodedRelative.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return null;
      stack.pop();
      hasFileSegment = false;
      continue;
    }
    stack.push(part);
    hasFileSegment = true;
  }

  if (!hasFileSegment || stack.length === 0) {
    return null;
  }

  const rootDir = options?.rootDir?.trim();
  if (options?.requireRootDir === true && !rootDir) {
    return null;
  }
  if (rootDir) {
    const parsedRoot = parseAbsolutePathRootAndSegments(rootDir);
    if (!parsedRoot || parsedRoot.rootKey !== parsedBase.rootKey) {
      return null;
    }
    if (stack.length <= parsedRoot.segments.length) {
      return null;
    }
    for (let i = 0; i < parsedRoot.segments.length; i += 1) {
      const left = parsedRoot.caseInsensitive ? stack[i]!.toLowerCase() : stack[i]!;
      const right = parsedRoot.caseInsensitive ? parsedRoot.segments[i]!.toLowerCase() : parsedRoot.segments[i]!;
      if (left !== right) {
        return null;
      }
    }
  }

  return parsedBase.rootPrefix
    ? `${parsedBase.rootPrefix}/${stack.join('/')}`
    : `/${stack.join('/')}`;
};

const isResolvedFilePathWithinRoot = (resolvedPath: string, rootDir: string): boolean => {
  if (!resolvedPath || !rootDir || resolvedPath.includes('\0') || rootDir.includes('\0')) {
    return false;
  }
  if (normalizeSlashes(resolvedPath).startsWith('//')) {
    return false;
  }
  const parsedPath = parseAbsolutePathRootAndSegments(resolvedPath);
  const parsedRoot = parseAbsolutePathRootAndSegments(rootDir);
  if (!parsedPath || !parsedRoot || parsedPath.rootKey !== parsedRoot.rootKey) {
    return false;
  }
  if (parsedPath.segments.length <= parsedRoot.segments.length) {
    return false;
  }
  for (let i = 0; i < parsedRoot.segments.length; i += 1) {
    const left = parsedPath.caseInsensitive ? parsedPath.segments[i]!.toLowerCase() : parsedPath.segments[i]!;
    const right = parsedRoot.caseInsensitive ? parsedRoot.segments[i]!.toLowerCase() : parsedRoot.segments[i]!;
    if (left !== right) {
      return false;
    }
  }
  return true;
};

const MAX_LOCAL_MEDIA_PATH_LENGTH = 4096;

const isUnsafeLocalMediaFilePath = (candidate: string): boolean => {
  if (!candidate || candidate.includes('\0') || candidate.length > MAX_LOCAL_MEDIA_PATH_LENGTH) {
    return true;
  }
  const normalized = stripWindowsExtendedPathPrefix(normalizeSlashes(candidate));
  if (!normalized || normalized.includes('\0') || normalized.length > MAX_LOCAL_MEDIA_PATH_LENGTH) {
    return true;
  }
  // Reject Windows UNC network shares (`\\server\share`, `//server/share`, `\\?\UNC\...`)
  // and device paths (`\\.\...`, `\\?\...` without a local drive).
  if (normalized.startsWith('//')) {
    return true;
  }
  return false;
};

export const localMediaSourceToFilePath = (
  source?: string | null,
  options?: LocalMediaResolveOptions,
): string | null => {
  const value = String(source || '').trim();
  if (!value || value.includes('\0') || value.length > MAX_LOCAL_MEDIA_PATH_LENGTH) return null;
  if (isBundledAppAssetUrl(value)) return null;

  const requireRootDir = options?.requireRootDir === true;
  const rootDir = options?.rootDir?.trim();
  const guardRoot = (candidate: string | null): string | null => {
    if (!candidate) return null;
    if (isUnsafeLocalMediaFilePath(candidate)) return null;
    if (!requireRootDir) return candidate;
    if (!rootDir) return null;
    return isResolvedFilePathWithinRoot(candidate, rootDir) ? candidate : null;
  };

  if (value.startsWith('\\\\')) {
    return guardRoot(stripWindowsExtendedPathPrefix(normalizeSlashes(value)));
  }
  if (WINDOWS_ABSOLUTE_PATH_RE.test(value) || value.startsWith('/')) {
    return guardRoot(stripWindowsExtendedPathPrefix(normalizeSlashes(value)));
  }

  if (value.startsWith('file://') || value.startsWith('lifemanager-file://')) {
    const decoded = decodeUrlToPath(value);
    return guardRoot(decoded ? stripWindowsExtendedPathPrefix(normalizeSlashes(decoded)) : null);
  }

  return guardRoot(resolveRelativeLocalMediaPath(value, options));
};

export const resolveLocalMediaDisplayUrl = (
  source?: string | null,
  options?: LocalMediaResolveOptions,
) => {
  const filePath = localMediaSourceToFilePath(source, options);
  return filePath ? toCanonicalLifeManagerUrl(filePath) : String(source || '');
};

export const toLifeManagerThumbnailUrl = (
  source?: string | null,
  size = 128,
  options?: LocalMediaResolveOptions,
) => {
  const displayUrl = resolveLocalMediaDisplayUrl(source, options);
  if (!displayUrl.startsWith('lifemanager-file://')) {
    return displayUrl;
  }

  const separator = displayUrl.includes('?') ? '&' : '?';
  return `${displayUrl}${separator}thumb=1&size=${size}`;
};
