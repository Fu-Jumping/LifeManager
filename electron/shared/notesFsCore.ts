import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFileSafe } from '../external/atomicFile';

export interface FileNode {
  key: string;
  title: string;
  isLeaf: boolean;
  children?: FileNode[];
  type: 'file' | 'directory';
  mtimeMs?: number;
}

export interface NoteSearchResult {
  path: string;
  title: string;
  relativePath: string;
  matchType: 'title' | 'content';
  excerpt: string;
}

export interface NoteMetaEntry {
  tags: string[];
  starred?: boolean;
}

export interface NotesLibraryMeta {
  version: 1;
  docs: Record<string, NoteMetaEntry>;
}

export type NotesErrorCode =
  | 'INVALID_PATH'
  | 'NOTE_TARGET_MISSING'
  | 'NOTE_TARGET_NOT_FILE'
  | 'TARGET_PARENT_MISSING'
  | 'TARGET_PARENT_NOT_DIRECTORY'
  | 'TARGET_ALREADY_EXISTS'
  | 'INVALID_MOVE_TARGET'
  | 'EXPORT_VIEW_TIMEOUT'
  | 'EXPORT_VIEW_FAILED'
  | 'EXPORT_WINDOW_UNAVAILABLE'
  | 'INVALID_EXPORT_TARGET'
  | 'NOTES_UNKNOWN_ERROR';

export type NotesError = Error & { code?: NotesErrorCode };

export const NOTES_META_DIR = '.lifemanager';
export const NOTES_META_FILE = 'note-meta.json';

export const createNotesError = (code: NotesErrorCode, message: string): NotesError => {
  const error = new Error(message) as NotesError;
  error.code = code;
  return error;
};

export const isMarkdownFileName = (name: string): boolean => {
  return name.toLowerCase().endsWith('.md');
};

const isRelativePathOutside = (relativePath: string): boolean =>
  relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath);

const isPathWithinRoot = (targetPath: string, rootPath: string): boolean => {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(targetPath);
  const relativePath = path.relative(resolvedRoot, resolvedTarget);
  return relativePath === '' || !isRelativePathOutside(relativePath);
};

const isCaseInsensitivePlatform = () =>
  process.platform === 'win32' || process.platform === 'darwin';

const isSameResolvedPath = (leftPath: string, rightPath: string): boolean => {
  const resolvedLeft = path.resolve(leftPath);
  const resolvedRight = path.resolve(rightPath);
  return isCaseInsensitivePlatform()
    ? resolvedLeft.toLowerCase() === resolvedRight.toLowerCase()
    : resolvedLeft === resolvedRight;
};

const isCaseOnlyRename = (sourcePath: string, targetPath: string): boolean => {
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    return false;
  }
  const resolvedSource = path.resolve(sourcePath);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedSource !== resolvedTarget && resolvedSource.toLowerCase() === resolvedTarget.toLowerCase();
};

const isNestedPath = (candidatePath: string, parentPath: string): boolean => {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedParent = path.resolve(parentPath);
  const relativePath = path.relative(resolvedParent, resolvedCandidate);
  return relativePath !== '' && !isRelativePathOutside(relativePath);
};

const WINDOWS_ILLEGAL_NAME_RE = /[<>:"|?*]/;
const WINDOWS_RESERVED_DEVICE_STEM_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const hasControlCharacter = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
};

export const validateNoteSegmentName = (segment: string): string => {
  if (typeof segment !== 'string') {
    throw createNotesError('INVALID_PATH', '无效的文件或文件夹名称');
  }
  const trimmed = segment.trim();
  const deviceStem = trimmed.split('.')[0].trim();
  if (
    !trimmed ||
    segment.includes('/') ||
    segment.includes('\\') ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.startsWith('.') ||
    /[. ]$/.test(segment) ||
    WINDOWS_ILLEGAL_NAME_RE.test(segment) ||
    WINDOWS_RESERVED_DEVICE_STEM_RE.test(deviceStem) ||
    hasControlCharacter(segment)
  ) {
    throw createNotesError('INVALID_PATH', '名称不能包含非法字符、保留设备名、末尾空格/点号或以点号开头');
  }
  return segment;
};

