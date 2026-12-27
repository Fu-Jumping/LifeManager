import fs from 'node:fs/promises';
import path from 'node:path';
import type { BrowserWindow, Dialog, Shell } from 'electron';
import type { FocusLockExtensionExportResult } from '../../src/shared/focusLockTypes';

export interface ExportFocusLockExtensionDeps {
  dialog: Pick<Dialog, 'showOpenDialog'>;
  shell: Pick<Shell, 'openPath'>;
  getParentWindow?: () => BrowserWindow | null;
  resourcesPath?: string;
  appRootPath?: string;
}

const EXTENSION_REQUIRED_FILES = [
  'manifest.json',
  'background.js',
  'ruleBuilder.js',
  'blocked.html',
  'blocked.css',
  'blocked.js',
  'popup.html',
  'popup.css',
  'popup.js',
] as const;

const INSTALL_GUIDE_TEXT = [
  'LifeManager 专注守卫（浏览器伴侣小插件）安装与配对指南',
  '================================================',
  '',
  '第 1 步：请保留本文件夹在当前位置，后续不要随意删除或移动它。',
  '第 2 步：在 Chrome 地址栏打开 chrome://extensions（或在 Edge 打开 edge://extensions）。',
  '第 3 步：打开页面右上角的「开发者模式」开关，点击「加载已解压的扩展程序」，选中本文件夹。',
  '第 4 步：点击浏览器右上角的「LifeManager 专注守卫」图标，粘贴你在 LifeManager 设置页复制的配对码并点击「保存并连接」。',
  '',
  '安全说明：',
  '- 建议在扩展「详情」页面勾选「在无痕模式下启用」，防止无痕窗口绕过拦截。',
  '- 若 LifeManager 主程序退出或意外崩溃，插件会在失联 15 秒后自动清空所有网站拦截规则，绝不会导致断网。',
  '- 本插件仅持有独立的专注只读配对码，无法读取你的笔记、日记或操作你的任务数据。',
  '',
].join('\r\n');

const pathExists = async (target: string): Promise<boolean> => {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
};

export const resolveBundledFocusExtensionDir = async (
  resourcesPath?: string,
  appRootPath?: string,
): Promise<string | null> => {
  const candidates: string[] = [];
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'focus-guard-extension'));
  }
  if (appRootPath) {
    candidates.push(path.join(appRootPath, 'dist-extension', 'focus-guard-chromium'));
    candidates.push(path.join(appRootPath, 'extensions', 'focus-guard-chromium'));
  }

  for (const dir of candidates) {
    if (await pathExists(path.join(dir, 'manifest.json'))) {
      return dir;
    }
  }
  return null;
};

export const exportFocusLockExtensionBundle = async (
  deps: ExportFocusLockExtensionDeps,
): Promise<FocusLockExtensionExportResult> => {
  try {
    const sourceDir = await resolveBundledFocusExtensionDir(deps.resourcesPath, deps.appRootPath);
    if (!sourceDir) {
      return {
        ok: false,
        error: '未找到内置的浏览器伴侣插件资源，请先构建插件或重新安装应用。',
      };
    }

    const parent = deps.getParentWindow?.();
    const dialogOptions = {
      title: '选择导出 LifeManager 浏览器伴侣插件的文件夹',
      properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
    };
    const selection = parent && !parent.isDestroyed()
      ? await deps.dialog.showOpenDialog(parent, dialogOptions)
      : await deps.dialog.showOpenDialog(dialogOptions);

    if (selection.canceled || selection.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }

    const baseDir = selection.filePaths[0]!;
    const targetDir = path.join(baseDir, 'LifeManager-Focus-Guard');
    await fs.mkdir(targetDir, { recursive: true });

    for (const fileName of EXTENSION_REQUIRED_FILES) {
      const srcFile = path.join(sourceDir, fileName);
      if (!(await pathExists(srcFile))) {
        return {
          ok: false,
          error: `插件文件不完整（缺少 ${fileName}），请先执行构建后再导出。`,
        };
      }
      await fs.copyFile(srcFile, path.join(targetDir, fileName));
    }

    await fs.writeFile(
      path.join(targetDir, 'README-安装说明.txt'),
      INSTALL_GUIDE_TEXT,
      'utf8',
    );

    void deps.shell.openPath(targetDir).catch(() => undefined);

    return {
      ok: true,
      exportedDir: targetDir,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : '导出浏览器伴侣插件失败',
    };
  }
};
