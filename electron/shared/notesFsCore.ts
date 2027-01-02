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
  | 'NOTE_EXTERNAL_CONFLICT'
  | 'META_UNREADABLE'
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
export const NOTES_CONFLICTS_DIR = '.conflicts';

export const createNotesError = (code: NotesErrorCode, message: string): NotesError => {
  const error = new Error(message) as NotesError;
  error.code = code;
  return error;
};

export const isMarkdownFileName = (name: string): boolean => {
  return name.toLowerCase().endsWith('.md');
};

export const isRelativePathOutside = (relativePath: string): boolean =>
  relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath);

const isCaseInsensitivePlatform = (platform: NodeJS.Platform = process.platform) =>
  platform === 'win32' || platform === 'darwin';

export const getRelativeWithinRoot = (
  candidatePath: string,
  rootPath: string,
  platform: NodeJS.Platform = process.platform,
): string | null => {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const resolvedCandidate = pathImpl.resolve(candidatePath);
  const resolvedRoot = pathImpl.resolve(rootPath);
  if (isCaseInsensitivePlatform(platform)) {
    const rootPrefix = pathImpl.parse(resolvedRoot).root;
    const candidatePrefix = pathImpl.parse(resolvedCandidate).root;
    if (rootPrefix.toLowerCase() !== candidatePrefix.toLowerCase()) {
      return null;
    }
    const rootSegments = resolvedRoot.slice(rootPrefix.length).split(pathImpl.sep).filter(Boolean);
    const candidateSegments = resolvedCandidate
      .slice(candidatePrefix.length)
      .split(pathImpl.sep)
      .filter(Boolean);
    if (candidateSegments.length < rootSegments.length) {
      return null;
    }
    for (let i = 0; i < rootSegments.length; i += 1) {
      if (candidateSegments[i]!.toLowerCase() !== rootSegments[i]!.toLowerCase()) {
        return null;
      }
    }
    return candidateSegments.slice(rootSegments.length).join(pathImpl.sep);
  }
  const relativePath = pathImpl.relative(resolvedRoot, resolvedCandidate);
  if (
    relativePath === '..'
    || relativePath.startsWith(`..${pathImpl.sep}`)
    || pathImpl.isAbsolute(relativePath)
  ) {
    return null;
  }
  return relativePath;
};

const isPathWithinRoot = (targetPath: string, rootPath: string): boolean =>
  getRelativeWithinRoot(targetPath, rootPath) !== null;

const isSameResolvedPath = (leftPath: string, rightPath: string): boolean => {
  const resolvedLeft = path.resolve(leftPath);
  const resolvedRight = path.resolve(rightPath);
  return isCaseInsensitivePlatform()
    ? resolvedLeft.toLowerCase() === resolvedRight.toLowerCase()
    : resolvedLeft === resolvedRight;
};

export const isCaseOnlyRename = (sourcePath: string, targetPath: string): boolean => {
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    return false;
  }
  const resolvedSource = path.resolve(sourcePath);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedSource !== resolvedTarget && resolvedSource.toLowerCase() === resolvedTarget.toLowerCase();
};

const getRelativeIfNested = (candidatePath: string, parentPath: string): string | null => {
  const relativePath = getRelativeWithinRoot(candidatePath, parentPath);
  return relativePath !== null && relativePath !== '' ? relativePath : null;
};

const isNestedPath = (candidatePath: string, parentPath: string): boolean =>
  getRelativeIfNested(candidatePath, parentPath) !== null;

