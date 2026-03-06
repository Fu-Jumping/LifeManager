export type MediaSelectResult = {
  canceled: boolean;
  filePaths: string[];
  baseDir: string | null;
};

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);

const trimSlashes = (p: string) => p.replace(/[\\\/]+$/, '');

export function normalizeExportDir(input?: string | null): string | undefined {
  if (typeof input !== 'string') return undefined;
  const raw = input.trim();
  if (!raw) return undefined;

  const cleaned = trimSlashes(raw);
  const m = /(\.[a-zA-Z0-9]+)$/.exec(cleaned);
  if (m) {
    const ext = m[1].toLowerCase();
    if (IMAGE_EXTS.has(ext)) {
      const parent = cleaned.replace(/[\\\/][^\\\/]+$/, '');
      return parent || cleaned;
    }
  }

  return cleaned;
}

export function getSelectedDirFromMediaSelect(res: MediaSelectResult): string | null {
  if (!res || res.canceled) return null;
  if (typeof res.baseDir === 'string' && res.baseDir.trim().length > 0) return trimSlashes(res.baseDir.trim());
  return null;
}