export const assertNotRootOrInternalNotePath = (
  resolvedPath: string,
  rootPath: string,
  options?: { allowRoot?: boolean },
): void => {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(resolvedPath);
  const relativePath = path.relative(resolvedRoot, resolvedTarget);
  if (relativePath === '') {
    if (!options?.allowRoot) {
      throw createNotesError('INVALID_PATH', '不能直接操作笔记根目录');
    }
    return;
  }
  if (isRelativePathOutside(relativePath)) {
    throw createNotesError('INVALID_PATH', 'Path is outside notes root');
  }
  const segments = relativePath.split(path.sep);
  if (segments.some((seg) => seg.startsWith('.'))) {
    throw createNotesError('INVALID_PATH', '不能访问或修改笔记内部系统目录');
  }
};

const findDeepestExistingAncestorSync = (targetPath: string): string | null => {
  let cursor = path.resolve(targetPath);
  while (true) {
    if (fsSync.existsSync(cursor)) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return null;
    }
    cursor = parent;
  }
};

export const resolvePathInRoot = (inputPath: string, rootPath: string): string => {
  const resolvedRoot = path.resolve(rootPath);
  const candidate = path.isAbsolute(inputPath)
    ? path.resolve(inputPath)
    : path.resolve(resolvedRoot, inputPath);

  if (!isPathWithinRoot(candidate, resolvedRoot)) {
    throw createNotesError('INVALID_PATH', 'Path is outside notes root');
  }

  if (fsSync.existsSync(resolvedRoot)) {
    const realRoot = fsSync.realpathSync(resolvedRoot);
    const deepestAncestor = findDeepestExistingAncestorSync(candidate);
    if (deepestAncestor) {
      const realAncestor = fsSync.realpathSync(deepestAncestor);
      if (!isPathWithinRoot(realAncestor, realRoot)) {
        throw createNotesError('INVALID_PATH', 'Path is outside notes root');
      }
    }
  }

  return candidate;
};

export const resolveAndValidateTargetPath = (rawTargetPath: string, rootPath: string): string => {
  if (typeof rawTargetPath !== 'string' || !rawTargetPath.trim()) {
    throw createNotesError('INVALID_PATH', '名称不能为空');
  }
  if (rawTargetPath.endsWith('/') || rawTargetPath.endsWith('\\')) {
    throw createNotesError('INVALID_PATH', '名称不能以路径分隔符结尾');
  }
  const lastRawSegment = rawTargetPath.split(/[\\/]/).pop() ?? '';
  if (!lastRawSegment.trim()) {
    throw createNotesError('INVALID_PATH', '名称不能为空');
  }

  const resolvedRoot = path.resolve(rootPath);
  const safeTargetPath = resolvePathInRoot(rawTargetPath, resolvedRoot);
  const relativePath = path.relative(resolvedRoot, safeTargetPath);
  if (!relativePath) {
    throw createNotesError('INVALID_PATH', '名称不能为空');
  }

  for (const segment of relativePath.split(path.sep)) {
    validateNoteSegmentName(segment);
  }

  return safeTargetPath;
};