const WINDOWS_ILLEGAL_NAME_RE = /[<>:"|?*]/;
const WINDOWS_RESERVED_DEVICE_STEM_RE =
  /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i;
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
  if (segment.length > 255) {
    throw createNotesError('INVALID_PATH', '名称长度不能超过 255 个字符');
  }
  if (process.platform !== 'win32' && Buffer.byteLength(segment, 'utf8') > 255) {
    throw createNotesError('INVALID_PATH', '名称 UTF-8 字节长度不能超过 255 字节');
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
  options?: { allowRoot?: boolean; allowConflictBackup?: boolean },
): void => {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(resolvedPath);
  const relativePath = getRelativeWithinRoot(resolvedTarget, resolvedRoot);
  if (relativePath === null) {
    throw createNotesError('INVALID_PATH', 'Path is outside notes root');
  }
  if (relativePath === '') {
    if (!options?.allowRoot) {
      throw createNotesError('INVALID_PATH', '不能直接操作笔记根目录');
    }
    return;
  }
  const segments = relativePath.split(path.sep);
  if (segments.some((seg) => seg.startsWith('.'))) {
    if (
      options?.allowConflictBackup === true
      && segments.length === 2
      && segments[0] === NOTES_CONFLICTS_DIR
      && isMarkdownFileName(segments[1]!)
      && !segments[1]!.startsWith('.')
    ) {
      try {
        const lstat = typeof fsSync.lstatSync === 'function'
          ? fsSync.lstatSync(resolvedTarget)
          : fsSync.statSync(resolvedTarget);
        if (!lstat.isSymbolicLink?.() && lstat.isFile()) {
          return;
        }
      } catch {
        // Fall through to throw INVALID_PATH
      }
    }
    throw createNotesError('INVALID_PATH', '不能访问或修改笔记内部系统目录');
  }
};

const lstatSyncOrNull = (targetPath: string): fsSync.Stats | null => {
  try {
    if (typeof fsSync.lstatSync === 'function') {
      return fsSync.lstatSync(targetPath);
    }
    return fsSync.statSync(targetPath);
  } catch {
    return null;
  }
};

export const assertNoSymlinkSegmentsInRootSync = (
  candidatePath: string,
  rootPath: string,
): void => {
  if (typeof fsSync.lstatSync !== 'function') {
    return;
  }
  const resolvedRoot = path.resolve(rootPath);
  const resolvedCandidate = path.resolve(candidatePath);
  const relativePath = getRelativeWithinRoot(resolvedCandidate, resolvedRoot);
  if (relativePath === null) {
    throw createNotesError('INVALID_PATH', 'Path is outside notes root');
  }
  if (!relativePath) {
    return;
  }
  let cursor = resolvedRoot;
  for (const segment of relativePath.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, segment);
    let stat: fsSync.Stats;
    try {
      stat = fsSync.lstatSync(cursor);
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        break;
      }
      throw createNotesError('INVALID_PATH', '无法安全校验目标路径权限，已拒绝访问');
    }
    if (stat.isSymbolicLink()) {
      throw createNotesError('INVALID_PATH', '检测到符号链接路径，已拒绝访问');
    }
  }
};

