/**
 * JSON → SQLite 首启自动迁移器（提交切片 S2，依据 docs/plans/2026-10-18-storage-sqlite-migration-plan.md §5.3 / §8.2 步骤 1）。
 *
 * 八步流程（对应计划 §5.3）：
 * 1. 幂等判定：lifemanager.db 存在且可打开（meta.schema_version 可读）→ 直接返回，跳过迁移；
 *    存在但损坏 → 归档为 lifemanager.db.corrupt-<ts>（不删除）后重走迁移。
 * 2. 读取源：只认 db.json 本体（不扫描目录、不认 import-backup 快照）；解析失败 → 抛错走回退，源文件不动。
 * 3. 备份 + md5：复制 db.json → db.json.pre-sqlite-<ts>，写同名 .md5（内容 `<md5>  <备份文件名>`）；
 *    对副本复算 md5 与源一致才继续。
 * 4. 建库写库：SqliteStore.open（ensureSchema 建 27 张表）→ store.data = raw 解析结果（不做规范化，
 *    规范化由 setupDB 加载后的既有 diff 重写统一执行，与 JSON 路径同构）→ store.write() 单事务落库。
 * 5. 双层校验：(a) 内存比对（verifyMigration：逐集合计数 + 规范化 JSON 深比对，键序无关）；
 *    (b) 重连只读读回磁盘再比对一次，防序列化 bug。任一不等 → 删除半成品库 → 抛错。
 * 6. 写入迁移审计记录 meta.migration_from_json（源 md5、备份文件名、时间戳、应用版本、逐集合计数）。
 *    与计划 §5.3 步骤 6「随步骤 4 同一事务」的实现差异：SqliteStore（S1 切片，S2 不得改动）不暴露
 *    其内部连接，审计记录在双层校验通过后由本模块自己的短连接以单事务写入。崩溃安全不受影响：
 *    幂等 marker 是 meta.schema_version（ensureSchema 在建表同一事务写入），审计记录缺席只造成
 *    审计缺口，不造成数据风险；且「记录存在」从「数据已写」进一步收紧为「校验已通过」。
 * 7. 收口（单一备份设计）：复核备份副本 md5 与源一致后删除原 db.json——其逐字节副本
 *    db.json.pre-sqlite-<ts> 即唯一备份，不做第二次改名（fs.rename 会静默覆盖同名目标，
 *    可能吞掉备份）。删除失败（如文件被占用）不阻塞启动：权威数据与 marker 已在 SQLite。
 * 8. 失败回退：步骤 2-7 任一步抛错 → 关闭并删除半成品 lifemanager.db（若有）→ 重新抛出，
 *    源文件全程未被写；调用方（electron/db.ts）捕获后回退 legacy JSONFilePreset 路径。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { renameWithTransientRetrySync } from '../external/discovery';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { DBData } from '../../src/types';
import {
  ARRAY_COLLECTIONS,
  DB_COLLECTIONS,
  KV_COLLECTIONS,
  MAP_COLLECTIONS,
  V2_ENTITY_TABLE_NAMES,
  type ArrayCollection,
  type DBCollection,
} from './schema';
import {
  decodeEntityRows,
  decodeJournals,
  decodeSettings,
  deduplicateEntityCollections,
  deduplicateEntityRecords,
} from './collectionCodec';
import {
  isSqliteBusyOrLockedError,
  isSqliteSchemaVersionTooNewError,
} from './sqliteErrors';
import {
  removeSqliteSidecarsWithRetrySync,
  rmSyncWithTransientRetry,
} from './fsRetry';
import { SqliteStore, type StoreHandle } from './sqliteStore';

/** meta 表中迁移审计记录的键名。 */
export const MIGRATION_META_KEY = 'migration_from_json';

/** 备份文件名标记：db.json.pre-sqlite-<YYYYMMDD-HHmmss>。 */
export const BACKUP_MARKER = 'pre-sqlite-';