export const pathExists = async (targetPath: string): Promise<boolean> => {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

const getNotesMetaPath = (root: string): string =>
  path.join(root, NOTES_META_DIR, NOTES_META_FILE);

export const normalizeNotesMeta = (value: unknown): NotesLibraryMeta => {
  const meta = (value && typeof value === 'object' ? value : {}) as Partial<NotesLibraryMeta>;
  const docs: Record<string, NoteMetaEntry> = {};
  const dedupKeyToActual = new Map<string, string>();
  const caseInsensitive = isCaseInsensitivePlatform();
  for (const [rawKey, entry] of Object.entries(meta.docs ?? {})) {
    if (!entry || typeof entry !== 'object') continue;
    const tags = Array.isArray((entry as NoteMetaEntry).tags)
      ? (entry as NoteMetaEntry).tags
          .filter((tag): tag is string => typeof tag === 'string')
          .map((tag) => tag.trim())
          .filter(Boolean)
          .slice(0, 20)
      : [];
    const starred = (entry as NoteMetaEntry).starred === true;
    if (tags.length === 0 && !starred) continue;
    const dedupKey = caseInsensitive
      ? rawKey.replace(/[\\/]+/g, '/').toLowerCase()
      : rawKey.replace(/[\\/]+/g, '/');
    const existingActualKey = dedupKeyToActual.get(dedupKey);
    if (existingActualKey && existingActualKey !== rawKey) {
      delete docs[existingActualKey];
    }
    dedupKeyToActual.set(dedupKey, rawKey);
    docs[rawKey] = {
      tags,
      ...(starred ? { starred: true } : {}),
    };
  }
  return { version: 1, docs };
};

const toNormalizedMetaKey = (rawKey: string): string => {
  const posix = rawKey.replace(/[\\/]+/g, '/').replace(/^\/+/, '');
  return isCaseInsensitivePlatform() ? posix.toLowerCase() : posix;
};

/**
 * 增量合并笔记元数据：保留未在 patch 中提及的已有条目，更新或删除 patch 中显式指定的条目。
 * 当 patch 中某条目的 tags 为空且 starred 不为 true（或值为 null）时，从结果中移除该条目。
 */
export const mergeNotesMeta = (
  base: NotesLibraryMeta | null | undefined,
  incoming: { version?: 1; docs?: Record<string, NoteMetaEntry | null | undefined> } | null | undefined,
): NotesLibraryMeta => {
  const normalizedBase = normalizeNotesMeta(base);
  const nextDocs: Record<string, NoteMetaEntry> = { ...normalizedBase.docs };
  const keyLookup = new Map<string, string>();
  for (const existingKey of Object.keys(nextDocs)) {
    keyLookup.set(toNormalizedMetaKey(existingKey), existingKey);
  }

  for (const [rawKey, entry] of Object.entries(incoming?.docs ?? {})) {
    const lookupKey = toNormalizedMetaKey(rawKey);
    const prevKey = keyLookup.get(lookupKey);
    if (prevKey && prevKey !== rawKey) {
      delete nextDocs[prevKey];
      keyLookup.delete(lookupKey);
    }

    if (!entry || typeof entry !== 'object') {
      delete nextDocs[rawKey];
      keyLookup.delete(lookupKey);
      continue;
    }

    const tags = Array.isArray(entry.tags)
      ? entry.tags
          .filter((tag): tag is string => typeof tag === 'string')
          .map((tag) => tag.trim())
          .filter(Boolean)
          .slice(0, 20)
      : [];
    const starred = entry.starred === true;
    if (tags.length === 0 && !starred) {
      delete nextDocs[rawKey];
      keyLookup.delete(lookupKey);
      continue;
    }

    nextDocs[rawKey] = {
      tags,
      ...(starred ? { starred: true } : {}),
    };
    keyLookup.set(lookupKey, rawKey);
  }

  return normalizeNotesMeta({ version: 1, docs: nextDocs });
};

const readExistingNotesMeta = async (root: string): Promise<NotesLibraryMeta | null> => {
  try {
    const raw = await fs.readFile(getNotesMetaPath(root), 'utf-8');
    if (typeof raw !== 'string') return null;
    return normalizeNotesMeta(JSON.parse(raw));
  } catch {
    return null;
  }
};

export const readNotesMetaFromRoot = async (root: string): Promise<NotesLibraryMeta> => {
  try {
    const raw = await fs.readFile(getNotesMetaPath(root), 'utf-8');
    if (typeof raw !== 'string') return { version: 1, docs: {} };
    return normalizeNotesMeta(JSON.parse(raw));
  } catch {
    return { version: 1, docs: {} };
  }
};

export const writeNotesMetaToRoot = async (
  root: string,
  meta: NotesLibraryMeta,
): Promise<void> => {
  await atomicWriteFileSafe(
    getNotesMetaPath(root),
    JSON.stringify(normalizeNotesMeta(meta), null, 2),
  );
};

export const writeMergedNotesMetaToRoot = async (
  root: string,
  patch: { version?: 1; docs?: Record<string, NoteMetaEntry | null | undefined> },
): Promise<NotesLibraryMeta> => {
  const existing = await readExistingNotesMeta(root);
  const merged = mergeNotesMeta(existing, patch);
  await atomicWriteFileSafe(getNotesMetaPath(root), JSON.stringify(merged, null, 2));
  return merged;
};

const isConfirmedMissingFsError = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

const isConfirmedMissingNoteInRoot = async (root: string, relKey: string): Promise<boolean> => {
  const segments = relKey.split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0) return true;
  if (segments.some((seg) => seg === '.' || seg === '..' || seg.startsWith('.'))) {
    return true;
  }
  const absPath = path.resolve(root, ...segments);
  if (!isPathWithinRoot(absPath, root)) {
    return true;
  }
  const statFn = typeof fs.lstat === 'function'
    ? fs.lstat.bind(fs)
    : typeof fs.stat === 'function'
      ? fs.stat.bind(fs)
      : null;
  if (!statFn) {
    return false;
  }
  try {
    const stat = await statFn(absPath);
    if (!stat || typeof stat !== 'object') {
      return false;
    }
    return false;
  } catch (error) {
    return isConfirmedMissingFsError(error);
  }
};

