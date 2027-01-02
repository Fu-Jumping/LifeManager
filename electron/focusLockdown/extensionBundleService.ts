import fs from 'node:fs/promises';
import path from 'node:path';
import * as electron from 'electron';
import type { BrowserWindow, Dialog, Shell } from 'electron';
import type { FocusLockExtensionExportResult } from '../../src/shared/focusLockTypes';
import {
  APP_BRAND_NAME,
  FOCUS_GUARD_BRAND_NAME,
  FOCUS_GUARD_EXPORT_DIR_NAME,
  FOCUS_GUARD_LEGACY_EXPORT_DIR_NAME,
} from '../../src/shared/brand';

export interface ExportFocusLockExtensionDeps {
  dialog: Pick<Dialog, 'showOpenDialog'>;
  shell: Pick<Shell, 'openPath'>;
  getParentWindow?: () => BrowserWindow | null;
  resourcesPath?: string;
  appRootPath?: string;
  isPackaged?: boolean;
}

export const FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME = FOCUS_GUARD_EXPORT_DIR_NAME;
export const FOCUS_LOCK_EXTENSION_LEGACY_EXPORT_DIR_NAME = FOCUS_GUARD_LEGACY_EXPORT_DIR_NAME;
export const FOCUS_LOCK_EXTENSION_README_NAME = 'README-安装说明.txt';

export interface ExportFocusLockExtensionResult extends FocusLockExtensionExportResult {
  /** 目录内存在名单外个人文件或子目录时给出保留提示，绝不静默删除。 */
  warning?: string;
  preservedEntries?: string[];
}

/** 仅允许自动清理明确列出的历史插件文件名（绝不递归删除未知目录或用户文件）。 */
export const KNOWN_LEGACY_EXTENSION_FILES: readonly string[] = [];

export const EXTENSION_REQUIRED_FILES = [
  'manifest.json',
  'background.js',
  'ruleBuilder.js',
  'blocked.html',
  'blocked.css',
  'blocked.js',
  'popup.html',
  'popup.css',
  'popup.js',
  'icons/icon-16.png',
  'icons/icon-32.png',
  'icons/icon-48.png',
  'icons/icon-128.png',
] as const;

const INSTALL_GUIDE_TEXT = [
  `${FOCUS_GUARD_BRAND_NAME}（浏览器伴侣小插件）安装与配对指南`,
  '================================================',
  '',
  '第 1 步：请保留本文件夹在当前位置，后续不要随意删除或移动它。',
  '第 2 步：在 Chrome 地址栏打开 chrome://extensions（或在 Edge 打开 edge://extensions）。',
  '第 3 步：打开页面右上角的「开发者模式」开关，点击「加载已解压的扩展程序」，选中本文件夹。',
  `第 4 步：点击浏览器右上角的「${FOCUS_GUARD_BRAND_NAME}」图标，粘贴你在 ${APP_BRAND_NAME} 设置页复制的配对码并点击「保存并连接」。`,
  '',
  '本地端口说明：',
  `- 插件默认会自动扫描本地回环端口 47831–47835，无需手动配置即可与 ${APP_BRAND_NAME} 桌面端配对。`,
  `- 若本机 47831–47835 这 5 个端口全部被其他软件或系统端口段占用，${APP_BRAND_NAME} 会自动回退到随机本地端口；届时请到 ${APP_BRAND_NAME}「设置 → 专注与提醒 → 专注锁定」查看当前实际端口，填入插件弹窗的「自定义本地端口」输入框后再点「保存并连接」。`,
  '',
  '更新方式：',
  `- 升级版本重新导出时，可直接选中已有的 ${FOCUS_GUARD_EXPORT_DIR_NAME}（或旧版 ${FOCUS_GUARD_LEGACY_EXPORT_DIR_NAME}）文件夹原地覆盖更新（不会嵌套生成子文件夹，仅更新插件自身文件并保留文件夹内的其他个人文件），随后在浏览器扩展页点击该扩展的刷新图标即可生效。`,
  '',
  '安全说明：',
  '- 建议在扩展「详情」页面勾选「在无痕模式下启用」，防止无痕窗口绕过拦截。',
  `- 若 ${APP_BRAND_NAME} 主程序退出或意外崩溃，插件会在失联 45 秒后自动清空所有网站拦截规则，绝不会导致断网。`,
  '- 本插件仅持有独立的专注只读配对码，无法读取你的笔记、日记或操作你的任务数据。',
  '',
].join('\r\n');

const detectIsPackaged = (explicit?: boolean): boolean => {
  if (typeof explicit === 'boolean') {
    return explicit;
  }
  return Boolean(electron.app?.isPackaged);
};

const isExistingFile = async (target: string): Promise<boolean> => {
  try {
    const stat = await fs.stat(target);
    return stat.isFile();
  } catch {
    return false;
  }
};

