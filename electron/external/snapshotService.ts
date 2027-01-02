import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { FocusDeferralItem } from '../../src/shared/externalAgentTypes';
import type { DBData } from '../../src/types';
import { canonicalizeJsonValue } from '../ai/toolSchemaFreeze';
import {
  NOTES_META_DIR,
  NOTES_META_FILE,
  getRelativeWithinRoot,
  readNotesMetaFromRoot,
} from '../shared/notesFsCore';
import {
  createFtsIndexRepository,
  type FtsIndexRepository,
  type FtsNoteIndexInput,
} from '../storage/ftsIndexRepository';
import { V2_ENTITY_TABLE_NAMES } from '../storage/schema';
import type {
  PreOpSnapshotHook,
  PreOpSnapshotHookInput,
  PreOpSnapshotResult,
} from './bridgeContract';
import { atomicWriteFileSafe } from './atomicFile';

export interface ExternalSnapshotServiceDeps {
  getUserDataDir: () => string;
  getSqliteDatabase?: () => Database.Database | null;
  getDBData?: () => DBData;
  setDBData?: (snapshot: DBData) => Promise<void> | void;
  swapMainSqliteFile?: (
    sourceDbPath: string,
    options?: { allowDuringFocusLock?: boolean },
  ) => Promise<void>;
  getNotesRoot?: () => Promise<string> | string;
  getJournalRoot?: () => Promise<string> | string;
  reconcileJournalMirror?: (
    root: string,
    journals: DBData['journals'],
  ) => Promise<unknown>;
  getFtsRepo?: () => FtsIndexRepository | null;
  ftsRepo?: FtsIndexRepository | null;
  syncFtsRecords?: (snapshot: DBData) => void;
  withDBLock?: <T>(task: () => Promise<T>) => Promise<T>;
  maxSnapshots?: number;
  onSnapshotsPruned?: (batchIds: string[]) => Promise<void> | void;
  now?: () => string;
}

export interface FtsRepoResolverDeps {
  getFtsRepo?: () => FtsIndexRepository | null;
  getSqliteDatabase?: () => Database.Database | null;
  ftsRepo?: FtsIndexRepository | null;
}

/**
 * 动态解析当前活跃 SQLite 连接对应的 FTS5 仓库，避免 swapMainSqliteFile 替换主库并关闭旧连接后继续持有失效句柄。
 */
export const createFtsRepoResolver = (
  deps: FtsRepoResolverDeps,
): (() => FtsIndexRepository | null) => {
  const initialSqliteDb = deps.ftsRepo ? (deps.getSqliteDatabase?.() ?? null) : null;
  let cachedSqliteDb: Database.Database | null = null;
  let cachedFtsRepo: FtsIndexRepository | null = null;

  return () => {
    if (deps.getFtsRepo) {
      return deps.getFtsRepo();
    }

    if (deps.getSqliteDatabase) {
      const liveSqlite = deps.getSqliteDatabase() ?? null;
      if (!liveSqlite || !liveSqlite.open) {
        cachedSqliteDb = null;
        cachedFtsRepo = null;
        return null;
      }

      if (deps.ftsRepo && liveSqlite === initialSqliteDb) {
        return deps.ftsRepo;
      }

      if (cachedSqliteDb !== liveSqlite || !cachedFtsRepo) {
        cachedSqliteDb = liveSqlite;
        cachedFtsRepo = createFtsIndexRepository(liveSqlite);
      }
      return cachedFtsRepo;
    }

    return deps.ftsRepo ?? null;
  };
};

export interface CaptureExternalSnapshotInput {
  batchId: string;
  clientId?: string;
  capturedAt?: string;
}

export interface PostBatchWatermark {
  version: 1;
  recordedAt: string;
  dbHash: string | null;
  notesHash: string | null;
  includesDirectories?: boolean;
}

export interface SnapshotManifest {
  batchId: string;
  clientId?: string;
  capturedAt: string;
  hasSqliteBackup: boolean;
  hasJsonSnapshot: boolean;
  hasNotesSnapshot: boolean;
  hasJournalsBackup: boolean;
  postBatchWatermark?: PostBatchWatermark;
  flushedDeferredFocusItems?: FocusDeferralItem[];
}

export interface RecordPostBatchWatermarkOptions {
  flushedDeferredFocusItems?: FocusDeferralItem[];
}

interface NotesManifest {
  files: string[];
  directories?: string[];
  hasNoteMeta: boolean;
}

export interface RestoreSnapshotOptions {
  force?: boolean;
  allowDuringFocusLock?: boolean;
}

export interface RestoreSnapshotResult {
  ok: boolean;
  conflict?: boolean;
  errorCode?: string;
  batchId: string;
  restoredDb: boolean;
  restoredNotes: boolean;
  reconciledJournals: boolean;
  syncedFts: boolean;
  preservedDeferredFocusItems?: FocusDeferralItem[];
  warnings?: string[];
  errorMessage?: string;
}

export interface ExternalSnapshotService {
  getSnapshotsRootDir: () => string;
  getSnapshotDir: (batchId: string) => string;
  hasSnapshot: (batchId: string) => Promise<boolean>;
  deleteSnapshot?: (batchId: string) => Promise<void>;
  captureSnapshot: (input: CaptureExternalSnapshotInput) => Promise<PreOpSnapshotResult>;
  computePostBatchWatermark: (options?: { includeDirectories?: boolean }) => Promise<PostBatchWatermark>;
  recordPostBatchWatermark: (
    batchId: string,
    options?: RecordPostBatchWatermarkOptions,
  ) => Promise<PostBatchWatermark | null>;
  restoreSnapshot: (
    batchId: string,
    options?: RestoreSnapshotOptions,
  ) => Promise<RestoreSnapshotResult>;
  createPreOpHook: () => PreOpSnapshotHook;
}

const SNAPSHOT_ROOT_FOLDER = 'bridge-undo';
const CAS_ROOT_FOLDER = 'bridge-undo-cas';
const RESTORE_STAGING_FOLDER = '.restore-staging';
const STALE_RESTORE_STAGING_MS = 10 * 60 * 1000;
const SQLITE_BACKUP_FILE = 'lifemanager.db';
const DB_JSON_SNAPSHOT_FILE = 'db-snapshot.json';
const SNAPSHOT_META_FILE = 'snapshot-meta.json';
const NOTES_MANIFEST_FILE = 'notes-manifest.json';
const DEFAULT_MAX_SNAPSHOTS = 20;
const SKIPPED_NOTE_NAMES = new Set(['.git', 'node_modules', '.DS_Store', 'Thumbs.db']);

const assertSafeBatchId = (batchId: string): string => {
  const trimmed = batchId.trim();
  if (!trimmed || !/^[A-Za-z0-9._-]+$/.test(trimmed) || trimmed === '.' || trimmed === '..') {
    throw new Error(`非法的批次标识：${batchId}`);
  }
  return trimmed;
};

const WINDOWS_DRIVE_PREFIX_RE = /^[A-Za-z]:/;

const hasControlChars = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
};

const resolveSafeSnapshotNotePath = (baseDir: string, relPosix: string): string => {
  if (typeof relPosix !== 'string' || !relPosix) {
    throw new Error('快照笔记清单包含空路径条目');
  }
  const normalized = relPosix.replace(/\\/g, '/');
  if (
    hasControlChars(normalized)
    || normalized.startsWith('/')
    || normalized.endsWith('/')
    || WINDOWS_DRIVE_PREFIX_RE.test(normalized)
  ) {
    throw new Error(`快照笔记清单包含非法路径：${relPosix}`);
  }
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error(`快照笔记清单包含越界路径段：${relPosix}`);
    }
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  const relCheck = getRelativeWithinRoot(resolvedTarget, resolvedBase);
  if (!relCheck) {
    throw new Error(`快照笔记路径超出目标目录范围：${relPosix}`);
  }
  return resolvedTarget;
};

const isWithinRealDir = (
  targetReal: string,
  baseReal: string,
  options?: { allowSame?: boolean },
): boolean => {
  const resolvedBase = path.resolve(baseReal);
  const resolvedTarget = path.resolve(targetReal);
  const rel = path.relative(resolvedBase, resolvedTarget);
  if (!rel) {
    return options?.allowSame === true;
  }
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

const assertDirectoryNotSymlink = async (
  dirPath: string,
  label: string,
): Promise<{ exists: boolean; realPath: string | null }> => {
  let stat;
  try {
    stat = await fs.lstat(dirPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { exists: false, realPath: null };
    }
    throw error;
  }
  if (stat.isSymbolicLink()) {
    throw new Error(`${label}不能是符号链接，已中止恢复`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`${label}不是有效目录，已中止恢复`);
  }
  return { exists: true, realPath: await fs.realpath(dirPath) };
};

const assertNoSymlinkSegments = async (
  baseDir: string,
  targetPath: string,
  realBaseDir: string,
  label: string,
): Promise<void> => {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  if (rel && (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel))) {
    throw new Error(`${label}超出目标目录范围，已中止恢复`);
  }
  const segments = rel ? rel.split(path.sep).filter(Boolean) : [];
  let cursor = resolvedBase;
  let deepestExisting = resolvedBase;
  for (const seg of segments) {
    cursor = path.join(cursor, seg);
    let stat;
    try {
      stat = await fs.lstat(cursor);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        break;
      }
      throw error;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`${label}路径包含符号链接或目录联接，已中止恢复`);
    }
    deepestExisting = cursor;
  }
  const realDeepest = await fs.realpath(deepestExisting);
  if (!isWithinRealDir(realDeepest, realBaseDir, { allowSame: true })) {
    throw new Error(`${label}解析路径越出目标目录范围，已中止恢复`);
  }
};