/** 损坏库归档文件名标记：lifemanager.db.corrupt-<YYYYMMDD-HHmmss>。 */
export const CORRUPT_MARKER = 'corrupt-';

export interface MigrationOptions {
  /** 应用版本号，写入迁移审计记录；由调用方（electron/db.ts）从 electron app 取得。 */
  appVersion?: string;
}

/** meta.migration_from_json 的记录结构（计划 §5.3 步骤 6）。 */
export interface MigrationRecord {
  sourceFile: string;
  sourceMd5: string;
  backupFile: string;
  backupMd5: string;
  migratedAt: string;
  appVersion: string;
  perCollectionCounts: Record<string, number>;
}

interface MetaRow {
  key: string;
  value: string;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const stripUtf8Bom = (raw: string): string =>
  raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;

/** 备份 / 归档文件名的时间戳段：YYYYMMDD-HHmmss（本地时间）。 */
const formatTimestamp = (date: Date): string => {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
};

const MD5_CHUNK_BYTES = 64 * 1024;

const md5File = (filePath: string): string => {
  const hash = createHash('md5');
  const buffer = Buffer.allocUnsafe(MD5_CHUNK_BYTES);
  const fd = fs.openSync(filePath, 'r');
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buffer, 0, MD5_CHUNK_BYTES, null)) > 0) {
      hash.update(buffer.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
};

/** 生成当前不存在的目标路径：同秒重名时追加 -1、-2……，避免覆盖任何既有备份 / 归档。 */
const nextAvailablePath = (basePath: string): string => {
  if (!fs.existsSync(basePath)) return basePath;
  let index = 1;
  let candidate = `${basePath}-${index}`;
  while (fs.existsSync(candidate)) {
    index += 1;
    candidate = `${basePath}-${index}`;
  }
  return candidate;
};

/**
 * 将损坏 / 无法打开的 SQLite 库归档为 `<原路径>.corrupt-<ts>`（不删除，保留现场）。
 * 供本模块步骤 1 与 electron/db.ts 分支①共用。
 */
export const archiveCorruptSqliteFile = (sqlitePath: string): string => {
  const archivePath = nextAvailablePath(
    `${sqlitePath}.${CORRUPT_MARKER}${formatTimestamp(new Date())}`,
  );
  renameWithTransientRetrySync(sqlitePath, archivePath);
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecarPath = `${sqlitePath}${suffix}`;
    if (!fs.existsSync(sidecarPath)) {
      continue;
    }
    try {
      renameWithTransientRetrySync(sidecarPath, `${archivePath}${suffix}`);
    } catch {
      rmSyncWithTransientRetry(sidecarPath);
    }
    if (fs.existsSync(sidecarPath)) {
      throw new Error(
        `Failed to clean up SQLite sidecar file after archiving corrupt database: ${sidecarPath}`,
      );
    }
  }
  return archivePath;
};

/**
 * 判断 SQLite 库是否为中断迁移或孤立建表留下的「无数据且无迁移标记」空库：
 * 当 `meta.migration_from_json` 缺席且全部 26 张数据表均为空时返回 `true`。
 */
