import * as electron from 'electron';
import type {
  BrowserWindow as ElectronBrowserWindow,
  WebContents as ElectronWebContents,
} from 'electron';
import crypto from 'node:crypto';
import fsSync, { existsSync, readFileSync, type Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import Store from 'electron-store';
import { getSharedConfigStore } from './safeStore';
import {
  AUXILIARY_WINDOW_QUERY_KEYS,
  assertMainWindowSender,
  registerAuxiliaryWindowSender,
  unregisterAuxiliaryWindowSender,
} from './ipcSenderGuard';
import * as ipcSenderGuardModule from './ipcSenderGuard';
import { fileURLToPath } from 'node:url';
import { toAppUserFriendlyError } from '../src/shared/userFacingErrors';
import {
  APP_DEFAULT_DOCUMENTS_DIR_NAME,
  APP_LEGACY_DOCUMENTS_DIR_NAME,
} from '../src/shared/brand';
import type {
  NoteWriteConflict,
  NoteWriteOptions,
  NotesLibraryMetaWritePayload,
} from '../src/types/electronApi';
import { extractMarkdownImageSources } from '../src/utils/markdownUtils';
import { localMediaSourceToFilePath } from '../src/utils/urlUtils';
import * as dbModule from './db';
import {
  authorizeMediaFilesForSession,
  detectImageFormatFromBuffer,
  extractNotesExportFilePathFromUrl,
  isNotesExportSenderUrl,
} from './mediaAccess';
import { getJournalRoot } from './journalLibrary';
import * as mediaAccessModule from './mediaAccess';
import { atomicWriteFileSafe } from './external/atomicFile';
import type { ExternalWriteLeaseGuard } from './external/bridgeContract';
import { attachWindowNavigationGuards } from './windowNavigationGuard';
import { resolveTrustedDevServerUrl } from './shared/devServerUrl';
import {
  assertNoSymlinkSegments,
  assertRealRelativePathSafe,
} from './ai/tools/notes/notesSecurity';
import {
  getSharedFtsIndexRepository,
  type FtsNoteIndexInput,
} from './storage/ftsIndexRepository';
import {
  clearFtsNotesRebuildPending,
  hasFtsNotesRebuildPending,
} from './storage/schema';
import {
  NOTES_CONFLICTS_DIR,
  NOTES_META_DIR,
  NOTES_META_FILE,
  assertNotRootOrInternalNotePath,
  assertValidMoveTarget,
  assertWritableNoteTarget,
  buildFileTree,
  cleanupNotesMetaOnDelete,
  createNotesError,
  decodeUtfTextBuffer,
  getRelativeWithinRoot,
  isMarkdownFileName,
  isRelativePathOutside,
  mergeNotesMeta,
  migrateNotesMetaOnPathChange,
  normalizeNotesMeta,
  pathExists,
  pruneConfirmedMissingMetaDocs,
  pruneStaleNotesMetaAfterScan,
  readNotesMetaDetailedFromRoot,
  readNotesMetaFromRoot,
  resolveAndValidateTargetPath,
  resolvePathInRoot,
  searchNotes,
  stripUtf8Bom,
  validateNoteSegmentName,
  writeMergedNotesMetaToRoot,
  writeNotesMetaToRoot,
  type FileNode,
  type NoteMetaEntry,
  type NoteSearchResult,
  type NotesError,
  type NotesErrorCode,
  type NotesLibraryMeta,
} from './shared/notesFsCore';

export {
  NOTES_CONFLICTS_DIR,
  NOTES_META_DIR,
  NOTES_META_FILE,
  assertNotRootOrInternalNotePath,
  assertValidMoveTarget,
  assertWritableNoteTarget,
  buildFileTree,
  cleanupNotesMetaOnDelete,
  createNotesError,
  decodeUtfTextBuffer,
  getRelativeWithinRoot,
  isMarkdownFileName,
  isRelativePathOutside,
  mergeNotesMeta,
  migrateNotesMetaOnPathChange,
  normalizeNotesMeta,
  pathExists,
  pruneConfirmedMissingMetaDocs,
  pruneStaleNotesMetaAfterScan,
  readNotesMetaDetailedFromRoot,
  readNotesMetaFromRoot,
  resolveAndValidateTargetPath,
  resolvePathInRoot,
  searchNotes,
  stripUtf8Bom,
  validateNoteSegmentName,
  writeMergedNotesMetaToRoot,
  writeNotesMetaToRoot,
};

export type {
  FileNode,
  NoteMetaEntry,
  NoteSearchResult,
  NotesError,
  NotesErrorCode,
  NotesLibraryMeta,
};

const { app, BrowserWindow, dialog, ipcMain, shell } = electron;

let notesConfigStore: Store | null = null;
const getNotesConfigStore = (): Store => {
  if (!notesConfigStore) {
    notesConfigStore = getSharedConfigStore('lifemanager');
  }
  return notesConfigStore;
};
const __dirname = path.dirname(fileURLToPath(import.meta.url));

let externalWriteLeaseGuard: ExternalWriteLeaseGuard | null = null;

export const setExternalWriteLeaseGuard = (guard: ExternalWriteLeaseGuard | null): void => {
  externalWriteLeaseGuard = guard;
};

const assertNoExternalWriteLease = (channel: string): void => {
  externalWriteLeaseGuard?.(channel);
};

const isBackupOperationInFlightSafe = (): boolean => {
  try {
    const fn = dbModule.isBackupOperationInFlight;
    return typeof fn === 'function' ? Boolean(fn()) : false;
  } catch {
    return false;
  }
};

const assertNoBackupInFlight = (): void => {
  try {
    const assertFn = dbModule.assertNoBackupInFlight;
    if (typeof assertFn === 'function') {
      assertFn();
      return;
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('备份或恢复')) {
      throw error;
    }
  }
  if (isBackupOperationInFlightSafe()) {
    throw new Error('正在执行备份或恢复操作，请等待完成后再试');
  }
};

let notesFtsInitialized = false;

export const isNotesFtsInitialized = (): boolean => notesFtsInitialized;

export const resetNotesFtsInitialized = (): void => {
  notesFtsInitialized = false;
};

const readNoteRawFallbackSync = (
  root: string,
  relPosix: string,
): { content: string; tags: string[] } | null => {
  try {
    const normalizedRel = relPosix.replace(/\\/g, '/');
    const absPath = resolvePathInRoot(path.join(root, ...normalizedRel.split('/')), root);
    assertNotRootOrInternalNotePath(absPath, root);
    if (!existsSync(absPath)) {
      return null;
    }
    const content = decodeMarkdownBuffer(readFileSync(absPath));
    let tags: string[] = [];
    const metaPath = path.join(root, NOTES_META_DIR, NOTES_META_FILE);
    if (existsSync(metaPath)) {
      try {
        const parsedMeta = JSON.parse(decodeUtfTextBuffer(readFileSync(metaPath))) as {
          docs?: Record<string, { tags?: unknown }>;
        };
        const docs = parsedMeta?.docs;
        if (docs && typeof docs === 'object') {
          const lookupKey = normalizeMetaLookupKey(normalizedRel);
          const matchedKey = Object.keys(docs).find((key) => normalizeMetaLookupKey(key) === lookupKey);
          const entry = matchedKey ? docs[matchedKey] : undefined;
          if (Array.isArray(entry?.tags)) {
            tags = entry.tags.filter((tag): tag is string => typeof tag === 'string');
          }
        }
      } catch {
        // Ignore broken note-meta.json on fallback read.
      }
    }
    return { content, tags };
  } catch {
    return null;
  }
};

const getNotesFtsRepo = () => {
  let getSqlite: (() => ReturnType<typeof dbModule.getMainSqliteDatabase>) | undefined;
  try {
    getSqlite = dbModule.getMainSqliteDatabase;
  } catch {
    return null;
  }
  if (typeof getSqlite !== 'function') {
    return null;
  }
  try {
    const sqliteDb = getSqlite();
    if (!sqliteDb || sqliteDb.open === false) {
      return null;
    }
    const repo = getSharedFtsIndexRepository(sqliteDb);
    repo.setNoteRawFallback((relPosix) => {
      try {
        return readNoteRawFallbackSync(getNotesRoot(), relPosix);
      } catch {
        return null;
      }
    });
    return repo;
  } catch {
    return null;
  }
};

const toPosixRelativeNotePath = (root: string, targetPath: string): string =>
  path.relative(root, targetPath).split(path.sep).join('/');

const MAX_NOTES_FTS_DEPTH = 20;
const MAX_NOTES_FTS_FILE_BYTES = 5 * 1024 * 1024;
const MAX_NOTE_OPEN_BYTES = 20 * 1024 * 1024;
const NOTES_UNDO_TRASH_DIR = 'undo-trash';
const NOTES_UNDO_MANIFEST_FILE = 'manifest.json';
const NOTES_UNDO_PAYLOAD_NAME = 'payload';
const MAX_UNDO_TRASH_ITEMS = 50;
const MAX_UNDO_TRASH_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const UNDO_TOKEN_RE = /^[a-f0-9-]{8,64}$/i;
const IGNORED_IMPORT_DIRS = new Set(['.git', 'node_modules', '.lifemanager', NOTES_CONFLICTS_DIR]);

interface DeleteUndoManifest {
  version: 1;
  kind: 'delete';
  token: string;
  createdAt: string;
  originalRelPath: string;
  targetType: 'file' | 'directory';
  metaDocs: Record<string, NoteMetaEntry>;
}

interface RelocatedNoteEntry {
  originalRelPath: string;
  movedRelPath: string;
}

interface DeleteFolderKeepNotesUndoManifest {
  version: 1;
  kind: 'delete-folder-keep-notes';
  token: string;
  createdAt: string;
  folderRelPath: string;
  emptyDirs: string[];
  relocated: RelocatedNoteEntry[];
  metaDocs: Record<string, NoteMetaEntry>;
}

type NotesUndoManifest = DeleteUndoManifest | DeleteFolderKeepNotesUndoManifest;

const getUndoTrashRoot = (root: string): string =>
  path.join(root, NOTES_META_DIR, NOTES_UNDO_TRASH_DIR);

const getUndoEntryDir = (root: string, token: string): string => {
  if (typeof token !== 'string' || !UNDO_TOKEN_RE.test(token.trim())) {
    throw createNotesError('INVALID_PATH', '无效的撤回凭据');
  }
  const trashRoot = path.resolve(getUndoTrashRoot(root));
  const entryDir = path.resolve(trashRoot, token.trim());
  const rel = getRelativeWithinRoot(entryDir, trashRoot);
  if (!rel || rel.includes(path.sep)) {
    throw createNotesError('INVALID_PATH', '无效的撤回凭据');
  }
  return entryDir;
};

const isRelPathEqualOrNested = (candidateRel: string, targetRel: string): boolean => {
  const normCandidate = normalizeMetaLookupKey(candidateRel);
  const normTarget = normalizeMetaLookupKey(targetRel);
  return normCandidate === normTarget || normCandidate.startsWith(`${normTarget}/`);
};

const snapshotMetaDocsForTarget = async (
  root: string,
  targetAbsPath: string,
): Promise<Record<string, NoteMetaEntry>> => {
  try {
    const detail = await readNotesMetaDetailedFromRoot(root);
    if (detail.status !== 'ok') return {};
    const targetRel = toPosixRelativeNotePath(root, targetAbsPath);
    const matched: Record<string, NoteMetaEntry> = {};
    for (const [key, entry] of Object.entries(detail.meta.docs)) {
      if (isRelPathEqualOrNested(key, targetRel)) {
        matched[key] = entry;
      }
    }
    return matched;
  } catch {
    return {};
  }
};

const copyPathNoSymlinks = async (
  sourcePath: string,
  destPath: string,
  realBoundaryRoot: string,
  depth = 0,
): Promise<boolean> => {
  if (depth > MAX_NOTES_FTS_DEPTH) {
    return false;
  }
  const lstat = typeof fs.lstat === 'function'
    ? await fs.lstat(sourcePath).catch(() => null)
    : await fs.stat(sourcePath).catch(() => null);
  if (!lstat) return false;
  if (typeof lstat.isSymbolicLink === 'function' && lstat.isSymbolicLink()) {
    return false;
  }
  const realSource = typeof fs.realpath === 'function'
    ? await fs.realpath(sourcePath).catch(() => null)
    : path.resolve(sourcePath);
  if (!realSource) {
    return false;
  }
  const relCheck = getRelativeWithinRoot(realSource, realBoundaryRoot);
  if (relCheck === null) {
    return false;
  }

  if (lstat.isDirectory()) {
    await fs.mkdir(destPath, { recursive: true });
    const entries = await fs.readdir(sourcePath, { withFileTypes: true });
    for (const entry of entries) {
      if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) continue;
      const copiedChild = await copyPathNoSymlinks(
        path.join(sourcePath, entry.name),
        path.join(destPath, entry.name),
        realBoundaryRoot,
        depth + 1,
      );
      if (!copiedChild) {
        return false;
      }
    }
    return true;
  }

  if (lstat.isFile()) {
    await fs.mkdir(path.dirname(destPath), { recursive: true });
    if (typeof fs.copyFile === 'function') {
      await fs.copyFile(sourcePath, destPath);
    } else {
      const content = await fs.readFile(sourcePath);
      await atomicWriteFileSafe(destPath, content);
    }
    return true;
  }
  return false;
};

const pruneUndoTrashBestEffort = async (root: string): Promise<void> => {
  try {
    const trashRoot = getUndoTrashRoot(root);
    const entries = await fs.readdir(trashRoot, { withFileTypes: true }).catch(() => null);
    if (!entries) return;
    const nowMs = Date.now();
    const candidates: Array<{ name: string; fullPath: string; timeMs: number }> = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(trashRoot, entry.name);
      let timeMs = 0;
      try {
        const manifestRaw = decodeUtfTextBuffer(
          await fs.readFile(path.join(fullPath, NOTES_UNDO_MANIFEST_FILE)),
        );
        const parsed = JSON.parse(manifestRaw) as { createdAt?: string };
        const parsedMs = parsed?.createdAt ? Date.parse(parsed.createdAt) : Number.NaN;
        if (Number.isFinite(parsedMs)) {
          timeMs = parsedMs;
        }
      } catch {
        // Fallback to directory mtime.
      }
      if (!timeMs) {
        const stat = await fs.stat(fullPath).catch(() => null);
        timeMs = typeof stat?.mtimeMs === 'number' ? stat.mtimeMs : 0;
      }
      candidates.push({ name: entry.name, fullPath, timeMs });
    }

    candidates.sort((left, right) => right.timeMs - left.timeMs);
    for (let idx = 0; idx < candidates.length; idx += 1) {
      const item = candidates[idx]!;
      const expired = item.timeMs > 0 && nowMs - item.timeMs > MAX_UNDO_TRASH_AGE_MS;
      const overQuota = idx >= MAX_UNDO_TRASH_ITEMS;
      if (expired || overQuota) {
        await fs.rm(item.fullPath, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  } catch {
    // Cleanup must never interrupt delete flows.
  }
};

const allocateUniquePath = async (
  dirPath: string,
  baseName: string,
  options?: { firstSuffix?: string; spacedNumber?: boolean },
): Promise<string> => {
  const ext = path.extname(baseName);
  const stem = baseName.slice(0, baseName.length - ext.length);
  if (options?.firstSuffix) {
    const firstCandidate = path.join(dirPath, `${stem}${options.firstSuffix}${ext}`);
    if (!(await pathExists(firstCandidate))) {
      return firstCandidate;
    }
    let idx = 2;
    while (idx <= 10_000) {
      const nextCandidate = path.join(dirPath, `${stem}${options.firstSuffix} ${idx}${ext}`);
      if (!(await pathExists(nextCandidate))) {
        return nextCandidate;
      }
      idx += 1;
    }
    throw createNotesError('TARGET_ALREADY_EXISTS', '同名副本过多，请先重命名后再操作');
  }

  let candidate = path.join(dirPath, baseName);
  if (!(await pathExists(candidate))) {
    return candidate;
  }
  let idx = 2;
  while (idx <= 10_000) {
    const suffix = options?.spacedNumber === false ? `(${idx})` : ` (${idx})`;
    candidate = path.join(dirPath, `${stem}${suffix}${ext}`);
    if (!(await pathExists(candidate))) {
      return candidate;
    }
    idx += 1;
  }
  throw createNotesError('TARGET_ALREADY_EXISTS', '同名文件过多，请先重命名后再操作');
};

// 仅迁移非隐藏、非符号链接且深度 <= MAX_NOTES_FTS_DEPTH 的真实条目；
// 被跳过的隐藏文件、符号链接或超深层条目会随空壳文件夹一起移入系统回收站，不会永久丢失。
const collectFolderContentsSafe = async (
  root: string,
  realRoot: string,
  folderAbsPath: string,
): Promise<{ filePaths: string[]; subDirRelPaths: string[] }> => {
  const filePaths: string[] = [];
  const subDirRelPaths: string[] = [];
  const visitedRealDirs = new Set<string>();

  const walk = async (currentDir: string, depth: number): Promise<void> => {
    if (depth > MAX_NOTES_FTS_DEPTH) return;
    const realDir = typeof fs.realpath === 'function'
      ? await fs.realpath(currentDir).catch(() => null)
      : path.resolve(currentDir);
    if (!realDir) return;
    const check = assertRealRelativePathSafe(realRoot, realDir);
    if (!check.ok) return;
    const dirKey = normalizeMetaLookupKey(realDir);
    if (visitedRealDirs.has(dirKey)) return;
    visitedRealDirs.add(dirKey);

    const entries = await fs.readdir(currentDir, { withFileTypes: true }).catch(() => null);
    if (!entries) return;
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) continue;
      const fullPath = path.join(currentDir, entry.name);
      const lstat = await fs.lstat(fullPath).catch(() => null);
      if (!lstat || (typeof lstat.isSymbolicLink === 'function' && lstat.isSymbolicLink())) continue;
      const realEntry = typeof fs.realpath === 'function'
        ? await fs.realpath(fullPath).catch(() => null)
        : path.resolve(fullPath);
      if (!realEntry || !assertRealRelativePathSafe(realRoot, realEntry).ok) continue;

      if (lstat.isDirectory()) {
        subDirRelPaths.push(toPosixRelativeNotePath(folderAbsPath, fullPath));
        await walk(fullPath, depth + 1);
      } else if (lstat.isFile()) {
        filePaths.push(fullPath);
      }
    }
  };

  await walk(folderAbsPath, 0);
  return { filePaths, subDirRelPaths };
};