const listMissingRequiredFiles = async (dir: string): Promise<string[]> => {
  const checks = await Promise.all(
    EXTENSION_REQUIRED_FILES.map(async (fileName) => ({
      fileName,
      exists: await isExistingFile(path.join(dir, fileName)),
    })),
  );
  return checks.filter((item) => !item.exists).map((item) => item.fileName);
};

export const resolveBundledFocusExtensionDir = async (
  resourcesPath?: string,
  appRootPath?: string,
  isPackaged?: boolean,
): Promise<string | null> => {
  const packaged = detectIsPackaged(isPackaged);
  const candidates: string[] = [];

  if (packaged) {
    if (resourcesPath) {
      candidates.push(path.join(resourcesPath, 'focus-guard-extension'));
    }
  } else {
    if (appRootPath) {
      candidates.push(path.join(appRootPath, 'extensions', 'focus-guard-chromium'));
      candidates.push(path.join(appRootPath, 'dist-extension', 'focus-guard-chromium'));
    }
    if (resourcesPath) {
      candidates.push(path.join(resourcesPath, 'focus-guard-extension'));
    }
  }

  for (const dir of candidates) {
    const missing = await listMissingRequiredFiles(dir);
    if (missing.length === 0) {
      return dir;
    }
  }
  return null;
};

const resolveCanonicalComparePath = async (targetPath: string): Promise<string> => {
  const resolved = path.resolve(targetPath);
  const normalizeForPlatform = (value: string): string => (
    process.platform === 'win32' || process.platform === 'darwin'
      ? value.toLowerCase()
      : value
  );
  let cursor = resolved;
  const missingSegments: string[] = [];
  while (true) {
    try {
      const realCursor = await fs.realpath(cursor);
      const joined = missingSegments.length > 0
        ? path.join(realCursor, ...missingSegments.reverse())
        : realCursor;
      return normalizeForPlatform(joined);
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return normalizeForPlatform(resolved);
      }
      missingSegments.push(path.basename(cursor));
      cursor = parent;
    }
  }
};

const isSameOrSubPath = (candidate: string, baseDir: string): boolean => {
  if (candidate === baseDir) return true;
  const rel = path.relative(baseDir, candidate);
  return (
    rel !== ''
    && rel !== '..'
    && !rel.startsWith(`..${path.sep}`)
    && !path.isAbsolute(rel)
  );
};

const assertSafeExportDir = async (targetDir: string): Promise<void> => {
  try {
    const stat = await fs.lstat(targetDir);
    if (stat.isSymbolicLink()) {
      throw new Error('导出目标路径是符号链接，出于安全原因已拒绝写入。');
    }
    if (!stat.isDirectory()) {
      throw new Error('导出目标路径已存在同名文件，请换一个文件夹后再试。');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return;
    }
    throw error;
  }
};