const collectFileRelKeysFromTree = (root: string, nodes: readonly FileNode[], out: Set<string>): void => {
  for (const node of nodes) {
    if (node.type === 'file') {
      out.add(toNormalizedMetaKey(path.relative(root, node.key)));
    } else if (Array.isArray(node.children)) {
      collectFileRelKeysFromTree(root, node.children, out);
    }
  }
};

/**
 * 在根目录完整扫描后，温和清理已确认在磁盘上不存在（ENOENT/ENOTDIR）的孤立元数据条目；
 * 若遇到权限受限、文件被占用或扫描未涵盖深层目录等情况则保留，避免误删。
 */
export const pruneStaleNotesMetaAfterScan = async (
  root: string,
  scannedRelKeys: ReadonlySet<string>,
): Promise<{ prunedKeys: string[] }> => {
  const meta = await readExistingNotesMeta(root);
  if (!meta) return { prunedKeys: [] };

  const entries = Object.entries(meta.docs);
  if (entries.length === 0) return { prunedKeys: [] };

  const prunedKeys: string[] = [];
  const nextDocs: Record<string, NoteMetaEntry> = {};

  for (const [key, entry] of entries) {
    const normalizedKey = toNormalizedMetaKey(key);
    if (scannedRelKeys.has(normalizedKey)) {
      nextDocs[key] = entry;
      continue;
    }
    const confirmedMissing = await isConfirmedMissingNoteInRoot(root, key);
    if (confirmedMissing) {
      prunedKeys.push(key);
    } else {
      nextDocs[key] = entry;
    }
  }

  if (prunedKeys.length > 0) {
    await writeNotesMetaToRoot(root, { version: 1, docs: nextDocs });
  }

  return { prunedKeys };
};

export const migrateNotesMetaOnPathChange = async (
  root: string,
  oldAbsPath: string,
  newAbsPath: string,
): Promise<void> => {
  const meta = await readExistingNotesMeta(root);
  if (!meta) return;

  let changed = false;
  const nextDocs: Record<string, NoteMetaEntry> = {};
  for (const [key, entry] of Object.entries(meta.docs)) {
    const resolvedKey = path.resolve(root, key);
    if (isSameResolvedPath(resolvedKey, oldAbsPath)) {
      nextDocs[path.relative(root, newAbsPath)] = entry;
      changed = true;
    } else if (isNestedPath(resolvedKey, oldAbsPath)) {
      const relocatedAbs = path.join(newAbsPath, path.relative(oldAbsPath, resolvedKey));
      nextDocs[path.relative(root, relocatedAbs)] = entry;
      changed = true;
    } else {
      nextDocs[key] = entry;
    }
  }

  if (changed) {
    await writeNotesMetaToRoot(root, { version: 1, docs: nextDocs });
  }
};

