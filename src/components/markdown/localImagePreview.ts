import { ensureLocalMediaAuthorized } from '../../services/mediaAuthorization';
import { isSafeImageSrc, resolveLocalMediaDisplayUrl } from '../../utils/urlUtils';

/**
 * 统一的 Markdown 图片预览解析器（N-09）：
 * 在 MDXEditor/LazyImage 创建 Image() 加载前预先完成本地路径授权并转换展示 URL，
 * 避免 Electron webSecurity: true 下 file:// 被拦截缓存成损坏图标。
 */
export const createLocalImagePreviewHandler = () => async (src: string): Promise<string> => {
  const trimmed = src.trim();
  if (!trimmed) return '';
  try {
    await ensureLocalMediaAuthorized([trimmed]);
  } catch {
    // 授权失败时仍尝试常规 URL 校验，避免中断整篇文档渲染。
  }
  const resolved = resolveLocalMediaDisplayUrl(trimmed);
  return isSafeImageSrc(resolved) ? resolved : '';
};

export const localImagePreviewHandler = createLocalImagePreviewHandler();