const stageDeleteUndoBackup = async (
  root: string,
  safePath: string,
  isDir: boolean,
): Promise<string | undefined> => {
  let entryDir: string | null = null;
  try {
    const symlinkCheck = await assertNoSymlinkSegments(path.resolve(root), safePath);
    if (!symlinkCheck.ok) return undefined;
    const realRoot = typeof fs.realpath === 'function'
      ? await fs.realpath(root).catch(() => path.resolve(root))
      : path.resolve(root);
    const realTarget = typeof fs.realpath === 'function'
      ? await fs.realpath(safePath).catch(() => path.resolve(safePath))
      : path.resolve(safePath);
    if (!assertRealRelativePathSafe(realRoot, realTarget).ok) return undefined;

    const token = crypto.randomUUID();
    entryDir = getUndoEntryDir(root, token);
    const payloadPath = path.join(entryDir, NOTES_UNDO_PAYLOAD_NAME);
    const metaDocs = await snapshotMetaDocsForTarget(root, safePath);
    await fs.mkdir(entryDir, { recursive: true });
    const copied = await copyPathNoSymlinks(safePath, payloadPath, realRoot);
    if (!copied) {
      await fs.rm(entryDir, { recursive: true, force: true }).catch(() => undefined);
      entryDir = null;
      return undefined;
    }

    const manifest: DeleteUndoManifest = {
      version: 1,
      kind: 'delete',
      token,
      createdAt: new Date().toISOString(),
      originalRelPath: toPosixRelativeNotePath(root, safePath),
      targetType: isDir ? 'directory' : 'file',
      metaDocs,
    };
    await atomicWriteFileSafe(
      path.join(entryDir, NOTES_UNDO_MANIFEST_FILE),
      JSON.stringify(manifest, null, 2),
    );
    entryDir = null;
    await pruneUndoTrashBestEffort(root);
    return token;
  } catch (error) {
    if (entryDir) {
      await fs.rm(entryDir, { recursive: true, force: true }).catch(() => undefined);
    }
    console.warn('[notes] Undo trash backup before delete failed:', error);
    return undefined;
  }
};

const isCaseInsensitiveNotesPlatform = () =>
  process.platform === 'win32' || process.platform === 'darwin';

const normalizeMetaLookupKey = (relPath: string): string => {
  const posix = relPath.replace(/\\/g, '/');
  return isCaseInsensitiveNotesPlatform() ? posix.toLowerCase() : posix;
};

const decodeMarkdownBuffer = (raw: Buffer | string): string =>
  decodeUtfTextBuffer(raw);

export const computeNoteSha256 = (content: string): string =>
  crypto.createHash('sha256').update(content, 'utf-8').digest('hex');

const readNoteTagsFromRoot = async (root: string, relPosix: string): Promise<string[]> => {
  try {
    const meta = await readNotesMetaFromRoot(root);
    const docs = meta?.docs;
    if (!docs || typeof docs !== 'object') return [];
    const lookupKey = normalizeMetaLookupKey(relPosix);
    const matchedKey = Object.keys(docs).find((key) => normalizeMetaLookupKey(key) === lookupKey);
    const entry = matchedKey ? docs[matchedKey] : undefined;
    return Array.isArray(entry?.tags)
      ? entry.tags.filter((tag): tag is string => typeof tag === 'string')
      : [];
  } catch {
    return [];
  }
};

export const collectNotesForFts = async (notesRoot: string): Promise<FtsNoteIndexInput[]> => {
  const tagsByLookupKey = new Map<string, string[]>();
  const metaPath = path.join(notesRoot, NOTES_META_DIR, NOTES_META_FILE);
  try {
    const metaRaw = decodeUtfTextBuffer(await fs.readFile(metaPath));
    const parsedMeta = JSON.parse(metaRaw) as { docs?: Record<string, { tags?: unknown }> };
    if (parsedMeta?.docs && typeof parsedMeta.docs === 'object') {
      for (const [docKey, metaEntry] of Object.entries(parsedMeta.docs)) {
        const tags = Array.isArray(metaEntry?.tags)
          ? metaEntry.tags.filter((tag): tag is string => typeof tag === 'string')
          : [];
        tagsByLookupKey.set(normalizeMetaLookupKey(docKey), tags);
      }
    }
  } catch {
    // note-meta.json is optional; proceed with empty tags.
  }

  const collected: FtsNoteIndexInput[] = [];
  const visitedRealDirs = new Set<string>();
  const walk = async (currentDir: string, depth: number) => {
    if (depth > MAX_NOTES_FTS_DEPTH) {
      return;
    }
    const realDir = typeof fs.realpath === 'function'
      ? await Promise.resolve(fs.realpath(currentDir)).catch(() => path.resolve(currentDir))
      : path.resolve(currentDir);
    const dirKey = isCaseInsensitiveNotesPlatform() ? realDir.toLowerCase() : realDir;
    if (visitedRealDirs.has(dirKey)) {
      return;
    }
    visitedRealDirs.add(dirKey);

    let entries: Dirent[];
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1);
        continue;
      }
      if (!entry.isFile() || !isMarkdownFileName(entry.name)) continue;
      try {
        const stat = typeof fs.stat === 'function'
          ? await Promise.resolve(fs.stat(fullPath)).catch(() => null)
          : null;
        if (typeof stat?.size === 'number' && stat.size > MAX_NOTES_FTS_FILE_BYTES) {
          console.warn(`[notes] Skipping oversized note for FTS (${fullPath}): ${stat.size} bytes`);
          continue;
        }
        const content = decodeMarkdownBuffer(await fs.readFile(fullPath));
        const relPosix = toPosixRelativeNotePath(notesRoot, fullPath);
        collected.push({
          notePath: relPosix,
          title: entry.name.replace(/\.md$/i, ''),
          content,
          tags: tagsByLookupKey.get(normalizeMetaLookupKey(relPosix)) ?? [],
        });
      } catch {
        // Skip unreadable markdown files during rebuild.
      }
    }
  };

  await walk(notesRoot, 0);
  return collected;
};

const syncSingleNoteFtsBestEffort = async (
  root: string,
  absFilePath: string,
  contentOverride?: string,
): Promise<void> => {
  try {
    if (!isMarkdownFileName(absFilePath)) return;
    const ftsRepo = getNotesFtsRepo();
    if (!ftsRepo) return;
    const relPosix = toPosixRelativeNotePath(root, absFilePath);
    const content = contentOverride !== undefined
      ? contentOverride
      : decodeMarkdownBuffer(await fs.readFile(absFilePath));
    const tags = await readNoteTagsFromRoot(root, relPosix);
    ftsRepo.upsertNoteIndex({
      notePath: relPosix,
      title: path.basename(absFilePath).replace(/\.md$/i, ''),
      content,
      tags,
    });
  } catch (error) {
    console.warn('[Notes FTS Sync] Failed to upsert note index:', absFilePath, error);
  }
};

const removeNoteFtsBestEffort = (root: string, absFilePath: string): void => {
  try {
    if (!isMarkdownFileName(absFilePath)) return;
    const ftsRepo = getNotesFtsRepo();
    if (!ftsRepo) return;
    ftsRepo.removeNoteIndex(toPosixRelativeNotePath(root, absFilePath));
  } catch (error) {
    console.warn('[Notes FTS Sync] Failed to remove note index:', absFilePath, error);
  }
};

export const syncAllNotesFtsBestEffort = async (root: string): Promise<void> => {
  try {
    const sqliteDb = typeof dbModule.getMainSqliteDatabase === 'function'
      ? dbModule.getMainSqliteDatabase()
      : null;
    if (sqliteDb && sqliteDb.open !== false && hasFtsNotesRebuildPending(sqliteDb)) {
      notesFtsInitialized = false;
    }
    const ftsRepo = getNotesFtsRepo();
    if (!ftsRepo) return;
    const notes = await collectNotesForFts(root);
    ftsRepo.syncNotesBatch(notes);
    notesFtsInitialized = true;
    if (sqliteDb && sqliteDb.open !== false && hasFtsNotesRebuildPending(sqliteDb)) {
      clearFtsNotesRebuildPending(sqliteDb);
    }
  } catch (error) {
    console.warn('[Notes FTS Sync] Failed to sync notes batch:', root, error);
  }
};

const toErrorResult = (error: unknown, fallbackMessage: string) => {
  const resolvedError = error as NotesError;
  const friendlyFallback = toAppUserFriendlyError(fallbackMessage, '操作未能完成，请稍后重试。');
  return {
    success: false as const,
    error: toAppUserFriendlyError(resolvedError?.message || fallbackMessage, friendlyFallback),
    code: resolvedError?.code || 'NOTES_UNKNOWN_ERROR',
  };
};

export const getNotesRoot = (): string => {
  const envOverride = process.env.LM_NOTES_ROOT?.trim();
  if (envOverride) {
    return path.resolve(envOverride);
  }
  const customPath = getNotesConfigStore().get('notesRootPath') as string | undefined;
  if (customPath) {
    return path.resolve(customPath);
  }

  const documentsDir = app.getPath('documents');
  const nextDefault = path.join(documentsDir, APP_DEFAULT_DOCUMENTS_DIR_NAME, 'Notes');
  const legacyDefault = path.join(documentsDir, APP_LEGACY_DOCUMENTS_DIR_NAME, 'Notes');
  if (!existsSync(nextDefault) && existsSync(legacyDefault)) {
    return legacyDefault;
  }
  return nextDefault;
};

export const ensureRootExists = async () => {
  const root = getNotesRoot();
  try {
    await fs.access(root);
  } catch {
    await fs.mkdir(root, { recursive: true });
  }
  if (notesHandlersRegistered) {
    startNotesWatcher(root);
  }
  return root;
};

export const readNotesMeta = async (): Promise<NotesLibraryMeta> => {
  const root = await ensureRootExists();
  return readNotesMetaFromRoot(root);
};

export const writeNotesMeta = async (meta: NotesLibraryMeta): Promise<void> => {
  const root = await ensureRootExists();
  await writeNotesMetaToRoot(root, meta);
};

const loadNotesExportWindow = async (
  exportWindow: ElectronBrowserWindow,
  noteFilePath: string,
  notesRoot: string,
) => {
  const trustedDevUrl = resolveTrustedDevServerUrl(
    process.env.VITE_DEV_SERVER_URL,
    electron.app?.isPackaged === true,
  );
  if (trustedDevUrl) {
    const exportUrl = new URL(trustedDevUrl);
    exportUrl.search = new URLSearchParams({
      'notes-export': '1',
      filePath: noteFilePath,
      rootPath: notesRoot,
    }).toString();
    await exportWindow.loadURL(exportUrl.toString());
    return;
  }

  await exportWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
    query: {
      'notes-export': '1',
      filePath: noteFilePath,
      rootPath: notesRoot,
    },
  });
};

const EXPORT_VIEW_TIMEOUT_MS = 15_000;
const EXPORT_PDF_PRINT_TIMEOUT_MS = 30_000;
const activeExportWindows = new Set<ElectronBrowserWindow>();

/**
 * T02-05: 仅在主进程不可逆退出阶段调用，避免用户取消退出时误杀正在导出的窗口。
 */
export const cleanupAllExportWindows = (): void => {
  for (const win of Array.from(activeExportWindows)) {
    try {
      if (!win.isDestroyed?.()) {
        win.destroy?.();
      }
    } catch {
      // Ignore teardown failures during app shutdown.
    }
  }
  activeExportWindows.clear();
};