const assertSafeExportFile = async (filePath: string, displayName: string): Promise<void> => {
  try {
    const stat = await fs.lstat(filePath);
    if (stat.isSymbolicLink()) {
      throw new Error(`目标目录中的 ${displayName} 是符号链接，出于安全原因已拒绝覆盖。`);
    }
    if (!stat.isFile()) {
      throw new Error(`目标目录中的 ${displayName} 不是常规文件，无法覆盖写入。`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return;
    }
    throw error;
  }
};

const resolveExportTargetDir = (selectedDir: string): string => {
  const resolvedSelected = path.resolve(selectedDir);
  const selectedBase = path.basename(resolvedSelected).toLowerCase();
  if (
    selectedBase === FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME.toLowerCase()
    || selectedBase === FOCUS_LOCK_EXTENSION_LEGACY_EXPORT_DIR_NAME.toLowerCase()
  ) {
    return resolvedSelected;
  }
  return path.join(resolvedSelected, FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME);
};

export const exportFocusLockExtensionBundle = async (
  deps: ExportFocusLockExtensionDeps,
): Promise<ExportFocusLockExtensionResult> => {
  try {
    const sourceDir = await resolveBundledFocusExtensionDir(
      deps.resourcesPath,
      deps.appRootPath,
      deps.isPackaged,
    );
    if (!sourceDir) {
      return {
        ok: false,
        error: '未找到完整的内置浏览器伴侣插件资源，请先构建插件或重新安装应用。',
      };
    }

    const parent = deps.getParentWindow?.();
    const dialogOptions = {
      title: `选择导出 ${APP_BRAND_NAME} 浏览器伴侣插件的文件夹`,
      properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
    };
    const selection = parent && !parent.isDestroyed()
      ? await deps.dialog.showOpenDialog(parent, dialogOptions)
      : await deps.dialog.showOpenDialog(dialogOptions);

    if (selection.canceled || selection.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }

    // 写入前先校验并读取全量源文件内容，避免后半程缺文件导致目标目录被写坏
    const missingFiles = await listMissingRequiredFiles(sourceDir);
    if (missingFiles.length > 0) {
      return {
        ok: false,
        error: `插件文件不完整（缺少 ${missingFiles.join('、')}），请先执行构建后再导出。`,
      };
    }

    const filePayloads = await Promise.all(
      EXTENSION_REQUIRED_FILES.map(async (fileName) => ({
        fileName,
        content: await fs.readFile(path.join(sourceDir, fileName)),
      })),
    );

    const selectedDir = path.resolve(selection.filePaths[0]!);
    const targetDir = resolveExportTargetDir(selectedDir);
    const [canonicalSourceDir, canonicalTargetDir] = await Promise.all([
      resolveCanonicalComparePath(sourceDir),
      resolveCanonicalComparePath(targetDir),
    ]);
    if (isSameOrSubPath(canonicalTargetDir, canonicalSourceDir)) {
      return {
        ok: false,
        error: '不能直接导出到应用内置插件目录中，请选择其他文件夹。',
      };
    }

    await assertSafeExportDir(selectedDir);
    if (targetDir !== selectedDir) {
      await assertSafeExportDir(targetDir);
    }

    const managedSubDirs = new Set<string>();
    const managedTopLevelDirsLower = new Set<string>();
    for (const fileName of EXTENSION_REQUIRED_FILES) {
      const parts = fileName.split('/');
      if (parts.length > 1) {
        managedTopLevelDirsLower.add(parts[0]!.toLowerCase());
        for (let i = 1; i < parts.length; i += 1) {
          managedSubDirs.add(parts.slice(0, i).join('/'));
        }
      }
    }
    const sortedManagedSubDirs = Array.from(managedSubDirs).sort(
      (a, b) => a.split('/').length - b.split('/').length,
    );
    for (const relDir of sortedManagedSubDirs) {
      await assertSafeExportDir(path.join(targetDir, ...relDir.split('/')));
    }
    await fs.mkdir(targetDir, { recursive: true });
    for (const relDir of sortedManagedSubDirs) {
      await fs.mkdir(path.join(targetDir, ...relDir.split('/')), { recursive: true });
    }

    for (const { fileName } of filePayloads) {
      const destPath = path.join(targetDir, ...fileName.split('/'));
      await assertSafeExportFile(destPath, fileName);
    }
    await assertSafeExportFile(
      path.join(targetDir, FOCUS_LOCK_EXTENSION_README_NAME),
      FOCUS_LOCK_EXTENSION_README_NAME,
    );

    for (const { fileName, content } of filePayloads) {
      const destPath = path.join(targetDir, ...fileName.split('/'));
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.writeFile(destPath, content);
    }

    await fs.writeFile(
      path.join(targetDir, FOCUS_LOCK_EXTENSION_README_NAME),
      INSTALL_GUIDE_TEXT,
      'utf8',
    );

    // 仅清理明确列出的已知历史插件文件；严禁递归删除名单外的用户个人文件或子目录。
    const expectedLowerNames = new Set<string>([
      ...EXTENSION_REQUIRED_FILES.map((name) => name.toLowerCase()),
      FOCUS_LOCK_EXTENSION_README_NAME.toLowerCase(),
    ]);
    const managedSubDirsLower = new Set<string>(
      sortedManagedSubDirs.map((dir) => dir.toLowerCase()),
    );
    const legacyFileLowerNames = new Set<string>(
      KNOWN_LEGACY_EXTENSION_FILES.map((name) => name.toLowerCase()),
    );
    const preservedEntries: string[] = [];
    const scanTargetDir = async (currentDir: string, relPrefix: string): Promise<void> => {
      const existingEntries = await fs.readdir(currentDir, { withFileTypes: true });
      for (const entry of existingEntries) {
        const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        const lowerRelPath = relPath.toLowerCase();
        if (expectedLowerNames.has(lowerRelPath)) {
          continue;
        }
        if (
          entry.isDirectory()
          && ((relPrefix === '' && managedTopLevelDirsLower.has(lowerRelPath))
            || managedSubDirsLower.has(lowerRelPath))
        ) {
          await scanTargetDir(path.join(currentDir, entry.name), relPath);
          continue;
        }
        if (relPrefix === '' && legacyFileLowerNames.has(lowerRelPath) && entry.isFile()) {
          await fs.rm(path.join(currentDir, entry.name), { force: true });
          continue;
        }
        preservedEntries.push(relPath);
      }
    };
    await scanTargetDir(targetDir, '');

    const warning = preservedEntries.length > 0
      ? `已更新插件文件，并保留了文件夹内的 ${preservedEntries.length} 个其他条目（未删除）：${preservedEntries.join('、')}`
      : undefined;

    void Promise.resolve().then(() => deps.shell.openPath(targetDir)).catch(() => undefined);

    return {
      ok: true,
      exportedDir: targetDir,
      ...(warning ? { warning, preservedEntries } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : '导出浏览器伴侣插件失败',
    };
  }
};
