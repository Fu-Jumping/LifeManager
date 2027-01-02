/**
 * SQLite 存储层 schema（v2：含基础 27 张核心业务表 + AI 记忆/画像/FTS5/挂起运行 9 张 v2 表）。
 *
 * 设计要点：
 * - DBData（应用内存数据库快照的类型）共 26 个集合键，与 `src/types/index.ts` 的 `DBData` 逐一对应；
 *   存储形态为 24 张实体表（数组集合）+ journals 日期主键表 + settings_kv 键值表 + meta 元数据表，共 27 张 v1 表。
 * - 每条记录的「真源」是实体表的 payload JSON 文本列（完整原样记录，唯一真源）；
 *   ext_id / date / status / type 是从 payload 字段路径提取的「信息性索引列」，
 *   缺字段存 NULL，不参与真源判定，仅服务未来按日期/状态/类型的查询与索引。
 * - v2 扩展表（6 张实体表 + 3 张 FTS5 虚拟表）独立于 `ARRAY_COLLECTIONS`，绝不参与 `SqliteStore.write()` 全表覆盖。
 * - meta 表持有 schema_version 标记；`ensureSchema` 在打开库时建表、按需升级 v1 → v2 并做版本防降级校验。
 * - 表名约定：实体表名 = 集合名（全部为合法且无保留字冲突的标识符）。
 */
import type Database from 'better-sqlite3';
import type { DBData } from '../../src/types';
import { SqliteSchemaVersionTooNewError } from './sqliteErrors';
import { containsSensitiveCredential } from '../ai/memory/memoryGuards';
import { segmentForFtsIndex } from './zhSegmenter';

/** 当前 schema 版本。破坏性变更时递增，并实现 `applySchemaUpgrades` 升级路径。 */
export const SCHEMA_VERSION = 2;

export const SCHEMA_VERSION_META_KEY = 'schema_version';

/**
 * DBData 全部 26 个集合键（对齐 `src/types/index.ts` 中 DBData 的声明顺序，
 * 2026-10-18 基线；含可缺省键 taskOccurrences / progressRecords / dailyStats /
 * dietFavorites / aiMemoryCards / 全部 AI 集合 / reflectionLetters / settings）。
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

/** 日期键对象映射集合：DBData 中唯一的 map 形集合。 */
export const MAP_COLLECTIONS = ['journals'] as const satisfies readonly DBCollection[];

export type MapCollection = (typeof MAP_COLLECTIONS)[number];

/** 顶层字段逐键一行存储的键值集合。 */
export const KV_COLLECTIONS = ['settings'] as const satisfies readonly DBCollection[];

export type KvCollection = (typeof KV_COLLECTIONS)[number];

/**
 * 数组集合（每集合一张实体表），共 24 个。
 * 编译期约束：每一项都必须是 DBData 的键且不属于 map / kv 集合。
 * 与 DB_COLLECTIONS 的整体互斥且穷尽关系由 sqliteStore.test.ts 的常量断言在运行时兜底。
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
 * 备份恢复预检与主库文件替换共用的 27 张核心业务表清单（单一真源）。
 */
export const REQUIRED_SQLITE_SWAP_TABLES = [
  'meta',
  'journals',
  'settings_kv',
  ...ARRAY_COLLECTIONS,
] as const;

/**
 * 实体表列化抽取配置：声明每集合的 ext_id / date / status / type 各自从 payload 的
 * 哪个字段路径提取（支持点号路径）。缺省成员表示该列不从该集合提取，落 NULL。
 *
 * 字段路径逐一核对自 `src/types/index.ts` 与 `src/types/ai.ts` 的类型定义
 * （2026-10-18 实施时核对），不臆造字段名；tasks 的 status / dateMode→type 映射另有
 * docs/ai/DATA_MODEL.md 2.1 文档确证。布尔字段（habits.archived、habitRecords.completed、
 * semesters.isCurrent、aiExternalToolConfigs.enabled）由 codec 统一归一化为 'true'/'false' 文本。
 */
export interface CollectionFieldExtractor {
  /** 记录稳定主键（如 id）。 */
  extId?: string;
  /** 业务日期（YYYY-MM-DD）或业务时间点（ISO datetime）。 */
  date?: string;
  /** 业务状态（字符串枚举；布尔状态归一化为 'true'/'false'）。 */
  status?: string;
  /** 业务类型/类别标签。 */
  type?: string;
}

