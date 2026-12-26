import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSafe } from './external/atomicFile';

export type SaveImageResult = {
  canceled: boolean;
  success?: boolean;
  filePath?: string;
  error?: string;
  errorCode?: string;
  errorMessage?: string;
  normalizedDir?: string;
};

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);

// ~52MB decoded image; guards the renderer -> main IPC payload size.
export const MAX_SAVE_IMAGE_BASE64_LENGTH = 70 * 1024 * 1024;

export const normalizeSavedImageExtension = (filePath: string) => {
  const parsed = path.parse(filePath);
  if (parsed.ext && parsed.ext.toLowerCase() !== '.png') {
    const baseCandidate = path.join(parsed.dir, `${parsed.name}.png`);
    if (!fs.existsSync(baseCandidate)) {
      return baseCandidate;
    }
    for (let index = 1; index <= MAX_IMAGE_COLLISION_ATTEMPTS; index += 1) {
      const suffixedCandidate = path.join(parsed.dir, `${parsed.name}_${index}.png`);
      if (!fs.existsSync(suffixedCandidate)) {
        return suffixedCandidate;
      }
    }
    throw new Error('目标目录同名导出图片过多，请清理目录或更换文件名后重试');
  }
  return filePath;
};

export const normalizeImageExportDir = (defaultPath: string) => {
  if (typeof defaultPath !== 'string' || !defaultPath.trim()) {
    return '';
  }
  const trimmed = defaultPath.trim();
  if (/^[a-zA-Z]:$/.test(trimmed)) {
    return `${trimmed}\\`;
  }
  const hasTrailingSeparator = /[\\/]+$/.test(trimmed);
  let dir = path.resolve(trimmed);
  if (hasTrailingSeparator) {
    return dir;
  }
  try {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
      return dir;
    }
  } catch {
    // Fall back to extension heuristic when stat fails or target does not exist.
  }
  const ext = path.extname(dir).toLowerCase();
  if (ext && IMAGE_EXTENSIONS.has(ext)) {
    dir = path.dirname(dir);
  }
  return dir;
};

const DATA_URL_BASE64_PREFIX_RE = /^data:image\/[a-zA-Z0-9.+-]+;base64,/i;
const WINDOWS_ILLEGAL_FILENAME_CHARS_RE = /[<>:"/\\|?*]/g;
const WINDOWS_RESERVED_DEVICE_STEM_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

const stripControlChars = (value: string): string => {
  let result = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) {
      result += value[i];
    }
  }
  return result;
};

export const sanitizeExportFileName = (fileName: string): { name: string; ext: string } => {
  const rawBase = path.basename(typeof fileName === 'string' ? fileName : '');
  const cleaned = stripControlChars(rawBase)
    .replace(WINDOWS_ILLEGAL_FILENAME_CHARS_RE, '')
    .trim()
    .replace(/[. ]+$/, '');

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return { name: 'image', ext: '.png' };
  }

  const parsed = path.parse(cleaned);
  if (!parsed.ext && parsed.name.startsWith('.') && IMAGE_EXTENSIONS.has(parsed.name.toLowerCase())) {
    return { name: 'image', ext: parsed.name };
  }
  const hasRecognizedImageExt = Boolean(parsed.ext) && IMAGE_EXTENSIONS.has(parsed.ext.toLowerCase());
  const ext = hasRecognizedImageExt ? parsed.ext : '.png';
  const rawName = hasRecognizedImageExt ? parsed.name : cleaned;
  const name = rawName.trim().replace(/[. ]+$/, '');
  if (!name || name === '.' || name === '..') {
    return { name: 'image', ext };
  }
  const deviceStem = name.split('.')[0].trim();
  const safeName = WINDOWS_RESERVED_DEVICE_STEM_RE.test(deviceStem)
    ? `export_${name}`
    : name;
  return { name: safeName, ext };
};

const BASE64_PAYLOAD_RE = /^[A-Za-z0-9+/=\s]+$/;

