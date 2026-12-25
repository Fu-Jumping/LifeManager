export type MediaSelectResult = {
  canceled: boolean;
  filePaths: string[];
  baseDir: string | null;
};

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
const WINDOWS_BARE_DRIVE_PATTERN = /^[a-zA-Z]:$/;
const WINDOWS_DRIVE_ROOT_PATTERN = /^[a-zA-Z]:[\\/]+$/;
const POSIX_ROOT_PATTERN = /^\/+$/;
const WINDOWS_ROOT_FILE_PATTERN = /^[a-zA-Z]:[\\/][^\\/]+$/;
const POSIX_ROOT_FILE_PATTERN = /^\/[^/]+$/;

const trimSlashes = (p: string): string => {
  if (WINDOWS_BARE_DRIVE_PATTERN.test(p) || WINDOWS_DRIVE_ROOT_PATTERN.test(p)) {
    return `${p.slice(0, 2)}\\`;
  }
  if (POSIX_ROOT_PATTERN.test(p)) {
    return '/';
  }
  return p.replace(/[\\/]+$/, '');
};

export function normalizeExportDir(
  input?: string | null,
  options?: { treatAsDirectory?: boolean },
): string | undefined {
  if (typeof input !== 'string') return undefined;
  const raw = input.trim();
  if (!raw) return undefined;

  const hasTrailingSeparator =
    !WINDOWS_DRIVE_ROOT_PATTERN.test(raw) &&
    !POSIX_ROOT_PATTERN.test(raw) &&
    /[\\/]$/.test(raw);
  const cleaned = trimSlashes(raw);

  if (options?.treatAsDirectory || hasTrailingSeparator) {
    return cleaned;
  }

  const m = /(\.[a-zA-Z0-9]+)$/.exec(cleaned);
  if (m) {
    const ext = m[1].toLowerCase();
    if (IMAGE_EXTS.has(ext)) {
      if (WINDOWS_ROOT_FILE_PATTERN.test(cleaned)) {
        return `${cleaned.slice(0, 2)}\\`;
      }
      if (POSIX_ROOT_FILE_PATTERN.test(cleaned)) {
        return '/';
      }
      const parent = cleaned.replace(/[\\/][^\\/]+$/, '');
      return parent ? trimSlashes(parent) : cleaned;
    }
  }

  return cleaned;
}

export function getSelectedDirFromMediaSelect(res: MediaSelectResult): string | null {
  if (!res || res.canceled) return null;
  if (typeof res.baseDir === 'string' && res.baseDir.trim().length > 0) {
    return normalizeExportDir(res.baseDir, { treatAsDirectory: true }) ?? null;
  }
  return null;
}