export const cleanupNotesMetaOnDelete = async (
  root: string,
  deletedAbsPath: string,
): Promise<void> => {
  const meta = await readExistingNotesMeta(root);
  if (!meta) return;

  let changed = false;
  const nextDocs: Record<string, NoteMetaEntry> = {};
  for (const [key, entry] of Object.entries(meta.docs)) {
    const resolvedKey = path.resolve(root, key);
    if (isSameResolvedPath(resolvedKey, deletedAbsPath) || isNestedPath(resolvedKey, deletedAbsPath)) {
      changed = true;
      continue;
    }
    nextDocs[key] = entry;
  }

  if (changed) {
    await writeNotesMetaToRoot(root, { version: 1, docs: nextDocs });
  }
};

const getSearchExcerpt = (content: string, matchIndex: number): string => {
  if (!content.trim()) return '空白笔记';

  const lineStart = content.lastIndexOf('\n', matchIndex);
  const lineEnd = content.indexOf('\n', matchIndex);
  const start = lineStart >= 0 ? lineStart + 1 : 0;
  const end = lineEnd >= 0 ? lineEnd : content.length;
  const rawLine = content.slice(start, end).trim();
  const excerptSource = rawLine || content.trim();

  if (excerptSource.length <= 120) {
    return excerptSource;
  }

  const sliceStart = Math.max(0, matchIndex - 36);
  const sliceEnd = Math.min(content.length, matchIndex + 84);
  const snippet = content.slice(sliceStart, sliceEnd).replace(/\s+/g, ' ').trim();
  return `${sliceStart > 0 ? '...' : ''}${snippet}${sliceEnd < content.length ? '...' : ''}`;
};

const SEARCH_TOKEN_SPLIT_REGEX = /[\s,，。、;；:：/|+]+/;

interface ScoredNoteSearchResult extends NoteSearchResult {
  hitScore: number;
}

const tokenizeSearchQuery = (normalizedQuery: string): string[] => {
  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const part of normalizedQuery.split(SEARCH_TOKEN_SPLIT_REGEX)) {
    const token = part.trim();
    if (!token || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }

  return tokens;
};

const SKIPPABLE_FS_CODES = new Set(['ENOENT', 'EACCES', 'EPERM', 'EBUSY', 'EISDIR']);

const isSkippableFsError = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && SKIPPABLE_FS_CODES.has(code);
};

const MAX_NOTES_TREE_DEPTH = 20;
const MAX_SEARCH_FILE_BYTES = 5 * 1024 * 1024;

const normalizeVisitedRealDir = async (dirPath: string): Promise<string> => {
  const realDir = typeof fs.realpath === 'function'
    ? await Promise.resolve(fs.realpath(dirPath)).catch(() => path.resolve(dirPath))
    : path.resolve(dirPath);
  return isCaseInsensitivePlatform() ? realDir.toLowerCase() : realDir;
};

