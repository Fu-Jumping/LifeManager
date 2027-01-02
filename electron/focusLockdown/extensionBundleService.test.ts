// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => {
  const electronMock = {
    app: { isPackaged: false },
  };
  return {
    ...electronMock,
    default: electronMock,
  };
});

import {
  EXTENSION_REQUIRED_FILES,
  FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME,
  FOCUS_LOCK_EXTENSION_README_NAME,
  exportFocusLockExtensionBundle,
  type ExportFocusLockExtensionDeps,
} from './extensionBundleService';

const makeMockDialog = (filePath: string): ExportFocusLockExtensionDeps['dialog'] => ({
  showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [filePath] })) as unknown as ExportFocusLockExtensionDeps['dialog']['showOpenDialog'],
});

describe('exportFocusLockExtensionBundle', () => {
  const tempRoots: string[] = [];

  const createTempRoot = async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-ext-bundle-test-'));
    tempRoots.push(dir);
    return dir;
  };

  const createMockSourceExtension = async (appRoot: string) => {
    const extDir = path.join(appRoot, 'extensions', 'focus-guard-chromium');
    await fs.mkdir(extDir, { recursive: true });
    for (const fileName of EXTENSION_REQUIRED_FILES) {
      const destPath = path.join(extDir, ...fileName.split('/'));
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.writeFile(destPath, `// ${fileName}`, 'utf8');
    }
    return extDir;
  };

  afterEach(async () => {
    while (tempRoots.length > 0) {
      const dir = tempRoots.pop()!;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('exports required files + README and preserves unrelated files during in-place update', async () => {
    const root = await createTempRoot();
    const appRoot = path.join(root, 'app');
    const outParent = path.join(root, 'out');
    await createMockSourceExtension(appRoot);
    await fs.mkdir(outParent, { recursive: true });

    const openPath = vi.fn(async () => '');
    const firstResult = await exportFocusLockExtensionBundle({
      appRootPath: appRoot,
      isPackaged: false,
      dialog: makeMockDialog(outParent),
      shell: { openPath },
    });

    const expectedDir = path.join(outParent, FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME);
    expect(firstResult).toMatchObject({ ok: true, exportedDir: expectedDir });
    expect(openPath).toHaveBeenCalledWith(expectedDir);
    await expect(fs.readFile(path.join(expectedDir, 'manifest.json'), 'utf8')).resolves.toBe('// manifest.json');
    await expect(fs.readFile(path.join(expectedDir, FOCUS_LOCK_EXTENSION_README_NAME), 'utf8')).resolves.toContain('安装与配对指南');

    // 在导出目录放入用户自定义文件，再原地覆盖更新应保留用户文件并给出提示
    const userNotePath = path.join(expectedDir, 'my-notes.txt');
    await fs.writeFile(userNotePath, 'keep me', 'utf8');

    const secondResult = await exportFocusLockExtensionBundle({
      appRootPath: appRoot,
      isPackaged: false,
      dialog: makeMockDialog(expectedDir),
      shell: { openPath },
    });
    expect(secondResult.ok).toBe(true);
    expect(secondResult.exportedDir).toBe(expectedDir);
    expect(secondResult.preservedEntries).toEqual(['my-notes.txt']);
    await expect(fs.readFile(userNotePath, 'utf8')).resolves.toBe('keep me');
  });

  it('rejects exporting into the bundled source extension directory or overwriting a non-file target collision', async () => {
    const root = await createTempRoot();
    const appRoot = path.join(root, 'app');
    const sourceDir = await createMockSourceExtension(appRoot);
    const openPath = vi.fn(async () => '');

    // 1. 选择内置源码目录本身 -> 必须拒绝，不污染源码目录
    const selfResult = await exportFocusLockExtensionBundle({
      appRootPath: appRoot,
      isPackaged: false,
      dialog: makeMockDialog(sourceDir),
      shell: { openPath },
    });
    expect(selfResult.ok).toBe(false);
    expect(selfResult.error).toContain('内置插件目录');
    expect(openPath).not.toHaveBeenCalled();

    // 2. 目标路径同名位置已有普通文件而非目录 -> 返回清晰错误
    const outParent = path.join(root, 'collision');
    await fs.mkdir(outParent, { recursive: true });
    await fs.writeFile(path.join(outParent, FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME), 'not a dir', 'utf8');

    const fileCollision = await exportFocusLockExtensionBundle({
      appRootPath: appRoot,
      isPackaged: false,
      dialog: makeMockDialog(outParent),
      shell: { openPath },
    });
    expect(fileCollision.ok).toBe(false);
    expect(fileCollision.error).toContain('同名文件');

    // 3. 目标目录中 manifest.json 被同名子目录占据 -> 在写入任何文件前拒绝
    const dirCollisionTarget = path.join(root, 'dir-collision', FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME);
    await fs.mkdir(path.join(dirCollisionTarget, 'manifest.json'), { recursive: true });
    const innerCollision = await exportFocusLockExtensionBundle({
      appRootPath: appRoot,
      isPackaged: false,
      dialog: makeMockDialog(dirCollisionTarget),
      shell: { openPath },
    });
    expect(innerCollision.ok).toBe(false);
    expect(innerCollision.error).toContain('manifest.json');

    // 4. sourceDir 下名为 "..foo" 的子目录不得绕过 isSameOrSubPath 检查
    const dotDotSubDir = path.join(sourceDir, '..foo');
    await fs.mkdir(dotDotSubDir, { recursive: true });
    const dotDotResult = await exportFocusLockExtensionBundle({
      appRootPath: appRoot,
      isPackaged: false,
      dialog: makeMockDialog(dotDotSubDir),
      shell: { openPath },
    });
    expect(dotDotResult.ok).toBe(false);
    expect(dotDotResult.error).toContain('内置插件目录');

    // 5. 选择符号链接目录作为导出父目录时，即使子目录尚未创建也必须拒绝写入
    const realSensitive = path.join(root, 'sensitive-target');
    await fs.mkdir(realSensitive, { recursive: true });
    const symlinkDir = path.join(root, 'symlink-out');
    let symlinkCreated = false;
    try {
      await fs.symlink(realSensitive, symlinkDir, process.platform === 'win32' ? 'junction' : 'dir');
      symlinkCreated = true;
    } catch {
      // 无符号链接权限的环境跳过此项
    }
    if (symlinkCreated) {
      const symlinkResult = await exportFocusLockExtensionBundle({
        appRootPath: appRoot,
        isPackaged: false,
        dialog: makeMockDialog(symlinkDir),
        shell: { openPath },
      });
      expect(symlinkResult.ok).toBe(false);
      expect(symlinkResult.error).toContain('符号链接');
    }

    // 6. shell.openPath 同步抛出异常不得把已成功导出的结果误判为失败
    const syncThrowOut = path.join(root, 'sync-throw-out');
    await fs.mkdir(syncThrowOut, { recursive: true });
    const syncThrowResult = await exportFocusLockExtensionBundle({
      appRootPath: appRoot,
      isPackaged: false,
      dialog: makeMockDialog(syncThrowOut),
      shell: {
        openPath: () => {
          throw new Error('shell open failed synchronously');
        },
      },
    });
    expect(syncThrowResult.ok).toBe(true);
    expect(syncThrowResult.exportedDir).toBe(path.join(syncThrowOut, FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME));
  });

  it('exports all manifest-referenced files including icons from real repo extension and rejects symlinked icons dir', async () => {
    const root = await createTempRoot();
    const outParent = path.join(root, 'real-out');
    await fs.mkdir(outParent, { recursive: true });
    const repoRoot = path.resolve(__dirname, '../..');
    const openPath = vi.fn(async () => '');

    const result = await exportFocusLockExtensionBundle({
      appRootPath: repoRoot,
      isPackaged: false,
      dialog: makeMockDialog(outParent),
      shell: { openPath },
    });

    expect(result.ok).toBe(true);
    const exportedDir = result.exportedDir!;
    const manifestRaw = await fs.readFile(path.join(exportedDir, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw) as {
      background?: { service_worker?: string };
      action?: { default_popup?: string; default_icon?: Record<string, string> };
      icons?: Record<string, string>;
      web_accessible_resources?: Array<{ resources?: string[] }>;
    };

    const referencedFiles = new Set<string>();
    if (manifest.background?.service_worker) referencedFiles.add(manifest.background.service_worker);
    if (manifest.action?.default_popup) referencedFiles.add(manifest.action.default_popup);
    for (const iconPath of Object.values(manifest.icons ?? {})) referencedFiles.add(iconPath);
    for (const iconPath of Object.values(manifest.action?.default_icon ?? {})) referencedFiles.add(iconPath);
    for (const entry of manifest.web_accessible_resources ?? []) {
      for (const resPath of entry.resources ?? []) referencedFiles.add(resPath);
    }

    expect(referencedFiles.size).toBeGreaterThanOrEqual(9);
    for (const rel of referencedFiles) {
      const stat = await fs.stat(path.join(exportedDir, ...rel.split('/')));
      expect(stat.isFile()).toBe(true);
      expect(stat.size).toBeGreaterThan(0);
    }

    // 原地更新不得误报受管 icons 目录，但 icons/ 内的自定义文件应被保留并提示
    const extraIconPath = path.join(exportedDir, 'icons', 'custom-extra.png');
    await fs.writeFile(extraIconPath, 'custom', 'utf8');
    const updateRes = await exportFocusLockExtensionBundle({
      appRootPath: repoRoot,
      isPackaged: false,
      dialog: makeMockDialog(exportedDir),
      shell: { openPath },
    });
    expect(updateRes.ok).toBe(true);
    expect(updateRes.preservedEntries).toEqual(['icons/custom-extra.png']);

    // icons 子目录若为符号链接则必须拒绝写入
    const symTarget = path.join(root, 'sym-icons-target');
    const symExportDir = path.join(root, 'sym-icons-parent', FOCUS_LOCK_EXTENSION_EXPORT_DIR_NAME);
    await fs.mkdir(symTarget, { recursive: true });
    await fs.mkdir(symExportDir, { recursive: true });
    let symlinkCreated = false;
    try {
      await fs.symlink(symTarget, path.join(symExportDir, 'icons'), process.platform === 'win32' ? 'junction' : 'dir');
      symlinkCreated = true;
    } catch {
      // 无符号链接权限的环境跳过
    }
    if (symlinkCreated) {
      const symRes = await exportFocusLockExtensionBundle({
        appRootPath: repoRoot,
        isPackaged: false,
        dialog: makeMockDialog(symExportDir),
        shell: { openPath },
      });
      expect(symRes.ok).toBe(false);
      expect(symRes.error).toContain('符号链接');
    }
  });
});
