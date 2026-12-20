import * as electron from 'electron';
import path from 'node:path';
import type { BrowserWindow as ElectronBrowserWindow } from 'electron';

const SAFE_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export interface WindowNavigationGuardOptions {
  /** 允许在应用窗口内直接导航的源站（例如开发服务器 origin）。 */
  allowedOrigins?: readonly string[];
  /** 允许在应用窗口内直接打开的本地打包页面绝对路径（例如 dist/index.html）。 */
  allowedFilePaths?: readonly string[];
  /** 是否把安全的外部链接转交给系统默认浏览器打开。 */
  allowExternalOpen?: boolean;
}

const isAllowedExternalUrl = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl);
    return SAFE_EXTERNAL_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
};

const isAllowedAppNavigation = (
  rawUrl: string,
  allowedOrigins: ReadonlySet<string>,
  allowedFilePaths: ReadonlySet<string>,
): boolean => {
  if (!rawUrl) {
    return false;
  }

  try {
    const parsed = new URL(rawUrl);
    if (allowedOrigins.size > 0 && allowedOrigins.has(parsed.origin)) {
      return true;
    }
    if (parsed.protocol === 'file:' && allowedFilePaths.size > 0) {
      let filePath = decodeURIComponent(parsed.pathname);
      if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(filePath)) {
        filePath = filePath.slice(1);
      }
      const normalized = path.resolve(filePath).toLowerCase();
      return allowedFilePaths.has(normalized);
    }
    return false;
  } catch {
    return false;
  }
};

const openExternalSafely = (rawUrl: string): void => {
  if (!isAllowedExternalUrl(rawUrl)) {
    return;
  }
  const openExternal = electron.shell?.openExternal;
  if (typeof openExternal !== 'function') {
    return;
  }
  void openExternal(rawUrl).catch((error) => {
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

  const allowedOrigins = new Set<string>();
  for (const origin of options.allowedOrigins ?? []) {
    try {
      allowedOrigins.add(new URL(origin).origin);
    } catch {
      // 忽略无效 origin 配置
    }
  }
  if (process.env.VITE_DEV_SERVER_URL) {
    try {
      allowedOrigins.add(new URL(process.env.VITE_DEV_SERVER_URL).origin);
    } catch {
      // 忽略无效开发服务器 URL
    }
  }

  const defaultFilePaths = [path.resolve('dist/index.html')];
  if (typeof electron.app?.getAppPath === 'function') {
    defaultFilePaths.push(path.resolve(electron.app.getAppPath(), 'dist', 'index.html'));
  }
  const allowedFilePaths = new Set<string>(
    (options.allowedFilePaths ?? defaultFilePaths).map((filePath) =>
      path.resolve(filePath).toLowerCase(),
    ),
  );
  const allowExternalOpen = options.allowExternalOpen ?? true;

  if (typeof webContents.setWindowOpenHandler === 'function') {
    webContents.setWindowOpenHandler(({ url }) => {
      if (allowExternalOpen) {
        openExternalSafely(url);
      }
      return { action: 'deny' };
    });
  }

  if (typeof webContents.on === 'function') {
    webContents.on('will-navigate', (event, url) => {
      if (isAllowedAppNavigation(url, allowedOrigins, allowedFilePaths)) {
        return;
      }
      event.preventDefault();
      if (allowExternalOpen) {
        openExternalSafely(url);
      }
    });
  }
};