const findDeepestExistingAncestorSync = (targetPath: string): string | null => {
  let cursor = path.resolve(targetPath);
  while (true) {
    if (lstatSyncOrNull(cursor) !== null) {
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

  if (lstatSyncOrNull(resolvedRoot) !== null) {
    assertNoSymlinkSegmentsInRootSync(candidate, resolvedRoot);
    const realRoot = fsSync.realpathSync(resolvedRoot);
    const deepestAncestor = findDeepestExistingAncestorSync(candidate);
    if (deepestAncestor) {
      const ancestorStat = lstatSyncOrNull(deepestAncestor);
      if (ancestorStat?.isSymbolicLink()) {
        throw createNotesError('INVALID_PATH', '检测到符号链接路径，已拒绝访问');
      }
      const realAncestor = fsSync.realpathSync(deepestAncestor);
      if (!isPathWithinRoot(realAncestor, realRoot)) {
        throw createNotesError('INVALID_PATH', 'Path is outside notes root');
      }
      const lexicalRel = getRelativeWithinRoot(candidate, resolvedRoot) ?? '';
      const lexicalHasHiddenSegment =
        lexicalRel !== '' && lexicalRel.split(path.sep).some((seg) => seg.startsWith('.'));
      if (!lexicalHasHiddenSegment) {
        const realRel = getRelativeWithinRoot(realAncestor, realRoot) ?? '';
        if (realRel !== '' && realRel.split(path.sep).some((seg) => seg.startsWith('.'))) {
          throw createNotesError('INVALID_PATH', '不能访问或修改笔记内部系统目录');
        }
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
  const relativePath = getRelativeWithinRoot(safeTargetPath, resolvedRoot);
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

export const stripUtf8Bom = (text: string): string => text.replace(/^\uFEFF/, '');

export const decodeUtfTextBuffer = (raw: Buffer | string): string => {
  if (typeof raw === 'string') {
    return stripUtf8Bom(raw);
  }
  if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
    return stripUtf8Bom(raw.subarray(2).toString('utf16le'));
  }
  if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
    const body = Buffer.from(raw.subarray(2));
    const evenLen = body.length - (body.length % 2);
    if (evenLen >= 2) {
      body.subarray(0, evenLen).swap16();
    }
    return stripUtf8Bom(body.subarray(0, evenLen).toString('utf16le'));
  }
  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
    return stripUtf8Bom(raw.subarray(3).toString('utf-8'));
  }
  return stripUtf8Bom(raw.toString('utf-8'));
};

const dedupeNormalizedTags = (rawTags: unknown): string[] => {
  if (!Array.isArray(rawTags)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of rawTags) {
    if (typeof item !== 'string') continue;
    const tag = item.trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
    if (result.length >= 20) break;
  }
  return result;
};

const DANGEROUS_META_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

export const normalizeNotesMeta = (value: unknown): NotesLibraryMeta => {
  const meta = (value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {}) as Partial<NotesLibraryMeta>;
  const docs: Record<string, NoteMetaEntry> = {};
  const dedupKeyToActual = new Map<string, string>();
  const caseInsensitive = isCaseInsensitivePlatform();
  const rawDocs = meta.docs && typeof meta.docs === 'object' && !Array.isArray(meta.docs)
    ? meta.docs
    : {};
  for (const [rawKey, entry] of Object.entries(rawDocs)) {
    if (DANGEROUS_META_KEYS.has(rawKey)) continue;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const tags = dedupeNormalizedTags((entry as NoteMetaEntry).tags);
    const starred = (entry as NoteMetaEntry).starred === true;
    if (tags.length === 0 && !starred) continue;
    const dedupKey = caseInsensitive
      ? rawKey.replace(/[\\/]+/g, '/').toLowerCase()
      : rawKey.replace(/[\\/]+/g, '/');
    const existingActualKey = dedupKeyToActual.get(dedupKey);
    if (existingActualKey && existingActualKey !== rawKey) {
      const existingEntry = docs[existingActualKey];
      const mergedTags = dedupeNormalizedTags([
        ...(existingEntry?.tags ?? []),
        ...tags,
      ]);
      const mergedStarred = existingEntry?.starred === true || starred;
      delete docs[existingActualKey];
      dedupKeyToActual.set(dedupKey, rawKey);
      docs[rawKey] = {
        tags: mergedTags,
        ...(mergedStarred ? { starred: true } : {}),
      };
      continue;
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

  const incomingDocs = incoming?.docs && typeof incoming.docs === 'object' && !Array.isArray(incoming.docs)
    ? incoming.docs
    : {};
  for (const [rawKey, entry] of Object.entries(incomingDocs)) {
    if (DANGEROUS_META_KEYS.has(rawKey)) continue;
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

    const tags = Array.isArray(entry.tags) ? dedupeNormalizedTags(entry.tags) : [];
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

export interface ReadNotesMetaDetailedResult {
  status: 'ok' | 'missing' | 'corrupt' | 'unreadable';
  meta: NotesLibraryMeta;
  corruptBackupPath?: string;
  error?: string;
}

const META_RETRYABLE_FS_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

const formatTimestampForFilename = (date = new Date()): string => {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
};

const renameMetaWithRetry = async (oldPath: string, newPath: string, attempts = 3): Promise<void> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await fs.rename(oldPath, newPath);
      return;
    } catch (error) {
      lastError = error;
      const code = (error as { code?: unknown } | null)?.code;
      if (typeof code !== 'string' || !META_RETRYABLE_FS_CODES.has(code) || attempt >= attempts) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 50));
    }
  }
  throw lastError;
};

const buildUniqueCorruptMetaBackupPath = async (root: string): Promise<string> => {
  const metaDir = path.join(root, NOTES_META_DIR);
  const stamp = formatTimestampForFilename();
  let candidate = path.join(metaDir, `note-meta.corrupt-${stamp}.json`);
  let index = 1;
  while (index <= 10_000 && await pathExists(candidate)) {
    candidate = path.join(metaDir, `note-meta.corrupt-${stamp}-${index}.json`);
    index += 1;
  }
  return candidate;
};

export interface ReadNotesMetaOptions {
  quarantineCorrupt?: boolean;
}

export const readNotesMetaDetailedFromRoot = async (
  root: string,
  options?: ReadNotesMetaOptions,
): Promise<ReadNotesMetaDetailedResult> => {
  const quarantineCorrupt = options?.quarantineCorrupt !== false;
  const metaPath = getNotesMetaPath(root);
  let raw: Buffer | string;
  try {
    raw = await fs.readFile(metaPath);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { status: 'missing', meta: { version: 1, docs: {} } };
    }
    console.error('[notesFsCore] Failed to read note-meta.json:', metaPath, error);
    return {
      status: 'unreadable',
      meta: { version: 1, docs: {} },
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const text = decodeUtfTextBuffer(raw);
  let parsed: unknown;
  let parseError: string | null = null;
  try {
    parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      parseError = 'note-meta.json root value must be an object';
    }
  } catch (error) {
    parseError = error instanceof Error ? error.message : String(error);
  }

  if (parseError !== null) {
    if (!quarantineCorrupt) {
      console.warn('[notesFsCore] Corrupted note-meta.json detected (quarantine deferred):', metaPath, parseError);
      return {
        status: 'corrupt',
        meta: { version: 1, docs: {} },
        error: parseError,
      };
    }
    const backupPath = await buildUniqueCorruptMetaBackupPath(root);
    try {
      await renameMetaWithRetry(metaPath, backupPath);
      console.warn('[notesFsCore] Corrupted note-meta.json moved to:', backupPath, parseError);
      return {
        status: 'corrupt',
        meta: { version: 1, docs: {} },
        corruptBackupPath: backupPath,
        error: parseError,
      };
    } catch (renameError) {
      const code = (renameError as { code?: unknown } | null)?.code;
      if (code === 'ENOENT') {
        return { status: 'missing', meta: { version: 1, docs: {} } };
      }
      console.error('[notesFsCore] Failed to quarantine corrupted note-meta.json:', metaPath, renameError);
      return {
        status: 'unreadable',
        meta: { version: 1, docs: {} },
        error: renameError instanceof Error ? renameError.message : String(renameError),
      };
    }
  }

  return { status: 'ok', meta: normalizeNotesMeta(parsed) };
};

const readExistingNotesMeta = async (
  root: string,
  options?: ReadNotesMetaOptions,
): Promise<NotesLibraryMeta | null> => {
  const detail = await readNotesMetaDetailedFromRoot(root, options);
  return detail.status === 'ok' ? detail.meta : null;
};

export const readNotesMetaFromRoot = async (root: string): Promise<NotesLibraryMeta> => {
  const detail = await readNotesMetaDetailedFromRoot(root);
  if (detail.status === 'unreadable') {
    throw createNotesError('META_UNREADABLE', detail.error || '读取笔记标签配置失败');
  }
  return detail.meta;
};

const metaWriteQueues = new Map<string, Promise<void>>();

const getMetaQueueKey = (root: string): string => {
  const resolved = path.resolve(root);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

const withNotesMetaWriteLock = async <T>(root: string, task: () => Promise<T>): Promise<T> => {
  const queueKey = getMetaQueueKey(root);
  const previous = metaWriteQueues.get(queueKey) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current, () => current);
  metaWriteQueues.set(queueKey, chained);
  await previous.catch(() => undefined);
  try {
    return await task();
  } finally {
    release();
    if (metaWriteQueues.get(queueKey) === chained) {
      metaWriteQueues.delete(queueKey);
    }
  }
};

const writeNotesMetaToRootUnlocked = async (
  root: string,
  meta: NotesLibraryMeta,
): Promise<void> => {
  await atomicWriteFileSafe(
    getNotesMetaPath(root),
    JSON.stringify(normalizeNotesMeta(meta), null, 2),
  );
};

export const writeNotesMetaToRoot = async (
  root: string,
  meta: NotesLibraryMeta,
): Promise<void> => withNotesMetaWriteLock(root, () => writeNotesMetaToRootUnlocked(root, meta));

export const writeMergedNotesMetaToRoot = async (
  root: string,
  patch: { version?: 1; docs?: Record<string, NoteMetaEntry | null | undefined> },
): Promise<NotesLibraryMeta> =>
  withNotesMetaWriteLock(root, async () => {
    const detail = await readNotesMetaDetailedFromRoot(root);
    if (detail.status === 'unreadable') {
      throw createNotesError('META_UNREADABLE', detail.error || '读取笔记标签配置失败');
    }
    const merged = mergeNotesMeta(detail.meta, patch);
    await atomicWriteFileSafe(getNotesMetaPath(root), JSON.stringify(merged, null, 2));
    return merged;
  });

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
): Promise<{ prunedKeys: string[] }> =>
  withNotesMetaWriteLock(root, async () => {
    const meta = await readExistingNotesMeta(root, { quarantineCorrupt: false });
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
      await writeNotesMetaToRootUnlocked(root, { version: 1, docs: nextDocs });
    }

    return { prunedKeys };
  });

