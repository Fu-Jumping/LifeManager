import fs from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type {
  BatchMutationEntry,
  BatchUndoRecord,
  BridgeScope,
  ExternalClientId,
  ExternalRiskLevel,
  FocusDeferralItem,
} from '../../src/shared/externalAgentTypes';
import { toUserFriendlyErrorMessage } from '../../src/shared/ai/userFacingCopy';
import type { DBData } from '../../src/types';
import {
  applyAgentUndoTokenToDraft,
  executeAgentUndoToken,
} from '../ai/tools/agentUndo';
import {
  NOTES_META_DIR,
  NOTES_META_FILE,
  readNotesMetaFromRoot,
  type NotesLibraryMeta,
} from '../shared/notesFsCore';
import {
  createAgentMemoryRepository,
  type AgentMemoryRepository,
} from '../storage/agentMemoryRepository';
import type { FtsIndexRepository } from '../storage/ftsIndexRepository';
import { atomicWriteFileSafe } from './atomicFile';
import type { PreOpSnapshotResult } from './bridgeContract';
import type { ExternalAuditStore } from './auditStore';
import {
  createFtsRepoResolver,
  type ExternalSnapshotService,
  type RestoreSnapshotOptions,
} from './snapshotService';

export interface BeginBatchInput {
  batchId: string;
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  summary: string;
  startedAt?: string;
  snapshotResult?: PreOpSnapshotResult | null;
}

export interface RecordBatchMutationInput {
  toolName: string;
  riskLevel: ExternalRiskLevel;
  summary: string;
  undoToken?: string;
  mutatedCollections?: readonly string[];
  affectedPaths?: readonly string[];
  executedAt?: string;
}

export interface BatchOperationOutcome {
  ok: boolean;
  batchId: string;
  record?: BatchUndoRecord;
  conflict?: boolean;
  preservedDeferredFocusItems?: FocusDeferralItem[];
  warnings?: string[];
  errorCode?: string;
  errorMessage?: string;
}

export interface BatchUndoManagerDeps {
  auditStore: ExternalAuditStore;
  snapshotService?: ExternalSnapshotService;
  mutateDB?: <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ) => Promise<T>;
  getDBData?: () => DBData;
  getNotesRoot?: () => Promise<string> | string;
  getJournalRoot?: () => Promise<string> | string;
  reconcileJournalMirror?: (
    root: string,
    journals: DBData['journals'],
  ) => Promise<unknown>;
  getSqliteDatabase?: () => Database.Database | null;
  getFtsRepo?: () => FtsIndexRepository | null;
  ftsRepo?: FtsIndexRepository | null;
  getMemoryRepo?: () => AgentMemoryRepository | null;
  memoryRepo?: AgentMemoryRepository | null;
  now?: () => string;
  onRestored?: (info: { batchId: string; mode: 'undo' | 'rollback' }) => Promise<void> | void;
}

export interface BatchUndoManager {
  beginBatch: (input: BeginBatchInput) => Promise<BatchOperationOutcome>;
  recordMutation: (
    batchId: string,
    entry: RecordBatchMutationInput,
  ) => Promise<BatchOperationOutcome>;
  commitBatch: (
    batchId: string,
    options?: {
      summary?: string;
      committedAt?: string;
      flushedDeferredFocusItems?: FocusDeferralItem[];
    },
  ) => Promise<BatchOperationOutcome>;
  undoBatch: (
    batchId: string,
    options?: RestoreSnapshotOptions,
  ) => Promise<BatchOperationOutcome>;
  rollbackBatch: (batchId: string) => Promise<BatchOperationOutcome>;
  getBatch: (batchId: string) => Promise<BatchUndoRecord | null>;
  listBatches: (limit?: number) => Promise<BatchUndoRecord[]>;
}

const parseUndoTokenDomain = (rawToken: string): string | null => {
  try {
    const parsed = JSON.parse(rawToken) as unknown;
    if (
      parsed
      && typeof parsed === 'object'
      && !Array.isArray(parsed)
      && typeof (parsed as Record<string, unknown>).kind === 'string'
      && typeof (parsed as Record<string, unknown>).domain === 'string'
    ) {
      return (parsed as Record<string, unknown>).domain as string;
    }
    return null;
  } catch {
    return null;
  }
};

const NOTE_TOKEN_PATH_KEYS = new Set([
  'relativePath',
  'notePath',
  'filePath',
  'oldPath',
  'newPath',
  'sourcePath',
  'targetPath',
  'trashPath',
  'backupPath',
]);

const SKIPPED_NOTE_BACKUP_NAMES = new Set(['.git', 'node_modules']);
const SAFE_NOTES_INTERNAL_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const extractInternalArtifactPathsFromNoteUndoToken = (rawToken: string): string[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawToken);
  } catch {
    return [];
  }
  const results: string[] = [];
  const visit = (value: unknown, depth: number): void => {
    if (depth > 6 || !value || typeof value !== 'object') {
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item, depth + 1);
      }
      return;
    }
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'trashId' && typeof entry === 'string') {
        const trimmed = entry.trim();
        if (SAFE_NOTES_INTERNAL_ID_RE.test(trimmed)) {
          results.push(path.posix.join(NOTES_META_DIR, 'trash', trimmed));
        }
      } else if (key === 'previousContentSnapshotId' && typeof entry === 'string') {
        const trimmed = entry.trim();
        if (SAFE_NOTES_INTERNAL_ID_RE.test(trimmed)) {
          results.push(path.posix.join(NOTES_META_DIR, 'undo-snapshots', `${trimmed}.md`));
        }
      } else if (entry && typeof entry === 'object') {
        visit(entry, depth + 1);
      }
    }
  };
  visit(parsed, 0);
  return results;
};

const isPathWithinDir = (targetPath: string, baseDir: string): boolean => {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  return (
    rel === ''
    || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  );
};

const normalizePathDedupKey = (targetPath: string): string => {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved;
};

export const extractPathsFromNoteUndoToken = (rawToken: string): string[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawToken);
  } catch {
    return [];
  }
  const results: string[] = [];
  const visit = (value: unknown, depth: number): void => {
    if (depth > 6 || !value || typeof value !== 'object') {
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item, depth + 1);
      }
      return;
    }
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (NOTE_TOKEN_PATH_KEYS.has(key) && typeof entry === 'string') {
        const trimmed = entry.trim();
        if (trimmed) {
          results.push(trimmed);
        }
      } else if (entry && typeof entry === 'object') {
        visit(entry, depth + 1);
      }
    }
  };
  visit(parsed, 0);
  return results;
};