export const COLLECTION_EXTRACTORS: Record<ArrayCollection, CollectionFieldExtractor> = {
  // Task: id / planDate / status / dateMode（dateMode→type 映射为 DATA_MODEL 2.1 确证口径）
  tasks: { extId: 'id', date: 'planDate', status: 'status', type: 'dateMode' },
  // TaskOccurrenceRecord: id / occurrenceDate / statusOverride（可空状态覆盖）
  taskOccurrences: { extId: 'id', date: 'occurrenceDate', status: 'statusOverride' },
  // Habit: id / archived(布尔) / type('boolean'|'count'|'time')
  habits: { extId: 'id', status: 'archived', type: 'type' },
  // HabitRecord: id / date / completed(布尔)
  habitRecords: { extId: 'id', date: 'date', status: 'completed' },
  // FocusLog: id / date / tag（专注标签）
  focusLogs: { extId: 'id', date: 'date', type: 'tag' },
  // ProgressRecord: id / date / unitType('count'|'minute'|'day')
  progressRecords: { extId: 'id', date: 'date', type: 'unitType' },
  // Countdown: id / targetDate / category
  countdowns: { extId: 'id', date: 'targetDate', type: 'category' },
  // DailyStat: 无 id，仅 date（派生缓存集合）
  dailyStats: { date: 'date' },
  // Course: 无 date/status/type 业务字段，仅保留稳定主键
  courses: { extId: 'id' },
  // CourseException: id / originalDate / type('cancel'|'modify'|'note')
  courseExceptions: { extId: 'id', date: 'originalDate', type: 'type' },
  // Semester: id / startDate / isCurrent(布尔)
  semesters: { extId: 'id', date: 'startDate', status: 'isCurrent' },
  // WeeklyReview: id / startDate
  weeklyReviews: { extId: 'id', date: 'startDate' },
  // SleepRecord: id / date / source('manual'|'import-huawei'|'import-xiaomi'|'import-mapped'|'sync')
  sleepRecords: { extId: 'id', date: 'date', type: 'source' },
  // DietRecord: id / date / type(MealType)
  dietRecords: { extId: 'id', date: 'date', type: 'type' },
  // DietFavorite: 无 date/status/type 业务字段，仅保留稳定主键
  dietFavorites: { extId: 'id' },
  // DailyWater: id / date
  waterRecords: { extId: 'id', date: 'date' },
  // AIMemoryCard: id / status('pending'|'active'|'archived'；v1→v2 迁移跳过 pending) / kind(记忆类别)
  aiMemoryCards: { extId: 'id', status: 'status', type: 'kind' },
  // AIChatSession: id / activeDate / source(入口来源)
  aiChatSessions: { extId: 'id', date: 'activeDate', type: 'source' },
  // AIChatMessage: id / status('complete'|'streaming'|'failed') / role('user'|'assistant'|'system')
  aiChatMessages: { extId: 'id', status: 'status', type: 'role' },
  // AIActionProposal: id / status('pending'|'executed'|...) / toolName
  aiActionProposals: { extId: 'id', status: 'status', type: 'toolName' },
  // AIActionExecution: id / executedAt(ISO datetime) / commandName
  aiActionExecutions: { extId: 'id', date: 'executedAt', type: 'commandName' },
  // AIAssistantProfile: 无 date/status/type 业务字段，仅保留稳定主键
  aiAssistantProfiles: { extId: 'id' },
  // AIExternalToolConfig: id / enabled(布尔) / kind('localRecords'|'webSearch'|'knowledgeBase'|'mcp')
  aiExternalToolConfigs: { extId: 'id', status: 'enabled', type: 'kind' },
  // ReflectionLetter: id / weekStart（周信以起始日定位）
  reflectionLetters: { extId: 'id', date: 'weekStart' },
};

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
  payload TEXT NOT NULL
)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "idx_${table}_ext_id" ON ${name} (ext_id) WHERE ext_id IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS "idx_${table}_date" ON ${name} (date)`,
    `CREATE INDEX IF NOT EXISTS "idx_${table}_status" ON ${name} (status)`,
  ];
};

export const V2_ENTITY_TABLE_NAMES = [
  'user_profile_fields',
  'profile_revision_proposals',
  'memory_items',
  'memory_provenance',
  'memory_audit_log',
  'agent_pending_runs',
] as const;

export const V2_FTS_TABLE_NAMES = [
  'memory_items_fts',
  'fts_records',
  'fts_notes',
] as const;

export const V2_FTS_SHADOW_PREFIXES = [
  'memory_items_fts_',
  'fts_records_',
  'fts_notes_',
] as const;

const V2_SCHEMA_DDL: readonly string[] = [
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
  superseded_by TEXT REFERENCES memory_items(id),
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
  status TEXT NOT NULL CHECK (status IN ('awaiting_approval', 'resumed', 'rejected', 'expired', 'superseded')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS "idx_agent_pending_runs_status" ON "agent_pending_runs" (status, expires_at)`,
  `CREATE INDEX IF NOT EXISTS "idx_agent_pending_runs_idempotency" ON "agent_pending_runs" (idempotency_key) WHERE idempotency_key IS NOT NULL`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS "memory_items_fts" USING fts5(
  memory_id UNINDEXED,
  segmented_text,
  tags_text,
  tokenize = 'unicode61 remove_diacritics 2'
)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS "fts_records" USING fts5(
  record_key UNINDEXED,
  source_type UNINDEXED,
  record_date UNINDEXED,
  content_hash UNINDEXED,
  title UNINDEXED,
  segmented_title,
  segmented_text,
  tokenize = 'unicode61 remove_diacritics 2'
)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS "fts_notes" USING fts5(
  note_path UNINDEXED,
  content_hash UNINDEXED,
  title UNINDEXED,
  segmented_title,
  segmented_text,
  tags_text,
  tags_json UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2'
)`,
];

/**
 * 全部 36 张逻辑表的 DDL（幂等）：
 * v1 的 27 张表（meta + settings_kv + journals + 24 实体表）+
 * v2 的 9 张表（6 张常规表 + 3 张 FTS5 虚拟表）。
 */
export const SCHEMA_DDL: readonly string[] = [
  'CREATE TABLE IF NOT EXISTS "meta" (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS "settings_kv" (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS "journals" (date TEXT PRIMARY KEY, payload TEXT NOT NULL)',
  ...ARRAY_COLLECTIONS.flatMap(buildEntityTableDdl),
  ...V2_SCHEMA_DDL,
];

const SCHEMA_VERSION_READ_SQL = `SELECT value FROM meta WHERE key = '${SCHEMA_VERSION_META_KEY}'`;
const SCHEMA_VERSION_WRITE_SQL = `INSERT OR REPLACE INTO meta (key, value) VALUES ('${SCHEMA_VERSION_META_KEY}', ?)`;
const KNOWN_TABLE_COUNT_SQL = `SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name IN (${DB_COLLECTIONS.map(
  (collection) => `'${collection}'`,
).join(', ')})`;
const META_TABLE_COUNT_SQL = `SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name = 'meta'`;

interface SchemaVersionRow {
  value: string;
}

interface KnownTableCountRow {
  table_count: number;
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

/** 读取已存在库的 schema_version；meta 表或该行不存在时返回 null。标记存在但不可解析时抛错。 */
export const readSchemaVersion = (db: Database.Database): number | null => {
  const metaTableExists = (db.prepare(META_TABLE_COUNT_SQL).get() as KnownTableCountRow)
    .table_count > 0;
  if (!metaTableExists) return null;

  const row = db.prepare(SCHEMA_VERSION_READ_SQL).get() as SchemaVersionRow | undefined;
  if (row === undefined) return null;
  return parseSchemaVersion(row.value);
};

type MemoryItemType = 'episodic' | 'semantic' | 'procedural';

interface LegacyMemorySourceRef {
  sourceType?: unknown;
  sourceId?: unknown;
  date?: unknown;
  label?: unknown;
  excerpt?: unknown;
}

interface LegacyMemoryCardPayload {
  id?: unknown;
  kind?: unknown;
  title?: unknown;
  summary?: unknown;
  confidence?: unknown;
  riskLevel?: unknown;
  status?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  deletedAt?: unknown;
  lastConfirmedAt?: unknown;
  lastUsedAt?: unknown;
  sourceRefs?: unknown;
}

const mapLegacyKindToMemoryType = (kind: string): MemoryItemType => {
  const normalized = kind.trim().toLowerCase();
  if (
    normalized === 'goal' ||
    normalized === 'long_term_goal' ||
    normalized === 'profile' ||
    normalized === 'preference' ||
    normalized === 'constraint' ||
    normalized === 'stable_constraint' ||
    normalized === 'academic_context'
  ) {
    return 'semantic';
  }
  if (
    normalized === 'routine' ||
    normalized === 'habit' ||
    normalized === 'effective_method' ||
    normalized === 'procedural'
  ) {
    return 'procedural';
  }
  return 'episodic';
};

const migrateV1AiMemoryCardsToV2 = (db: Database.Database): void => {
  const tableExists = (
    db
      .prepare(`SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name = 'aiMemoryCards'`)
      .get() as KnownTableCountRow
  ).table_count > 0;
  if (!tableExists) return;

  const rows = db.prepare('SELECT payload FROM "aiMemoryCards" ORDER BY seq').all() as Array<{
    payload: string;
  }>;

  const insertMemory = db.prepare(`
    INSERT OR IGNORE INTO "memory_items" (
      id, memory_type, domain, title, content, segmented_text, tags_json,
      valid_from, valid_to, created_at, invalid_at, superseded_by, status,
      importance, confidence, evidence_count, last_accessed_at, last_confirmed_at,
      pinned, authority, privacy_level, embedding_blob
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?,
      ?, NULL, ?, NULL, NULL, ?,
      ?, ?, ?, ?, ?,
      0, 'ai_inferred', ?, NULL
    )
  `);

  const insertFts = db.prepare(
    'INSERT INTO "memory_items_fts" (memory_id, segmented_text, tags_text) VALUES (?, ?, ?)',
  );

  const insertProvenance = db.prepare(`
    INSERT INTO "memory_provenance" (
      memory_id, source_type, source_id, source_date, source_excerpt, created_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  const nowIso = new Date().toISOString();
  let migratedCount = 0;
  let skippedDeletedCount = 0;
  let skippedPendingCount = 0;
  let skippedEmptyCount = 0;
  let downgradedSensitiveCount = 0;

  for (const row of rows) {
    let parsed: LegacyMemoryCardPayload;
    try {
      const value = JSON.parse(row.payload) as unknown;
      if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
      parsed = value as LegacyMemoryCardPayload;
    } catch {
      continue;
    }

    if (parsed.deletedAt !== null && parsed.deletedAt !== undefined) {
      skippedDeletedCount += 1;
      continue;
    }

    if (parsed.status === 'pending') {
      skippedPendingCount += 1;
      continue;
    }

    const id = typeof parsed.id === 'string' ? parsed.id.trim() : '';
    if (id.length === 0) continue;

    const kind = typeof parsed.kind === 'string' && parsed.kind.trim().length > 0
      ? parsed.kind.trim()
      : 'general';
    const title = typeof parsed.title === 'string' ? parsed.title.trim() : '';
    const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
    const content = summary.length > 0 ? summary : title;
    if (title.length === 0 && content.length === 0) {
      skippedEmptyCount += 1;
      continue;
    }

    const resolveLegacySourceExcerpt = (ref: LegacyMemorySourceRef): string | null => {
      if (typeof ref.excerpt === 'string' && ref.excerpt.trim().length > 0) {
        return ref.excerpt;
      }
      if (typeof ref.label === 'string' && ref.label.trim().length > 0) {
        return ref.label;
      }
      return null;
    };
    const sourceRefs = Array.isArray(parsed.sourceRefs)
      ? (parsed.sourceRefs as LegacyMemorySourceRef[]).filter(
          (ref) => typeof ref === 'object' && ref !== null,
        )
      : [];
    const excerptTexts = sourceRefs
      .map(resolveLegacySourceExcerpt)
      .filter((text): text is string => Boolean(text))
      .join('\n');
    const hasSensitive =
      containsSensitiveCredential(`${title}\n${content}`).matched
      || (excerptTexts.length > 0 && containsSensitiveCredential(excerptTexts).matched);
    const privacyLevel = hasSensitive ? 'local_only' : 'standard';

    const segmentedText = segmentForFtsIndex(`${title}\n${content}`);
    const tags = kind !== 'general' ? [kind] : [];
    const tagsJson = JSON.stringify(tags);
    const tagsText = segmentForFtsIndex(tags.join(' '));

    const createdAt =
      typeof parsed.createdAt === 'string' && parsed.createdAt.trim().length > 0
        ? parsed.createdAt
        : nowIso;
    const updatedAt =
      typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim().length > 0
        ? parsed.updatedAt
        : createdAt;
    const lastConfirmedAt =
      typeof parsed.lastConfirmedAt === 'string' && parsed.lastConfirmedAt.trim().length > 0
        ? parsed.lastConfirmedAt
        : updatedAt;
    const lastAccessedAt =
      typeof parsed.lastUsedAt === 'string' && parsed.lastUsedAt.trim().length > 0
        ? parsed.lastUsedAt
        : null;

    const status = parsed.status === 'archived' ? 'archived' : 'active';
    const importance = parsed.riskLevel === 'high' ? 7 : parsed.riskLevel === 'medium' ? 6 : 5;
    const confidence =
      typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
        ? Math.min(1, Math.max(0, parsed.confidence))
        : 0.7;

    const evidenceCount = Math.max(1, sourceRefs.length);

    const insertResult = insertMemory.run(
      id,
      mapLegacyKindToMemoryType(kind),
      kind,
      title,
      content,
      segmentedText,
      tagsJson,
      createdAt,
      createdAt,
      status,
      importance,
      confidence,
      evidenceCount,
      lastAccessedAt,
      lastConfirmedAt,
      privacyLevel,
    );

    if (insertResult.changes > 0) {
      if (hasSensitive) {
        downgradedSensitiveCount += 1;
      }
      insertFts.run(id, segmentedText, tagsText);

      for (const ref of sourceRefs) {
        const sourceType =
          typeof ref.sourceType === 'string' && ref.sourceType.trim().length > 0
            ? ref.sourceType
            : 'legacy';
        const sourceId =
          typeof ref.sourceId === 'string' && ref.sourceId.trim().length > 0
            ? ref.sourceId
            : id;
        const sourceDate =
          typeof ref.date === 'string' && ref.date.trim().length > 0
            ? ref.date
            : (() => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(createdAt.trim())) return createdAt.trim();
                const ms = Date.parse(createdAt);
                if (!Number.isFinite(ms)) return createdAt.slice(0, 10);
                const d = new Date(ms);
                return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
              })();
        const excerpt = resolveLegacySourceExcerpt(ref);
        insertProvenance.run(id, sourceType, sourceId, sourceDate, excerpt, createdAt);
      }

      migratedCount += 1;
    }
  }

  db.prepare(`
    INSERT INTO "memory_audit_log" (
      target_table, target_id, action, actor, before_json, after_json, reason, created_at
    ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)
  `).run(
    'memory_items',
    'v1_to_v2_migration',
    'migrate_from_aiMemoryCards',
    'system',
    JSON.stringify({
      migratedCount,
      skippedDeletedCount,
      skippedPendingCount,
      skippedEmptyCount,
      downgradedSensitiveCount,
      totalLegacyRows: rows.length,
    }),
    'Schema upgrade v1 -> v2: migrated active/archived aiMemoryCards without modifying legacy table',
    nowIso,
  );
};

