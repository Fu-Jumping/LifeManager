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
  ARRAY_COLLECTIONS,
  COLLECTION_EXTRACTORS,
  type ArrayCollection,
  type CollectionFieldExtractor,
} from './schema';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const RECORD_RECENCY_FIELDS = [
  'updatedAt',
  'executedAt',
  'generatedAt',
  'lastUsedAt',
  'createdAt',
] as const;

const extractRecordTimestampMs = (record: unknown): number | null => {
  if (!isPlainObject(record)) return null;
  for (const field of RECORD_RECENCY_FIELDS) {
    const raw = record[field];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    } else if (typeof raw === 'number' && Number.isFinite(raw)) {
      return raw;
    }
  }
  return null;
};

const normalizeNumericEntityId = (
  record: unknown,
  extIdField: string,
): unknown => {
  if (!isPlainObject(record) || extIdField.includes('.')) {
    return record;
  }
  const rawId = record[extIdField];
  if (typeof rawId === 'number' && Number.isFinite(rawId)) {
    return {
      ...record,
      [extIdField]: String(rawId),
    };
  }
  return record;
};

const shouldReplaceDuplicateEntity = (
  existing: unknown,
  candidate: unknown,
): boolean => {
  const existingValid = isPlainObject(existing);
  const candidateValid = isPlainObject(candidate);
  if (candidateValid && !existingValid) return true;
  if (!candidateValid && existingValid) return false;

  const existingTs = extractRecordTimestampMs(existing);
  const candidateTs = extractRecordTimestampMs(candidate);
  if (existingTs !== null && candidateTs !== null) {
    if (candidateTs !== existingTs) {
      return candidateTs > existingTs;
    }
    return true;
  }
  if (candidateTs !== null && existingTs === null) {
    return true;
  }
  if (existingTs !== null && candidateTs === null) {
    return false;
  }

  return true;
};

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

const extractFiniteFocusDuration = (record: unknown): number => {
  if (!isPlainObject(record)) return Number.NEGATIVE_INFINITY;
  const raw = record.focusDuration;
  return typeof raw === 'number' && Number.isFinite(raw)
    ? raw
    : Number.NEGATIVE_INFINITY;
};

const shouldReplaceDuplicateDailyStat = (
  existing: unknown,
  candidate: unknown,
): boolean => {
  const existingValid = isPlainObject(existing);
  const candidateValid = isPlainObject(candidate);
  if (candidateValid && !existingValid) return true;
  if (!candidateValid && existingValid) return false;

  const existingDuration = extractFiniteFocusDuration(existing);
  const candidateDuration = extractFiniteFocusDuration(candidate);
  return candidateDuration >= existingDuration;
};