const collectSearchResults = async (
  dirPath: string,
  rootPath: string,
  normalizedQuery: string,
  tokens: readonly string[],
  depth = 0,
  visitedRealDirs: Set<string> = new Set(),
): Promise<ScoredNoteSearchResult[]> => {
  if (depth > MAX_NOTES_TREE_DEPTH) {
    return [];
  }
  const realDirKey = await normalizeVisitedRealDir(dirPath);
  if (visitedRealDirs.has(realDirKey)) {
    return [];
  }
  visitedRealDirs.add(realDirKey);

  let entries;
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch (error) {
    if (isSkippableFsError(error)) {
      console.warn(`[notesFsCore] Skipping unreadable directory during search (${dirPath}):`, error);
      return [];
    }
    throw error;
  }
  entries.sort((left, right) => {
    if (left.isDirectory() && !right.isDirectory()) return -1;
    if (!left.isDirectory() && right.isDirectory()) return 1;
    return left.name.localeCompare(right.name);
  });

  const results: ScoredNoteSearchResult[] = [];
  const requiredTokenHits = tokens.length >= 2
    ? Math.max(2, Math.ceil(tokens.length * 0.6))
    : 0;

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) continue;

    const fullPath = path.join(dirPath, entry.name);

    if (entry.isDirectory()) {
      results.push(...await collectSearchResults(fullPath, rootPath, normalizedQuery, tokens, depth + 1, visitedRealDirs));
      continue;
    }

    if (!entry.isFile() || !isMarkdownFileName(entry.name)) continue;

    const fileStat = typeof fs.stat === 'function'
      ? await Promise.resolve(fs.stat(fullPath)).catch(() => null)
      : null;
    if (typeof fileStat?.size === 'number' && fileStat.size > MAX_SEARCH_FILE_BYTES) {
      console.warn(`[notesFsCore] Skipping oversized file during search (${fullPath}): ${fileStat.size} bytes`);
      continue;
    }

    let content: string;
    try {
      content = await fs.readFile(fullPath, 'utf-8');
    } catch (error) {
      if (isSkippableFsError(error)) {
        console.warn(`[notesFsCore] Skipping unreadable file during search (${fullPath}):`, error);
        continue;
      }
      throw error;
    }
    const normalizedTitle = entry.name.toLowerCase();
    const normalizedContent = content.toLowerCase();
    const titleMatches = normalizedTitle.includes(normalizedQuery);
    const contentMatchIndex = normalizedContent.indexOf(normalizedQuery);

    if (titleMatches || contentMatchIndex >= 0) {
      results.push({
        path: fullPath,
        title: entry.name,
        relativePath: path.relative(rootPath, fullPath),
        matchType: titleMatches ? 'title' : 'content',
        excerpt: getSearchExcerpt(content, Math.max(contentMatchIndex, 0)),
        hitScore: tokens.length >= 2 ? tokens.length + 1 : 1,
      });
      continue;
    }

    if (tokens.length < 2) {
      continue;
    }

    let hitCount = 0;
    let titleTokenMatched = false;
    let earliestContentMatchIndex = -1;

    for (const token of tokens) {
      const inTitle = normalizedTitle.includes(token);
      const tokenContentIndex = normalizedContent.indexOf(token);
      const inContent = tokenContentIndex >= 0;

      if (!inTitle && !inContent) {
        continue;
      }

      hitCount += 1;
      if (inTitle) {
        titleTokenMatched = true;
      }
      if (inContent && (earliestContentMatchIndex < 0 || tokenContentIndex < earliestContentMatchIndex)) {
        earliestContentMatchIndex = tokenContentIndex;
      }
    }

    if (hitCount < tokens.length && hitCount < requiredTokenHits) {
      continue;
    }

    results.push({
      path: fullPath,
      title: entry.name,
      relativePath: path.relative(rootPath, fullPath),
      matchType: titleTokenMatched ? 'title' : 'content',
      excerpt: getSearchExcerpt(content, Math.max(earliestContentMatchIndex, 0)),
      hitScore: hitCount,
    });
  }

  return results;
};

export const searchNotes = async (
  rootPath: string,
  query: string,
  options?: { limit?: number },
): Promise<NoteSearchResult[]> => {
  const trimmedQuery = query.trim().toLowerCase();
  if (!trimmedQuery) {
    return [];
  }

  const limit = Math.max(1, Math.floor(options?.limit ?? 50));
  const tokens = tokenizeSearchQuery(trimmedQuery);
  const results = await collectSearchResults(rootPath, rootPath, trimmedQuery, tokens);

  return results
    .sort((left, right) => {
      if (left.hitScore !== right.hitScore) {
        return right.hitScore - left.hitScore;
      }

      if (left.matchType !== right.matchType) {
        return left.matchType === 'title' ? -1 : 1;
      }

      return left.relativePath.localeCompare(right.relativePath);
    })
    .slice(0, limit)
    .map((item): NoteSearchResult => ({
      path: item.path,
      title: item.title,
      relativePath: item.relativePath,
      matchType: item.matchType,
      excerpt: item.excerpt,
    }));
};

