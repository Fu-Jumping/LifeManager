import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atomicWriteFileSafe } from './external/atomicFile';
import { isSensitiveMediaPath, isUncOrNetworkPath } from './mediaAccess';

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
  if (parsed.ext && parsed.ext.toLowerCase() === '.png') {
    return filePath;
  }
  const stem = parsed.ext ? parsed.name : parsed.base;
  const baseCandidate = path.join(parsed.dir, `${stem}.png`);
  if (!fs.existsSync(baseCandidate)) {
    return baseCandidate;
  }
  for (let index = 2; index <= MAX_IMAGE_COLLISION_ATTEMPTS; index += 1) {
    const suffixedCandidate = path.join(parsed.dir, `${stem} (${index}).png`);
    if (!fs.existsSync(suffixedCandidate)) {
      return suffixedCandidate;
    }
  }
  throw new Error('目标目录同名导出图片过多，请清理目录或更换文件名后重试');
};

export const normalizeImageExportDir = (
  defaultPath: string,
  options?: { treatAsDirectory?: boolean },
) => {
  if (typeof defaultPath !== 'string' || !defaultPath.trim()) {
    return '';
  }
  const trimmed = defaultPath.trim();
  if (trimmed.includes('\0') || isUncOrNetworkPath(trimmed)) {
    return '';
  }
  if (/^[a-zA-Z]:$/.test(trimmed)) {
    return `${trimmed}\\`;
  }
  if (!path.isAbsolute(trimmed)) {
    return '';
  }
  const hasTrailingSeparator = /[\\/]+$/.test(trimmed);
  let dir = path.resolve(trimmed);
  if (options?.treatAsDirectory || hasTrailingSeparator) {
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

const DATA_URL_PNG_BASE64_PREFIX_RE = /^data:image\/png;base64,/i;
const STRICT_BASE64_PAYLOAD_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const PNG_MAGIC_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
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

const decodeValidatedPngDataUrl = (data: string): Buffer => {
  if (typeof data !== 'string') {
    throw new Error('导出图片数据无效或已超过画布尺寸上限');
  }
  if (data.length > MAX_SAVE_IMAGE_BASE64_LENGTH) {
    throw new Error('导出图片数据过大，无法保存');
  }
  if (!DATA_URL_PNG_BASE64_PREFIX_RE.test(data)) {
    throw new Error('导出图片数据无效，仅支持 PNG 格式');
  }
  const base64Data = data.replace(DATA_URL_PNG_BASE64_PREFIX_RE, '').replace(/\s+/g, '');
  if (!base64Data) {
    throw new Error('导出图片数据为空');
  }
  if (base64Data.length % 4 !== 0 || !STRICT_BASE64_PAYLOAD_RE.test(base64Data)) {
    throw new Error('导出图片数据编码无效');
  }
  const buffer = Buffer.from(base64Data, 'base64');
  if (
    buffer.byteLength < PNG_MAGIC_BYTES.byteLength ||
    !buffer.subarray(0, PNG_MAGIC_BYTES.byteLength).equals(PNG_MAGIC_BYTES)
  ) {
    throw new Error('导出图片数据不是有效的 PNG 图像');
  }
  return buffer;
};

export const writeBase64ImageFile = async (filePath: string, data: string) => {
  const buffer = decodeValidatedPngDataUrl(data);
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

const mapSaveImageWriteError = (
  error: unknown,
  fallbackTargetPath = '',
): { errorCode: string; errorMessage: string } => {
  const err = error as (NodeJS.ErrnoException & { targetFilePath?: string }) | null;
  const errorCode = typeof err?.code === 'string' && err.code ? err.code : 'SAVE_IMAGE_FAILED';
  const targetPath = typeof err?.targetFilePath === 'string' ? err.targetFilePath : fallbackTargetPath;

  if (
    errorCode === 'ENAMETOOLONG' ||
    (errorCode === 'ENOENT' && process.platform === 'win32' && targetPath.length > 240)
  ) {
    return {
      errorCode,
      errorMessage: '保存路径过长，请换一个浅层目录或缩短文件名',
    };
  }
  if (errorCode === 'EACCES' || errorCode === 'EPERM' || errorCode === 'EROFS') {
    return {
      errorCode,
      errorMessage: '导出路径没有写入权限，请重新设置后重试',
    };
  }
  if (errorCode === 'ENOSPC') {
    return {
      errorCode,
      errorMessage: '目标磁盘空间不足，请更换导出路径后重试',
    };
  }
  if (errorCode === 'ENOENT') {
    return {
      errorCode,
      errorMessage: '导出路径不存在，请重新设置后重试',
    };
  }
  if (error instanceof Error && error.message.trim()) {
    return {
      errorCode,
      errorMessage: error.message,
    };
  }
  return {
    errorCode,
    errorMessage: '导出图片写入失败，请重新设置导出路径后重试',
  };
};

const writeAvailablePngImageExclusive = async (
  dir: string,
  fileName: string,
  buffer: Buffer,
  maxAttempts = MAX_IMAGE_COLLISION_ATTEMPTS,
): Promise<string> => {
  const parsed = sanitizeExportFileName(fileName);
  const outputExt = '.png';

  for (let index = 1; index <= maxAttempts; index += 1) {
    const suffix = index === 1 ? '' : ` (${index})`;
    const candidate = path.join(dir, `${parsed.name}${suffix}${outputExt}`);

    let handle: fs.promises.FileHandle;
    try {
      handle = await fs.promises.open(candidate, 'wx');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === 'EEXIST') {
        continue;
      }
      throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
        targetFilePath: candidate,
      });
    }

    try {
      await handle.writeFile(buffer);
      await handle.datasync?.().catch(() => undefined);
      await handle.close();
      return candidate;
    } catch (writeError) {
      await handle.close().catch(() => undefined);
      await fs.promises.unlink(candidate).catch(() => undefined);
      throw Object.assign(writeError instanceof Error ? writeError : new Error(String(writeError)), {
        targetFilePath: candidate,
      });
    }
  }

  throw new Error('目标目录同名导出图片过多，请清理目录或更换文件名后重试');
};