const createNotesExportWindow = (sourceWindow?: ElectronBrowserWindow | null) => {
  const safeParent = sourceWindow && !(sourceWindow.isDestroyed?.()) ? sourceWindow : undefined;
  const exportWin = new BrowserWindow({
    width: 900,
    height: 1200,
    show: false,
    autoHideMenuBar: true,
    parent: safeParent,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  const exportWebContents = exportWin.webContents;
  const enforceZoomOne = () => {
    try {
      exportWebContents.setZoomFactor?.(1);
      exportWebContents.setVisualZoomLevelLimits?.(1, 1);
    } catch {
      // Ignore zoom reset errors during window teardown.
    }
  };
  enforceZoomOne();
  exportWebContents.on?.('did-finish-load', enforceZoomOne);
  activeExportWindows.add(exportWin);
  registerAuxiliaryWindowSender(exportWebContents, 'notes-export');
  exportWin.on?.('closed', () => {
    unregisterAuxiliaryWindowSender(exportWebContents);
    activeExportWindows.delete(exportWin);
  });
  attachWindowNavigationGuards(exportWin, {
    allowExternalOpen: false,
    requiredQueryParams: { 'notes-export': '1' },
  });
  return exportWin;
};

const extractExportErrorMessage = (payload: unknown): string => {
  if (typeof payload === 'string' && payload.trim()) {
    return payload.trim();
  }
  if (payload && typeof payload === 'object') {
    const candidate = payload as { error?: unknown; message?: unknown };
    if (typeof candidate.error === 'string' && candidate.error.trim()) {
      return candidate.error.trim();
    }
    if (typeof candidate.message === 'string' && candidate.message.trim()) {
      return candidate.message.trim();
    }
  }
  return '导出页面加载或渲染失败';
};

const createExportViewReadyWaiter = (exportWindow: ElectronBrowserWindow, timeoutMs = EXPORT_VIEW_TIMEOUT_MS) => {
  const targetWebContents = exportWindow.webContents;
  let settled = false;
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let readyListener: ((event: { sender: ElectronWebContents }, payload?: unknown) => void) | null = null;
  let errorListener: ((event: { sender: ElectronWebContents }, payload?: unknown) => void) | null = null;
  let closedListener: (() => void) | null = null;
  let goneListener: ((_event: unknown, details?: { reason?: string }) => void) | null = null;
  let didFailLoadListener: ((_event: unknown, errorCode?: number, errorDescription?: string, _validatedURL?: string, isMainFrame?: boolean) => void) | null = null;

  const cleanup = () => {
    if (timeout !== null) {
      clearTimeout(timeout);
      timeout = null;
    }
    if (readyListener) {
      ipcMain.removeListener('notes:export-view-ready', readyListener);
      readyListener = null;
    }
    if (errorListener) {
      ipcMain.removeListener('notes:export-view-error', errorListener);
      errorListener = null;
    }
    if (closedListener) {
      if (!exportWindow.isDestroyed?.()) {
        exportWindow.removeListener?.('closed', closedListener);
      }
      closedListener = null;
    }
    if (goneListener) {
      if (!targetWebContents.isDestroyed?.()) {
        targetWebContents.removeListener?.('render-process-gone', goneListener);
      }
      goneListener = null;
    }
    if (didFailLoadListener) {
      if (!targetWebContents.isDestroyed?.()) {
        targetWebContents.removeListener?.('did-fail-load', didFailLoadListener);
      }
      didFailLoadListener = null;
    }
  };

  const promise = new Promise<void>((resolve, reject) => {
    readyListener = (event: { sender: ElectronWebContents }, payload?: unknown) => {
      if (event.sender !== targetWebContents || settled) return;
      settled = true;
      cleanup();
      if (
        payload &&
        typeof payload === 'object' &&
        ((payload as { success?: unknown }).success === false ||
          typeof (payload as { error?: unknown }).error === 'string')
      ) {
        reject(createNotesError('EXPORT_VIEW_FAILED', extractExportErrorMessage(payload)));
        return;
      }
      resolve();
    };

    errorListener = (event: { sender: ElectronWebContents }, payload?: unknown) => {
      if (event.sender !== targetWebContents || settled) return;
      settled = true;
      cleanup();
      reject(createNotesError('EXPORT_VIEW_FAILED', extractExportErrorMessage(payload)));
    };

    closedListener = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createNotesError('EXPORT_VIEW_FAILED', '导出窗口已意外关闭'));
    };

    goneListener = (_event: unknown, details?: { reason?: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createNotesError('EXPORT_VIEW_FAILED', `导出页面进程异常退出${details?.reason ? `（${details.reason}）` : ''}`));
    };

    didFailLoadListener = (
      _event: unknown,
      errorCode?: number,
      errorDescription?: string,
      _validatedURL?: string,
      isMainFrame?: boolean,
    ) => {
      if (settled || isMainFrame === false || errorCode === -3) return;
      settled = true;
      cleanup();
      reject(createNotesError('EXPORT_VIEW_FAILED', errorDescription || '导出页面加载失败'));
    };

    timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createNotesError('EXPORT_VIEW_TIMEOUT', 'Notes export view did not become ready in time'));
    }, timeoutMs);

    ipcMain.on('notes:export-view-ready', readyListener);
    ipcMain.on('notes:export-view-error', errorListener);
    exportWindow.on?.('closed', closedListener);
    targetWebContents.on?.('render-process-gone', goneListener);
    targetWebContents.on?.('did-fail-load', didFailLoadListener);
  });

  const cancel = () => {
    settled = true;
    cleanup();
  };

  return { promise, cancel };
};

export const waitForExportViewReady = (exportWindow: ElectronBrowserWindow, timeoutMs = EXPORT_VIEW_TIMEOUT_MS) => {
  return createExportViewReadyWaiter(exportWindow, timeoutMs).promise;
};

const printToPdfWithTimeout = async (
  targetWebContents: ElectronWebContents,
  timeoutMs = EXPORT_PDF_PRINT_TIMEOUT_MS,
) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      targetWebContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(createNotesError('EXPORT_VIEW_TIMEOUT', 'PDF 生成超时，请稍后重试'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
};

export const exportNoteToPdf = async ({
  sourceWindow,
  noteFilePath,
  outputPath,
  notesRoot,
}: {
  sourceWindow?: ElectronBrowserWindow | null;
  noteFilePath: string;
  outputPath: string;
  notesRoot?: string;
}) => {
  const resolvedNotesRoot = notesRoot ?? await ensureRootExists();
  const exportWindow = createNotesExportWindow(sourceWindow);
  const targetWebContents = exportWindow.webContents;
  const { promise: readyPromise, cancel: cancelReadyWait } = createExportViewReadyWaiter(exportWindow);
  readyPromise.catch(() => undefined);

  try {
    await loadNotesExportWindow(exportWindow, noteFilePath, resolvedNotesRoot);
    await readyPromise;

    const data = await printToPdfWithTimeout(targetWebContents);

    await atomicWriteFileSafe(outputPath, data);
    return {
      success: true as const,
      filePath: outputPath,
    };
  } finally {
    cancelReadyWait();
    unregisterAuxiliaryWindowSender(targetWebContents);
    activeExportWindows.delete(exportWindow);
    if (!exportWindow.isDestroyed?.()) {
      exportWindow.destroy();
    }
  }
};

const registerHandle = (channel: string, handler: Parameters<typeof ipcMain.handle>[1]) => {
  ipcMain.removeHandler?.(channel);
  ipcMain.handle(channel, handler);
};

const notesRootQueues = new Map<string, Promise<unknown>>();
const normalizeNotesRootKey = (root: string): string => {
  const resolved = path.resolve(root);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved;
};

const isSameNotesRoot = (leftRoot: string, rightRoot: string): boolean =>
  normalizeNotesRootKey(leftRoot) === normalizeNotesRootKey(rightRoot);

const HTML_ENTITY_DECODE_MAP: Record<string, string> = {
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&#38;': '&',
  '&#x26;': '&',
};

const decodeBasicHtmlEntities = (value: string): string =>
  value.replace(/&(?:quot|#39|apos|lt|gt|amp|#38|#x26);/gi, (entity) =>
    HTML_ENTITY_DECODE_MAP[entity.toLowerCase()] ?? entity,
  );

/**
 * 线性扫描 Markdown/HTML 中的 `<img ... src="...">` / `<img ... src='...'>` / 无引号 `src=...`，
 * 覆盖 MDXEditor 拖拽缩放图片后生成的 HTML `<img>` 标签，避免嵌套正则回溯风险。
 */
export const extractHtmlImgSources = (markdown: string): string[] => {
  if (!markdown) {
    return [];
  }

  const sources: string[] = [];
  const lower = markdown.toLowerCase();
  const len = markdown.length;
  let cursor = 0;

  while (cursor < len) {
    const imgStart = lower.indexOf('<img', cursor);
    if (imgStart < 0) break;

    const afterTagName = imgStart + 4;
    if (afterTagName >= len) break;
    const boundaryChar = markdown[afterTagName]!;
    if (!/[\s/>]/.test(boundaryChar)) {
      cursor = afterTagName;
      continue;
    }

    let pos = afterTagName;
    while (pos < len) {
      while (pos < len && /\s/.test(markdown[pos]!)) {
        pos += 1;
      }
      if (pos >= len) break;
      const ch = markdown[pos]!;
      if (ch === '>') {
        pos += 1;
        break;
      }
      if (ch === '/') {
        pos += 1;
        continue;
      }

      const nameStart = pos;
      while (pos < len && !/[\s=/>]/.test(markdown[pos]!)) {
        pos += 1;
      }
      const attrName = lower.slice(nameStart, pos);

      while (pos < len && /\s/.test(markdown[pos]!)) {
        pos += 1;
      }

      let attrValue: string | null = null;
      if (pos < len && markdown[pos] === '=') {
        pos += 1;
        while (pos < len && /\s/.test(markdown[pos]!)) {
          pos += 1;
        }
        if (pos < len) {
          const quote = markdown[pos]!;
          if (quote === '"' || quote === "'") {
            pos += 1;
            const valueStart = pos;
            const closeQuote = markdown.indexOf(quote, valueStart);
            if (closeQuote < 0) {
              pos = len;
              break;
            }
            attrValue = markdown.slice(valueStart, closeQuote);
            pos = closeQuote + 1;
          } else {
            const valueStart = pos;
            while (pos < len && !/[\s>]/.test(markdown[pos]!)) {
              if (markdown[pos] === '/' && pos + 1 < len && markdown[pos + 1] === '>') {
                break;
              }
              pos += 1;
            }
            attrValue = markdown.slice(valueStart, pos);
          }
        }
      }

      if (attrName === 'src' && attrValue !== null) {
        const decoded = decodeBasicHtmlEntities(attrValue).trim();
        if (decoded) {
          sources.push(decoded);
        }
      }
    }

    cursor = Math.max(pos, afterTagName);
  }

  return sources;
};

const URL_SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

const safeDecodeUriPath = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/**
 * T10-08: 解析笔记中的图片源（支持绝对本地路径、file/lifemanager-file URL 与相对路径），
 * 其中相对路径相对于当前笔记所在目录解析，并严格校验不越出 notesRoot。
 */
export const resolveNoteImageFilePath = (
  rawSrc: string,
  noteFilePath: string,
  notesRoot: string,
): string | null => {
  const decoded = decodeBasicHtmlEntities(String(rawSrc ?? '')).trim();
  if (!decoded) {
    return null;
  }

  const direct = localMediaSourceToFilePath(decoded, {
    baseDir: path.dirname(path.resolve(noteFilePath)),
    rootDir: notesRoot,
    requireRootDir: true,
  });
  if (direct) {
    try {
      const safePath = resolvePathInRoot(direct, notesRoot);
      assertNotRootOrInternalNotePath(safePath, notesRoot);
      return safePath;
    } catch {
      return null;
    }
  }

  if (
    decoded.startsWith('#')
    || decoded.startsWith('//')
    || URL_SCHEME_PREFIX_RE.test(decoded)
  ) {
    return null;
  }

  const cleanRelative = decoded.split(/[?#]/)[0]?.trim() ?? '';
  if (!cleanRelative) {
    return null;
  }

  const decodedRelative = safeDecodeUriPath(cleanRelative);
  const noteDir = path.dirname(path.resolve(noteFilePath));
  const candidate = path.resolve(noteDir, decodedRelative);
  try {
    const safePath = resolvePathInRoot(candidate, notesRoot);
    assertNotRootOrInternalNotePath(safePath, notesRoot);
    return safePath;
  } catch {
    return null;
  }
};

export const extractNoteImageSources = (markdown: string): string[] => {
  if (!markdown) {
    return [];
  }
  return Array.from(new Set([
    ...extractMarkdownImageSources(markdown).map((src) => decodeBasicHtmlEntities(src).trim()).filter(Boolean),
    ...extractHtmlImgSources(markdown),
  ]));
};

const runInNotesRootQueue = <T>(root: string, task: () => Promise<T>): Promise<T> => {
  const key = normalizeNotesRootKey(root);
  const previous = notesRootQueues.get(key) ?? Promise.resolve();
  const next = previous.then(task, task);
  const tracked = next.catch(() => undefined);
  notesRootQueues.set(key, tracked);
  void tracked.finally(() => {
    if (notesRootQueues.get(key) === tracked) {
      notesRootQueues.delete(key);
    }
  });
  return next;
};

export const drainNotesRootQueue = async (root?: string): Promise<void> => {
  if (root !== undefined) {
    const key = normalizeNotesRootKey(root);
    while (notesRootQueues.has(key)) {
      const pending = notesRootQueues.get(key);
      if (!pending) break;
      await pending.catch(() => undefined);
    }
    return;
  }
  while (notesRootQueues.size > 0) {
    const pendingAll = Array.from(notesRootQueues.values());
    await Promise.all(pendingAll.map((pending) => pending.catch(() => undefined)));
  }
};

const RETRYABLE_FS_LOCK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

const getErrorCode = (error: unknown): string | undefined => {
  if (error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
    return (error as { code: string }).code;
  }
  return undefined;
};

const isRetryableFsLockError = (error: unknown): boolean => {
  const code = getErrorCode(error);
  return Boolean(code && RETRYABLE_FS_LOCK_CODES.has(code));
};

const renameWithRetry = async (oldPath: string, newPath: string, attempts = 3): Promise<void> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await fs.rename(oldPath, newPath);
      return;
    } catch (error) {
      lastError = error;
      if (!isRetryableFsLockError(error) || attempt >= attempts) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 50));
    }
  }
  throw lastError;
};

const normalizeMetaTagsSnapshot = (meta: NotesLibraryMeta | null | undefined): Map<string, string> => {
  const map = new Map<string, string>();
  const docs = meta?.docs;
  if (!docs || typeof docs !== 'object') {
    return map;
  }
  for (const [docKey, entry] of Object.entries(docs)) {
    const posixKey = docKey.replace(/\\/g, '/');
    const tags = Array.isArray(entry?.tags)
      ? entry.tags.filter((tag): tag is string => typeof tag === 'string')
      : [];
    if (tags.length > 0) {
      map.set(posixKey, JSON.stringify(tags));
    }
  }
  return map;
};

const haveNoteTagsChanged = (
  prevMeta: NotesLibraryMeta | null | undefined,
  nextMeta: NotesLibraryMeta | null | undefined,
): boolean => {
  const prevMap = normalizeMetaTagsSnapshot(prevMeta);
  const nextMap = normalizeMetaTagsSnapshot(nextMeta);
  if (prevMap.size !== nextMap.size) {
    return true;
  }
  for (const [key, value] of prevMap.entries()) {
    if (nextMap.get(key) !== value) {
      return true;
    }
  }
  return false;
};

let isExportingPdf = false;
let notesHandlersRegistered = false;
let notesWatcher: fsSync.FSWatcher | null = null;
let watchedNotesRoot: string | null = null;
let notesWatcherDebounceTimer: ReturnType<typeof setTimeout> | null = null;
const selfWriteIgnoreUntil = new Map<string, number>();

const SELF_WRITE_IGNORE_TTL_MS = 1_500;
const NOTES_WATCH_DEBOUNCE_MS = 300;

const normalizePathForCompare = (filePath: string): string => {
  const resolved = path.resolve(filePath);
  return isCaseInsensitiveNotesPlatform() ? resolved.toLowerCase() : resolved;
};

const toRealOrResolvedPath = (filePath: string): string => {
  try {
    return fsSync.realpathSync(filePath);
  } catch {
    return path.resolve(filePath);
  }
};

const markSelfNoteWrite = (absFilePath: string): void => {
  const now = performance.now();
  if (selfWriteIgnoreUntil.size > 100) {
    for (const [key, expiresAt] of selfWriteIgnoreUntil.entries()) {
      if (expiresAt <= now) {
        selfWriteIgnoreUntil.delete(key);
      }
    }
  }
  const expiresAt = now + SELF_WRITE_IGNORE_TTL_MS;
  selfWriteIgnoreUntil.set(normalizePathForCompare(absFilePath), expiresAt);
  selfWriteIgnoreUntil.set(normalizePathForCompare(toRealOrResolvedPath(absFilePath)), expiresAt);
};

const shouldIgnoreWatchedFilename = (root: string, filename: string | Buffer | null | undefined): boolean => {
  if (!filename) {
    return false;
  }
  const nameStr = typeof filename === 'string' ? filename : filename.toString('utf-8');
  if (!nameStr.trim()) {
    return false;
  }
  const normalizedPosix = nameStr.replace(/\\/g, '/');
  const segments = normalizedPosix.split('/').filter(Boolean);
  if (segments.some((seg) => seg === '.lifemanager' || seg === NOTES_CONFLICTS_DIR || seg === '.git' || seg.startsWith('.'))) {
    return true;
  }
  const lower = normalizedPosix.toLowerCase();
  if (lower.endsWith('.tmp') || lower.includes('.migrating-')) {
    return true;
  }
  const fullPath = path.resolve(root, nameStr);
  const key = normalizePathForCompare(fullPath);
  const expiresAt = selfWriteIgnoreUntil.get(key);
  if (expiresAt !== undefined) {
    if (expiresAt > performance.now()) {
      return true;
    }
    selfWriteIgnoreUntil.delete(key);
  }
  return false;
};

