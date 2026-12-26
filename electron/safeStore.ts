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

const hardenStoreOnMutation = (store: Store): Store => {
  if (process.platform === 'win32') {
    return store;
  }
  for (const methodName of ['set', 'delete', 'clear'] as const) {
    const original = (store as unknown as Record<string, unknown>)[methodName];
    if (typeof original === 'function') {
      (store as unknown as Record<string, unknown>)[methodName] = function (
        ...args: unknown[]
      ) {
        const result = (original as (...a: unknown[]) => unknown).apply(store, args);
        tryHardenStoreFilePermissions(store);
        return result;
      };
    }
  }
  return store;
};

const MAX_CORRUPT_CONFIG_BACKUPS = 5;

const pruneCorruptConfigBackups = (configFilePath: string, maxKeep = MAX_CORRUPT_CONFIG_BACKUPS): void => {
  try {
    const dir = path.dirname(configFilePath);
    const basePrefix = `${path.basename(configFilePath)}.corrupt.`;
    const entries = fs.readdirSync(dir);
    const candidates: Array<{ filePath: string; name: string; mtimeMs: number }> = [];
    for (const name of entries) {
      if (!name.startsWith(basePrefix)) continue;
      const fullPath = path.join(dir, name);
      try {
        const stat = fs.lstatSync(fullPath);
        if (!stat.isFile() || stat.isSymbolicLink()) continue;
        candidates.push({ filePath: fullPath, name, mtimeMs: stat.mtimeMs });
      } catch {
        // Ignore unreadable backup entry.
      }
    }
    candidates.sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));
    for (const obsolete of candidates.slice(maxKeep)) {
      try {
        fs.rmSync(obsolete.filePath, { force: true });
      } catch {
        // Best-effort pruning.
      }
    }
  } catch {
    // Best-effort pruning.
  }
};

interface CorruptBackupResult {
  backedUp: boolean;
  backupPath?: string;
  error?: unknown;
}

const backupCorruptedConfig = (options: SafeStoreOptions): CorruptBackupResult => {
  const filePath = resolveConfigFilePath(options);
  if (!filePath || !fs.existsSync(filePath)) {
    return { backedUp: true };
  }
  try {
    const baseBackupPath = `${filePath}.corrupt.${Date.now()}`;
    let backupPath = baseBackupPath;
    let suffix = 1;
    while (fs.existsSync(backupPath)) {
      backupPath = `${baseBackupPath}.${suffix}`;
      suffix += 1;
    }
    fs.copyFileSync(filePath, backupPath);
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(backupPath, 0o600);
      } catch {
        // Best-effort permission tightening on backup copy.
      }
    }
    fs.rmSync(filePath, { force: true });
    pruneCorruptConfigBackups(filePath, MAX_CORRUPT_CONFIG_BACKUPS);
    return { backedUp: true, backupPath };
  } catch (error) {
    console.error('[safeStore] Failed to backup corrupted config:', error);
    return { backedUp: false, error };
  }
};

/**
 * 安全构造 electron-store 实例：
 * - 遇到 EBUSY / EAGAIN / EACCES / EPERM 等暂态文件锁时做短时有限退避重试，绝不误删有效配置；
 * - 仅当确认为 JSON 语法损坏（SyntaxError）且备份成功后才重建配置，备份失败绝不静默清空；
 * - 在 POSIX 环境下收紧文件与备份权限至 0o600，并保留最多 5 份最近损坏备份。
 */
export const createSafeElectronStore = (options: SafeStoreOptions = { projectName: 'lifemanager' }): Store => {
  const storeOptions = {
    ...options,
    configFileMode: 0o600,
  } as unknown as SafeStoreOptions;

  let lastError: unknown;
  for (let attempt = 0; attempt <= TRANSIENT_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const store = new Store(storeOptions);
      tryHardenStoreFilePermissions(store);
      return hardenStoreOnMutation(store);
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

  const backupResult = backupCorruptedConfig(options);
  if (!backupResult.backedUp) {
    const backupMessage =
      backupResult.error instanceof Error
        ? backupResult.error.message
        : String(backupResult.error ?? '未知备份错误');
    const parseMessage = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(
      `配置文件已损坏且备份失败，已拒绝清空原配置（备份错误：${backupMessage}；解析错误：${parseMessage}）`,
    );
  }

  const recovered = new Store({
    ...storeOptions,
    clearInvalidConfig: true,
  } as unknown as SafeStoreOptions);
  tryHardenStoreFilePermissions(recovered);
  return hardenStoreOnMutation(recovered);
};

export const getSharedConfigStore = (projectName = 'lifemanager'): Store => {
  const normalized = path.normalize(projectName);
  const key =
    process.platform === 'win32' || process.platform === 'darwin'
      ? normalized.toLowerCase()
      : normalized;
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
