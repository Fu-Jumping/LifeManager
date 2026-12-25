import crypto from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { atomicWriteFileSafe } from '../external/atomicFile';
import { normalizeWebSearchConfig } from '../ai/webSearchConfig';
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
  SCHEMA_VERSION,
  readSchemaVersion,
} from '../storage/schema';
import {
  createZipBuffer,
  DEFAULT_MAX_ZIP_ENTRIES,
  DEFAULT_MAX_ZIP_TOTAL_BYTES,
  readZipBuffer,
  ZipLimitError,
  type ZipEntryInput,
  type ZipLimits,
} from './zipArchive';

export interface BackupServiceDeps {
  getUserDataDir: () => string;
  getNotesRoot: () => Promise<string> | string;
  getAppVersion: () => string;
  getSqliteDatabase: () => Database.Database | null;
  getLegacySnapshot: () => DBData;
  normalizeSnapshot: (raw: unknown) => DBData;
  swapMainSqliteFile: (sourceDbPath: string) => Promise<void>;
  replaceAllLegacySnapshot: (snapshot: DBData) => Promise<void>;
  reconcileJournalMirror: () => Promise<void>;
  syncFtsAfterRestore: () => Promise<void>;
  readSafeStorePrefs: () => BackupSafeStorePrefs;
  writeSafeStorePrefs: (prefs: BackupSafeStorePrefs) => void;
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

export interface BackupService {
  exportBackupPackage: (options: ExportBackupPackageOptions) => Promise<BackupExportResult>;
  exportJsonSnapshot: (options: ExportJsonSnapshotOptions) => Promise<BackupExportResult>;
  inspectBackupFile: (filePath: string) => Promise<BackupInspectionResult>;
  restoreBackupFile: (filePath: string) => Promise<BackupRestoreResult>;
}

const CORE_SQLITE_TABLES = ['meta', 'tasks', 'habits', 'journals', 'settings_kv'] as const;
const MAX_BACKUP_FILE_BYTES = 512 * 1024 * 1024;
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
  if (raw.focusFloatingWindowDisplay !== undefined) {
    sanitized.focusFloatingWindowDisplay = raw.focusFloatingWindowDisplay;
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

const transformNoteMetaDocKeys = (rawText: string, toPosix: boolean): string => {
  const parsed = JSON.parse(rawText) as unknown;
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
): Promise<{ entries: ZipEntryInput[]; notesFiles: number }> => {
  const mode = options.mode ?? 'all';
  if (mode === 'none') {
    return { entries: [], notesFiles: 0 };
  }

  let rootStat;
  try {
    rootStat = await fs.lstat(notesRoot);
  } catch {
    return { entries: [], notesFiles: 0 };
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return { entries: [], notesFiles: 0 };
  }

  const maxEntries = options.maxEntries;
  const maxTotalBytes = options.maxTotalBytes;
  let usedEntries = options.initialEntriesCount ?? 0;
  let usedBytes = options.initialTotalBytes ?? 0;
  const seenLowerNames = new Map<string, string>();
  const entries: ZipEntryInput[] = [];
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

  const pushEntry = (entryName: string, data: Buffer): void => {
    assertWithinBudgetAndUnique(entryName, data.length);
    seenLowerNames.set(entryName.toLowerCase(), entryName);
    usedEntries += 1;
    usedBytes += data.length + estimateManifestEntryBytes(entryName);
    entries.push({
      name: entryName,
      data,
      compress: resolveBackupEntryCompressOption(entryName),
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
            pushEntry(metaEntryName, Buffer.from(normalizedMeta, 'utf-8'));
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
        assertWithinBudgetAndUnique(entryName, stat.size);
        const data = await fs.readFile(fullPath);
        pushEntry(entryName, data);
        notesFiles += 1;
      }
    }
  };

  await walk(notesRoot, 0);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { entries, notesFiles };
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
): Promise<ZipEntryInput[]> => {
  if (options.includeMedia === false || !userDataDir.trim()) {
    return [];
  }

  const mediaRoot = path.join(path.resolve(userDataDir), 'media');
  let rootStat;
  try {
    rootStat = await fs.lstat(mediaRoot);
  } catch {
    return [];
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return [];
  }

  const maxEntries = options.maxEntries;
  const maxTotalBytes = options.maxTotalBytes;
  let usedEntries = options.initialEntriesCount ?? 0;
  let usedBytes = options.initialTotalBytes ?? 0;
  const seenLowerNames = new Map<string, string>();
  const entries: ZipEntryInput[] = [];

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
        assertWithinBudgetAndUnique(entryName, stat.size);
        const data = await fs.readFile(fullPath);
        seenLowerNames.set(entryName.toLowerCase(), entryName);
        usedEntries += 1;
        usedBytes += data.length + estimateManifestEntryBytes(entryName);
        entries.push({
          name: entryName,
          data,
          compress: resolveBackupEntryCompressOption(entryName),
        });
      }
    }
  };

  await walk(mediaRoot);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return entries;
};

