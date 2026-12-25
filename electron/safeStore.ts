import fs from 'node:fs';
import path from 'node:path';
import * as electron from 'electron';
import Store from 'electron-store';

export interface SafeStoreOptions {
  projectName?: string;
  name?: string;
  cwd?: string;
}

const sharedStores = new Map<string, Store>();

const getElectronApp = (): typeof electron.app | undefined =>
  electron.app ?? (electron as unknown as { default?: { app?: typeof electron.app } }).default?.app;

const resolveConfigFilePath = (options: SafeStoreOptions): string | null => {
  const electronApp = getElectronApp();
  const defaultCwd =
    typeof electronApp?.getPath === 'function' ? electronApp.getPath('userData') : undefined;

  let resolvedCwd: string | undefined;
  if (options.cwd) {
    if (path.isAbsolute(options.cwd)) {
      resolvedCwd = options.cwd;
    } else if (defaultCwd) {
      resolvedCwd = path.join(defaultCwd, options.cwd);
    }
  } else {
    resolvedCwd = defaultCwd;
  }

  if (!resolvedCwd) {
    return null;
  }

  const configName = options.name || 'config';
  return path.resolve(resolvedCwd, `${configName}.json`);
};

const TRANSIENT_LOCK_ERROR_CODES = new Set(['EBUSY', 'EAGAIN', 'EACCES', 'EPERM']);
const TRANSIENT_RETRY_DELAYS_MS = [25, 50, 100, 150] as const;

const sleepSyncBrief = (delayMs: number): void => {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
  } catch {
    const deadline = Date.now() + delayMs;
    while (Date.now() < deadline) {
      // fallback brief wait when SharedArrayBuffer is unavailable
    }
  }
};

const getErrorCode = (error: unknown): string | undefined => {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
};

const isTransientStoreLockError = (error: unknown): boolean => {
  const code = getErrorCode(error);
  return Boolean(code && TRANSIENT_LOCK_ERROR_CODES.has(code));
};

const isSyntaxErrorLike = (error: unknown): boolean => {
  if (error instanceof SyntaxError) {
    return true;
  }
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { name?: unknown; cause?: unknown };
    if (candidate.name === 'SyntaxError') {
      return true;
    }
    if (candidate.cause && isSyntaxErrorLike(candidate.cause)) {
      return true;
    }
  }
  return false;
};

const isConfigFileMalformedJson = (error: unknown, options: SafeStoreOptions): boolean => {
  if (isSyntaxErrorLike(error)) {
    return true;
  }
  if (isTransientStoreLockError(error)) {
    return false;
  }
  const filePath = resolveConfigFilePath(options);
  if (!filePath || !fs.existsSync(filePath)) {
    return false;
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    JSON.parse(raw);
    return false;
  } catch (readOrParseError) {
    if (isTransientStoreLockError(readOrParseError)) {
      return false;
    }
    return isSyntaxErrorLike(readOrParseError);
  }
};

const tryHardenStoreFilePermissions = (store: Store): void => {
  if (process.platform === 'win32') {
    return;
  }
  const storePath = (store as { path?: unknown }).path;
  if (typeof storePath === 'string' && storePath && fs.existsSync(storePath)) {
    try {
      fs.chmodSync(storePath, 0o600);
    } catch {
      // Best-effort permission tightening.
    }
  }
};

const backupCorruptedConfig = (options: SafeStoreOptions): void => {
  try {
    const filePath = resolveConfigFilePath(options);
    if (filePath && fs.existsSync(filePath)) {
      const baseBackupPath = `${filePath}.corrupt.${Date.now()}`;
      let backupPath = baseBackupPath;
      let suffix = 1;
      while (fs.existsSync(backupPath)) {
        backupPath = `${baseBackupPath}.${suffix}`;
        suffix += 1;
      }
      fs.copyFileSync(filePath, backupPath);
      fs.rmSync(filePath, { force: true });
    }
  } catch {
    // Fallback below handles creating a clean store when direct backup fails.
  }
};

/**
 * 安全构造 electron-store 实例：
 * - 遇到 EBUSY / EAGAIN / EACCES / EPERM 等暂态文件锁时做短时有限退避重试，绝不误删有效配置；
 * - 仅当确认为 JSON 语法损坏（SyntaxError）时才备份并重建配置，避免主进程启动崩溃；
 * - 在 POSIX 环境下收紧文件权限至 0o600。
 */
export const createSafeElectronStore = (options: SafeStoreOptions = { projectName: 'lifemanager' }): Store => {
  let lastError: unknown;
  for (let attempt = 0; attempt <= TRANSIENT_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const store = new Store(options);
      tryHardenStoreFilePermissions(store);
      return store;
    } catch (error) {
      lastError = error;
      if (attempt < TRANSIENT_RETRY_DELAYS_MS.length && isTransientStoreLockError(error)) {
        sleepSyncBrief(TRANSIENT_RETRY_DELAYS_MS[attempt]!);
        continue;
      }
      break;
    }
  }

  if (!isConfigFileMalformedJson(lastError, options)) {
    throw lastError;
  }

  backupCorruptedConfig(options);
  const recovered = new Store({
    ...options,
    clearInvalidConfig: true,
  });
  tryHardenStoreFilePermissions(recovered);
  return recovered;
};

export const getSharedConfigStore = (projectName = 'lifemanager'): Store => {
  const key = path.normalize(projectName);
  const existing = sharedStores.get(key);
  if (existing) {
    return existing;
  }
  const created = createSafeElectronStore({ projectName });
  sharedStores.set(key, created);
  return created;
};

export const resetSharedConfigStoreForTests = (): void => {
  sharedStores.clear();
};
