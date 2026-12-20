/**
 * 集合编解码层（提交切片 S1，依据 docs/plans/2026-10-18-storage-sqlite-migration-plan.md §8.1 步骤 4）。
 *
 * 职责：DBData 各集合 ⇄ SQLite 行的双向编解码。
 * - 数组集合：每条记录一行，payload = JSON.stringify(记录)（唯一真源，全保真）；
 *   ext_id / date / status / type 列由 `schema.ts` 的 COLLECTION_EXTRACTORS 字段路径提取（信息性索引）。
 * - journals：日期键对象映射，一行一篇（date 主键 + payload）。
 * - settings：顶层字段逐键一行进 settings_kv；undefined ⇄ 空表。
 *
 * 保真语义：payload 是记录真源，列值不参与真源判定；JSON 不可表示的结构（函数、循环引用）
 * 在 encode 阶段由 JSON.stringify 抛错，调用方依赖事务回滚保证库内容不变。
 */
import type { AppSettings, DBData } from '../../src/types';
import {
  COLLECTION_EXTRACTORS,
  type ArrayCollection,
  type CollectionFieldExtractor,
} from './schema';

/** 按点号路径读取嵌套字段值；任一层缺失返回 undefined。 */
export const readFieldPath = (record: unknown, fieldPath: string): unknown => {
  if (typeof record !== 'object' || record === null) return undefined;

  let current: unknown = record;
  for (const segment of fieldPath.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
};

/**
 * 单个列值归一化：undefined / null → NULL（字符串 null）；
 * 布尔 → 'true' / 'false'；有限数字 → 十进制文本；字符串原样；
 * 其余复杂结构不进索引列（真源仍在 payload），返回 NULL。
 */
export const normalizeColumnValue = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value.trim().length > 0 ? value : null;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  return null;
};

/** 从记录中按抽取配置提取单个列值；fieldPath 缺省返回 NULL。 */
export const extractColumnValue = (
  record: unknown,
  fieldPath: string | undefined,
): string | null => {
  if (fieldPath === undefined) return null;
  return normalizeColumnValue(readFieldPath(record, fieldPath));
};

/** 实体表一行（encode 产物 / decode 输入）。seq 由 SQLite 自增，读回时用于恢复数组顺序。 */
export interface EntityRow {
  seq?: number;
  ext_id: string | null;
  date: string | null;
  status: string | null;
  type: string | null;
  payload: string;
}

/** 单条记录 → 实体表行（payload 全保真 + 列化字段提取）。 */
export const encodeEntityRow = (collection: ArrayCollection, record: unknown): EntityRow => {
  const extractor: CollectionFieldExtractor = COLLECTION_EXTRACTORS[collection];
  return {
    ext_id: extractColumnValue(record, extractor.extId),
    date: extractColumnValue(record, extractor.date),
    status: extractColumnValue(record, extractor.status),
    type: extractColumnValue(record, extractor.type),
    payload: JSON.stringify(record),
  };
};

/** 数组集合 → 实体表行序列（保持数组顺序；undefined 视为空数组）。 */
export const encodeEntityRows = (
  collection: ArrayCollection,
  records: readonly unknown[] | undefined,
): EntityRow[] => (records ?? []).map((record) => encodeEntityRow(collection, record));

/** 实体表行序列 → 数组集合（按 payload JSON.parse，按 seq 升序恢复写入时的数组顺序；单行损坏时记录错误并跳过，避免整库被误丢弃）。 */
export const decodeEntityRows = (
  rows: ReadonlyArray<{ seq?: number | null; payload: string }>,
): unknown[] => {
  const sorted = [...rows].sort((left, right) => (left.seq ?? 0) - (right.seq ?? 0));
  const result: unknown[] = [];
  for (const row of sorted) {
    try {
      result.push(JSON.parse(row.payload) as unknown);
    } catch (error) {
      console.error(
        `[collectionCodec] Skipping corrupt entity row (seq=${row.seq ?? 'unknown'}):`,
        error,
      );
    }
  }
  return result;
};

/** journals 表一行。 */
export interface JournalRow {
  date: string;
  payload: string;
}

/** journals 日期键对象映射 → 行序列（键为日期，payload 为日记对象原文）。 */
export const encodeJournals = (map: DBData['journals'] | undefined): JournalRow[] =>
  Object.entries(map ?? {}).map(([date, journal]) => ({
    date,
    payload: JSON.stringify(journal),
  }));

/** journals 行序列 → 日期键对象映射（键取行主键 date；单行损坏时跳过并记录错误）。 */
export const decodeJournals = (
  rows: ReadonlyArray<{ date: string; payload: string }>,
): DBData['journals'] => {
  const map: DBData['journals'] = {};
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.payload) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        map[row.date] = parsed as DBData['journals'][string];
      } else {
        console.error(`[collectionCodec] Skipping non-object journal row (date=${row.date})`);
      }
    } catch (error) {
      console.error(`[collectionCodec] Skipping corrupt journal row (date=${row.date}):`, error);
    }
  }
  return map;
};

/** settings_kv 表一行（key = settings 顶层字段名，value = 该字段 JSON 文本）。 */
export interface SettingsKvRow {
  key: string;
  value: string;
}

/**
 * settings 对象 → settings_kv 行序列；顶层字段值为 undefined 的键跳过（不可 JSON 序列化）。
 * settings 为 undefined 时返回空数组（对应空表语义）。
 */
export const encodeSettings = (settings: AppSettings | undefined): SettingsKvRow[] => {
  if (settings === undefined) return [];
  return Object.entries(settings)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => ({ key, value: JSON.stringify(value) }));
};

/** settings_kv 行序列 → settings 对象；空表返回 undefined（与 db:clear-all 语义对齐；单键损坏时跳过并记录错误）。 */
export const decodeSettings = (
  rows: ReadonlyArray<{ key: string; value: string }>,
): AppSettings | undefined => {
  if (rows.length === 0) return undefined;

  const settings: Record<string, unknown> = {};
  for (const row of rows) {
    try {
      settings[row.key] = JSON.parse(row.value) as unknown;
    } catch (error) {
      console.error(`[collectionCodec] Skipping corrupt settings row (key=${row.key}):`, error);
    }
  }
  // 存储边界处的受控断言：settings_kv 的键级内容由 encodeSettings 按原对象逐键写出
  return settings as unknown as AppSettings;
};