const findDeepestExistingAncestor = async (targetPath: string): Promise<string | null> => {
  let cursor = path.resolve(targetPath);
  while (true) {
    try {
      await fs.lstat(cursor);
      return cursor;
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return null;
      }
      cursor = parent;
    }
  }
};

const resolveScopedNoteBackupPath = async (
  notesRoot: string,
  rawPath: string,
): Promise<string | null> => {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return null;
  }
  const resolvedRoot = path.resolve(notesRoot);
  const candidate = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(resolvedRoot, trimmed);
  const rel = path.relative(resolvedRoot, candidate);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return null;
  }
  try {
    const realRoot = await fs.realpath(resolvedRoot);
    const existingAncestor = await findDeepestExistingAncestor(candidate);
    if (existingAncestor) {
      const realAncestor = await fs.realpath(existingAncestor);
      if (!isPathWithinDir(realAncestor, realRoot)) {
        return null;
      }
    }
  } catch {
    // notesRoot may not exist yet on disk; lexical containment already verified above
  }
  return candidate;
};

interface ScopedNoteBackupEntry {
  path: string;
  existed: boolean;
  isDirectory?: boolean;
  content?: Buffer;
}

interface ScopedNotesBackup {
  notesRoot: string;
  entries: ScopedNoteBackupEntry[];
  trashDirExisted: boolean;
  existingTrashBuckets: string[];
}

const collectDirectoryFilesForBackup = async (
  dirPath: string,
  entriesByKey: Map<string, ScopedNoteBackupEntry>,
): Promise<void> => {
  let names: string[];
  try {
    names = await fs.readdir(dirPath);
  } catch {
    return;
  }
  for (const name of names) {
    if (SKIPPED_NOTE_BACKUP_NAMES.has(name)) {
      continue;
    }
    const childPath = path.join(dirPath, name);
    let stat;
    try {
      stat = await fs.lstat(childPath);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) {
      continue;
    }
    const dedupKey = normalizePathDedupKey(childPath);
    if (stat.isDirectory()) {
      if (!entriesByKey.has(dedupKey)) {
        entriesByKey.set(dedupKey, {
          path: childPath,
          existed: true,
          isDirectory: true,
        });
      }
      await collectDirectoryFilesForBackup(childPath, entriesByKey);
    } else if (stat.isFile()) {
      if (!entriesByKey.has(dedupKey)) {
        entriesByKey.set(dedupKey, {
          path: childPath,
          existed: true,
          isDirectory: false,
          content: await fs.readFile(childPath),
        });
      }
    }
  }
};

const captureScopedNotesBackup = async (
  notesRoot: string,
  noteEntries: readonly BatchMutationEntry[],
): Promise<ScopedNotesBackup> => {
  const resolvedRoot = path.resolve(notesRoot);
  const candidateRawPaths: string[] = [
    path.join(resolvedRoot, NOTES_META_DIR, NOTES_META_FILE),
  ];

  for (const entry of noteEntries) {
    if (Array.isArray(entry.affectedPaths)) {
      for (const affected of entry.affectedPaths) {
        if (typeof affected === 'string' && affected.trim()) {
          candidateRawPaths.push(affected);
        }
      }
    }
    if (entry.undoToken) {
      candidateRawPaths.push(...extractPathsFromNoteUndoToken(entry.undoToken));
      candidateRawPaths.push(...extractInternalArtifactPathsFromNoteUndoToken(entry.undoToken));
    }
  }

  const trashRootDir = path.join(resolvedRoot, NOTES_META_DIR, 'trash');
  let trashDirExisted = false;
  const existingTrashBuckets: string[] = [];
  try {
    const trashStat = await fs.lstat(trashRootDir);
    if (trashStat.isDirectory() && !trashStat.isSymbolicLink()) {
      trashDirExisted = true;
      const bucketNames = await fs.readdir(trashRootDir);
      for (const name of bucketNames) {
        if (SAFE_NOTES_INTERNAL_ID_RE.test(name)) {
          existingTrashBuckets.push(name);
        }
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw error;
    }
  }

  const entriesByKey = new Map<string, ScopedNoteBackupEntry>();
  for (const rawPath of candidateRawPaths) {
    const resolvedPath = await resolveScopedNoteBackupPath(resolvedRoot, rawPath);
    if (!resolvedPath) {
      continue;
    }
    const dedupKey = normalizePathDedupKey(resolvedPath);
    if (entriesByKey.has(dedupKey)) {
      continue;
    }

    let stat;
    try {
      stat = await fs.lstat(resolvedPath);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        entriesByKey.set(dedupKey, {
          path: resolvedPath,
          existed: false,
        });
        continue;
      }
      throw error;
    }

    if (stat.isSymbolicLink()) {
      continue;
    }
    if (stat.isDirectory()) {
      entriesByKey.set(dedupKey, {
        path: resolvedPath,
        existed: true,
        isDirectory: true,
      });
      await collectDirectoryFilesForBackup(resolvedPath, entriesByKey);
    } else if (stat.isFile()) {
      entriesByKey.set(dedupKey, {
        path: resolvedPath,
        existed: true,
        isDirectory: false,
        content: await fs.readFile(resolvedPath),
      });
    }
  }

  return {
    notesRoot: resolvedRoot,
    entries: [...entriesByKey.values()],
    trashDirExisted,
    existingTrashBuckets,
  };
};

const pruneEmptyParentDirs = async (startDir: string, stopRoot: string): Promise<void> => {
  let cursor = path.resolve(startDir);
  const resolvedStop = path.resolve(stopRoot);
  while (
    cursor !== resolvedStop
    && isPathWithinDir(cursor, resolvedStop)
  ) {
    try {
      const remaining = await fs.readdir(cursor);
      if (remaining.length > 0) {
        break;
      }
      await fs.rmdir(cursor);
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        break;
      }
      cursor = parent;
    } catch {
      break;
    }
  }
};