/**
 * schema 升级钩子：按 `fromVersion` 逐级迁移至 `SCHEMA_VERSION`；
 * 必须在全部 `SCHEMA_DDL` 已于同一事务建齐后调用。
 */
const applySchemaUpgrades = (db: Database.Database, fromVersion: number): void => {
  if (fromVersion >= SCHEMA_VERSION) return;

  if (fromVersion < 2) {
    migrateV1AiMemoryCardsToV2(db);
    return;
  }

  throw new Error(
    `SQLite schema upgrade from version ${fromVersion} to ${SCHEMA_VERSION} is not implemented`,
  );
};

const ftsRecordsRebuildNeededDbs = new WeakSet<Database.Database>();
const ftsNotesRebuildNeededDbs = new WeakSet<Database.Database>();

export const hasFtsRecordsRebuildPending = (db: Database.Database): boolean =>
  ftsRecordsRebuildNeededDbs.has(db);

export const clearFtsRecordsRebuildPending = (db: Database.Database): void => {
  ftsRecordsRebuildNeededDbs.delete(db);
};

export const hasFtsNotesRebuildPending = (db: Database.Database): boolean =>
  ftsNotesRebuildNeededDbs.has(db);

export const clearFtsNotesRebuildPending = (db: Database.Database): void => {
  ftsNotesRebuildNeededDbs.delete(db);
};

