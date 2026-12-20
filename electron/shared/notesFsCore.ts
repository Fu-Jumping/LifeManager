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

const isSameResolvedPath = (leftPath: string, rightPath: string): boolean => {
  return path.resolve(leftPath) === path.resolve(rightPath);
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
const hasControlCharacter = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) <= 0x1f) {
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
  if (
    !trimmed ||
    segment.includes('/') ||
    segment.includes('\\') ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.startsWith('.') ||
    WINDOWS_ILLEGAL_NAME_RE.test(segment) ||
    hasControlCharacter(segment)
  ) {
    throw createNotesError('INVALID_PATH', '名称不能包含非法字符或以点号开头');
  }
  return segment;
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
  for (const [key, entry] of Object.entries(meta.docs ?? {})) {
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
    docs[key] = {
      tags,
      ...(starred ? { starred: true } : {}),
    };
  }
  return { version: 1, docs };
};

const readExistingNotesMeta = async (root: string): Promise<NotesLibraryMeta | null> => {
  try {
    const raw = await fs.readFile(getNotesMetaPath(root), 'utf-8');
    return normalizeNotesMeta(JSON.parse(raw));
  } catch {
    return null;
  }
};

export const readNotesMetaFromRoot = async (root: string): Promise<NotesLibraryMeta> => {
  try {
    const raw = await fs.readFile(getNotesMetaPath(root), 'utf-8');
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

const collectSearchResults = async (
  dirPath: string,
  rootPath: string,
  normalizedQuery: string,
  tokens: readonly string[],
): Promise<ScoredNoteSearchResult[]> => {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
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
    if (entry.isFile() && !isMarkdownFileName(entry.name)) continue;

    const fullPath = path.join(dirPath, entry.name);

    if (entry.isDirectory()) {
      results.push(...await collectSearchResults(fullPath, rootPath, normalizedQuery, tokens));
      continue;
    }

    const content = await fs.readFile(fullPath, 'utf-8');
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

export const buildFileTree = async (dirPath: string): Promise<FileNode[]> => {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  entries.sort((left, right) => {
    if (left.isDirectory() && !right.isDirectory()) return -1;
    if (!left.isDirectory() && right.isDirectory()) return 1;
    return left.name.localeCompare(right.name);
  });

  const nodes: FileNode[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isFile() && !isMarkdownFileName(entry.name)) continue;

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
      node.children = await buildFileTree(fullPath);
    }

    nodes.push(node);
  }

  return nodes;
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
    (isSameResolvedPath(sourcePath, targetPath) || isNestedPath(targetPath, sourcePath))
  ) {
    throw createNotesError('INVALID_MOVE_TARGET', 'Cannot move a directory into itself or its descendant');
  }

  if (!isCaseOnlyRename(sourcePath, targetPath) && (await pathExists(targetPath))) {
    throw createNotesError('TARGET_ALREADY_EXISTS', 'Move target already exists');
  }
};