const isAuxiliaryWindowUrl = (rawUrl: string | null | undefined): boolean => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return false;
  }
  if (isNotesExportSenderUrl(rawUrl)) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl);
    return AUXILIARY_WINDOW_QUERY_KEYS.some((key) => parsed.searchParams.has(key));
  } catch {
    return false;
  }
};

const broadcastNotesChanged = (): void => {
  try {
    const windows = BrowserWindow?.getAllWindows?.() ?? [];
    for (const win of windows) {
      if (!win || win.isDestroyed?.()) continue;
      const wc = win.webContents;
      if (!wc || wc.isDestroyed?.()) continue;
      const url = typeof wc.getURL === 'function' ? wc.getURL() : '';
      if (isAuxiliaryWindowUrl(url)) continue;
      wc.send?.('notes:changed');
    }
  } catch {
    // Ignore broadcast failures during shutdown or mocked environments.
  }
};

const stopNotesWatcher = (): void => {
  if (notesWatcherDebounceTimer !== null) {
    clearTimeout(notesWatcherDebounceTimer);
    notesWatcherDebounceTimer = null;
  }
  if (notesWatcher) {
    try {
      notesWatcher.close();
    } catch {
      // Ignore watcher close failure.
    }
    notesWatcher = null;
  }
  watchedNotesRoot = null;
};

export const cleanupNotesWatcher = (): void => {
  notesHandlersRegistered = false;
  stopNotesWatcher();
  selfWriteIgnoreUntil.clear();
};

const startNotesWatcher = (root: string): void => {
  if (typeof fsSync.watch !== 'function') {
    return;
  }
  const resolvedRoot = path.resolve(root);
  if (notesWatcher && watchedNotesRoot && isSameNotesRoot(watchedNotesRoot, resolvedRoot)) {
    return;
  }
  stopNotesWatcher();
  if (!existsSync(resolvedRoot)) {
    return;
  }

  const handleWatchEvent = (_eventType: string, filename: string | Buffer | null) => {
    if (shouldIgnoreWatchedFilename(resolvedRoot, filename)) {
      return;
    }
    if (notesWatcherDebounceTimer !== null) {
      clearTimeout(notesWatcherDebounceTimer);
    }
    notesWatcherDebounceTimer = setTimeout(() => {
      notesWatcherDebounceTimer = null;
      broadcastNotesChanged();
    }, NOTES_WATCH_DEBOUNCE_MS);
  };

  try {
    notesWatcher = fsSync.watch(resolvedRoot, { recursive: true }, handleWatchEvent);
    watchedNotesRoot = resolvedRoot;
    notesWatcher.on?.('error', () => {
      stopNotesWatcher();
    });
  } catch {
    try {
      notesWatcher = fsSync.watch(resolvedRoot, handleWatchEvent);
      watchedNotesRoot = resolvedRoot;
      notesWatcher.on?.('error', () => {
        stopNotesWatcher();
      });
    } catch {
      notesWatcher = null;
      watchedNotesRoot = null;
    }
  }
};

const formatConflictTimestamp = (date = new Date()): string => {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
};

const buildUniqueConflictBackupPath = async (root: string, safeNotePath: string): Promise<string> => {
  const conflictsDir = path.join(root, NOTES_CONFLICTS_DIR);
  const relPosix = toPosixRelativeNotePath(root, safeNotePath);
  const relWithoutExt = relPosix.replace(/\.md$/i, '');
  const rawStem = relWithoutExt.replace(/[\\/]+/g, '__').replace(/^\.+/, '') || 'note';
  let flattenedStem = rawStem;
  if (Buffer.byteLength(flattenedStem, 'utf8') > 120) {
    const shortHash = crypto.createHash('sha256').update(relWithoutExt, 'utf8').digest('hex').slice(0, 8);
    let truncated = '';
    for (const ch of rawStem) {
      if (Buffer.byteLength(truncated + ch, 'utf8') > 100) break;
      truncated += ch;
    }
    flattenedStem = `${truncated || 'note'}-${shortHash}`;
  }
  const stamp = formatConflictTimestamp();
  let candidate = path.join(conflictsDir, `${flattenedStem}.conflict-${stamp}.md`);
  let index = 1;
  while (index <= 10_000 && await pathExists(candidate)) {
    candidate = path.join(conflictsDir, `${flattenedStem}.conflict-${stamp}-${index}.md`);
    index += 1;
  }
  return candidate;
};

export function resolveAuthorizedExportNoteMediaPaths(
  noteFilePath: string,
  candidatePaths: readonly string[],
): string[] {
  if (
    typeof noteFilePath !== 'string'
    || !noteFilePath.trim()
    || !Array.isArray(candidatePaths)
    || candidatePaths.length === 0
  ) {
    return [];
  }

  let notesRoot: string;
  let safeNotePath: string;
  try {
    notesRoot = getNotesRoot();
    safeNotePath = resolvePathInRoot(noteFilePath, notesRoot);
    assertNotRootOrInternalNotePath(safeNotePath, notesRoot);
  } catch {
    return [];
  }

  let markdown: string;
  try {
    if (typeof fsSync.statSync === 'function') {
      const noteStat = fsSync.statSync(safeNotePath);
      if (typeof noteStat.size === 'number' && noteStat.size > MAX_NOTE_OPEN_BYTES) {
        return [];
      }
    }
    markdown = decodeMarkdownBuffer(readFileSync(safeNotePath));
  } catch {
    return [];
  }

  const allowedByCompareKey = new Map<string, string>();
  for (const src of extractNoteImageSources(markdown)) {
    const resolved = resolveNoteImageFilePath(src, safeNotePath, notesRoot);
    if (!resolved) continue;
    const realResolved = toRealOrResolvedPath(resolved);
    allowedByCompareKey.set(normalizePathForCompare(resolved), realResolved);
    allowedByCompareKey.set(normalizePathForCompare(realResolved), realResolved);
  }

  if (allowedByCompareKey.size === 0) {
    return [];
  }

  const authorized: string[] = [];
  const seen = new Set<string>();
  for (const candidate of candidatePaths) {
    if (typeof candidate !== 'string' || !candidate.trim() || candidate.includes('\0')) {
      continue;
    }
    if (!path.isAbsolute(candidate)) {
      continue;
    }
    const resolvedCandidate = path.resolve(candidate);
    const realCandidate = toRealOrResolvedPath(resolvedCandidate);
    const matchedReal =
      allowedByCompareKey.get(normalizePathForCompare(realCandidate))
      ?? allowedByCompareKey.get(normalizePathForCompare(resolvedCandidate));
    if (!matchedReal) {
      continue;
    }
    const matchedKey = normalizePathForCompare(matchedReal);
    if (seen.has(matchedKey)) {
      continue;
    }
    seen.add(matchedKey);
    authorized.push(matchedReal);
  }

  return authorized;
}

export interface SetupNotesHandlersOptions {
  checkExternalOpenGate?: () => { allowed: boolean; reason?: string };
}

let notesExternalOpenGate: (() => { allowed: boolean; reason?: string }) | null = null;

const assertNotesExternalOpenAllowed = (): void => {
  const decision = notesExternalOpenGate?.();
  if (decision && !decision.allowed) {
    throw Object.assign(
      new Error(decision.reason ?? '当前处于离屏锁屏模式，暂不允许打开外部文件或系统对话框'),
      { code: 'FOCUS_LOCK_BLOCKED' },
    );
  }
};

const assertNotesReadSender = (
  event: unknown,
  channel: string,
  allowNotesExport = false,
): void => {
  const ev = event as { sender?: unknown; senderFrame?: unknown } | null | undefined;
  if (process.env.VITEST && !ev?.sender) {
    return;
  }
  if (allowNotesExport) {
    let exportGuard: ((evArg: unknown, ch: string) => void) | undefined;
    try {
      exportGuard = ipcSenderGuardModule.assertTrustedMainOrNotesExportSender as
        | ((evArg: unknown, ch: string) => void)
        | undefined;
    } catch (error) {
      if (process.env.VITEST) {
        // Vitest partial module mock 未导出 assertTrustedMainOrNotesExportSender 时仅在测试环境兼容
        return;
      }
      throw error instanceof Error
        ? error
        : new Error(`未授权的窗口尝试调用接口：${channel}`);
    }
    if (typeof exportGuard === 'function') {
      exportGuard(ev, channel);
      return;
    }
    if (process.env.VITEST) {
      return;
    }
    assertMainWindowSender(ev as Parameters<typeof assertMainWindowSender>[0], channel);
    return;
  }
  assertMainWindowSender(ev as Parameters<typeof assertMainWindowSender>[0], channel);
};

