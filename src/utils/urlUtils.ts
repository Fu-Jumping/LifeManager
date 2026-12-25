const WINDOWS_ABSOLUTE_PATH_RE = /^[a-zA-Z]:[\\/]/;
const WINDOWS_UNC_PATH_RE = /^\/\/[^/]+\/[^/]+/;
const UNC_HOST_SENTINEL = '__unc__';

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
  const normalized = normalizeSlashes(filePath);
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

  if (host === UNC_HOST_SENTINEL) {
    const cleanRest = pathname.replace(/^\/+/, '');
    return cleanRest ? `//${cleanRest}` : null;
  }

  if (/^[a-zA-Z]$/.test(host)) {
    return `${host.toUpperCase()}:${pathname}`;
  }

  if (/^[a-zA-Z]:$/.test(host)) {
    return `${host[0].toUpperCase()}:${pathname}`;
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
  if (SAFE_DATA_IMAGE_RE.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'http:'
      || parsed.protocol === 'https:'
      || parsed.protocol === 'lifemanager-file:'
    );
  } catch {
    return false;
  }
};

export const resolveAppAssetUrl = (relativePath: string) => {
  const clean = String(relativePath).replace(/^\/+/, '');
  return new URL(clean, window.location.href).toString();
};

export const filePathToLifeManagerFileUrl = (filePath: string) => {
  const normalized = normalizeSlashes(filePath);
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

export const localMediaSourceToFilePath = (source?: string | null) => {
  const value = String(source || '').trim();
  if (!value) return null;
  if (isBundledAppAssetUrl(value)) return null;

  if (value.startsWith('\\\\')) {
    return normalizeSlashes(value);
  }
  if (WINDOWS_ABSOLUTE_PATH_RE.test(value) || value.startsWith('/')) {
    return normalizeSlashes(value);
  }

  if (value.startsWith('file://') || value.startsWith('lifemanager-file://')) {
    const decoded = decodeUrlToPath(value);
    return decoded ? normalizeSlashes(decoded) : null;
  }

  return null;
};

export const resolveLocalMediaDisplayUrl = (source?: string | null) => {
  const filePath = localMediaSourceToFilePath(source);
  return filePath ? toCanonicalLifeManagerUrl(filePath) : String(source || '');
};

export const toLifeManagerThumbnailUrl = (source?: string | null, size = 128) => {
  const displayUrl = resolveLocalMediaDisplayUrl(source);
  if (!displayUrl.startsWith('lifemanager-file://')) {
    return displayUrl;
  }

  const separator = displayUrl.includes('?') ? '&' : '?';
  return `${displayUrl}${separator}thumb=1&size=${size}`;
};