export const isEmptyOrphanSqliteDb = (sqlitePath: string, db: Database.Database): boolean => {
  void sqlitePath;
  try {
    const hasMigrationRecord = db
      .prepare('SELECT 1 FROM "meta" WHERE key = ? LIMIT 1')
      .get(MIGRATION_META_KEY);
    if (hasMigrationRecord) {
      return false;
    }
    for (const collection of ARRAY_COLLECTIONS) {
      const row = db.prepare(`SELECT 1 FROM "${collection}" LIMIT 1`).get();
      if (row) {
        return false;
      }
    }
    if (db.prepare('SELECT 1 FROM "journals" LIMIT 1').get()) {
      return false;
    }
    if (db.prepare('SELECT 1 FROM "settings_kv" LIMIT 1').get()) {
      return false;
    }
    const existingTables = new Set(
      (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'virtual table')")
          .all() as Array<{ name: string }>
      ).map((row) => row.name),
    );
    const extraNonEmptyCheckTables = [
      ...V2_ENTITY_TABLE_NAMES,
      'agent_committed_idempotency',
      'fts_notes',
    ];
    for (const table of extraNonEmptyCheckTables) {
      if (!existingTables.has(table)) {
        continue;
      }
      if (db.prepare(`SELECT 1 FROM "${table}" LIMIT 1`).get()) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
};

/** settings 归一：空对象 `{}` 或仅含 `undefined` 键的对象与 `undefined` 等价（对应 `settings_kv` 空表语义）。 */
const normalizeSettingsValue = (value: unknown): Record<string, unknown> | undefined => {
  if (!isPlainObject(value)) return undefined;
  const definedEntries = Object.entries(value).filter(([, entryValue]) => entryValue !== undefined);
  if (definedEntries.length === 0) return undefined;
  return Object.fromEntries(definedEntries);
};

/** 单集合计数：数组取长度、journals 取键数、settings 取非 undefined 顶层键数（缺席/空对象按 0）。 */
const countCollectionValue = (collection: DBCollection, value: unknown): number => {
  if ((MAP_COLLECTIONS as readonly string[]).includes(collection)) {
    return isPlainObject(value) ? Object.keys(value).length : 0;
  }
  if ((KV_COLLECTIONS as readonly string[]).includes(collection)) {
    const normalizedSettings = normalizeSettingsValue(value);
    return normalizedSettings ? Object.keys(normalizedSettings).length : 0;
  }
  return Array.isArray(value) ? value.length : 0;
};

/** 全部 26 集合的计数表（可缺省键缺席计 0），用于审计记录与测试断言。 */
export const countCollections = (data: Partial<DBData> | null | undefined): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const collection of DB_COLLECTIONS) {
    counts[collection] = countCollectionValue(collection, data?.[collection]);
  }
  return counts;
};

const normalizeJournalsValue = (value: unknown): Record<string, unknown> => {
  if (!isPlainObject(value)) {
    return {};
  }
  const normalized: Record<string, unknown> = {};
  for (const [dateKey, entry] of Object.entries(value)) {
    if (isPlainObject(entry)) {
      normalized[dateKey] = entry;
    }
  }
  return normalized;
};

/**
 * 校验比对前的逐集合形状归一：
 * - journals 缺席/null → {}（源端同步过滤非对象条目，与 `decodeJournals` 对齐）；
 * - settings 缺席/null/空对象 `{}` → undefined（与 `decodeSettings([]) === undefined` 对齐）；
 * - 实体数组缺席/null → []；源端（deduplicateEntities=true）按 SQLite `ext_id` 口径去重。
 */
const normalizeCollectionValue = (
  collection: DBCollection,
  value: unknown,
  deduplicateEntities: boolean,
): unknown => {
  if ((MAP_COLLECTIONS as readonly string[]).includes(collection)) {
    return deduplicateEntities
      ? normalizeJournalsValue(value)
      : (isPlainObject(value) ? value : {});
  }
  if ((KV_COLLECTIONS as readonly string[]).includes(collection)) {
    return normalizeSettingsValue(value);
  }
  if (!Array.isArray(value)) {
    return [];
  }
  return deduplicateEntities
    ? deduplicateEntityRecords(collection as ArrayCollection, value)
    : value;
};

/** 迁移入库前预处理：全 24 实体集合去重 + journals 非对象条目过滤 + 空 settings `{}` 归一化为 undefined（不修改原源对象）。 */
const prepareMigrationSource = (raw: Record<string, unknown>): Record<string, unknown> => {
  const deduped = deduplicateEntityCollections(raw as Partial<DBData>) as Record<string, unknown>;
  const normalizedSettings = normalizeSettingsValue(deduped.settings);
  const hasJournals = Object.prototype.hasOwnProperty.call(deduped, 'journals');
  const normalizedJournals = hasJournals ? normalizeJournalsValue(deduped.journals) : undefined;
  const journalsChanged =
    hasJournals
    && (
      !isPlainObject(deduped.journals)
      || Object.keys(normalizedJournals!).length !== Object.keys(deduped.journals).length
    );

  if (normalizedSettings === deduped.settings && !journalsChanged) {
    return deduped;
  }
  return {
    ...deduped,
    ...(journalsChanged ? { journals: normalizedJournals } : {}),
    settings: normalizedSettings,
  };
};

