import fs from 'node:fs';
import path from 'node:path';

export type SaveImageResult = {
  canceled: boolean;
  filePath?: string;
  error?: string;
  normalizedDir?: string;
};

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);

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
      error: code === 'ENOENT' ? '导出路径不存在，请在用户选项中重新设置' : '导出路径不可访问，请在用户选项中重新设置',
      normalizedDir: dir,
    };
  }

  if (!stat.isDirectory()) {
    return { canceled: true, error: '导出路径必须是文件夹，请在用户选项中重新设置', normalizedDir: dir };
  }

  try {
    await fs.promises.access(dir, fs.constants.W_OK);
  } catch {
    return { canceled: true, error: '导出路径不可写，请在用户选项中重新设置', normalizedDir: dir };
  }

  const filePath = await resolveAvailableImagePath(dir, fileName);
  await writeBase64ImageFile(filePath, data);
  return { canceled: false, filePath, normalizedDir: dir };
};
