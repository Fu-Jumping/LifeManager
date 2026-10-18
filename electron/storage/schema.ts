/**
 * SQLite 存储层 schema（提交切片 S1，依据 docs/plans/2026-10-18-storage-sqlite-migration-plan.md §5.2 / §8.1）。
 *
 * 设计要点：
 * - DBData（应用内存数据库快照的类型）共 26 个集合键，与 `src/types/index.ts` 的 `DBData` 逐一对应；
 *   存储形态为 24 张实体表（数组集合）+ journals 日期主键表 + settings_kv 键值表 + meta 元数据表，共 27 张表。
 * - 每条记录的「真源」是实体表的 payload JSON 文本列（完整原样记录，唯一真源）；
 *   ext_id / date / status / type 是从 payload 字段路径提取的「信息性索引列」，
 *   缺字段存 NULL，不参与真源判定，仅服务未来按日期/状态/类型的查询与索引。
 * - 本轮明确不做 FTS5 全文检索（迁移计划硬红线第 1 条），仅预留上述列化字段。
 * - meta 表持有 schema_version 标记；`ensureSchema` 在打开库时建表并做版本防降级校验。
 * - 表名约定：实体表名 = 集合名（全部为合法且无保留字冲突的标识符）。
 */
import type Database from 'better-sqlite3';
import type { DBData } from '../../src/types';

/** 当前 schema 版本。破坏性变更时递增，并实现 `applySchemaUpgrades` 升级路径。 */
export const SCHEMA_VERSION = 1;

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
  // AIMemoryCard: id / status('pending'|'active'|'archived') / kind(记忆类别)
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

/**
 * 全部 27 张表的 DDL（幂等）：meta + settings_kv + journals + 24 张实体表。
 * 实体表每张附 ext_id 唯一部分索引（NULL 不参与唯一约束）与 date / status 普通索引。
 * 本轮不建 FTS5 表（硬红线）。
 */
export const SCHEMA_DDL: readonly string[] = [
  'CREATE TABLE IF NOT EXISTS "meta" (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS "settings_kv" (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS "journals" (date TEXT PRIMARY KEY, payload TEXT NOT NULL)',
  ...ARRAY_COLLECTIONS.flatMap(buildEntityTableDdl),
];

const SCHEMA_VERSION_READ_SQL = `SELECT value FROM meta WHERE key = '${SCHEMA_VERSION_META_KEY}'`;
const SCHEMA_VERSION_WRITE_SQL = `INSERT INTO meta (key, value) VALUES ('${SCHEMA_VERSION_META_KEY}', ?)`;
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

/**
 * schema 升级钩子（占位）：本轮为 schema v1，不存在更早版本，无升级路径。
 * 后续版本演进时，在此按 fromVersion 逐级迁移表结构（不写死本轮分支）；
 * 升级完成后由 ensureSchema 把版本标记写入 SCHEMA_VERSION。
 */
const applySchemaUpgrades = (fromVersion: number): void => {
  if (fromVersion >= SCHEMA_VERSION) return;
  throw new Error(
    `SQLite schema upgrade from version ${fromVersion} to ${SCHEMA_VERSION} is not implemented`,
  );
};

/**
 * 确保库内 27 张表齐备并写入 schema_version 标记。
 *
 * 行为：
 * - 全新空库：建全部表 + 写入版本标记（单事务，避免「建表成功但标记丢失」的中间态）。
 * - 已有库且版本等于 SCHEMA_VERSION：幂等重放 DDL（CREATE ... IF NOT EXISTS 自愈缺表）。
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
    throw new Error(
      `SQLite schema version ${existingVersion} is newer than supported version ${SCHEMA_VERSION}; refusing to open a newer database with older code`,
    );
  }

  const needsUpgrade = existingVersion !== null && existingVersion < SCHEMA_VERSION;
  if (needsUpgrade) {
    applySchemaUpgrades(existingVersion);
  }

  const apply = db.transaction(() => {
    for (const ddl of SCHEMA_DDL) {
      db.exec(ddl);
    }
    if (existingVersion === null || needsUpgrade) {
      db.prepare(SCHEMA_VERSION_WRITE_SQL).run(JSON.stringify(SCHEMA_VERSION));
    }
  });
  apply();
};