/** 规范化 JSON：对象键递归排序后单次序列化，使「键序无关」的深比对成立（数组顺序保留，seq 恢复语义）。 */
const normalizeForCanonicalJson = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(normalizeForCanonicalJson);
  if (isPlainObject(value)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = normalizeForCanonicalJson(value[key]);
    }
    return sorted;
  }
  return value;
};

const canonicalJson = (value: unknown): string | undefined =>
  JSON.stringify(normalizeForCanonicalJson(value));

/**
 * 迁移校验：源快照与库快照逐集合「计数 + 规范化 JSON 深比对」。
 * 任一集合不一致即抛错并列出全部差异集合；供迁移流程（内存比对与读回比对复用）与测试调用。
 */
export const verifyMigration = (source: unknown, store: Pick<StoreHandle, 'data'>): void => {
  const mismatches: string[] = [];

  for (const collection of DB_COLLECTIONS) {
    const sourceValue = normalizeCollectionValue(
      collection,
      isPlainObject(source) ? source[collection] : undefined,
      true,
    );
    const storeValue = normalizeCollectionValue(collection, store.data?.[collection], false);

    const sourceCount = countCollectionValue(collection, sourceValue);
    const storeCount = countCollectionValue(collection, storeValue);
    if (sourceCount !== storeCount) {
      mismatches.push(`${collection}: count ${sourceCount} (source) != ${storeCount} (sqlite)`);
      continue;
    }
    if (canonicalJson(sourceValue) !== canonicalJson(storeValue)) {
      mismatches.push(`${collection}: content mismatch (canonical JSON deep compare)`);
    }
  }

  if (mismatches.length > 0) {
    throw new Error(`Migration verification failed: ${mismatches.join('; ')}`);
  }
};

/** 新开只读连接从磁盘读回 26 键快照（步骤 5b 的「重连读回」，读后立即关闭释放句柄）。 */
const readSnapshotFromDisk = (sqlitePath: string): DBData => {
  const db = new Database(sqlitePath, { readonly: true, timeout: 5000 });
  try {
    db.pragma('trusted_schema = OFF');
    db.pragma('busy_timeout = 5000');
    const snapshot: Record<string, unknown> = {};
    for (const collection of ARRAY_COLLECTIONS) {
      const rows = db
        .prepare(`SELECT seq, payload FROM "${collection}" ORDER BY seq`)
        .all() as Array<{ seq: number; payload: string }>;
      snapshot[collection] = decodeEntityRows(rows);
    }
    const journalRows = db
      .prepare('SELECT date, payload FROM "journals" ORDER BY date')
      .all() as Array<{ date: string; payload: string }>;
    snapshot.journals = decodeJournals(journalRows);
    const settingRows = db
      .prepare('SELECT key, value FROM "settings_kv" ORDER BY key')
      .all() as Array<MetaRow>;
    snapshot.settings = decodeSettings(settingRows);
    // 存储边界处的受控断言：逐键写入时已保证 26 键形状
    return snapshot as unknown as DBData;
  } finally {
    db.close();
  }
};

/** 用独立短连接单事务写一行 meta（SqliteStore 不暴露连接，见文件头第 6 步说明）。 */
const writeMetaRow = (sqlitePath: string, key: string, value: string): void => {
  const db = new Database(sqlitePath, { timeout: 5000 });
  try {
    db.pragma('trusted_schema = OFF');
    db.pragma('busy_timeout = 5000');
    db.transaction(() => {
      db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);
    })();
  } finally {
    db.close();
  }
};

