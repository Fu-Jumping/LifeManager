import * as electron from 'electron';
import type {
  BrowserWindow as ElectronBrowserWindow,
  WebContents as ElectronWebContents,
} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import Store from 'electron-store';
import { fileURLToPath } from 'node:url';
import { toAppUserFriendlyError } from '../src/shared/userFacingErrors';

const { app, BrowserWindow, dialog, ipcMain, shell } = electron;

const store = new Store({ projectName: 'lifemanager' });
const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

type NotesErrorCode =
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

type NotesError = Error & { code?: NotesErrorCode };

const createNotesError = (code: NotesErrorCode, message: string): NotesError => {
  const error = new Error(message) as NotesError;
  error.code = code;
  return error;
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
  const customPath = store.get('notesRootPath') as string | undefined;
  if (customPath) {
    return path.resolve(customPath);
  }

  return path.join(app.getPath('documents'), 'LifeManager', 'Notes');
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

const resolveAndValidateTargetPath = (rawTargetPath: string, rootPath: string): string => {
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

export const resolvePathInRoot = (inputPath: string, rootPath: string): string => {
  const resolvedRoot = path.resolve(rootPath);
  const candidate = path.isAbsolute(inputPath)
    ? path.resolve(inputPath)
    : path.resolve(resolvedRoot, inputPath);

  if (!isPathWithinRoot(candidate, resolvedRoot)) {
    throw createNotesError('INVALID_PATH', 'Path is outside notes root');
  }

  return candidate;
};

export const pathExists = async (targetPath: string): Promise<boolean> => {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

export const ensureRootExists = async () => {
  const root = getNotesRoot();
  try {
    await fs.access(root);
  } catch {
    await fs.mkdir(root, { recursive: true });
  }
  return root;
};

const NOTES_META_DIR = '.lifemanager';
const NOTES_META_FILE = 'note-meta.json';

const getNotesMetaPath = (root: string) => path.join(root, NOTES_META_DIR, NOTES_META_FILE);

const normalizeNotesMeta = (value: unknown): NotesLibraryMeta => {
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

const migrateNotesMetaOnPathChange = async (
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
    await writeNotesMeta({ version: 1, docs: nextDocs });
  }
};

const cleanupNotesMetaOnDelete = async (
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
    await writeNotesMeta({ version: 1, docs: nextDocs });
  }
};

export const readNotesMeta = async (): Promise<NotesLibraryMeta> => {
  const root = await ensureRootExists();
  try {
    const raw = await fs.readFile(getNotesMetaPath(root), 'utf-8');
    return normalizeNotesMeta(JSON.parse(raw));
  } catch {
    return { version: 1, docs: {} };
  }
};

export const writeNotesMeta = async (meta: NotesLibraryMeta): Promise<void> => {
  const root = await ensureRootExists();
  const metaDir = path.join(root, NOTES_META_DIR);
  await fs.mkdir(metaDir, { recursive: true });
  await fs.writeFile(getNotesMetaPath(root), JSON.stringify(normalizeNotesMeta(meta), null, 2), 'utf-8');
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

export const assertWritableNoteTarget = async (targetPath: string) => {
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

export const assertValidMoveTarget = async (sourcePath: string, targetPath: string) => {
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

const loadNotesExportWindow = async (exportWindow: ElectronBrowserWindow, noteFilePath: string) => {
  if (process.env.VITE_DEV_SERVER_URL) {
    const exportUrl = new URL(process.env.VITE_DEV_SERVER_URL);
    exportUrl.search = new URLSearchParams({
      'notes-export': '1',
      filePath: noteFilePath,
    }).toString();
    await exportWindow.loadURL(exportUrl.toString());
    return;
  }

  await exportWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
    query: {
      'notes-export': '1',
      filePath: noteFilePath,
    },
  });
};

const createNotesExportWindow = (sourceWindow?: ElectronBrowserWindow | null) => {
  return new BrowserWindow({
    width: 900,
    height: 1200,
    show: false,
    autoHideMenuBar: true,
    parent: sourceWindow ?? undefined,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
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

const createExportViewReadyWaiter = (exportWindow: ElectronBrowserWindow, timeoutMs = 5000) => {
  let settled = false;
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let readyListener: ((event: { sender: ElectronWebContents }, payload?: unknown) => void) | null = null;
  let errorListener: ((event: { sender: ElectronWebContents }, payload?: unknown) => void) | null = null;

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
  };

  const promise = new Promise<void>((resolve, reject) => {
    readyListener = (event: { sender: ElectronWebContents }, payload?: unknown) => {
      if (event.sender !== exportWindow.webContents || settled) return;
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
      if (event.sender !== exportWindow.webContents || settled) return;
      settled = true;
      cleanup();
      reject(createNotesError('EXPORT_VIEW_FAILED', extractExportErrorMessage(payload)));
    };

    timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createNotesError('EXPORT_VIEW_TIMEOUT', 'Notes export view did not become ready in time'));
    }, timeoutMs);

    ipcMain.on('notes:export-view-ready', readyListener);
    ipcMain.on('notes:export-view-error', errorListener);
  });

  const cancel = () => {
    settled = true;
    cleanup();
  };

  return { promise, cancel };
};

export const waitForExportViewReady = (exportWindow: ElectronBrowserWindow, timeoutMs = 5000) => {
  return createExportViewReadyWaiter(exportWindow, timeoutMs).promise;
};

export const exportNoteToPdf = async ({
  sourceWindow,
  noteFilePath,
  outputPath,
}: {
  sourceWindow?: ElectronBrowserWindow | null;
  noteFilePath: string;
  outputPath: string;
}) => {
  const exportWindow = createNotesExportWindow(sourceWindow);
  const { promise: readyPromise, cancel: cancelReadyWait } = createExportViewReadyWaiter(exportWindow);
  readyPromise.catch(() => undefined);

  try {
    await loadNotesExportWindow(exportWindow, noteFilePath);
    await readyPromise;

    const data = await exportWindow.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
    });

    await fs.writeFile(outputPath, data);
    return {
      success: true as const,
      filePath: outputPath,
    };
  } finally {
    cancelReadyWait();
    exportWindow.close();
  }
};

