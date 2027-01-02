import crypto from 'node:crypto';
import fsSync, { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { atomicWriteFileSafe } from '../external/atomicFile';
import { normalizeWebSearchConfig } from '../ai/webSearchConfig';
import { normalizeFocusFloatingDisplaySettings } from '../../src/focus-floating/focusFloatingDisplaySettings';
import type { DBData } from '../../src/types';
import {
  BACKUP_FORMAT_VERSION,
  type BackupEntryDigest,
  type BackupExportResult,
  type BackupInspectionResult,
  type BackupManifest,
  type BackupPreferencesPayload,
  type BackupRendererPrefs,
  type BackupRestoreResult,
  type BackupSafeStorePrefs,
  type BackupSummaryCounts,
} from '../../src/types/backup';
import {
  decodeEntityRows,
  decodeJournals,
  decodeSettings,
  deduplicateEntityCollections,
} from '../storage/collectionCodec';
import {
  ARRAY_COLLECTIONS,
  REQUIRED_SQLITE_SWAP_TABLES,
  SCHEMA_VERSION,
  readSchemaVersion,
} from '../storage/schema';
import {
  DEFAULT_MAX_ZIP_ENTRIES,
  DEFAULT_MAX_ZIP_TOTAL_BYTES,
  extractZipEntryToBuffer,
  extractZipEntryToFile,
  hashZipEntrySha256,
  readZipIndexFromFile,
  writeZipFileFromEntries,
  ZipLimitError,
  type ZipArchiveEntryMeta,
  type ZipArchiveIndex,
  type ZipFileEntrySource,
  type ZipLimits,
} from './zipArchive';

export interface BackupServiceDeps {
  getUserDataDir: () => string;
  getNotesRoot: () => Promise<string> | string;
  getAppVersion: () => string;
  getSqliteDatabase: () => Database.Database | null;
  getLegacySnapshot: () => DBData;
  normalizeSnapshot: (raw: unknown) => DBData;
  swapMainSqliteFile: (
    sourceDbPath: string,
    options?: { allowReopenWhenClosed?: boolean; allowDuringFocusLock?: boolean },
  ) => Promise<void>;
  replaceAllLegacySnapshot: (snapshot: DBData) => Promise<void | { warnings?: string[] }>;
  reconcileJournalMirror: () => Promise<void>;
  syncFtsAfterRestore: () => Promise<void>;
  readSafeStorePrefs: () => BackupSafeStorePrefs;
  writeSafeStorePrefs: (prefs: BackupSafeStorePrefs) => void;
  getRendererPrefs?: () => BackupRendererPrefs | Promise<BackupRendererPrefs>;
  withDBLock?: <T>(task: () => Promise<T>) => Promise<T>;
  zipLimits?: ZipLimits;
  maxBackupFileBytes?: number;
}

export interface ExportBackupPackageOptions {
  targetPath: string;
  rendererPrefs?: BackupRendererPrefs;
}

export interface ExportJsonSnapshotOptions {
  targetPath: string;
}

export interface RestoreBackupOptions {
  rendererPrefs?: BackupRendererPrefs;
  onBeforeDestructiveApply?: () => Promise<void>;
}

export interface BackupService {
  exportBackupPackage: (options: ExportBackupPackageOptions) => Promise<BackupExportResult>;
  exportJsonSnapshot: (options: ExportJsonSnapshotOptions) => Promise<BackupExportResult>;
  inspectBackupFile: (filePath: string) => Promise<BackupInspectionResult>;
  restoreBackupFile: (
    filePath: string,
    options?: RestoreBackupOptions,
  ) => Promise<BackupRestoreResult>;
}

const MAX_BACKUP_FILE_BYTES = 512 * 1024 * 1024;
const MAX_MANIFEST_JSON_BYTES = 16 * 1024 * 1024;
const MAX_BACKUP_PREFS_JSON_BYTES = 4 * 1024 * 1024;
const MAX_NOTE_META_JSON_BYTES = 16 * 1024 * 1024;
const MAX_SNAPSHOT_JSON_BYTES = 128 * 1024 * 1024;
const MANIFEST_BASE_RESERVE_BYTES = 1024;
const MANIFEST_PER_ENTRY_RESERVE_BYTES = 140;
const SKIPPED_NOTE_NAMES = new Set(['.git', 'node_modules', '.DS_Store', 'Thumbs.db']);
const NOTES_META_DIR = '.lifemanager';
const NOTES_META_FILE = 'note-meta.json';
const NOTES_META_POSIX_PATH = `${NOTES_META_DIR}/${NOTES_META_FILE}`;

const ALREADY_COMPRESSED_MEDIA_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.avif',
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.avi',
  '.mp3',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.flac',
  '.zip',
  '.gz',
  '.7z',
  '.rar',
  '.bz2',
  '.xz',
  '.pdf',
  '.woff2',
]);

const resolveBackupEntryCompressOption = (entryName: string): boolean | undefined => {
  const ext = path.extname(entryName).toLowerCase();
  return ALREADY_COMPRESSED_MEDIA_EXTENSIONS.has(ext) ? false : undefined;
};

const estimateManifestEntryBytes = (entryName: string): number =>
  Buffer.byteLength(entryName, 'utf8') + MANIFEST_PER_ENTRY_RESERVE_BYTES;

const RENDERER_PREF_KEYS: readonly (keyof BackupRendererPrefs)[] = [
  'dailyJournalTemplate',
  'dailyJournalTemplatesV1',
  'focusSettings',
  'sidebarOrder',
  'sidebarOrderVersion',
  'sidebarCollapsed',
  'notesShowTags',
  'customBackgrounds',
  'customNoises',
];

const sha256Hex = (data: Buffer): string =>
  crypto.createHash('sha256').update(data).digest('hex');

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonNegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

const isValidSummary = (value: unknown): value is BackupSummaryCounts => {
  if (!isPlainObject(value)) return false;
  return (
    isNonNegativeInteger(value.tasks) &&
    isNonNegativeInteger(value.habits) &&
    isNonNegativeInteger(value.journals) &&
    isNonNegativeInteger(value.focusLogs) &&
    isNonNegativeInteger(value.weeklyReviews) &&
    isNonNegativeInteger(value.aiChatSessions) &&
    isNonNegativeInteger(value.userProfileFields) &&
    isNonNegativeInteger(value.memoryItems) &&
    isNonNegativeInteger(value.notesFiles)
  );
};

export const sanitizeSafeStorePrefs = (raw: unknown): BackupSafeStorePrefs => {
  if (!isPlainObject(raw)) return {};
  const sanitized: BackupSafeStorePrefs = {};
  if (raw.aiWebSearchConfig !== undefined) {
    const normalized = normalizeWebSearchConfig(raw.aiWebSearchConfig);
    sanitized.aiWebSearchConfig = {
      enabled: normalized.enabled,
      provider: normalized.provider,
      ...(normalized.endpoint ? { endpoint: normalized.endpoint } : {}),
    };
  }
  if (isPlainObject(raw.focusFloatingWindowDisplay)) {
    sanitized.focusFloatingWindowDisplay = normalizeFocusFloatingDisplaySettings(
      raw.focusFloatingWindowDisplay,
    );
  }
  return sanitized;
};

export const sanitizeRendererPrefs = (raw: unknown): BackupRendererPrefs => {
  if (!isPlainObject(raw)) return {};
  const sanitized: BackupRendererPrefs = {};
  for (const key of RENDERER_PREF_KEYS) {
    const value = raw[key];
    if (typeof value === 'string') {
      sanitized[key] = value;
    }
  }
  return sanitized;
};

const countActiveItems = (items: unknown): number => {
  if (!Array.isArray(items)) return 0;
  return items.filter((item) => {
    if (!isPlainObject(item)) return true;
    return item.deletedAt === undefined || item.deletedAt === null;
  }).length;
};

const countVisibleJournals = (journals: DBData['journals'] | undefined): number => {
  if (!isPlainObject(journals)) return 0;
  return Object.values(journals).filter((entry) => {
    if (!isPlainObject(entry)) return false;
    const lifeLog = typeof entry.lifeLog === 'string' ? entry.lifeLog : '';
    return lifeLog.trim().length > 0 || entry.showInLibrary === true;
  }).length;
};

const buildSummaryFromSnapshot = (
  snapshot: DBData,
  extras: { userProfileFields?: number; memoryItems?: number; notesFiles?: number } = {},
): BackupSummaryCounts => ({
  tasks: countActiveItems(snapshot.tasks),
  habits: countActiveItems(snapshot.habits),
  journals: countVisibleJournals(snapshot.journals),
  focusLogs: countActiveItems(snapshot.focusLogs),
  weeklyReviews: countActiveItems(snapshot.weeklyReviews),
  aiChatSessions: countActiveItems(snapshot.aiChatSessions),
  userProfileFields: extras.userProfileFields ?? 0,
  memoryItems: extras.memoryItems ?? 0,
  notesFiles: extras.notesFiles ?? 0,
});

const removeDirSafely = async (dirPath: string): Promise<void> => {
  let entries: string[];
  try {
    entries = await fs.readdir(dirPath);
  } catch {
    return;
  }

  for (const name of entries) {
    const fullPath = path.join(dirPath, name);
    try {
      const stat = await fs.lstat(fullPath);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        await removeDirSafely(fullPath);
      } else {
        await fs.unlink(fullPath);
      }
    } catch {
      // ignore temp cleanup errors
    }
  }

  try {
    await fs.rmdir(dirPath);
  } catch {
    // ignore temp cleanup errors
  }
};

const atomicWriteFile = async (targetPath: string, data: Buffer | string): Promise<string> => {
  const resolvedTarget = path.resolve(targetPath);
  await atomicWriteFileSafe(resolvedTarget, data);
  return resolvedTarget;
};

const tableExists = (db: Database.Database, tableName: string): boolean => {
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName) as { cnt: number } | undefined;
  return (row?.cnt ?? 0) > 0;
};

