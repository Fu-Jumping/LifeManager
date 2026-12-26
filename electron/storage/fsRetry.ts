import fs from 'node:fs';

const RETRYABLE_FS_LOCK_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const FS_LOCK_RETRY_DELAYS_MS = [25, 50, 100, 150, 200] as const;

const sleepSyncMs = (delayMs: number): void => {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
  } catch {
    const deadline = Date.now() + delayMs;
    while (Date.now() < deadline) {
      // Fallback only when Atomics.wait is unavailable.
    }
  }
};

export const runFsOpWithTransientRetrySync = (op: () => void): void => {
  for (let attempt = 0; attempt <= FS_LOCK_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      op();
      return;
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code ?? '')
          : '';
      if (attempt < FS_LOCK_RETRY_DELAYS_MS.length && RETRYABLE_FS_LOCK_CODES.has(code)) {
        sleepSyncMs(FS_LOCK_RETRY_DELAYS_MS[attempt]!);
        continue;
      }
      throw error;
    }
  }
};

export const rmSyncWithTransientRetry = (targetPath: string): void => {
  runFsOpWithTransientRetrySync(() => {
    fs.rmSync(targetPath, { force: true });
  });
  if (fs.existsSync(targetPath)) {
    throw new Error(`无法清理文件，目标仍存在：${targetPath}`);
  }
};

export const removeSqliteSidecarsWithRetrySync = (sqlitePath: string): void => {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecarPath = `${sqlitePath}${suffix}`;
    if (!fs.existsSync(sidecarPath)) {
      continue;
    }
    rmSyncWithTransientRetry(sidecarPath);
  }
};