const registerHandle = (channel: string, handler: Parameters<typeof ipcMain.handle>[1]) => {
  ipcMain.removeHandler?.(channel);
  ipcMain.handle(channel, handler);
};

export const setupNotesHandlers = () => {
  registerHandle('notes:read-meta', async () => {
    try {
      const meta = await readNotesMeta();
      return { success: true, meta };
    } catch (error) {
      return toErrorResult(error, 'Failed to read notes metadata');
    }
  });

  registerHandle('notes:write-meta', async (_event, meta: NotesLibraryMeta) => {
    try {
      await writeNotesMeta(meta);
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to write notes metadata');
    }
  });

  registerHandle('notes:read-dir', async () => {
    try {
      const root = await ensureRootExists();
      const tree = await buildFileTree(root);
      return { success: true, rootPath: root, data: tree };
    } catch (error) {
      console.error('notes:read-dir failed', error);
      return toErrorResult(error, 'Failed to read notes directory');
    }
  });

  registerHandle('notes:read-file', async (_event, filePath: string) => {
    try {
      const root = await ensureRootExists();
      const safePath = resolvePathInRoot(filePath, root);
      const content = await fs.readFile(safePath, 'utf-8');
      return { success: true, content };
    } catch (error) {
      return toErrorResult(error, 'Failed to read note');
    }
  });

  registerHandle('notes:write-file', async (_event, filePath: string, content: string) => {
    try {
      const root = await ensureRootExists();
      const safePath = resolvePathInRoot(filePath, root);
      await assertWritableNoteTarget(safePath);
      await fs.writeFile(safePath, content, 'utf-8');
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to write note');
    }
  });

  registerHandle('notes:create', async (_event, targetPath: string, type: 'file' | 'directory') => {
    try {
      const root = await ensureRootExists();
      const safeTargetPath = resolveAndValidateTargetPath(targetPath, root);

      if (type === 'directory') {
        if (await pathExists(safeTargetPath)) {
          throw createNotesError('TARGET_ALREADY_EXISTS', '目标文件夹已存在');
        }
        await fs.mkdir(safeTargetPath, { recursive: true });
      } else {
        if (await pathExists(safeTargetPath)) {
          throw createNotesError('TARGET_ALREADY_EXISTS', 'Note already exists');
        }
        await fs.writeFile(safeTargetPath, '', 'utf-8');
      }

      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to create note');
    }
  });

  registerHandle('notes:rename', async (_event, oldPath: string, newPath: string) => {
    try {
      const root = await ensureRootExists();
      const safeOldPath = resolvePathInRoot(oldPath, root);
      const safeNewPath = resolveAndValidateTargetPath(newPath, root);
      await assertValidMoveTarget(safeOldPath, safeNewPath);
      await fs.rename(safeOldPath, safeNewPath);
      await migrateNotesMetaOnPathChange(root, safeOldPath, safeNewPath);
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to rename note');
    }
  });

  registerHandle('notes:delete', async (_event, filePath: string) => {
    try {
      const root = await ensureRootExists();
      const safePath = resolvePathInRoot(filePath, root);
      await shell.trashItem(safePath);
      await cleanupNotesMetaOnDelete(root, safePath);
      return { success: true };
    } catch {
      try {
        const root = await ensureRootExists();
        const safePath = resolvePathInRoot(filePath, root);
        const stat = await fs.stat(safePath);
        if (stat.isDirectory()) {
          await fs.rm(safePath, { recursive: true, force: true });
        } else {
          await fs.unlink(safePath);
        }
        await cleanupNotesMetaOnDelete(root, safePath);
        return { success: true };
      } catch (error) {
        return toErrorResult(error, 'Failed to delete note');
      }
    }
  });

  registerHandle('notes:move', async (_event, sourcePath: string, targetPath: string) => {
    try {
      const root = await ensureRootExists();
      const safeSourcePath = resolvePathInRoot(sourcePath, root);
      const safeTargetPath = resolveAndValidateTargetPath(targetPath, root);
      await assertValidMoveTarget(safeSourcePath, safeTargetPath);
      await fs.rename(safeSourcePath, safeTargetPath);
      await migrateNotesMetaOnPathChange(root, safeSourcePath, safeTargetPath);
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to move note');
    }
  });

  registerHandle('notes:reveal', async (_event, filePath: string) => {
    try {
      const root = await ensureRootExists();
      const safePath = resolvePathInRoot(filePath, root);
      await fs.access(safePath);
      shell.showItemInFolder(safePath);
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to reveal note');
    }
  });

  registerHandle('notes:open-path', async (_event, targetPath: string) => {
    try {
      const root = await ensureRootExists();
      const safePath = resolvePathInRoot(targetPath, root);
      const result = await shell.openPath(safePath);
      if (result) {
        throw createNotesError('INVALID_PATH', result);
      }
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to open path');
    }
  });

  registerHandle('notes:import', async (_event, sourcePath: string, targetDir?: string) => {
    try {
      const root = await ensureRootExists();
      const resolvedTargetDir = resolvePathInRoot(targetDir || root, root);
      if (!isMarkdownFileName(sourcePath)) {
        throw createNotesError('INVALID_PATH', 'Only .md files are supported');
      }

      const resolvedSourcePath = path.resolve(sourcePath);
      await fs.mkdir(resolvedTargetDir, { recursive: true });
      const content = await fs.readFile(resolvedSourcePath, 'utf-8');
      const baseName = path.basename(resolvedSourcePath);

      let destPath = path.join(resolvedTargetDir, baseName);
      if (await pathExists(destPath)) {
        const ext = path.extname(baseName);
        const stem = baseName.slice(0, baseName.length - ext.length);
        let index = 1;
        while (await pathExists(path.join(resolvedTargetDir, `${stem} (${index})${ext}`))) {
          index += 1;
        }
        destPath = path.join(resolvedTargetDir, `${stem} (${index})${ext}`);
      }

      await fs.writeFile(destPath, content, 'utf-8');
      return { success: true, importedPath: destPath };
    } catch (error) {
      return toErrorResult(error, 'Failed to import markdown');
    }
  });

  registerHandle('notes:export-pdf', async (event, options: { filePath: string }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) {
      return toErrorResult(
        createNotesError('EXPORT_WINDOW_UNAVAILABLE', 'No source window found'),
        'Failed to export PDF',
      );
    }

    try {
      const root = await ensureRootExists();
      if (!options?.filePath) {
        throw createNotesError('INVALID_EXPORT_TARGET', 'No note file path was provided for export');
      }

      const safeFilePath = resolvePathInRoot(options.filePath, root);
      const defaultPdfName = `${path.basename(safeFilePath, path.extname(safeFilePath))}.pdf`;
      const saveDialogResult = await dialog.showSaveDialog(win, {
        title: '导出为 PDF',
        defaultPath: defaultPdfName,
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });

      if (saveDialogResult.canceled || !saveDialogResult.filePath) {
        return { success: false, canceled: true };
      }

      return await exportNoteToPdf({
        sourceWindow: win,
        noteFilePath: safeFilePath,
        outputPath: saveDialogResult.filePath,
      });
    } catch (error) {
      return toErrorResult(error, 'Failed to export PDF');
    }
  });

  registerHandle('notes:get-root', async () => {
    return getNotesRoot();
  });

  registerHandle('notes:set-root', async (_event, nextRootPath: string) => {
    try {
      if (!nextRootPath || typeof nextRootPath !== 'string') {
        throw createNotesError('INVALID_PATH', 'Invalid notes root path');
      }

      const resolvedRoot = path.resolve(nextRootPath);
      await fs.mkdir(resolvedRoot, { recursive: true });
      store.set('notesRootPath', resolvedRoot);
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
