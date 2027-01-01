import {
  DEFAULT_SETTINGS,
  mergeSettingsPatch,
  normalizeSettings,
} from '@desktop-core/shared/settings';
import type {
  AppSettings,
  AppSettingsPatch,
  DailyJournal,
  DBData,
} from '@desktop-core/types/index';
import {
  ARRAY_COLLECTIONS,
  COLLECTION_EXTRACTORS,
  MAX_VALID_DATE_MS,
  SYNC_EXCLUDED_COLLECTIONS,
  type ArrayCollection,
} from './schema';
import type { MobileSqlDriver } from './sqliteDriver';

const DANGEROUS_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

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

export type ArrayCollectionItem<K extends ArrayCollection> =
  NonNullable<DBData[K]> extends ReadonlyArray<infer U> ? U : never;

export interface CollectionRepositoryOptions {
  now?: () => string;
}

export interface ListCollectionOptions {
  includeDeleted?: boolean;
}

export interface CollectionRepository {
  upsertEntity: <K extends ArrayCollection>(
    collection: K,
    item: ArrayCollectionItem<K>,
  ) => Promise<ArrayCollectionItem<K>>;
  softDeleteEntity: (
    collection: ArrayCollection,
    id: string,
    deletedAt?: string,
  ) => Promise<boolean>;
  restoreEntity: (
    collection: ArrayCollection,
    id: string,
    restoredAt?: string,
  ) => Promise<boolean>;
  getEntityById: <K extends ArrayCollection>(
    collection: K,
    id: string,
  ) => Promise<ArrayCollectionItem<K> | null>;
  listCollection: <K extends ArrayCollection>(
    collection: K,
    options?: ListCollectionOptions,
  ) => Promise<Array<ArrayCollectionItem<K>>>;
  listChangesSince: <K extends ArrayCollection>(
    collection: K,
    sinceIso?: string,
  ) => Promise<Array<ArrayCollectionItem<K>>>;
  upsertJournal: (
    date: string,
    patch: Partial<DailyJournal> & { lifeLog: string },
  ) => Promise<DailyJournal>;
  getJournals: () => Promise<DBData['journals']>;
  listJournalChangesSince: (sinceIso?: string) => Promise<DailyJournal[]>;
  getSettings: () => Promise<AppSettings>;
  updateSettings: (patch: AppSettingsPatch) => Promise<AppSettings>;
  getSnapshot: () => Promise<DBData>;
  replaceAllFromSnapshot: (snapshot: DBData, tx?: MobileSqlDriver) => Promise<void>;
}

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isValidDateMs = (value: number): boolean =>
  Number.isFinite(value) && Math.abs(value) <= MAX_VALID_DATE_MS;

const normalizeUtcIso = (raw: string | null | undefined): string | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return isValidDateMs(ms) ? new Date(ms).toISOString() : null;
};

const readFieldPath = (record: unknown, fieldPath: string): unknown => {
  if (!isPlainObject(record)) return undefined;
  let current: unknown = record;
  for (const segment of fieldPath.split('.')) {
    if (!isPlainObject(current)) return undefined;
    current = current[segment];
  }
  return current;
};

const normalizeColumnValue = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value.trim().length > 0 ? value : null;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  return null;
};

const extractColumnValue = (record: unknown, fieldPath: string | undefined): string | null => {
  if (!fieldPath) return null;
  return normalizeColumnValue(readFieldPath(record, fieldPath));
};

const extractUpdatedAtColumn = (record: unknown): string | null => {
  const maxMs = extractRecordTimestampMs(record);
  return maxMs !== null ? new Date(maxMs).toISOString() : null;
};

const extractDeletedAtColumn = (record: unknown): string | null => {
  if (!isPlainObject(record)) return null;
  const raw = record.deletedAt;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return normalizeUtcIso(raw);
  }
  return null;
};

const normalizeNumericEntityId = (collection: ArrayCollection, record: unknown): unknown => {
  const extIdField = COLLECTION_EXTRACTORS[collection].extId;
  if (!extIdField || extIdField.includes('.') || !isPlainObject(record)) {
    return record;
  }
  const rawId = record[extIdField];
  if (typeof rawId === 'number' && Number.isFinite(rawId)) {
    return { ...record, [extIdField]: String(rawId) };
  }
  return record;
};

