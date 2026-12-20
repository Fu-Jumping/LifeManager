import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RETRY_DELAYS_MS = [25, 50, 100] as const;

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 跨平台安全原子写盘：使用 PID + 时间戳 + 随机后缀临时文件避免同毫秒冲突，
 * 在 Windows 遭遇瞬时文件锁（EPERM / EACCES / EBUSY）时退避重试，失败时清理残留临时文件。
 */
export const atomicWriteFileSafe = async (
  targetPath: string,
  content: string | Buffer,
): Promise<void> => {
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const suffix = randomBytes(4).toString('hex');
  const tempPath = `${targetPath}.${process.pid}.${Date.now()}.${suffix}.tmp`;

  try {
    if (typeof content === 'string') {
      await fs.writeFile(tempPath, content, 'utf-8');
    } else {
      await fs.writeFile(tempPath, content);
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
    await fs.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
};