let saveImageQueue: Promise<unknown> = Promise.resolve();

const enqueueSaveImage = <T>(task: () => Promise<T>): Promise<T> => {
  const next = saveImageQueue.catch(() => undefined).then(() => task());
  saveImageQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
};

const isWithinDirectory = (candidateDir: string, rootDir: string): boolean => {
  const pathImpl = process.platform === 'win32' ? path.win32 : path.posix;
  const resolvedRoot = pathImpl.resolve(rootDir);
  const resolvedCandidate = pathImpl.resolve(candidateDir);
  const normRoot = process.platform === 'win32' || process.platform === 'darwin'
    ? resolvedRoot.toLowerCase()
    : resolvedRoot;
  const normCandidate = process.platform === 'win32' || process.platform === 'darwin'
    ? resolvedCandidate.toLowerCase()
    : resolvedCandidate;
  const rel = pathImpl.relative(normRoot, normCandidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${pathImpl.sep}`) && !pathImpl.isAbsolute(rel));
};

const safeRealpathSync = (targetPath: string): string | null => {
  try {
    const resolved = fs.realpathSync(targetPath);
    return typeof resolved === 'string' && resolved.length > 0 ? resolved : null;
  } catch {
    return null;
  }
};

export const isBlockedExportDirectory = (
  candidateDir: string,
  userDataDir?: string,
): boolean => {
  if (!candidateDir || candidateDir.includes('\0') || isUncOrNetworkPath(candidateDir)) {
    return true;
  }
  if (typeof userDataDir === 'string' && userDataDir.trim().length > 0) {
    if (isWithinDirectory(candidateDir, userDataDir)) {
      return true;
    }
    const realUserDataDir = safeRealpathSync(userDataDir);
    if (realUserDataDir && isWithinDirectory(candidateDir, realUserDataDir)) {
      return true;
    }
    const realCandidateDir = safeRealpathSync(candidateDir);
    if (
      realCandidateDir
      && (isWithinDirectory(realCandidateDir, userDataDir)
        || (realUserDataDir !== null && isWithinDirectory(realCandidateDir, realUserDataDir)))
    ) {
      return true;
    }
  }
  if (process.platform !== 'win32') {
    const tmpRoot = os.tmpdir();
    if (isWithinDirectory(candidateDir, tmpRoot)) {
      return false;
    }
    const realTmpRoot = safeRealpathSync(tmpRoot);
    if (realTmpRoot && isWithinDirectory(candidateDir, realTmpRoot)) {
      return false;
    }
  }
  return isSensitiveMediaPath(candidateDir, {
    userDataDir,
    allowUserDataMediaSubdir: false,
  });
};

export const saveImageToDefaultPath = ({
  data,
  fileName,
  defaultPath,
  userDataDir,
}: {
  data: string;
  fileName: string;
  defaultPath: string;
  userDataDir?: string;
}): Promise<SaveImageResult> => enqueueSaveImage(async () => {
  const dir = normalizeImageExportDir(defaultPath, { treatAsDirectory: true });
  if (!dir || isBlockedExportDirectory(dir, userDataDir)) {
    const errorMessage = '导出路径必须是有效的绝对文件夹路径，且不能指向系统或应用内部目录，请重新设置后重试';
    return {
      canceled: true,
      success: false,
      error: errorMessage,
      errorCode: 'INVALID_EXPORT_DIR',
      errorMessage,
      normalizedDir: dir && !isBlockedExportDirectory(dir, userDataDir) ? dir : '',
    };
  }

  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(dir);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    const errorCode = typeof err?.code === 'string' && err.code ? err.code : 'STAT_FAILED';
    const errorMessage =
      errorCode === 'ENAMETOOLONG' || (errorCode === 'ENOENT' && process.platform === 'win32' && dir.length > 240)
        ? '保存路径过长，请换一个浅层目录或缩短文件名'
        : errorCode === 'ENOENT'
          ? '导出路径不存在，请重新设置后重试'
          : '导出路径不可访问，请重新设置后重试';
    return {
      canceled: true,
      success: false,
      error: errorMessage,
      errorCode,
      errorMessage,
      normalizedDir: dir,
    };
  }

  if (!stat.isDirectory()) {
    const errorMessage = '导出路径必须是文件夹，请重新设置后重试';
    return {
      canceled: true,
      success: false,
      error: errorMessage,
      errorCode: 'ENOTDIR',
      errorMessage,
      normalizedDir: dir,
    };
  }

  try {
    const realDir = await fs.promises.realpath(dir);
    if (isBlockedExportDirectory(realDir, userDataDir)) {
      const errorMessage = '导出路径指向系统或应用内部目录，已拒绝写入';
      return {
        canceled: true,
        success: false,
        error: errorMessage,
        errorCode: 'INVALID_EXPORT_DIR',
        errorMessage,
        normalizedDir: '',
      };
    }
  } catch {
    const errorMessage = '导出路径不可访问，请重新设置后重试';
    return {
      canceled: true,
      success: false,
      error: errorMessage,
      errorCode: 'STAT_FAILED',
      errorMessage,
      normalizedDir: dir,
    };
  }

  const probePath = path.join(
    dir,
    `.lm-p-${randomBytes(4).toString('hex')}.tmp`,
  );
  try {
    const probeHandle = await fs.promises.open(probePath, 'wx');
    try {
      await probeHandle.close();
    } finally {
      await fs.promises.unlink(probePath).catch(() => undefined);
    }
  } catch (error) {
    const mapped = mapSaveImageWriteError(error, probePath);
    const errorMessage =
      mapped.errorCode === 'EACCES' || mapped.errorCode === 'EPERM' || mapped.errorCode === 'EROFS'
        ? '导出路径不可写，请重新设置后重试'
        : mapped.errorMessage;
    return {
      canceled: true,
      success: false,
      error: errorMessage,
      errorCode: mapped.errorCode,
      errorMessage,
      normalizedDir: dir,
    };
  }

  try {
    const buffer = decodeValidatedPngDataUrl(data);
    const filePath = await writeAvailablePngImageExclusive(dir, fileName, buffer);
    return { canceled: false, filePath, normalizedDir: dir };
  } catch (error) {
    const mapped = mapSaveImageWriteError(error, dir);
    return {
      canceled: true,
      success: false,
      error: mapped.errorMessage,
      errorCode: mapped.errorCode,
      errorMessage: mapped.errorMessage,
      normalizedDir: dir,
    };
  }
});

export const saveImageToDialogPath = ({
  data,
  filePath,
}: {
  data: string;
  filePath: string;
}): Promise<SaveImageResult> => enqueueSaveImage(async () => {
  let normalizedFilePath = '';
  try {
    normalizedFilePath = normalizeSavedImageExtension(filePath);
    await writeBase64ImageFile(normalizedFilePath, data);
    return { canceled: false, filePath: normalizedFilePath };
  } catch (error) {
    const mapped = mapSaveImageWriteError(error, normalizedFilePath || filePath);
    return {
      canceled: true,
      success: false,
      error: mapped.errorMessage,
      errorCode: mapped.errorCode,
      errorMessage: mapped.errorMessage,
    };
  }
});
