import fs from 'node:fs/promises';
import path from 'node:path';
import { getRelativeWithinRoot } from '../../../shared/notesFsCore';

export interface NotesPathSecurityCheckResult {
  ok: true;
}
export type NotesPathSecurityOutcome =
  | NotesPathSecurityCheckResult
  | { ok: false; reason: string };

export const isWithinRealRoot = (
  realTarget: string,
  realRoot: string,
  platform: NodeJS.Platform = process.platform,
): boolean => getRelativeWithinRoot(realTarget, realRoot, platform) !== null;

/**
 * 校验真实目标路径相对 `realRoot` 不越界且不进入任何点号开头的隐藏目录/文件（如 `.lifemanager/`）。
 * 防御根目录内符号链接指向 `.lifemanager/trash` 或 `.lifemanager/undo-snapshots` 的同根越权逃逸。
 */
export const assertRealRelativePathSafe = (
  realRoot: string,
  realTarget: string,
  platform: NodeJS.Platform = process.platform,
): NotesPathSecurityOutcome => {
  const relNative = getRelativeWithinRoot(realTarget, realRoot, platform);
  if (relNative === null) {
    return { ok: false, reason: '检测到符号链接越界，已拒绝访问' };
  }
  if (!relNative) {
    return { ok: true };
  }
  const sep = platform === 'win32' ? path.win32.sep : path.posix.sep;
  const segments = relNative.split(sep).filter(Boolean);
  if (segments.some((seg) => seg === '..' || seg.startsWith('.'))) {
    return { ok: false, reason: '禁止通过符号链接或隐藏段访问以点号开头的内部目录或文件' };
  }
  return { ok: true };
};

/**
 * 沿 `resolvedRoot -> candidatePath` 逐级调用 `fs.lstat`，拒绝路径中任意已存在的符号链接节点。
 */
export const assertNoSymlinkSegments = async (
  resolvedRoot: string,
  candidatePath: string,
  platform: NodeJS.Platform = process.platform,
): Promise<NotesPathSecurityOutcome> => {
  const relNative = getRelativeWithinRoot(candidatePath, resolvedRoot, platform);
  if (relNative === null) {
    return { ok: false, reason: '路径越界：目标不在笔记根目录内' };
  }
  if (!relNative) {
    return { ok: true };
  }
  const sep = platform === 'win32' ? path.win32.sep : path.posix.sep;
  const segments = relNative.split(sep).filter(Boolean);
  let cursor = resolvedRoot;
  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    try {
      const stat = await fs.lstat(cursor);
      if (stat.isSymbolicLink()) {
        return { ok: false, reason: '检测到符号链接路径，出于安全边界已拒绝访问' };
      }
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        break;
      }
      return { ok: false, reason: '无法安全校验目标路径权限，已拒绝访问' };
    }
  }
  return { ok: true };
};