const assertRegularFileInRealDir = async (
  filePath: string,
  realBaseDir: string,
  label: string,
): Promise<void> => {
  const stat = await fs.lstat(filePath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`${label}不是合法常规文件（拒绝符号链接），已中止恢复`);
  }
  const realFile = await fs.realpath(filePath);
  if (!isWithinRealDir(realFile, realBaseDir, { allowSame: false })) {
    throw new Error(`${label}解析路径越出安全目录范围，已中止恢复`);
  }
};

const assertSafeWriteDestination = async (
  notesRoot: string,
  realNotesRoot: string,
  destPath: string,
  label: string,
): Promise<void> => {
  await assertNoSymlinkSegments(notesRoot, destPath, realNotesRoot, label);
  const parentDir = path.dirname(destPath);
  await fs.mkdir(parentDir, { recursive: true });
  await assertNoSymlinkSegments(notesRoot, parentDir, realNotesRoot, label);
  const realParent = await fs.realpath(parentDir);
  if (!isWithinRealDir(realParent, realNotesRoot, { allowSame: true })) {
    throw new Error(`${label}父目录解析后越出笔记根目录，已中止恢复`);
  }
  try {
    const destStat = await fs.lstat(destPath);
    if (destStat.isSymbolicLink() || !destStat.isFile()) {
      throw new Error(`${label}目标是符号链接或非常规文件，已中止恢复`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw error;
    }
  }
};

const pathExists = async (targetPath: string): Promise<boolean> => {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

const atomicWriteFile = async (targetPath: string, content: string | Buffer): Promise<void> => {
  await atomicWriteFileSafe(targetPath, content, { mode: 0o600 });
};

const collectNoteFilesForSnapshot = async (
  notesRoot: string,
  options?: { strict?: boolean },
): Promise<{ files: string[]; directories: string[]; hasNoteMeta: boolean }> => {
  let rootStat;
  try {
    rootStat = await fs.lstat(notesRoot);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code ?? '';
    if (options?.strict && code !== 'ENOENT') {
      throw error;
    }
    return { files: [], directories: [], hasNoteMeta: false };
  }
  if (rootStat.isSymbolicLink()) {
    if (options?.strict) {
      throw new Error('笔记根目录不能是符号链接，已中止操作');
    }
    return { files: [], directories: [], hasNoteMeta: false };
  }
  if (!rootStat.isDirectory()) {
    if (options?.strict) {
      throw new Error('笔记根目录不是有效目录，已中止操作');
    }
    return { files: [], directories: [], hasNoteMeta: false };
  }

  const files: string[] = [];
  const directories: string[] = [];
  let hasNoteMeta = false;

  const walk = async (dirPath: string, depth: number): Promise<void> => {
    const names = await fs.readdir(dirPath);
    names.sort((left, right) => left.localeCompare(right));
    for (const name of names) {
      if (SKIPPED_NOTE_NAMES.has(name)) continue;
      const fullPath = path.join(dirPath, name);
      let stat;
      try {
        stat = await fs.lstat(fullPath);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code ?? '';
        if (options?.strict && code !== 'ENOENT') {
          throw error;
        }
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        if (depth === 0 && name === NOTES_META_DIR) {
          const metaPath = path.join(fullPath, NOTES_META_FILE);
          try {
            const metaStat = await fs.lstat(metaPath);
            if (metaStat.isFile() && !metaStat.isSymbolicLink()) {
              hasNoteMeta = true;
            }
          } catch (error) {
            const code = (error as NodeJS.ErrnoException)?.code ?? '';
            if (options?.strict && code !== 'ENOENT') {
              throw error;
            }
          }
          // 同步纳入 .lifemanager/trash/ 回收站文件，确保 notes.soft_delete / notes.restore 整批可逆。
          const trashDir = path.join(fullPath, 'trash');
          try {
            const trashStat = await fs.lstat(trashDir);
            if (trashStat.isDirectory() && !trashStat.isSymbolicLink()) {
              await walk(trashDir, depth + 1);
            }
          } catch (error) {
            const code = (error as NodeJS.ErrnoException)?.code ?? '';
            if (options?.strict && code !== 'ENOENT') {
              throw error;
            }
          }
          continue;
        }
        if (name.startsWith('.')) continue;
        const relDirPosix = path.relative(notesRoot, fullPath).split(path.sep).join('/');
        directories.push(relDirPosix);
        await walk(fullPath, depth + 1);
        continue;
      }
      if (stat.isFile()) {
        const relPosix = path.relative(notesRoot, fullPath).split(path.sep).join('/');
        files.push(relPosix);
      }
    }
  };

  await walk(notesRoot, 0);
  directories.sort((left, right) => left.localeCompare(right));
  return { files, directories, hasNoteMeta };
};

const cleanNotesDirectory = async (notesRoot: string): Promise<void> => {
  let rootStat;
  try {
    rootStat = await fs.lstat(notesRoot);
  } catch {
    return;
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return;
  }

  const walkClean = async (dirPath: string, isRoot: boolean): Promise<boolean> => {
    const names = await fs.readdir(dirPath);
    let hasRemaining = false;

    for (const name of names) {
      if (SKIPPED_NOTE_NAMES.has(name)) {
        hasRemaining = true;
        continue;
      }
      const fullPath = path.join(dirPath, name);
      let stat;
      try {
        stat = await fs.lstat(fullPath);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) {
        hasRemaining = true;
        continue;
      }
      if (stat.isDirectory()) {
        if (isRoot && name === NOTES_META_DIR) {
          const metaPath = path.join(fullPath, NOTES_META_FILE);
          if (await pathExists(metaPath)) {
            await fs.unlink(metaPath);
          }
          const trashDir = path.join(fullPath, 'trash');
          try {
            const trashStat = await fs.lstat(trashDir);
            if (trashStat.isDirectory() && !trashStat.isSymbolicLink()) {
              await walkClean(trashDir, false);
            }
          } catch {
            // trash dir not present
          }
          const remainingMeta = await fs.readdir(fullPath);
          if (remainingMeta.length === 0) {
            await fs.rmdir(fullPath);
          } else {
            hasRemaining = true;
          }
          continue;
        }
        if (name.startsWith('.')) {
          hasRemaining = true;
          continue;
        }
        const subHasRemaining = await walkClean(fullPath, false);
        if (subHasRemaining) {
          hasRemaining = true;
        }
        continue;
      }
      if (stat.isFile()) {
        await fs.unlink(fullPath);
      }
    }

    if (!isRoot && !hasRemaining) {
      try {
        await fs.rmdir(dirPath);
        return false;
      } catch {
        return true;
      }
    }
    return hasRemaining;
  };

  await walkClean(notesRoot, true);
};

const POST_BATCH_CONFLICT_MESSAGE =
  '检测到你在该外部批次提交后又手动修改了本地数据或笔记，直接整批恢复会覆盖你的最新修改；如确认覆盖，请传入 force: true 重试。';

const WATERMARK_V2_TABLES = [
  {
    name: 'user_profile_fields',
    query: 'SELECT * FROM "user_profile_fields" ORDER BY field_key ASC',
  },
  {
    name: 'profile_revision_proposals',
    query: 'SELECT * FROM "profile_revision_proposals" ORDER BY id ASC',
  },
  {
    name: 'memory_items',
    // 刻意排除只读召回会刷新的 last_accessed_at，避免纯查询导致误报冲突。
    query: `SELECT id, memory_type, domain, title, content, tags_json, valid_from, valid_to,
      created_at, invalid_at, superseded_by, status, importance, confidence, evidence_count,
      last_confirmed_at, pinned, authority, privacy_level, deleted_at
      FROM "memory_items" ORDER BY id ASC`,
  },
  {
    name: 'memory_provenance',
    query: 'SELECT * FROM "memory_provenance" ORDER BY id ASC',
  },
] as const;

const normalizeWatermarkValue = (value: unknown): unknown => {
  if (Buffer.isBuffer(value)) {
    return { __base64: value.toString('base64') };
  }
  if (value instanceof Uint8Array) {
    return { __base64: Buffer.from(value).toString('base64') };
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeWatermarkValue(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry !== undefined) {
        out[key] = normalizeWatermarkValue(entry);
      }
    }
    return canonicalizeJsonValue(out);
  }
  return value;
};

const computeDbWatermarkHash = (
  dbData: DBData | undefined,
  sqliteDb: Database.Database | null,
): string | null => {
  const hasDbData = dbData !== undefined;
  const hasLiveSqlite = Boolean(sqliteDb && sqliteDb.open);
  if (!hasDbData && !hasLiveSqlite) {
    return null;
  }

  const hash = createHash('sha256');
  if (hasDbData) {
    hash.update('dbData:', 'utf8');
    hash.update(JSON.stringify(normalizeWatermarkValue(dbData)), 'utf8');
    hash.update('\n', 'utf8');
  }

  if (hasLiveSqlite && sqliteDb) {
    for (const table of WATERMARK_V2_TABLES) {
      if (!tableExists(sqliteDb, table.name)) {
        continue;
      }
      const rows = sqliteDb.prepare(table.query).all();
      hash.update(`v2:${table.name}:`, 'utf8');
      hash.update(JSON.stringify(normalizeWatermarkValue(rows)), 'utf8');
      hash.update('\n', 'utf8');
    }
  }

  return hash.digest('hex');
};

const streamFileIntoHash = (
  filePath: string,
  hash: ReturnType<typeof createHash>,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const stream = fsSync.createReadStream(filePath);
    stream.on('data', (chunk) => {
      hash.update(chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve());
  });

const hashFileSha256 = async (filePath: string): Promise<string> => {
  const hash = createHash('sha256');
  await streamFileIntoHash(filePath, hash);
  return hash.digest('hex');
};

const HARDLINK_FALLBACK_CODES = new Set(['EXDEV', 'EPERM', 'EACCES', 'EMLINK']);

const linkOrCopyFromCas = async (casPath: string, dest: string): Promise<void> => {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fs.link(casPath, dest);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code ?? '';
    if (HARDLINK_FALLBACK_CODES.has(code)) {
      await fs.copyFile(casPath, dest);
      return;
    }
    throw error;
  }
};

const copyFileToCasAndLink = async (
  casDir: string,
  src: string,
  dest: string,
): Promise<void> => {
  const initialHash = await hashFileSha256(src);
  const initialCasPath = path.join(casDir, initialHash);
  if (await pathExists(initialCasPath)) {
    await linkOrCopyFromCas(initialCasPath, dest);
    return;
  }

  await fs.mkdir(casDir, { recursive: true });
  const tmpCasPath = path.join(
    casDir,
    `.tmp-${process.pid}-${Date.now()}-${randomBytes(6).toString('hex')}`,
  );
  try {
    // 绝不从 live notesRoot 直接 fs.link 到 CAS；必须通过临时副本拷贝 + 原子重命名入库，避免后续原地编辑破坏历史快照。
    await fs.copyFile(src, tmpCasPath);
    const actualHash = await hashFileSha256(tmpCasPath);
    const actualCasPath = path.join(casDir, actualHash);
    if (await pathExists(actualCasPath)) {
      await fs.rm(tmpCasPath, { force: true }).catch(() => undefined);
    } else {
      try {
        await fs.rename(tmpCasPath, actualCasPath);
      } catch (renameErr) {
        if (await pathExists(actualCasPath)) {
          await fs.rm(tmpCasPath, { force: true }).catch(() => undefined);
        } else {
          throw renameErr;
        }
      }
    }
    await linkOrCopyFromCas(actualCasPath, dest);
  } catch (error) {
    await fs.rm(tmpCasPath, { force: true }).catch(() => undefined);
    throw error;
  }
};

const computeNotesWatermarkHash = async (
  notesRoot: string,
  options?: { includeDirectories?: boolean },
): Promise<string> => {
  const resolvedRoot = path.resolve(notesRoot);
  const { files, directories, hasNoteMeta } = await collectNoteFilesForSnapshot(resolvedRoot);
  const hash = createHash('sha256');

  hash.update(`files:${files.length}\n`, 'utf8');
  for (const relPosix of files) {
    const fullPath = path.join(resolvedRoot, ...relPosix.split('/'));
    const stat = await fs.stat(fullPath);
    hash.update(`file:${relPosix}\0${stat.size}\0`, 'utf8');
    await streamFileIntoHash(fullPath, hash);
    hash.update('\n', 'utf8');
  }

  hash.update(`hasNoteMeta:${String(hasNoteMeta)}\n`, 'utf8');
  if (hasNoteMeta) {
    const metaPath = path.join(resolvedRoot, NOTES_META_DIR, NOTES_META_FILE);
    const metaStat = await fs.stat(metaPath);
    hash.update(`meta:${metaStat.size}\0`, 'utf8');
    await streamFileIntoHash(metaPath, hash);
    hash.update('\n', 'utf8');
  }

  if (options?.includeDirectories && directories.length > 0) {
    hash.update(`dirs:${directories.length}\n`, 'utf8');
    for (const dirPosix of directories) {
      hash.update(`dir:${dirPosix}\n`, 'utf8');
    }
  }

  return hash.digest('hex');
};

const tableExists = (db: Database.Database, tableName: string): boolean => {
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName) as { cnt: number } | undefined;
  return (row?.cnt ?? 0) > 0;
};

