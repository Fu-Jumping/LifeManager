import { ensureLocalMediaAuthorized } from '../../services/mediaAuthorization';
import {
  isSafeImageSrc,
  localMediaSourceToFilePath,
  resolveLocalMediaDisplayUrl,
  type LocalMediaResolveOptions,
} from '../../utils/urlUtils';

const failedAuthAttempts = new Map<string, number>();

const normalizeRelativeBackslashes = (rawSrc: string): string => {
  const trimmed = rawSrc.trim();
  if (!trimmed) return '';
  if (/^(?:https?:|data:|blob:|lifemanager-file:|file:|mailto:|#)/i.test(trimmed)) {
    return trimmed;
  }
  return trimmed.replace(/\\/g, '/').replace(/ /g, '%20');
};

/**
 * 统一的 Markdown 图片预览解析器（N-09 / T10-08 / MD-08）：
 * 在 MDXEditor/LazyImage 创建 Image() 加载前预先完成本地路径解析、授权并转换展示 URL，
 * 避免 Electron webSecurity: true 下 file:// 被拦截缓存成损坏图标，同时支持笔记内相对路径图片、
 * Windows 反斜杠与授权失败后的自动重试（不永久卡在 BROKEN_IMG_URI）。
 */
export const createLocalImagePreviewHandler = (
  getResolveOptions?: () => LocalMediaResolveOptions | undefined,
) => async (src: string): Promise<string> => {
  const normalized = normalizeRelativeBackslashes(src);
  if (!normalized) return '';
  const resolveOptions = getResolveOptions?.();
  const resolved = resolveLocalMediaDisplayUrl(normalized, resolveOptions);
  if (!isSafeImageSrc(resolved)) {
    return '';
  }
  const resolvedFilePath = localMediaSourceToFilePath(normalized, resolveOptions);
  if (resolvedFilePath) {
    try {
      await ensureLocalMediaAuthorized([resolvedFilePath]);
      const hadFailure = failedAuthAttempts.get(resolvedFilePath) ?? 0;
      if (hadFailure > 0) {
        failedAuthAttempts.delete(resolvedFilePath);
        const sep = resolved.includes('?') ? '&' : '?';
        return `${resolved}${sep}lm_retry=${hadFailure}`;
      }
    } catch {
      const nextAttempt = (failedAuthAttempts.get(resolvedFilePath) ?? 0) + 1;
      failedAuthAttempts.set(resolvedFilePath, nextAttempt);
      // 授权失败时仍返回已校验的安全展示 URL，避免中断整篇文档渲染。
    }
  }
  return resolved;
};

export const localImagePreviewHandler = createLocalImagePreviewHandler();