/**
 * 把 lowdb 的 db.json 迁移为 SQLite 库并返回打开的存储句柄（计划 §5.3 八步流程）。
 * 任何失败：半成品库已删除、源 db.json 原样、错误重新抛出（由 setupDB 统一回退 legacy JSON）。
 * 已有可用库时直接打开返回（幂等，不重复导入）。
 */
export const migrateJsonToSqlite = async (
  jsonPath: string,
  sqlitePath: string,
  options: MigrationOptions = {},
): Promise<StoreHandle> => {
  let store: SqliteStore | undefined;
  let shouldCleanupPartialSqliteOnError = false;
  let createdBackupPath: string | undefined;
  const tempSqlitePath = `${sqlitePath}.migrating-${process.pid}-${Date.now()}`;

  try {
    // 步骤 1 —— 幂等判定 / 0 字节或空孤立库归档 / 损坏库归档
    if (fs.existsSync(sqlitePath)) {
      const stat = fs.statSync(sqlitePath);
      if (stat.size === 0) {
        const archivedTo = archiveCorruptSqliteFile(sqlitePath);
        console.error(
          `[DB Migration] Existing SQLite database at ${sqlitePath} is 0 bytes; archived to ${archivedTo}; re-running migration from db.json.`,
        );
      } else {
        try {
          const opened = SqliteStore.open(sqlitePath);
          if (isEmptyOrphanSqliteDb(sqlitePath, opened.getDatabase())) {
            opened.close();
            const archivedTo = archiveCorruptSqliteFile(sqlitePath);
            console.warn(
              `[DB Migration] Existing SQLite database at ${sqlitePath} is an empty orphan DB alongside ${jsonPath}; archived to ${archivedTo}; re-running migration from db.json.`,
            );
          } else {
            return opened;
          }
        } catch (probeError) {
          if (
            isSqliteBusyOrLockedError(probeError)
            || isSqliteSchemaVersionTooNewError(probeError)
          ) {
            throw probeError;
          }
          const archivedTo = archiveCorruptSqliteFile(sqlitePath);
          console.error(
            `[DB Migration] Existing SQLite database at ${sqlitePath} is unreadable (${(probeError as Error).message}); archived to ${archivedTo}; re-running migration from db.json.`,
          );
        }
      }
    }

    // 清理此前异常中断遗留的 *.migrating-* 临时文件（best effort）
    const sqliteDir = path.dirname(sqlitePath);
    const migratingPrefix = `${path.basename(sqlitePath)}.migrating-`;
    try {
      if (fs.existsSync(sqliteDir)) {
        for (const entry of fs.readdirSync(sqliteDir)) {
          if (entry.startsWith(migratingPrefix)) {
            try {
              rmSyncWithTransientRetry(path.join(sqliteDir, entry));
            } catch {
              // Best-effort cleanup for stale temporary files.
            }
          }
        }
      }
    } catch {
      // Best-effort directory scan.
    }

    // 步骤 2 —— 读取并解析源 db.json（只认本体；解析失败 → 抛错走回退，源文件不动）
    let source: unknown;
    try {
      source = JSON.parse(stripUtf8Bom(fs.readFileSync(jsonPath, 'utf8')));
    } catch (parseError) {
      throw new Error(`Failed to parse ${jsonPath}: ${(parseError as Error).message}`);
    }
    if (!isPlainObject(source)) {
      throw new Error(`Failed to migrate ${jsonPath}: root is not a JSON object`);
    }

    // 步骤 3 —— 备份 + md5（单一备份设计的唯一备份）
    const backupPath = nextAvailablePath(`${jsonPath}.${BACKUP_MARKER}${formatTimestamp(new Date())}`);
    fs.copyFileSync(jsonPath, backupPath);
    createdBackupPath = backupPath;
    const sourceMd5 = md5File(jsonPath);
    const backupMd5 = md5File(backupPath);
    if (backupMd5 !== sourceMd5) {
      throw new Error(
        `Backup copy md5 mismatch for ${backupPath}: source ${sourceMd5} != backup ${backupMd5}`,
      );
    }
    // 内容格式 `<md5>  <备份文件名>`（计划 §5.3 步骤 3；两个空格，无换行）
    fs.writeFileSync(`${backupPath}.md5`, `${backupMd5}  ${path.basename(backupPath)}`, 'utf8');

    // 步骤 4 —— 在临时路径建库并预处理后单事务写入（校验完成并写入审计记录前绝不触碰最终 sqlitePath）
    const preparedSource = prepareMigrationSource(source);
    shouldCleanupPartialSqliteOnError = true;
    store = SqliteStore.open(tempSqlitePath);
    store.data = preparedSource as unknown as DBData;
    await store.write();

    // 步骤 5 —— 双层校验：(a) 内存比对；(b) 重连只读读回比对
    verifyMigration(preparedSource, store);
    verifyMigration(preparedSource, { data: readSnapshotFromDisk(tempSqlitePath) });

    // 步骤 6 —— 写迁移审计记录 meta.migration_from_json（在原子替换前写入临时库）
    const record: MigrationRecord = {
      sourceFile: jsonPath,
      sourceMd5,
      backupFile: path.basename(backupPath),
      backupMd5,
      migratedAt: new Date().toISOString(),
      appVersion: options.appVersion ?? 'unknown',
      perCollectionCounts: countCollections(preparedSource as Partial<DBData>),
    };
    writeMetaRow(tempSqlitePath, MIGRATION_META_KEY, JSON.stringify(record));

    store.close();
    store = undefined;

    if (md5File(backupPath) !== sourceMd5) {
      throw new Error(`Backup copy md5 re-check failed for ${backupPath} before promoting sqlite database`);
    }

    // 清理临时库与目标库残余 sidecar 后原子替换上线
    removeSqliteSidecarsWithRetrySync(tempSqlitePath);
    removeSqliteSidecarsWithRetrySync(sqlitePath);
    renameWithTransientRetrySync(tempSqlitePath, sqlitePath);
    const finalStore = SqliteStore.open(sqlitePath);
    shouldCleanupPartialSqliteOnError = false;

    // 步骤 7 —— 收口（单一备份设计）：删除原 db.json；删除失败不阻塞启动
    try {
      fs.rmSync(jsonPath);
    } catch (deleteError) {
      console.warn(
        `[DB Migration] Could not delete source ${jsonPath} after successful migration (${(deleteError as Error).message}); SQLite is now the source of truth and the app keeps starting; remove the leftover file manually.`,
      );
    }

    return finalStore;
  } catch (error) {
    // 步骤 8 —— 失败回退：关闭并删除临时库及其 sidecar，
    // 源 db.json 全程未被写且仍在磁盘时同步清理本次产生的冗余 .pre-sqlite-* 副本，防止反复堆积。
    if (store) {
      try {
        store.close();
      } catch {
        // 连接可能已关闭
      }
      store = undefined;
    }
    if (shouldCleanupPartialSqliteOnError) {
      try {
        if (fs.existsSync(tempSqlitePath)) {
          rmSyncWithTransientRetry(tempSqlitePath);
        }
        removeSqliteSidecarsWithRetrySync(tempSqlitePath);
      } catch (cleanupError) {
        console.error(
          `[DB Migration] Failed to clean up partial temporary SQLite database ${tempSqlitePath}: ${(cleanupError as Error).message}`,
        );
      }
    }
    if (createdBackupPath && fs.existsSync(jsonPath)) {
      for (const leftover of [createdBackupPath, `${createdBackupPath}.md5`]) {
        try {
          if (fs.existsSync(leftover)) {
            rmSyncWithTransientRetry(leftover);
          }
        } catch (cleanupError) {
          console.error(
            `[DB Migration] Failed to clean up unused pre-sqlite backup ${leftover}: ${(cleanupError as Error).message}`,
          );
        }
      }
    }
    throw error;
  }
};