const extractRecordTimestampMs = (record: unknown): number | null => {
  if (!isPlainObject(record)) return null;
  let maxMs: number | null = null;
  for (const field of RECENCY_FIELDS) {
    const raw = record[field];
    let parsedMs: number | null = null;
    if (typeof raw === 'string' && raw.trim().length > 0) {
      const parsed = Date.parse(raw.trim());
      if (isValidDateMs(parsed)) {
        parsedMs = parsed;
      }
    } else if (typeof raw === 'number' && isValidDateMs(raw)) {
      parsedMs = raw;
    }
    if (parsedMs !== null && (maxMs === null || parsedMs > maxMs)) {
      maxMs = parsedMs;
    }
  }
  return maxMs;
};

const deduplicateRecords = (
  collection: ArrayCollection,
  records: readonly unknown[] | undefined,
): unknown[] => {
  if (!Array.isArray(records) || records.length === 0) return [];

  if (collection === 'dailyStats') {
    const deduped: unknown[] = [];
    const indexByDate = new Map<string, number>();
    for (const raw of records) {
      const dateKey = extractColumnValue(raw, 'date');
      if (dateKey === null) {
        deduped.push(raw);
        continue;
      }
      const existingIdx = indexByDate.get(dateKey);
      if (existingIdx === undefined) {
        indexByDate.set(dateKey, deduped.length);
        deduped.push(raw);
      } else {
        const prevDur = isPlainObject(deduped[existingIdx]) && typeof deduped[existingIdx].focusDuration === 'number'
          ? (deduped[existingIdx].focusDuration as number)
          : Number.NEGATIVE_INFINITY;
        const nextDur = isPlainObject(raw) && typeof raw.focusDuration === 'number'
          ? (raw.focusDuration as number)
          : Number.NEGATIVE_INFINITY;
        if (nextDur >= prevDur) {
          deduped[existingIdx] = raw;
        }
      }
    }
    return deduped;
  }

  const extIdField = COLLECTION_EXTRACTORS[collection].extId;
  if (!extIdField) return [...records];

  const deduped: unknown[] = [];
  const indexById = new Map<string, number>();
  for (const raw of records) {
    const normalized = normalizeNumericEntityId(collection, raw);
    const extId = extractColumnValue(normalized, extIdField);
    if (extId === null) {
      deduped.push(normalized);
      continue;
    }
    const existingIdx = indexById.get(extId);
    if (existingIdx === undefined) {
      indexById.set(extId, deduped.length);
      deduped.push(normalized);
    } else {
      const prevTs = extractRecordTimestampMs(deduped[existingIdx]);
      const nextTs = extractRecordTimestampMs(normalized);
      if (prevTs === null || (nextTs !== null && nextTs >= prevTs)) {
        deduped[existingIdx] = normalized;
      }
    }
  }
  return deduped;
};

interface SeqRow {
  seq: number;
}

interface PayloadRow {
  payload: string;
}

interface KvRow {
  key: string;
  value: string;
}

interface JournalSqlRow {
  date: string;
  payload: string;
}