export const writeBase64ImageFile = async (filePath: string, data: string) => {
  if (typeof data !== 'string') {
    throw new Error('导出图片数据无效或已超过画布尺寸上限');
  }
  if (data.length > MAX_SAVE_IMAGE_BASE64_LENGTH) {
    throw new Error('导出图片数据过大，无法保存');
  }
  if (!DATA_URL_BASE64_PREFIX_RE.test(data)) {
    throw new Error('导出图片数据无效或已超过画布尺寸上限');
  }
  const base64Data = data.replace(DATA_URL_BASE64_PREFIX_RE, '').trim();
  if (!base64Data) {
    throw new Error('导出图片数据为空');
  }
  if (!BASE64_PAYLOAD_RE.test(base64Data)) {
    throw new Error('导出图片数据编码无效');
  }
  const buffer = Buffer.from(base64Data, 'base64');
  if (buffer.byteLength === 0) {
    throw new Error('导出图片解码后为空');
  }
  await atomicWriteFileSafe(filePath, buffer);
};

export const MAX_IMAGE_COLLISION_ATTEMPTS = 10_000;

export async function resolveAvailableImagePath(
  dir: string,
  fileName: string,
  maxAttempts = MAX_IMAGE_COLLISION_ATTEMPTS,
) {
  const parsed = sanitizeExportFileName(fileName);
  const outputExt = '.png';

  for (let index = 1; index <= maxAttempts; index += 1) {
    const suffix = index === 1 ? '' : ` (${index})`;
    const candidate = path.join(dir, `${parsed.name}${suffix}${outputExt}`);

    try {
      await fs.promises.access(candidate, fs.constants.F_OK);
    } catch {
      return candidate;
    }
  }

  throw new Error('目标目录同名导出图片过多，请清理目录或更换文件名后重试');
}

let saveImageQueue: Promise<unknown> = Promise.resolve();

const enqueueSaveImage = <T>(task: () => Promise<T>): Promise<T> => {
  const next = saveImageQueue.catch(() => undefined).then(() => task());
  saveImageQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
};

export const saveImageToDefaultPath = ({
  data,
  fileName,
  defaultPath,
}: {
  data: string;
  fileName: string;
  defaultPath: string;
}): Promise<SaveImageResult> => enqueueSaveImage(async () => {
  const dir = normalizeImageExportDir(defaultPath);

  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(dir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return {
      canceled: true,
      error: code === 'ENOENT' ? '导出路径不存在，请重新设置后重试' : '导出路径不可访问，请重新设置后重试',
      normalizedDir: dir,
    };
  }

  if (!stat.isDirectory()) {
    return { canceled: true, error: '导出路径必须是文件夹，请重新设置后重试', normalizedDir: dir };
  }

  try {
    await fs.promises.access(dir, fs.constants.W_OK);
  } catch {
    return { canceled: true, error: '导出路径不可写，请重新设置后重试', normalizedDir: dir };
  }

  try {
    const filePath = await resolveAvailableImagePath(dir, fileName);
    await writeBase64ImageFile(filePath, data);
    return { canceled: false, filePath, normalizedDir: dir };
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    const errorCode = typeof err?.code === 'string' && err.code ? err.code : 'SAVE_IMAGE_FAILED';
    let errorMessage = '导出图片写入失败，请重新设置导出路径后重试';
    if (errorCode === 'EACCES' || errorCode === 'EPERM' || errorCode === 'EROFS') {
      errorMessage = '导出路径没有写入权限，请重新设置后重试';
    } else if (errorCode === 'ENOSPC') {
      errorMessage = '目标磁盘空间不足，请更换导出路径后重试';
    } else if (errorCode === 'ENOENT') {
      errorMessage = '导出路径不存在，请重新设置后重试';
    } else if (error instanceof Error && error.message.trim()) {
      errorMessage = error.message;
    }

    return {
      canceled: true,
      success: false,
      error: errorMessage,
      errorCode,
      errorMessage,
      normalizedDir: dir,
    };
  }
});