export const migrateNotesMetaOnPathChange = async (
  root: string,
  oldAbsPath: string,
  newAbsPath: string,
): Promise<void> =>
  withNotesMetaWriteLock(root, async () => {
    const meta = await readExistingNotesMeta(root);
    if (!meta) return;

    let changed = false;
    const migratedDocs: Array<{ relKey: string; normalizedKey: string; entry: NoteMetaEntry }> = [];
    const migratedKeySet = new Set<string>();
    const retainedEntries: Array<{ key: string; entry: NoteMetaEntry }> = [];

    for (const [key, entry] of Object.entries(meta.docs)) {
      if (DANGEROUS_META_KEYS.has(key)) continue;
      const resolvedKey = path.resolve(root, key);
      if (isSameResolvedPath(resolvedKey, oldAbsPath)) {
        const relKey = path.relative(root, newAbsPath);
        const normalizedKey = toNormalizedMetaKey(relKey);
        migratedDocs.push({ relKey, normalizedKey, entry });
        migratedKeySet.add(normalizedKey);
        changed = true;
      } else {
        const nestedRel = getRelativeIfNested(resolvedKey, oldAbsPath);
        if (nestedRel !== null) {
          const relocatedAbs = path.join(newAbsPath, nestedRel);
          const relKey = path.relative(root, relocatedAbs);
          const normalizedKey = toNormalizedMetaKey(relKey);
          migratedDocs.push({ relKey, normalizedKey, entry });
          migratedKeySet.add(normalizedKey);
          changed = true;
        } else {
          retainedEntries.push({ key, entry });
        }
      }
    }

    if (changed) {
      const nextDocs: Record<string, NoteMetaEntry> = {};
      for (const { key, entry } of retainedEntries) {
        if (migratedKeySet.has(toNormalizedMetaKey(key))) {
          continue;
        }
        nextDocs[key] = entry;
      }
      for (const { relKey, entry } of migratedDocs) {
        nextDocs[relKey] = entry;
      }
      await writeNotesMetaToRootUnlocked(root, { version: 1, docs: nextDocs });
    }
  });