const extractNormalizedDailyStatsDate = (
  record: unknown,
  dateField: string,
): string | null => {
  const rawDate = readFieldPath(record, dateField);
  if (typeof rawDate === 'string') {
    const trimmed = rawDate.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return normalizeColumnValue(rawDate);
};

export interface CorruptRowInfo {
  table: string;
  key: string;
  rawPayload: string;
  error: string;
  detectedAt: string;
}

const formatCorruptRowError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * 单个实体集合按 SQLite `ext_id` 口径（以及 `dailyStats` 的 `date` 口径）去重，
 * 同时用于加载 / 导入 / 旧版 JSON 迁移边界以及实时写入规范化（`normalizeStoredDBSnapshot` / `normalizeUpdatedCollections`），
 * 以保证 SQLite 与 JSON 双端的主键唯一性（`SqliteStore` 写入前依赖该去重避免 UNIQUE 约束冲突）：
 * - 普通实体集合使用与 `encodeEntityRow` 一致的 `extractColumnValue` 归一化键（如数字 `1` 与字符串 `'1'` 视为同一主键），
 *   冲突时优先保留时间戳更新的有效记录，时间相同或无时间戳时后出现记录胜出；
 * - `dailyStats`（无 `ext_id`，以 `date` 为业务键）按归一化日期去重，冲突时保留有限 `focusDuration` 更大的记录（相等或缺失时后者胜出）；
 * - 顶层有限数字主键统一转为字符串，与 SQLite `ext_id` 文本列及前端字符串 `id` 保持一致。
 */
export const deduplicateEntityRecords = (
  collection: ArrayCollection,
  records: readonly unknown[] | undefined,
): unknown[] => {
  if (!Array.isArray(records) || records.length === 0) {
    return [];
  }

  if (collection === 'dailyStats') {
    const dateField = COLLECTION_EXTRACTORS[collection].date ?? 'date';
    const deduped: unknown[] = [];
    const indexByDate = new Map<string, number>();

    for (const rawRecord of records) {
      const dateKey = extractNormalizedDailyStatsDate(rawRecord, dateField);
      if (dateKey === null) {
        deduped.push(rawRecord);
        continue;
      }

      const normalizedRecord =
        isPlainObject(rawRecord)
        && !dateField.includes('.')
        && typeof rawRecord[dateField] === 'string'
        && rawRecord[dateField] !== dateKey
          ? { ...rawRecord, [dateField]: dateKey }
          : rawRecord;

      const existingIndex = indexByDate.get(dateKey);
      if (existingIndex === undefined) {
        indexByDate.set(dateKey, deduped.length);
        deduped.push(normalizedRecord);
        continue;
      }

      if (shouldReplaceDuplicateDailyStat(deduped[existingIndex], normalizedRecord)) {
        deduped[existingIndex] = normalizedRecord;
      }
    }

    return deduped;
  }

  const extIdField = COLLECTION_EXTRACTORS[collection].extId;
  if (!extIdField) {
    return [...records];
  }

  const deduped: unknown[] = [];
  const indexByExtId = new Map<string, number>();

  for (const rawRecord of records) {
    const extId = extractColumnValue(rawRecord, extIdField);
    const normalizedRecord = normalizeNumericEntityId(rawRecord, extIdField);

    if (extId === null) {
      deduped.push(normalizedRecord);
      continue;
    }

    const existingIndex = indexByExtId.get(extId);
    if (existingIndex === undefined) {
      indexByExtId.set(extId, deduped.length);
      deduped.push(normalizedRecord);
      continue;
    }

    if (shouldReplaceDuplicateEntity(deduped[existingIndex], normalizedRecord)) {
      deduped[existingIndex] = normalizedRecord;
    }
  }

  return deduped;
};

/**
 * 对快照中的全部 24 张实体集合执行主键去重与数字 ID 字符串化。
 * 若输入中无重复或数字 ID，则返回原引用（不产生多余拷贝）。
 */
export const deduplicateEntityCollections = <T extends Partial<DBData>>(data: T): T => {
  if (!isPlainObject(data)) {
    return data;
  }

  let changed = false;
  const next: Record<string, unknown> = { ...data };

  for (const collection of ARRAY_COLLECTIONS) {
    const current = next[collection];
    if (!Array.isArray(current)) {
      continue;
    }
    const deduped = deduplicateEntityRecords(collection, current);
    const hasDiff =
      deduped.length !== current.length ||
      deduped.some((item, index) => item !== current[index]);
    if (hasDiff) {
      next[collection] = deduped;
      changed = true;
    }
  }

  return changed ? (next as T) : data;
};

/** 实体表行序列 → 数组集合（按 payload JSON.parse，按 seq 升序恢复写入时的数组顺序；单行损坏时记录错误并跳过，避免整库被误丢弃）。 */
export const decodeEntityRows = (
  rows: ReadonlyArray<{ seq?: number | null; payload: string }>,
  onCorruptRow?: (entry: CorruptRowInfo) => void,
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
      onCorruptRow?.({
        table: 'entity',
        key: row.seq !== undefined && row.seq !== null ? String(row.seq) : 'unknown',
        rawPayload: row.payload,
        error: formatCorruptRowError(error),
        detectedAt: new Date().toISOString(),
      });
    }
  }
  return result;
};