const restoreV2TablesFromSqliteBackup = (
  liveDb: Database.Database,
  backupPath: string,
): void => {
  const backupDb = new Database(backupPath, { readonly: true });
  backupDb.pragma('trusted_schema = OFF');
  try {
    const deleteOrder = [
      ...[
        'memory_provenance',
        'memory_items',
        'memory_audit_log',
        'user_profile_fields',
        'profile_revision_proposals',
        'agent_pending_runs',
      ].filter((name) => V2_ENTITY_TABLE_NAMES.includes(name as (typeof V2_ENTITY_TABLE_NAMES)[number])),
      'agent_committed_idempotency',
    ];

    const prevForeignKeys = Boolean(liveDb.pragma('foreign_keys', { simple: true }));
    const restoreTx = liveDb.transaction(() => {
      for (const table of deleteOrder) {
        if (tableExists(liveDb, table)) {
          liveDb.prepare(`DELETE FROM "${table}"`).run();
        }
      }
      if (tableExists(liveDb, 'memory_items_fts')) {
        liveDb.prepare('DELETE FROM "memory_items_fts"').run();
      }

      const insertOrder = [...deleteOrder].reverse();
      for (const table of insertOrder) {
        if (!tableExists(liveDb, table) || !tableExists(backupDb, table)) {
          continue;
        }
        const rows = backupDb.prepare(`SELECT * FROM "${table}"`).all() as Array<
          Record<string, unknown>
        >;
        if (rows.length === 0) continue;
        const cols = Object.keys(rows[0]!);
        const quotedCols = cols.map((col) => `"${col}"`).join(', ');
        const placeholders = cols.map(() => '?').join(', ');
        const insertStmt = liveDb.prepare(
          `INSERT INTO "${table}" (${quotedCols}) VALUES (${placeholders})`,
        );
        for (const row of rows) {
          insertStmt.run(...cols.map((col) => row[col]));
        }
      }

      if (
        tableExists(liveDb, 'memory_items_fts')
        && tableExists(backupDb, 'memory_items_fts')
      ) {
        const ftsRows = backupDb
          .prepare('SELECT memory_id, segmented_text, tags_text FROM "memory_items_fts"')
          .all() as Array<{
            memory_id: string;
            segmented_text: string;
            tags_text: string;
          }>;
        const insertFts = liveDb.prepare(
          'INSERT INTO "memory_items_fts" (memory_id, segmented_text, tags_text) VALUES (?, ?, ?)',
        );
        for (const row of ftsRows) {
          insertFts.run(row.memory_id, row.segmented_text, row.tags_text);
        }
      }
    });

    liveDb.pragma('foreign_keys = OFF');
    try {
      restoreTx();
    } finally {
      liveDb.pragma(`foreign_keys = ${prevForeignKeys ? 'ON' : 'OFF'}`);
    }
  } finally {
    backupDb.close();
  }
};

const deriveNoteTitle = (relPosix: string): string => {
  const base = path.posix.basename(relPosix);
  return base.toLowerCase().endsWith('.md') ? base.slice(0, -3) : base;
};

