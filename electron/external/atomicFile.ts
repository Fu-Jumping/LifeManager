import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RETRY_DELAYS_MS = [25, 50, 100, 150, 200, 250, 300] as const;
const warnedWindowsSensitivePaths = new Set<string>();

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const isInsideWindowsRoot = (targetLower: string, rootRaw: string | undefined): boolean => {
  const trimmed = rootRaw?.trim();
  if (!trimmed) {
    return false;
  }
  const resolvedRoot = path.win32.resolve(trimmed).toLowerCase();
  const rel = path.win32.relative(resolvedRoot, targetLower);
  return rel === '' || (rel !== '..' && !rel.startsWith('..\\') && !path.win32.isAbsolute(rel));
};

export const warnIfWindowsSensitivePathOutsideUserRoots = (targetPath: string): void => {
  if (process.platform !== 'win32') {
    return;
  }
  const resolvedTarget = path.win32.resolve(targetPath);
  const normalizedKey = resolvedTarget.toLowerCase();
  const roots = [
    process.env.APPDATA,
    process.env.LOCALAPPDATA,
    process.env.USERPROFILE,
    os.homedir(),
    os.tmpdir(),
  ];
  if (roots.some((root) => isInsideWindowsRoot(normalizedKey, root))) {
    return;
  }
  if (warnedWindowsSensitivePaths.has(normalizedKey)) {
    return;
  }
  warnedWindowsSensitivePaths.add(normalizedKey);
  console.warn(
    `[external-security] Windows NTFS does not enforce POSIX 0o600 permissions; sensitive file is outside user-private roots: ${resolvedTarget}`,
  );
};

export interface AtomicWriteOptions {
  mode?: number;
}

/**
 * 跨平台安全原子写盘：使用短随机临时文件名（`.lm-<hex>.tmp`，避免在长路径下叠加原文件名导致超出路径上限），
 * 写入后执行最佳努力 datasync，在 Windows 遭遇瞬时文件锁（EPERM / EACCES / EBUSY）时退避重试，失败时清理残留临时文件。
 */
const MAX_TEMP_CREATE_ATTEMPTS = 5;

export const atomicWriteFileSafe = async (
  targetPath: string,
  content: string | Buffer,
  options?: AtomicWriteOptions,
): Promise<void> => {
  if (options?.mode === 0o600) {
    warnIfWindowsSensitivePathOutsideUserRoots(targetPath);
  }
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });

  let tempPath: string | null = null;
  let createdTemp = false;

  try {
    if (typeof fs.open === 'function') {
      let openHandle: Awaited<ReturnType<typeof fs.open>> | null = null;
      for (let attempt = 0; attempt < MAX_TEMP_CREATE_ATTEMPTS; attempt += 1) {
        const suffix = randomBytes(6).toString('hex');
        const candidate = path.join(dir, `.lm-${suffix}.tmp`);
        try {
          openHandle = await fs.open(candidate, 'wx', options?.mode);
          tempPath = candidate;
          createdTemp = true;
          break;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException)?.code ?? '';
          if (code === 'EEXIST' && attempt + 1 < MAX_TEMP_CREATE_ATTEMPTS) {
            continue;
          }
          throw error;
        }
      }
      if (!openHandle || !tempPath) {
        throw new Error('Failed to allocate unique temporary file for atomic write.');
      }
      try {
        const buffer = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
        await openHandle.writeFile(buffer);
        await openHandle.datasync?.().catch(() => undefined);
        if (options?.mode !== undefined && process.platform !== 'win32') {
          await openHandle.chmod?.(options.mode).catch(() => undefined);
        }
      } finally {
        await openHandle.close();
      }
    } else {
      for (let attempt = 0; attempt < MAX_TEMP_CREATE_ATTEMPTS; attempt += 1) {
        const suffix = randomBytes(6).toString('hex');
        const candidate = path.join(dir, `.lm-${suffix}.tmp`);
        try {
          if (options?.mode !== undefined) {
            if (typeof content === 'string') {
              await fs.writeFile(candidate, content, {
                encoding: 'utf-8',
                mode: options.mode,
                flag: 'wx',
              });
            } else {
              await fs.writeFile(candidate, content, { mode: options.mode, flag: 'wx' });
            }
          } else if (typeof content === 'string') {
            await fs.writeFile(candidate, content, { encoding: 'utf-8', flag: 'wx' });
          } else {
            await fs.writeFile(candidate, content, { flag: 'wx' });
          }
          tempPath = candidate;
          createdTemp = true;
          break;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException)?.code ?? '';
          if (code === 'EEXIST' && attempt + 1 < MAX_TEMP_CREATE_ATTEMPTS) {
            continue;
          }
          throw error;
        }
      }
      if (!tempPath) {
        throw new Error('Failed to allocate unique temporary file for atomic write.');
      }
      if (options?.mode !== undefined && process.platform !== 'win32' && typeof fs.chmod === 'function') {
        await fs.chmod(tempPath, options.mode).catch(() => undefined);
      }
    }

    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        await fs.rename(tempPath, targetPath);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code ?? '';
        const shouldRetry =
          attempt < RETRY_DELAYS_MS.length && RETRYABLE_RENAME_CODES.has(code);
        if (!shouldRetry) {
          throw error;
        }
        await sleepMs(RETRY_DELAYS_MS[attempt]);
      }
    }
  } catch (error) {
    if (createdTemp && tempPath && typeof fs.rm === 'function') {
      await Promise.resolve(fs.rm(tempPath, { force: true })).catch(() => {});
    }
    throw error;
  }
};