export const cleanupNotesMetaOnDelete = async (
  root: string,
  deletedAbsPath: string,
): Promise<void> =>
  withNotesMetaWriteLock(root, async () => {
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
      await writeNotesMetaToRootUnlocked(root, { version: 1, docs: nextDocs });
    }
  });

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

const isRealPathWithinRoot = async (candidatePath: string, rootPath: string): Promise<boolean> => {
  if (!isPathWithinRoot(candidatePath, rootPath)) {
    return false;
  }
  if (typeof fs.realpath !== 'function') {
    return true;
  }
  try {
    const [realRoot, realCandidate] = await Promise.all([
      fs.realpath(rootPath),
      fs.realpath(candidatePath),
    ]);
    const normalizedRoot = isCaseInsensitivePlatform() ? realRoot.toLowerCase() : realRoot;
    const normalizedCandidate = isCaseInsensitivePlatform() ? realCandidate.toLowerCase() : realCandidate;
    return isPathWithinRoot(normalizedCandidate, normalizedRoot);
  } catch {
    return false;
  }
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
  if (!(await isRealPathWithinRoot(dirPath, rootPath))) {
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
    if (!(await isRealPathWithinRoot(fullPath, rootPath))) continue;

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
      const raw = await fs.readFile(fullPath);
      content = decodeUtfTextBuffer(raw);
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
  if (typeof query !== 'string') {
    return [];
  }
  const trimmedQuery = query.trim().toLowerCase();
  if (!trimmedQuery) {
    return [];
  }

  const rawLimit = typeof options?.limit === 'number' && Number.isFinite(options.limit)
    ? options.limit
    : 50;
  const limit = Math.min(500, Math.max(1, Math.floor(rawLimit)));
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
  rootPath: string = dirPath,
  options?: { skipMetaPrune?: boolean },
): Promise<FileNode[]> => {
  if (depth > MAX_NOTES_TREE_DEPTH) {
    return [];
  }
  if (!(await isRealPathWithinRoot(dirPath, rootPath))) {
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
    if (!(await isRealPathWithinRoot(fullPath, rootPath))) continue;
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
      node.children = await buildFileTree(fullPath, depth + 1, visitedRealDirs, rootPath);
    }

    nodes.push(node);
  }

  if (depth === 0 && !options?.skipMetaPrune) {
    try {
      const scannedRelKeys = new Set<string>();
      collectFileRelKeysFromTree(dirPath, nodes, scannedRelKeys);
      await pruneStaleNotesMetaAfterScan(dirPath, scannedRelKeys);
    } catch (pruneError) {
      console.warn('[notesFsCore] Failed to prune stale notes metadata after scan:', pruneError);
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