/**
 * 确保库内全部逻辑表（v1 27 张 + v2 9 张）齐备并写入 schema_version 标记。
 *
 * 行为：
 * - 全新空库：建全部表 + 写入版本标记（单事务，避免「建表成功但标记丢失」的中间态）。
 * - 已有库且版本等于 SCHEMA_VERSION：幂等重放 DDL（CREATE ... IF NOT EXISTS 自愈缺表）。
 * - 已有旧版本库（1 ≤ version < SCHEMA_VERSION）：先建齐 DDL，再单事务迁移升级，最后更新版本标记。
 * - 已有库且版本高于 SCHEMA_VERSION：抛错防降级损坏（旧程序打开新库会破坏数据）。
 * - 已有库但缺版本标记而表已存在：判定为被篡改/损坏，抛错（不静默重建覆盖）。
 * - 库文件本身损坏（非 SQLite 格式）：首个查询抛 SqliteError，由调用方接管。
 */
export const ensureSchema = (db: Database.Database): void => {
  const knownTableCount = (
    db.prepare(KNOWN_TABLE_COUNT_SQL).get() as KnownTableCountRow
  ).table_count;
  const existingVersion = readSchemaVersion(db);

  if (existingVersion === null && knownTableCount > 0) {
    throw new Error(
      'SQLite schema marker missing: storage tables exist but meta.schema_version is absent',
    );
  }

  if (existingVersion !== null && existingVersion > SCHEMA_VERSION) {
    throw new SqliteSchemaVersionTooNewError(existingVersion, SCHEMA_VERSION);
  }

  const needsUpgrade = existingVersion !== null && existingVersion < SCHEMA_VERSION;

  const apply = db.transaction(() => {
    const ftsRecordsCols = db
      .prepare('PRAGMA table_info("fts_records")')
      .all() as Array<{ name: string }>;
    if (ftsRecordsCols.length > 0 && !ftsRecordsCols.some((col) => col.name === 'segmented_title')) {
      db.exec('DROP TABLE IF EXISTS "fts_records"');
      ftsRecordsRebuildNeededDbs.add(db);
    }
    const ftsNotesCols = db
      .prepare('PRAGMA table_info("fts_notes")')
      .all() as Array<{ name: string }>;
    if (
      ftsNotesCols.length > 0
      && (
        !ftsNotesCols.some((col) => col.name === 'segmented_title')
        || !ftsNotesCols.some((col) => col.name === 'tags_json')
      )
    ) {
      db.exec('DROP TABLE IF EXISTS "fts_notes"');
      ftsNotesRebuildNeededDbs.add(db);
    }

    const pendingRunsSqlRow = db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'agent_pending_runs'`)
      .get() as { sql?: string } | undefined;
    if (pendingRunsSqlRow?.sql && !pendingRunsSqlRow.sql.includes("'superseded'")) {
      db.exec(`
        CREATE TABLE "agent_pending_runs__new" (
          run_id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          assistant_message_id TEXT NOT NULL,
          state_json TEXT NOT NULL,
          expected_versions_json TEXT NOT NULL DEFAULT '[]',
          idempotency_key TEXT,
          status TEXT NOT NULL CHECK (status IN ('awaiting_approval', 'resumed', 'rejected', 'expired', 'superseded')),
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO "agent_pending_runs__new" (
          run_id, session_id, assistant_message_id, state_json, expected_versions_json,
          idempotency_key, status, expires_at, created_at, updated_at
        )
        SELECT
          run_id, session_id, assistant_message_id, state_json, expected_versions_json,
          idempotency_key, status, expires_at, created_at, updated_at
        FROM "agent_pending_runs";
        DROP TABLE "agent_pending_runs";
        ALTER TABLE "agent_pending_runs__new" RENAME TO "agent_pending_runs";
      `);
    }

    for (const ddl of SCHEMA_DDL) {
      db.exec(ddl);
    }
    const memoryColumns = db
      .prepare('PRAGMA table_info("memory_items")')
      .all() as Array<{ name: string }>;
    if (!memoryColumns.some((col) => col.name === 'deleted_at')) {
      db.exec('ALTER TABLE "memory_items" ADD COLUMN deleted_at TEXT');
    }
    if (needsUpgrade) {
      applySchemaUpgrades(db, existingVersion);
    }
    if (existingVersion === null || needsUpgrade) {
      db.prepare(SCHEMA_VERSION_WRITE_SQL).run(JSON.stringify(SCHEMA_VERSION));
    }
  });
  apply();
};
