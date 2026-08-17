import fs from 'node:fs';
import path from 'node:path';

export type SaveImageResult = {
  canceled: boolean;
  filePath?: string;
  error?: string;
  normalizedDir?: string;
};

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);

// ~52MB decoded image; guards the renderer -> main IPC payload size.
export const MAX_SAVE_IMAGE_BASE64_LENGTH = 70 * 1024 * 1024;

export const normalizeSavedImageExtension = (filePath: string) => {
  const parsed = path.parse(filePath);
  if (parsed.ext && parsed.ext.toLowerCase() !== '.png') {
    return path.join(parsed.dir, `${parsed.name}.png`);
  }
  return filePath;
};

export const normalizeImageExportDir = (defaultPath: string) => {
  let dir = path.resolve(defaultPath.trim());
  const ext = path.extname(dir).toLowerCase();
  if (ext && IMAGE_EXTENSIONS.has(ext)) {
    dir = path.dirname(dir);
  }
  return dir;
};

export const writeBase64ImageFile = async (filePath: string, data: string) => {
  const base64Data = data.replace(/^data:image\/\w+;base64,/, '');
  const buffer = Buffer.from(base64Data, 'base64');
  await fs.promises.writeFile(filePath, buffer);
};

async function resolveAvailableImagePath(dir: string, fileName: string) {
  const parsed = path.parse(fileName);
  let index = 1;

  while (true) {
    const suffix = index === 1 ? '' : ` (${index})`;
    const candidate = path.join(dir, `${parsed.name}${suffix}${parsed.ext}`);

    try {
      await fs.promises.access(candidate, fs.constants.F_OK);
      index += 1;
    } catch {
      return candidate;
    }
  }
}

export const saveImageToDefaultPath = async ({
  data,
  fileName,
  defaultPath,
}: {
  data: string;
  fileName: string;
  defaultPath: string;
}): Promise<SaveImageResult> => {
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

  const filePath = await resolveAvailableImagePath(dir, fileName);
  await writeBase64ImageFile(filePath, data);
  return { canceled: false, filePath, normalizedDir: dir };
};