const collectMarkdownRelPathsInDir = async (
  notesRoot: string,
  dirPath: string,
  collected: Set<string>,
): Promise<void> => {
  let names: string[];
  try {
    names = await fs.readdir(dirPath);
  } catch {
    return;
  }
  for (const name of names) {
    if (SKIPPED_NOTE_BACKUP_NAMES.has(name) || name === NOTES_META_DIR) {
      continue;
    }
    const childPath = path.join(dirPath, name);
    let stat;
    try {
      stat = await fs.lstat(childPath);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) {
      continue;
    }
    if (stat.isDirectory()) {
      await collectMarkdownRelPathsInDir(notesRoot, childPath, collected);
    } else if (stat.isFile()) {
      const relPosix = path.relative(notesRoot, childPath).split(path.sep).join('/');
      if (
        relPosix
        && !relPosix.startsWith(`${NOTES_META_DIR}/`)
        && relPosix.toLowerCase().endsWith('.md')
      ) {
        collected.add(relPosix);
      }
    }
  }
};

const escapeLikePrefix = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');

const restoreScopedNotesBackup = async (
  backup: ScopedNotesBackup,
  ftsRepo: FtsIndexRepository | null,
  sqliteDb?: Database.Database | null,
): Promise<void> => {
  const removedMdPaths = new Set<string>();
  const removedRelPrefixes: string[] = [];

  for (const item of backup.entries) {
    if (!item.existed) {
      const relPosix = path.relative(backup.notesRoot, item.path).split(path.sep).join('/');
      if (relPosix && !relPosix.startsWith(`${NOTES_META_DIR}/`)) {
        if (relPosix.toLowerCase().endsWith('.md')) {
          removedMdPaths.add(relPosix);
        }
        try {
          const stat = await fs.lstat(item.path);
          if (stat.isDirectory() && !stat.isSymbolicLink()) {
            removedRelPrefixes.push(relPosix);
            await collectMarkdownRelPathsInDir(backup.notesRoot, item.path, removedMdPaths);
          }
        } catch {
          // Directory/file may already be absent on disk; still purge prefix from FTS if available
          removedRelPrefixes.push(relPosix);
        }
      }
      await fs.rm(item.path, { recursive: true, force: true });
      await pruneEmptyParentDirs(path.dirname(item.path), backup.notesRoot);
    }
  }

  // 删除本次撤销流程中新生成的回收桶，避免残留未跟踪的 trash 目录。
  const trashRootDir = path.join(backup.notesRoot, NOTES_META_DIR, 'trash');
  const existingBucketSet = new Set(backup.existingTrashBuckets);
  try {
    const trashStat = await fs.lstat(trashRootDir);
    if (trashStat.isDirectory() && !trashStat.isSymbolicLink()) {
      const currentBuckets = await fs.readdir(trashRootDir);
      for (const bucketName of currentBuckets) {
        if (!existingBucketSet.has(bucketName)) {
          const bucketPath = path.join(trashRootDir, bucketName);
          if (isPathWithinDir(bucketPath, trashRootDir)) {
            await fs.rm(bucketPath, { recursive: true, force: true });
          }
        }
      }
      if (!backup.trashDirExisted) {
        await pruneEmptyParentDirs(trashRootDir, backup.notesRoot);
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw error;
    }
  }

  for (const item of backup.entries) {
    if (item.existed && item.isDirectory) {
      await fs.mkdir(item.path, { recursive: true });
    }
  }

  for (const item of backup.entries) {
    if (item.existed && !item.isDirectory && item.content !== undefined) {
      await fs.mkdir(path.dirname(item.path), { recursive: true });
      await atomicWriteFileSafe(item.path, item.content);
    }
  }

  if (ftsRepo) {
    try {
      if (sqliteDb && sqliteDb.open && sqliteTableExists(sqliteDb, 'fts_notes')) {
        for (const prefix of removedRelPrefixes) {
          const likePattern = `${escapeLikePrefix(prefix)}/%`;
          const rows = sqliteDb
            .prepare(
              `SELECT note_path FROM "fts_notes" WHERE note_path = ? OR note_path LIKE ? ESCAPE '\\'`,
            )
            .all(prefix, likePattern) as Array<{ note_path: string }>;
          for (const row of rows) {
            if (typeof row.note_path === 'string' && row.note_path) {
              removedMdPaths.add(row.note_path);
            }
          }
        }
      }

      for (const relPath of removedMdPaths) {
        ftsRepo.removeNoteIndex(relPath);
      }

      const meta: NotesLibraryMeta = await readNotesMetaFromRoot(backup.notesRoot).catch(
        (): NotesLibraryMeta => ({
          version: 1,
          docs: {},
        }),
      );
      for (const item of backup.entries) {
        const relPosix = path.relative(backup.notesRoot, item.path).split(path.sep).join('/');
        if (
          !relPosix
          || relPosix.startsWith(`${NOTES_META_DIR}/`)
          || !relPosix.toLowerCase().endsWith('.md')
        ) {
          continue;
        }
        if (item.existed && !item.isDirectory && item.content !== undefined) {
          const baseName = path.posix.basename(relPosix);
          const title = baseName.toLowerCase().endsWith('.md')
            ? baseName.slice(0, -3)
            : baseName;
          const metaEntry = meta.docs[relPosix] ?? meta.docs[relPosix.replace(/\//g, path.sep)];
          ftsRepo.upsertNoteIndex({
            notePath: relPosix,
            title,
            content: item.content.toString('utf-8'),
            tags: metaEntry?.tags ?? [],
          });
        }
      }
    } catch {
      // Keep disk rollback intact even if FTS refresh fails
    }
  }
};

const MEMORY_BACKUP_TABLES_INSERT_ORDER = [
  'memory_items',
  'memory_provenance',
  'memory_audit_log',
] as const;

const MEMORY_BACKUP_TABLES_DELETE_ORDER = [
  'memory_provenance',
  'memory_audit_log',
  'memory_items',
] as const;

const EXTERNAL_CONTENT_FTS_RE =
  /\bcontent\s*=\s*(?!['"]\s*['"])(?:['"][^'"]+['"]|[A-Za-z_][A-Za-z0-9_]*)/i;
const CONTENTLESS_FTS_RE = /\bcontent\s*=\s*['"]\s*['"]/i;

const sqliteTableExists = (db: Database.Database, tableName: string): boolean => {
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName) as { cnt: number } | undefined;
  return (row?.cnt ?? 0) > 0;
};

const getSqliteTableSql = (db: Database.Database, tableName: string): string | null => {
  const row = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName) as { sql: string | null } | undefined;
  return typeof row?.sql === 'string' ? row.sql : null;
};

interface ScopedMemoryBackup {
  tables: Map<string, Array<Record<string, unknown>>>;
  hasFtsTable: boolean;
  isExternalContentFts: boolean;
  ftsRows: Array<Record<string, unknown>> | null;
}

const captureMemoryTablesBackup = (sqliteDb: Database.Database): ScopedMemoryBackup => {
  const tables = new Map<string, Array<Record<string, unknown>>>();
  for (const table of MEMORY_BACKUP_TABLES_INSERT_ORDER) {
    if (!sqliteTableExists(sqliteDb, table)) {
      continue;
    }
    const rows = sqliteDb
      .prepare(`SELECT * FROM "${table}"`)
      .all() as Array<Record<string, unknown>>;
    tables.set(table, rows);
  }

  const hasFtsTable = sqliteTableExists(sqliteDb, 'memory_items_fts');
  let isExternalContentFts = false;
  let ftsRows: Array<Record<string, unknown>> | null = null;
  if (hasFtsTable) {
    const ftsSql = getSqliteTableSql(sqliteDb, 'memory_items_fts') ?? '';
    isExternalContentFts = EXTERNAL_CONTENT_FTS_RE.test(ftsSql);
    if (!isExternalContentFts && !CONTENTLESS_FTS_RE.test(ftsSql)) {
      ftsRows = sqliteDb
        .prepare('SELECT * FROM "memory_items_fts"')
        .all() as Array<Record<string, unknown>>;
    }
  }

  return {
    tables,
    hasFtsTable,
    isExternalContentFts,
    ftsRows,
  };
};

const restoreMemoryTablesBackup = (
  sqliteDb: Database.Database,
  backup: ScopedMemoryBackup,
): void => {
  const prevForeignKeys = Boolean(sqliteDb.pragma('foreign_keys', { simple: true }));
  const restoreTx = sqliteDb.transaction(() => {
    for (const table of MEMORY_BACKUP_TABLES_DELETE_ORDER) {
      if (backup.tables.has(table) && sqliteTableExists(sqliteDb, table)) {
        sqliteDb.prepare(`DELETE FROM "${table}"`).run();
      }
    }

    for (const table of MEMORY_BACKUP_TABLES_INSERT_ORDER) {
      const rows = backup.tables.get(table);
      if (!rows || rows.length === 0 || !sqliteTableExists(sqliteDb, table)) {
        continue;
      }
      const cols = Object.keys(rows[0]!);
      if (cols.length === 0) {
        continue;
      }
      const quotedCols = cols.map((col) => `"${col}"`).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      const insertStmt = sqliteDb.prepare(
        `INSERT INTO "${table}" (${quotedCols}) VALUES (${placeholders})`,
      );
      for (const row of rows) {
        insertStmt.run(...cols.map((col) => row[col]));
      }
    }

    if (backup.hasFtsTable && sqliteTableExists(sqliteDb, 'memory_items_fts')) {
      if (backup.isExternalContentFts) {
        sqliteDb.prepare(`INSERT INTO "memory_items_fts"("memory_items_fts") VALUES('rebuild')`).run();
      } else if (backup.ftsRows !== null) {
        sqliteDb.prepare('DELETE FROM "memory_items_fts"').run();
        if (backup.ftsRows.length > 0) {
          const cols = Object.keys(backup.ftsRows[0]!);
          if (cols.length > 0) {
            const quotedCols = cols.map((col) => `"${col}"`).join(', ');
            const placeholders = cols.map(() => '?').join(', ');
            const insertFts = sqliteDb.prepare(
              `INSERT INTO "memory_items_fts" (${quotedCols}) VALUES (${placeholders})`,
            );
            for (const row of backup.ftsRows) {
              insertFts.run(...cols.map((col) => row[col]));
            }
          }
        }
      }
    }
  });

  sqliteDb.pragma('foreign_keys = OFF');
  try {
    restoreTx();
  } finally {
    sqliteDb.pragma(`foreign_keys = ${prevForeignKeys ? 'ON' : 'OFF'}`);
  }
};

const createMemoryRepoResolver = (
  deps: Pick<BatchUndoManagerDeps, 'getMemoryRepo' | 'memoryRepo' | 'getSqliteDatabase'>,
): (() => AgentMemoryRepository | null) => {
  const initialSqliteDb = deps.memoryRepo ? (deps.getSqliteDatabase?.() ?? null) : null;
  let cachedSqliteDb: Database.Database | null = null;
  let cachedMemoryRepo: AgentMemoryRepository | null = null;

  return () => {
    if (deps.getMemoryRepo) {
      return deps.getMemoryRepo();
    }

    if (deps.getSqliteDatabase) {
      const liveSqlite = deps.getSqliteDatabase() ?? null;
      if (!liveSqlite || !liveSqlite.open) {
        cachedSqliteDb = null;
        cachedMemoryRepo = null;
        return null;
      }

      if (deps.memoryRepo && liveSqlite === initialSqliteDb) {
        return deps.memoryRepo;
      }

      if (cachedSqliteDb !== liveSqlite || !cachedMemoryRepo) {
        cachedSqliteDb = liveSqlite;
        cachedMemoryRepo = createAgentMemoryRepository(liveSqlite);
      }
      return cachedMemoryRepo;
    }

    return deps.memoryRepo ?? null;
  };
};

const mergeUniqueStrings = (
  existing: readonly string[],
  additions?: readonly string[],
): string[] => {
  if (!additions || additions.length === 0) {
    return [...existing];
  }
  const set = new Set(existing);
  for (const item of additions) {
    const trimmed = item.trim();
    if (trimmed) {
      set.add(trimmed);
    }
  }
  return [...set];
};

const computeBatchUndoAvailable = (
  hasFullSnapshot: boolean,
  entries: readonly BatchMutationEntry[],
): boolean =>
  hasFullSnapshot || (entries.length > 0 && entries.every((entry) => Boolean(entry.undoToken)));

const stripUndoTokensFromEntries = (
  entries: readonly BatchMutationEntry[],
): BatchMutationEntry[] =>
  entries.map(({ undoToken: _ignoredUndoToken, ...rest }) => rest);

export const createBatchUndoManager = (
  deps: BatchUndoManagerDeps,
): BatchUndoManager => {
  const now = deps.now ?? (() => new Date().toISOString());
  const resolveFtsRepo = createFtsRepoResolver(deps);
  const resolveMemoryRepo = createMemoryRepoResolver(deps);

  const reconcileBatchSnapshotState = async (
    record: BatchUndoRecord,
  ): Promise<BatchUndoRecord> => {
    if (
      !deps.snapshotService
      || !record.hasFullSnapshot
      || record.status === 'undone'
      || record.status === 'rolled_back'
    ) {
      return record;
    }
    const snapshotExists = await deps.snapshotService.hasSnapshot(record.batchId);
    if (snapshotExists) {
      return record;
    }
    if (deps.auditStore.updateBatchRecord) {
      const updated = await deps.auditStore.updateBatchRecord(record.batchId, (current) => {
        if (
          !current
          || current.status === 'undone'
          || current.status === 'rolled_back'
          || !current.hasFullSnapshot
        ) {
          return current;
        }
        return {
          ...current,
          hasFullSnapshot: false,
          undoAvailable: computeBatchUndoAvailable(false, current.entries),
        };
      });
      return updated ?? record;
    }
    const nextUndoAvailable = computeBatchUndoAvailable(false, record.entries);
    return deps.auditStore.upsertBatchRecord({
      ...record,
      hasFullSnapshot: false,
      undoAvailable: nextUndoAvailable,
    });
  };

  const beginBatch = async (
    input: BeginBatchInput,
  ): Promise<BatchOperationOutcome> => {
    const existing = await deps.auditStore.getBatchRecord(input.batchId);
    if (existing) {
      return {
        ok: false,
        batchId: input.batchId,
        errorCode: 'BATCH_ALREADY_EXISTS',
        errorMessage: `批次 ${input.batchId} 已存在`,
      };
    }

    const startedAt = input.startedAt ?? now();
    let snapshotResult: PreOpSnapshotResult | null = input.snapshotResult ?? null;
    if (!snapshotResult && deps.snapshotService) {
      snapshotResult = await deps.snapshotService.captureSnapshot({
        batchId: input.batchId,
        clientId: input.clientId,
        capturedAt: startedAt,
      });
    }

    const hasFullSnapshot = Boolean(snapshotResult?.hasFullSnapshot);
    const record: BatchUndoRecord = {
      batchId: input.batchId,
      clientId: input.clientId,
      scope: input.scope,
      status: 'open',
      startedAt,
      committedAt: null,
      undoneAt: null,
      summary: input.summary,
      snapshotDir: snapshotResult?.snapshotDir ?? null,
      hasFullSnapshot,
      entries: [],
      affectedCollections: [],
      affectedPaths: [],
      undoAvailable: hasFullSnapshot,
    };

    const saved = await deps.auditStore.upsertBatchRecord(record);
    return {
      ok: true,
      batchId: input.batchId,
      record: saved,
    };
  };

  const recordMutation = async (
    batchId: string,
    input: RecordBatchMutationInput,
  ): Promise<BatchOperationOutcome> => {
    const buildMutationRecord = (current: BatchUndoRecord): BatchUndoRecord => {
      const nextEntry: BatchMutationEntry = {
        seq: current.entries.length + 1,
        toolName: input.toolName,
        riskLevel: input.riskLevel,
        summary: input.summary,
        ...(input.undoToken ? { undoToken: input.undoToken } : {}),
        ...(input.mutatedCollections
          ? { mutatedCollections: [...input.mutatedCollections] }
          : {}),
        ...(input.affectedPaths ? { affectedPaths: [...input.affectedPaths] } : {}),
        executedAt: input.executedAt ?? now(),
      };
      const nextEntries = [...current.entries, nextEntry];
      return {
        ...current,
        entries: nextEntries,
        affectedCollections: mergeUniqueStrings(
          current.affectedCollections,
          input.mutatedCollections,
        ),
        affectedPaths: mergeUniqueStrings(
          current.affectedPaths,
          input.affectedPaths,
        ),
        undoAvailable: computeBatchUndoAvailable(current.hasFullSnapshot, nextEntries),
      };
    };

    if (deps.auditStore.updateBatchRecord) {
      let failure: BatchOperationOutcome | null = null;
      const updated = await deps.auditStore.updateBatchRecord(batchId, (current) => {
        if (!current) {
          failure = {
            ok: false,
            batchId,
            errorCode: 'BATCH_NOT_FOUND',
            errorMessage: `未找到批次 ${batchId}`,
          };
          return null;
        }
        if (current.status !== 'open') {
          failure = {
            ok: false,
            batchId,
            errorCode: 'BATCH_NOT_OPEN',
            errorMessage: `批次 ${batchId} 当前状态为 ${current.status}，无法继续登记变更`,
          };
          return current;
        }
        return buildMutationRecord(current);
      });
      if (failure) {
        return failure;
      }
      if (!updated) {
        return {
          ok: false,
          batchId,
          errorCode: 'BATCH_NOT_FOUND',
          errorMessage: `未找到批次 ${batchId}`,
        };
      }
      return {
        ok: true,
        batchId,
        record: updated,
      };
    }

    const record = await deps.auditStore.getBatchRecord(batchId);
    if (!record) {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_NOT_FOUND',
        errorMessage: `未找到批次 ${batchId}`,
      };
    }
    if (record.status !== 'open') {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_NOT_OPEN',
        errorMessage: `批次 ${batchId} 当前状态为 ${record.status}，无法继续登记变更`,
      };
    }

    const updated = await deps.auditStore.upsertBatchRecord(buildMutationRecord(record));
    return {
      ok: true,
      batchId,
      record: updated,
    };
  };

  const commitBatch = async (
    batchId: string,
    options?: {
      summary?: string;
      committedAt?: string;
      flushedDeferredFocusItems?: FocusDeferralItem[];
    },
  ): Promise<BatchOperationOutcome> => {
    const record = await deps.auditStore.getBatchRecord(batchId);
    if (!record) {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_NOT_FOUND',
        errorMessage: `未找到批次 ${batchId}`,
      };
    }
    if (record.status !== 'open') {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_NOT_OPEN',
        errorMessage: `批次 ${batchId} 状态为 ${record.status}，无法提交`,
      };
    }

    if (deps.snapshotService?.recordPostBatchWatermark) {
      if (options?.flushedDeferredFocusItems && options.flushedDeferredFocusItems.length > 0) {
        await deps.snapshotService.recordPostBatchWatermark(batchId, {
          flushedDeferredFocusItems: options.flushedDeferredFocusItems,
        });
      } else {
        await deps.snapshotService.recordPostBatchWatermark(batchId);
      }
    }

    const committedAt = options?.committedAt ?? now();
    const undoAvailable = computeBatchUndoAvailable(record.hasFullSnapshot, record.entries);

    const updated = await deps.auditStore.markBatchStatus(batchId, 'committed', {
      committedAt,
      summary: options?.summary ?? record.summary,
      undoAvailable,
    });

    return {
      ok: true,
      batchId,
      record: updated ?? undefined,
    };
  };

  const revertBatch = async (
    batchId: string,
    mode: 'undo' | 'rollback',
    options?: RestoreSnapshotOptions,
  ): Promise<BatchOperationOutcome> => {
    const record = await deps.auditStore.getBatchRecord(batchId);
    if (!record) {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_NOT_FOUND',
        errorMessage: `未找到可撤销的批次 ${batchId}`,
      };
    }
    if (record.status === 'undone' || record.status === 'rolled_back') {
      return {
        ok: false,
        batchId,
        errorCode: 'BATCH_ALREADY_UNDONE',
        errorMessage: `批次 ${batchId} 已经撤销或回滚，不能重复执行`,
      };
    }

    const hasSnapshotFile =
      deps.snapshotService ? await deps.snapshotService.hasSnapshot(batchId) : false;

    let preservedDeferredFocusItems: FocusDeferralItem[] | undefined;
    if (hasSnapshotFile && deps.snapshotService) {
      const restoreOptions: RestoreSnapshotOptions | undefined =
        mode === 'rollback'
          ? { force: true, allowDuringFocusLock: true }
          : options;
      const restoreRes = restoreOptions
        ? await deps.snapshotService.restoreSnapshot(batchId, restoreOptions)
        : await deps.snapshotService.restoreSnapshot(batchId);
      if (restoreRes.preservedDeferredFocusItems && restoreRes.preservedDeferredFocusItems.length > 0) {
        preservedDeferredFocusItems = restoreRes.preservedDeferredFocusItems;
      }
      if (!restoreRes.ok) {
        if (restoreRes.errorCode === 'JOURNAL_RECONCILE_FAILED') {
          // 主快照已恢复完成，仅派生日记镜像同步失败：必须先标记为已撤销防止重复撤销（LM-039）。
          const nextStatusAfterSnapshotWarn: BatchUndoRecord['status'] =
            mode === 'rollback' ? 'rolled_back' : 'undone';
          const updatedAfterSnapshotWarn = await deps.auditStore.markBatchStatus(
            batchId,
            nextStatusAfterSnapshotWarn,
            {
              undoneAt: now(),
              undoAvailable: false,
              entries: stripUndoTokensFromEntries(record.entries),
            },
          );
          await deps.onRestored?.({ batchId, mode });
          return {
            ok: false,
            batchId,
            record: updatedAfterSnapshotWarn ?? undefined,
            ...(restoreRes.warnings ? { warnings: restoreRes.warnings } : {}),
            errorCode: 'JOURNAL_RECONCILE_FAILED',
            errorMessage: restoreRes.errorMessage ?? '日记镜像目录同步失败',
            ...(preservedDeferredFocusItems && preservedDeferredFocusItems.length > 0
              ? { preservedDeferredFocusItems }
              : {}),
          };
        }
        return {
          ok: false,
          batchId,
          ...(restoreRes.conflict ? { conflict: true } : {}),
          errorCode: restoreRes.errorCode ?? 'SNAPSHOT_RESTORE_FAILED',
          errorMessage: restoreRes.errorMessage ?? '从操作前快照恢复失败',
        };
      }
    } else if (record.entries.length > 0) {
      const missingTokenEntry = record.entries.find((entry) => !entry.undoToken);
      const entriesWithTokens = [...record.entries]
        .reverse()
        .filter((entry) => Boolean(entry.undoToken));

      if (missingTokenEntry || entriesWithTokens.length === 0) {
        return {
          ok: false,
          batchId,
          errorCode: 'UNDO_UNAVAILABLE',
          errorMessage: missingTokenEntry
            ? `批次 ${batchId} 快照已过期且包含不支持单独令牌撤销的操作（${missingTokenEntry.toolName}），无法自动还原`
            : `批次 ${batchId} 缺少操作前快照或撤销令牌，无法自动还原`,
        };
      }

      const memoryRepo = resolveMemoryRepo();
      const ftsRepo = resolveFtsRepo();

      for (const entry of entriesWithTokens) {
        const domain = parseUndoTokenDomain(entry.undoToken!);
        if (!domain) {
          return {
            ok: false,
            batchId,
            errorCode: 'TOKEN_UNDO_FAILED',
            errorMessage: `批次 ${batchId} 包含格式无效的撤销令牌（${entry.toolName}），无法自动还原`,
          };
        }
        if (domain === 'memoryItems' && !memoryRepo) {
          return {
            ok: false,
            batchId,
            errorCode: 'UNDO_UNAVAILABLE',
            errorMessage: `批次 ${batchId} 包含记忆撤销操作（${entry.toolName}），但记忆仓库当前不可用`,
          };
        }
        if (domain === 'notes' && !deps.getNotesRoot) {
          return {
            ok: false,
            batchId,
            errorCode: 'UNDO_UNAVAILABLE',
            errorMessage: `批次 ${batchId} 包含笔记撤销操作（${entry.toolName}），但笔记根目录当前不可用`,
          };
        }
        if (domain !== 'memoryItems' && domain !== 'notes' && !deps.mutateDB) {
          return {
            ok: false,
            batchId,
            errorCode: 'UNDO_UNAVAILABLE',
            errorMessage: `批次 ${batchId} 包含数据库撤销操作（${entry.toolName}），但数据库写入器当前不可用`,
          };
        }
      }

      const safeMutateDB: NonNullable<BatchUndoManagerDeps['mutateDB']> =
        deps.mutateDB
        ?? (async () => {
          throw new Error('数据库写入器当前不可用，无法执行撤销');
        });

      const effectiveForce = mode === 'rollback' ? true : Boolean(options?.force);
      const dbEntries = entriesWithTokens.filter((entry) => {
        const domain = parseUndoTokenDomain(entry.undoToken!);
        return domain !== 'memoryItems' && domain !== 'notes';
      });
      const nonDbEntries = entriesWithTokens.filter((entry) => {
        const domain = parseUndoTokenDomain(entry.undoToken!);
        return domain === 'memoryItems' || domain === 'notes';
      });

      const noteEntries = nonDbEntries.filter(
        (entry) => parseUndoTokenDomain(entry.undoToken!) === 'notes',
      );
      const memoryEntries = nonDbEntries.filter(
        (entry) => parseUndoTokenDomain(entry.undoToken!) === 'memoryItems',
      );

      // 1. 若存在 getDBData + mutateDB，先在内存副本上做只读预演校验指纹；
      // 预演副本用完即弃，绝不跨异步 I/O 缓存并在第 4 步整表覆写主库（LM-003）。
      if (dbEntries.length > 0 && deps.getDBData && deps.mutateDB) {
        const preflightDraft = structuredClone(deps.getDBData());
        const preflightNowIso = now();
        for (const entry of dbEntries) {
          let undoRes: ReturnType<typeof applyAgentUndoTokenToDraft>;
          try {
            undoRes = applyAgentUndoTokenToDraft(
              preflightDraft,
              entry.undoToken!,
              preflightNowIso,
              entry.summary,
              { force: effectiveForce },
            );
          } catch (error) {
            const message = toUserFriendlyErrorMessage(error, '数据库撤销预演失败，请稍后重试');
            return {
              ok: false,
              batchId,
              errorCode: 'TOKEN_UNDO_FAILED',
              errorMessage: `批次 ${batchId} 数据库撤销预演异常：${message}`,
            };
          }
          if (!undoRes.ok) {
            return {
              ok: false,
              batchId,
              ...(undoRes.conflict ? { conflict: true } : {}),
              errorCode: undoRes.conflict ? 'POST_BATCH_CONFLICT' : 'TOKEN_UNDO_FAILED',
              errorMessage: undoRes.conflictMessage ?? undoRes.message,
            };
          }
        }
      }

      // 2. 在执行 nonDbEntries 前，先采集 notes 与 memory_* 的作用域备份，以便后续失败时完整回滚。
      let notesBackup: ScopedNotesBackup | null = null;
      let memoryBackup: ScopedMemoryBackup | null = null;
      const liveSqlite = deps.getSqliteDatabase?.() ?? null;
      try {
        if (noteEntries.length > 0 && deps.getNotesRoot) {
          const notesRoot = await deps.getNotesRoot();
          notesBackup = await captureScopedNotesBackup(notesRoot, noteEntries);
        }
        if (memoryEntries.length > 0 && liveSqlite && liveSqlite.open) {
          memoryBackup = captureMemoryTablesBackup(liveSqlite);
        }
      } catch (error) {
        const message = toUserFriendlyErrorMessage(error, '备份读取失败，请稍后重试');
        return {
          ok: false,
          batchId,
          errorCode: 'TOKEN_UNDO_FAILED',
          errorMessage: `采集撤销前局部备份失败：${message}`,
        };
      }

      let notesTouched = false;
      let memorySucceededCount = 0;
      let memoryThrew = false;

      const compensateNonDbChanges = async (): Promise<string[]> => {
        const compensationWarnings: string[] = [];
        if (notesBackup && notesTouched) {
          try {
            await restoreScopedNotesBackup(notesBackup, ftsRepo, liveSqlite);
          } catch (err) {
            const msg = toUserFriendlyErrorMessage(err, '笔记恢复失败');
            console.error('[batchUndoManager] Failed to restore scoped notes backup:', err);
            compensationWarnings.push(`笔记局部回滚失败（${msg}）`);
          }
        }
        if (memoryEntries.length > 0 && (memorySucceededCount > 0 || memoryThrew)) {
          if (memoryBackup && liveSqlite && liveSqlite.open) {
            try {
              restoreMemoryTablesBackup(liveSqlite, memoryBackup);
            } catch (err) {
              const msg = toUserFriendlyErrorMessage(err, '记忆表恢复失败');
              console.error('[batchUndoManager] Failed to restore memory tables backup:', err);
              compensationWarnings.push(`记忆表回滚失败（${msg}）`);
            }
          } else {
            compensationWarnings.push(
              '当前缺少可用 SQLite 连接，已执行的记忆撤销未能自动回滚，请手动核对记忆记录',
            );
          }
        }
        return compensationWarnings;
      };

      const reconcileWarnings: string[] = [];
      let anyDbCommitted = false;
      try {
        // 3. 无论是否存在 getDBData，都先执行 nonDbEntries（notes / memoryItems），再提交 dbEntries。
        for (const entry of nonDbEntries) {
          const domain = parseUndoTokenDomain(entry.undoToken!);
          if (domain === 'notes') {
            notesTouched = true;
          }
          let undoRes: Awaited<ReturnType<typeof executeAgentUndoToken>>;
          try {
            undoRes = await executeAgentUndoToken(
              {
                undoToken: entry.undoToken!,
                summary: entry.summary,
                force: effectiveForce,
              },
              {
                mutateDB: safeMutateDB,
                memoryRepo,
                getNotesRoot: deps.getNotesRoot,
                ftsRepo,
                now,
              },
            );
          } catch (error) {
            if (domain === 'memoryItems') {
              memoryThrew = true;
            }
            const baseMsg = toUserFriendlyErrorMessage(error, '撤销执行失败，请稍后重试');
            const compWarnings = await compensateNonDbChanges();
            const combinedMessage = compWarnings.length > 0
              ? `${baseMsg}；${compWarnings.join('；')}`
              : baseMsg;
            return {
              ok: false,
              batchId,
              ...(compWarnings.length > 0 ? { warnings: compWarnings } : {}),
              errorCode: 'TOKEN_UNDO_FAILED',
              errorMessage: combinedMessage,
            };
          }

          if (!undoRes.ok) {
            const compWarnings = await compensateNonDbChanges();
            const combinedMessage = compWarnings.length > 0
              ? `${undoRes.message}；${compWarnings.join('；')}`
              : undoRes.message;
            return {
              ok: false,
              batchId,
              ...(undoRes.conflict ? { conflict: true } : {}),
              ...(compWarnings.length > 0 ? { warnings: compWarnings } : {}),
              errorCode: undoRes.conflict ? 'POST_BATCH_CONFLICT' : 'TOKEN_UNDO_FAILED',
              errorMessage: combinedMessage,
            };
          }

          if (domain === 'memoryItems') {
            memorySucceededCount += 1;
          }
        }

        // 4. 所有 nonDbEntries 成功后再在单次写锁内针对实时 draft 原子重放全部 dbEntries，
        // 避免跨异步 I/O 的过期整表副本覆盖并发新写入（LM-003）。
        if (dbEntries.length > 0) {
          class BatchDbReplayAbortError extends Error {
            readonly conflict: boolean;
            constructor(message: string, conflict: boolean) {
              super(message);
              this.name = 'BatchDbReplayAbortError';
              this.conflict = conflict;
            }
          }
          const replayNowIso = now();
          try {
            await safeMutateDB((draft) => {
              const changedKeySet = new Set<keyof DBData>();
              for (const entry of dbEntries) {
                const undoRes = applyAgentUndoTokenToDraft(
                  draft,
                  entry.undoToken!,
                  replayNowIso,
                  entry.summary,
                  { force: effectiveForce },
                );
                if (!undoRes.ok) {
                  throw new BatchDbReplayAbortError(
                    undoRes.conflictMessage ?? undoRes.message,
                    Boolean(undoRes.conflict),
                  );
                }
                for (const key of undoRes.changedKeys) {
                  changedKeySet.add(key);
                }
              }
              return {
                changedKeys: Array.from(changedKeySet),
                result: undefined,
              };
            });
            anyDbCommitted = true;
          } catch (error) {
            const isConflictAbort = error instanceof BatchDbReplayAbortError && error.conflict;
            const baseMsg = error instanceof BatchDbReplayAbortError
              ? error.message
              : toUserFriendlyErrorMessage(error, '数据库撤销失败，请稍后重试');
            const compWarnings = await compensateNonDbChanges();
            const combinedMessage = compWarnings.length > 0
              ? `${baseMsg}；${compWarnings.join('；')}`
              : baseMsg;
            return {
              ok: false,
              batchId,
              ...(isConflictAbort ? { conflict: true } : {}),
              ...(compWarnings.length > 0 ? { warnings: compWarnings } : {}),
              errorCode: isConflictAbort ? 'POST_BATCH_CONFLICT' : 'TOKEN_UNDO_FAILED',
              errorMessage: combinedMessage,
            };
          }
        }
      } finally {
        const dbData = anyDbCommitted ? deps.getDBData?.() : undefined;
        if (dbData) {
          try {
            resolveFtsRepo()?.syncRecordsFromSnapshot(dbData);
          } catch {
            // Keep original error if any
          }
          if (deps.getJournalRoot && deps.reconcileJournalMirror) {
            try {
              const journalRoot = path.resolve(await deps.getJournalRoot());
              await deps.reconcileJournalMirror(journalRoot, dbData.journals ?? {});
            } catch (error) {
              console.error('[batchUndoManager] Failed to reconcile journal mirror after undo:', error);
              const message = toUserFriendlyErrorMessage(error, '日记镜像同步未完成');
              reconcileWarnings.push(
                `数据库与外部变更已回退，但日记镜像目录同步失败（${message}）；请检查日记库目录或稍后手动同步`,
              );
            }
          }
        }
      }

      if (reconcileWarnings.length > 0) {
        // 主数据库/笔记/记忆已撤销完成，仅派生日记镜像同步失败：必须先标记为已撤销防止重复撤销（LM-039）。
        const nextStatusAfterReconcileWarn: BatchUndoRecord['status'] =
          mode === 'rollback' ? 'rolled_back' : 'undone';
        const updatedAfterWarn = await deps.auditStore.markBatchStatus(
          batchId,
          nextStatusAfterReconcileWarn,
          {
            undoneAt: now(),
            undoAvailable: false,
            entries: stripUndoTokensFromEntries(record.entries),
          },
        );
        await deps.onRestored?.({ batchId, mode });
        return {
          ok: false,
          batchId,
          record: updatedAfterWarn ?? undefined,
          warnings: reconcileWarnings,
          errorCode: 'JOURNAL_RECONCILE_FAILED',
          errorMessage: reconcileWarnings.join('；'),
        };
      }
    }

    const nextStatus: BatchUndoRecord['status'] =
      mode === 'rollback' ? 'rolled_back' : 'undone';
    const updated = await deps.auditStore.markBatchStatus(batchId, nextStatus, {
      undoneAt: now(),
      undoAvailable: false,
      entries: stripUndoTokensFromEntries(record.entries),
    });

    await deps.onRestored?.({ batchId, mode });

    return {
      ok: true,
      batchId,
      record: updated ?? undefined,
      ...(preservedDeferredFocusItems && preservedDeferredFocusItems.length > 0
        ? { preservedDeferredFocusItems }
        : {}),
    };
  };

  const undoBatch = (batchId: string, options?: RestoreSnapshotOptions) =>
    revertBatch(batchId, 'undo', options);
  const rollbackBatch = (batchId: string) => revertBatch(batchId, 'rollback');

  const getBatch = async (batchId: string): Promise<BatchUndoRecord | null> => {
    const record = await deps.auditStore.getBatchRecord(batchId);
    if (!record) return null;
    return reconcileBatchSnapshotState(record);
  };
  const listBatches = async (limit?: number): Promise<BatchUndoRecord[]> => {
    const records = await deps.auditStore.listBatchRecords(limit);
    const reconciled: BatchUndoRecord[] = [];
    for (const record of records) {
      reconciled.push(await reconcileBatchSnapshotState(record));
    }
    return reconciled;
  };

  return {
    beginBatch,
    recordMutation,
    commitBatch,
    undoBatch,
    rollbackBatch,
    getBatch,
    listBatches,
  };
};
