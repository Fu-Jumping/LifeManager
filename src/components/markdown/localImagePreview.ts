import { ensureLocalMediaAuthorized } from '../../services/mediaAuthorization';
import {
  isSafeImageSrc,
  localMediaSourceToFilePath,
  resolveLocalMediaDisplayUrl,
  type LocalMediaResolveOptions,
} from '../../utils/urlUtils';

/**
 * 统一的 Markdown 图片预览解析器（N-09 / T10-08）：
 * 在 MDXEditor/LazyImage 创建 Image() 加载前预先完成本地路径解析、授权并转换展示 URL，
 * 避免 Electron webSecurity: true 下 file:// 被拦截缓存成损坏图标，同时支持笔记内相对路径图片。
 */
export const createLocalImagePreviewHandler = (
  getResolveOptions?: () => LocalMediaResolveOptions | undefined,
) => async (src: string): Promise<string> => {
  const trimmed = src.trim();
  if (!trimmed) return '';
  const resolveOptions = getResolveOptions?.();
  const resolved = resolveLocalMediaDisplayUrl(trimmed, resolveOptions);
  if (!isSafeImageSrc(resolved)) {
    return '';
  }
  const resolvedFilePath = localMediaSourceToFilePath(trimmed, resolveOptions);
  if (resolvedFilePath) {
    try {
      await ensureLocalMediaAuthorized([resolvedFilePath]);
    } catch {
      // 授权失败时仍返回已校验的安全展示 URL，避免中断整篇文档渲染。
    }
  }
  return resolved;
};

export const localImagePreviewHandler = createLocalImagePreviewHandler();