const expirePendingRunsInDb = (db: Database.Database): void => {
  if (!tableExists(db, 'agent_pending_runs')) return;
  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE "agent_pending_runs" SET status = 'expired', updated_at = ? WHERE status = 'awaiting_approval'`,
  ).run(nowIso);
};

const countV2RowsInDb = (
  db: Database.Database,
): { userProfileFields: number; memoryItems: number } => {
  let userProfileFields = 0;
  let memoryItems = 0;

  if (tableExists(db, 'user_profile_fields')) {
    const row = db
      .prepare('SELECT COUNT(*) AS cnt FROM "user_profile_fields"')
      .get() as { cnt: number } | undefined;
    userProfileFields = row?.cnt ?? 0;
  }

  if (tableExists(db, 'memory_items')) {
    const columns = db
      .prepare('PRAGMA table_info("memory_items")')
      .all() as Array<{ name: string }>;
    const hasDeletedAt = columns.some((col) => col.name === 'deleted_at');
    const sql = hasDeletedAt
      ? `SELECT COUNT(*) AS cnt FROM "memory_items" WHERE status = 'active' AND invalid_at IS NULL AND deleted_at IS NULL`
      : `SELECT COUNT(*) AS cnt FROM "memory_items" WHERE status = 'active' AND invalid_at IS NULL`;
    const row = db.prepare(sql).get() as { cnt: number } | undefined;
    memoryItems = row?.cnt ?? 0;
  }

  return { userProfileFields, memoryItems };
};

const extractSnapshotFromSqliteDb = (db: Database.Database): DBData => {
  const rawSnapshot: Record<string, unknown> = {};

  for (const collection of ARRAY_COLLECTIONS) {
    if (!tableExists(db, collection)) {
      rawSnapshot[collection] = [];
      continue;
    }
    const rows = db
      .prepare(`SELECT seq, payload FROM "${collection}" ORDER BY seq`)
      .all() as Array<{ seq: number; payload: string }>;
    rawSnapshot[collection] = decodeEntityRows(rows);
  }

  if (tableExists(db, 'journals')) {
    const journalRows = db
      .prepare('SELECT date, payload FROM "journals" ORDER BY date')
      .all() as Array<{ date: string; payload: string }>;
    rawSnapshot.journals = decodeJournals(journalRows);
  } else {
    rawSnapshot.journals = {};
  }

  if (tableExists(db, 'settings_kv')) {
    const settingRows = db
      .prepare('SELECT key, value FROM "settings_kv" ORDER BY key')
      .all() as Array<{ key: string; value: string }>;
    rawSnapshot.settings = decodeSettings(settingRows);
  }

  return rawSnapshot as unknown as DBData;
};

const stripUtf8Bom = (text: string): string =>
  (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

const parseJsonStrippingBom = (rawText: string): unknown =>
  JSON.parse(stripUtf8Bom(rawText)) as unknown;

const transformNoteMetaDocKeys = (rawText: string, toPosix: boolean): string => {
  const parsed = parseJsonStrippingBom(rawText);
  if (!isPlainObject(parsed)) {
    throw new Error('Invalid note-meta.json format');
  }
  const docs = parsed.docs;
  if (!isPlainObject(docs)) {
    return JSON.stringify(parsed, null, 2);
  }

  const nextDocs: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(docs)) {
    const normalizedKey = toPosix
      ? key.replace(/\\/g, '/')
      : key.replace(/[\\/]/g, path.sep);
    nextDocs[normalizedKey] = value;
  }

  return JSON.stringify(
    {
      ...parsed,
      docs: nextDocs,
    },
    null,
    2,
  );
};

type CollectNotesMode = 'all' | 'markdown-only' | 'none';

interface CollectNotesOptions {
  mode?: CollectNotesMode;
  extraRelativePosixLowerPaths?: ReadonlySet<string>;
  maxEntries?: number;
  maxTotalBytes?: number;
  initialEntriesCount?: number;
  initialTotalBytes?: number;
}

const formatLimitBytesForNotice = (bytes: number): string => {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    const kb = bytes / 1024;
    return `${Number.isInteger(kb) ? kb : kb.toFixed(1)} KB`;
  }
  return `${bytes} B`;
};

const isMarkdownFileName = (name: string): boolean => name.toLowerCase().endsWith('.md');

const collectNotesEntries = async (
  notesRoot: string,
  options: CollectNotesOptions = {},
): Promise<{
  entries: ZipFileEntrySource[];
  digests: Record<string, BackupEntryDigest>;
  notesFiles: number;
  totalBytes: number;
}> => {
  const mode = options.mode ?? 'all';
  if (mode === 'none') {
    return { entries: [], digests: {}, notesFiles: 0, totalBytes: 0 };
  }

  let rootStat;
  try {
    rootStat = await fs.lstat(notesRoot);
  } catch {
    return { entries: [], digests: {}, notesFiles: 0, totalBytes: 0 };
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return { entries: [], digests: {}, notesFiles: 0, totalBytes: 0 };
  }

  const maxEntries = options.maxEntries;
  const maxTotalBytes = options.maxTotalBytes;
  let usedEntries = options.initialEntriesCount ?? 0;
  let usedBytes = options.initialTotalBytes ?? 0;
  let totalRawBytes = 0;
  const seenLowerNames = new Map<string, string>();
  const entries: ZipFileEntrySource[] = [];
  const digests: Record<string, BackupEntryDigest> = {};
  let notesFiles = 0;

  const assertWithinBudgetAndUnique = (entryName: string, incomingBytes: number): void => {
    const lowerKey = entryName.toLowerCase();
    const conflict = seenLowerNames.get(lowerKey);
    if (conflict !== undefined) {
      throw new Error(
        `笔记目录存在仅大小写不同的冲突路径（${conflict} 与 ${entryName}），在 Windows/macOS 上会导致文件覆盖，请先重命名后再导出`,
      );
    }
    if (maxEntries !== undefined && usedEntries + 1 > maxEntries) {
      throw new ZipLimitError(
        'maxEntries',
        `备份内容条目数量超过安全上限（最大 ${maxEntries} 个文件，maxEntries），请精简笔记附件或拆分目录后重试`,
      );
    }
    const reservedIncomingBytes = incomingBytes + estimateManifestEntryBytes(entryName);
    if (
      maxTotalBytes !== undefined &&
      (incomingBytes > maxTotalBytes || usedBytes + reservedIncomingBytes > maxTotalBytes)
    ) {
      throw new ZipLimitError(
        'maxTotalBytes',
        `备份内容解压后总大小超过安全上限（最大 ${formatLimitBytesForNotice(maxTotalBytes)}，maxTotalBytes），请清理笔记中的大体积附件后重试`,
      );
    }
  };

  const pushBufferEntry = (entryName: string, data: Buffer, mtime?: Date): void => {
    assertWithinBudgetAndUnique(entryName, data.length);
    seenLowerNames.set(entryName.toLowerCase(), entryName);
    usedEntries += 1;
    usedBytes += data.length + estimateManifestEntryBytes(entryName);
    totalRawBytes += data.length;
    digests[entryName] = {
      bytes: data.length,
      sha256: sha256Hex(data),
    };
    entries.push({
      name: entryName,
      data,
      compress: resolveBackupEntryCompressOption(entryName),
      ...(mtime ? { mtime } : {}),
    });
  };

  const pushFileEntry = (
    entryName: string,
    filePath: string,
    fileSize: number,
    sha256: string,
    mtime?: Date,
  ): void => {
    assertWithinBudgetAndUnique(entryName, fileSize);
    seenLowerNames.set(entryName.toLowerCase(), entryName);
    usedEntries += 1;
    usedBytes += fileSize + estimateManifestEntryBytes(entryName);
    totalRawBytes += fileSize;
    digests[entryName] = {
      bytes: fileSize,
      sha256,
    };
    entries.push({
      name: entryName,
      filePath,
      size: fileSize,
      compress: resolveBackupEntryCompressOption(entryName),
      ...(mtime ? { mtime } : {}),
    });
  };

  const walk = async (dirPath: string, depth: number): Promise<void> => {
    const names = await fs.readdir(dirPath);
    names.sort((a, b) => a.localeCompare(b));

    for (const name of names) {
      if (SKIPPED_NOTE_NAMES.has(name)) continue;

      const fullPath = path.join(dirPath, name);
      let stat;
      try {
        stat = await fs.lstat(fullPath);
      } catch {
        continue;
      }

      if (stat.isSymbolicLink()) continue;

      if (stat.isDirectory()) {
        if (depth === 0 && name === NOTES_META_DIR) {
          const metaPath = path.join(fullPath, NOTES_META_FILE);
          let metaStat;
          try {
            metaStat = await fs.lstat(metaPath);
          } catch {
            continue;
          }
          if (metaStat.isFile() && !metaStat.isSymbolicLink()) {
            const metaEntryName = `notes/${NOTES_META_POSIX_PATH}`;
            assertWithinBudgetAndUnique(metaEntryName, metaStat.size);
            let normalizedMeta: string;
            try {
              const rawMeta = await fs.readFile(metaPath, 'utf-8');
              normalizedMeta = transformNoteMetaDocKeys(rawMeta, true);
            } catch {
              continue;
            }
            pushBufferEntry(metaEntryName, Buffer.from(normalizedMeta, 'utf-8'), metaStat.mtime);
          }
          continue;
        }

        if (name.startsWith('.')) {
          continue;
        }

        await walk(fullPath, depth + 1);
        continue;
      }

      if (stat.isFile()) {
        const relPath = path.relative(notesRoot, fullPath);
        const posixRel = relPath.split(path.sep).join('/');
        if (
          mode === 'markdown-only' &&
          !isMarkdownFileName(name) &&
          !(options.extraRelativePosixLowerPaths?.has(posixRel.toLowerCase()) ?? false)
        ) {
          continue;
        }

        const entryName = `notes/${posixRel}`;
        assertValidExportSegments(posixRel.split('/'), entryName, '笔记路径');
        if ((process.platform === 'win32' && !fullPath.startsWith('\\\\?\\') && fullPath.length > WINDOWS_LEGACY_MAX_PATH) || posixRel.length > 200) {
          console.warn(`[backupService] 笔记路径较长，可能在旧版 Windows 上超出路径上限：${entryName}`);
        }
        assertWithinBudgetAndUnique(entryName, stat.size);
        const sha256 = await streamSha256File(fullPath);
        pushFileEntry(entryName, fullPath, stat.size, sha256, stat.mtime);
        notesFiles += 1;
      }
    }
  };

  await walk(notesRoot, 0);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { entries, digests, notesFiles, totalBytes: totalRawBytes };
};

const streamSha256File = async (filePath: string): Promise<string> => {
  const hash = crypto.createHash('sha256');
  const stream = fsSync.createReadStream(filePath, { highWaterMark: 64 * 1024 });
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest('hex');
};

const collectMediaEntries = async (
  userDataDir: string,
  options: {
    includeMedia?: boolean;
    maxEntries?: number;
    maxTotalBytes?: number;
    initialEntriesCount?: number;
    initialTotalBytes?: number;
  } = {},
): Promise<{
  entries: ZipFileEntrySource[];
  digests: Record<string, BackupEntryDigest>;
  totalBytes: number;
}> => {
  if (options.includeMedia === false || !userDataDir.trim()) {
    return { entries: [], digests: {}, totalBytes: 0 };
  }

  const mediaRoot = path.join(path.resolve(userDataDir), 'media');
  let rootStat;
  try {
    rootStat = await fs.lstat(mediaRoot);
  } catch {
    return { entries: [], digests: {}, totalBytes: 0 };
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return { entries: [], digests: {}, totalBytes: 0 };
  }

  const maxEntries = options.maxEntries;
  const maxTotalBytes = options.maxTotalBytes;
  let usedEntries = options.initialEntriesCount ?? 0;
  let usedBytes = options.initialTotalBytes ?? 0;
  let totalRawBytes = 0;
  const seenLowerNames = new Map<string, string>();
  const entries: ZipFileEntrySource[] = [];
  const digests: Record<string, BackupEntryDigest> = {};

  const assertWithinBudgetAndUnique = (entryName: string, incomingBytes: number): void => {
    const lowerKey = entryName.toLowerCase();
    const conflict = seenLowerNames.get(lowerKey);
    if (conflict !== undefined) {
      throw new Error(
        `媒体目录存在仅大小写不同的冲突路径（${conflict} 与 ${entryName}），在 Windows/macOS 上会导致文件覆盖，请先重命名后再导出`,
      );
    }
    if (maxEntries !== undefined && usedEntries + 1 > maxEntries) {
      throw new ZipLimitError(
        'maxEntries',
        `备份内容条目数量超过安全上限（最大 ${maxEntries} 个文件，maxEntries），请清理冗余附件后重试`,
      );
    }
    if (
      maxTotalBytes !== undefined &&
      (incomingBytes > maxTotalBytes ||
        usedBytes + incomingBytes + estimateManifestEntryBytes(entryName) > maxTotalBytes)
    ) {
      throw new ZipLimitError(
        'maxTotalBytes',
        `备份内容解压后总大小超过安全上限（最大 ${formatLimitBytesForNotice(maxTotalBytes)}，maxTotalBytes），请清理大体积媒体文件后重试`,
      );
    }
  };

  const walk = async (dirPath: string): Promise<void> => {
    const names = await fs.readdir(dirPath);
    names.sort((a, b) => a.localeCompare(b));

    for (const name of names) {
      if (SKIPPED_NOTE_NAMES.has(name) || name.startsWith('.')) continue;

      const fullPath = path.join(dirPath, name);
      let stat;
      try {
        stat = await fs.lstat(fullPath);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;

      if (stat.isDirectory()) {
        await walk(fullPath);
        continue;
      }

      if (stat.isFile()) {
        const relPath = path.relative(mediaRoot, fullPath);
        const posixRel = relPath.split(path.sep).join('/');
        const entryName = `media/${posixRel}`;
        assertValidExportSegments(posixRel.split('/'), entryName, '媒体路径');
        if ((process.platform === 'win32' && !fullPath.startsWith('\\\\?\\') && fullPath.length > WINDOWS_LEGACY_MAX_PATH) || posixRel.length > 200) {
          console.warn(`[backupService] 媒体路径较长，可能在旧版 Windows 上超出路径上限：${entryName}`);
        }
        assertWithinBudgetAndUnique(entryName, stat.size);
        const sha256 = await streamSha256File(fullPath);
        seenLowerNames.set(entryName.toLowerCase(), entryName);
        usedEntries += 1;
        usedBytes += stat.size + estimateManifestEntryBytes(entryName);
        totalRawBytes += stat.size;
        digests[entryName] = {
          bytes: stat.size,
          sha256,
        };
        entries.push({
          name: entryName,
          filePath: fullPath,
          size: stat.size,
          compress: resolveBackupEntryCompressOption(entryName),
          mtime: stat.mtime,
        });
      }
    }
  };

  await walk(mediaRoot);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { entries, digests, totalBytes: totalRawBytes };
};

const stageTargetMediaFilesToDir = async (
  _mediaRoot: string,
  stageDir: string,
  preparedMediaWrites: ReadonlyArray<{ destPath: string; relPosix: string }>,
): Promise<string[]> => {
  const stagedRelPosixPaths: string[] = [];

  for (const { destPath, relPosix } of preparedMediaWrites) {
    let stat;
    try {
      stat = await fs.lstat(destPath);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.isSymbolicLink()) {
      continue;
    }
    const stageDest = path.join(stageDir, ...relPosix.split('/'));
    await fs.mkdir(path.dirname(stageDest), { recursive: true });
    await fs.copyFile(destPath, stageDest);
    stagedRelPosixPaths.push(relPosix);
  }

  return stagedRelPosixPaths;
};

const stageAffectedNotesToDir = async (
  notesRoot: string,
  stageDir: string,
  extraRelativePosixLowerPaths: ReadonlySet<string>,
): Promise<string[]> => {
  let rootStat;
  try {
    rootStat = await fs.lstat(notesRoot);
  } catch {
    return [];
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return [];
  }

  const stagedRelPosixPaths: string[] = [];

  const copyIntoStage = async (sourceFullPath: string, relPosix: string): Promise<void> => {
    const destPath = path.join(stageDir, ...relPosix.split('/'));
    await fs.mkdir(path.dirname(destPath), { recursive: true });
    await fs.copyFile(sourceFullPath, destPath);
    stagedRelPosixPaths.push(relPosix);
  };

  const walk = async (dirPath: string, depth: number): Promise<void> => {
    const names = await fs.readdir(dirPath);
    names.sort((a, b) => a.localeCompare(b));

    for (const name of names) {
      if (SKIPPED_NOTE_NAMES.has(name)) continue;

      const fullPath = path.join(dirPath, name);
      let stat;
      try {
        stat = await fs.lstat(fullPath);
      } catch {
        continue;
      }

      if (stat.isSymbolicLink()) continue;

      if (stat.isDirectory()) {
        if (depth === 0 && name === NOTES_META_DIR) {
          const metaPath = path.join(fullPath, NOTES_META_FILE);
          try {
            const metaStat = await fs.lstat(metaPath);
            if (metaStat.isFile() && !metaStat.isSymbolicLink()) {
              await copyIntoStage(metaPath, NOTES_META_POSIX_PATH);
            }
          } catch {
            // ignore missing note-meta.json
          }
          continue;
        }

        if (name.startsWith('.')) {
          continue;
        }

        await walk(fullPath, depth + 1);
        continue;
      }

      if (stat.isFile()) {
        const relPath = path.relative(notesRoot, fullPath);
        const posixRel = relPath.split(path.sep).join('/');
        if (isMarkdownFileName(name) || extraRelativePosixLowerPaths.has(posixRel.toLowerCase())) {
          await copyIntoStage(fullPath, posixRel);
        }
      }
    }
  };

  await walk(notesRoot, 0);
  return stagedRelPosixPaths;
};

const deleteExistingNotesFiles = async (notesRoot: string): Promise<void> => {
  let rootStat;
  try {
    rootStat = await fs.lstat(notesRoot);
  } catch {
    return;
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return;
  }

  const walkAndDelete = async (dirPath: string, depth: number): Promise<boolean> => {
    const names = await fs.readdir(dirPath);
    for (const name of names) {
      if (SKIPPED_NOTE_NAMES.has(name)) continue;

      const fullPath = path.join(dirPath, name);
      let stat;
      try {
        stat = await fs.lstat(fullPath);
      } catch {
        continue;
      }

      if (stat.isSymbolicLink()) continue;

      if (stat.isDirectory()) {
        if (depth === 0 && name === NOTES_META_DIR) {
          const metaPath = path.join(fullPath, NOTES_META_FILE);
          try {
            const metaStat = await fs.lstat(metaPath);
            if (metaStat.isFile() && !metaStat.isSymbolicLink()) {
              await fs.unlink(metaPath);
            }
          } catch {
            // ignore missing note-meta.json
          }
          continue;
        }

        if (name.startsWith('.')) continue;

        const dirNowEmpty = await walkAndDelete(fullPath, depth + 1);
        if (dirNowEmpty) {
          await fs.rmdir(fullPath).catch(() => undefined);
        }
        continue;
      }

      // 保留备份恢复既有契约：仅清理 Markdown 笔记文件，不误删未纳入回滚暂存的无关非 .md 附件（如 keep.png）。
      if (stat.isFile() && isMarkdownFileName(name)) {
        await fs.unlink(fullPath);
      }
    }

    if (depth === 0) return false;
    try {
      const remaining = await fs.readdir(dirPath);
      return remaining.length === 0;
    } catch {
      return false;
    }
  };

  await walkAndDelete(notesRoot, 0);
};

const checkFileHandleWritable = async (filePath: string): Promise<void> => {
  const handle = await fs.open(filePath, 'r+');
  await handle.close();
};

export const getRelativeWithinBackupRoot = (
  rootDir: string,
  targetPath: string,
  platform: NodeJS.Platform = process.platform,
): string | null => {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const resolvedRoot = pathImpl.resolve(rootDir);
  const resolvedTarget = pathImpl.resolve(targetPath);
  if (platform === 'win32' || platform === 'darwin') {
    const rootPrefix = pathImpl.parse(resolvedRoot).root;
    const targetPrefix = pathImpl.parse(resolvedTarget).root;
    if (rootPrefix.toLowerCase() !== targetPrefix.toLowerCase()) {
      return null;
    }
    const rootSegments = resolvedRoot.slice(rootPrefix.length).split(pathImpl.sep).filter(Boolean);
    const targetSegments = resolvedTarget
      .slice(targetPrefix.length)
      .split(pathImpl.sep)
      .filter(Boolean);
    if (targetSegments.length < rootSegments.length) {
      return null;
    }
    for (let i = 0; i < rootSegments.length; i += 1) {
      if (targetSegments[i]!.toLowerCase() !== rootSegments[i]!.toLowerCase()) {
        return null;
      }
    }
    return targetSegments.slice(rootSegments.length).join(pathImpl.sep);
  }
  const rel = pathImpl.relative(resolvedRoot, resolvedTarget);
  if (rel === '..' || rel.startsWith(`..${pathImpl.sep}`) || pathImpl.isAbsolute(rel)) {
    return null;
  }
  return rel;
};

const isRealPathEqualOrWithin = (
  candidateReal: string,
  rootReal: string,
): boolean => getRelativeWithinBackupRoot(rootReal, candidateReal) !== null;

const assertNoSymlinkSegmentsWithinRoot = async (
  rootDir: string,
  targetPath: string,
  label: string,
): Promise<void> => {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = getRelativeWithinBackupRoot(resolvedRoot, resolvedTarget);
  if (rel === null) {
    throw new Error(`${label}目标路径越界，已取消恢复：${targetPath}`);
  }
  const rootReal = await fs.realpath(resolvedRoot);
  const segments = rel.split(path.sep).filter(Boolean);
  let cursor = resolvedRoot;
  let deepestExisting = resolvedRoot;

  for (let index = 0; index < segments.length; index += 1) {
    cursor = path.join(cursor, segments[index]!);
    const isFinal = index === segments.length - 1;
    try {
      const stat = await fs.lstat(cursor);
      if (stat.isSymbolicLink()) {
        throw new Error(`${label}目标路径包含符号链接或目录联接（${cursor}），已取消恢复`);
      }
      if (!isFinal && !stat.isDirectory()) {
        throw new Error(`${label}目标路径所在父目录不是有效目录（${cursor}），已取消恢复`);
      }
      deepestExisting = cursor;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT') {
        break;
      }
      throw error;
    }
  }

  const deepestReal = await fs.realpath(deepestExisting);
  if (!isRealPathEqualOrWithin(deepestReal, rootReal)) {
    throw new Error(`${label}目标路径真实位置超出根目录（${deepestExisting}），已取消恢复`);
  }
};

/**
 * T04-06: 在执行破坏性恢复前预检笔记目录与待删除/待覆盖文件的写删权限，
 * 尽可能在修改数据库或删改任意笔记前拦截只读或被占用文件。
 */
const precheckNotesDirWritableForRestore = async (
  notesRoot: string,
  preparedWrites: ReadonlyArray<{ destPath: string; relPosix: string }>,
): Promise<void> => {
  let rootStat;
  try {
    rootStat = await fs.lstat(notesRoot);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT') {
      let foundExistingAncestor = false;
      for (let cursor = path.dirname(path.resolve(notesRoot)); ; ) {
        try {
          const ancestorStat = await fs.lstat(cursor);
          if (ancestorStat.isSymbolicLink() || !ancestorStat.isDirectory()) {
            throw new Error(`笔记目标路径所在父目录不可用（存在非目录或符号链接：${cursor}），已取消恢复`);
          }
          try {
            await fs.access(cursor, fsConstants.W_OK | fsConstants.R_OK);
          } catch (accessErr) {
            const msg = accessErr instanceof Error ? accessErr.message : String(accessErr);
            throw new Error(`笔记目录所在位置没有写入权限，已取消恢复：${msg}`);
          }
          foundExistingAncestor = true;
          break;
        } catch (ancestorErr) {
          const ancestorCode = (ancestorErr as NodeJS.ErrnoException | null)?.code;
          if (ancestorCode !== 'ENOENT') {
            throw ancestorErr;
          }
        }
        const parent = path.dirname(cursor);
        if (parent === cursor) {
          break;
        }
        cursor = parent;
      }
      if (!foundExistingAncestor) {
        throw new Error(`笔记目标路径所在根目录不存在或不可访问（${notesRoot}），已取消恢复`);
      }
      for (const { destPath, relPosix } of preparedWrites) {
        assertValidBackupTargetPathLengths(destPath, relPosix.split('/'), `notes/${relPosix}`, '笔记路径');
      }
      return;
    }
    throw error;
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error(`笔记根目录不可写或不是有效目录：${notesRoot}`);
  }

  try {
    await fs.access(notesRoot, fsConstants.W_OK | fsConstants.R_OK);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`笔记目录没有写入权限，已取消恢复：${message}`);
  }

  const checkedFiles = new Set<string>();
  const verifyFileWritable = async (fullPath: string): Promise<void> => {
    const key = path.resolve(fullPath);
    if (checkedFiles.has(key)) return;
    checkedFiles.add(key);
    try {
      await checkFileHandleWritable(key);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT') return;
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`笔记文件被占用或为只读（${path.basename(key)}），已取消恢复：${message}`);
    }
  };

  const walkCheck = async (dirPath: string, depth: number): Promise<void> => {
    await fs.access(dirPath, fsConstants.W_OK);
    const names = await fs.readdir(dirPath);
    for (const name of names) {
      if (SKIPPED_NOTE_NAMES.has(name)) continue;
      const fullPath = path.join(dirPath, name);
      let stat;
      try {
        stat = await fs.lstat(fullPath);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        if (depth === 0 && name === NOTES_META_DIR) {
          const metaPath = path.join(fullPath, NOTES_META_FILE);
          try {
            const metaStat = await fs.lstat(metaPath);
            if (metaStat.isFile() && !metaStat.isSymbolicLink()) {
              assertValidBackupTargetPathLengths(
                metaPath,
                [NOTES_META_DIR, NOTES_META_FILE],
                `notes/${NOTES_META_POSIX_PATH}`,
                '现有笔记路径',
              );
              await fs.access(fullPath, fsConstants.W_OK);
              await verifyFileWritable(metaPath);
            }
          } catch (error) {
            const code = (error as NodeJS.ErrnoException | null)?.code;
            if (code !== 'ENOENT') {
              throw error;
            }
          }
          continue;
        }
        if (name.startsWith('.')) continue;
        await walkCheck(fullPath, depth + 1);
        continue;
      }
      if (stat.isFile() && isMarkdownFileName(name)) {
        const relPosix = path.relative(notesRoot, fullPath).split(path.sep).join('/');
        assertValidBackupTargetPathLengths(fullPath, relPosix.split('/'), `notes/${relPosix}`, '现有笔记路径');
        await verifyFileWritable(fullPath);
      }
    }
  };

  await walkCheck(notesRoot, 0);

  for (const { destPath, relPosix } of preparedWrites) {
    assertValidBackupTargetPathLengths(destPath, relPosix.split('/'), `notes/${relPosix}`, '笔记路径');
    await assertNoSymlinkSegmentsWithinRoot(notesRoot, destPath, '笔记');
    if (await pathExists(destPath)) {
      await verifyFileWritable(destPath);
    }
  }
};

const precheckMediaDirWritableForRestore = async (
  mediaRoot: string,
  preparedMediaWrites: ReadonlyArray<{ destPath: string; relPosix: string }>,
): Promise<void> => {
  if (preparedMediaWrites.length === 0) return;

  const findDeepestExistingAncestor = async (startPath: string): Promise<string> => {
    let cursor = path.resolve(startPath);
    while (true) {
      try {
        const stat = await fs.lstat(cursor);
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          throw new Error(`媒体目标路径所在父目录不可用（存在非目录或符号链接：${cursor}），已取消恢复`);
        }
        return cursor;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code !== 'ENOENT') {
          throw error;
        }
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return cursor;
      }
      cursor = parent;
    }
  };

  let mediaRootExists = false;
  try {
    const rootStat = await fs.lstat(mediaRoot);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      throw new Error(`媒体根目录不可写或不是有效目录：${mediaRoot}`);
    }
    mediaRootExists = true;
    await fs.access(mediaRoot, fsConstants.W_OK | fsConstants.R_OK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT') {
      const ancestor = await findDeepestExistingAncestor(path.dirname(mediaRoot));
      try {
        await fs.access(ancestor, fsConstants.W_OK | fsConstants.R_OK);
      } catch (accessErr) {
        const msg = accessErr instanceof Error ? accessErr.message : String(accessErr);
        throw new Error(`媒体目录所在位置没有写入权限，已取消恢复：${msg}`);
      }
    } else if (
      error instanceof Error
      && (error.message.includes('媒体根目录') || error.message.includes('不可用'))
    ) {
      throw error;
    } else {
      const msg = error instanceof Error ? error.message : String(error);
      throw new Error(`媒体目录没有写入权限，已取消恢复：${msg}`);
    }
  }

  const checkedFiles = new Set<string>();
  const checkedAncestors = new Set<string>();
  for (const { destPath } of preparedMediaWrites) {
    const resolvedDest = path.resolve(destPath);
    if (checkedFiles.has(resolvedDest)) continue;
    checkedFiles.add(resolvedDest);

    if (mediaRootExists) {
      await assertNoSymlinkSegmentsWithinRoot(mediaRoot, resolvedDest, '媒体');
    }

    try {
      const stat = await fs.lstat(resolvedDest);
      if (stat.isSymbolicLink() || stat.isDirectory() || !stat.isFile()) {
        throw new Error(`媒体目标位置存在非普通文件（${path.basename(resolvedDest)}），已取消恢复`);
      }
      await checkFileHandleWritable(resolvedDest);
      if (mediaRootExists) {
        await fs.access(path.dirname(resolvedDest), fsConstants.W_OK);
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT') {
        const ancestor = await findDeepestExistingAncestor(path.dirname(resolvedDest));
        if (!checkedAncestors.has(ancestor)) {
          checkedAncestors.add(ancestor);
          try {
            await fs.access(ancestor, fsConstants.W_OK);
          } catch (accessErr) {
            const msg = accessErr instanceof Error ? accessErr.message : String(accessErr);
            throw new Error(`媒体目标目录没有写入权限，已取消恢复：${msg}`);
          }
        }
        continue;
      }
      if (error instanceof Error && error.message.includes('已取消恢复')) {
        throw error;
      }
      const msg = error instanceof Error ? error.message : String(error);
      throw new Error(`媒体文件被占用或为只读（${path.basename(resolvedDest)}），已取消恢复：${msg}`);
    }
  }
};

const findDeepestExistingDir = async (targetDir: string): Promise<string | null> => {
  let cursor = path.resolve(targetDir);
  while (true) {
    try {
      const stat = await fs.lstat(cursor);
      if (stat.isDirectory()) {
        return cursor;
      }
      cursor = path.dirname(cursor);
      continue;
    } catch {
      // keep walking up
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return null;
    }
    cursor = parent;
  }
};

const checkDiskSpaceForBackup = async (
  targetDir: string,
  requiredBytes: number,
  label: string,
): Promise<void> => {
  if (requiredBytes <= 0 || typeof fs.statfs !== 'function') return;
  const existingDir = await findDeepestExistingDir(targetDir);
  if (!existingDir) return;

  let stats: { bavail: number | bigint; bsize: number | bigint };
  try {
    stats = await fs.statfs(existingDir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOSYS' || code === 'ENOTSUP') {
      return;
    }
    throw error;
  }

  const availableBytes = Number(stats.bavail) * Number(stats.bsize);
  if (Number.isFinite(availableBytes) && availableBytes < requiredBytes) {
    throw new Error(
      `磁盘空间不足：${label}所在磁盘可用空间不足（需要约 ${formatLimitBytesForNotice(requiredBytes)}，当前可用 ${formatLimitBytesForNotice(Math.max(0, Math.floor(availableBytes)))}），已取消操作`,
    );
  }
};

const getSqliteDbFileSize = async (sqliteDb: Database.Database | null): Promise<number> => {
  if (!sqliteDb) return 0;
  try {
    const rows = sqliteDb.pragma('database_list') as Array<{ name?: string; file?: string }>;
    const mainRow = rows.find((row) => row.name === 'main' && typeof row.file === 'string' && row.file.length > 0);
    if (!mainRow?.file) return 0;
    const mainStat = await fs.stat(mainRow.file);
    let total = mainStat.size;
    for (const suffix of ['-wal', '-journal']) {
      try {
        const sidecarStat = await fs.stat(`${mainRow.file}${suffix}`);
        total += sidecarStat.size;
      } catch {
        // ignore missing sidecar
      }
    }
    return total;
  } catch {
    return 0;
  }
};

const measureNotesDirBytes = async (
  notesRoot: string,
  mode: 'all' | 'affected',
  extraRelativePosixLowerPaths?: ReadonlySet<string>,
): Promise<number> => {
  let rootStat;
  try {
    rootStat = await fs.lstat(notesRoot);
  } catch {
    return 0;
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return 0;
  }

  let total = 0;
  const walk = async (dirPath: string, depth: number): Promise<void> => {
    let names: string[];
    try {
      names = await fs.readdir(dirPath);
    } catch {
      return;
    }
    for (const name of names) {
      if (SKIPPED_NOTE_NAMES.has(name)) continue;
      const fullPath = path.join(dirPath, name);
      let stat;
      try {
        stat = await fs.lstat(fullPath);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        if (depth === 0 && name === NOTES_META_DIR) {
          const metaPath = path.join(fullPath, NOTES_META_FILE);
          try {
            const metaStat = await fs.lstat(metaPath);
            if (metaStat.isFile() && !metaStat.isSymbolicLink()) {
              total += metaStat.size;
            }
          } catch {
            // ignore missing note-meta.json
          }
          continue;
        }
        if (name.startsWith('.')) continue;
        await walk(fullPath, depth + 1);
        continue;
      }
      if (stat.isFile()) {
        if (mode === 'all') {
          total += stat.size;
        } else {
          const relPosix = path.relative(notesRoot, fullPath).split(path.sep).join('/');
          if (isMarkdownFileName(name) || (extraRelativePosixLowerPaths?.has(relPosix.toLowerCase()) ?? false)) {
            total += stat.size;
          }
        }
      }
    }
  };
  await walk(notesRoot, 0);
  return total;
};

const measureDirFilesBytes = async (dirPath: string): Promise<number> => {
  let rootStat;
  try {
    rootStat = await fs.lstat(dirPath);
  } catch {
    return 0;
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return 0;
  }

  let total = 0;
  const walk = async (currentDir: string): Promise<void> => {
    let names: string[];
    try {
      names = await fs.readdir(currentDir);
    } catch {
      return;
    }
    for (const name of names) {
      if (SKIPPED_NOTE_NAMES.has(name) || name.startsWith('.')) continue;
      const fullPath = path.join(currentDir, name);
      let stat;
      try {
        stat = await fs.lstat(fullPath);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        await walk(fullPath);
      } else if (stat.isFile()) {
        total += stat.size;
      }
    }
  };
  await walk(dirPath);
  return total;
};

const measureExistingTargetFilesBytes = async (
  entries: ReadonlyArray<{ destPath: string }>,
): Promise<number> => {
  let total = 0;
  for (const { destPath } of entries) {
    try {
      const stat = await fs.lstat(destPath);
      if (stat.isFile() && !stat.isSymbolicLink()) {
        total += stat.size;
      }
    } catch {
      // ignore missing file
    }
  }
  return total;
};

const pruneOldPreRestoreBackups = async (
  backupsDir: string,
  keepFilePath: string,
  options: { maxCount?: number; maxTotalBytes?: number } = {},
): Promise<void> => {
  const maxCount = options.maxCount ?? 5;
  const maxTotalBytes = options.maxTotalBytes ?? 512 * 1024 * 1024;
  let names: string[];
  try {
    names = await fs.readdir(backupsDir);
  } catch {
    return;
  }

  const resolvedKeep = path.resolve(keepFilePath);
  const candidates: Array<{ filePath: string; name: string; size: number; mtimeMs: number }> = [];

  for (const name of names) {
    if (!/^pre-restore-.+\.zip$/i.test(name)) continue;
    const fullPath = path.resolve(backupsDir, name);
    try {
      const stat = await fs.lstat(fullPath);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      candidates.push({
        filePath: fullPath,
        name,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      });
    } catch {
      // ignore unreadable entry
    }
  }

  candidates.sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));

  let keptCount = 0;
  let keptBytes = 0;
  const keepEntry = candidates.find((entry) => entry.filePath === resolvedKeep);
  if (keepEntry) {
    keptCount = 1;
    keptBytes = keepEntry.size;
  }

  for (const entry of candidates) {
    if (entry.filePath === resolvedKeep) continue;
    if (keptCount < maxCount && keptBytes + entry.size <= maxTotalBytes) {
      keptCount += 1;
      keptBytes += entry.size;
      continue;
    }

    await fs.unlink(entry.filePath).catch(() => undefined);
    const notesBackupDir = entry.filePath.replace(/\.zip$/i, '-notes');
    await removeDirSafely(notesBackupDir);
  }
};

export const isPathWithinRoot = (
  targetPath: string,
  rootPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean => {
  const rel = getRelativeWithinBackupRoot(rootPath, targetPath, platform);
  return rel !== null && rel !== '';
};

const pruneEmptyParentDirsUpward = async (
  filePath: string,
  stopRoot: string,
): Promise<void> => {
  const resolvedRoot = path.resolve(stopRoot);
  let currentDir = path.dirname(path.resolve(filePath));
  while (isPathWithinRoot(currentDir, resolvedRoot)) {
    try {
      await fs.rmdir(currentDir);
    } catch {
      break;
    }
    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {
      break;
    }
    currentDir = parentDir;
  }
};

const validateJsonSnapshotFields = (parsed: unknown, prefix: string): string | null => {
  if (!isPlainObject(parsed) || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.habits)) {
    return `${prefix}：缺少 tasks 或 habits 核心数组`;
  }
  for (const collection of ARRAY_COLLECTIONS) {
    if (parsed[collection] !== undefined && !Array.isArray(parsed[collection])) {
      return `${prefix}：${collection} 必须为数组`;
    }
  }
  if (parsed.journals !== undefined) {
    if (!isPlainObject(parsed.journals)) {
      return `${prefix}：journals 必须为对象`;
    }
    for (const [dateKey, entry] of Object.entries(parsed.journals)) {
      if (!isPlainObject(entry)) {
        return `${prefix}：journals["${dateKey}"] 必须为对象`;
      }
    }
  }
  if (parsed.settings !== undefined && !isPlainObject(parsed.settings)) {
    return `${prefix}：settings 必须为对象`;
  }
  return null;
};

const WINDOWS_ILLEGAL_BACKUP_NAME_RE = /[<>:"|?*]/;
const WINDOWS_RESERVED_BACKUP_STEM_RE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;
const ALLOWED_BACKUP_MEDIA_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.svg',
  '.mp4', '.mov', '.webm', '.mkv', '.avi',
  '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.wav',
  '.pdf',
]);
const MAX_PATH_SEGMENT_LEN = 255;
const WINDOWS_LEGACY_MAX_PATH = 259;
const BACKUP_TEMP_FILENAME_SAMPLE = '.lm-000000000000.tmp';

const assertValidExportSegments = (
  segments: readonly string[],
  entryName: string,
  label: string,
): void => {
  for (const seg of segments) {
    if (seg.length > MAX_PATH_SEGMENT_LEN || Buffer.byteLength(seg, 'utf8') > MAX_PATH_SEGMENT_LEN) {
      throw new Error(`${label}文件名或目录名过长（超过 255 字符/字节上限），无法导出：${entryName}`);
    }
  }
};

const assertValidBackupTargetPathLengths = (
  destPath: string,
  segments: readonly string[],
  entryName: string,
  label: string,
): void => {
  for (const seg of segments) {
    if (seg.length > MAX_PATH_SEGMENT_LEN || Buffer.byteLength(seg, 'utf8') > MAX_PATH_SEGMENT_LEN) {
      throw new Error(`${label}名称过长（超过 255 字符或字节上限），已拒绝写入：${entryName}`);
    }
  }
  if (process.platform === 'win32' && !destPath.startsWith('\\\\?\\')) {
    const tempProbePath = path.join(path.dirname(destPath), BACKUP_TEMP_FILENAME_SAMPLE);
    if (destPath.length > WINDOWS_LEGACY_MAX_PATH || tempProbePath.length > WINDOWS_LEGACY_MAX_PATH) {
      throw new Error(
        `${label}目标路径过长（超过 Windows ${WINDOWS_LEGACY_MAX_PATH} 字符上限），请缩短目录层级或文件名后重试：${entryName}`,
      );
    }
  }
};

const validateBackupNoteEntryPath = (entryName: string, notesRoot: string): string => {
  const relRaw = entryName.slice('notes/'.length);
  const normalizedPosix = relRaw.replace(/\\/g, '/');
  if (
    !normalizedPosix ||
    normalizedPosix.startsWith('/') ||
    normalizedPosix.endsWith('/') ||
    /^[A-Za-z]:/.test(normalizedPosix)
  ) {
    throw new Error(`非法笔记路径，已拒绝写入：${entryName}`);
  }
  for (let i = 0; i < normalizedPosix.length; i += 1) {
    const code = normalizedPosix.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      throw new Error(`非法笔记路径，已拒绝写入：${entryName}`);
    }
  }
  const segments = normalizedPosix.split('/');
  const isRootMetaEntry = normalizedPosix === NOTES_META_POSIX_PATH;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const deviceStem = seg.trim().split('.')[0].trim();
    const isHiddenDotEntry =
      !isRootMetaEntry && (
        (i < segments.length - 1 && seg.startsWith('.'))
        || (i === segments.length - 1 && seg.startsWith('.') && !seg.startsWith('..'))
      );
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      isHiddenDotEntry ||
      /[. ]$/.test(seg) ||
      WINDOWS_ILLEGAL_BACKUP_NAME_RE.test(seg) ||
      WINDOWS_RESERVED_BACKUP_STEM_RE.test(deviceStem)
    ) {
      throw new Error(`非法笔记路径，已拒绝写入：${entryName}`);
    }
  }
  const destPath = path.resolve(notesRoot, ...segments);
  if (!isPathWithinRoot(destPath, notesRoot)) {
    throw new Error(`非法笔记路径，已拒绝写入：${entryName}`);
  }
  assertValidBackupTargetPathLengths(destPath, segments, entryName, '笔记');
  return destPath;
};

const validateBackupMediaEntryPath = (entryName: string, mediaRoot: string): string => {
  const relRaw = entryName.slice('media/'.length);
  const normalizedPosix = relRaw.replace(/\\/g, '/');
  if (
    !normalizedPosix ||
    normalizedPosix.startsWith('/') ||
    normalizedPosix.endsWith('/') ||
    /^[A-Za-z]:/.test(normalizedPosix)
  ) {
    throw new Error(`非法媒体路径，已拒绝写入：${entryName}`);
  }
  for (let i = 0; i < normalizedPosix.length; i += 1) {
    const code = normalizedPosix.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      throw new Error(`非法媒体路径，已拒绝写入：${entryName}`);
    }
  }
  const segments = normalizedPosix.split('/');
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const deviceStem = seg.trim().split('.')[0].trim();
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      seg.startsWith('.') ||
      /[. ]$/.test(seg) ||
      WINDOWS_ILLEGAL_BACKUP_NAME_RE.test(seg) ||
      WINDOWS_RESERVED_BACKUP_STEM_RE.test(deviceStem)
    ) {
      throw new Error(`非法媒体路径，已拒绝写入：${entryName}`);
    }
  }
  const destPath = path.resolve(mediaRoot, ...segments);
  const mediaExt = path.extname(segments[segments.length - 1] ?? '').toLowerCase();
  if (!ALLOWED_BACKUP_MEDIA_EXTENSIONS.has(mediaExt)) {
    throw new Error(`不支持的媒体文件扩展名，已拒绝写入：${entryName}`);
  }
  if (!isPathWithinRoot(destPath, mediaRoot)) {
    throw new Error(`非法媒体路径，已拒绝写入：${entryName}`);
  }
  assertValidBackupTargetPathLengths(destPath, segments, entryName, '媒体');
  return destPath;
};

const formatTimestampForFilename = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}` +
    `${pad(date.getMonth() + 1)}` +
    `${pad(date.getDate())}-` +
    `${pad(date.getHours())}` +
    `${pad(date.getMinutes())}` +
    `${pad(date.getSeconds())}`
  );
};