const stageMediaFilesToDir = async (
  mediaRoot: string,
  stageDir: string,
): Promise<string[]> => {
  let rootStat;
  try {
    rootStat = await fs.lstat(mediaRoot);
  } catch {
    return [];
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return [];
  }

  const stagedRelPosixPaths: string[] = [];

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
        const relPosix = path.relative(mediaRoot, fullPath).split(path.sep).join('/');
        const destPath = path.join(stageDir, ...relPosix.split('/'));
        await fs.mkdir(path.dirname(destPath), { recursive: true });
        await fs.copyFile(fullPath, destPath);
        stagedRelPosixPaths.push(relPosix);
      }
    }
  };

  await walk(mediaRoot);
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

  const walkAndDelete = async (dirPath: string): Promise<void> => {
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
        if (name === NOTES_META_DIR) {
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

        await walkAndDelete(fullPath);
        continue;
      }

      if (stat.isFile() && isMarkdownFileName(name)) {
        await fs.unlink(fullPath);
      }
    }
  };

  await walkAndDelete(notesRoot);
};

const checkFileHandleWritable = async (filePath: string): Promise<void> => {
  const handle = await fs.open(filePath, 'r+');
  await handle.close();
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

  const walkCheck = async (dirPath: string): Promise<void> => {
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
        if (name === NOTES_META_DIR) {
          const metaPath = path.join(fullPath, NOTES_META_FILE);
          try {
            const metaStat = await fs.lstat(metaPath);
            if (metaStat.isFile() && !metaStat.isSymbolicLink()) {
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
        await walkCheck(fullPath);
        continue;
      }
      if (stat.isFile() && isMarkdownFileName(name)) {
        await verifyFileWritable(fullPath);
      }
    }
  };

  await walkCheck(notesRoot);

  for (const { destPath } of preparedWrites) {
    if (await pathExists(destPath)) {
      await verifyFileWritable(destPath);
    }
  }
};

const isPathWithinRoot = (targetPath: string, rootPath: string): boolean => {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

const WINDOWS_ILLEGAL_BACKUP_NAME_RE = /[<>:"|?*]/;
const WINDOWS_RESERVED_BACKUP_STEM_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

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
    const isHiddenDotDir =
      !isRootMetaEntry &&
      seg.startsWith('.') &&
      i < segments.length - 1;
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      isHiddenDotDir ||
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
  if (!isPathWithinRoot(destPath, mediaRoot)) {
    throw new Error(`非法媒体路径，已拒绝写入：${entryName}`);
  }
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

const detectBackupKind = (filePath: string, rawBuffer?: Buffer): 'zip' | 'json' => {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json') return 'json';
  if (ext === '.zip') return 'zip';
  if (
    rawBuffer &&
    rawBuffer.length >= 4 &&
    rawBuffer[0] === 0x50 &&
    rawBuffer[1] === 0x4b &&
    rawBuffer[2] === 0x03 &&
    rawBuffer[3] === 0x04
  ) {
    return 'zip';
  }
  return 'json';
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
    },
  ): Promise<BackupExportResult> => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-backup-export-'));
    try {
      const notesRoot = path.resolve(await deps.getNotesRoot());
      const rawUserDataDir = typeof deps.getUserDataDir === 'function' ? deps.getUserDataDir().trim() : '';
      const captureDb = async (): Promise<{
        legacySnapshot: DBData;
        dbEntry?: ZipEntryInput;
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

          const dbBuffer = await fs.readFile(tempDbPath);
          return {
            legacySnapshot,
            storageBackend: 'sqlite',
            schemaVersion: dbVer,
            userProfileFields: profileCount,
            memoryItems: memoryCount,
            dbEntry: {
              name: 'lifemanager.db',
              data: dbBuffer,
              compress: true,
            },
          };
        }

        return {
          legacySnapshot,
          storageBackend: 'json',
          schemaVersion: SCHEMA_VERSION,
          userProfileFields: 0,
          memoryItems: 0,
          dbEntry: {
            name: 'db-snapshot.json',
            data: Buffer.from(JSON.stringify(legacySnapshot, null, 2), 'utf-8'),
            compress: true,
          },
        };
      };

      const captured = deps.withDBLock ? await deps.withDBLock(captureDb) : await captureDb();
      const { legacySnapshot, storageBackend, schemaVersion, userProfileFields, memoryItems } = captured;
      const zipEntries: ZipEntryInput[] = captured.dbEntry ? [captured.dbEntry] : [];

      const prefsPayload: BackupPreferencesPayload = {
        store: sanitizeSafeStorePrefs(deps.readSafeStorePrefs()),
        renderer: sanitizeRendererPrefs(options.rendererPrefs),
      };
      const prefsBuffer = Buffer.from(JSON.stringify(prefsPayload, null, 2), 'utf-8');
      const reservedManifestBytes =
        MANIFEST_BASE_RESERVE_BYTES +
        (captured.dbEntry ? estimateManifestEntryBytes(captured.dbEntry.name) : 0) +
        estimateManifestEntryBytes('backup-prefs.json');
      const baseBytes = (captured.dbEntry?.data.length ?? 0) + prefsBuffer.length + reservedManifestBytes;
      // Reserve entry slots for dbEntry + backup-prefs.json + manifest.json
      const reservedEntriesCount = zipEntries.length + 2;

      const collectedNotes = await collectNotesEntries(notesRoot, {
        mode: options.notesMode ?? 'all',
        extraRelativePosixLowerPaths: options.extraNoteRelativePosixLowerPaths,
        maxEntries: zipLimits.maxEntries,
        maxTotalBytes: zipLimits.maxTotalBytes,
        initialEntriesCount: reservedEntriesCount,
        initialTotalBytes: baseBytes,
      });
      zipEntries.push(...collectedNotes.entries);

      const notesBytes = collectedNotes.entries.reduce(
        (sum, entry) => sum + entry.data.length + estimateManifestEntryBytes(entry.name),
        0,
      );
      const collectedMedia = await collectMediaEntries(rawUserDataDir, {
        includeMedia: options.includeMedia ?? options.notesMode !== 'none',
        maxEntries: zipLimits.maxEntries,
        maxTotalBytes: zipLimits.maxTotalBytes,
        initialEntriesCount: reservedEntriesCount + collectedNotes.entries.length,
        initialTotalBytes: baseBytes + notesBytes,
      });
      zipEntries.push(...collectedMedia);

      zipEntries.push({
        name: 'backup-prefs.json',
        data: prefsBuffer,
        compress: true,
      });

      const summary = buildSummaryFromSnapshot(legacySnapshot, {
        userProfileFields,
        memoryItems,
        notesFiles: collectedNotes.notesFiles,
      });

      const entryDigests: Record<string, BackupEntryDigest> = {};
      for (const entry of zipEntries) {
        entryDigests[entry.name] = {
          bytes: entry.data.length,
          sha256: sha256Hex(entry.data),
        };
      }

      const manifest: BackupManifest = {
        formatVersion: BACKUP_FORMAT_VERSION,
        appVersion: deps.getAppVersion(),
        exportedAt: new Date().toISOString(),
        storageBackend,
        schemaVersion,
        secretsExcluded: true,
        sourceNotesRootHint: notesRoot,
        summary,
        entries: entryDigests,
      };

      zipEntries.push({
        name: 'manifest.json',
        data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'),
        compress: true,
      });

      const zipBuffer = createZipBuffer(zipEntries, zipLimits);
      if (zipBuffer.length > maxBackupFileBytes) {
        throw new ZipLimitError(
          'maxTotalBytes',
          `生成的备份压缩包体积超过安全上限（最大 ${formatLimitBytesForNotice(maxBackupFileBytes)}），请清理笔记中的大体积附件后重试`,
        );
      }

      const writtenPath = await atomicWriteFile(options.targetPath, zipBuffer);

      return {
        canceled: false,
        filePath: writtenPath,
        kind: 'zip',
        summary,
        bytes: zipBuffer.length,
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
    rawBuffer?: Buffer;
    entries?: Map<string, Buffer>;
  }> => {
    const resolvedPath = path.resolve(filePath);
    let rawBuffer: Buffer;
    try {
      const stat = await fs.stat(resolvedPath);
      if (stat.size > maxBackupFileBytes) {
        return {
          inspection: {
            valid: false,
            kind: detectBackupKind(resolvedPath),
            filePath: resolvedPath,
            error: `备份文件体积超过安全上限（最大 ${formatLimitBytesForNotice(maxBackupFileBytes)}）`,
            includesNotes: false,
            includesPrefs: false,
            secretsExcluded: true,
            warnings: [],
          },
        };
      }
      rawBuffer = await fs.readFile(resolvedPath);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        inspection: {
          valid: false,
          kind: detectBackupKind(resolvedPath),
          filePath: resolvedPath,
          error: `无法读取备份文件：${message}`,
          includesNotes: false,
          includesPrefs: false,
          secretsExcluded: true,
          warnings: [],
        },
      };
    }

    const kind = detectBackupKind(resolvedPath, rawBuffer);
    if (kind === 'json') {
      try {
        const parsed = JSON.parse(rawBuffer.toString('utf-8')) as unknown;
        if (!isPlainObject(parsed) || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.habits)) {
          return {
            inspection: {
              valid: false,
              kind: 'json',
              filePath: resolvedPath,
              error: 'JSON 备份格式无效：缺少 tasks 或 habits 核心数组',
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
            warnings: ['纯 JSON 快照仅包含基础记录数据，不含笔记文件、应用偏好与 AI 记忆/画像数据。'],
          },
          rawBuffer,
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
      let entries: Map<string, Buffer>;
      try {
        entries = readZipBuffer(rawBuffer, zipLimits);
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

      const manifestBuf = entries.get('manifest.json');
      if (!manifestBuf) {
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
        manifest = JSON.parse(manifestBuf.toString('utf-8')) as BackupManifest;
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

      for (const entryName of entries.keys()) {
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

        const entryBuf = entries.get(entryName);
        if (!entryBuf) {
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

        if (entryBuf.length !== digest.bytes || sha256Hex(entryBuf) !== digest.sha256) {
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
      }

      const hasSqliteDb = entries.has('lifemanager.db') && Object.prototype.hasOwnProperty.call(manifest.entries, 'lifemanager.db');
      const hasJsonSnapshot = entries.has('db-snapshot.json') && Object.prototype.hasOwnProperty.call(manifest.entries, 'db-snapshot.json');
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

      if (hasSqliteDb) {
        const tempDbPath = path.join(tempDir, 'inspect.db');
        await fs.writeFile(tempDbPath, entries.get('lifemanager.db')!);
        let checkDb: Database.Database | null = null;
        try {
          checkDb = new Database(tempDbPath, { readonly: true });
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

          for (const requiredTable of CORE_SQLITE_TABLES) {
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
      } else if (hasJsonSnapshot) {
        try {
          const parsedSnapshot = JSON.parse(
            entries.get('db-snapshot.json')!.toString('utf-8'),
          ) as unknown;
          if (
            !isPlainObject(parsedSnapshot) ||
            !Array.isArray(parsedSnapshot.tasks) ||
            !Array.isArray(parsedSnapshot.habits)
          ) {
            return {
              inspection: {
                valid: false,
                kind: 'zip',
                filePath: resolvedPath,
                error: '备份内 db-snapshot.json 格式无效',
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

      const includesPrefs = entries.has('backup-prefs.json');
      if (includesPrefs) {
        try {
          const prefsParsed = JSON.parse(
            entries.get('backup-prefs.json')!.toString('utf-8'),
          ) as unknown;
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

      const includesNotes = [...entries.keys()].some((name) => name.startsWith('notes/'));
      const warnings: string[] = [];
      if (manifest.storageBackend === 'json') {
        warnings.push('此备份来自旧版 JSON 存储模式，不包含 AI 画像与离散记忆表。');
      }

      const currentNotesRoot = path.resolve(await deps.getNotesRoot());
      const seenNoteLowerPaths = new Map<string, string>();
      for (const [entryName, data] of entries.entries()) {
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
            transformNoteMetaDocKeys(data.toString('utf-8'), false);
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
      for (const entryName of entries.keys()) {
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
        typeof manifest.sourceNotesRootHint === 'string' &&
        manifest.sourceNotesRootHint.trim().length > 0 &&
        path.resolve(manifest.sourceNotesRootHint) !== currentNotesRoot
      ) {
        warnings.push(
          `备份来源笔记目录为「${manifest.sourceNotesRootHint}」，恢复时将写入当前设备笔记目录「${currentNotesRoot}」（不会修改笔记路径设置）。`,
        );
      }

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
        rawBuffer,
        entries,
      };
    } finally {
      await removeDirSafely(tempDir);
    }
  };

  const inspectBackupFile = async (filePath: string): Promise<BackupInspectionResult> =>
    (await inspectBackupInternal(filePath)).inspection;

  const restoreBackupFile = async (filePath: string): Promise<BackupRestoreResult> => {
    const inspected = await inspectBackupInternal(filePath);
    const { inspection } = inspected;
    if (!inspection.valid || !inspection.summary) {
      throw new Error(inspection.error || '备份文件校验失败，已中止恢复');
    }

    const warnings = [...inspection.warnings];
    const rawUserDataDir = typeof deps.getUserDataDir === 'function' ? deps.getUserDataDir().trim() : '';
    const backupsDir = path.join(path.resolve(rawUserDataDir || os.tmpdir()), 'backups');
    const preRestoreBackupPath = await resolveUniquePreRestorePath(backupsDir);

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-backup-restore-'));
    let rendererPrefs: BackupRendererPrefs | undefined;
    const previousSafeStorePrefs = sanitizeSafeStorePrefs(deps.readSafeStorePrefs());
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
      const preparedNoteWrites: Array<{ destPath: string; relPosix: string; payload: Buffer | string }> = [];
      const preparedMediaWrites: Array<{ destPath: string; relPosix: string; payload: Buffer }> = [];
      const overwriteTargetRelLowerSet = new Set<string>();
      if (inspection.kind === 'zip') {
        const entries = inspected.entries!;
        const noteEntries = [...entries.entries()].filter(([name]) =>
          name.startsWith('notes/'),
        );
        const notesRoot = path.resolve(await deps.getNotesRoot());
        notesRootForRollback = notesRoot;
        const seenPreparedLower = new Map<string, string>();
        for (const [entryName, data] of noteEntries) {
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
          const payload = relPosix === NOTES_META_POSIX_PATH
            ? transformNoteMetaDocKeys(data.toString('utf-8'), false)
            : data;
          preparedNoteWrites.push({ destPath, relPosix, payload });
          overwriteTargetRelLowerSet.add(lowerRel);
        }

        if (rawUserDataDir) {
          const mediaEntries = [...entries.entries()].filter(([name]) =>
            name.startsWith('media/'),
          );
          if (mediaEntries.length > 0) {
            const mediaRoot = path.join(path.resolve(rawUserDataDir), 'media');
            mediaRootForRollback = mediaRoot;
            const seenPreparedMediaLower = new Map<string, string>();
            for (const [entryName, data] of mediaEntries) {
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
              preparedMediaWrites.push({ destPath, relPosix, payload: data });
            }
          }
        }

        // T04-06: 在破坏性写入前预检笔记目录写删权限，避免中途因文件锁定/只读进入撕裂状态。
        await precheckNotesDirWritableForRestore(notesRoot, preparedNoteWrites);
      }

      // 创建持久化恢复前安全快照；当现有笔记目录过大超出 ZIP 容量上限时，降级保存数据库与受影响笔记而非阻塞恢复或产出不可读压缩包
      try {
        await exportBackupPackageInternal({
          targetPath: preRestoreBackupPath,
          rendererPrefs: {},
          notesMode: 'all',
        });
      } catch (error) {
        if (!(error instanceof ZipLimitError)) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`创建恢复前安全快照失败，已中止恢复：${message}`);
        }

        if (inspection.kind === 'json') {
          try {
            await exportBackupPackageInternal({
              targetPath: preRestoreBackupPath,
              rendererPrefs: {},
              notesMode: 'none',
            });
            warnings.push(
              '当前笔记目录文件数或体积超出单包上限，恢复前安全快照仅包含数据库与偏好设置（纯 JSON 恢复不会修改笔记目录）。',
            );
          } catch (fallbackError) {
            const message = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
            throw new Error(`创建恢复前安全快照失败，已中止恢复：${message}`);
          }
        } else {
          try {
            await exportBackupPackageInternal({
              targetPath: preRestoreBackupPath,
              rendererPrefs: {},
              notesMode: 'markdown-only',
              includeMedia: false,
              extraNoteRelativePosixLowerPaths: overwriteTargetRelLowerSet,
            });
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
                rendererPrefs: {},
                notesMode: 'none',
              });
              const preRestoreNotesDir = preRestoreBackupPath.replace(/\.zip$/i, '-notes');
              if (notesRootForRollback) {
                try {
                  await stageAffectedNotesToDir(
                    notesRootForRollback,
                    preRestoreNotesDir,
                    overwriteTargetRelLowerSet,
                  );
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

      if (inspection.kind === 'json') {
        const rawBuffer = inspected.rawBuffer!;
        const parsed = JSON.parse(rawBuffer.toString('utf-8')) as unknown;
        const normalized = normalizeAndDeduplicateSnapshot(parsed);
        await deps.replaceAllLegacySnapshot(normalized);
        dbSwapped = true;
      } else {
        const entries = inspected.entries!;
        const notesRoot = notesRootForRollback!;

        stagedRollbackNotesDir = path.join(tempDir, 'staged-rollback-notes');
        stagedRollbackNoteRelPaths = await stageAffectedNotesToDir(
          notesRoot,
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

        if (mediaRootForRollback && preparedMediaWrites.length > 0) {
          stagedRollbackMediaDir = path.join(tempDir, 'staged-rollback-media');
          stagedRollbackMediaRelPaths = await stageMediaFilesToDir(
            mediaRootForRollback,
            stagedRollbackMediaDir,
          );
          for (const { destPath } of preparedMediaWrites) {
            if (!(await pathExists(destPath))) {
              newlyCreatedMediaDestPaths.push(destPath);
            }
          }
        }

        if (entries.has('lifemanager.db')) {
          const tempDbPath = path.join(tempDir, 'restore.db');
          await fs.writeFile(tempDbPath, entries.get('lifemanager.db')!);

          const restoreDb = new Database(tempDbPath);
          let extractedSnapshot: DBData | null = null;
          try {
            restoreDb.pragma('journal_mode = DELETE');
            expirePendingRunsInDb(restoreDb);
            if (deps.getSqliteDatabase() === null) {
              extractedSnapshot = normalizeAndDeduplicateSnapshot(extractSnapshotFromSqliteDb(restoreDb));
            }
          } finally {
            restoreDb.close();
          }

          if (deps.getSqliteDatabase() !== null) {
            await deps.swapMainSqliteFile(tempDbPath);
            dbSwapped = true;
          } else if (extractedSnapshot) {
            await deps.replaceAllLegacySnapshot(extractedSnapshot);
            dbSwapped = true;
            warnings.push('当前应用处于旧版 JSON 存储模式，已恢复核心记录数据（AI 记忆与画像表需在 SQLite 模式下恢复）。');
          }
        } else if (entries.has('db-snapshot.json')) {
          const parsedSnapshot = JSON.parse(
            entries.get('db-snapshot.json')!.toString('utf-8'),
          ) as unknown;
          const normalized = normalizeAndDeduplicateSnapshot(parsedSnapshot);
          await deps.replaceAllLegacySnapshot(normalized);
          dbSwapped = true;
        }

        await fs.mkdir(notesRoot, { recursive: true });
        notesMutated = true;
        await deleteExistingNotesFiles(notesRoot);

        for (const { destPath, payload } of preparedNoteWrites) {
          await fs.mkdir(path.dirname(destPath), { recursive: true });
          await atomicWriteFileSafe(destPath, payload);
        }

        if (mediaRootForRollback && preparedMediaWrites.length > 0) {
          await fs.mkdir(mediaRootForRollback, { recursive: true });
          mediaMutated = true;
          for (const { destPath, payload } of preparedMediaWrites) {
            await fs.mkdir(path.dirname(destPath), { recursive: true });
            await atomicWriteFileSafe(destPath, payload);
          }
        }

        const prefsBuf = entries.get('backup-prefs.json');
        if (prefsBuf) {
          const parsedPrefs = JSON.parse(
            prefsBuf.toString('utf-8'),
          ) as Partial<BackupPreferencesPayload>;
          deps.writeSafeStorePrefs(sanitizeSafeStorePrefs(parsedPrefs.store));
          prefsMutated = true;
          rendererPrefs = sanitizeRendererPrefs(parsedPrefs.renderer);
        }
      }

      await deps.reconcileJournalMirror();
      await deps.syncFtsAfterRestore();

      return {
        ok: true,
        kind: inspection.kind,
        preRestoreBackupPath,
        restoredSummary: inspection.summary,
        ...(rendererPrefs !== undefined ? { rendererPrefs } : {}),
        apiKeysExcludedNotice: true,
        warnings,
      };
    } catch (error) {
      const rollbackErrors: string[] = [];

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
                await fs.mkdir(path.dirname(destPath), { recursive: true });
                const payload = await fs.readFile(srcPath);
                await atomicWriteFileSafe(destPath, payload);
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
            } catch (unlinkError) {
              const unlinkMsg = unlinkError instanceof Error ? unlinkError.message : String(unlinkError);
              rollbackErrors.push(`清理新增笔记附件失败（${path.basename(createdPath)}）：${unlinkMsg}`);
            }
          }

          const cleanupExtraNotes = async (dirPath: string): Promise<void> => {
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
                if (name === NOTES_META_DIR) {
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
                    } catch (unlinkErr) {
                      const msg = unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr);
                      rollbackErrors.push(`清理多余元数据失败：${msg}`);
                    }
                  }
                  continue;
                }
                if (name.startsWith('.')) continue;
                await cleanupExtraNotes(fullPath);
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
                  } catch (unlinkErr) {
                    const msg = unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr);
                    rollbackErrors.push(`清理多余笔记失败（${relPosix}）：${msg}`);
                  }
                }
              }
            }
          };
          await cleanupExtraNotes(notesRootForRollback);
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
              await fs.mkdir(path.dirname(destPath), { recursive: true });
              const payload = await fs.readFile(srcPath);
              await atomicWriteFileSafe(destPath, payload);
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

      if (dbSwapped) {
        let dbRolledBack = false;
        let primaryRollbackError: unknown = null;

        try {
          if (stagedRollbackDbPath && deps.getSqliteDatabase() !== null) {
            await deps.swapMainSqliteFile(stagedRollbackDbPath);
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
            const rollbackRaw = await fs.readFile(preRestoreBackupPath);
            const rollbackEntries = readZipBuffer(rollbackRaw, zipLimits);
            if (rollbackEntries.has('lifemanager.db') && deps.getSqliteDatabase() !== null) {
              const rollbackDbPath = path.join(tempDir, 'rollback.db');
              await fs.writeFile(rollbackDbPath, rollbackEntries.get('lifemanager.db')!);
              await deps.swapMainSqliteFile(rollbackDbPath);
              dbRolledBack = true;
            } else if (rollbackEntries.has('db-snapshot.json')) {
              const parsed = JSON.parse(rollbackEntries.get('db-snapshot.json')!.toString('utf-8')) as unknown;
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

      if (!dbSwapped && !notesMutated && !mediaMutated && !prefsMutated) {
        throw error;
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