/** journals 表一行。 */
export interface JournalRow {
  date: string;
  payload: string;
}

export const DANGEROUS_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

/** journals 日期键对象映射 → 行序列（键为日期，payload 为日记对象原文；过滤原型污染危险键）。 */
export const encodeJournals = (map: DBData['journals'] | undefined): JournalRow[] =>
  Object.entries(map ?? {})
    .filter(([date]) => !DANGEROUS_OBJECT_KEYS.has(date))
    .map(([date, journal]) => ({
      date,
      payload: JSON.stringify(journal),
    }));

/** journals 行序列 → 日期键对象映射（键取行主键 date；单行损坏时跳过并记录错误）。 */
export const decodeJournals = (
  rows: ReadonlyArray<{ date: string; payload: string }>,
  onCorruptRow?: (entry: CorruptRowInfo) => void,
): DBData['journals'] => {
  const map: DBData['journals'] = {};
  for (const row of rows) {
    if (DANGEROUS_OBJECT_KEYS.has(row.date)) {
      console.error(`[collectionCodec] Skipping unsafe journal key (date=${row.date})`);
      onCorruptRow?.({
        table: 'journals',
        key: row.date,
        rawPayload: row.payload,
        error: `Unsafe object key: ${row.date}`,
        detectedAt: new Date().toISOString(),
      });
      continue;
    }
    try {
      const parsed = JSON.parse(row.payload) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        map[row.date] = parsed as DBData['journals'][string];
      } else {
        console.error(`[collectionCodec] Skipping non-object journal row (date=${row.date})`);
        onCorruptRow?.({
          table: 'journals',
          key: row.date,
          rawPayload: row.payload,
          error: 'Expected plain object journal payload',
          detectedAt: new Date().toISOString(),
        });
      }
    } catch (error) {
      console.error(`[collectionCodec] Skipping corrupt journal row (date=${row.date}):`, error);
      onCorruptRow?.({
        table: 'journals',
        key: row.date,
        rawPayload: row.payload,
        error: formatCorruptRowError(error),
        detectedAt: new Date().toISOString(),
      });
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
    .filter(([key, value]) => !DANGEROUS_OBJECT_KEYS.has(key) && value !== undefined)
    .map(([key, value]) => ({ key, value: JSON.stringify(value) }));
};

/** settings_kv 行序列 → settings 对象；空表返回 undefined（与 db:clear-all 语义对齐；单键损坏时跳过并记录错误）。 */
export const decodeSettings = (
  rows: ReadonlyArray<{ key: string; value: string }>,
  onCorruptRow?: (entry: CorruptRowInfo) => void,
): AppSettings | undefined => {
  if (rows.length === 0) return undefined;

  const settings: Record<string, unknown> = {};
  for (const row of rows) {
    if (DANGEROUS_OBJECT_KEYS.has(row.key)) {
      console.error(`[collectionCodec] Skipping unsafe settings key (key=${row.key})`);
      onCorruptRow?.({
        table: 'settings_kv',
        key: row.key,
        rawPayload: row.value,
        error: `Unsafe object key: ${row.key}`,
        detectedAt: new Date().toISOString(),
      });
      continue;
    }
    try {
      settings[row.key] = JSON.parse(row.value) as unknown;
    } catch (error) {
      console.error(`[collectionCodec] Skipping corrupt settings row (key=${row.key}):`, error);
      onCorruptRow?.({
        table: 'settings_kv',
        key: row.key,
        rawPayload: row.value,
        error: formatCorruptRowError(error),
        detectedAt: new Date().toISOString(),
      });
    }
  }
  // 存储边界处的受控断言：settings_kv 的键级内容由 encodeSettings 按原对象逐键写出
  return settings as unknown as AppSettings;
};
