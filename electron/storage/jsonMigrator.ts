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

interface SchemaVersionRow {
  value: string;
}

interface MetaRow {
  key: string;
  value: string;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 备份 / 归档文件名的时间戳段：YYYYMMDD-HHmmss（本地时间）。 */
const formatTimestamp = (date: Date): string => {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
};

const md5File = (filePath: string): string =>
  createHash('md5').update(fs.readFileSync(filePath)).digest('hex');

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
    try {
      if (fs.existsSync(sidecarPath)) {
        renameWithTransientRetrySync(sidecarPath, `${archivePath}${suffix}`);
      }
    } catch {
      try {
        fs.rmSync(sidecarPath, { force: true });
      } catch {
        // Best-effort sidecar cleanup after archiving corrupt main DB.
      }
    }
  }
  return archivePath;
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

/**
 * 校验比对前的逐集合形状归一：
 * - journals 缺席/null → {}；
 * - settings 缺席/null/空对象 `{}` → undefined（与 `decodeSettings([]) === undefined` 对齐）；
 * - 实体数组缺席/null → []；源端（deduplicateEntities=true）按 SQLite `ext_id` 口径去重。
 */
const normalizeCollectionValue = (
  collection: DBCollection,
  value: unknown,
  deduplicateEntities: boolean,
): unknown => {
  if ((MAP_COLLECTIONS as readonly string[]).includes(collection)) {
    return isPlainObject(value) ? value : {};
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

/** 迁移入库前预处理：全 24 实体集合去重 + 空 settings `{}` 归一化为 undefined（不修改原源对象）。 */
const prepareMigrationSource = (raw: Record<string, unknown>): Record<string, unknown> => {
  const deduped = deduplicateEntityCollections(raw as Partial<DBData>) as Record<string, unknown>;
  const normalizedSettings = normalizeSettingsValue(deduped.settings);
  if (normalizedSettings === deduped.settings) {
    return deduped;
  }
  return {
    ...deduped,
    settings: normalizedSettings,
  };
};

/** 规范化 JSON：对象键递归排序后序列化，使「键序无关」的深比对成立（数组顺序保留，seq 恢复语义）。 */
const canonicalJson = (value: unknown): string | undefined => {
  if (Array.isArray(value)) return JSON.stringify(value.map(canonicalJson));
  if (isPlainObject(value)) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => [key, canonicalJson(value[key])]);
    return JSON.stringify(Object.fromEntries(entries));
  }
  return JSON.stringify(value);
};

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
  const db = new Database(sqlitePath, { readonly: true });
  try {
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
  const db = new Database(sqlitePath);
  try {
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

  try {
    // 步骤 1 —— 幂等判定 / 损坏库归档
    if (fs.existsSync(sqlitePath)) {
      try {
        return SqliteStore.open(sqlitePath);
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

    // 步骤 2 —— 读取并解析源 db.json（只认本体；解析失败 → 抛错走回退，源文件不动）
    let source: unknown;
    try {
      source = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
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

    // 步骤 4 —— 建库并预处理后单事务写入（去重 24 实体集合重复 ID、空 settings 归一化）
    const preparedSource = prepareMigrationSource(source);
    shouldCleanupPartialSqliteOnError = true;
    store = SqliteStore.open(sqlitePath);
    store.data = preparedSource as unknown as DBData;
    await store.write();

    // 步骤 5 —— 双层校验：(a) 内存比对；(b) 重连只读读回比对
    verifyMigration(preparedSource, store);
    verifyMigration(preparedSource, { data: readSnapshotFromDisk(sqlitePath) });

    // 步骤 6 —— 写迁移审计记录 meta.migration_from_json（实现差异见文件头说明）
    const record: MigrationRecord = {
      sourceFile: jsonPath,
      sourceMd5,
      backupFile: path.basename(backupPath),
      backupMd5,
      migratedAt: new Date().toISOString(),
      appVersion: options.appVersion ?? 'unknown',
      perCollectionCounts: countCollections(preparedSource as Partial<DBData>),
    };
    writeMetaRow(sqlitePath, MIGRATION_META_KEY, JSON.stringify(record));

    // 步骤 7 —— 收口（单一备份设计）：复核备份 md5 后删除原 db.json；删除失败不阻塞启动
    if (md5File(backupPath) !== sourceMd5) {
      throw new Error(`Backup copy md5 re-check failed for ${backupPath} before deleting source file`);
    }
    try {
      fs.rmSync(jsonPath);
    } catch (deleteError) {
      console.warn(
        `[DB Migration] Could not delete source ${jsonPath} after successful migration (${(deleteError as Error).message}); SQLite is now the source of truth and the app keeps starting; remove the leftover file manually.`,
      );
    }

    return store;
  } catch (error) {
    // 步骤 8 —— 失败回退：关闭并删除半成品库（先关连接再删文件，Windows 句柄锁定），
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
        if (fs.existsSync(sqlitePath)) {
          fs.rmSync(sqlitePath);
        }
        for (const suffix of ['-wal', '-shm', '-journal']) {
          const sidecarPath = `${sqlitePath}${suffix}`;
          if (fs.existsSync(sidecarPath)) {
            fs.rmSync(sidecarPath, { force: true });
          }
        }
      } catch (cleanupError) {
        console.error(
          `[DB Migration] Failed to clean up partial SQLite database ${sqlitePath}: ${(cleanupError as Error).message}`,
        );
      }
    }
    if (createdBackupPath && fs.existsSync(jsonPath)) {
      for (const leftover of [createdBackupPath, `${createdBackupPath}.md5`]) {
        try {
          if (fs.existsSync(leftover)) {
            fs.rmSync(leftover, { force: true });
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