const pathExists = async (targetPath: string): Promise<boolean> => {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

const resolveUniquePreRestorePath = async (
  backupsDir: string,
  now = new Date(),
): Promise<string> => {
  const stamp = formatTimestampForFilename(now);
  const base = path.join(backupsDir, `pre-restore-${stamp}.zip`);
  if (!(await pathExists(base))) {
    return base;
  }

  let index = 1;
  while (true) {
    const candidate = path.join(backupsDir, `pre-restore-${stamp}-${index}.zip`);
    if (!(await pathExists(candidate))) {
      return candidate;
    }
    index += 1;
  }
};

const detectBackupKindFromFile = async (filePath: string): Promise<'zip' | 'json'> => {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json') return 'json';
  if (ext === '.zip') return 'zip';
  try {
    const handle = await fs.open(filePath, 'r');
    try {
      const header = Buffer.allocUnsafe(4);
      const { bytesRead } = await handle.read(header, 0, 4, 0);
      if (
        bytesRead >= 4 &&
        header[0] === 0x50 &&
        header[1] === 0x4b &&
        header[2] === 0x03 &&
        header[3] === 0x04
      ) {
        return 'zip';
      }
    } finally {
      await handle.close();
    }
  } catch {
    // ignore read error when probing magic header
  }
  return 'json';
};

const atomicCopyFileSafe = async (srcPath: string, destPath: string): Promise<void> => {
  const resolvedDest = path.resolve(destPath);
  const destDir = path.dirname(resolvedDest);
  await fs.mkdir(destDir, { recursive: true });
  const tempPath = path.join(destDir, `.lm-${crypto.randomBytes(6).toString('hex')}.tmp`);
  const retryCodes = new Set(['EPERM', 'EACCES', 'EBUSY']);
  const retryDelaysMs = [25, 50, 100, 150, 200] as const;
  try {
    await fs.copyFile(srcPath, tempPath);
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
      try {
        await fs.rename(tempPath, resolvedDest);
        return;
      } catch (renameErr) {
        const code = (renameErr as NodeJS.ErrnoException | null)?.code ?? '';
        if (attempt < retryDelaysMs.length && retryCodes.has(code)) {
          await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]!));
          continue;
        }
        throw renameErr;
      }
    }
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
};

