import type { DBData } from '@desktop-core/types/index';
import type { MobileSqlDriver } from './sqliteDriver';

/** 当前移动端 SQLite schema 版本（与桌面端 SQLite v2 对齐）。 */
export const SCHEMA_VERSION = 2;

export const SCHEMA_VERSION_META_KEY = 'schema_version';

const SQLITE_SCHEMA_VERSION_TOO_NEW_CODE = 'SQLITE_SCHEMA_VERSION_TOO_NEW';

export class SqliteSchemaVersionTooNewError extends Error {
  readonly code = SQLITE_SCHEMA_VERSION_TOO_NEW_CODE;
  readonly existingVersion: number;
  readonly supportedVersion: number;

  constructor(existingVersion: number, supportedVersion: number) {
    super(
      `SQLite schema version ${existingVersion} is newer than supported version ${supportedVersion}; refusing to open a newer database with older code`,
    );
    this.name = 'SqliteSchemaVersionTooNewError';
    this.existingVersion = existingVersion;
    this.supportedVersion = supportedVersion;
  }
}

/**
 * DBData 全部 26 个集合键（逐字对齐 `electron/storage/schema.ts`）。
 */
export const DB_COLLECTIONS = [
  'tasks',
  'taskOccurrences',
  'habits',
  'habitRecords',
  'focusLogs',
  'progressRecords',
  'countdowns',
  'journals',
  'dailyStats',
  'courses',
  'courseExceptions',
  'semesters',
  'weeklyReviews',
  'sleepRecords',
  'dietRecords',
  'dietFavorites',
  'waterRecords',
  'reflectionLetters',
  'aiMemoryCards',
  'aiChatSessions',
  'aiChatMessages',
  'aiActionProposals',
  'aiActionExecutions',
  'aiAssistantProfiles',
  'aiExternalToolConfigs',
  'settings',
] as const satisfies readonly (keyof DBData)[];

export type DBCollection = (typeof DB_COLLECTIONS)[number];

export const MAP_COLLECTIONS = ['journals'] as const satisfies readonly DBCollection[];
export type MapCollection = (typeof MAP_COLLECTIONS)[number];

export const KV_COLLECTIONS = ['settings'] as const satisfies readonly DBCollection[];
export type KvCollection = (typeof KV_COLLECTIONS)[number];

/**
 * 24 张数组实体集合表（逐字对齐 `electron/storage/schema.ts`）。
 */
export const ARRAY_COLLECTIONS = [
  'tasks',
  'taskOccurrences',
  'habits',
  'habitRecords',
  'focusLogs',
  'progressRecords',
  'countdowns',
  'dailyStats',
  'courses',
  'courseExceptions',
  'semesters',
  'weeklyReviews',
  'sleepRecords',
  'dietRecords',
  'dietFavorites',
  'waterRecords',
  'aiMemoryCards',
  'aiChatSessions',
  'aiChatMessages',
  'aiActionProposals',
  'aiActionExecutions',
  'aiAssistantProfiles',
  'aiExternalToolConfigs',
  'reflectionLetters',
] as const satisfies readonly Exclude<DBCollection, MapCollection | KvCollection>[];

export type ArrayCollection = (typeof ARRAY_COLLECTIONS)[number];

/**
 * 派生缓存集合，不参与跨设备增量同步。
 */
export const SYNC_EXCLUDED_COLLECTIONS: ReadonlySet<string> = new Set(['dailyStats']);

export interface CollectionFieldExtractor {
  extId?: string;
  date?: string;
  status?: string;
  type?: string;
}

/**
 * 实体表索引列提取规则（逐字对齐 `electron/storage/schema.ts`）。
 */
