const WINDOWS_ABSOLUTE_PATH_RE = /^[a-zA-Z]:[\\/]/;

const safeDecodeURIComponent = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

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
    .map((segment) => encodeURIComponent(segment))
    .join('/');

const toCanonicalLifeManagerUrl = (filePath: string) => {
  const normalized = normalizeSlashes(filePath);
  const driveMatch = /^([a-zA-Z]):\/?(.*)$/.exec(normalized);

  if (driveMatch) {
    const drive = driveMatch[1].toUpperCase();
    const rest = driveMatch[2]
      .replace(/^\/+/, '')
      .split('/')
      .filter(Boolean)
      .map((segment) => encodeURIComponent(segment))
      .join('/');

    return rest ? `lifemanager-file://${drive}/${rest}` : `lifemanager-file://${drive}`;
  }

  const encoded = normalized
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');

  return encoded.startsWith('/')
    ? `lifemanager-file://${encoded}`
    : `lifemanager-file:///${encoded}`;
};

const decodeUrlToPath = (urlString: string): string | null => {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return null;
  }
  const host = safeDecodeURIComponent(url.host);
  const pathname = safeDecodeURIComponent(url.pathname);

  if (/^[a-zA-Z]$/.test(host)) {
    return `${host.toUpperCase()}:${pathname}`;
  }

  if (/^[a-zA-Z]:$/.test(host)) {
    return `${host[0].toUpperCase()}:${pathname}`;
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
 * 校验导出/渲染的图片 src 白名单：仅允许 http:/https:/lifemanager-file: 或安全 base64 图片数据。
 */
export const isSafeImageSrc = (rawSrc?: string | null): boolean => {
  const trimmed = String(rawSrc ?? '').trim();
  if (!trimmed) return false;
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
  return `file:///${encodePathSegments(filePath)}`;
};

export const localMediaSourceToFilePath = (source?: string | null) => {
  const value = String(source || '').trim();
  if (!value) return null;
  if (isBundledAppAssetUrl(value)) return null;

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