export const setupNotesHandlers = (options?: SetupNotesHandlersOptions) => {
  notesExternalOpenGate = options?.checkExternalOpenGate ?? null;
  notesHandlersRegistered = true;
  try {
    startNotesWatcher(getNotesRoot());
  } catch {
    // Best-effort initial watch setup.
  }

  registerHandle('notes:read-meta', async (event) => {
    try {
      assertNotesReadSender(event, 'notes:read-meta');
      const root = await ensureRootExists();
      let canQuarantine = true;
      try {
        assertNoExternalWriteLease('notes:read-meta');
        assertNoBackupInFlight();
      } catch {
        canQuarantine = false;
      }
      const detail = await runInNotesRootQueue(root, () =>
        readNotesMetaDetailedFromRoot(root, { quarantineCorrupt: canQuarantine }),
      );
      if (detail.status === 'unreadable') {
        return {
          success: false as const,
          code: 'META_UNREADABLE',
          error: detail.error || '读取笔记标签配置失败，请检查文件权限或占用后重试',
        };
      }
      if (detail.status === 'corrupt') {
        return {
          success: true as const,
          meta: detail.meta,
          ...(detail.corruptBackupPath ? { corruptBackupPath: detail.corruptBackupPath } : {}),
          warning: canQuarantine
            ? '笔记标签配置文件格式损坏，已自动备份原文件并重置为空配置'
            : '笔记标签配置文件格式损坏，当前处于备份或外部写入保护期间，暂缓自动隔离',
        };
      }
      return { success: true as const, meta: detail.meta };
    } catch (error) {
      return toErrorResult(error, 'Failed to read notes metadata');
    }
  });

  registerHandle(
    'notes:write-meta',
    async (
      event,
      meta: (NotesLibraryMeta | NotesLibraryMetaWritePayload) & { expectedRootPath?: string; merge?: boolean },
      expectedRootPathArg?: string,
    ) => {
      try {
        assertMainWindowSender(event, 'notes:write-meta');
        assertNoExternalWriteLease('notes:write-meta');
        assertNoBackupInFlight();
        if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
          throw createNotesError('INVALID_PATH', '笔记标签元数据格式无效');
        }
        if (meta.docs !== undefined && (!meta.docs || typeof meta.docs !== 'object' || Array.isArray(meta.docs))) {
          throw createNotesError('INVALID_PATH', '笔记标签元数据 docs 字段格式无效');
        }
        const rawExpectedRoot =
          typeof expectedRootPathArg === 'string' && expectedRootPathArg.trim()
            ? expectedRootPathArg.trim()
            : typeof meta?.expectedRootPath === 'string' && meta.expectedRootPath.trim()
              ? meta.expectedRootPath.trim()
              : null;
        const root = await ensureRootExists();
        if (rawExpectedRoot && !isSameNotesRoot(root, rawExpectedRoot)) {
          return {
            success: false as const,
            code: 'STALE_NOTES_ROOT',
            error: '笔记工作区已切换，已取消过期元数据写入',
          };
        }
        return await runInNotesRootQueue(root, async () => {
          assertNoExternalWriteLease('notes:write-meta');
          assertNoBackupInFlight();
          const activeRoot = getNotesRoot();
          if (
            !isSameNotesRoot(activeRoot, root)
            || (rawExpectedRoot && !isSameNotesRoot(activeRoot, rawExpectedRoot))
          ) {
            return {
              success: false as const,
              code: 'STALE_NOTES_ROOT',
              error: '笔记工作区已切换，已取消过期元数据写入',
            };
          }
          const existingDetail = await readNotesMetaDetailedFromRoot(root);
          if (existingDetail.status === 'unreadable') {
            return {
              success: false as const,
              code: 'META_UNREADABLE',
              error: existingDetail.error || '读取笔记标签配置失败，为避免覆盖原配置，已取消保存',
            };
          }
          const prevMeta = existingDetail.meta;
          const candidateMeta = meta?.merge === true
            ? mergeNotesMeta(prevMeta, meta)
            : normalizeNotesMeta(meta);
          const prunedMeta = await pruneConfirmedMissingMetaDocs(root, candidateMeta);
          await writeNotesMetaToRoot(root, prunedMeta);
          if (haveNoteTagsChanged(prevMeta, prunedMeta)) {
            await syncAllNotesFtsBestEffort(root);
          }
          return { success: true as const };
        });
      } catch (error) {
        return toErrorResult(error, 'Failed to write notes metadata');
      }
    },
  );

  registerHandle('notes:read-dir', async (event) => {
    try {
      assertNotesReadSender(event, 'notes:read-dir');
      const root = await ensureRootExists();
      let skipMetaPrune = false;
      try {
        assertNoExternalWriteLease('notes:read-dir');
        assertNoBackupInFlight();
      } catch {
        skipMetaPrune = true;
      }
      const tree = await runInNotesRootQueue(root, () =>
        buildFileTree(root, 0, new Set(), root, { skipMetaPrune }),
      );
      return { success: true, rootPath: root, data: tree };
    } catch (error) {
      console.error('notes:read-dir failed', error);
      return toErrorResult(error, 'Failed to read notes directory');
    }
  });

  const validateRelativeNoteSegments = (safePath: string, root: string): void => {
    const relativePath = path.relative(path.resolve(root), path.resolve(safePath));
    if (!relativePath) {
      throw createNotesError('INVALID_PATH', '不能直接操作笔记根目录');
    }
    for (const segment of relativePath.split(path.sep)) {
      validateNoteSegmentName(segment);
    }
  };

  const isRelPathOutside = (relativePath: string): boolean =>
    relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath);

  const assertSafeNotePathTarget = async (
    root: string,
    candidatePath: string,
    options?: { allowRoot?: boolean; allowConflictBackup?: boolean },
  ): Promise<string> => {
    const resolvedRoot = path.resolve(root);
    const resolvedCandidate = path.resolve(candidatePath);
    const symlinkCheck = await assertNoSymlinkSegments(resolvedRoot, resolvedCandidate);
    if (!symlinkCheck.ok) {
      throw createNotesError('INVALID_PATH', symlinkCheck.reason);
    }
    const realRoot = await fs.realpath(resolvedRoot).catch(() => resolvedRoot);
    let targetLstat: Awaited<ReturnType<typeof fs.lstat>> | null = null;
    try {
      targetLstat = await fs.lstat(resolvedCandidate);
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw createNotesError('INVALID_PATH', '无法安全校验目标路径权限，已拒绝访问');
      }
    }
    if (targetLstat) {
      if (typeof targetLstat.isSymbolicLink === 'function' && targetLstat.isSymbolicLink()) {
        throw createNotesError('INVALID_PATH', '检测到符号链接路径，已拒绝访问');
      }
      const realTarget = await fs.realpath(resolvedCandidate);
      assertNotRootOrInternalNotePath(realTarget, realRoot, options);
      if (!options?.allowConflictBackup) {
        const safeCheck = assertRealRelativePathSafe(realRoot, realTarget);
        if (!safeCheck.ok) {
          throw createNotesError('INVALID_PATH', safeCheck.reason);
        }
      }
      return realTarget;
    }

    // 目标尚不存在时，复核其最深已存在父目录的真实路径也在根内且不落入隐藏目录
    let cursor = path.dirname(resolvedCandidate);
    while (true) {
      const cursorRel = getRelativeWithinRoot(cursor, resolvedRoot);
      if (cursorRel === null || cursorRel === '') {
        break;
      }
      const parentStat = await fs.lstat(cursor).catch((err) => {
        const code = (err as { code?: string } | null)?.code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return null;
        throw createNotesError('INVALID_PATH', '无法安全校验父目录权限，已拒绝访问');
      });
      if (parentStat) {
        if (typeof parentStat.isSymbolicLink === 'function' && parentStat.isSymbolicLink()) {
          throw createNotesError('INVALID_PATH', '检测到符号链接路径，已拒绝访问');
        }
        const realParent = await fs.realpath(cursor);
        assertNotRootOrInternalNotePath(realParent, realRoot, { allowRoot: true });
        if (!options?.allowConflictBackup) {
          const safeParentCheck = assertRealRelativePathSafe(realRoot, realParent);
          if (!safeParentCheck.ok) {
            throw createNotesError('INVALID_PATH', safeParentCheck.reason);
          }
        }
        break;
      }
      const nextParent = path.dirname(cursor);
      if (nextParent === cursor) break;
      cursor = nextParent;
    }
    return resolvedCandidate;
  };

  registerHandle('notes:read-file', async (event, filePath: string) => {
    try {
      assertNotesReadSender(event, 'notes:read-file', true);
      const root = await ensureRootExists();
      if (typeof filePath !== 'string' || !filePath.trim()) {
        throw createNotesError('INVALID_PATH', '名称不能为空');
      }
      const safePath = resolvePathInRoot(filePath, root);
      assertNotRootOrInternalNotePath(safePath, root);
      validateRelativeNoteSegments(safePath, root);

      const sender = (event as { sender?: { getURL?: () => string } } | null | undefined)?.sender;
      const senderUrl = typeof sender?.getURL === 'function' ? sender.getURL() : '';
      let senderRole: string | undefined;
      try {
        senderRole = ipcSenderGuardModule.resolveWindowSenderRole?.(sender);
      } catch {
        senderRole = undefined;
      }
      const isNotesExportCaller =
        senderRole === 'notes-export' || isNotesExportSenderUrl(senderUrl);
      let expectedExportSafePath: string | null = null;
      if (isNotesExportCaller) {
        const expectedRawPath = extractNotesExportFilePathFromUrl(senderUrl);
        if (!expectedRawPath) {
          throw createNotesError('INVALID_PATH', '导出窗口缺少目标笔记路径，已拒绝读取');
        }
        expectedExportSafePath = resolvePathInRoot(expectedRawPath, root);
        assertNotRootOrInternalNotePath(expectedExportSafePath, root);
        if (normalizePathForCompare(safePath) !== normalizePathForCompare(expectedExportSafePath)) {
          throw createNotesError('INVALID_PATH', '导出窗口仅允许读取当前导出笔记');
        }
      }

      const fileData = await runInNotesRootQueue(root, async () => {
        const realTarget = await assertSafeNotePathTarget(root, safePath);
        if (expectedExportSafePath) {
          const realExpected = await assertSafeNotePathTarget(root, expectedExportSafePath);
          if (normalizePathForCompare(realTarget) !== normalizePathForCompare(realExpected)) {
            throw createNotesError('INVALID_PATH', '导出窗口仅允许读取当前导出笔记');
          }
        }
        const stat = await fs.stat(safePath).catch(() => null);
        if (stat && typeof stat.isFile === 'function' && !stat.isFile()) {
          throw createNotesError('INVALID_PATH', '目标不是有效的笔记文件');
        }
        if (typeof stat?.size === 'number' && stat.size > MAX_NOTE_OPEN_BYTES) {
          throw createNotesError('INVALID_PATH', '笔记文件过大（超过 20 MB），暂不支持在应用内打开');
        }
        const rawContent = await fs.readFile(safePath);
        const content = decodeMarkdownBuffer(rawContent);
        return {
          content,
          mtimeMs: typeof stat?.mtimeMs === 'number' ? stat.mtimeMs : undefined,
          sha256: computeNoteSha256(content),
        };
      });
      return {
        success: true,
        content: fileData.content,
        mtimeMs: fileData.mtimeMs,
        sha256: fileData.sha256,
        rootPath: root,
      };
    } catch (error) {
      return toErrorResult(error, 'Failed to read note');
    }
  });

  registerHandle(
    'notes:write-file',
    async (event, filePath: string, content: string, options?: NoteWriteOptions) => {
      try {
        assertMainWindowSender(event, 'notes:write-file');
        assertNoExternalWriteLease('notes:write-file');
        assertNoBackupInFlight();
        const root = await ensureRootExists();
        if (typeof filePath !== 'string' || !filePath.trim()) {
          throw createNotesError('INVALID_PATH', '名称不能为空');
        }
        if (typeof content !== 'string') {
          throw createNotesError('INVALID_PATH', '笔记正文必须是文本字符串');
        }
        if (Buffer.byteLength(content, 'utf8') > MAX_NOTE_OPEN_BYTES) {
          throw createNotesError('INVALID_PATH', '笔记内容超过 20 MB 上限，无法保存');
        }
        const safePath = resolvePathInRoot(filePath, root);
        assertNotRootOrInternalNotePath(safePath, root);
        validateRelativeNoteSegments(safePath, root);
        return await runInNotesRootQueue(root, async () => {
          assertNoExternalWriteLease('notes:write-file');
          assertNoBackupInFlight();
          await assertSafeNotePathTarget(root, safePath);
          await assertWritableNoteTarget(safePath);

          const preStat = await fs.stat(safePath).catch(() => null);
          if (preStat && preStat.size > MAX_NOTE_OPEN_BYTES) {
            throw createNotesError('INVALID_PATH', '目标笔记文件超过 20 MB 上限，已取消覆盖');
          }
          const diskRaw = await fs.readFile(safePath);
          const diskContent = decodeMarkdownBuffer(diskRaw);
          const stat = preStat ?? (await fs.stat(safePath).catch(() => null));
          const diskSha256 = computeNoteSha256(diskContent);

          if (!options?.forceOverwrite) {
            const hasExpectedSha =
              typeof options?.expectedSha256 === 'string' && options.expectedSha256.length > 0;
            const hasExpectedMtime = typeof options?.expectedMtimeMs === 'number';
            const shaMismatch = hasExpectedSha && diskSha256 !== options!.expectedSha256;
            const mtimeMismatch =
              !hasExpectedSha
              && hasExpectedMtime
              && typeof stat?.mtimeMs === 'number'
              && Math.abs(stat.mtimeMs - options!.expectedMtimeMs!) > 1;
            // LIFE-07: 未提供版本校验且目标文件非空并被改写时，阻止无条件覆写（保留对刚创建空文件或同内容幂等写的兼容）。
            const missingVersionOverwrite =
              !hasExpectedSha
              && !hasExpectedMtime
              && diskContent.length > 0
              && diskContent !== content;

            if ((shaMismatch || mtimeMismatch || missingVersionOverwrite) && diskContent !== content) {
              const backupPath = await buildUniqueConflictBackupPath(root, safePath);
              await atomicWriteFileSafe(backupPath, diskContent);
              const conflict: NoteWriteConflict = {
                kind: 'external-modified',
                filePath: safePath,
                backupPath,
                diskContent,
                diskSha256,
                ...(typeof stat?.mtimeMs === 'number' ? { diskMtimeMs: stat.mtimeMs } : {}),
                detectedAt: new Date().toISOString(),
              };
              return {
                success: false as const,
                code: 'NOTE_EXTERNAL_CONFLICT' as const,
                error: '当前笔记在外部已被修改，已将外部版本备份至 .conflicts 目录，请选择处理方式',
                conflict,
              };
            }
          }

          markSelfNoteWrite(safePath);
          await atomicWriteFileSafe(safePath, content);
          await syncSingleNoteFtsBestEffort(root, safePath, content);
          const updatedStat = await fs.stat(safePath).catch(() => null);
          return {
            success: true as const,
            mtimeMs: typeof updatedStat?.mtimeMs === 'number' ? updatedStat.mtimeMs : undefined,
            sha256: computeNoteSha256(content),
          };
        });
      } catch (error) {
        return toErrorResult(error, 'Failed to write note');
      }
    },
  );

  registerHandle('notes:create', async (event, targetPath: string, type: 'file' | 'directory') => {
    try {
      assertMainWindowSender(event, 'notes:create');
      assertNoExternalWriteLease('notes:create');
      assertNoBackupInFlight();
      const root = await ensureRootExists();
      const safeTargetPath = resolveAndValidateTargetPath(targetPath, root);
      if (type !== 'directory' && !isMarkdownFileName(safeTargetPath)) {
        throw createNotesError('INVALID_PATH', '笔记文件必须使用 .md 扩展名');
      }

      await runInNotesRootQueue(root, async () => {
        assertNoExternalWriteLease('notes:create');
        assertNoBackupInFlight();
        await assertSafeNotePathTarget(root, safeTargetPath);
        if (type === 'directory') {
          if (await pathExists(safeTargetPath)) {
            throw createNotesError('TARGET_ALREADY_EXISTS', '目标文件夹已存在');
          }
          await fs.mkdir(safeTargetPath, { recursive: true });
        } else {
          if (await pathExists(safeTargetPath)) {
            throw createNotesError('TARGET_ALREADY_EXISTS', 'Note already exists');
          }
          markSelfNoteWrite(safeTargetPath);
          await atomicWriteFileSafe(safeTargetPath, '');
          await syncSingleNoteFtsBestEffort(root, safeTargetPath, '');
        }
      });

      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to create note');
    }
  });

  registerHandle('notes:rename', async (event, oldPath: string, newPath: string) => {
    try {
      assertMainWindowSender(event, 'notes:rename');
      assertNoExternalWriteLease('notes:rename');
      assertNoBackupInFlight();
      const root = await ensureRootExists();
      const safeOldPath = resolvePathInRoot(oldPath, root);
      assertNotRootOrInternalNotePath(safeOldPath, root);
      const safeNewPath = resolveAndValidateTargetPath(newPath, root);
      let warning: string | undefined;
      await runInNotesRootQueue(root, async () => {
        assertNoExternalWriteLease('notes:rename');
        assertNoBackupInFlight();
        await assertSafeNotePathTarget(root, safeOldPath);
        await assertSafeNotePathTarget(root, safeNewPath);
        const sourceStat = await fs.stat(safeOldPath).catch(() => null);
        if (sourceStat && !sourceStat.isDirectory() && !isMarkdownFileName(safeNewPath)) {
          throw createNotesError('INVALID_PATH', '笔记文件必须使用 .md 扩展名');
        }
        await assertValidMoveTarget(safeOldPath, safeNewPath);
        markSelfNoteWrite(safeOldPath);
        markSelfNoteWrite(safeNewPath);
        await renameWithRetry(safeOldPath, safeNewPath);
        try {
          await migrateNotesMetaOnPathChange(root, safeOldPath, safeNewPath);
        } catch (metaError) {
          console.warn('[notes] Metadata migration after rename failed:', metaError);
          warning = '笔记已重命名，但标签与星标记录暂时未能同步，请稍后刷新检查';
        }
        const renamedStat = await fs.stat(safeNewPath).catch(() => null);
        if (renamedStat?.isDirectory()) {
          await syncAllNotesFtsBestEffort(root);
        } else {
          removeNoteFtsBestEffort(root, safeOldPath);
          await syncSingleNoteFtsBestEffort(root, safeNewPath);
        }
      });
      return warning ? { success: true, warning } : { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to rename note');
    }
  });

  registerHandle('notes:delete', async (event, filePath: string) => {
    try {
      assertMainWindowSender(event, 'notes:delete');
      assertNoExternalWriteLease('notes:delete');
      assertNoBackupInFlight();
    } catch (error) {
      return toErrorResult(error, 'Failed to delete note');
    }

    try {
      const root = await ensureRootExists();
      const safePath = resolvePathInRoot(filePath, root);
      assertNotRootOrInternalNotePath(safePath, root);
      return await runInNotesRootQueue(root, async () => {
        assertNoExternalWriteLease('notes:delete');
        assertNoBackupInFlight();
        await assertSafeNotePathTarget(root, safePath);
        const deletingStat = await fs.stat(safePath).catch(() => null);
        const isDir = deletingStat?.isDirectory() ?? false;
        const undoToken = deletingStat
          ? await stageDeleteUndoBackup(root, safePath, isDir)
          : undefined;
        let trashed = false;
        try {
          await shell.trashItem(safePath);
          trashed = true;
        } catch (trashError) {
          // Windows/macOS 上或占用/权限错误时严禁静默回退到永久删除，避免误删用户笔记。
          if (
            process.platform === 'win32'
            || process.platform === 'darwin'
            || isRetryableFsLockError(trashError)
          ) {
            if (undoToken) {
              await fs.rm(getUndoEntryDir(root, undoToken), { recursive: true, force: true }).catch(() => undefined);
            }
            return toErrorResult(trashError, '移至回收站失败，文件未被永久删除，请检查文件占用或回收站权限');
          }
          const stat = await fs.stat(safePath);
          if (stat.isDirectory()) {
            await fs.rm(safePath, { recursive: true, force: true });
          } else {
            await fs.unlink(safePath);
          }
          trashed = true;
        }

        if (trashed) {
          try {
            await cleanupNotesMetaOnDelete(root, safePath);
          } catch (metaError) {
            console.warn('[notes] Metadata cleanup after delete failed:', metaError);
          }
          if (isDir) {
            await syncAllNotesFtsBestEffort(root);
          } else {
            removeNoteFtsBestEffort(root, safePath);
          }
        }
        return undoToken ? { success: true, undoToken } : { success: true };
      });
    } catch (error) {
      return toErrorResult(error, 'Failed to delete note');
    }
  });

  registerHandle('notes:undo-delete', async (event, undoToken: string) => {
    try {
      assertMainWindowSender(event, 'notes:undo-delete');
      assertNoExternalWriteLease('notes:undo-delete');
      assertNoBackupInFlight();
      const root = await ensureRootExists();
      const entryDir = getUndoEntryDir(root, undoToken);
      return await runInNotesRootQueue(root, async () => {
        assertNoExternalWriteLease('notes:undo-delete');
        assertNoBackupInFlight();
        const assertSymlinkFreeTarget = async (
          boundaryRoot: string,
          candidatePath: string,
          reason?: string,
        ): Promise<void> => {
          const check = await assertNoSymlinkSegments(path.resolve(boundaryRoot), candidatePath);
          if (!check.ok) {
            throw createNotesError('INVALID_PATH', reason || check.reason);
          }
        };

        const realRoot = typeof fs.realpath === 'function'
          ? await fs.realpath(root).catch(() => null)
          : path.resolve(root);
        if (!realRoot) {
          throw createNotesError('INVALID_PATH', '无法校验笔记根目录路径');
        }

        await assertSymlinkFreeTarget(root, entryDir, '检测到撤回暂存目录包含符号链接，已拒绝恢复');
        const realTrashRoot = typeof fs.realpath === 'function'
          ? await fs.realpath(getUndoTrashRoot(root)).catch(() => null)
          : path.resolve(getUndoTrashRoot(root));
        const realEntryDir = typeof fs.realpath === 'function'
          ? await fs.realpath(entryDir).catch(() => null)
          : path.resolve(entryDir);
        if (!realTrashRoot || !realEntryDir) {
          throw createNotesError('NOTE_TARGET_MISSING', '撤回记录已过期或不存在，无法恢复');
        }
        const entryRelToTrash = getRelativeWithinRoot(realEntryDir, realTrashRoot);
        if (!entryRelToTrash || entryRelToTrash.includes(path.sep)) {
          throw createNotesError('INVALID_PATH', '撤回暂存目录越界，已拒绝恢复');
        }

        const manifestPath = path.join(entryDir, NOTES_UNDO_MANIFEST_FILE);
        await assertSymlinkFreeTarget(entryDir, manifestPath, '检测到撤回清单为符号链接，已拒绝恢复');
        let manifest: NotesUndoManifest;
        try {
          const raw = decodeUtfTextBuffer(await fs.readFile(manifestPath));
          manifest = JSON.parse(raw) as NotesUndoManifest;
        } catch {
          throw createNotesError('NOTE_TARGET_MISSING', '撤回记录已过期或不存在，无法恢复');
        }
        if (!manifest || manifest.version !== 1) {
          throw createNotesError('INVALID_PATH', '撤回记录格式无效');
        }

        if (manifest.kind === 'delete') {
          const restoreAbsPath = resolveAndValidateTargetPath(manifest.originalRelPath, root);
          assertNotRootOrInternalNotePath(restoreAbsPath, root);
          await assertSymlinkFreeTarget(root, restoreAbsPath, '目标恢复路径包含符号链接，已取消撤回');
          if (await pathExists(restoreAbsPath)) {
            throw createNotesError('TARGET_ALREADY_EXISTS', '原位置已存在同名文件或文件夹，为避免覆盖已取消撤回');
          }
          const payloadPath = path.join(entryDir, NOTES_UNDO_PAYLOAD_NAME);
          await assertSymlinkFreeTarget(entryDir, payloadPath, '撤回暂存文件包含符号链接，已拒绝恢复');
          const payloadExists = await pathExists(payloadPath);
          if (!payloadExists) {
            throw createNotesError('NOTE_TARGET_MISSING', '撤回暂存文件已丢失，无法恢复');
          }
          const realPayload = typeof fs.realpath === 'function'
            ? await fs.realpath(payloadPath).catch(() => null)
            : path.resolve(payloadPath);
          if (!realPayload) {
            throw createNotesError('NOTE_TARGET_MISSING', '撤回暂存文件已丢失，无法恢复');
          }
          const payloadRelToEntry = getRelativeWithinRoot(realPayload, realEntryDir);
          if (!payloadRelToEntry) {
            throw createNotesError('INVALID_PATH', '撤回暂存文件越界，已拒绝恢复');
          }

          const restoreParent = path.dirname(restoreAbsPath);
          await fs.mkdir(restoreParent, { recursive: true });
          const realRestoreParent = typeof fs.realpath === 'function'
            ? await fs.realpath(restoreParent).catch(() => null)
            : path.resolve(restoreParent);
          if (!realRestoreParent || !assertRealRelativePathSafe(realRoot, realRestoreParent).ok) {
            throw createNotesError('INVALID_PATH', '目标恢复目录路径不合法，已取消撤回');
          }
          markSelfNoteWrite(restoreAbsPath);
          const copied = await copyPathNoSymlinks(payloadPath, restoreAbsPath, realEntryDir);
          if (!copied) {
            throw createNotesError('NOTES_UNKNOWN_ERROR', '恢复文件失败，请稍后重试');
          }
          if (manifest.metaDocs && Object.keys(manifest.metaDocs).length > 0) {
            try {
              await writeMergedNotesMetaToRoot(root, { version: 1, docs: manifest.metaDocs });
            } catch (metaError) {
              console.warn('[notes] Metadata restore after undo-delete failed:', metaError);
            }
          }
          if (manifest.targetType === 'directory') {
            await syncAllNotesFtsBestEffort(root);
          } else {
            await syncSingleNoteFtsBestEffort(root, restoreAbsPath);
          }
          await fs.rm(entryDir, { recursive: true, force: true }).catch(() => undefined);
          return { success: true, restoredPath: restoreAbsPath };
        }

        if (manifest.kind === 'delete-folder-keep-notes') {
          const folderAbsPath = resolveAndValidateTargetPath(manifest.folderRelPath, root);
          assertNotRootOrInternalNotePath(folderAbsPath, root);
          await assertSymlinkFreeTarget(root, folderAbsPath, '原文件夹路径包含符号链接，已取消撤回');
          if (await pathExists(folderAbsPath)) {
            throw createNotesError('TARGET_ALREADY_EXISTS', '原文件夹位置已存在同名目录，为避免覆盖已取消撤回');
          }

          const safeSubDirs: string[] = [];
          for (const subRel of manifest.emptyDirs ?? []) {
            const safeSubAbs = resolveAndValidateTargetPath(
              path.posix.join(manifest.folderRelPath, subRel),
              root,
            );
            assertNotRootOrInternalNotePath(safeSubAbs, root);
            await assertSymlinkFreeTarget(root, safeSubAbs, '待还原目录包含符号链接，已取消撤回');
            safeSubDirs.push(safeSubAbs);
          }

          const verifiedPairs: Array<{ movedAbs: string; originalAbs: string; originalRel: string; movedRel: string }> = [];
          for (const item of manifest.relocated ?? []) {
            const movedAbs = resolveAndValidateTargetPath(item.movedRelPath, root);
            const originalAbs = resolveAndValidateTargetPath(item.originalRelPath, root);
            assertNotRootOrInternalNotePath(movedAbs, root);
            assertNotRootOrInternalNotePath(originalAbs, root);
            await assertSymlinkFreeTarget(root, movedAbs, '待还原笔记路径包含符号链接，已取消撤回');
            await assertSymlinkFreeTarget(root, originalAbs, '目标恢复路径包含符号链接，已取消撤回');
            if (!(await pathExists(movedAbs))) {
              throw createNotesError('NOTE_TARGET_MISSING', `待还原笔记已不存在：${item.movedRelPath}`);
            }
            if (await pathExists(originalAbs)) {
              throw createNotesError('TARGET_ALREADY_EXISTS', `原位置已存在同名笔记：${item.originalRelPath}`);
            }
            const realMoved = typeof fs.realpath === 'function'
              ? await fs.realpath(movedAbs).catch(() => null)
              : path.resolve(movedAbs);
            if (!realMoved || !assertRealRelativePathSafe(realRoot, realMoved).ok) {
              throw createNotesError('INVALID_PATH', '检测到异常路径，已取消撤回');
            }
            verifiedPairs.push({
              movedAbs,
              originalAbs,
              originalRel: item.originalRelPath,
              movedRel: item.movedRelPath,
            });
          }

          const createdDirs: string[] = [];
          await fs.mkdir(folderAbsPath, { recursive: true });
          createdDirs.push(folderAbsPath);
          const realFolder = typeof fs.realpath === 'function'
            ? await fs.realpath(folderAbsPath).catch(() => null)
            : path.resolve(folderAbsPath);
          if (!realFolder || !assertRealRelativePathSafe(realRoot, realFolder).ok) {
            for (const dir of createdDirs.reverse()) {
              await fs.rmdir(dir).catch(() => undefined);
            }
            throw createNotesError('INVALID_PATH', '还原目录越界，已取消撤回');
          }
          for (const safeSubAbs of safeSubDirs) {
            const existed = await pathExists(safeSubAbs);
            await fs.mkdir(safeSubAbs, { recursive: true });
            if (!existed) {
              createdDirs.push(safeSubAbs);
            }
            const realSub = typeof fs.realpath === 'function'
              ? await fs.realpath(safeSubAbs).catch(() => null)
              : path.resolve(safeSubAbs);
            if (!realSub || !assertRealRelativePathSafe(realRoot, realSub).ok) {
              for (const dir of createdDirs.reverse()) {
                await fs.rmdir(dir).catch(() => undefined);
              }
              throw createNotesError('INVALID_PATH', '还原目录越界，已取消撤回');
            }
          }

          const movedBack: Array<{ movedAbs: string; originalAbs: string }> = [];
          try {
            for (const pair of verifiedPairs) {
              await fs.mkdir(path.dirname(pair.originalAbs), { recursive: true });
              markSelfNoteWrite(pair.originalAbs);
              await renameWithRetry(pair.movedAbs, pair.originalAbs);
              movedBack.push({ movedAbs: pair.movedAbs, originalAbs: pair.originalAbs });
            }
          } catch (moveErr) {
            for (const rolled of movedBack.reverse()) {
              await renameWithRetry(rolled.originalAbs, rolled.movedAbs).catch(() => undefined);
            }
            for (const dir of createdDirs.reverse()) {
              await fs.rmdir(dir).catch(() => undefined);
            }
            throw moveErr;
          }

          let warning: string | undefined;
          if (verifiedPairs.length > 0 || (manifest.metaDocs && Object.keys(manifest.metaDocs).length > 0)) {
            const metaPatch: Record<string, NoteMetaEntry | null> = {};
            for (const pair of verifiedPairs) {
              metaPatch[pair.movedRel] = null;
            }
            for (const [key, entry] of Object.entries(manifest.metaDocs ?? {})) {
              metaPatch[key] = entry;
            }
            try {
              await writeMergedNotesMetaToRoot(root, { version: 1, docs: metaPatch });
            } catch (metaError) {
              console.warn('[notes] Metadata restore after undo-delete-folder-keep-notes failed:', metaError);
              warning = '目录已撤回，但部分标签与星标记录暂时未能恢复';
            }
          }

          await syncAllNotesFtsBestEffort(root);
          await fs.rm(entryDir, { recursive: true, force: true }).catch(() => undefined);
          return {
            success: true,
            restoredPath: folderAbsPath,
            restoredCount: verifiedPairs.length,
            ...(warning ? { warning } : {}),
          };
        }

        throw createNotesError('INVALID_PATH', '不支持的撤回记录类型');
      });
    } catch (error) {
      return toErrorResult(error, '撤回删除失败，请稍后重试');
    }
  });

  registerHandle('notes:delete-folder-keep-notes', async (event, folderPath: string) => {
    try {
      assertMainWindowSender(event, 'notes:delete-folder-keep-notes');
      assertNoExternalWriteLease('notes:delete-folder-keep-notes');
      assertNoBackupInFlight();
      const root = await ensureRootExists();
      const safeFolderPath = resolvePathInRoot(folderPath, root);
      assertNotRootOrInternalNotePath(safeFolderPath, root);
      return await runInNotesRootQueue(root, async () => {
        assertNoExternalWriteLease('notes:delete-folder-keep-notes');
        assertNoBackupInFlight();
        const symlinkCheck = await assertNoSymlinkSegments(path.resolve(root), safeFolderPath);
        if (!symlinkCheck.ok) {
          throw createNotesError('INVALID_PATH', symlinkCheck.reason);
        }
        const folderStat = await fs.stat(safeFolderPath).catch(() => null);
        if (!folderStat || !folderStat.isDirectory()) {
          throw createNotesError('INVALID_PATH', '目标不是有效的文件夹');
        }
        const realRoot = typeof fs.realpath === 'function'
          ? await fs.realpath(root).catch(() => path.resolve(root))
          : path.resolve(root);
        const realFolder = typeof fs.realpath === 'function'
          ? await fs.realpath(safeFolderPath).catch(() => path.resolve(safeFolderPath))
          : path.resolve(safeFolderPath);
        if (!assertRealRelativePathSafe(realRoot, realFolder).ok) {
          throw createNotesError('INVALID_PATH', '目标文件夹路径不合法');
        }

        const { filePaths, subDirRelPaths } = await collectFolderContentsSafe(root, realRoot, safeFolderPath);
        const originalMetaDocs = await snapshotMetaDocsForTarget(root, safeFolderPath);
        const metaLookupByNorm = new Map<string, { origKey: string; entry: NoteMetaEntry }>();
        for (const [k, v] of Object.entries(originalMetaDocs)) {
          metaLookupByNorm.set(normalizeMetaLookupKey(k), { origKey: k, entry: v });
        }

        const movedRecords: Array<{
          sourceAbs: string;
          destAbs: string;
          originalRelPath: string;
          movedRelPath: string;
        }> = [];
        try {
          for (const sourceAbs of filePaths) {
            const baseName = path.basename(sourceAbs);
            const destAbs = await allocateUniquePath(root, baseName, { spacedNumber: true });
            markSelfNoteWrite(destAbs);
            await renameWithRetry(sourceAbs, destAbs);
            movedRecords.push({
              sourceAbs,
              destAbs,
              originalRelPath: toPosixRelativeNotePath(root, sourceAbs),
              movedRelPath: toPosixRelativeNotePath(root, destAbs),
            });
          }
        } catch (moveError) {
          for (const moved of movedRecords.reverse()) {
            await renameWithRetry(moved.destAbs, moved.sourceAbs).catch(() => undefined);
          }
          throw moveError;
        }

        const token = crypto.randomUUID();
        const entryDir = getUndoEntryDir(root, token);
        const manifest: DeleteFolderKeepNotesUndoManifest = {
          version: 1,
          kind: 'delete-folder-keep-notes',
          token,
          createdAt: new Date().toISOString(),
          folderRelPath: toPosixRelativeNotePath(root, safeFolderPath),
          emptyDirs: subDirRelPaths,
          relocated: movedRecords.map((item) => ({
            originalRelPath: item.originalRelPath,
            movedRelPath: item.movedRelPath,
          })),
          metaDocs: originalMetaDocs,
        };

        const warnings: string[] = [];
        let manifestStaged = false;
        try {
          await fs.mkdir(entryDir, { recursive: true });
          await atomicWriteFileSafe(
            path.join(entryDir, NOTES_UNDO_MANIFEST_FILE),
            JSON.stringify(manifest, null, 2),
          );
          manifestStaged = true;
          await pruneUndoTrashBestEffort(root);
        } catch (stageError) {
          console.warn('[notes] Failed to stage delete-folder-keep-notes undo manifest:', stageError);
          await fs.rm(entryDir, { recursive: true, force: true }).catch(() => undefined);
          warnings.push('撤回记录未能保存，此次删除空壳将无法一键撤回');
        }

        try {
          await shell.trashItem(safeFolderPath);
        } catch (trashError) {
          // 回收空壳失败时完整回滚已移出的文件，避免把用户原文件夹拆散。
          for (const moved of movedRecords.reverse()) {
            await renameWithRetry(moved.destAbs, moved.sourceAbs).catch(() => undefined);
          }
          await fs.rm(entryDir, { recursive: true, force: true }).catch(() => undefined);
          return toErrorResult(trashError, '移至回收站失败，文件夹与笔记均保持原状');
        }

        const metaPatch: Record<string, NoteMetaEntry | null> = {};
        for (const origKey of Object.keys(originalMetaDocs)) {
          metaPatch[origKey] = null;
        }
        for (const moved of movedRecords) {
          const hit = metaLookupByNorm.get(normalizeMetaLookupKey(moved.originalRelPath));
          if (hit) {
            metaPatch[moved.movedRelPath] = hit.entry;
          }
        }
        if (Object.keys(metaPatch).length > 0) {
          try {
            await writeMergedNotesMetaToRoot(root, { version: 1, docs: metaPatch });
          } catch (metaError) {
            console.warn('[notes] Metadata migration after delete-folder-keep-notes failed:', metaError);
            warnings.push('笔记已移出，但标签与星标记录暂时未能同步');
          }
        }

        await syncAllNotesFtsBestEffort(root);
        return {
          success: true,
          movedCount: movedRecords.length,
          ...(manifestStaged ? { undoToken: token } : {}),
          ...(warnings.length > 0 ? { warning: warnings.join('；') } : {}),
        };
      });
    } catch (error) {
      return toErrorResult(error, '删除文件夹并保留笔记失败');
    }
  });

  registerHandle('notes:duplicate', async (event, filePath: string) => {
    try {
      assertMainWindowSender(event, 'notes:duplicate');
      assertNoExternalWriteLease('notes:duplicate');
      assertNoBackupInFlight();
      const root = await ensureRootExists();
      const safePath = resolvePathInRoot(filePath, root);
      assertNotRootOrInternalNotePath(safePath, root);
      validateRelativeNoteSegments(safePath, root);
      return await runInNotesRootQueue(root, async () => {
        assertNoExternalWriteLease('notes:duplicate');
        assertNoBackupInFlight();
        const symlinkCheck = await assertNoSymlinkSegments(path.resolve(root), safePath);
        if (!symlinkCheck.ok) {
          throw createNotesError('INVALID_PATH', symlinkCheck.reason);
        }
        await assertWritableNoteTarget(safePath);
        const stat = await fs.stat(safePath);
        if (typeof stat.size === 'number' && stat.size > MAX_NOTE_OPEN_BYTES) {
          throw createNotesError('INVALID_PATH', '笔记文件过大（超过 20 MB），暂不支持创建副本');
        }
        const content = decodeMarkdownBuffer(await fs.readFile(safePath));
        const duplicatedPath = await allocateUniquePath(
          path.dirname(safePath),
          path.basename(safePath),
          { firstSuffix: ' 副本' },
        );
        markSelfNoteWrite(duplicatedPath);
        await atomicWriteFileSafe(duplicatedPath, content);

        const sourceRel = toPosixRelativeNotePath(root, safePath);
        const dupRel = toPosixRelativeNotePath(root, duplicatedPath);
        const sourceMeta = await snapshotMetaDocsForTarget(root, safePath);
        const matchedEntry = Object.entries(sourceMeta).find(
          ([k]) => normalizeMetaLookupKey(k) === normalizeMetaLookupKey(sourceRel),
        )?.[1];
        if (matchedEntry) {
          try {
            await writeMergedNotesMetaToRoot(root, {
              version: 1,
              docs: { [dupRel]: matchedEntry },
            });
          } catch (metaError) {
            console.warn('[notes] Metadata copy after duplicate failed:', metaError);
          }
        }

        await syncSingleNoteFtsBestEffort(root, duplicatedPath, content);
        return { success: true, duplicatedPath };
      });
    } catch (error) {
      return toErrorResult(error, '创建笔记副本失败');
    }
  });

  registerHandle('notes:export-markdown', async (event, filePath: string, defaultFileName?: string) => {
    try {
      assertMainWindowSender(event, 'notes:export-markdown');
      assertNotesExternalOpenAllowed();
    } catch (error) {
      return toErrorResult(error, '导出 Markdown 失败');
    }

    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) {
      return toErrorResult(
        createNotesError('EXPORT_WINDOW_UNAVAILABLE', 'No source window found'),
        '导出 Markdown 失败',
      );
    }

    try {
      const root = await ensureRootExists();
      if (typeof filePath !== 'string' || !filePath.trim()) {
        throw createNotesError('INVALID_EXPORT_TARGET', '未指定要导出的笔记文件');
      }
      const safePath = resolvePathInRoot(filePath, root);
      assertNotRootOrInternalNotePath(safePath, root);
      validateRelativeNoteSegments(safePath, root);
      const symlinkCheck = await assertNoSymlinkSegments(path.resolve(root), safePath);
      if (!symlinkCheck.ok) {
        throw createNotesError('INVALID_PATH', symlinkCheck.reason);
      }
      await assertWritableNoteTarget(safePath);
      const stat = await fs.stat(safePath);
      if (typeof stat.size === 'number' && stat.size > MAX_NOTE_OPEN_BYTES) {
        throw createNotesError('INVALID_PATH', '笔记文件过大（超过 20 MB），暂不支持导出');
      }
      const content = decodeMarkdownBuffer(await fs.readFile(safePath));
      const fallbackName = path.basename(safePath);
      const sanitizedDefaultName = typeof defaultFileName === 'string' && defaultFileName.trim()
        ? (isMarkdownFileName(defaultFileName.trim()) ? path.basename(defaultFileName.trim()) : `${path.basename(defaultFileName.trim())}.md`)
        : fallbackName;

      const saveDialogResult = await dialog.showSaveDialog(win, {
        title: '导出为 Markdown',
        defaultPath: sanitizedDefaultName,
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (saveDialogResult.canceled || !saveDialogResult.filePath) {
        return { success: true, canceled: true };
      }

      await atomicWriteFileSafe(saveDialogResult.filePath, content);
      return { success: true, savedPath: saveDialogResult.filePath };
    } catch (error) {
      return toErrorResult(error, '导出 Markdown 失败');
    }
  });

  registerHandle('notes:import-folder', async (event, sourceDir: string, targetDir?: string) => {
    try {
      assertMainWindowSender(event, 'notes:import-folder');
      assertNoExternalWriteLease('notes:import-folder');
      assertNoBackupInFlight();
      const root = await ensureRootExists();
      const resolvedTargetDir = resolvePathInRoot(targetDir || root, root);
      assertNotRootOrInternalNotePath(resolvedTargetDir, root, { allowRoot: true });
      if (typeof sourceDir !== 'string' || !sourceDir.trim()) {
        throw createNotesError('INVALID_PATH', '请选择要导入的文件夹');
      }

      const resolvedSourceDir = path.resolve(sourceDir);
      const sourceLstat = typeof fs.lstat === 'function'
        ? await fs.lstat(resolvedSourceDir).catch(() => null)
        : null;
      if (sourceLstat && typeof sourceLstat.isSymbolicLink === 'function' && sourceLstat.isSymbolicLink()) {
        throw createNotesError('INVALID_PATH', '不支持导入符号链接或快捷方式目录');
      }
      const sourceStat = await fs.stat(resolvedSourceDir).catch(() => null);
      if (!sourceStat || !sourceStat.isDirectory()) {
        throw createNotesError('INVALID_PATH', '请选择有效的文件夹进行导入');
      }

      const isSameOrNestedRealPath = (candidatePath: string, parentPath: string): boolean => {
        const resolvedCandidate = path.resolve(candidatePath);
        const resolvedParent = path.resolve(parentPath);
        if (process.platform === 'win32' || process.platform === 'darwin') {
          const parentRoot = path.parse(resolvedParent).root;
          const candidateRoot = path.parse(resolvedCandidate).root;
          if (parentRoot.toLowerCase() !== candidateRoot.toLowerCase()) {
            return false;
          }
          const parentSegments = resolvedParent.slice(parentRoot.length).split(path.sep).filter(Boolean);
          const candidateSegments = resolvedCandidate.slice(candidateRoot.length).split(path.sep).filter(Boolean);
          if (candidateSegments.length < parentSegments.length) {
            return false;
          }
          for (let i = 0; i < parentSegments.length; i += 1) {
            if (candidateSegments[i]!.toLowerCase() !== parentSegments[i]!.toLowerCase()) {
              return false;
            }
          }
          return true;
        }
        return !isRelPathOutside(path.relative(resolvedParent, resolvedCandidate));
      };

      const realSourceDir = await fs.realpath(resolvedSourceDir).catch(() => resolvedSourceDir);
      const realTargetDir = await fs.realpath(resolvedTargetDir).catch(() => resolvedTargetDir);
      if (isSameOrNestedRealPath(realTargetDir, realSourceDir)) {
        throw createNotesError('INVALID_MOVE_TARGET', '不能将文件夹导入到其自身或子目录中');
      }

      const folderBaseName = validateNoteSegmentName(path.basename(resolvedSourceDir));
      const importRootDest = resolvePathInRoot(path.join(resolvedTargetDir, folderBaseName), root);
      assertNotRootOrInternalNotePath(importRootDest, root);
      const realImportRootDest = await fs.realpath(importRootDest).catch(() =>
        path.join(realTargetDir, folderBaseName),
      );
      if (isSameOrNestedRealPath(realImportRootDest, realSourceDir)) {
        throw createNotesError('INVALID_MOVE_TARGET', '不能将文件夹导入到其自身或子目录中');
      }

      return await runInNotesRootQueue(root, async () => {
        assertNoExternalWriteLease('notes:import-folder');
        assertNoBackupInFlight();
        await assertSafeNotePathTarget(root, resolvedTargetDir, { allowRoot: true });
        await assertSafeNotePathTarget(root, importRootDest);
        const existingImportDestStat = await fs.stat(importRootDest).catch(() => null);
        if (existingImportDestStat && !existingImportDestStat.isDirectory()) {
          throw createNotesError('TARGET_ALREADY_EXISTS', '目标位置已存在同名文件，无法导入文件夹');
        }
        await fs.mkdir(importRootDest, { recursive: true });
        const importedPaths: string[] = [];
        let skippedCount = 0;
        const visitedRealDirs = new Set<string>();

        const walkImport = async (srcDir: string, destDir: string, depth: number): Promise<void> => {
          if (depth > MAX_NOTES_FTS_DEPTH) {
            skippedCount += 1;
            return;
          }
          const realDir = await fs.realpath(srcDir).catch(() => null);
          if (!realDir) {
            skippedCount += 1;
            return;
          }
          if (!isSameOrNestedRealPath(realDir, realSourceDir)) {
            skippedCount += 1;
            return;
          }
          const dirKey = normalizeMetaLookupKey(realDir);
          if (visitedRealDirs.has(dirKey)) return;
          visitedRealDirs.add(dirKey);

          const entries = await fs.readdir(srcDir, { withFileTypes: true }).catch(() => null);
          if (!entries) {
            skippedCount += 1;
            return;
          }

          for (const entry of entries) {
            if (entry.name.startsWith('.') || IGNORED_IMPORT_DIRS.has(entry.name)) {
              skippedCount += 1;
              continue;
            }
            if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) {
              skippedCount += 1;
              continue;
            }
            const srcEntry = path.join(srcDir, entry.name);
            const lstat = await fs.lstat(srcEntry).catch(() => null);
            if (!lstat || (typeof lstat.isSymbolicLink === 'function' && lstat.isSymbolicLink())) {
              skippedCount += 1;
              continue;
            }
            const realEntry = await fs.realpath(srcEntry).catch(() => null);
            if (!realEntry) {
              skippedCount += 1;
              continue;
            }
            if (!isSameOrNestedRealPath(realEntry, realSourceDir)) {
              skippedCount += 1;
              continue;
            }

            let safeSeg: string;
            try {
              safeSeg = validateNoteSegmentName(entry.name);
            } catch {
              skippedCount += 1;
              continue;
            }

            if (lstat.isDirectory()) {
              const nextDestDir = resolvePathInRoot(path.join(destDir, safeSeg), root);
              assertNotRootOrInternalNotePath(nextDestDir, root);
              await assertSafeNotePathTarget(root, nextDestDir);
              const existingSubStat = await fs.stat(nextDestDir).catch(() => null);
              if (existingSubStat && !existingSubStat.isDirectory()) {
                skippedCount += 1;
                continue;
              }
              await fs.mkdir(nextDestDir, { recursive: true });
              await walkImport(srcEntry, nextDestDir, depth + 1);
              continue;
            }

            if (!lstat.isFile() || !isMarkdownFileName(safeSeg)) {
              skippedCount += 1;
              continue;
            }
            if (typeof lstat.size === 'number' && lstat.size > MAX_NOTE_OPEN_BYTES) {
              skippedCount += 1;
              continue;
            }

            const raw = await fs.readFile(srcEntry).catch(() => null);
            if (!raw) {
              skippedCount += 1;
              continue;
            }
            const content = decodeMarkdownBuffer(raw);
            await assertSafeNotePathTarget(root, destDir);
            await fs.mkdir(destDir, { recursive: true });
            const destPath = await allocateUniquePath(destDir, safeSeg, { spacedNumber: true });
            const safeDestPath = resolvePathInRoot(destPath, root);
            assertNotRootOrInternalNotePath(safeDestPath, root);
            await assertSafeNotePathTarget(root, safeDestPath);
            markSelfNoteWrite(safeDestPath);
            await atomicWriteFileSafe(safeDestPath, content);
            importedPaths.push(safeDestPath);
          }
        };

        await walkImport(resolvedSourceDir, importRootDest, 0);
        await syncAllNotesFtsBestEffort(root);
        return {
          success: true,
          importedCount: importedPaths.length,
          skippedCount,
          importedPaths,
        };
      });
    } catch (error) {
      return toErrorResult(error, '导入文件夹失败');
    }
  });

  registerHandle('notes:move', async (event, sourcePath: string, targetPath: string) => {
    try {
      assertMainWindowSender(event, 'notes:move');
      assertNoExternalWriteLease('notes:move');
      assertNoBackupInFlight();
      const root = await ensureRootExists();
      const safeSourcePath = resolvePathInRoot(sourcePath, root);
      assertNotRootOrInternalNotePath(safeSourcePath, root);
      const safeTargetPath = resolveAndValidateTargetPath(targetPath, root);
      let warning: string | undefined;
      await runInNotesRootQueue(root, async () => {
        assertNoExternalWriteLease('notes:move');
        assertNoBackupInFlight();
        await assertSafeNotePathTarget(root, safeSourcePath);
        await assertSafeNotePathTarget(root, safeTargetPath);
        const sourceStat = await fs.stat(safeSourcePath).catch(() => null);
        if (sourceStat && !sourceStat.isDirectory() && !isMarkdownFileName(safeTargetPath)) {
          throw createNotesError('INVALID_PATH', '笔记文件必须使用 .md 扩展名');
        }
        await assertValidMoveTarget(safeSourcePath, safeTargetPath);
        markSelfNoteWrite(safeSourcePath);
        markSelfNoteWrite(safeTargetPath);
        await renameWithRetry(safeSourcePath, safeTargetPath);
        try {
          await migrateNotesMetaOnPathChange(root, safeSourcePath, safeTargetPath);
        } catch (metaError) {
          console.warn('[notes] Metadata migration after move failed:', metaError);
          warning = '笔记已移动，但标签与星标记录暂时未能同步，请稍后刷新检查';
        }
        const movedStat = await fs.stat(safeTargetPath).catch(() => null);
        if (movedStat?.isDirectory()) {
          await syncAllNotesFtsBestEffort(root);
        } else {
          removeNoteFtsBestEffort(root, safeSourcePath);
          await syncSingleNoteFtsBestEffort(root, safeTargetPath);
        }
      });
      return warning ? { success: true, warning } : { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to move note');
    }
  });

  registerHandle('notes:reveal', async (event, filePath: string) => {
    try {
      assertMainWindowSender(event, 'notes:reveal');
      assertNotesExternalOpenAllowed();
      const root = await ensureRootExists();
      const safePath = resolvePathInRoot(filePath, root);
      assertNotRootOrInternalNotePath(safePath, root, { allowRoot: true, allowConflictBackup: true });
      const realTarget = await assertSafeNotePathTarget(root, safePath, {
        allowRoot: true,
        allowConflictBackup: true,
      });
      await fs.access(realTarget);
      shell.showItemInFolder(realTarget);
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to reveal note');
    }
  });

  registerHandle('notes:open-path', async (event, targetPath: string) => {
    try {
      assertMainWindowSender(event, 'notes:open-path');
      assertNotesExternalOpenAllowed();
      const root = await ensureRootExists();
      const safePath = resolvePathInRoot(targetPath, root);
      assertNotRootOrInternalNotePath(safePath, root, { allowRoot: true, allowConflictBackup: true });
      await assertSafeNotePathTarget(root, safePath, { allowRoot: true, allowConflictBackup: true });
      const realRoot = await fs.realpath(root);
      const realTarget = await fs.realpath(safePath);
      assertNotRootOrInternalNotePath(realTarget, realRoot, { allowRoot: true, allowConflictBackup: true });
      const targetStat = await fs.stat(realTarget);
      if (!targetStat.isDirectory() && !(targetStat.isFile() && isMarkdownFileName(realTarget))) {
        throw createNotesError('INVALID_PATH', '仅支持打开文件夹或 Markdown 笔记文件');
      }
      const result = await shell.openPath(realTarget);
      if (result) {
        throw createNotesError('INVALID_PATH', result);
      }
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to open path');
    }
  });

  registerHandle('notes:import', async (event, sourcePath: string, targetDir?: string) => {
    try {
      assertMainWindowSender(event, 'notes:import');
      assertNoExternalWriteLease('notes:import');
      assertNoBackupInFlight();
      const root = await ensureRootExists();
      const resolvedTargetDir = resolvePathInRoot(targetDir || root, root);
      assertNotRootOrInternalNotePath(resolvedTargetDir, root, { allowRoot: true });
      if (typeof sourcePath !== 'string' || !sourcePath.trim()) {
        throw createNotesError('INVALID_PATH', '请选择要导入的 Markdown (.md) 文件');
      }

      const resolvedSourcePath = path.resolve(sourcePath);
      const sourceLstat = typeof fs.lstat === 'function'
        ? await fs.lstat(resolvedSourcePath).catch(() => null)
        : null;
      if (sourceLstat && typeof sourceLstat.isSymbolicLink === 'function' && sourceLstat.isSymbolicLink()) {
        throw createNotesError('INVALID_PATH', '不支持导入符号链接或快捷方式，请选择真实的 .md 文件');
      }
      const sourceStat = await fs.stat(resolvedSourcePath).catch(() => null);
      if (sourceStat && typeof sourceStat.isDirectory === 'function' && sourceStat.isDirectory()) {
        throw createNotesError('INVALID_PATH', '暂不支持直接导入文件夹，请拖入或选择 .md 格式的笔记文件');
      }
      if (!isMarkdownFileName(sourcePath)) {
        throw createNotesError('INVALID_PATH', '仅支持导入 Markdown (.md) 格式的文件，暂不支持文件夹或其他格式');
      }

      const baseName = validateNoteSegmentName(path.basename(resolvedSourcePath));
      if (sourceStat && typeof sourceStat.isFile === 'function' && !sourceStat.isFile()) {
        throw createNotesError('INVALID_PATH', '仅支持导入有效的 Markdown (.md) 文件，暂不支持文件夹或其他格式');
      }
      if (typeof sourceStat?.size === 'number' && sourceStat.size > MAX_NOTE_OPEN_BYTES) {
        throw createNotesError('INVALID_PATH', '导入文件过大（超过 20 MB），暂不支持导入');
      }
      const rawContent = await fs.readFile(resolvedSourcePath);
      const content = decodeMarkdownBuffer(rawContent);

      const destPath = await runInNotesRootQueue(root, async () => {
        assertNoExternalWriteLease('notes:import');
        assertNoBackupInFlight();
        await assertSafeNotePathTarget(root, resolvedTargetDir, { allowRoot: true });
        await fs.mkdir(resolvedTargetDir, { recursive: true });
        let nextDestPath = path.join(resolvedTargetDir, baseName);
        if (await pathExists(nextDestPath)) {
          const ext = path.extname(baseName);
          const stem = baseName.slice(0, baseName.length - ext.length);
          let index = 1;
          while (index <= 10_000 && await pathExists(path.join(resolvedTargetDir, `${stem} (${index})${ext}`))) {
            index += 1;
          }
          if (index > 10_000) {
            throw createNotesError('TARGET_ALREADY_EXISTS', '同名导入文件过多，请先重命名后再导入');
          }
          nextDestPath = path.join(resolvedTargetDir, `${stem} (${index})${ext}`);
        }

        const safeDestPath = resolvePathInRoot(nextDestPath, root);
        assertNotRootOrInternalNotePath(safeDestPath, root);
        await assertSafeNotePathTarget(root, safeDestPath);
        markSelfNoteWrite(safeDestPath);
        await atomicWriteFileSafe(safeDestPath, content);
        await syncSingleNoteFtsBestEffort(root, safeDestPath, content);
        return safeDestPath;
      });
      return { success: true, importedPath: destPath };
    } catch (error) {
      return toErrorResult(error, 'Failed to import markdown');
    }
  });

  registerHandle('notes:export-pdf', async (event, options: { filePath: string }) => {
    try {
      assertMainWindowSender(event, 'notes:export-pdf');
      assertNotesExternalOpenAllowed();
    } catch (error) {
      return toErrorResult(error, 'Failed to export PDF');
    }

    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) {
      return toErrorResult(
        createNotesError('EXPORT_WINDOW_UNAVAILABLE', 'No source window found'),
        'Failed to export PDF',
      );
    }

    if (isExportingPdf) {
      return {
        success: false as const,
        code: 'EXPORT_IN_PROGRESS',
        error: '正在导出 PDF，请稍候完成',
      };
    }

    isExportingPdf = true;
    try {
      const root = await ensureRootExists();
      if (!options?.filePath) {
        throw createNotesError('INVALID_EXPORT_TARGET', 'No note file path was provided for export');
      }

      const safeFilePath = resolvePathInRoot(options.filePath, root);
      assertNotRootOrInternalNotePath(safeFilePath, root);
      await assertSafeNotePathTarget(root, safeFilePath);
      await assertWritableNoteTarget(safeFilePath);
      const defaultPdfName = `${path.basename(safeFilePath, path.extname(safeFilePath))}.pdf`;
      const saveDialogResult = await dialog.showSaveDialog(win, {
        title: '导出为 PDF',
        defaultPath: defaultPdfName,
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });

      if (saveDialogResult.canceled || !saveDialogResult.filePath) {
        return { success: false, canceled: true };
      }

      try {
        const noteStat = await fs.stat(safeFilePath);
        if (typeof noteStat.size === 'number' && noteStat.size > MAX_NOTE_OPEN_BYTES) {
          throw createNotesError('INVALID_EXPORT_TARGET', '笔记文件过大（超过 20 MB），暂不支持导出 PDF');
        }
        const markdown = decodeMarkdownBuffer(await fs.readFile(safeFilePath));
        const localFilePaths = Array.from(
          new Set(
            extractNoteImageSources(markdown)
              .map((src) => resolveNoteImageFilePath(src, safeFilePath, root))
              .filter((p): p is string => Boolean(p)),
          ),
        );
        if (localFilePaths.length > 0) {
          authorizeMediaFilesForSession(localFilePaths, {
            userDataDir: app.getPath('userData'),
          });
        }
      } catch {
        // Best-effort pre-authorization; export still proceeds for notes without readable local media.
      }

      return await exportNoteToPdf({
        sourceWindow: win,
        noteFilePath: safeFilePath,
        outputPath: saveDialogResult.filePath,
        notesRoot: root,
      });
    } catch (error) {
      return toErrorResult(error, 'Failed to export PDF');
    } finally {
      isExportingPdf = false;
    }
  });

  registerHandle('notes:get-root', async (event) => {
    assertNotesReadSender(event, 'notes:get-root');
    return getNotesRoot();
  });

  registerHandle('notes:set-root', async (event, nextRootPath: string) => {
    try {
      assertMainWindowSender(event, 'notes:set-root');
      assertNoExternalWriteLease('notes:set-root');
      assertNoBackupInFlight();
      if (process.env.LM_NOTES_ROOT?.trim()) {
        throw createNotesError('INVALID_PATH', '当前运行环境已通过 LM_NOTES_ROOT 固定笔记目录，暂不允许切换');
      }
      if (typeof nextRootPath !== 'string') {
        throw createNotesError('INVALID_PATH', '笔记根目录路径无效');
      }
      const trimmedRoot = nextRootPath.trim();
      if (!trimmedRoot || trimmedRoot.includes('\0')) {
        throw createNotesError('INVALID_PATH', '笔记根目录不能为空且不能包含空字符');
      }
      if (!path.isAbsolute(trimmedRoot)) {
        throw createNotesError('INVALID_PATH', '笔记根目录必须是绝对路径');
      }
      const resolvedRoot = path.resolve(trimmedRoot);
      const parsedFsRoot = path.parse(resolvedRoot).root;
      if (path.resolve(parsedFsRoot) === resolvedRoot) {
        throw createNotesError('INVALID_PATH', '不能直接将磁盘根目录设为笔记目录');
      }
      if (typeof mediaAccessModule.isSensitiveMediaPath === 'function') {
        const sensitive = mediaAccessModule.isSensitiveMediaPath(trimmedRoot, {
          userDataDir: app.getPath('userData'),
          allowUserDataMediaSubdir: false,
        });
        if (sensitive) {
          throw createNotesError('INVALID_PATH', '不能选择系统目录、网络路径或应用数据目录作为笔记目录');
        }
      }
      const journalRoot = path.resolve(getJournalRoot());
      const isCaseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
      const normalizeForOverlap = (target: string): string => {
        const normalized = path.resolve(target);
        return isCaseInsensitive ? normalized.toLowerCase() : normalized;
      };
      const isEqualOrInside = (child: string, parent: string): boolean => {
        const rel = path.relative(normalizeForOverlap(parent), normalizeForOverlap(child));
        return rel === '' || !isRelativePathOutside(rel);
      };
      if (isEqualOrInside(resolvedRoot, journalRoot) || isEqualOrInside(journalRoot, resolvedRoot)) {
        throw createNotesError('INVALID_PATH', '笔记目录不能与日记库目录相同或互相包含');
      }

      const realJournal = typeof fs.realpath === 'function'
        ? await fs.realpath(journalRoot).catch(() => journalRoot)
        : journalRoot;
      const existingLstat = await fs.lstat(resolvedRoot).catch(() => null);
      if (existingLstat) {
        if (existingLstat.isSymbolicLink()) {
          throw createNotesError('INVALID_PATH', '不能将符号链接设为笔记目录');
        }
        if (!existingLstat.isDirectory()) {
          throw createNotesError('INVALID_PATH', '目标路径已存在且不是文件夹');
        }
        const realNotes = typeof fs.realpath === 'function'
          ? await fs.realpath(resolvedRoot)
          : resolvedRoot;
        if (
          typeof mediaAccessModule.isSensitiveMediaPath === 'function'
          && mediaAccessModule.isSensitiveMediaPath(realNotes, {
            userDataDir: app.getPath('userData'),
            allowUserDataMediaSubdir: false,
          })
        ) {
          throw createNotesError('INVALID_PATH', '不能选择系统目录、网络路径或应用数据目录作为笔记目录');
        }
        if (isEqualOrInside(realNotes, realJournal) || isEqualOrInside(realJournal, realNotes)) {
          throw createNotesError('INVALID_PATH', '笔记目录不能与日记库目录相同或互相包含');
        }
      } else {
        let ancestorCursor = path.dirname(resolvedRoot);
        while (true) {
          const ancestorLstat = await fs.lstat(ancestorCursor).catch(() => null);
          if (ancestorLstat) {
            if (ancestorLstat.isSymbolicLink()) {
              throw createNotesError('INVALID_PATH', '目标笔记目录的上级路径包含符号链接，已拒绝设置');
            }
            if (typeof fs.realpath === 'function') {
              const realAncestor = await fs.realpath(ancestorCursor);
              if (
                typeof mediaAccessModule.isSensitiveMediaPath === 'function'
                && mediaAccessModule.isSensitiveMediaPath(
                  path.join(realAncestor, path.relative(ancestorCursor, resolvedRoot)),
                  {
                    userDataDir: app.getPath('userData'),
                    allowUserDataMediaSubdir: false,
                  },
                )
              ) {
                throw createNotesError('INVALID_PATH', '不能选择系统目录、网络路径或应用数据目录作为笔记目录');
              }
              const reconstructed = path.join(realAncestor, path.relative(ancestorCursor, resolvedRoot));
              if (isEqualOrInside(reconstructed, realJournal) || isEqualOrInside(realJournal, reconstructed)) {
                throw createNotesError('INVALID_PATH', '笔记目录不能与日记库目录相同或互相包含');
              }
            }
            break;
          }
          const parent = path.dirname(ancestorCursor);
          if (parent === ancestorCursor) {
            break;
          }
          ancestorCursor = parent;
        }
      }

      const previousRoot = getNotesRoot();
      if (!isSameNotesRoot(previousRoot, resolvedRoot)) {
        await drainNotesRootQueue(previousRoot);
      }
      await runInNotesRootQueue(resolvedRoot, async () => {
        assertNoExternalWriteLease('notes:set-root');
        assertNoBackupInFlight();
        if (!isSameNotesRoot(getNotesRoot(), previousRoot)) {
          throw createNotesError('INVALID_PATH', '笔记工作区已在并发操作中切换，请重试');
        }
        await fs.mkdir(resolvedRoot, { recursive: true });
        getNotesConfigStore().set('notesRootPath', resolvedRoot);
        notesFtsInitialized = false;
        await syncAllNotesFtsBestEffort(resolvedRoot);
        startNotesWatcher(resolvedRoot);
      });
      broadcastNotesChanged();
      return { success: true, rootPath: resolvedRoot };
    } catch (error) {
      return toErrorResult(error, 'Failed to set notes root');
    }
  });

  registerHandle(
    'notes:save-image-asset',
    async (
      event,
      payload: { noteFilePath?: unknown; bytes?: unknown } | undefined,
    ) => {
      try {
        assertMainWindowSender(event, 'notes:save-image-asset');
        assertNoExternalWriteLease('notes:save-image-asset');
        assertNoBackupInFlight();
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw createNotesError('INVALID_PATH', '保存图片参数无效');
        }
        const rawNotePath = typeof payload.noteFilePath === 'string' ? payload.noteFilePath.trim() : '';
        if (!rawNotePath) {
          throw createNotesError('INVALID_PATH', '缺少当前笔记路径，无法保存图片');
        }
        const rawBytes = payload.bytes;
        let buffer: Buffer;
        if (Buffer.isBuffer(rawBytes)) {
          buffer = rawBytes;
        } else if (rawBytes instanceof Uint8Array) {
          buffer = Buffer.from(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
        } else if (rawBytes instanceof ArrayBuffer) {
          buffer = Buffer.from(rawBytes);
        } else if (ArrayBuffer.isView(rawBytes)) {
          buffer = Buffer.from(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
        } else {
          throw createNotesError('INVALID_PATH', '图片字节数据无效');
        }

        const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
        if (buffer.byteLength <= 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
          throw createNotesError('INVALID_PATH', '图片体积无效或超过 20 MB 上限');
        }
        const detectedExt = detectImageFormatFromBuffer(buffer);
        if (!detectedExt) {
          throw createNotesError('INVALID_PATH', '仅支持 PNG/JPG/WEBP/GIF/BMP/AVIF 图片格式');
        }

        const root = await ensureRootExists();
        const safeNotePath = resolvePathInRoot(rawNotePath, root);
        assertNotRootOrInternalNotePath(safeNotePath, root);
        validateRelativeNoteSegments(safeNotePath, root);

        const saved = await runInNotesRootQueue(root, async () => {
          assertNoExternalWriteLease('notes:save-image-asset');
          assertNoBackupInFlight();
          await assertSafeNotePathTarget(root, safeNotePath);
          await assertWritableNoteTarget(safeNotePath);
          const noteDir = path.dirname(safeNotePath);
          const assetsDir = resolvePathInRoot(path.join(noteDir, 'assets'), root);
          assertNotRootOrInternalNotePath(assetsDir, root);
          const assetsSymlinkCheck = await assertNoSymlinkSegments(path.resolve(root), assetsDir);
          if (!assetsSymlinkCheck.ok) {
            throw createNotesError('INVALID_PATH', '图片目录包含符号链接，已阻止写入');
          }
          await fs.mkdir(assetsDir, { recursive: true });
          const realRoot = typeof fs.realpath === 'function'
            ? await fs.realpath(root)
            : path.resolve(root);
          const realAssetsDir = typeof fs.realpath === 'function'
            ? await fs.realpath(assetsDir)
            : path.resolve(assetsDir);
          if (!assertRealRelativePathSafe(realRoot, realAssetsDir).ok) {
            throw createNotesError('INVALID_PATH', '图片目录超出笔记根目录，已阻止写入');
          }
          const uniqueName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${detectedExt}`;
          const destPath = resolvePathInRoot(path.join(assetsDir, uniqueName), root);
          const destSymlinkCheck = await assertNoSymlinkSegments(path.resolve(root), destPath);
          if (!destSymlinkCheck.ok) {
            throw createNotesError('INVALID_PATH', '图片目标路径包含符号链接，已阻止写入');
          }
          markSelfNoteWrite(destPath);
          await atomicWriteFileSafe(destPath, buffer);
          authorizeMediaFilesForSession([destPath], {
            userDataDir: app.getPath('userData'),
            allowSvg: false,
          });
          return {
            filePath: destPath,
            relativePath: `./assets/${uniqueName}`,
          };
        });

        return {
          success: true as const,
          relativePath: saved.relativePath,
          filePath: saved.filePath,
        };
      } catch (error) {
        return toErrorResult(error, '保存图片失败');
      }
    },
  );

  registerHandle('notes:search', async (event, query: string, options?: { limit?: number }) => {
    try {
      assertNotesReadSender(event, 'notes:search');
      const root = await ensureRootExists();
      const results = await searchNotes(root, query, options);
      return { success: true, results };
    } catch (error) {
      return toErrorResult(error, 'Failed to search notes');
    }
  });
};
