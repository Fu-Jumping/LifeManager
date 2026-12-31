import * as electron from 'electron';
import path from 'node:path';
import type { BrowserWindow as ElectronBrowserWindow } from 'electron';

const SAFE_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const AUXILIARY_QUERY_KEYS = ['notes-export', 'focusFloating', 'focusLockOverlay'] as const;
const EXTERNAL_OPEN_DEDUP_WINDOW_MS = 1000;
const EXTERNAL_OPEN_BURST_WINDOW_MS = 2000;
const EXTERNAL_OPEN_MAX_BURST = 5;

export interface WindowNavigationGuardOptions {
  /** 允许在应用窗口内直接导航的源站（例如开发服务器 origin）。 */
  allowedOrigins?: readonly string[];
  /** 允许在应用窗口内直接打开的本地打包页面绝对路径（例如 dist/index.html）。 */
  allowedFilePaths?: readonly string[];
  /** 是否把安全的外部链接转交给系统默认浏览器打开。 */
  allowExternalOpen?: boolean;
  /** 动态校验当前是否允许打开外部链接（例如离屏专注锁定中拦截外链）。 */
  canOpenExternalUrl?: (url: string) => boolean;
  /** 辅助窗口必须保持的查询参数（例如 `{ 'notes-export': '1' }` 或 `{ focusFloating: '1' }`）。 */
  requiredQueryParams?: Readonly<Record<string, string>>;
  /** 主窗口模式下拒绝携带辅助窗口查询参数（如 `?notes-export=1` / `?focusFloating=1`）。 */
  rejectAuxiliaryQueryParams?: boolean;
}

const MAX_EXTERNAL_URL_LENGTH = 4096;

const hasAsciiControlChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
};

