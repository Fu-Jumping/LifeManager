import fs from 'node:fs';
import path from 'node:path';
import Store from 'electron-store';

export interface SafeStoreOptions {
  projectName?: string;
  name?: string;
  cwd?: string;
}

const sharedStores = new Map<string, Store>();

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
    const tempProbe = new Store({
      ...options,
      defaults: {},
      clearInvalidConfig: false,
    });
    const filePath = (tempProbe as { path?: unknown }).path;
    if (typeof filePath === 'string' && filePath && fs.existsSync(filePath)) {
      const backupPath = `${filePath}.corrupt.${Date.now()}`;
      fs.copyFileSync(filePath, backupPath);
      fs.rmSync(filePath, { force: true });
    }
  } catch {
    // Fallback below handles creating a clean store when direct probing fails.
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
