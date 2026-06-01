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

const decodeUrlToPath = (urlString: string) => {
  const url = new URL(urlString);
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
    return normalizeSlashes(decodeUrlToPath(value));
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