export const COLLECTION_EXTRACTORS: Record<ArrayCollection, CollectionFieldExtractor> = {
  tasks: { extId: 'id', date: 'planDate', status: 'status', type: 'dateMode' },
  taskOccurrences: { extId: 'id', date: 'occurrenceDate', status: 'statusOverride' },
  habits: { extId: 'id', status: 'archived', type: 'type' },
  habitRecords: { extId: 'id', date: 'date', status: 'completed' },
  focusLogs: { extId: 'id', date: 'date', type: 'tag' },
  progressRecords: { extId: 'id', date: 'date', type: 'unitType' },
  countdowns: { extId: 'id', date: 'targetDate', type: 'category' },
  dailyStats: { date: 'date' },
  courses: { extId: 'id' },
  courseExceptions: { extId: 'id', date: 'originalDate', type: 'type' },
  semesters: { extId: 'id', date: 'startDate', status: 'isCurrent' },
  weeklyReviews: { extId: 'id', date: 'startDate' },
  sleepRecords: { extId: 'id', date: 'date', type: 'source' },
  dietRecords: { extId: 'id', date: 'date', type: 'type' },
  dietFavorites: { extId: 'id' },
  waterRecords: { extId: 'id', date: 'date' },
  aiMemoryCards: { extId: 'id', status: 'status', type: 'kind' },
  aiChatSessions: { extId: 'id', date: 'activeDate', type: 'source' },
  aiChatMessages: { extId: 'id', status: 'status', type: 'role' },
  aiActionProposals: { extId: 'id', status: 'status', type: 'toolName' },
  aiActionExecutions: { extId: 'id', date: 'executedAt', type: 'commandName' },
  aiAssistantProfiles: { extId: 'id' },
  aiExternalToolConfigs: { extId: 'id', status: 'enabled', type: 'kind' },
  reflectionLetters: { extId: 'id', date: 'weekStart' },
};

/** 27 张核心业务表。 */
export const CORE_TABLE_NAMES = [
  'meta',
  'settings_kv',
  'journals',
  ...ARRAY_COLLECTIONS,
] as const;

/** 6 张 AI v2 表（对齐桌面端 `electron/storage/schema.ts`）。 */
export const AI_V2_TABLE_NAMES = [
  'user_profile_fields',
  'profile_revision_proposals',
  'memory_items',
  'memory_provenance',
  'memory_audit_log',
  'agent_pending_runs',
] as const;

/** 2 张移动端新增治理/同步表。 */
export const EXTRA_MOBILE_TABLE_NAMES = [
  'agent_committed_idempotency',
  'sync_peers',
] as const;

/** 全部 35 张逻辑表（27 核心 + 6 AI v2 + 2 扩展）。 */
export const ALL_TABLE_NAMES = [
  ...CORE_TABLE_NAMES,
  ...AI_V2_TABLE_NAMES,
  ...EXTRA_MOBILE_TABLE_NAMES,
] as const;

const quoteTable = (table: string): string => `"${table}"`;

const buildEntityTableDdl = (table: ArrayCollection): readonly string[] => {
  const name = quoteTable(table);
  return [
    `CREATE TABLE IF NOT EXISTS ${name} (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  ext_id TEXT,
  date TEXT,
  status TEXT,
  type TEXT,
  updated_at TEXT,
  deleted_at TEXT,
  payload TEXT NOT NULL
)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "idx_${table}_ext_id" ON ${name} (ext_id) WHERE ext_id IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS "idx_${table}_date" ON ${name} (date)`,
    `CREATE INDEX IF NOT EXISTS "idx_${table}_status" ON ${name} (status)`,
    `CREATE INDEX IF NOT EXISTS "idx_${table}_updated_at" ON ${name} (updated_at)`,
  ];
};

