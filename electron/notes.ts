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
  assertMainWindowSender,
  registerAuxiliaryWindowSender,
  unregisterAuxiliaryWindowSender,
} from './ipcSenderGuard';
import { fileURLToPath } from 'node:url';
import { toAppUserFriendlyError } from '../src/shared/userFacingErrors';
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
  isNotesExportSenderUrl,
} from './mediaAccess';
import { atomicWriteFileSafe } from './external/atomicFile';
import type { ExternalWriteLeaseGuard } from './external/bridgeContract';
import { attachWindowNavigationGuards } from './windowNavigationGuard';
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
  isMarkdownFileName,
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
  isMarkdownFileName,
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

  return path.join(app.getPath('documents'), 'LifeManager', 'Notes');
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
  if (process.env.VITE_DEV_SERVER_URL) {
    const exportUrl = new URL(process.env.VITE_DEV_SERVER_URL);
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
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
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

  const direct = localMediaSourceToFilePath(decoded);
  if (direct) {
    return direct;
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
  const now = Date.now();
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
    if (expiresAt > Date.now()) {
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
    return parsed.searchParams.get('notes-export') === '1' || parsed.searchParams.get('focusFloating') === '1';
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
  const flattenedStem = relWithoutExt.replace(/[\\/]+/g, '__').replace(/^\.+/, '') || 'note';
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

export const setupNotesHandlers = () => {
  notesHandlersRegistered = true;
  try {
    startNotesWatcher(getNotesRoot());
  } catch {
    // Best-effort initial watch setup.
  }

  registerHandle('notes:read-meta', async () => {
    try {
      const root = await ensureRootExists();
      const detail = await runInNotesRootQueue(root, () => readNotesMetaDetailedFromRoot(root));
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
          corruptBackupPath: detail.corruptBackupPath,
          warning: '笔记标签配置文件格式损坏，已自动备份原文件并重置为空配置',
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

  registerHandle('notes:read-dir', async () => {
    try {
      const root = await ensureRootExists();
      const tree = await runInNotesRootQueue(root, () => buildFileTree(root));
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

  registerHandle('notes:read-file', async (_event, filePath: string) => {
    try {
      const root = await ensureRootExists();
      if (typeof filePath !== 'string' || !filePath.trim()) {
        throw createNotesError('INVALID_PATH', '名称不能为空');
      }
      const safePath = resolvePathInRoot(filePath, root);
      assertNotRootOrInternalNotePath(safePath, root);
      validateRelativeNoteSegments(safePath, root);
      const fileData = await runInNotesRootQueue(root, async () => {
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
        const safePath = resolvePathInRoot(filePath, root);
        assertNotRootOrInternalNotePath(safePath, root);
        validateRelativeNoteSegments(safePath, root);
        return await runInNotesRootQueue(root, async () => {
          assertNoExternalWriteLease('notes:write-file');
          assertNoBackupInFlight();
          await assertWritableNoteTarget(safePath);

          const diskRaw = await fs.readFile(safePath);
          const diskContent = decodeMarkdownBuffer(diskRaw);
          const stat = await fs.stat(safePath).catch(() => null);
          const diskSha256 = computeNoteSha256(diskContent);

          if (!options?.forceOverwrite) {
            const hasExpectedSha =
              typeof options?.expectedSha256 === 'string' && options.expectedSha256.length > 0;
            const shaMismatch = hasExpectedSha && diskSha256 !== options!.expectedSha256;
            const mtimeMismatch =
              !hasExpectedSha
              && typeof options?.expectedMtimeMs === 'number'
              && typeof stat?.mtimeMs === 'number'
              && Math.abs(stat.mtimeMs - options.expectedMtimeMs) > 1;

            if ((shaMismatch || mtimeMismatch) && diskContent !== content) {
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
        if (type === 'directory') {
          if (await pathExists(safeTargetPath)) {
            throw createNotesError('TARGET_ALREADY_EXISTS', '目标文件夹已存在');
          }
          await fs.mkdir(safeTargetPath, { recursive: true });
        } else {
          if (await pathExists(safeTargetPath)) {
            throw createNotesError('TARGET_ALREADY_EXISTS', 'Note already exists');
          }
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
      await runInNotesRootQueue(root, async () => {
        assertNoExternalWriteLease('notes:rename');
        assertNoBackupInFlight();
        const sourceStat = await fs.stat(safeOldPath).catch(() => null);
        if (sourceStat && !sourceStat.isDirectory() && !isMarkdownFileName(safeNewPath)) {
          throw createNotesError('INVALID_PATH', '笔记文件必须使用 .md 扩展名');
        }
        await assertValidMoveTarget(safeOldPath, safeNewPath);
        await renameWithRetry(safeOldPath, safeNewPath);
        try {
          await migrateNotesMetaOnPathChange(root, safeOldPath, safeNewPath);
        } catch (metaError) {
          console.warn('[notes] Metadata migration after rename failed:', metaError);
        }
        const renamedStat = await fs.stat(safeNewPath).catch(() => null);
        if (renamedStat?.isDirectory()) {
          await syncAllNotesFtsBestEffort(root);
        } else {
          removeNoteFtsBestEffort(root, safeOldPath);
          await syncSingleNoteFtsBestEffort(root, safeNewPath);
        }
      });
      return { success: true };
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
        const deletingStat = await fs.stat(safePath).catch(() => null);
        const isDir = deletingStat?.isDirectory() ?? false;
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
        return { success: true };
      });
    } catch (error) {
      return toErrorResult(error, 'Failed to delete note');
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
      await runInNotesRootQueue(root, async () => {
        assertNoExternalWriteLease('notes:move');
        assertNoBackupInFlight();
        const sourceStat = await fs.stat(safeSourcePath).catch(() => null);
        if (sourceStat && !sourceStat.isDirectory() && !isMarkdownFileName(safeTargetPath)) {
          throw createNotesError('INVALID_PATH', '笔记文件必须使用 .md 扩展名');
        }
        await assertValidMoveTarget(safeSourcePath, safeTargetPath);
        await renameWithRetry(safeSourcePath, safeTargetPath);
        try {
          await migrateNotesMetaOnPathChange(root, safeSourcePath, safeTargetPath);
        } catch (metaError) {
          console.warn('[notes] Metadata migration after move failed:', metaError);
        }
        const movedStat = await fs.stat(safeTargetPath).catch(() => null);
        if (movedStat?.isDirectory()) {
          await syncAllNotesFtsBestEffort(root);
        } else {
          removeNoteFtsBestEffort(root, safeSourcePath);
          await syncSingleNoteFtsBestEffort(root, safeTargetPath);
        }
      });
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to move note');
    }
  });

  registerHandle('notes:reveal', async (_event, filePath: string) => {
    try {
      const root = await ensureRootExists();
      const safePath = resolvePathInRoot(filePath, root);
      assertNotRootOrInternalNotePath(safePath, root, { allowRoot: true, allowConflictBackup: true });
      await fs.access(safePath);
      shell.showItemInFolder(safePath);
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to reveal note');
    }
  });

  registerHandle('notes:open-path', async (event, targetPath: string) => {
    try {
      assertMainWindowSender(event, 'notes:open-path');
      const root = await ensureRootExists();
      const safePath = resolvePathInRoot(targetPath, root);
      assertNotRootOrInternalNotePath(safePath, root, { allowRoot: true, allowConflictBackup: true });
      const realRoot = await fs.realpath(root).catch(() => path.resolve(root));
      const realTarget = await fs.realpath(safePath).catch(() => safePath);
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

        await atomicWriteFileSafe(nextDestPath, content);
        await syncSingleNoteFtsBestEffort(root, nextDestPath, content);
        return nextDestPath;
      });
      return { success: true, importedPath: destPath };
    } catch (error) {
      return toErrorResult(error, 'Failed to import markdown');
    }
  });

  registerHandle('notes:export-pdf', async (event, options: { filePath: string }) => {
    try {
      assertMainWindowSender(event, 'notes:export-pdf');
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

  registerHandle('notes:get-root', async () => {
    return getNotesRoot();
  });

  registerHandle('notes:set-root', async (event, nextRootPath: string) => {
    try {
      assertMainWindowSender(event, 'notes:set-root');
      assertNoExternalWriteLease('notes:set-root');
      assertNoBackupInFlight();
      if (!nextRootPath || typeof nextRootPath !== 'string') {
        throw createNotesError('INVALID_PATH', 'Invalid notes root path');
      }

      const previousRoot = getNotesRoot();
      const resolvedRoot = path.resolve(nextRootPath);
      if (!isSameNotesRoot(previousRoot, resolvedRoot)) {
        await drainNotesRootQueue(previousRoot);
      }
      await runInNotesRootQueue(resolvedRoot, async () => {
        assertNoExternalWriteLease('notes:set-root');
        assertNoBackupInFlight();
        await fs.mkdir(resolvedRoot, { recursive: true });
        getNotesConfigStore().set('notesRootPath', resolvedRoot);
        notesFtsInitialized = false;
        await syncAllNotesFtsBestEffort(resolvedRoot);
        startNotesWatcher(resolvedRoot);
      });
      return { success: true, rootPath: resolvedRoot };
    } catch (error) {
      return toErrorResult(error, 'Failed to set notes root');
    }
  });

  registerHandle('notes:search', async (_event, query: string, options?: { limit?: number }) => {
    try {
      const root = await ensureRootExists();
      const results = await searchNotes(root, query, options);
      return { success: true, results };
    } catch (error) {
      return toErrorResult(error, 'Failed to search notes');
    }
  });
};
