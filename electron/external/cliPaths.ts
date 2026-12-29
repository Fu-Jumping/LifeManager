import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_WALK_DEPTH = 8;

const isLifeManagerPackageDir = (dir: string): boolean => {
  const pkgPath = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return false;
  }
  try {
    const raw = fs.readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw) as { name?: unknown };
    return parsed?.name === 'lifemanager';
  } catch {
    return false;
  }
};

const resolveUnpackedAsarDirIfPresent = (dir: string): string | null => {
  const normalized = dir.replace(/\\/g, '/');
  if (!/\/app\.asar$/i.test(normalized)) {
    return null;
  }
  const unpackedDir = dir.replace(/app\.asar$/i, 'app.asar.unpacked');
  if (fs.existsSync(path.join(unpackedDir, 'bin', 'lm.mjs'))) {
    return unpackedDir;
  }
  return null;
};

/**
 * 基于当前模块真实位置向上定位 LifeManager 根目录或解包目录（绝不依赖 process.cwd()）。
 */
export const resolvePackageRoot = (fromMetaUrl: string = import.meta.url): string => {
  const moduleDir = path.dirname(fileURLToPath(fromMetaUrl));
  let current = moduleDir;
  let fallbackBinRoot: string | null = null;

  for (let depth = 0; depth < MAX_WALK_DEPTH; depth += 1) {
    // Electron 主进程内 fs.existsSync('.../app.asar/bin/lm.mjs') 会因 asar 补丁返回 true；
    // 命中 app.asar 时必须优先检查同级 app.asar.unpacked/bin/lm.mjs，确保外部 Node 可直接启动 CLI。
    const unpackedAsarDir = resolveUnpackedAsarDirIfPresent(current);
    if (unpackedAsarDir) {
      return unpackedAsarDir;
    }
    if (
      /\/app\.asar(?:\.unpacked)?$/i.test(current.replace(/\\/g, '/'))
      && fs.existsSync(path.join(current, 'bin', 'lm.mjs'))
    ) {
      return current;
    }
    if (isLifeManagerPackageDir(current)) {
      return current;
    }
    if (!fallbackBinRoot && fs.existsSync(path.join(current, 'bin', 'lm.mjs'))) {
      fallbackBinRoot = current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  if (fallbackBinRoot) {
    return fallbackBinRoot;
  }
  return path.resolve(moduleDir, '..');
};

/**
 * 返回纯 Node CLI 入口脚本 bin/lm.mjs 的绝对路径（绝不依赖 process.cwd()）。
 */
export const resolveCliEntryPath = (fromMetaUrl: string = import.meta.url): string =>
  path.join(resolvePackageRoot(fromMetaUrl), 'bin', 'lm.mjs');

/**
 * 当运行于已打包的 app.asar.unpacked 目录时，解析同级主程序可执行文件路径。
 */
export const resolvePackagedAppExecutable = (packageRoot: string): string | null => {
  const normalized = packageRoot.replace(/\\/g, '/');
  if (!/\/app\.asar(?:\.unpacked)?(?:\/|$)/i.test(normalized)) {
    return null;
  }

  const candidates =
    process.platform === 'win32'
      ? [
          path.resolve(packageRoot, '..', '..', 'Qingzhu.exe'),
          path.resolve(packageRoot, '..', '..', '青竹.exe'),
          path.resolve(packageRoot, '..', '..', 'LifeManager.exe'),
        ]
      : process.platform === 'darwin'
        ? [
            path.resolve(packageRoot, '..', '..', 'MacOS', '青竹'),
            path.resolve(packageRoot, '..', '..', 'MacOS', 'Qingzhu'),
            path.resolve(packageRoot, '..', '..', 'MacOS', 'LifeManager'),
          ]
        : [
            path.resolve(packageRoot, '..', '..', 'qingzhu'),
            path.resolve(packageRoot, '..', '..', 'lifemanager'),
          ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
};