const AI_V2_SCHEMA_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "user_profile_fields" (
  field_key TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  label TEXT NOT NULL,
  value_text TEXT NOT NULL,
  authority TEXT NOT NULL DEFAULT 'ai_inferred' CHECK (authority IN ('user_locked', 'user_edited', 'ai_inferred')),
  confidence REAL NOT NULL DEFAULT 0.6,
  evidence_count INTEGER NOT NULL DEFAULT 1,
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',
  privacy_level TEXT NOT NULL DEFAULT 'standard' CHECK (privacy_level IN ('standard', 'local_only', 'excluded_from_ai')),
  updated_by TEXT NOT NULL CHECK (updated_by IN ('user', 'ai')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS "profile_revision_proposals" (
  id TEXT PRIMARY KEY,
  field_key TEXT NOT NULL,
  current_value TEXT,
  proposed_value TEXT NOT NULL,
  rationale TEXT NOT NULL,
  evidence_refs_json TEXT NOT NULL,
  confidence REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'expired')),
  cooldown_until TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
)`,
  `CREATE INDEX IF NOT EXISTS "idx_profile_proposals_field_status" ON "profile_revision_proposals" (field_key, status, cooldown_until)`,
  `CREATE TABLE IF NOT EXISTS "memory_items" (
  id TEXT PRIMARY KEY,
  memory_type TEXT NOT NULL CHECK (memory_type IN ('episodic', 'semantic', 'procedural')),
  domain TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  segmented_text TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  created_at TEXT NOT NULL,
  invalid_at TEXT,
  superseded_by TEXT REFERENCES memory_items(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'invalidated')),
  importance INTEGER NOT NULL DEFAULT 5 CHECK (importance BETWEEN 1 AND 10),
  confidence REAL NOT NULL DEFAULT 0.7,
  evidence_count INTEGER NOT NULL DEFAULT 1,
  last_accessed_at TEXT,
  last_confirmed_at TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  authority TEXT NOT NULL DEFAULT 'ai_inferred' CHECK (authority IN ('user_explicit', 'user_edited', 'ai_inferred', 'log_derived')),
  privacy_level TEXT NOT NULL DEFAULT 'standard' CHECK (privacy_level IN ('standard', 'local_only', 'excluded_from_ai')),
  deleted_at TEXT,
  embedding_blob BLOB
)`,
  `CREATE INDEX IF NOT EXISTS "idx_memory_items_active" ON "memory_items" (status, domain, valid_from DESC) WHERE invalid_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS "memory_provenance" (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  memory_id TEXT NOT NULL REFERENCES memory_items(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_date TEXT NOT NULL,
  source_excerpt TEXT,
  created_at TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS "idx_memory_provenance_memory_id" ON "memory_provenance" (memory_id)`,
  `CREATE TABLE IF NOT EXISTS "memory_audit_log" (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_table TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS "idx_memory_audit_log_target" ON "memory_audit_log" (target_table, target_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS "agent_pending_runs" (
  run_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  assistant_message_id TEXT NOT NULL,
  state_json TEXT NOT NULL,
  expected_versions_json TEXT NOT NULL DEFAULT '[]',
  idempotency_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('awaiting_approval', 'resumed', 'rejected', 'expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS "idx_agent_pending_runs_status" ON "agent_pending_runs" (status, expires_at)`,
  `CREATE INDEX IF NOT EXISTS "idx_agent_pending_runs_idempotency" ON "agent_pending_runs" (idempotency_key) WHERE idempotency_key IS NOT NULL`,
];

const EXTRA_MOBILE_SCHEMA_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "agent_committed_idempotency" (
  idempotency_key TEXT PRIMARY KEY,
  run_id TEXT,
  tool_call_id TEXT,
  committed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS "idx_agent_committed_idempotency_expires" ON "agent_committed_idempotency" (expires_at)`,
  `CREATE TABLE IF NOT EXISTS "sync_peers" (
  device_id TEXT PRIMARY KEY,
  device_name TEXT NOT NULL,
  host_url TEXT NOT NULL,
  paired_at TEXT NOT NULL,
  last_synced_at TEXT,
  sync_cursor TEXT,
  device_fingerprint TEXT
)`,
];

/** 全部 35 张逻辑表的幂等 DDL。 */
export const SCHEMA_DDL: readonly string[] = [
  'CREATE TABLE IF NOT EXISTS "meta" (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS "settings_kv" (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS "journals" (date TEXT PRIMARY KEY, updated_at TEXT, payload TEXT NOT NULL)',
  ...ARRAY_COLLECTIONS.flatMap(buildEntityTableDdl),
  ...AI_V2_SCHEMA_DDL,
  ...EXTRA_MOBILE_SCHEMA_DDL,
];

const META_TABLE_COUNT_SQL = `SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name = 'meta'`;
const KNOWN_TABLE_COUNT_SQL = `SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name IN (${ALL_TABLE_NAMES.map(
  (name) => `'${name}'`,
).join(', ')})`;
const SCHEMA_VERSION_READ_SQL = `SELECT value FROM "meta" WHERE key = '${SCHEMA_VERSION_META_KEY}'`;
const SCHEMA_VERSION_WRITE_SQL = `INSERT OR REPLACE INTO "meta" (key, value) VALUES ('${SCHEMA_VERSION_META_KEY}', ?)`;

interface TableCountRow {
  table_count: number;
}

interface MetaValueRow {
  value: string;
}

const parseSchemaVersion = (raw: string): number => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      `SQLite schema marker is unreadable: meta.${SCHEMA_VERSION_META_KEY} is not valid JSON (raw: ${raw})`,
    );
  }
  if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed < 1) {
    throw new Error(
      `SQLite schema marker is invalid: meta.${SCHEMA_VERSION_META_KEY} = ${raw} is not a positive integer`,
    );
  }
  return parsed;
};

export async function readSchemaVersion(driver: MobileSqlDriver): Promise<number | null> {
  const metaCount = await driver.getFirstAsync<TableCountRow>(META_TABLE_COUNT_SQL);
  if (!metaCount || Number(metaCount.table_count) === 0) {
    return null;
  }
  const row = await driver.getFirstAsync<MetaValueRow>(SCHEMA_VERSION_READ_SQL);
  if (!row) {
    return null;
  }
  return parseSchemaVersion(row.value);
}

export async function readMetaValue(
  driver: MobileSqlDriver,
  key: string,
): Promise<string | null> {
  const metaCount = await driver.getFirstAsync<TableCountRow>(META_TABLE_COUNT_SQL);
  if (!metaCount || Number(metaCount.table_count) === 0) {
    return null;
  }
  const row = await driver.getFirstAsync<MetaValueRow>(
    'SELECT value FROM "meta" WHERE key = ? LIMIT 1',
    [key],
  );
  return row ? row.value : null;
}

export async function writeMetaValue(
  driver: MobileSqlDriver,
  key: string,
  value: string,
): Promise<void> {
  await driver.runAsync('INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)', [key, value]);
}

interface TableInfoRow {
  name: string;
}

export const MAX_VALID_DATE_MS = 8_640_000_000_000_000;

const RECENCY_FIELDS = [
  'updatedAt',
  'deletedAt',
  'undoneAt',
  'clearedAt',
  'executedAt',
  'generatedAt',
  'lastUsedAt',
  'createdAt',
] as const;

const isValidDateMs = (value: number): boolean =>
  Number.isFinite(value) && Math.abs(value) <= MAX_VALID_DATE_MS;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeUtcIsoOrFallback = (raw: unknown, fallback: string): string => {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const ms = Date.parse(raw.trim());
    if (isValidDateMs(ms)) {
      return new Date(ms).toISOString();
    }
  }
  if (typeof raw === 'number' && isValidDateMs(raw)) {
    return new Date(raw).toISOString();
  }
  const fbMs = Date.parse(fallback);
  return isValidDateMs(fbMs) ? new Date(fbMs).toISOString() : fallback;
};

const normalizeNullableUtcIso = (raw: unknown): string | null => {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const ms = Date.parse(raw.trim());
    return isValidDateMs(ms) ? new Date(ms).toISOString() : raw.trim();
  }
  return null;
};

const extractPayloadRecencyIso = (record: Record<string, unknown>, fallback: string): string => {
  let maxMs: number | null = null;
  for (const field of RECENCY_FIELDS) {
    const val = record[field];
    let parsedMs: number | null = null;
    if (typeof val === 'string' && val.trim().length > 0) {
      const ms = Date.parse(val.trim());
      if (isValidDateMs(ms)) {
        parsedMs = ms;
      }
    } else if (typeof val === 'number' && isValidDateMs(val)) {
      parsedMs = val;
    }
    if (parsedMs !== null && (maxMs === null || parsedMs > maxMs)) {
      maxMs = parsedMs;
    }
  }
  return maxMs !== null ? new Date(maxMs).toISOString() : fallback;
};

const ensureColumnIfMissing = async (
  driver: MobileSqlDriver,
  table: string,
  requiredColumns: readonly string[],
): Promise<string[]> => {
  const columns = await driver.getAllAsync<TableInfoRow>(`PRAGMA table_info("${table}")`);
  if (columns.length === 0) {
    return [];
  }
  const existing = new Set(columns.map((col) => col.name));
  const added: string[] = [];
  for (const colName of requiredColumns) {
    if (!existing.has(colName)) {
      await driver.execAsync(`ALTER TABLE "${table}" ADD COLUMN ${colName} TEXT`);
      added.push(colName);
    }
  }
  return added;
};

/**
 * 幂等创建全部 35 张表及索引，补齐桌面端 v2 库可能缺失的增量同步列，并校验 schema_version 防降级边界。
 */
export async function ensureSchema(
  driver: MobileSqlDriver,
  options?: { now?: () => string },
): Promise<void> {
  const knownCountRow = await driver.getFirstAsync<TableCountRow>(KNOWN_TABLE_COUNT_SQL);
  const knownCount = knownCountRow ? Number(knownCountRow.table_count) : 0;
  const existingVersion = await readSchemaVersion(driver);

  if (existingVersion === null && knownCount > 0) {
    throw new Error(
      'SQLite schema marker missing: storage tables exist but meta.schema_version is absent',
    );
  }

  if (existingVersion !== null && existingVersion > SCHEMA_VERSION) {
    throw new SqliteSchemaVersionTooNewError(existingVersion, SCHEMA_VERSION);
  }

  const needsVersionWrite = existingVersion === null || existingVersion < SCHEMA_VERSION;
  const nowIso = normalizeUtcIsoOrFallback(options?.now?.(), new Date().toISOString());

  await driver.withTransactionAsync(async (tx) => {
    // 先补齐既有表（如桌面端创建的 v2 库）缺失的 updated_at/deleted_at 并回填历史行，确保后续索引 DDL 与增量同步口径一致。
    for (const table of ARRAY_COLLECTIONS) {
      const addedCols = await ensureColumnIfMissing(tx, table, ['updated_at', 'deleted_at']);
      if (addedCols.includes('updated_at') || addedCols.includes('deleted_at')) {
        const rows = await tx.getAllAsync<{ seq: number; payload: string }>(
          `SELECT seq, payload FROM "${table}"`,
        );
        for (const row of rows) {
          let parsed: Record<string, unknown> | null = null;
          try {
            const raw: unknown = JSON.parse(row.payload);
            if (isPlainRecord(raw)) {
              parsed = raw;
            }
          } catch {
            parsed = null;
          }
          const updatedAt = parsed ? extractPayloadRecencyIso(parsed, nowIso) : nowIso;
          const deletedAt = parsed ? normalizeNullableUtcIso(parsed.deletedAt) : null;
          await tx.runAsync(
            `UPDATE "${table}" SET updated_at = ?, deleted_at = ? WHERE seq = ?`,
            [updatedAt, deletedAt, row.seq],
          );
        }
      }
    }

    const addedJournalCols = await ensureColumnIfMissing(tx, 'journals', ['updated_at']);
    if (addedJournalCols.includes('updated_at')) {
      const rows = await tx.getAllAsync<{ date: string; payload: string }>(
        'SELECT date, payload FROM "journals"',
      );
      for (const row of rows) {
        let updatedAt = nowIso;
        try {
          const raw: unknown = JSON.parse(row.payload);
          if (isPlainRecord(raw)) {
            updatedAt = normalizeUtcIsoOrFallback(raw.updatedAt, nowIso);
          }
        } catch {
          updatedAt = nowIso;
        }
        await tx.runAsync('UPDATE "journals" SET updated_at = ? WHERE date = ?', [
          updatedAt,
          row.date,
        ]);
      }
    }

    await ensureColumnIfMissing(tx, 'memory_items', ['deleted_at']);

    for (const ddl of SCHEMA_DDL) {
      await tx.execAsync(ddl);
    }
    if (needsVersionWrite) {
      await tx.runAsync(SCHEMA_VERSION_WRITE_SQL, [JSON.stringify(SCHEMA_VERSION)]);
    }
  });
}