export const buildFileTree = async (
  dirPath: string,
  depth = 0,
  visitedRealDirs: Set<string> = new Set(),
): Promise<FileNode[]> => {
  if (depth > MAX_NOTES_TREE_DEPTH) {
    return [];
  }
  const realDirKey = await normalizeVisitedRealDir(dirPath);
  if (visitedRealDirs.has(realDirKey)) {
    return [];
  }
  visitedRealDirs.add(realDirKey);

  let entries;
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch (error) {
    if (isSkippableFsError(error)) {
      console.warn(`[notesFsCore] Skipping unreadable directory during tree build (${dirPath}):`, error);
      return [];
    }
    throw error;
  }
  entries.sort((left, right) => {
    if (left.isDirectory() && !right.isDirectory()) return -1;
    if (!left.isDirectory() && right.isDirectory()) return 1;
    return left.name.localeCompare(right.name);
  });

  const nodes: FileNode[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) continue;
    if (entry.isFile() && !isMarkdownFileName(entry.name)) continue;
    if (!entry.isDirectory() && !entry.isFile()) continue;

    const fullPath = path.join(dirPath, entry.name);
    let stat: { mtimeMs?: number } | null = null;
    try {
      stat = await fs.stat(fullPath);
    } catch {
      stat = null;
    }
    const node: FileNode = {
      key: fullPath,
      title: entry.name,
      isLeaf: !entry.isDirectory(),
      type: entry.isDirectory() ? 'directory' : 'file',
      mtimeMs: stat?.mtimeMs,
    };

    if (entry.isDirectory()) {
      node.children = await buildFileTree(fullPath, depth + 1, visitedRealDirs);
    }

    nodes.push(node);
  }

  if (depth === 0) {
    try {
      const scannedRelKeys = new Set<string>();
      collectFileRelKeysFromTree(dirPath, nodes, scannedRelKeys);
      await pruneStaleNotesMetaAfterScan(dirPath, scannedRelKeys);
    } catch {
      // Gentle metadata pruning must never fail directory tree scanning.
    }
  }

  return nodes;
};

/**
 * 过滤元数据中已确认在根目录磁盘上不存在（ENOENT/ENOTDIR）的条目，
 * 防止陈旧的 writeMeta 快照在删除/重命名后将已移除路径重新写回 note-meta.json。
 */
export const pruneConfirmedMissingMetaDocs = async (
  root: string,
  meta: NotesLibraryMeta,
): Promise<NotesLibraryMeta> => {
  const normalized = normalizeNotesMeta(meta);
  const nextDocs: Record<string, NoteMetaEntry> = {};
  for (const [key, entry] of Object.entries(normalized.docs)) {
    const missing = await isConfirmedMissingNoteInRoot(root, key);
    if (!missing) {
      nextDocs[key] = entry;
    }
  }
  return { version: 1, docs: nextDocs };
};

export const assertWritableNoteTarget = async (targetPath: string): Promise<void> => {
  let stat;
  try {
    stat = await fs.stat(targetPath);
  } catch {
    throw createNotesError('NOTE_TARGET_MISSING', 'Note target does not exist');
  }

  if (!stat.isFile()) {
    throw createNotesError('NOTE_TARGET_NOT_FILE', 'Note target must be a file');
  }
};

export const assertValidMoveTarget = async (sourcePath: string, targetPath: string): Promise<void> => {
  const sourceStat = await fs.stat(sourcePath);
  const targetParentPath = path.dirname(targetPath);

  let targetParentStat;
  try {
    targetParentStat = await fs.stat(targetParentPath);
  } catch {
    throw createNotesError('TARGET_PARENT_MISSING', 'Move target parent does not exist');
  }

  if (!targetParentStat.isDirectory()) {
    throw createNotesError('TARGET_PARENT_NOT_DIRECTORY', 'Move target parent must be a directory');
  }

  if (
    sourceStat.isDirectory() &&
    ((!isCaseOnlyRename(sourcePath, targetPath) && isSameResolvedPath(sourcePath, targetPath)) ||
      isNestedPath(targetPath, sourcePath))
  ) {
    throw createNotesError('INVALID_MOVE_TARGET', 'Cannot move a directory into itself or its descendant');
  }

  if (!isCaseOnlyRename(sourcePath, targetPath) && (await pathExists(targetPath))) {
    throw createNotesError('TARGET_ALREADY_EXISTS', 'Move target already exists');
  }
};
