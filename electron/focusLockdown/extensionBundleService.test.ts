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
      await fs.writeFile(path.join(extDir, fileName), `// ${fileName}`, 'utf8');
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
  });
});