const buildNoteFtsInputs = async (notesRoot: string): Promise<FtsNoteIndexInput[]> => {
  const { files } = await collectNoteFilesForSnapshot(notesRoot);
  const meta = await readNotesMetaFromRoot(notesRoot);
  const inputs: FtsNoteIndexInput[] = [];

  for (const relPosix of files) {
    if (relPosix.startsWith(`${NOTES_META_DIR}/`) || !relPosix.toLowerCase().endsWith('.md')) continue;
    const fullPath = path.join(notesRoot, ...relPosix.split('/'));
    const content = await fs.readFile(fullPath, 'utf-8');
    const metaEntry = meta.docs[relPosix] ?? meta.docs[relPosix.replace(/\//g, path.sep)];
    inputs.push({
      notePath: relPosix,
      title: deriveNoteTitle(relPosix),
      content,
      tags: metaEntry?.tags ?? [],
    });
  }

  return inputs;
};

export const createExternalSnapshotService = (
  deps: ExternalSnapshotServiceDeps,
): ExternalSnapshotService => {
  const maxSnapshots = Math.max(1, deps.maxSnapshots ?? DEFAULT_MAX_SNAPSHOTS);
  const now = deps.now ?? (() => new Date().toISOString());
  const resolveFtsRepo = createFtsRepoResolver(deps);
  const activeRestoreStagingDirs = new Set<string>();

  const getSnapshotsRootDir = (): string =>
    path.join(path.resolve(deps.getUserDataDir()), SNAPSHOT_ROOT_FOLDER);

  const getRestoreStagingRootDir = (): string =>
    path.join(getSnapshotsRootDir(), RESTORE_STAGING_FOLDER);

  const getCasRootDir = (): string =>
    path.join(path.resolve(deps.getUserDataDir()), CAS_ROOT_FOLDER);

  const getSnapshotDir = (batchId: string): string =>
    path.join(getSnapshotsRootDir(), assertSafeBatchId(batchId));

  const hasSnapshot = async (batchId: string): Promise<boolean> => {
    const dir = getSnapshotDir(batchId);
    return pathExists(path.join(dir, SNAPSHOT_META_FILE));
  };

  const deleteSnapshot = async (batchId: string): Promise<void> => {
    const dir = getSnapshotDir(batchId);
    await fs.rm(dir, { recursive: true, force: true });
  };

  const gcUnusedCasEntries = async (): Promise<void> => {
    const casDir = getCasRootDir();
    if (!(await pathExists(casDir))) return;
    try {
      const entries = await fs.readdir(casDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith('.tmp-')) continue;
        const fullPath = path.join(casDir, entry.name);
        try {
          const stat = await fs.stat(fullPath);
          if (stat.nlink <= 1) {
            await fs.unlink(fullPath).catch(() => undefined);
          }
        } catch {
          // ignore individual entry errors
        }
      }
    } catch {
      // best-effort CAS GC
    }
  };

  const pruneExpiredSnapshots = async (keepBatchId: string): Promise<void> => {
    const rootDir = getSnapshotsRootDir();
    if (!(await pathExists(rootDir))) return;

    const entries = await fs.readdir(rootDir, { withFileTypes: true });
    const incompleteDirs: Array<{ name: string; dirPath: string }> = [];
    const validSnapshots: Array<{ name: string; dirPath: string; capturedAt: string }> = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name === RESTORE_STAGING_FOLDER) {
        const stagingRoot = path.join(rootDir, entry.name);
        try {
          const stagingEntries = await fs.readdir(stagingRoot, { withFileTypes: true });
          const nowMs = Date.now();
          for (const stagingEntry of stagingEntries) {
            const childPath = path.join(stagingRoot, stagingEntry.name);
            if (activeRestoreStagingDirs.has(path.resolve(childPath))) continue;
            try {
              const stat = await fs.lstat(childPath);
              if (nowMs - stat.mtimeMs > STALE_RESTORE_STAGING_MS) {
                await fs.rm(childPath, { recursive: true, force: true });
              }
            } catch {
              // ignore individual staging cleanup errors
            }
          }
          await fs.rmdir(stagingRoot).catch(() => undefined);
        } catch {
          // ignore staging root scan errors
        }
        continue;
      }
      const dirPath = path.join(rootDir, entry.name);
      const metaPath = path.join(dirPath, SNAPSHOT_META_FILE);
      let capturedAt: string | null = null;
      try {
        const raw = await fs.readFile(metaPath, 'utf-8');
        const parsed = JSON.parse(raw) as unknown;
        if (
          parsed
          && typeof parsed === 'object'
          && !Array.isArray(parsed)
          && typeof (parsed as Partial<SnapshotManifest>).batchId === 'string'
          && (parsed as Partial<SnapshotManifest>).batchId!.trim().length > 0
          && typeof (parsed as Partial<SnapshotManifest>).capturedAt === 'string'
          && (parsed as Partial<SnapshotManifest>).capturedAt!.trim().length > 0
        ) {
          capturedAt = (parsed as SnapshotManifest).capturedAt;
        }
      } catch {
        // missing or invalid snapshot-meta.json -> incomplete dir
      }
      if (capturedAt) {
        validSnapshots.push({ name: entry.name, dirPath, capturedAt });
      } else if (entry.name !== keepBatchId) {
        incompleteDirs.push({ name: entry.name, dirPath });
      }
    }

    let removedAnyDir = false;
    for (const item of incompleteDirs) {
      await fs.rm(item.dirPath, { recursive: true, force: true });
      removedAnyDir = true;
    }

    if (validSnapshots.length > maxSnapshots) {
      validSnapshots.sort((left, right) => right.capturedAt.localeCompare(left.capturedAt));
      const toRemove = validSnapshots
        .slice(maxSnapshots)
        .filter((item) => item.name !== keepBatchId);

      const removedBatchIds: string[] = [];
      for (const item of toRemove) {
        await fs.rm(item.dirPath, { recursive: true, force: true });
        removedBatchIds.push(item.name);
        removedAnyDir = true;
      }
      if (removedBatchIds.length > 0) {
        await deps.onSnapshotsPruned?.(removedBatchIds);
      }
    }

    if (removedAnyDir) {
      await gcUnusedCasEntries();
    }
  };

  const captureSnapshot = async (
    input: CaptureExternalSnapshotInput,
  ): Promise<PreOpSnapshotResult> => {
    const safeBatchId = assertSafeBatchId(input.batchId);
    const capturedAt = input.capturedAt ?? now();
    const snapshotDir = getSnapshotDir(safeBatchId);
    await fs.mkdir(snapshotDir, { recursive: true });

    let hasSqliteBackup = false;
    let hasJsonSnapshot = false;
    let hasNotesSnapshot = false;
    const hasJournalsBackup = false;
    let metaWritten = false;

    try {
      const captureDbState = async () => {
        const sqliteDb = deps.getSqliteDatabase?.() ?? null;
        if (sqliteDb && sqliteDb.open) {
          const backupPath = path.join(snapshotDir, SQLITE_BACKUP_FILE);
          await sqliteDb.backup(backupPath);
          if (process.platform !== 'win32') {
            await fs.chmod(backupPath, 0o600).catch(() => undefined);
          }
          hasSqliteBackup = true;
        }

        if (deps.getDBData && !(hasSqliteBackup && Boolean(deps.swapMainSqliteFile))) {
          const dbData = deps.getDBData();
          await atomicWriteFile(
            path.join(snapshotDir, DB_JSON_SNAPSHOT_FILE),
            JSON.stringify(dbData),
          );
          hasJsonSnapshot = true;
        }
      };

      if (deps.withDBLock) {
        await deps.withDBLock(captureDbState);
      } else {
        await captureDbState();
      }

      if (deps.getNotesRoot) {
        const notesRoot = path.resolve(await deps.getNotesRoot());
        const { files, directories, hasNoteMeta } = await collectNoteFilesForSnapshot(notesRoot);
        const notesBackupDir = path.join(snapshotDir, 'notes');
        const casDir = getCasRootDir();
        await fs.mkdir(notesBackupDir, { recursive: true });

        for (const relPosix of files) {
          const src = path.join(notesRoot, ...relPosix.split('/'));
          const dest = path.join(notesBackupDir, ...relPosix.split('/'));
          await copyFileToCasAndLink(casDir, src, dest);
        }

        if (hasNoteMeta) {
          const metaSrc = path.join(notesRoot, NOTES_META_DIR, NOTES_META_FILE);
          const metaDest = path.join(notesBackupDir, NOTES_META_DIR, NOTES_META_FILE);
          await copyFileToCasAndLink(casDir, metaSrc, metaDest);
        }

        const notesManifest: NotesManifest = { files, directories, hasNoteMeta };
        await atomicWriteFile(
          path.join(snapshotDir, NOTES_MANIFEST_FILE),
          JSON.stringify(notesManifest, null, 2),
        );
        hasNotesSnapshot = true;
      }

      // 日记库目录（journals）始终是数据库 journals 字段的文件化镜像，恢复时由 reconcileJournalMirror 重建，
      // 不再重复整目录拷贝旧镜像以节省磁盘与 IO。
      const manifest: SnapshotManifest = {
        batchId: safeBatchId,
        clientId: input.clientId,
        capturedAt,
        hasSqliteBackup,
        hasJsonSnapshot,
        hasNotesSnapshot,
        hasJournalsBackup,
      };

      await atomicWriteFile(
        path.join(snapshotDir, SNAPSHOT_META_FILE),
        JSON.stringify(manifest, null, 2),
      );
      metaWritten = true;
    } catch (error) {
      if (!metaWritten) {
        await fs.rm(snapshotDir, { recursive: true, force: true }).catch(() => undefined);
      }
      throw error;
    }

    await pruneExpiredSnapshots(safeBatchId);

    return {
      snapshotDir,
      capturedAt,
      hasFullSnapshot: hasSqliteBackup || hasJsonSnapshot,
    };
  };

  const computePostBatchWatermark = async (
    options?: { includeDirectories?: boolean },
  ): Promise<PostBatchWatermark> => {
    let dbHash: string | null = null;
    const readDbHash = async () => {
      const dbData = deps.getDBData?.();
      const sqliteDb = deps.getSqliteDatabase?.() ?? null;
      dbHash = computeDbWatermarkHash(dbData, sqliteDb);
    };

    if (deps.withDBLock) {
      await deps.withDBLock(readDbHash);
    } else {
      await readDbHash();
    }

    const includeDirectories = options?.includeDirectories ?? true;
    let notesHash: string | null = null;
    if (deps.getNotesRoot) {
      const notesRoot = await deps.getNotesRoot();
      if (typeof notesRoot === 'string' && notesRoot.trim()) {
        notesHash = await computeNotesWatermarkHash(notesRoot, { includeDirectories });
      }
    }

    return {
      version: 1,
      recordedAt: now(),
      dbHash,
      notesHash,
      ...(includeDirectories ? { includesDirectories: true } : {}),
    };
  };

  const sanitizeDeferredFocusItems = (
    items: unknown,
  ): FocusDeferralItem[] => {
    if (!Array.isArray(items)) {
      return [];
    }
    return items
      .filter(
        (item): item is FocusDeferralItem =>
          Boolean(item)
          && typeof item === 'object'
          && typeof (item as FocusDeferralItem).id === 'string'
          && typeof (item as FocusDeferralItem).enqueuedAt === 'string'
          && Boolean((item as FocusDeferralItem).focusLog)
          && typeof (item as FocusDeferralItem).focusLog === 'object',
      )
      .map((item) => structuredClone(item));
  };

  const recordPostBatchWatermark = async (
    batchId: string,
    options?: RecordPostBatchWatermarkOptions,
  ): Promise<PostBatchWatermark | null> => {
    const safeBatchId = assertSafeBatchId(batchId);
    const snapshotDir = getSnapshotDir(safeBatchId);
    const manifestPath = path.join(snapshotDir, SNAPSHOT_META_FILE);
    if (!(await pathExists(manifestPath))) {
      return null;
    }

    let manifest: SnapshotManifest;
    try {
      const parsed = JSON.parse(await fs.readFile(manifestPath, 'utf-8')) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
      }
      manifest = parsed as SnapshotManifest;
    } catch {
      return null;
    }

    let includeDirectories = true;
    const notesManifestPath = path.join(snapshotDir, NOTES_MANIFEST_FILE);
    if (manifest.hasNotesSnapshot && (await pathExists(notesManifestPath))) {
      try {
        const rawNotesManifest = JSON.parse(await fs.readFile(notesManifestPath, 'utf-8')) as unknown;
        includeDirectories = Boolean(
          rawNotesManifest
          && typeof rawNotesManifest === 'object'
          && !Array.isArray(rawNotesManifest)
          && Array.isArray((rawNotesManifest as Partial<NotesManifest>).directories),
        );
      } catch {
        includeDirectories = false;
      }
    }

    const watermark = await computePostBatchWatermark({ includeDirectories });
    const nextDeferredFocusItems =
      options?.flushedDeferredFocusItems !== undefined
        ? sanitizeDeferredFocusItems(options.flushedDeferredFocusItems)
        : sanitizeDeferredFocusItems(manifest.flushedDeferredFocusItems);
    const updatedManifest: SnapshotManifest = {
      ...manifest,
      postBatchWatermark: watermark,
      ...(nextDeferredFocusItems.length > 0
        ? { flushedDeferredFocusItems: nextDeferredFocusItems }
        : {}),
    };
    if (nextDeferredFocusItems.length === 0) {
      delete updatedManifest.flushedDeferredFocusItems;
    }
    await atomicWriteFile(manifestPath, JSON.stringify(updatedManifest, null, 2));
    return watermark;
  };

  const restoreSnapshot = async (
    batchId: string,
    options?: RestoreSnapshotOptions,
  ): Promise<RestoreSnapshotResult> => {
    const safeBatchId = assertSafeBatchId(batchId);
    const snapshotDir = getSnapshotDir(safeBatchId);
    const manifestPath = path.join(snapshotDir, SNAPSHOT_META_FILE);

    if (!(await pathExists(manifestPath))) {
      return {
        ok: false,
        batchId: safeBatchId,
        restoredDb: false,
        restoredNotes: false,
        reconciledJournals: false,
        syncedFts: false,
        errorMessage: `未找到批次 ${safeBatchId} 的操作前快照`,
      };
    }

    const readJsonObjectSafe = async <T>(
      filePath: string,
      label: string,
    ): Promise<{ ok: true; value: T } | { ok: false; errorMessage: string }> => {
      try {
        const parsed = JSON.parse(await fs.readFile(filePath, 'utf-8')) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return { ok: false, errorMessage: `${label} 格式无效，已中止恢复` };
        }
        return { ok: true, value: parsed as T };
      } catch (error) {
        return {
          ok: false,
          errorMessage: `${label} 解析失败：${error instanceof Error ? error.message : String(error)}`,
        };
      }
    };

    const manifestRes = await readJsonObjectSafe<SnapshotManifest>(manifestPath, '快照清单');
    if (!manifestRes.ok) {
      return {
        ok: false,
        batchId: safeBatchId,
        restoredDb: false,
        restoredNotes: false,
        reconciledJournals: false,
        syncedFts: false,
        errorMessage: manifestRes.errorMessage,
      };
    }
    const manifest = manifestRes.value;

    if (manifest.postBatchWatermark && options?.force !== true) {
      const expected = manifest.postBatchWatermark;
      let includeDirectories = expected.includesDirectories === true;
      if (expected.includesDirectories === undefined && manifest.hasNotesSnapshot) {
        const wmNotesManifestPath = path.join(snapshotDir, NOTES_MANIFEST_FILE);
        if (await pathExists(wmNotesManifestPath)) {
          try {
            const rawWmNotesManifest = JSON.parse(
              await fs.readFile(wmNotesManifestPath, 'utf-8'),
            ) as unknown;
            includeDirectories = Boolean(
              rawWmNotesManifest
              && typeof rawWmNotesManifest === 'object'
              && !Array.isArray(rawWmNotesManifest)
              && Array.isArray((rawWmNotesManifest as Partial<NotesManifest>).directories),
            );
          } catch {
            includeDirectories = false;
          }
        }
      }
      const liveWatermark = await computePostBatchWatermark({ includeDirectories });
      const dbDrifted =
        expected.dbHash !== null
        && expected.dbHash !== liveWatermark.dbHash;
      const notesDrifted =
        expected.notesHash !== null
        && expected.notesHash !== liveWatermark.notesHash;
      if (dbDrifted || notesDrifted) {
        return {
          ok: false,
          conflict: true,
          errorCode: 'POST_BATCH_CONFLICT',
          batchId: safeBatchId,
          restoredDb: false,
          restoredNotes: false,
          reconciledJournals: false,
          syncedFts: false,
          errorMessage: POST_BATCH_CONFLICT_MESSAGE,
        };
      }
    }

    const sqliteBackupPath = path.join(snapshotDir, SQLITE_BACKUP_FILE);
    const jsonSnapshotPath = path.join(snapshotDir, DB_JSON_SNAPSHOT_FILE);

    const hasSqliteBackupFile = manifest.hasSqliteBackup
      ? await pathExists(sqliteBackupPath)
      : false;
    if (manifest.hasSqliteBackup && !hasSqliteBackupFile) {
      return {
        ok: false,
        errorCode: 'SNAPSHOT_CORRUPTED',
        batchId: safeBatchId,
        restoredDb: false,
        restoredNotes: false,
        reconciledJournals: false,
        syncedFts: false,
        errorMessage: `快照数据库备份文件缺失（${SQLITE_BACKUP_FILE}），已中止恢复以保护现有数据`,
      };
    }

    const hasJsonSnapshotFile = manifest.hasJsonSnapshot
      ? await pathExists(jsonSnapshotPath)
      : false;
    if (!manifest.hasSqliteBackup && manifest.hasJsonSnapshot && !hasJsonSnapshotFile) {
      return {
        ok: false,
        errorCode: 'SNAPSHOT_CORRUPTED',
        batchId: safeBatchId,
        restoredDb: false,
        restoredNotes: false,
        reconciledJournals: false,
        syncedFts: false,
        errorMessage: `快照数据库文件缺失（${DB_JSON_SNAPSHOT_FILE}），已中止恢复以保护现有数据`,
      };
    }

    const needsJsonSnapshot =
      manifest.hasJsonSnapshot
      && Boolean(deps.setDBData)
      && !(hasSqliteBackupFile && deps.swapMainSqliteFile);

    let preParsedDb: DBData | null = null;
    if (needsJsonSnapshot) {
      if (!hasJsonSnapshotFile) {
        return {
          ok: false,
          errorCode: 'SNAPSHOT_CORRUPTED',
          batchId: safeBatchId,
          restoredDb: false,
          restoredNotes: false,
          reconciledJournals: false,
          syncedFts: false,
          errorMessage: `快照数据库文件缺失（${DB_JSON_SNAPSHOT_FILE}），已中止恢复以保护现有数据`,
        };
      }
      const dbRes = await readJsonObjectSafe<DBData>(jsonSnapshotPath, '快照数据库文件');
      if (!dbRes.ok) {
        return {
          ok: false,
          errorCode: 'SNAPSHOT_CORRUPTED',
          batchId: safeBatchId,
          restoredDb: false,
          restoredNotes: false,
          reconciledJournals: false,
          syncedFts: false,
          errorMessage: dbRes.errorMessage,
        };
      }
      preParsedDb = dbRes.value;
    }

    let validatedNotesPairs: Array<{ src: string; dest: string; relPosix: string }> | null = null;
    let validatedDirectories: string[] = [];
    let resolvedNotesRoot: string | null = null;
    let notesManifest: NotesManifest | null = null;
    let realBackupDir: string | null = null;
    const notesBackupDir = path.join(snapshotDir, 'notes');
    if (manifest.hasNotesSnapshot && deps.getNotesRoot) {
      resolvedNotesRoot = path.resolve(await deps.getNotesRoot());
      let notesRootCheck: { exists: boolean; realPath: string | null };
      try {
        notesRootCheck = await assertDirectoryNotSymlink(resolvedNotesRoot, '笔记根目录');
      } catch (error) {
        return {
          ok: false,
          errorCode: 'RESTORE_PATH_UNSAFE',
          batchId: safeBatchId,
          restoredDb: false,
          restoredNotes: false,
          reconciledJournals: false,
          syncedFts: false,
          errorMessage: error instanceof Error ? error.message : '笔记根目录安全校验失败',
        };
      }
      const notesManifestPath = path.join(snapshotDir, NOTES_MANIFEST_FILE);
      if (!(await pathExists(notesManifestPath))) {
        return {
          ok: false,
          errorCode: 'SNAPSHOT_CORRUPTED',
          batchId: safeBatchId,
          restoredDb: false,
          restoredNotes: false,
          reconciledJournals: false,
          syncedFts: false,
          errorMessage: `快照笔记清单缺失（${NOTES_MANIFEST_FILE}），已中止恢复以保护现有笔记`,
        };
      }
      const notesManifestRes = await readJsonObjectSafe<NotesManifest>(notesManifestPath, '快照笔记清单');
      if (!notesManifestRes.ok) {
        return {
          ok: false,
          errorCode: 'SNAPSHOT_CORRUPTED',
          batchId: safeBatchId,
          restoredDb: false,
          restoredNotes: false,
          reconciledJournals: false,
          syncedFts: false,
          errorMessage: notesManifestRes.errorMessage,
        };
      }
      notesManifest = notesManifestRes.value;
      if (
        !Array.isArray(notesManifest.files)
        || typeof notesManifest.hasNoteMeta !== 'boolean'
        || (notesManifest.directories !== undefined && !Array.isArray(notesManifest.directories))
      ) {
        return {
          ok: false,
          errorCode: 'SNAPSHOT_CORRUPTED',
          batchId: safeBatchId,
          restoredDb: false,
          restoredNotes: false,
          reconciledJournals: false,
          syncedFts: false,
          errorMessage: '快照笔记清单格式损坏（files 或 hasNoteMeta 无效），已中止恢复以保护现有笔记',
        };
      }
      const manifestFiles = notesManifest.files;
      const manifestDirs = notesManifest.directories ?? [];
      const pairs: Array<{ src: string; dest: string; relPosix: string }> = [];
      const dirTargets: string[] = [];
      try {
        for (const relPosix of manifestFiles) {
          pairs.push({
            relPosix,
            src: resolveSafeSnapshotNotePath(notesBackupDir, relPosix),
            dest: resolveSafeSnapshotNotePath(resolvedNotesRoot, relPosix),
          });
        }
        for (const relDirPosix of manifestDirs) {
          resolveSafeSnapshotNotePath(resolvedNotesRoot, relDirPosix);
          dirTargets.push(relDirPosix);
        }
      } catch (error) {
        return {
          ok: false,
          errorCode: 'SNAPSHOT_CORRUPTED',
          batchId: safeBatchId,
          restoredDb: false,
          restoredNotes: false,
          reconciledJournals: false,
          syncedFts: false,
          errorMessage: error instanceof Error ? error.message : '快照笔记清单校验失败',
        };
      }

      if (pairs.length > 0 || notesManifest.hasNoteMeta) {
        try {
          const backupDirCheck = await assertDirectoryNotSymlink(notesBackupDir, '快照笔记备份目录');
          if (!backupDirCheck.exists || !backupDirCheck.realPath) {
            return {
              ok: false,
              errorCode: 'SNAPSHOT_CORRUPTED',
              batchId: safeBatchId,
              restoredDb: false,
              restoredNotes: false,
              reconciledJournals: false,
              syncedFts: false,
              errorMessage: '快照笔记备份目录缺失，已中止恢复以保护现有笔记',
            };
          }
          realBackupDir = backupDirCheck.realPath;
        } catch (error) {
          return {
            ok: false,
            errorCode: 'SNAPSHOT_CORRUPTED',
            batchId: safeBatchId,
            restoredDb: false,
            restoredNotes: false,
            reconciledJournals: false,
            syncedFts: false,
            errorMessage: error instanceof Error ? error.message : '快照笔记备份目录校验失败',
          };
        }
      }

      // 在触碰主库或清空现有笔记前，预检所有快照笔记与元数据备份文件完整存在且非符号链接越界。
      for (const pair of pairs) {
        if (!(await pathExists(pair.src))) {
          return {
            ok: false,
            errorCode: 'SNAPSHOT_CORRUPTED',
            batchId: safeBatchId,
            restoredDb: false,
            restoredNotes: false,
            reconciledJournals: false,
            syncedFts: false,
            errorMessage: `快照笔记备份文件缺失（${pair.relPosix}），已中止恢复以保护现有笔记`,
          };
        }
        try {
          await assertRegularFileInRealDir(
            pair.src,
            realBackupDir!,
            `快照笔记备份文件（${pair.relPosix}）`,
          );
          if (notesRootCheck.exists && notesRootCheck.realPath) {
            await assertNoSymlinkSegments(
              resolvedNotesRoot,
              pair.dest,
              notesRootCheck.realPath,
              `笔记恢复目标（${pair.relPosix}）`,
            );
          }
        } catch (error) {
          return {
            ok: false,
            errorCode: 'SNAPSHOT_CORRUPTED',
            batchId: safeBatchId,
            restoredDb: false,
            restoredNotes: false,
            reconciledJournals: false,
            syncedFts: false,
            errorMessage: error instanceof Error ? error.message : '快照笔记安全校验失败',
          };
        }
      }
      if (notesRootCheck.exists && notesRootCheck.realPath) {
        for (const relDirPosix of dirTargets) {
          const destDir = resolveSafeSnapshotNotePath(resolvedNotesRoot, relDirPosix);
          try {
            await assertNoSymlinkSegments(
              resolvedNotesRoot,
              destDir,
              notesRootCheck.realPath,
              `笔记恢复目录（${relDirPosix}）`,
            );
          } catch (error) {
            return {
              ok: false,
              errorCode: 'RESTORE_PATH_UNSAFE',
              batchId: safeBatchId,
              restoredDb: false,
              restoredNotes: false,
              reconciledJournals: false,
              syncedFts: false,
              errorMessage: error instanceof Error ? error.message : '笔记恢复目录安全校验失败',
            };
          }
        }
      }
      if (notesManifest.hasNoteMeta) {
        const metaSrc = path.join(notesBackupDir, NOTES_META_DIR, NOTES_META_FILE);
        if (!(await pathExists(metaSrc))) {
          return {
            ok: false,
            errorCode: 'SNAPSHOT_CORRUPTED',
            batchId: safeBatchId,
            restoredDb: false,
            restoredNotes: false,
            reconciledJournals: false,
            syncedFts: false,
            errorMessage: `快照笔记元数据文件缺失（${NOTES_META_DIR}/${NOTES_META_FILE}），已中止恢复以保护现有笔记`,
          };
        }
        try {
          await assertRegularFileInRealDir(
            metaSrc,
            realBackupDir!,
            `快照笔记元数据文件（${NOTES_META_DIR}/${NOTES_META_FILE}）`,
          );
          if (notesRootCheck.exists && notesRootCheck.realPath) {
            const metaDest = path.join(resolvedNotesRoot, NOTES_META_DIR, NOTES_META_FILE);
            await assertNoSymlinkSegments(
              resolvedNotesRoot,
              metaDest,
              notesRootCheck.realPath,
              `笔记元数据恢复目标（${NOTES_META_DIR}/${NOTES_META_FILE}）`,
            );
          }
        } catch (error) {
          return {
            ok: false,
            errorCode: 'SNAPSHOT_CORRUPTED',
            batchId: safeBatchId,
            restoredDb: false,
            restoredNotes: false,
            reconciledJournals: false,
            syncedFts: false,
            errorMessage: error instanceof Error ? error.message : '快照笔记元数据安全校验失败',
          };
        }
      }
      validatedNotesPairs = pairs;
      validatedDirectories = dirTargets;
    }

    let restoredDb = false;
    let restoredNotes = false;
    let reconciledJournals = false;
    let syncedFts = false;

    // 若本次同时恢复 DB 与 Notes，先保存 DB 恢复前临时备份；一旦 Notes 恢复失败可完整回退 DB，避免半恢复状态。
    let restoreStagingDir: string | null = null;
    let preRestoreSqlitePath: string | null = null;
    let preRestoreDbData: DBData | null = null;
    const ensureRestoreStagingDir = async (): Promise<string> => {
      if (restoreStagingDir) {
        return restoreStagingDir;
      }
      const stagingDir = path.join(getRestoreStagingRootDir(), randomUUID());
      await fs.mkdir(stagingDir, { recursive: true, mode: 0o700 });
      restoreStagingDir = path.resolve(stagingDir);
      activeRestoreStagingDirs.add(restoreStagingDir);
      return restoreStagingDir;
    };

    const willRestoreNotes = Boolean(validatedNotesPairs && resolvedNotesRoot);
    const willRestoreDb = Boolean(hasSqliteBackupFile || (preParsedDb && deps.setDBData));
    if (willRestoreNotes && willRestoreDb) {
      const liveSqlite = deps.getSqliteDatabase?.() ?? null;
      if (liveSqlite && liveSqlite.open) {
        const stagingDir = await ensureRestoreStagingDir();
        preRestoreSqlitePath = path.join(stagingDir, 'pre-restore.db');
        await liveSqlite.backup(preRestoreSqlitePath);
        if (process.platform !== 'win32') {
          await fs.chmod(preRestoreSqlitePath, 0o600).catch(() => undefined);
        }
      }
      if (deps.getDBData) {
        preRestoreDbData = structuredClone(deps.getDBData());
      }
    }

    const rollbackDbOnNotesFailure = async (): Promise<string | null> => {
      if (!restoredDb) return null;
      try {
        if (preRestoreSqlitePath && (await pathExists(preRestoreSqlitePath))) {
          if (deps.swapMainSqliteFile) {
            await deps.swapMainSqliteFile(preRestoreSqlitePath, { allowDuringFocusLock: true });
          } else {
            if (preRestoreDbData && deps.setDBData) {
              await deps.setDBData(preRestoreDbData);
            }
            const liveSqlite = deps.getSqliteDatabase?.() ?? null;
            if (liveSqlite && liveSqlite.open) {
              restoreV2TablesFromSqliteBackup(liveSqlite, preRestoreSqlitePath);
            }
          }
        } else if (preRestoreDbData && deps.setDBData) {
          await deps.setDBData(preRestoreDbData);
        }
        return null;
      } catch (rollbackErr) {
        console.error(
          '[snapshotService] Failed to rollback DB after notes restore failure:',
          rollbackErr,
        );
        return rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr);
      }
    };

    try {
      if (hasSqliteBackupFile) {
        if (deps.swapMainSqliteFile) {
          if (options?.allowDuringFocusLock) {
            await deps.swapMainSqliteFile(sqliteBackupPath, { allowDuringFocusLock: true });
          } else {
            await deps.swapMainSqliteFile(sqliteBackupPath);
          }
          restoredDb = true;
        } else {
          if (preParsedDb && deps.setDBData) {
            await deps.setDBData(preParsedDb);
            restoredDb = true;
          }
          const liveSqlite = deps.getSqliteDatabase?.() ?? null;
          if (liveSqlite && liveSqlite.open) {
            restoreV2TablesFromSqliteBackup(liveSqlite, sqliteBackupPath);
            restoredDb = true;
          }
        }
      } else if (preParsedDb && deps.setDBData) {
        await deps.setDBData(preParsedDb);
        restoredDb = true;
      }

      if (validatedNotesPairs && resolvedNotesRoot) {
        const notesRoot = resolvedNotesRoot;
        const validatedPairs = validatedNotesPairs;
        let rollbackDir: string | null = null;
        let realRollbackDir: string | null = null;
        let backedUpExistingNotes = false;
        let touchedNotesRoot = false;
        let existingSnapshot: { files: string[]; directories: string[]; hasNoteMeta: boolean } = {
          files: [],
          directories: [],
          hasNoteMeta: false,
        };
        try {
          const initialRootCheck = await assertDirectoryNotSymlink(notesRoot, '笔记根目录');
          existingSnapshot = await collectNoteFilesForSnapshot(notesRoot, { strict: true });
          if (
            existingSnapshot.files.length > 0
            || existingSnapshot.hasNoteMeta
          ) {
            const stagingDir = await ensureRestoreStagingDir();
            rollbackDir = path.join(stagingDir, 'notes-rollback');
            await fs.mkdir(rollbackDir, { recursive: true, mode: 0o700 });
            realRollbackDir = await fs.realpath(rollbackDir);
            for (const relPosix of existingSnapshot.files) {
              const src = path.join(notesRoot, ...relPosix.split('/'));
              await assertRegularFileInRealDir(
                src,
                initialRootCheck.realPath!,
                `现有笔记备份文件（${relPosix}）`,
              );
              const dest = path.join(rollbackDir, ...relPosix.split('/'));
              await fs.mkdir(path.dirname(dest), { recursive: true });
              await fs.copyFile(src, dest);
            }
            if (existingSnapshot.hasNoteMeta) {
              const metaSrc = path.join(notesRoot, NOTES_META_DIR, NOTES_META_FILE);
              const metaDest = path.join(rollbackDir, NOTES_META_DIR, NOTES_META_FILE);
              if (await pathExists(metaSrc)) {
                await assertRegularFileInRealDir(
                  metaSrc,
                  initialRootCheck.realPath!,
                  `现有笔记元数据文件（${NOTES_META_DIR}/${NOTES_META_FILE}）`,
                );
                await fs.mkdir(path.dirname(metaDest), { recursive: true });
                await fs.copyFile(metaSrc, metaDest);
              }
            }
            backedUpExistingNotes = true;
          }

          await fs.mkdir(notesRoot, { recursive: true });
          const activeRootCheck = await assertDirectoryNotSymlink(notesRoot, '笔记根目录');
          const realNotesRoot = activeRootCheck.realPath!;
          touchedNotesRoot = true;
          await cleanNotesDirectory(notesRoot);

          for (const relDirPosix of validatedDirectories) {
            const destDir = resolveSafeSnapshotNotePath(notesRoot, relDirPosix);
            await assertNoSymlinkSegments(
              notesRoot,
              destDir,
              realNotesRoot,
              `笔记恢复目录（${relDirPosix}）`,
            );
            await fs.mkdir(destDir, { recursive: true });
            const realDestDir = await fs.realpath(destDir);
            if (!isWithinRealDir(realDestDir, realNotesRoot, { allowSame: false })) {
              throw new Error(`笔记恢复目录解析后越出笔记根目录（${relDirPosix}），已中止恢复`);
            }
          }

          for (const { src, dest, relPosix } of validatedPairs) {
            if (!(await pathExists(src))) {
              throw new Error(`恢复过程中快照笔记文件缺失：${relPosix}`);
            }
            await assertRegularFileInRealDir(
              src,
              realBackupDir!,
              `快照笔记备份文件（${relPosix}）`,
            );
            await assertSafeWriteDestination(
              notesRoot,
              realNotesRoot,
              dest,
              `笔记恢复目标（${relPosix}）`,
            );
            const content = await fs.readFile(src);
            await atomicWriteFile(dest, content);
          }

          if (notesManifest?.hasNoteMeta) {
            const metaSrc = path.join(notesBackupDir, NOTES_META_DIR, NOTES_META_FILE);
            const metaDest = path.join(notesRoot, NOTES_META_DIR, NOTES_META_FILE);
            if (!(await pathExists(metaSrc))) {
              throw new Error(`恢复过程中快照笔记元数据文件缺失：${NOTES_META_DIR}/${NOTES_META_FILE}`);
            }
            await assertRegularFileInRealDir(
              metaSrc,
              realBackupDir!,
              `快照笔记元数据文件（${NOTES_META_DIR}/${NOTES_META_FILE}）`,
            );
            await assertSafeWriteDestination(
              notesRoot,
              realNotesRoot,
              metaDest,
              `笔记元数据恢复目标（${NOTES_META_DIR}/${NOTES_META_FILE}）`,
            );
            const metaContent = await fs.readFile(metaSrc);
            await atomicWriteFile(metaDest, metaContent);
          }
          restoredNotes = true;
        } catch (noteErr) {
          if (touchedNotesRoot) {
            const rollbackFileSet = new Set(existingSnapshot.files);
            const rollbackDirSet = new Set(existingSnapshot.directories);
            let rollbackRootReal: string | null = null;
            try {
              rollbackRootReal = (await assertDirectoryNotSymlink(notesRoot, '笔记根目录')).realPath;
            } catch {
              rollbackRootReal = null;
            }

            if (rollbackRootReal && existingSnapshot.directories.length > 0) {
              for (const relDirPosix of existingSnapshot.directories) {
                try {
                  const destDir = resolveSafeSnapshotNotePath(notesRoot, relDirPosix);
                  await assertNoSymlinkSegments(
                    notesRoot,
                    destDir,
                    rollbackRootReal,
                    `回滚恢复目录（${relDirPosix}）`,
                  );
                  await fs.mkdir(destDir, { recursive: true });
                } catch {
                  // Best-effort directory recovery.
                }
              }
            }
            if (backedUpExistingNotes && rollbackDir && realRollbackDir && rollbackRootReal) {
              for (const relPosix of existingSnapshot.files) {
                try {
                  const src = path.join(rollbackDir, ...relPosix.split('/'));
                  const dest = path.join(notesRoot, ...relPosix.split('/'));
                  if (await pathExists(src)) {
                    await assertRegularFileInRealDir(
                      src,
                      realRollbackDir,
                      `回滚笔记备份文件（${relPosix}）`,
                    );
                    await assertSafeWriteDestination(
                      notesRoot,
                      rollbackRootReal,
                      dest,
                      `回滚恢复目标（${relPosix}）`,
                    );
                    await atomicWriteFile(dest, await fs.readFile(src));
                  }
                } catch {
                  // Best-effort per-file recovery so one locked file never blocks restoring others.
                }
              }
              if (existingSnapshot.hasNoteMeta) {
                try {
                  const metaSrc = path.join(rollbackDir, NOTES_META_DIR, NOTES_META_FILE);
                  const metaDest = path.join(notesRoot, NOTES_META_DIR, NOTES_META_FILE);
                  if (await pathExists(metaSrc)) {
                    await assertRegularFileInRealDir(
                      metaSrc,
                      realRollbackDir,
                      `回滚笔记元数据文件（${NOTES_META_DIR}/${NOTES_META_FILE}）`,
                    );
                    await assertSafeWriteDestination(
                      notesRoot,
                      rollbackRootReal,
                      metaDest,
                      `回滚元数据恢复目标（${NOTES_META_DIR}/${NOTES_META_FILE}）`,
                    );
                    await atomicWriteFile(metaDest, await fs.readFile(metaSrc));
                  }
                } catch {
                  // Best-effort metadata recovery.
                }
              }
            }

            const pruneEmptyParentsSafe = async (startDir: string): Promise<void> => {
              if (!rollbackRootReal) return;
              let cursor = path.resolve(startDir);
              const resolvedStop = path.resolve(notesRoot);
              for (
                let rel = getRelativeWithinRoot(cursor, resolvedStop);
                rel;
                rel = getRelativeWithinRoot(cursor, resolvedStop)
              ) {
                try {
                  const stat = await fs.lstat(cursor);
                  if (stat.isSymbolicLink() || !stat.isDirectory()) break;
                  const entries = await fs.readdir(cursor);
                  if (entries.length > 0) break;
                  await fs.rmdir(cursor);
                  const parent = path.dirname(cursor);
                  if (parent === cursor) break;
                  cursor = parent;
                } catch {
                  break;
                }
              }
            };

            for (const { dest, relPosix } of validatedPairs) {
              if (!rollbackFileSet.has(relPosix)) {
                if (rollbackRootReal) {
                  await assertNoSymlinkSegments(
                    notesRoot,
                    dest,
                    rollbackRootReal,
                    `清理新增笔记（${relPosix}）`,
                  ).then(() => fs.rm(dest, { force: true })).catch(() => undefined);
                }
                await pruneEmptyParentsSafe(path.dirname(dest));
              }
            }
            for (const relDirPosix of [...validatedDirectories].reverse()) {
              if (!rollbackDirSet.has(relDirPosix)) {
                const destDir = resolveSafeSnapshotNotePath(notesRoot, relDirPosix);
                await pruneEmptyParentsSafe(destDir);
              }
            }
            if (notesManifest?.hasNoteMeta && !existingSnapshot.hasNoteMeta) {
              const metaDest = path.join(notesRoot, NOTES_META_DIR, NOTES_META_FILE);
              if (rollbackRootReal) {
                await assertNoSymlinkSegments(
                  notesRoot,
                  metaDest,
                  rollbackRootReal,
                  `清理新增元数据（${NOTES_META_DIR}/${NOTES_META_FILE}）`,
                ).then(() => fs.rm(metaDest, { force: true })).catch(() => undefined);
              }
              await pruneEmptyParentsSafe(path.dirname(metaDest));
            }
          }
          const rollbackFailureMessage = await rollbackDbOnNotesFailure();
          if (rollbackFailureMessage !== null) {
            const noteFailureMessage = noteErr instanceof Error ? noteErr.message : String(noteErr);
            const rollbackWarning = `数据库回退失败（${rollbackFailureMessage}）；数据库可能已处于部分恢复状态，请及时核对或手动恢复备份`;
            const combinedMessage = noteFailureMessage
              ? `${noteFailureMessage}；${rollbackWarning}`
              : rollbackWarning;
            return {
              ok: false,
              errorCode: 'SNAPSHOT_RESTORE_FAILED',
              batchId: safeBatchId,
              restoredDb,
              restoredNotes: false,
              reconciledJournals: false,
              syncedFts: false,
              warnings: [rollbackWarning],
              errorMessage: combinedMessage,
            };
          }
          throw noteErr;
        }
      }
    } finally {
      if (restoreStagingDir) {
        activeRestoreStagingDirs.delete(restoreStagingDir);
        await fs.rm(restoreStagingDir, { recursive: true, force: true }).catch(() => undefined);
        await fs.rmdir(getRestoreStagingRootDir()).catch(() => undefined);
      }
    }

    const restoredData = deps.getDBData?.();
    const reconcileWarnings: string[] = [];
    if (deps.getJournalRoot && deps.reconcileJournalMirror && restoredData) {
      try {
        const journalRoot = path.resolve(await deps.getJournalRoot());
        await deps.reconcileJournalMirror(journalRoot, restoredData.journals ?? {});
        reconciledJournals = true;
      } catch (error) {
        console.error('[snapshotService] Failed to reconcile journal mirror after restore:', error);
        const msg = error instanceof Error ? error.message : String(error);
        reconcileWarnings.push(
          `数据库与外部变更已回退，但日记镜像目录同步失败（${msg}）；请检查日记库目录或稍后手动同步`,
        );
      }
    }

    const ftsRepo = resolveFtsRepo();

    if (restoredData) {
      try {
        if (deps.syncFtsRecords) {
          deps.syncFtsRecords(restoredData);
          syncedFts = true;
        } else if (ftsRepo) {
          ftsRepo.syncRecordsFromSnapshot(restoredData);
          syncedFts = true;
        }
      } catch (error) {
        console.warn('[snapshotService] Failed to sync FTS records after restore:', error);
      }
    }

    if (ftsRepo && deps.getNotesRoot) {
      try {
        const notesRoot = path.resolve(await deps.getNotesRoot());
        const noteInputs = await buildNoteFtsInputs(notesRoot);
        ftsRepo.syncNotesBatch(noteInputs);
        syncedFts = true;
      } catch (error) {
        console.warn('[snapshotService] Failed to sync FTS notes after restore:', error);
      }
    }

    const preservedDeferredFocusItems = sanitizeDeferredFocusItems(
      manifest.flushedDeferredFocusItems,
    );

    if (reconcileWarnings.length > 0) {
      return {
        ok: false,
        batchId: safeBatchId,
        restoredDb,
        restoredNotes,
        reconciledJournals: false,
        syncedFts,
        warnings: reconcileWarnings,
        errorCode: 'JOURNAL_RECONCILE_FAILED',
        errorMessage: reconcileWarnings.join('；'),
        ...(preservedDeferredFocusItems.length > 0 ? { preservedDeferredFocusItems } : {}),
      };
    }

    return {
      ok: true,
      batchId: safeBatchId,
      restoredDb,
      restoredNotes,
      reconciledJournals,
      syncedFts,
      ...(preservedDeferredFocusItems.length > 0 ? { preservedDeferredFocusItems } : {}),
    };
  };

  const createPreOpHook = (): PreOpSnapshotHook => async (
    input: PreOpSnapshotHookInput,
  ): Promise<PreOpSnapshotResult> =>
    captureSnapshot({
      batchId: input.batchId,
      clientId: input.clientId,
    });

  return {
    getSnapshotsRootDir,
    getSnapshotDir,
    hasSnapshot,
    deleteSnapshot,
    captureSnapshot,
    computePostBatchWatermark,
    recordPostBatchWatermark,
    restoreSnapshot,
    createPreOpHook,
  };
};