export const createBackupService = (deps: BackupServiceDeps): BackupService => {
  const zipLimits: ZipLimits = {
    maxEntries: deps.zipLimits?.maxEntries ?? DEFAULT_MAX_ZIP_ENTRIES,
    maxTotalBytes: deps.zipLimits?.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES,
  };
  const maxBackupFileBytes = deps.maxBackupFileBytes ?? MAX_BACKUP_FILE_BYTES;

  const normalizeAndDeduplicateSnapshot = (raw: unknown): DBData =>
    deduplicateEntityCollections(deps.normalizeSnapshot(raw));

  const exportBackupPackageInternal = async (
    options: ExportBackupPackageOptions & {
      notesMode?: CollectNotesMode;
      includeMedia?: boolean;
      extraNoteRelativePosixLowerPaths?: ReadonlySet<string>;
      skipDiskSpacePrecheck?: boolean;
    },
  ): Promise<BackupExportResult> => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-backup-export-'));
    try {
      const notesRoot = path.resolve(await deps.getNotesRoot());
      const rawUserDataDir = typeof deps.getUserDataDir === 'function' ? deps.getUserDataDir().trim() : '';

      if (!options.skipDiskSpacePrecheck) {
        const estimatedDbBytes = await getSqliteDbFileSize(deps.getSqliteDatabase());
        await checkDiskSpaceForBackup(
          os.tmpdir(),
          estimatedDbBytes + 4 * 1024 * 1024,
          '系统临时目录',
        );
      }

      const captureDb = async (): Promise<{
        legacySnapshot: DBData;
        dbEntry?: ZipFileEntrySource;
        dbDigest?: BackupEntryDigest;
        storageBackend: 'sqlite' | 'json';
        schemaVersion: number;
        userProfileFields: number;
        memoryItems: number;
      }> => {
        const sqliteDb = deps.getSqliteDatabase();
        const legacySnapshot = normalizeAndDeduplicateSnapshot(deps.getLegacySnapshot());
        if (sqliteDb !== null) {
          const tempDbPath = path.join(tempDir, 'lifemanager.db');
          await sqliteDb.backup(tempDbPath);

          let dbVer = SCHEMA_VERSION;
          let profileCount = 0;
          let memoryCount = 0;
          const copyDb = new Database(tempDbPath);
          try {
            copyDb.pragma('trusted_schema = OFF');
            copyDb.pragma('journal_mode = DELETE');
            expirePendingRunsInDb(copyDb);
            const dbSchemaVersion = readSchemaVersion(copyDb);
            if (dbSchemaVersion !== null) {
              dbVer = dbSchemaVersion;
            }
            const v2Counts = countV2RowsInDb(copyDb);
            profileCount = v2Counts.userProfileFields;
            memoryCount = v2Counts.memoryItems;
          } finally {
            copyDb.close();
          }

          const dbStat = await fs.stat(tempDbPath);
          const dbSha256 = await streamSha256File(tempDbPath);
          return {
            legacySnapshot,
            storageBackend: 'sqlite',
            schemaVersion: dbVer,
            userProfileFields: profileCount,
            memoryItems: memoryCount,
            dbDigest: {
              bytes: dbStat.size,
              sha256: dbSha256,
            },
            dbEntry: {
              name: 'lifemanager.db',
              filePath: tempDbPath,
              size: dbStat.size,
              compress: true,
            },
          };
        }

        const snapshotBuf = Buffer.from(JSON.stringify(legacySnapshot, null, 2), 'utf-8');
        return {
          legacySnapshot,
          storageBackend: 'json',
          schemaVersion: SCHEMA_VERSION,
          userProfileFields: 0,
          memoryItems: 0,
          dbDigest: {
            bytes: snapshotBuf.length,
            sha256: sha256Hex(snapshotBuf),
          },
          dbEntry: {
            name: 'db-snapshot.json',
            data: snapshotBuf,
            compress: true,
          },
        };
      };

      const captured = deps.withDBLock ? await deps.withDBLock(captureDb) : await captureDb();
      const { legacySnapshot, storageBackend, schemaVersion, userProfileFields, memoryItems } = captured;
      const zipSources: ZipFileEntrySource[] = captured.dbEntry ? [captured.dbEntry] : [];
      const entryDigests: Record<string, BackupEntryDigest> = {};
      if (captured.dbEntry && captured.dbDigest) {
        entryDigests[captured.dbEntry.name] = captured.dbDigest;
      }

      const prefsPayload: BackupPreferencesPayload = {
        store: sanitizeSafeStorePrefs(deps.readSafeStorePrefs()),
        renderer: sanitizeRendererPrefs(options.rendererPrefs),
      };
      const prefsBuffer = Buffer.from(JSON.stringify(prefsPayload, null, 2), 'utf-8');
      const reservedManifestBytes =
        MANIFEST_BASE_RESERVE_BYTES +
        (captured.dbEntry ? estimateManifestEntryBytes(captured.dbEntry.name) : 0) +
        estimateManifestEntryBytes('backup-prefs.json');
      const dbBytes = captured.dbDigest?.bytes ?? 0;
      const baseBytes = dbBytes + prefsBuffer.length + reservedManifestBytes;
      // Reserve entry slots for dbEntry + backup-prefs.json + manifest.json
      const reservedEntriesCount = zipSources.length + 2;

      const collectedNotes = await collectNotesEntries(notesRoot, {
        mode: options.notesMode ?? 'all',
        extraRelativePosixLowerPaths: options.extraNoteRelativePosixLowerPaths,
        maxEntries: zipLimits.maxEntries,
        maxTotalBytes: zipLimits.maxTotalBytes,
        initialEntriesCount: reservedEntriesCount,
        initialTotalBytes: baseBytes,
      });
      zipSources.push(...collectedNotes.entries);
      Object.assign(entryDigests, collectedNotes.digests);

      const notesReservedBytes = Object.entries(collectedNotes.digests).reduce(
        (sum, [entryName, digest]) => sum + digest.bytes + estimateManifestEntryBytes(entryName),
        0,
      );
      const collectedMedia = await collectMediaEntries(rawUserDataDir, {
        includeMedia: options.includeMedia ?? options.notesMode !== 'none',
        maxEntries: zipLimits.maxEntries,
        maxTotalBytes: zipLimits.maxTotalBytes,
        initialEntriesCount: reservedEntriesCount + collectedNotes.entries.length,
        initialTotalBytes: baseBytes + notesReservedBytes,
      });
      zipSources.push(...collectedMedia.entries);
      Object.assign(entryDigests, collectedMedia.digests);

      zipSources.push({
        name: 'backup-prefs.json',
        data: prefsBuffer,
        compress: true,
      });
      entryDigests['backup-prefs.json'] = {
        bytes: prefsBuffer.length,
        sha256: sha256Hex(prefsBuffer),
      };

      const summary = buildSummaryFromSnapshot(legacySnapshot, {
        userProfileFields,
        memoryItems,
        notesFiles: collectedNotes.notesFiles,
      });

      const effectiveNotesMode = options.notesMode ?? 'all';
      const manifest: BackupManifest = {
        formatVersion: BACKUP_FORMAT_VERSION,
        appVersion: deps.getAppVersion(),
        exportedAt: new Date().toISOString(),
        storageBackend,
        schemaVersion,
        secretsExcluded: true,
        notesIncluded: effectiveNotesMode !== 'none',
        sourceNotesRootHint: notesRoot,
        summary,
        entries: entryDigests,
      };

      zipSources.push({
        name: 'manifest.json',
        data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'),
        compress: true,
      });

      const resolvedTargetPath = path.resolve(options.targetPath);
      if (!options.skipDiskSpacePrecheck) {
        const estimatedPackageBytes =
          dbBytes + collectedNotes.totalBytes + collectedMedia.totalBytes + 4 * 1024 * 1024;
        await checkDiskSpaceForBackup(
          path.dirname(resolvedTargetPath),
          estimatedPackageBytes,
          '备份导出目录',
        );
      }

      const { bytes: writtenBytes } = await writeZipFileFromEntries(
        resolvedTargetPath,
        zipSources,
        {
          ...zipLimits,
          maxArchiveBytes: maxBackupFileBytes,
        },
      );

      return {
        canceled: false,
        filePath: resolvedTargetPath,
        kind: 'zip',
        summary,
        bytes: writtenBytes,
        secretsExcluded: true,
      };
    } finally {
      await removeDirSafely(tempDir);
    }
  };

  const exportBackupPackage = async (
    options: ExportBackupPackageOptions,
  ): Promise<BackupExportResult> => exportBackupPackageInternal(options);

  const exportJsonSnapshot = async (
    options: ExportJsonSnapshotOptions,
  ): Promise<BackupExportResult> => {
    const captureJson = async () => {
      const snapshot = normalizeAndDeduplicateSnapshot(deps.getLegacySnapshot());
      const jsonText = JSON.stringify(snapshot, null, 2);
      const summary = buildSummaryFromSnapshot(snapshot);
      return {
        jsonBuffer: Buffer.from(jsonText, 'utf-8'),
        summary,
      };
    };
    const { jsonBuffer, summary } = deps.withDBLock
      ? await deps.withDBLock(captureJson)
      : await captureJson();
    if (jsonBuffer.length > maxBackupFileBytes) {
      throw new ZipLimitError(
        'maxTotalBytes',
        `备份 JSON 快照体积超过安全上限（最大 ${formatLimitBytesForNotice(maxBackupFileBytes)}，maxTotalBytes）`,
      );
    }
    const writtenPath = await atomicWriteFile(options.targetPath, jsonBuffer);

    return {
      canceled: false,
      filePath: writtenPath,
      kind: 'json',
      summary,
      bytes: jsonBuffer.length,
      secretsExcluded: true,
    };
  };

  const inspectBackupInternal = async (
    filePath: string,
  ): Promise<{
    inspection: BackupInspectionResult;
    zipIndex?: ZipArchiveIndex;
    manifestEntries?: Record<string, BackupEntryDigest>;
  }> => {
    const resolvedPath = path.resolve(filePath);
    let fileSize = 0;
    try {
      const stat = await fs.stat(resolvedPath);
      fileSize = stat.size;
      if (stat.size > maxBackupFileBytes) {
        return {
          inspection: {
            valid: false,
            kind: await detectBackupKindFromFile(resolvedPath),
            filePath: resolvedPath,
            error: `备份文件体积超过安全上限（最大 ${formatLimitBytesForNotice(maxBackupFileBytes)}）`,
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        inspection: {
          valid: false,
          kind: path.extname(resolvedPath).toLowerCase() === '.zip' ? 'zip' : 'json',
          filePath: resolvedPath,
          error: `无法读取备份文件：${message}`,
          includesNotes: false,
          includesPrefs: false,
          secretsExcluded: true,
          warnings: [],
        },
      };
    }

    const kind = await detectBackupKindFromFile(resolvedPath);
    if (kind === 'json') {
      const maxStandaloneJsonBytes = Math.min(maxBackupFileBytes, MAX_SNAPSHOT_JSON_BYTES);
      if (fileSize > maxStandaloneJsonBytes) {
        return {
          inspection: {
            valid: false,
            kind: 'json',
            filePath: resolvedPath,
            error: `JSON 备份文件体积超过安全上限（最大 ${formatLimitBytesForNotice(maxStandaloneJsonBytes)}）`,
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }
      try {
        const rawJson = await fs.readFile(resolvedPath, 'utf-8');
        const parsed = parseJsonStrippingBom(rawJson);
        const jsonValidationError = validateJsonSnapshotFields(parsed, 'JSON 备份格式无效');
        if (jsonValidationError) {
          return {
            inspection: {
              valid: false,
              kind: 'json',
              filePath: resolvedPath,
              error: jsonValidationError,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        }

        const normalized = normalizeAndDeduplicateSnapshot(parsed);
        const summary = buildSummaryFromSnapshot(normalized);
        return {
          inspection: {
            valid: true,
            kind: 'json',
            filePath: resolvedPath,
            storageBackend: 'json',
            summary,
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [
              '纯 JSON 快照仅包含基础记录数据，不含笔记文件、应用偏好与 AI 记忆/画像数据；在当前模式下导入将会清空本机现有的 AI 记忆与用户画像数据。',
            ],
          },
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          inspection: {
            valid: false,
            kind: 'json',
            filePath: resolvedPath,
            error: `JSON 备份解析失败：${message}`,
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }
    }

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-backup-inspect-'));
    try {
      let zipIndex: ZipArchiveIndex;
      try {
        zipIndex = await readZipIndexFromFile(resolvedPath, zipLimits);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: `备份压缩包损坏或格式无效：${message}`,
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }

      const manifestMeta = zipIndex.entries.get('manifest.json');
      if (!manifestMeta) {
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: '备份压缩包缺少 manifest.json 清单文件',
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }

      let manifest: BackupManifest;
      try {
        const manifestMaxTotal = Math.min(
          zipLimits.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES,
          MAX_MANIFEST_JSON_BYTES,
        );
        if (manifestMeta.uncompressedSize > MAX_MANIFEST_JSON_BYTES) {
          throw new ZipLimitError(
            'maxTotalBytes',
            `manifest.json 体积超过安全上限（最大 ${formatLimitBytesForNotice(MAX_MANIFEST_JSON_BYTES)}）`,
          );
        }
        const manifestBuf = await extractZipEntryToBuffer(resolvedPath, manifestMeta, {
          ...zipLimits,
          maxTotalBytes: manifestMaxTotal,
        });
        manifest = parseJsonStrippingBom(manifestBuf.toString('utf-8')) as BackupManifest;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: `manifest.json 解析失败：${message}`,
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }

      if (!isPlainObject(manifest) || manifest.formatVersion !== BACKUP_FORMAT_VERSION) {
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: `不支持的备份格式版本（${String((manifest as Partial<BackupManifest>)?.formatVersion)}）`,
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }

      if (manifest.storageBackend !== 'sqlite' && manifest.storageBackend !== 'json') {
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: 'manifest.json 中的 storageBackend 无效',
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }

      if (
        typeof manifest.schemaVersion !== 'number' ||
        !Number.isInteger(manifest.schemaVersion) ||
        manifest.schemaVersion < 1
      ) {
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: 'manifest.json 中的 schemaVersion 无效',
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }

      if (manifest.schemaVersion > SCHEMA_VERSION) {
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: `备份数据库版本（v${manifest.schemaVersion}）高于当前应用支持版本（v${SCHEMA_VERSION}），请先升级应用`,
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }

      if (manifest.notesIncluded !== undefined && typeof manifest.notesIncluded !== 'boolean') {
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: 'manifest.json 中的 notesIncluded 字段无效',
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }

      if (!isValidSummary(manifest.summary) || !isPlainObject(manifest.entries)) {
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: 'manifest.json 缺少有效的 summary 或 entries 清单',
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }

      for (const entryName of zipIndex.entries.keys()) {
        if (entryName === 'manifest.json') continue;
        if (!Object.prototype.hasOwnProperty.call(manifest.entries, entryName)) {
          return {
            inspection: {
              valid: false,
              kind: 'zip',
              filePath: resolvedPath,
              error: `备份文件校验失败：发现未登记的额外条目 ${entryName}`,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        }
      }

      for (const [entryName, digest] of Object.entries(manifest.entries)) {
        if (
          !isPlainObject(digest) ||
          !isNonNegativeInteger(digest.bytes) ||
          typeof digest.sha256 !== 'string'
        ) {
          return {
            inspection: {
              valid: false,
              kind: 'zip',
              filePath: resolvedPath,
              error: `manifest.json 中条目校验信息无效：${entryName}`,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        }

        const entryMeta = zipIndex.entries.get(entryName);
        if (!entryMeta) {
          return {
            inspection: {
              valid: false,
              kind: 'zip',
              filePath: resolvedPath,
              error: `备份文件校验失败：缺少条目 ${entryName}`,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        }

        try {
          const hashed = await hashZipEntrySha256(resolvedPath, entryMeta, zipLimits);
          if (hashed.bytes !== digest.bytes || hashed.sha256 !== digest.sha256) {
            return {
              inspection: {
                valid: false,
                kind: 'zip',
                filePath: resolvedPath,
                error: `备份文件校验失败：${entryName} 已损坏或校验和不匹配`,
                includesNotes: false,
                includesPrefs: false,
                secretsExcluded: true,
                warnings: [],
              },
            };
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            inspection: {
              valid: false,
              kind: 'zip',
              filePath: resolvedPath,
              error: `备份压缩包损坏或格式无效：${message}`,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        }
      }

      const sqliteDbMeta = zipIndex.entries.get('lifemanager.db');
      const jsonSnapshotMeta = zipIndex.entries.get('db-snapshot.json');
      const hasSqliteDb = Boolean(sqliteDbMeta && Object.prototype.hasOwnProperty.call(manifest.entries, 'lifemanager.db'));
      const hasJsonSnapshot = Boolean(jsonSnapshotMeta && Object.prototype.hasOwnProperty.call(manifest.entries, 'db-snapshot.json'));
      if (!hasSqliteDb && !hasJsonSnapshot) {
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: '备份压缩包缺少核心数据库内容（lifemanager.db 或 db-snapshot.json）',
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }
      if (manifest.storageBackend === 'sqlite' && (!hasSqliteDb || hasJsonSnapshot)) {
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: 'manifest.json 中的 storageBackend 为 sqlite，与备份包内数据库文件不一致',
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }
      if (manifest.storageBackend === 'json' && (!hasJsonSnapshot || hasSqliteDb)) {
        return {
          inspection: {
            valid: false,
            kind: 'zip',
            filePath: resolvedPath,
            error: 'manifest.json 中的 storageBackend 为 json，与备份包内数据库文件不一致',
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }

      if (hasSqliteDb && sqliteDbMeta) {
        const tempDbPath = path.join(tempDir, 'inspect.db');
        await extractZipEntryToFile(resolvedPath, sqliteDbMeta, tempDbPath, zipLimits);
        let checkDb: Database.Database | null = null;
        try {
          checkDb = new Database(tempDbPath, { readonly: true });
          checkDb.pragma('trusted_schema = OFF');
          const unsafeObjects = checkDb
            .prepare(
              `SELECT type, name FROM sqlite_master WHERE type IN ('trigger', 'view')`,
            )
            .all() as Array<{ type?: string; name?: string }>;
          if (unsafeObjects.length > 0) {
            return {
              inspection: {
                valid: false,
                kind: 'zip',
                filePath: resolvedPath,
                error: '备份数据库包含不受支持的触发器或视图对象，已拒绝加载',
                includesNotes: false,
                includesPrefs: false,
                secretsExcluded: true,
                warnings: [],
              },
            };
          }
          const quickCheckRows = checkDb.pragma('quick_check') as Array<{ quick_check?: string }>;
          const quickCheckOk =
            Array.isArray(quickCheckRows) &&
            quickCheckRows.length > 0 &&
            quickCheckRows.every((row) => row.quick_check === 'ok');
          if (!quickCheckOk) {
            return {
              inspection: {
                valid: false,
                kind: 'zip',
                filePath: resolvedPath,
                error: '备份数据库完整性校验失败（PRAGMA quick_check 未通过）',
                includesNotes: false,
                includesPrefs: false,
                secretsExcluded: true,
                warnings: [],
              },
            };
          }

          for (const requiredTable of REQUIRED_SQLITE_SWAP_TABLES) {
            if (!tableExists(checkDb, requiredTable)) {
              return {
                inspection: {
                  valid: false,
                  kind: 'zip',
                  filePath: resolvedPath,
                  error: `备份数据库缺少核心表：${requiredTable}`,
                  includesNotes: false,
                  includesPrefs: false,
                  secretsExcluded: true,
                  warnings: [],
                },
              };
            }
          }

          let dbSchemaVer: number | null;
          try {
            dbSchemaVer = readSchemaVersion(checkDb);
          } catch (schemaError) {
            const schemaMsg = schemaError instanceof Error ? schemaError.message : String(schemaError);
            return {
              inspection: {
                valid: false,
                kind: 'zip',
                filePath: resolvedPath,
                error: `备份数据库版本标记无效（meta.schema_version）：${schemaMsg}`,
                includesNotes: false,
                includesPrefs: false,
                secretsExcluded: true,
                warnings: [],
              },
            };
          }
          if (dbSchemaVer === null) {
            return {
              inspection: {
                valid: false,
                kind: 'zip',
                filePath: resolvedPath,
                error: '备份数据库缺少版本标记（meta.schema_version），无法确认结构兼容性',
                includesNotes: false,
                includesPrefs: false,
                secretsExcluded: true,
                warnings: [],
              },
            };
          }
          if (!Number.isInteger(dbSchemaVer) || dbSchemaVer < 1) {
            return {
              inspection: {
                valid: false,
                kind: 'zip',
                filePath: resolvedPath,
                error: `备份数据库内部版本无效（meta.schema_version = ${String(dbSchemaVer)}），必须为正整数`,
                includesNotes: false,
                includesPrefs: false,
                secretsExcluded: true,
                warnings: [],
              },
            };
          }
          if (dbSchemaVer > SCHEMA_VERSION) {
            return {
              inspection: {
                valid: false,
                kind: 'zip',
                filePath: resolvedPath,
                error: `备份数据库内部版本（v${dbSchemaVer}）高于当前应用支持版本（v${SCHEMA_VERSION}）`,
                includesNotes: false,
                includesPrefs: false,
                secretsExcluded: true,
                warnings: [],
              },
            };
          }
          if (dbSchemaVer !== manifest.schemaVersion) {
            return {
              inspection: {
                valid: false,
                kind: 'zip',
                filePath: resolvedPath,
                error: `manifest.json 中的 schemaVersion（v${manifest.schemaVersion}）与备份数据库内部版本（v${dbSchemaVer}）不一致`,
                includesNotes: false,
                includesPrefs: false,
                secretsExcluded: true,
                warnings: [],
              },
            };
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            inspection: {
              valid: false,
              kind: 'zip',
              filePath: resolvedPath,
              error: `备份数据库校验失败：${message}`,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        } finally {
          checkDb?.close();
        }
      } else if (hasJsonSnapshot && jsonSnapshotMeta) {
        try {
          if (jsonSnapshotMeta.uncompressedSize > MAX_SNAPSHOT_JSON_BYTES) {
            throw new ZipLimitError(
              'maxTotalBytes',
              `db-snapshot.json 体积超过安全上限（最大 ${formatLimitBytesForNotice(MAX_SNAPSHOT_JSON_BYTES)}）`,
            );
          }
          const snapshotBuf = await extractZipEntryToBuffer(resolvedPath, jsonSnapshotMeta, {
            ...zipLimits,
            maxTotalBytes: Math.min(
              zipLimits.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES,
              MAX_SNAPSHOT_JSON_BYTES,
            ),
          });
          const parsedSnapshot = parseJsonStrippingBom(snapshotBuf.toString('utf-8'));
          const snapshotValidationError = validateJsonSnapshotFields(
            parsedSnapshot,
            '备份内 db-snapshot.json 格式无效',
          );
          if (snapshotValidationError) {
            return {
              inspection: {
                valid: false,
                kind: 'zip',
                filePath: resolvedPath,
                error: snapshotValidationError,
                includesNotes: false,
                includesPrefs: false,
                secretsExcluded: true,
                warnings: [],
              },
            };
          }
          normalizeAndDeduplicateSnapshot(parsedSnapshot);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            inspection: {
              valid: false,
              kind: 'zip',
              filePath: resolvedPath,
              error: `备份内 db-snapshot.json 解析失败：${message}`,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        }
      }

      const prefsMeta = zipIndex.entries.get('backup-prefs.json');
      const includesPrefs = Boolean(prefsMeta);
      if (prefsMeta) {
        try {
          if (prefsMeta.uncompressedSize > MAX_BACKUP_PREFS_JSON_BYTES) {
            throw new ZipLimitError(
              'maxTotalBytes',
              `backup-prefs.json 体积超过安全上限（最大 ${formatLimitBytesForNotice(MAX_BACKUP_PREFS_JSON_BYTES)}）`,
            );
          }
          const prefsBuf = await extractZipEntryToBuffer(resolvedPath, prefsMeta, {
            ...zipLimits,
            maxTotalBytes: Math.min(
              zipLimits.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES,
              MAX_BACKUP_PREFS_JSON_BYTES,
            ),
          });
          const prefsParsed = parseJsonStrippingBom(prefsBuf.toString('utf-8'));
          if (!isPlainObject(prefsParsed)) {
            throw new Error('backup-prefs.json must be an object');
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            inspection: {
              valid: false,
              kind: 'zip',
              filePath: resolvedPath,
              error: `备份内偏好设置格式无效：${message}`,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        }
      }

      const hasNoteEntries = [...zipIndex.entries.keys()].some((name) => name.startsWith('notes/'));
      const includesNotes = manifest.notesIncluded !== false && hasNoteEntries;
      const warnings: string[] = [];
      if (manifest.storageBackend === 'json') {
        warnings.push('此备份来自旧版 JSON 存储模式，不包含 AI 画像与离散记忆表。');
      }
      if (!includesNotes) {
        warnings.push('此备份压缩包不包含笔记文件，恢复时将保留当前本机笔记不删除。');
      }

      const currentNotesRoot = path.resolve(await deps.getNotesRoot());
      const seenNoteLowerPaths = new Map<string, string>();
      for (const [entryName, entryMeta] of zipIndex.entries.entries()) {
        if (!entryName.startsWith('notes/')) continue;
        const normalizedNoteLower = entryName.replace(/\\/g, '/').toLowerCase();
        const conflict = seenNoteLowerPaths.get(normalizedNoteLower);
        if (conflict !== undefined) {
          return {
            inspection: {
              valid: false,
              kind: 'zip',
              filePath: resolvedPath,
              error: `备份压缩包中存在仅大小写不同的冲突笔记路径（${conflict} 与 ${entryName}），在 Windows/macOS 上会导致文件覆盖，已拒绝恢复`,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        }
        seenNoteLowerPaths.set(normalizedNoteLower, entryName);
        try {
          validateBackupNoteEntryPath(entryName, currentNotesRoot);
          if (entryName.slice('notes/'.length).replace(/\\/g, '/') === NOTES_META_POSIX_PATH) {
            if (entryMeta.uncompressedSize > MAX_NOTE_META_JSON_BYTES) {
              throw new ZipLimitError(
                'maxTotalBytes',
                `note-meta.json 体积超过安全上限（最大 ${formatLimitBytesForNotice(MAX_NOTE_META_JSON_BYTES)}）`,
              );
            }
            const metaBuf = await extractZipEntryToBuffer(resolvedPath, entryMeta, {
              ...zipLimits,
              maxTotalBytes: Math.min(
                zipLimits.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES,
                MAX_NOTE_META_JSON_BYTES,
              ),
            });
            transformNoteMetaDocKeys(metaBuf.toString('utf-8'), false);
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            inspection: {
              valid: false,
              kind: 'zip',
              filePath: resolvedPath,
              error: message,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        }
      }
      const rawUserDataDir = typeof deps.getUserDataDir === 'function' ? deps.getUserDataDir().trim() : '';
      const mediaInspectRoot = path.join(path.resolve(rawUserDataDir || os.tmpdir()), 'media');
      const seenMediaLowerPaths = new Map<string, string>();
      for (const entryName of zipIndex.entries.keys()) {
        if (!entryName.startsWith('media/')) continue;
        const normalizedMediaLower = entryName.replace(/\\/g, '/').toLowerCase();
        const conflict = seenMediaLowerPaths.get(normalizedMediaLower);
        if (conflict !== undefined) {
          return {
            inspection: {
              valid: false,
              kind: 'zip',
              filePath: resolvedPath,
              error: `备份压缩包中存在仅大小写不同的冲突媒体路径（${conflict} 与 ${entryName}），在 Windows/macOS 上会导致文件覆盖，已拒绝恢复`,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        }
        seenMediaLowerPaths.set(normalizedMediaLower, entryName);
        try {
          validateBackupMediaEntryPath(entryName, mediaInspectRoot);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            inspection: {
              valid: false,
              kind: 'zip',
              filePath: resolvedPath,
              error: message,
              includesNotes: false,
              includesPrefs: false,
              secretsExcluded: true,
              warnings: [],
            },
          };
        }
      }
      if (
        includesNotes &&
        typeof manifest.sourceNotesRootHint === 'string' &&
        manifest.sourceNotesRootHint.trim().length > 0 &&
        path.resolve(manifest.sourceNotesRootHint) !== currentNotesRoot
      ) {
        warnings.push(
          `备份来源笔记目录为「${manifest.sourceNotesRootHint}」，恢复时将写入当前设备笔记目录「${currentNotesRoot}」（不会修改笔记路径设置）。`,
        );
      }

      void fileSize;
      return {
        inspection: {
          valid: true,
          kind: 'zip',
          filePath: resolvedPath,
          exportedAt: manifest.exportedAt,
          appVersion: manifest.appVersion,
          schemaVersion: manifest.schemaVersion,
          storageBackend: manifest.storageBackend,
          summary: manifest.summary,
          includesNotes,
          includesPrefs,
          secretsExcluded: true,
          warnings,
        },
        zipIndex,
        manifestEntries: manifest.entries,
      };
    } finally {
      await removeDirSafely(tempDir);
    }
  };

  const inspectBackupFile = async (filePath: string): Promise<BackupInspectionResult> =>
    (await inspectBackupInternal(filePath)).inspection;

  const restoreBackupFile = async (
    filePath: string,
    options?: RestoreBackupOptions,
  ): Promise<BackupRestoreResult> => {
    const inspected = await inspectBackupInternal(filePath);
    const { inspection } = inspected;
    if (!inspection.valid || !inspection.summary) {
      throw new Error(inspection.error || '备份文件校验失败，已中止恢复');
    }

    const rawPreRestoreRendererPrefs =
      options?.rendererPrefs !== undefined
        ? options.rendererPrefs
        : (deps.getRendererPrefs ? await deps.getRendererPrefs() : undefined);
    const preRestoreRendererPrefs = sanitizeRendererPrefs(rawPreRestoreRendererPrefs);

    const hadSqliteBackend = deps.getSqliteDatabase() !== null;
    const warnings = [...inspection.warnings];
    const rawUserDataDir = typeof deps.getUserDataDir === 'function' ? deps.getUserDataDir().trim() : '';
    const backupsDir = path.join(path.resolve(rawUserDataDir || os.tmpdir()), 'backups');
    const preRestoreBackupPath = await resolveUniquePreRestorePath(backupsDir);

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-backup-restore-'));
    let rendererPrefs: BackupRendererPrefs | undefined;
    const previousSafeStorePrefs = sanitizeSafeStorePrefs(deps.readSafeStorePrefs());
    let preRestoreBackupCreated = false;
    let preRestoreNotesDirCreated: string | null = null;
    let dbSwapped = false;
    let notesMutated = false;
    let mediaMutated = false;
    let prefsMutated = false;
    let notesRootForRollback: string | null = null;
    let mediaRootForRollback: string | null = null;
    let stagedRollbackDbPath: string | null = null;
    let stagedRollbackLegacySnapshot: DBData | null = null;
    let stagedRollbackNotesDir: string | null = null;
    let stagedRollbackNoteRelPaths: string[] = [];
    let stagedRollbackMediaDir: string | null = null;
    let stagedRollbackMediaRelPaths: string[] = [];
    const newlyCreatedNonMdDestPaths: string[] = [];
    const newlyCreatedMediaDestPaths: string[] = [];

    try {
      const preparedNoteWrites: Array<{
        entryName: string;
        meta: ZipArchiveEntryMeta;
        destPath: string;
        relPosix: string;
      }> = [];
      const preparedMediaWrites: Array<{
        entryName: string;
        meta: ZipArchiveEntryMeta;
        destPath: string;
        relPosix: string;
      }> = [];
      const overwriteTargetRelLowerSet = new Set<string>();
      const notesRoot = path.resolve(await deps.getNotesRoot());
      let inspectedDbBytes = 0;
      let inspectedNotesBytes = 0;
      let inspectedMediaBytes = 0;

      const shouldRestoreNotes = inspection.kind === 'zip' && inspection.includesNotes;
      if (inspection.kind === 'zip') {
        const zipIndex = inspected.zipIndex!;
        if (shouldRestoreNotes) {
          notesRootForRollback = notesRoot;
          const seenPreparedLower = new Map<string, string>();
          for (const [entryName, meta] of zipIndex.entries.entries()) {
            if (entryName.startsWith('notes/')) {
              const relPosix = entryName.slice('notes/'.length).replace(/\\/g, '/');
              const lowerRel = relPosix.toLowerCase();
              const conflict = seenPreparedLower.get(lowerRel);
              if (conflict !== undefined) {
                throw new Error(
                  `备份压缩包中存在仅大小写不同的冲突笔记路径（${conflict} 与 ${entryName}），已中止恢复`,
                );
              }
              seenPreparedLower.set(lowerRel, entryName);
              const destPath = validateBackupNoteEntryPath(entryName, notesRoot);
              preparedNoteWrites.push({ entryName, meta, destPath, relPosix });
              overwriteTargetRelLowerSet.add(lowerRel);
              inspectedNotesBytes += meta.uncompressedSize;
            }
          }
        }

        if (rawUserDataDir) {
          const mediaEntries = [...zipIndex.entries.entries()].filter(([name]) =>
            name.startsWith('media/'),
          );
          if (mediaEntries.length > 0) {
            const mediaRoot = path.join(path.resolve(rawUserDataDir), 'media');
            mediaRootForRollback = mediaRoot;
            const seenPreparedMediaLower = new Map<string, string>();
            for (const [entryName, meta] of mediaEntries) {
              const relPosix = entryName.slice('media/'.length).replace(/\\/g, '/');
              const lowerRel = relPosix.toLowerCase();
              const conflict = seenPreparedMediaLower.get(lowerRel);
              if (conflict !== undefined) {
                throw new Error(
                  `备份压缩包中存在仅大小写不同的冲突媒体路径（${conflict} 与 ${entryName}），已中止恢复`,
                );
              }
              seenPreparedMediaLower.set(lowerRel, entryName);
              const destPath = validateBackupMediaEntryPath(entryName, mediaRoot);
              preparedMediaWrites.push({ entryName, meta, destPath, relPosix });
              inspectedMediaBytes += meta.uncompressedSize;
            }
          }
        }

        inspectedDbBytes =
          zipIndex.entries.get('lifemanager.db')?.uncompressedSize ??
          zipIndex.entries.get('db-snapshot.json')?.uncompressedSize ??
          0;
      } else {
        try {
          inspectedDbBytes = (await fs.stat(inspection.filePath)).size;
        } catch {
          inspectedDbBytes = 0;
        }
      }

      const currentDbBytes = await getSqliteDbFileSize(deps.getSqliteDatabase());
      const currentNotesBytes = await measureNotesDirBytes(notesRoot, 'all');
      const currentOverwrittenNotesBytes =
        inspection.kind === 'zip'
          ? await measureNotesDirBytes(notesRoot, 'affected', overwriteTargetRelLowerSet)
          : 0;
      const currentMediaRoot = rawUserDataDir ? path.join(path.resolve(rawUserDataDir), 'media') : '';
      const currentMediaBytes = currentMediaRoot ? await measureDirFilesBytes(currentMediaRoot) : 0;
      const currentOverwrittenMediaBytes =
        preparedMediaWrites.length > 0
          ? await measureExistingTargetFilesBytes(preparedMediaWrites)
          : 0;

      await checkDiskSpaceForBackup(
        backupsDir,
        currentDbBytes + currentNotesBytes + currentMediaBytes + 8 * 1024 * 1024,
        '应急备份目录',
      );
      await checkDiskSpaceForBackup(
        os.tmpdir(),
        currentDbBytes + currentOverwrittenNotesBytes + currentOverwrittenMediaBytes + inspectedDbBytes + inspectedNotesBytes + inspectedMediaBytes + 8 * 1024 * 1024,
        '系统临时目录',
      );
      if (rawUserDataDir) {
        await checkDiskSpaceForBackup(
          rawUserDataDir,
          inspectedDbBytes + inspectedMediaBytes + 4 * 1024 * 1024,
          '应用数据目录',
        );
      }
      if (shouldRestoreNotes) {
        await checkDiskSpaceForBackup(
          notesRoot,
          inspectedNotesBytes + 4 * 1024 * 1024,
          '笔记目录',
        );
      }

      if (shouldRestoreNotes) {
        // T04-06: 在破坏性写入前预检笔记目录写删权限，避免中途因文件锁定/只读进入撕裂状态。
        await precheckNotesDirWritableForRestore(notesRoot, preparedNoteWrites);
      }
      if (inspection.kind === 'zip') {
        // 媒体目录恢复保持增量覆盖/写入语义，避免误删本机其余未打包媒体文件。
        if (mediaRootForRollback && preparedMediaWrites.length > 0) {
          await precheckMediaDirWritableForRestore(mediaRootForRollback, preparedMediaWrites);
        }
      }

      // 创建持久化恢复前安全快照；当现有笔记目录过大超出 ZIP 容量上限时，降级保存数据库与受影响笔记而非阻塞恢复或产出不可读压缩包
      try {
        await exportBackupPackageInternal({
          targetPath: preRestoreBackupPath,
          rendererPrefs: preRestoreRendererPrefs,
          notesMode: 'all',
          skipDiskSpacePrecheck: true,
        });
        preRestoreBackupCreated = true;
      } catch (error) {
        if (!(error instanceof ZipLimitError)) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`创建恢复前安全快照失败，已中止恢复：${message}`);
        }

        if (!shouldRestoreNotes) {
          try {
            await exportBackupPackageInternal({
              targetPath: preRestoreBackupPath,
              rendererPrefs: preRestoreRendererPrefs,
              notesMode: 'none',
              skipDiskSpacePrecheck: true,
            });
            preRestoreBackupCreated = true;
            warnings.push(
              inspection.kind === 'json'
                ? '当前笔记目录文件数或体积超出单包上限，恢复前安全快照仅包含数据库与偏好设置（纯 JSON 恢复不会修改笔记目录）。'
                : '当前笔记目录文件数或体积超出单包上限，恢复前安全快照仅包含数据库与偏好设置（本次恢复不会修改当前笔记目录）。',
            );
          } catch (fallbackError) {
            const message = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
            throw new Error(`创建恢复前安全快照失败，已中止恢复：${message}`);
          }
        } else {
          try {
            await exportBackupPackageInternal({
              targetPath: preRestoreBackupPath,
              rendererPrefs: preRestoreRendererPrefs,
              notesMode: 'markdown-only',
              includeMedia: false,
              extraNoteRelativePosixLowerPaths: overwriteTargetRelLowerSet,
              skipDiskSpacePrecheck: true,
            });
            preRestoreBackupCreated = true;
            warnings.push(
              '当前笔记目录附件体积或文件数超出单包上限，恢复前安全快照已保留数据库、Markdown 笔记与受影响文件（未受影响的大体积附件保留在原目录）。',
            );
          } catch (mdFallbackError) {
            if (!(mdFallbackError instanceof ZipLimitError)) {
              const message = mdFallbackError instanceof Error ? mdFallbackError.message : String(mdFallbackError);
              throw new Error(`创建恢复前安全快照失败，已中止恢复：${message}`);
            }

            try {
              await exportBackupPackageInternal({
                targetPath: preRestoreBackupPath,
                rendererPrefs: preRestoreRendererPrefs,
                notesMode: 'none',
                skipDiskSpacePrecheck: true,
              });
              preRestoreBackupCreated = true;
              const preRestoreNotesDir = preRestoreBackupPath.replace(/\.zip$/i, '-notes');
              if (notesRootForRollback) {
                try {
                  await stageAffectedNotesToDir(
                    notesRootForRollback,
                    preRestoreNotesDir,
                    overwriteTargetRelLowerSet,
                  );
                  if (await pathExists(preRestoreNotesDir)) {
                    preRestoreNotesDirCreated = preRestoreNotesDir;
                  }
                } catch (stageNotesError) {
                  await removeDirSafely(preRestoreNotesDir);
                  throw stageNotesError;
                }
              }
              warnings.push(
                `当前笔记目录文件数或体积超出 ZIP 压缩包上限，恢复前安全快照仅包含数据库与偏好设置，受影响的原有笔记文件已备份至目录「${preRestoreNotesDir}」。`,
              );
            } catch (dbOnlyError) {
              const message = dbOnlyError instanceof Error ? dbOnlyError.message : String(dbOnlyError);
              throw new Error(`创建恢复前安全快照失败，已中止恢复：${message}`);
            }
          }
        }
      }

      // 在任何破坏性写入之前，先在本地临时目录暂存一份不依赖 ZIP 解压的直连回滚副本
      try {
        const stagePreRestoreDb = async (): Promise<void> => {
          const sqliteDb = deps.getSqliteDatabase();
          if (sqliteDb !== null) {
            const localRollbackDb = path.join(tempDir, 'staged-rollback.db');
            await sqliteDb.backup(localRollbackDb);
            const verifyCopy = new Database(localRollbackDb);
            try {
              verifyCopy.pragma('trusted_schema = OFF');
              verifyCopy.pragma('journal_mode = DELETE');
            } finally {
              verifyCopy.close();
            }
            stagedRollbackDbPath = localRollbackDb;
          } else {
            stagedRollbackLegacySnapshot = JSON.parse(
              JSON.stringify(normalizeAndDeduplicateSnapshot(deps.getLegacySnapshot())),
            ) as DBData;
          }
        };
        if (deps.withDBLock) {
          await deps.withDBLock(stagePreRestoreDb);
        } else {
          await stagePreRestoreDb();
        }
      } catch (stageError) {
        const message = stageError instanceof Error ? stageError.message : String(stageError);
        throw new Error(`准备本地恢复前安全回滚副本失败，已中止恢复：${message}`);
      }

      const verifyExtractedBufferDigest = (entryName: string, data: Buffer): void => {
        const expected = inspected.manifestEntries?.[entryName];
        if (!expected) {
          throw new Error(`备份文件校验失败：缺少条目 ${entryName} 的校验信息`);
        }
        if (data.length !== expected.bytes || sha256Hex(data) !== expected.sha256) {
          throw new Error(`备份文件在恢复期间发生变化或已损坏：${entryName}`);
        }
      };

      const verifyExtractedFileDigest = async (entryName: string, extractedPath: string): Promise<void> => {
        const expected = inspected.manifestEntries?.[entryName];
        if (!expected) {
          throw new Error(`备份文件校验失败：缺少条目 ${entryName} 的校验信息`);
        }
        const extractedStat = await fs.stat(extractedPath);
        const extractedSha256 = await streamSha256File(extractedPath);
        if (extractedStat.size !== expected.bytes || extractedSha256 !== expected.sha256) {
          throw new Error(`备份文件在恢复期间发生变化或已损坏：${entryName}`);
        }
      };

      if (inspection.kind === 'json') {
        const rawJson = await fs.readFile(inspection.filePath, 'utf-8');
        const parsed = parseJsonStrippingBom(rawJson);
        const normalized = normalizeAndDeduplicateSnapshot(parsed);
        // LIFE-03: 仅在预检、解析与回滚快照均成功后，才进入破坏性应用阶段中止活跃专注与清理运行态。
        if (options?.onBeforeDestructiveApply) {
          await options.onBeforeDestructiveApply();
        }
        const legacyResult = await deps.replaceAllLegacySnapshot(normalized);
        dbSwapped = true;
        if (isPlainObject(legacyResult) && Array.isArray(legacyResult.warnings)) {
          for (const w of legacyResult.warnings) {
            if (typeof w === 'string' && w.trim()) {
              warnings.push(w);
            }
          }
        }
      } else {
        const zipIndex = inspected.zipIndex!;

        if (shouldRestoreNotes && notesRootForRollback) {
          const activeNotesRoot = notesRootForRollback;
          stagedRollbackNotesDir = path.join(tempDir, 'staged-rollback-notes');
          stagedRollbackNoteRelPaths = await stageAffectedNotesToDir(
            activeNotesRoot,
            stagedRollbackNotesDir,
            overwriteTargetRelLowerSet,
          );
          for (const { destPath, relPosix } of preparedNoteWrites) {
            const isManagedByDeletePass =
              relPosix === NOTES_META_POSIX_PATH || isMarkdownFileName(path.basename(relPosix));
            if (!isManagedByDeletePass && !(await pathExists(destPath))) {
              newlyCreatedNonMdDestPaths.push(destPath);
            }
          }
        }

        // 媒体目录恢复保持增量覆盖/写入语义，避免误删本机其余未打包媒体文件。
        if (mediaRootForRollback && preparedMediaWrites.length > 0) {
          stagedRollbackMediaDir = path.join(tempDir, 'staged-rollback-media');
          stagedRollbackMediaRelPaths = await stageTargetMediaFilesToDir(
            mediaRootForRollback,
            stagedRollbackMediaDir,
            preparedMediaWrites,
          );
          for (const { destPath } of preparedMediaWrites) {
            if (!(await pathExists(destPath))) {
              newlyCreatedMediaDestPaths.push(destPath);
            }
          }
        }

        // 先将笔记与媒体条目全部解压到 tempDir 暂存并完成 SHA-256 校验，通过后再进入换库/删笔记/覆写媒体阶段。
        const stagedNoteFiles: Array<{
          stagedPath: string;
          destPath: string;
          relPosix: string;
          mtimeMs?: number;
        }> = [];
        if (shouldRestoreNotes && notesRootForRollback && preparedNoteWrites.length > 0) {
          const tempNotesStageDir = path.join(tempDir, 'staged-extract-notes');
          await fs.mkdir(tempNotesStageDir, { recursive: true });
          for (let i = 0; i < preparedNoteWrites.length; i += 1) {
            const { entryName, meta, destPath, relPosix } = preparedNoteWrites[i]!;
            const stagedPath = path.join(tempNotesStageDir, `${i}.bin`);
            if (relPosix === NOTES_META_POSIX_PATH) {
              if (meta.uncompressedSize > MAX_NOTE_META_JSON_BYTES) {
                throw new ZipLimitError(
                  'maxTotalBytes',
                  `note-meta.json 体积超过安全上限（最大 ${formatLimitBytesForNotice(MAX_NOTE_META_JSON_BYTES)}）`,
                );
              }
              const metaBuf = await extractZipEntryToBuffer(inspection.filePath, meta, {
                ...zipLimits,
                maxTotalBytes: Math.min(
                  zipLimits.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES,
                  MAX_NOTE_META_JSON_BYTES,
                ),
              });
              verifyExtractedBufferDigest(entryName, metaBuf);
              const transformedMeta = transformNoteMetaDocKeys(metaBuf.toString('utf-8'), false);
              await atomicWriteFileSafe(stagedPath, transformedMeta);
            } else {
              await extractZipEntryToFile(inspection.filePath, meta, stagedPath, zipLimits);
              await verifyExtractedFileDigest(entryName, stagedPath);
            }
            stagedNoteFiles.push({
              stagedPath,
              destPath,
              relPosix,
              mtimeMs: meta.mtimeMs,
            });
          }
        }

        const stagedMediaFiles: Array<{
          stagedPath: string;
          destPath: string;
        }> = [];
        if (mediaRootForRollback && preparedMediaWrites.length > 0) {
          const tempMediaStageDir = path.join(tempDir, 'staged-extract-media');
          await fs.mkdir(tempMediaStageDir, { recursive: true });
          for (let i = 0; i < preparedMediaWrites.length; i += 1) {
            const { entryName, meta, destPath } = preparedMediaWrites[i]!;
            const stagedPath = path.join(tempMediaStageDir, `${i}.bin`);
            await extractZipEntryToFile(inspection.filePath, meta, stagedPath, zipLimits);
            await verifyExtractedFileDigest(entryName, stagedPath);
            stagedMediaFiles.push({ stagedPath, destPath });
          }
        }

        const sqliteDbMeta = zipIndex.entries.get('lifemanager.db');
        const jsonSnapshotMeta = zipIndex.entries.get('db-snapshot.json');
        if (sqliteDbMeta) {
          const tempDbPath = path.join(tempDir, 'restore.db');
          await extractZipEntryToFile(inspection.filePath, sqliteDbMeta, tempDbPath, zipLimits);
          await verifyExtractedFileDigest('lifemanager.db', tempDbPath);

          const restoreDb = new Database(tempDbPath);
          let extractedSnapshot: DBData | null = null;
          try {
            restoreDb.pragma('trusted_schema = OFF');
            restoreDb.pragma('journal_mode = DELETE');
            expirePendingRunsInDb(restoreDb);
            if (deps.getSqliteDatabase() === null) {
              extractedSnapshot = normalizeAndDeduplicateSnapshot(extractSnapshotFromSqliteDb(restoreDb));
            }
          } finally {
            restoreDb.close();
          }

          // LIFE-03: 仅在回滚快照暂存与 restore.db 解压/校验均成功后，才进入破坏性应用阶段。
          if (options?.onBeforeDestructiveApply) {
            await options.onBeforeDestructiveApply();
          }

          if (deps.getSqliteDatabase() !== null) {
            await deps.swapMainSqliteFile(tempDbPath);
            dbSwapped = true;
          } else if (extractedSnapshot) {
            const legacyResult = await deps.replaceAllLegacySnapshot(extractedSnapshot);
            dbSwapped = true;
            if (isPlainObject(legacyResult) && Array.isArray(legacyResult.warnings)) {
              for (const w of legacyResult.warnings) {
                if (typeof w === 'string' && w.trim()) {
                  warnings.push(w);
                }
              }
            }
            warnings.push('当前应用处于旧版 JSON 存储模式，已恢复核心记录数据（AI 记忆与画像表需在 SQLite 模式下恢复）。');
          }
        } else if (jsonSnapshotMeta) {
          if (jsonSnapshotMeta.uncompressedSize > MAX_SNAPSHOT_JSON_BYTES) {
            throw new ZipLimitError(
              'maxTotalBytes',
              `db-snapshot.json 体积超过安全上限（最大 ${formatLimitBytesForNotice(MAX_SNAPSHOT_JSON_BYTES)}）`,
            );
          }
          const snapshotBuf = await extractZipEntryToBuffer(inspection.filePath, jsonSnapshotMeta, {
            ...zipLimits,
            maxTotalBytes: Math.min(
              zipLimits.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES,
              MAX_SNAPSHOT_JSON_BYTES,
            ),
          });
          verifyExtractedBufferDigest('db-snapshot.json', snapshotBuf);
          const parsedSnapshot = parseJsonStrippingBom(snapshotBuf.toString('utf-8'));
          const normalized = normalizeAndDeduplicateSnapshot(parsedSnapshot);

          if (options?.onBeforeDestructiveApply) {
            await options.onBeforeDestructiveApply();
          }

          const legacyResult = await deps.replaceAllLegacySnapshot(normalized);
          dbSwapped = true;
          if (isPlainObject(legacyResult) && Array.isArray(legacyResult.warnings)) {
            for (const w of legacyResult.warnings) {
              if (typeof w === 'string' && w.trim()) {
                warnings.push(w);
              }
            }
          }
        } else if (options?.onBeforeDestructiveApply) {
          await options.onBeforeDestructiveApply();
        }

        if (shouldRestoreNotes && notesRootForRollback) {
          const activeNotesRoot = notesRootForRollback;
          await fs.mkdir(activeNotesRoot, { recursive: true });
          notesMutated = true;
          await deleteExistingNotesFiles(activeNotesRoot);

          for (const { stagedPath, destPath, relPosix, mtimeMs } of stagedNoteFiles) {
            await fs.mkdir(path.dirname(destPath), { recursive: true });
            await atomicCopyFileSafe(stagedPath, destPath);
            if (
              relPosix === NOTES_META_POSIX_PATH
              && typeof mtimeMs === 'number'
              && Number.isFinite(mtimeMs)
              && mtimeMs >= 0
            ) {
              const mtimeDate = new Date(mtimeMs);
              await fs.utimes(destPath, mtimeDate, mtimeDate).catch(() => undefined);
            }
          }
        }

        // 媒体目录恢复保持增量覆盖/写入语义，避免误删本机其余未打包媒体文件。
        if (mediaRootForRollback && stagedMediaFiles.length > 0) {
          await fs.mkdir(mediaRootForRollback, { recursive: true });
          mediaMutated = true;
          for (const { stagedPath, destPath } of stagedMediaFiles) {
            await fs.mkdir(path.dirname(destPath), { recursive: true });
            await atomicCopyFileSafe(stagedPath, destPath);
          }
        }

        const prefsMeta = zipIndex.entries.get('backup-prefs.json');
        if (prefsMeta) {
          if (prefsMeta.uncompressedSize > MAX_BACKUP_PREFS_JSON_BYTES) {
            throw new ZipLimitError(
              'maxTotalBytes',
              `backup-prefs.json 体积超过安全上限（最大 ${formatLimitBytesForNotice(MAX_BACKUP_PREFS_JSON_BYTES)}）`,
            );
          }
          const prefsBuf = await extractZipEntryToBuffer(inspection.filePath, prefsMeta, {
            ...zipLimits,
            maxTotalBytes: Math.min(
              zipLimits.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES,
              MAX_BACKUP_PREFS_JSON_BYTES,
            ),
          });
          verifyExtractedBufferDigest('backup-prefs.json', prefsBuf);
          const parsedPrefs = parseJsonStrippingBom(
            prefsBuf.toString('utf-8'),
          ) as Partial<BackupPreferencesPayload>;
          prefsMutated = true;
          deps.writeSafeStorePrefs(sanitizeSafeStorePrefs(parsedPrefs.store));
          rendererPrefs = sanitizeRendererPrefs(parsedPrefs.renderer);
        }
      }

      await deps.reconcileJournalMirror();
      await deps.syncFtsAfterRestore();
      await pruneOldPreRestoreBackups(backupsDir, preRestoreBackupPath, {
        maxCount: 5,
        maxTotalBytes: 512 * 1024 * 1024,
      }).catch(() => undefined);

      return {
        ok: true,
        kind: inspection.kind,
        preRestoreBackupPath,
        restoredSummary: inspection.summary,
        ...(rendererPrefs !== undefined ? { rendererPrefs } : {}),
        ...(notesMutated ? { notesRestored: true } : {}),
        apiKeysExcludedNotice: true,
        warnings,
      };
    } catch (error) {
      const rollbackErrors: string[] = [];
      const dbNeedsRollback = dbSwapped || (hadSqliteBackend && deps.getSqliteDatabase() === null);

      if (!dbNeedsRollback && !notesMutated && !mediaMutated && !prefsMutated) {
        if (preRestoreBackupCreated) {
          await fs.unlink(preRestoreBackupPath).catch(() => undefined);
        }
        if (preRestoreNotesDirCreated) {
          await removeDirSafely(preRestoreNotesDirCreated);
        }
        throw error;
      }

      if (notesMutated && notesRootForRollback) {
        try {
          // T04-06: 先还原 stagedRollbackNoteRelPaths 保障原有笔记优先回到原位，
          // 再尽力清理本次新增/多余的笔记与附件，单文件清理受阻不影响已暂存原笔记写回。
          const restoredNoteRelSet = new Set<string>(
            stagedRollbackNoteRelPaths.map((rel) =>
              process.platform === 'win32' || process.platform === 'darwin'
                ? rel.replace(/\\/g, '/').toLowerCase()
                : rel.replace(/\\/g, '/'),
            ),
          );
          if (stagedRollbackNotesDir) {
            for (const relPosix of stagedRollbackNoteRelPaths) {
              try {
                const srcPath = path.join(stagedRollbackNotesDir, ...relPosix.split('/'));
                const destPath = path.resolve(notesRootForRollback, ...relPosix.split('/'));
                if (!isPathWithinRoot(destPath, notesRootForRollback)) {
                  throw new Error(`非法回滚笔记路径：${relPosix}`);
                }
                await atomicCopyFileSafe(srcPath, destPath);
              } catch (restoreFileErr) {
                const restoreMsg =
                  restoreFileErr instanceof Error ? restoreFileErr.message : String(restoreFileErr);
                rollbackErrors.push(`还原原有笔记失败（${relPosix}）：${restoreMsg}`);
              }
            }
          }

          for (const createdPath of newlyCreatedNonMdDestPaths) {
            try {
              if (await pathExists(createdPath)) {
                await fs.unlink(createdPath);
              }
              await pruneEmptyParentDirsUpward(createdPath, notesRootForRollback);
            } catch (unlinkError) {
              const unlinkMsg = unlinkError instanceof Error ? unlinkError.message : String(unlinkError);
              rollbackErrors.push(`清理新增笔记附件失败（${path.basename(createdPath)}）：${unlinkMsg}`);
            }
          }

          const cleanupExtraNotes = async (dirPath: string, depth: number): Promise<void> => {
            let names: string[];
            try {
              names = await fs.readdir(dirPath);
            } catch {
              return;
            }
            for (const name of names) {
              if (SKIPPED_NOTE_NAMES.has(name)) continue;
              const fullPath = path.join(dirPath, name);
              let stat;
              try {
                stat = await fs.lstat(fullPath);
              } catch {
                continue;
              }
              if (stat.isSymbolicLink()) continue;
              if (stat.isDirectory()) {
                if (depth === 0 && name === NOTES_META_DIR) {
                  if (!restoredNoteRelSet.has(
                    process.platform === 'win32' || process.platform === 'darwin'
                      ? NOTES_META_POSIX_PATH.toLowerCase()
                      : NOTES_META_POSIX_PATH,
                  )) {
                    const metaPath = path.join(fullPath, NOTES_META_FILE);
                    try {
                      if (await pathExists(metaPath)) {
                        await fs.unlink(metaPath);
                      }
                      await pruneEmptyParentDirsUpward(metaPath, notesRootForRollback!);
                    } catch (unlinkErr) {
                      const msg = unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr);
                      rollbackErrors.push(`清理多余元数据失败：${msg}`);
                    }
                  }
                  continue;
                }
                if (name.startsWith('.')) continue;
                await cleanupExtraNotes(fullPath, depth + 1);
                continue;
              }
              if (stat.isFile() && isMarkdownFileName(name)) {
                const relPosix = path.relative(notesRootForRollback!, fullPath).split(path.sep).join('/');
                const relKey =
                  process.platform === 'win32' || process.platform === 'darwin'
                    ? relPosix.toLowerCase()
                    : relPosix;
                if (!restoredNoteRelSet.has(relKey)) {
                  try {
                    await fs.unlink(fullPath);
                    await pruneEmptyParentDirsUpward(fullPath, notesRootForRollback!);
                  } catch (unlinkErr) {
                    const msg = unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr);
                    rollbackErrors.push(`清理多余笔记失败（${relPosix}）：${msg}`);
                  }
                }
              }
            }
          };
          await cleanupExtraNotes(notesRootForRollback, 0);
        } catch (notesRollbackError) {
          const notesMsg = notesRollbackError instanceof Error ? notesRollbackError.message : String(notesRollbackError);
          rollbackErrors.push(`笔记回滚失败：${notesMsg}`);
        }
      }

      if (mediaMutated && mediaRootForRollback) {
        if (stagedRollbackMediaDir) {
          for (const relPosix of stagedRollbackMediaRelPaths) {
            try {
              const srcPath = path.join(stagedRollbackMediaDir, ...relPosix.split('/'));
              const destPath = path.resolve(mediaRootForRollback, ...relPosix.split('/'));
              if (!isPathWithinRoot(destPath, mediaRootForRollback)) {
                throw new Error(`非法回滚媒体路径：${relPosix}`);
              }
              await atomicCopyFileSafe(srcPath, destPath);
            } catch (mediaRestoreErr) {
              const msg = mediaRestoreErr instanceof Error ? mediaRestoreErr.message : String(mediaRestoreErr);
              rollbackErrors.push(`还原原有媒体失败（${relPosix}）：${msg}`);
            }
          }
        }
        for (const createdMediaPath of newlyCreatedMediaDestPaths) {
          try {
            if (await pathExists(createdMediaPath)) {
              await fs.unlink(createdMediaPath);
            }
            await pruneEmptyParentDirsUpward(createdMediaPath, mediaRootForRollback);
          } catch (unlinkErr) {
            const msg = unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr);
            rollbackErrors.push(`清理新增媒体失败（${path.basename(createdMediaPath)}）：${msg}`);
          }
        }
      }

      if (prefsMutated) {
        try {
          deps.writeSafeStorePrefs(previousSafeStorePrefs);
        } catch (prefsRollbackError) {
          const prefsMsg = prefsRollbackError instanceof Error ? prefsRollbackError.message : String(prefsRollbackError);
          rollbackErrors.push(`偏好设置回滚失败：${prefsMsg}`);
        }
      }

      if (dbNeedsRollback) {
        let dbRolledBack = false;
        let primaryRollbackError: unknown = null;

        try {
          if (stagedRollbackDbPath && (deps.getSqliteDatabase() !== null || hadSqliteBackend)) {
            await deps.swapMainSqliteFile(stagedRollbackDbPath, {
              allowReopenWhenClosed: deps.getSqliteDatabase() === null,
              allowDuringFocusLock: true,
            });
            dbRolledBack = true;
          } else if (stagedRollbackLegacySnapshot !== null) {
            await deps.replaceAllLegacySnapshot(stagedRollbackLegacySnapshot);
            dbRolledBack = true;
          }
        } catch (stagedError) {
          primaryRollbackError = stagedError;
        }

        if (!dbRolledBack) {
          try {
            const rollbackIndex = await readZipIndexFromFile(preRestoreBackupPath, zipLimits);
            const rollbackSqliteMeta = rollbackIndex.entries.get('lifemanager.db');
            const rollbackJsonMeta = rollbackIndex.entries.get('db-snapshot.json');
            if (rollbackSqliteMeta && (deps.getSqliteDatabase() !== null || hadSqliteBackend)) {
              const rollbackDbPath = path.join(tempDir, 'rollback.db');
              await extractZipEntryToFile(preRestoreBackupPath, rollbackSqliteMeta, rollbackDbPath, zipLimits);
              await deps.swapMainSqliteFile(rollbackDbPath, {
                allowReopenWhenClosed: deps.getSqliteDatabase() === null,
                allowDuringFocusLock: true,
              });
              dbRolledBack = true;
            } else if (rollbackJsonMeta) {
              if (rollbackJsonMeta.uncompressedSize > MAX_SNAPSHOT_JSON_BYTES) {
                throw new ZipLimitError(
                  'maxTotalBytes',
                  `db-snapshot.json 体积超过安全上限（最大 ${formatLimitBytesForNotice(MAX_SNAPSHOT_JSON_BYTES)}）`,
                );
              }
              const jsonBuf = await extractZipEntryToBuffer(preRestoreBackupPath, rollbackJsonMeta, {
                ...zipLimits,
                maxTotalBytes: Math.min(
                  zipLimits.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES,
                  MAX_SNAPSHOT_JSON_BYTES,
                ),
              });
              const parsed = parseJsonStrippingBom(jsonBuf.toString('utf-8'));
              await deps.replaceAllLegacySnapshot(normalizeAndDeduplicateSnapshot(parsed));
              dbRolledBack = true;
            } else {
              throw new Error('恢复前安全快照中缺少可回滚的数据库条目');
            }
          } catch (zipRollbackError) {
            const primaryMsg = primaryRollbackError instanceof Error ? primaryRollbackError.message : '';
            const fallbackMsg = zipRollbackError instanceof Error ? zipRollbackError.message : String(zipRollbackError);
            rollbackErrors.push(
              primaryMsg
                ? `数据库回滚失败（本地暂存副本：${primaryMsg}；应急备份包：${fallbackMsg}）`
                : `数据库回滚失败：${fallbackMsg}`,
            );
            if (hadSqliteBackend && deps.getSqliteDatabase() === null) {
              rollbackErrors.push(
                `主数据库仍处于未打开状态，请重启应用后从恢复前安全快照手动恢复：${preRestoreBackupPath}`,
              );
            }
          }
        }

        if (dbRolledBack) {
          try {
            await deps.reconcileJournalMirror();
            await deps.syncFtsAfterRestore();
          } catch (postRollbackError) {
            const postMsg = postRollbackError instanceof Error ? postRollbackError.message : String(postRollbackError);
            rollbackErrors.push(`回滚后索引/日记镜像同步失败：${postMsg}`);
          }
        }
      }

      const message = error instanceof Error ? error.message : String(error);
      if (rollbackErrors.length > 0) {
        throw new Error(
          `恢复过程中发生错误：${message}；且自动回滚未能完全成功（${rollbackErrors.join('；')}）（恢复前安全快照保存在：${preRestoreBackupPath}）`,
        );
      }
      throw new Error(`恢复过程中发生错误：${message}（恢复前安全快照保存在：${preRestoreBackupPath}）`);
    } finally {
      await removeDirSafely(tempDir);
    }
  };

  return {
    exportBackupPackage,
    exportJsonSnapshot,
    inspectBackupFile,
    restoreBackupFile,
  };
};