export function createCollectionRepository(
  driver: MobileSqlDriver,
  options?: CollectionRepositoryOptions,
): CollectionRepository {
  const getNowIso = options?.now ?? (() => new Date().toISOString());

  const upsertSingleRaw = async (
    collection: ArrayCollection,
    rawItem: unknown,
    db: MobileSqlDriver = driver,
  ): Promise<unknown> => {
    const normalized = normalizeNumericEntityId(collection, rawItem);
    const extractor = COLLECTION_EXTRACTORS[collection];
    const extId = extractColumnValue(normalized, extractor.extId);
    const dateVal = extractColumnValue(normalized, extractor.date);
    const statusVal = extractColumnValue(normalized, extractor.status);
    const typeVal = extractColumnValue(normalized, extractor.type);
    const updatedAtVal = extractUpdatedAtColumn(normalized) ?? normalizeUtcIso(getNowIso());
    const deletedAtVal = extractDeletedAtColumn(normalized);
    const payload = JSON.stringify(normalized);

    if (extId !== null) {
      const existing = await db.getFirstAsync<SeqRow>(
        `SELECT seq FROM "${collection}" WHERE ext_id = ? LIMIT 1`,
        [extId],
      );
      if (existing) {
        await db.runAsync(
          `UPDATE "${collection}" SET date = ?, status = ?, type = ?, updated_at = ?, deleted_at = ?, payload = ? WHERE seq = ?`,
          [dateVal, statusVal, typeVal, updatedAtVal, deletedAtVal, payload, existing.seq],
        );
        return normalized;
      }
    } else if (collection === 'dailyStats' && dateVal !== null) {
      const existing = await db.getFirstAsync<SeqRow>(
        `SELECT seq FROM "${collection}" WHERE date = ? LIMIT 1`,
        [dateVal],
      );
      if (existing) {
        await db.runAsync(
          `UPDATE "${collection}" SET status = ?, type = ?, updated_at = ?, deleted_at = ?, payload = ? WHERE seq = ?`,
          [statusVal, typeVal, updatedAtVal, deletedAtVal, payload, existing.seq],
        );
        return normalized;
      }
    }

    await db.runAsync(
      `INSERT INTO "${collection}" (ext_id, date, status, type, updated_at, deleted_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [extId, dateVal, statusVal, typeVal, updatedAtVal, deletedAtVal, payload],
    );
    return normalized;
  };

  const writeSettingsRows = async (
    settings: AppSettings,
    db: MobileSqlDriver = driver,
  ): Promise<void> => {
    await db.runAsync('DELETE FROM "settings_kv"');
    for (const [key, value] of Object.entries(settings)) {
      if (DANGEROUS_OBJECT_KEYS.has(key) || value === undefined) continue;
      await db.runAsync(
        'INSERT OR REPLACE INTO "settings_kv" (key, value) VALUES (?, ?)',
        [key, JSON.stringify(value)],
      );
    }
  };

  const getSettings = async (db: MobileSqlDriver = driver): Promise<AppSettings> => {
    const rows = await db.getAllAsync<KvRow>('SELECT key, value FROM "settings_kv"');
    if (rows.length === 0) {
      return normalizeSettings(DEFAULT_SETTINGS).settings;
    }
    const raw: Record<string, unknown> = {};
    for (const row of rows) {
      if (DANGEROUS_OBJECT_KEYS.has(row.key)) continue;
      try {
        raw[row.key] = JSON.parse(row.value) as unknown;
      } catch {
        // 跳过损坏的单键配置，交由 normalizeSettings 补齐默认值。
      }
    }
    return normalizeSettings(raw).settings;
  };

  const getJournals = async (db: MobileSqlDriver = driver): Promise<DBData['journals']> => {
    const rows = await db.getAllAsync<JournalSqlRow>(
      'SELECT date, payload FROM "journals" ORDER BY date ASC',
    );
    const map: DBData['journals'] = {};
    for (const row of rows) {
      if (DANGEROUS_OBJECT_KEYS.has(row.date)) continue;
      try {
        const parsed = JSON.parse(row.payload) as unknown;
        if (isPlainObject(parsed)) {
          map[row.date] = parsed as unknown as DailyJournal;
        }
      } catch {
        // 跳过损坏的单行日记。
      }
    }
    return map;
  };

  const listCollection = async <K extends ArrayCollection>(
    collection: K,
    listOptions?: ListCollectionOptions,
    db: MobileSqlDriver = driver,
  ): Promise<Array<ArrayCollectionItem<K>>> => {
    const includeDeleted = listOptions?.includeDeleted ?? true;
    const sql = includeDeleted
      ? `SELECT payload FROM "${collection}" ORDER BY seq ASC`
      : `SELECT payload FROM "${collection}" WHERE deleted_at IS NULL ORDER BY seq ASC`;
    const rows = await db.getAllAsync<PayloadRow>(sql);
    const items: Array<ArrayCollectionItem<K>> = [];
    for (const row of rows) {
      try {
        items.push(JSON.parse(row.payload) as ArrayCollectionItem<K>);
      } catch {
        // 跳过单行损坏数据，避免整集合读取失败。
      }
    }
    return items;
  };

  return {
    async upsertEntity<K extends ArrayCollection>(
      collection: K,
      item: ArrayCollectionItem<K>,
    ): Promise<ArrayCollectionItem<K>> {
      const saved = await driver.withTransactionAsync((tx) =>
        upsertSingleRaw(collection, clone(item), tx),
      );
      return clone(saved as ArrayCollectionItem<K>);
    },

    async softDeleteEntity(collection, id, deletedAt) {
      const ts =
        normalizeUtcIso(deletedAt) ??
        normalizeUtcIso(getNowIso()) ??
        new Date().toISOString();
      return driver.withTransactionAsync(async (tx) => {
        const row = await tx.getFirstAsync<{ seq: number; payload: string }>(
          `SELECT seq, payload FROM "${collection}" WHERE ext_id = ? LIMIT 1`,
          [id],
        );
        if (!row) return false;
        const parsed = JSON.parse(row.payload) as Record<string, unknown>;
        const next: Record<string, unknown> = {
          ...parsed,
          deletedAt: ts,
          updatedAt: ts,
        };
        const extractor = COLLECTION_EXTRACTORS[collection];
        await tx.runAsync(
          `UPDATE "${collection}" SET date = ?, status = ?, type = ?, updated_at = ?, deleted_at = ?, payload = ? WHERE seq = ?`,
          [
            extractColumnValue(next, extractor.date),
            extractColumnValue(next, extractor.status),
            extractColumnValue(next, extractor.type),
            ts,
            ts,
            JSON.stringify(next),
            row.seq,
          ],
        );
        return true;
      });
    },

    async restoreEntity(collection, id, restoredAt) {
      const ts =
        normalizeUtcIso(restoredAt) ??
        normalizeUtcIso(getNowIso()) ??
        new Date().toISOString();
      return driver.withTransactionAsync(async (tx) => {
        const row = await tx.getFirstAsync<{ seq: number; payload: string }>(
          `SELECT seq, payload FROM "${collection}" WHERE ext_id = ? LIMIT 1`,
          [id],
        );
        if (!row) return false;
        const parsed = JSON.parse(row.payload) as Record<string, unknown>;
        const next: Record<string, unknown> = {
          ...parsed,
          deletedAt: null,
          updatedAt: ts,
        };
        const extractor = COLLECTION_EXTRACTORS[collection];
        await tx.runAsync(
          `UPDATE "${collection}" SET date = ?, status = ?, type = ?, updated_at = ?, deleted_at = NULL, payload = ? WHERE seq = ?`,
          [
            extractColumnValue(next, extractor.date),
            extractColumnValue(next, extractor.status),
            extractColumnValue(next, extractor.type),
            ts,
            JSON.stringify(next),
            row.seq,
          ],
        );
        return true;
      });
    },

    async getEntityById<K extends ArrayCollection>(
      collection: K,
      id: string,
    ): Promise<ArrayCollectionItem<K> | null> {
      const row = await driver.getFirstAsync<PayloadRow>(
        `SELECT payload FROM "${collection}" WHERE ext_id = ? LIMIT 1`,
        [id],
      );
      if (!row) return null;
      return JSON.parse(row.payload) as ArrayCollectionItem<K>;
    },

    listCollection: (collection, listOptions) => listCollection(collection, listOptions, driver),

    async listChangesSince<K extends ArrayCollection>(
      collection: K,
      sinceIso?: string,
    ): Promise<Array<ArrayCollectionItem<K>>> {
      if (SYNC_EXCLUDED_COLLECTIONS.has(collection)) {
        return [];
      }
      const normalizedSince = normalizeUtcIso(sinceIso);
      const rows = normalizedSince
        ? await driver.getAllAsync<PayloadRow>(
            `SELECT payload FROM "${collection}" WHERE updated_at IS NULL OR updated_at > ? ORDER BY updated_at ASC, seq ASC`,
            [normalizedSince],
          )
        : await driver.getAllAsync<PayloadRow>(
            `SELECT payload FROM "${collection}" ORDER BY updated_at ASC, seq ASC`,
          );
      const items: Array<ArrayCollectionItem<K>> = [];
      for (const row of rows) {
        try {
          items.push(JSON.parse(row.payload) as ArrayCollectionItem<K>);
        } catch {
          // 跳过单行损坏数据，避免增量同步读取中断。
        }
      }
      return items;
    },

    async upsertJournal(date, patch) {
      if (DANGEROUS_OBJECT_KEYS.has(date)) {
        throw new Error(`Refusing unsafe journal date key: ${date}`);
      }
      const saved = await driver.withTransactionAsync(async (tx) => {
        const existingRow = await tx.getFirstAsync<PayloadRow>(
          'SELECT payload FROM "journals" WHERE date = ? LIMIT 1',
          [date],
        );
        const prev = existingRow
          ? (JSON.parse(existingRow.payload) as Partial<DailyJournal>)
          : undefined;
        const fallbackNow = normalizeUtcIso(getNowIso()) ?? new Date().toISOString();
        const normalizedUpdatedAt = normalizeUtcIso(patch.updatedAt) ?? fallbackNow;
        const next: DailyJournal = {
          ...prev,
          ...patch,
          date,
          lifeLog: patch.lifeLog,
          showInLibrary: patch.showInLibrary ?? prev?.showInLibrary ?? true,
          mood: patch.mood ?? prev?.mood,
          starred: patch.starred ?? prev?.starred ?? false,
          updatedAt: normalizedUpdatedAt,
        };
        await tx.runAsync(
          'INSERT OR REPLACE INTO "journals" (date, updated_at, payload) VALUES (?, ?, ?)',
          [date, normalizedUpdatedAt, JSON.stringify(next)],
        );
        return next;
      });
      return clone(saved);
    },

    getJournals: () => getJournals(driver),

    async listJournalChangesSince(sinceIso?: string) {
      const normalizedSince = normalizeUtcIso(sinceIso);
      const rows = normalizedSince
        ? await driver.getAllAsync<JournalSqlRow>(
            'SELECT date, payload FROM "journals" WHERE updated_at IS NULL OR updated_at > ? ORDER BY updated_at ASC, date ASC',
            [normalizedSince],
          )
        : await driver.getAllAsync<JournalSqlRow>(
            'SELECT date, payload FROM "journals" ORDER BY date ASC',
          );
      const journals: DailyJournal[] = [];
      for (const row of rows) {
        if (DANGEROUS_OBJECT_KEYS.has(row.date)) continue;
        try {
          const parsed = JSON.parse(row.payload) as unknown;
          if (isPlainObject(parsed)) {
            journals.push(parsed as unknown as DailyJournal);
          }
        } catch {
          // 跳过损坏的单行日记，避免增量同步读取中断。
        }
      }
      return journals;
    },

    getSettings: () => getSettings(driver),

    async updateSettings(patch) {
      const saved = await driver.withTransactionAsync(async (tx) => {
        const current = await getSettings(tx);
        const merged = mergeSettingsPatch(current, patch);
        await writeSettingsRows(merged, tx);
        return merged;
      });
      return clone(saved);
    },

    async getSnapshot(): Promise<DBData> {
      return driver.withTransactionAsync(async (tx) => {
        const snapshot: Record<string, unknown> = {};
        for (const collection of ARRAY_COLLECTIONS) {
          snapshot[collection] = await listCollection(
            collection,
            { includeDeleted: true },
            tx,
          );
        }
        snapshot.journals = await getJournals(tx);
        snapshot.settings = await getSettings(tx);
        return snapshot as unknown as DBData;
      });
    },

    async replaceAllFromSnapshot(snapshot: DBData, tx?: MobileSqlDriver): Promise<void> {
      const execute = async (db: MobileSqlDriver): Promise<void> => {
        const rawSnapshot = snapshot as unknown as Record<string, unknown>;
        for (const collection of ARRAY_COLLECTIONS) {
          await db.runAsync(`DELETE FROM "${collection}"`);
          const records = Array.isArray(rawSnapshot[collection])
            ? deduplicateRecords(
                collection,
                (rawSnapshot[collection] as unknown[]).filter(
                  (record) => record !== undefined,
                ),
              )
            : [];
          for (const record of records) {
            if (record === undefined) continue;
            await upsertSingleRaw(collection, record, db);
          }
        }

        await db.runAsync('DELETE FROM "journals"');
        const journals = snapshot.journals ?? {};
        const fallbackNow = normalizeUtcIso(getNowIso()) ?? new Date().toISOString();
        for (const [date, journal] of Object.entries(journals)) {
          if (DANGEROUS_OBJECT_KEYS.has(date) || !isPlainObject(journal)) continue;
          const updatedAt =
            typeof journal.updatedAt === 'string'
              ? (normalizeUtcIso(journal.updatedAt) ?? fallbackNow)
              : fallbackNow;
          await db.runAsync(
            'INSERT OR REPLACE INTO "journals" (date, updated_at, payload) VALUES (?, ?, ?)',
            [date, updatedAt, JSON.stringify(journal)],
          );
        }

        if (snapshot.settings) {
          const normalized = normalizeSettings(snapshot.settings).settings;
          await writeSettingsRows(normalized, db);
        } else {
          await db.runAsync('DELETE FROM "settings_kv"');
        }
      };

      if (tx) {
        await execute(tx);
        return;
      }
      await driver.withTransactionAsync(execute);
    },
  };
}