export const normalizeAllowedExternalUrl = (rawUrl: string): string | null => {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  if (rawUrl.length === 0 || rawUrl.length > MAX_EXTERNAL_URL_LENGTH || hasAsciiControlChar(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (!SAFE_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
      return null;
    }
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      if (!parsed.hostname || parsed.username || parsed.password) {
        return null;
      }
      return parsed.href;
    }
    if (parsed.protocol === 'mailto:') {
      const recipient = parsed.pathname.trim();
      if (!recipient || recipient.startsWith('-')) {
        return null;
      }
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
};

const normalizeFilePathForCompare = (filePath: string): string => {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved;
};

const extractAuxiliaryQueryParams = (rawUrl: string): Record<string, string> | undefined => {
  if (!rawUrl || rawUrl.includes('\0')) {
    return undefined;
  }
  try {
    const parsed = new URL(rawUrl);
    for (const key of AUXILIARY_QUERY_KEYS) {
      const values = parsed.searchParams.getAll(key);
      if (values.length === 1 && values[0] === '1') {
        return { [key]: '1' };
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
};

const matchesRequiredQueryParams = (
  parsed: URL,
  requiredQueryParams?: Readonly<Record<string, string>>,
  rejectAuxiliaryQueryParams = false,
): boolean => {
  if (!requiredQueryParams) {
    if (!rejectAuxiliaryQueryParams) {
      return true;
    }
    return !AUXILIARY_QUERY_KEYS.some((auxKey) => parsed.searchParams.has(auxKey));
  }
  const entries = Object.entries(requiredQueryParams);
  if (entries.length === 0) {
    if (!rejectAuxiliaryQueryParams) {
      return true;
    }
    return !AUXILIARY_QUERY_KEYS.some((auxKey) => parsed.searchParams.has(auxKey));
  }
  for (const [key, expectedValue] of entries) {
    const values = parsed.searchParams.getAll(key);
    if (values.length !== 1 || values[0] !== expectedValue) {
      return false;
    }
  }
  // 禁止同时携带其他辅助窗口标记参数，防止跨辅助模式切换。
  for (const auxKey of AUXILIARY_QUERY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(requiredQueryParams, auxKey)) {
      if (parsed.searchParams.has(auxKey)) {
        return false;
      }
    }
  }
  return true;
};

export const isAllowedAppNavigation = (
  rawUrl: string,
  allowedOrigins: ReadonlySet<string>,
  allowedFilePaths: ReadonlySet<string>,
  requiredQueryParams?: Readonly<Record<string, string>>,
  rejectAuxiliaryQueryParams = false,
): boolean => {
  if (!rawUrl || rawUrl.includes('\0')) {
    return false;
  }

  try {
    const parsed = new URL(rawUrl);
    if (!matchesRequiredQueryParams(parsed, requiredQueryParams, rejectAuxiliaryQueryParams)) {
      return false;
    }
    if (allowedOrigins.size > 0 && allowedOrigins.has(parsed.origin)) {
      return true;
    }
    if (parsed.protocol === 'file:' && allowedFilePaths.size > 0) {
      // 阻止 file://attacker/C:/.../dist/index.html 这类带主机名的 UNC 绕过。
      if (parsed.hostname) {
        return false;
      }
      let filePath: string;
      try {
        filePath = decodeURIComponent(parsed.pathname);
      } catch {
        return false;
      }
      if (filePath.includes('\0')) {
        return false;
      }
      if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(filePath)) {
        filePath = filePath.slice(1);
      }
      const normalized = normalizeFilePathForCompare(filePath);
      return allowedFilePaths.has(normalized);
    }
    return false;
  } catch {
    return false;
  }
};

const isBlockedSameOriginAppUrl = (
  rawUrl: string,
  allowedOrigins: ReadonlySet<string>,
  requiredQueryParams?: Readonly<Record<string, string>>,
  rejectAuxiliaryQueryParams = false,
): boolean => {
  if (!rawUrl || rawUrl.includes('\0') || allowedOrigins.size === 0) {
    return false;
  }

  try {
    const parsed = new URL(rawUrl);
    if (!allowedOrigins.has(parsed.origin)) {
      return false;
    }
    return !matchesRequiredQueryParams(parsed, requiredQueryParams, rejectAuxiliaryQueryParams);
  } catch {
    return false;
  }
};

export const resolveDefaultAllowedNavigationTargets = (
  options: Pick<WindowNavigationGuardOptions, 'allowedOrigins' | 'allowedFilePaths'> = {},
): {
  allowedOrigins: Set<string>;
  allowedFilePaths: Set<string>;
} => {
  const allowedOrigins = new Set<string>();
  for (const origin of options.allowedOrigins ?? []) {
    try {
      allowedOrigins.add(new URL(origin).origin);
    } catch {
      // 忽略无效 origin 配置
    }
  }
  if (electron.app?.isPackaged !== true && process.env.VITE_DEV_SERVER_URL) {
    try {
      const parsedDev = new URL(process.env.VITE_DEV_SERVER_URL);
      if (parsedDev.protocol === 'http:' || parsedDev.protocol === 'https:') {
        allowedOrigins.add(parsedDev.origin);
      }
    } catch {
      // 忽略无效开发服务器 URL
    }
  }

  const defaultFilePaths: string[] = [];
  if (electron.app?.isPackaged !== true) {
    defaultFilePaths.push(path.resolve('dist/index.html'));
  }
  if (typeof electron.app?.getAppPath === 'function') {
    defaultFilePaths.push(path.resolve(electron.app.getAppPath(), 'dist', 'index.html'));
  }
  const allowedFilePaths = new Set<string>(
    (options.allowedFilePaths ?? defaultFilePaths).map((filePath) =>
      normalizeFilePathForCompare(filePath),
    ),
  );
  return { allowedOrigins, allowedFilePaths };
};

const createExternalOpenRateLimiter = () => {
  const lastOpenedAtByUrl = new Map<string, number>();
  const recentOpenTimestamps: number[] = [];

  return (rawUrl: string, now = Date.now()): boolean => {
    for (const [url, ts] of lastOpenedAtByUrl.entries()) {
      if (now - ts >= EXTERNAL_OPEN_DEDUP_WINDOW_MS) {
        lastOpenedAtByUrl.delete(url);
      }
    }
    while (
      recentOpenTimestamps.length > 0
      && now - recentOpenTimestamps[0]! >= EXTERNAL_OPEN_BURST_WINDOW_MS
    ) {
      recentOpenTimestamps.shift();
    }

    const lastOpenedAt = lastOpenedAtByUrl.get(rawUrl);
    if (lastOpenedAt !== undefined && now - lastOpenedAt < EXTERNAL_OPEN_DEDUP_WINDOW_MS) {
      return false;
    }
    if (recentOpenTimestamps.length >= EXTERNAL_OPEN_MAX_BURST) {
      return false;
    }

    lastOpenedAtByUrl.set(rawUrl, now);
    recentOpenTimestamps.push(now);
    return true;
  };
};

const openExternalSafely = (
  rawUrl: string,
  canOpenExternal: (url: string) => boolean,
): void => {
  const safeUrl = normalizeAllowedExternalUrl(rawUrl);
  if (!safeUrl) {
    return;
  }
  if (!canOpenExternal(safeUrl)) {
    return;
  }
  const openExternal = electron.shell?.openExternal;
  if (typeof openExternal !== 'function') {
    return;
  }
  void openExternal(safeUrl).catch((error) => {
    console.warn('[windowNavigationGuard] Failed to open external URL:', error);
  });
};

/**
 * 为 Electron BrowserWindow 统一挂载弹窗与导航拦截，阻止非应用地址跳转与危险协议拉起。
 */
export const attachWindowNavigationGuards = (
  win: Pick<ElectronBrowserWindow, 'webContents'>,
  options: WindowNavigationGuardOptions = {},
): void => {
  const webContents = win.webContents;
  if (!webContents) {
    return;
  }

  const { allowedOrigins, allowedFilePaths } = resolveDefaultAllowedNavigationTargets(options);
  const allowExternalOpen = options.allowExternalOpen ?? true;
  const rejectAuxiliaryQueryParams = options.rejectAuxiliaryQueryParams === true;
  const canOpenExternal = createExternalOpenRateLimiter();
  let latchedRequiredQueryParams: Readonly<Record<string, string>> | undefined = options.requiredQueryParams;

  const resolveRequiredQueryParams = (): Readonly<Record<string, string>> | undefined => {
    if (latchedRequiredQueryParams) {
      return latchedRequiredQueryParams;
    }
    if (rejectAuxiliaryQueryParams) {
      return undefined;
    }
    const currentUrl = typeof webContents.getURL === 'function' ? webContents.getURL() : '';
    const detected = extractAuxiliaryQueryParams(currentUrl);
    if (detected) {
      latchedRequiredQueryParams = detected;
    }
    return latchedRequiredQueryParams;
  };

  if (typeof webContents.setWindowOpenHandler === 'function') {
    webContents.setWindowOpenHandler(({ url }) => {
      if (
        allowExternalOpen
        && (options.canOpenExternalUrl ? options.canOpenExternalUrl(url) : true)
        && !isBlockedSameOriginAppUrl(
          url,
          allowedOrigins,
          resolveRequiredQueryParams(),
          rejectAuxiliaryQueryParams,
        )
      ) {
        openExternalSafely(url, canOpenExternal);
      }
      return { action: 'deny' };
    });
  }

  if (typeof webContents.on === 'function') {
    webContents.on('did-navigate', (_event: unknown, url?: string) => {
      if (!latchedRequiredQueryParams && !rejectAuxiliaryQueryParams && typeof url === 'string') {
        const detected = extractAuxiliaryQueryParams(url);
        if (detected) {
          latchedRequiredQueryParams = detected;
        }
      }
    });
    const isPermittedNavigation = (url: string): boolean =>
      isAllowedAppNavigation(
        url,
        allowedOrigins,
        allowedFilePaths,
        resolveRequiredQueryParams(),
        rejectAuxiliaryQueryParams,
      );
    webContents.on('will-navigate', (event: { preventDefault: () => void }, url: string) => {
      if (isPermittedNavigation(url)) {
        return;
      }
      event.preventDefault();
      if (
        allowExternalOpen
        && (options.canOpenExternalUrl ? options.canOpenExternalUrl(url) : true)
        && !isBlockedSameOriginAppUrl(
          url,
          allowedOrigins,
          resolveRequiredQueryParams(),
          rejectAuxiliaryQueryParams,
        )
      ) {
        openExternalSafely(url, canOpenExternal);
      }
    });
    webContents.on('will-redirect', (event: { preventDefault: () => void }, url: string) => {
      if (isPermittedNavigation(url)) {
        return;
      }
      event.preventDefault();
    });
    webContents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
  }
};
