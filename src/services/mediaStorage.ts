import {
  filePathToCanonicalLifeManagerUrl,
  filePathToLifeManagerFileUrl,
  isEphemeralBlobUrl,
} from '../utils/urlUtils';
import type {
  SaveManagedMediaFileInput,
  SaveManagedMediaFileResult,
} from '../types/electronApi';

/**
 * 托管媒体存储辅助模块（T11-04）。
 *
 * 约定给 Wave 2C 主进程 / Preload 接线的 IPC 签名：
 * `window.electronAPI.saveManagedMediaFile(input: SaveManagedMediaFileInput): Promise<SaveManagedMediaFileResult>`
 */
export type { SaveManagedMediaFileInput, SaveManagedMediaFileResult };

type ElectronManagedMediaBridge = {
  saveManagedMediaFile?: (
    input: SaveManagedMediaFileInput,
  ) => Promise<SaveManagedMediaFileResult | string | null | undefined>;
};

export const MAX_BROWSER_MEAL_IMAGE_INPUT_BYTES = 12 * 1024 * 1024;
export const MAX_BROWSER_MEAL_IMAGE_DATA_URL_LENGTH = 1_500_000;
export const DEFAULT_MEAL_IMAGE_MAX_DIMENSION = 1280;
const DIRECT_RASTER_DATA_URL_BYTES = 512 * 1024;
const ALLOWED_RASTER_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif|bmp);base64,[a-z0-9+/=\s]+$/i;
const JPEG_QUALITIES = [0.82, 0.7, 0.56, 0.42] as const;

const readFileAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('当前环境不支持读取图片文件'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.length > 0) {
        resolve(reader.result);
        return;
      }
      reject(new Error('读取图片内容失败'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('读取图片文件失败'));
    reader.readAsDataURL(file);
  });

const computeScaledDimensions = (
  width: number,
  height: number,
  maxDimension: number,
): { width: number; height: number } => {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: maxDimension, height: maxDimension };
  }
  const longest = Math.max(width, height);
  if (longest <= maxDimension) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

const loadImageElementFromFile = async (file: File): Promise<HTMLImageElement> => {
  if (typeof URL.createObjectURL !== 'function' || typeof Image === 'undefined') {
    throw new Error('当前浏览器环境不支持图片压缩');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('无法解析所选图片'));
      img.src = objectUrl;
    });
  } finally {
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrl);
    }
  }
};

export const compressMealImageFileToJpegDataUrl = async (
  file: File,
  options?: {
    maxDimension?: number;
    maxDataUrlLength?: number;
  },
): Promise<string> => {
  if (file.size > MAX_BROWSER_MEAL_IMAGE_INPUT_BYTES) {
    throw new Error('图片体积过大，请选择 12 MB 以内的图片');
  }
  if (file.type && !file.type.toLowerCase().startsWith('image/')) {
    throw new Error('请选择有效的图片文件');
  }

  const maxDimension = options?.maxDimension ?? DEFAULT_MEAL_IMAGE_MAX_DIMENSION;
  const maxDataUrlLength = options?.maxDataUrlLength ?? MAX_BROWSER_MEAL_IMAGE_DATA_URL_LENGTH;

  // 小于 512 KB 的安全栅格图片直接转 data URL，保留原始清晰度并避免无 canvas 环境下失败
  if (
    file.size <= DIRECT_RASTER_DATA_URL_BYTES
    && file.type.toLowerCase() !== 'image/svg+xml'
    && typeof FileReader !== 'undefined'
  ) {
    const directUrl = await readFileAsDataUrl(file);
    if (ALLOWED_RASTER_DATA_URL_RE.test(directUrl) && directUrl.length <= maxDataUrlLength) {
      return directUrl;
    }
  }

  if (typeof document === 'undefined') {
    throw new Error('当前环境不支持浏览器端图片压缩');
  }

  const canvas = document.createElement('canvas');
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (!ctx) {
    // 降级：若无 2D 画布且原图不超过数据 URL 限制，转安全栅格 data URL；超大则明确拒绝，绝不返回 blob:
    if (file.size <= maxDataUrlLength && file.type.toLowerCase() !== 'image/svg+xml') {
      const directUrl = await readFileAsDataUrl(file);
      if (ALLOWED_RASTER_DATA_URL_RE.test(directUrl) && directUrl.length <= maxDataUrlLength) {
        return directUrl;
      }
    }
    throw new Error('图片过大，当前环境无法压缩，请选择 1 MB 以内的图片');
  }

  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;
  try {
    let sourceWidth = 0;
    let sourceHeight = 0;
    let drawSource: CanvasImageSource;

    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file);
      sourceWidth = bitmap.width;
      sourceHeight = bitmap.height;
      drawSource = bitmap;
    } else {
      imgEl = await loadImageElementFromFile(file);
      sourceWidth = imgEl.naturalWidth || imgEl.width;
      sourceHeight = imgEl.naturalHeight || imgEl.height;
      drawSource = imgEl;
    }

    let currentMaxDim = maxDimension;
    for (let round = 0; round < 3; round += 1) {
      const target = computeScaledDimensions(sourceWidth, sourceHeight, currentMaxDim);
      canvas.width = target.width;
      canvas.height = target.height;
      ctx.clearRect(0, 0, target.width, target.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, target.width, target.height);
      ctx.drawImage(drawSource, 0, 0, target.width, target.height);

      for (const quality of JPEG_QUALITIES) {
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        if (
          dataUrl.startsWith('data:image/jpeg;base64,')
          && !isEphemeralBlobUrl(dataUrl)
          && dataUrl.length <= maxDataUrlLength
        ) {
          return dataUrl;
        }
      }

      currentMaxDim = Math.max(480, Math.round(currentMaxDim * 0.7));
    }

    throw new Error('图片压缩后仍过大，请更换较小的图片');
  } finally {
    bitmap?.close?.();
    if (imgEl) {
      imgEl.src = '';
    }
    canvas.width = 0;
    canvas.height = 0;
  }
};

/**
 * 桌面端餐食图片托管导入：
 * 若主进程已挂载 `saveManagedMediaFile`，则把图片拷贝/缩放进应用托管目录并返回持久 URL；
 * 若尚未挂载，则平稳回退至 `filePathToLifeManagerFileUrl(sourcePath)`。
 */
export const saveManagedMealImage = async (sourcePath: string): Promise<string> => {
  const trimmedPath = String(sourcePath ?? '').trim();
  if (!trimmedPath) {
    throw new Error('无效的图片路径');
  }

  const bridge = (typeof window !== 'undefined'
    ? (window.electronAPI as (ElectronManagedMediaBridge | undefined))
    : undefined);

  if (typeof bridge?.saveManagedMediaFile === 'function') {
    const saved = await bridge.saveManagedMediaFile({
      sourcePath: trimmedPath,
      category: 'diet',
      maxDimension: 1600,
      quality: 0.85,
    });
    if (typeof saved === 'string' && saved.trim() && !isEphemeralBlobUrl(saved)) {
      return saved.startsWith('lifemanager-file://') || saved.startsWith('file://')
        ? saved
        : filePathToCanonicalLifeManagerUrl(saved);
    }
    if (saved && typeof saved === 'object') {
      if (typeof saved.url === 'string' && saved.url.trim() && !isEphemeralBlobUrl(saved.url)) {
        return saved.url;
      }
      if (typeof saved.filePath === 'string' && saved.filePath.trim()) {
        return filePathToCanonicalLifeManagerUrl(saved.filePath);
      }
    }
    throw new Error('保存托管餐食图片失败，返回结果无效');
  }

  return filePathToLifeManagerFileUrl(trimmedPath);
};
