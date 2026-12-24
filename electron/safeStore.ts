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
 * 安全构造 electron-store 实例：当本地 config.json 损坏时自动备份并重建，避免主进程启动崩溃；
 * 在 POSIX 环境下收紧文件权限至 0o600。
 */
export const createSafeElectronStore = (options: SafeStoreOptions = { projectName: 'lifemanager' }): Store => {
  try {
    const store = new Store(options);
    tryHardenStoreFilePermissions(store);
    return store;
  } catch {
    backupCorruptedConfig(options);
    const recovered = new Store({
      ...options,
      clearInvalidConfig: true,
    });
    tryHardenStoreFilePermissions(recovered);
    return recovered;
  }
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
