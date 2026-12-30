/**
 * SQLite 存储引擎句柄（提交切片 S1，依据 docs/plans/2026-10-18-storage-sqlite-migration-plan.md §4.3 / §8.1 步骤 5）。
 *
 * 关键设计：
 * - `SqliteStore` 实现与 lowdb 句柄结构兼容的 `StoreHandle` 形状（`{ data, write }`），
 *   使 `electron/db.ts` 的 `getMainDB()` / `replaceAllDBData` / `applySyncRecordsToDBData`
 *   及 main.ts / journalLibrary.ts / focusSessionCommandAdapter.ts 等鸭子注入方零改动。
 * - `write()` 对外保持 async 签名，内部用 better-sqlite3 的同步单事务做全量落库：
 *   24 张实体表 + journals + settings_kv 各自 DELETE + 批量 INSERT；任一步抛错整体回滚，
 *   「改内存 → 落盘」期间无异步交错窗口（含 before-quit 最后一次同步写的既有语义）。
 * - 落库策略为单事务全量重写（当前总量约 1500 行，毫秒级），契约是整集合替换，
 *   行级增量写留作后续优化且接口不变。
 * - 不启用 WAL：显式保持 SQLite 默认 DELETE journal 模式，保证「应用关闭后数据库就是
 *   单个自洽文件」，复制即备份（迁移计划 §5.5.4 的备份口径等价依据）。
 * - 驱动（better-sqlite3）的全部调用隔离在本文件内；本文件不 import lowdb
 *   （lowdb 引用继续只收敛在 electron/db.ts）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import type { DBData } from '../../src/types';
import { ARRAY_COLLECTIONS, ensureSchema, type ArrayCollection } from './schema';
import {
  decodeEntityRows,
  decodeJournals,
  decodeSettings,
  encodeEntityRows,
  encodeJournals,
  encodeSettings,
  type CorruptRowInfo,
  type EntityRow,
  type JournalRow,
  type SettingsKvRow,
} from './collectionCodec';

/**
 * 与 lowdb 句柄鸭子形状兼容的最小接口
 * （对应 electron/db.ts 的 `Pick<Low<DBData>, 'data' | 'write'>`，结构类型自动兼容）。
 */
export interface StoreHandle {
  data: DBData;
  write(): Promise<void>;
}

interface TableStatements {
  deleteAll: Database.Statement;
  insert: Database.Statement;
  selectAll: Database.Statement;
}

interface StoreStatements {
  entityTables: Map<ArrayCollection, TableStatements>;
  journals: TableStatements;
  settingsKv: TableStatements;
}

const quoteTable = (table: string): string => `"${table}"`;

const buildStatements = (
  db: Database.Database,
  table: string,
  insertColumns: readonly string[],
  selectSql: string,
): TableStatements => {
  const quoted = quoteTable(table);
  return {
    deleteAll: db.prepare(`DELETE FROM ${quoted}`),
    insert: db.prepare(
      `INSERT INTO ${quoted} (${insertColumns.join(', ')}) VALUES (${insertColumns
        .map(() => '?')
        .join(', ')})`,
    ),
    selectAll: db.prepare(selectSql),
  };
};

const createStatements = (db: Database.Database): StoreStatements => {
  const entityTables = new Map<ArrayCollection, TableStatements>();
  for (const collection of ARRAY_COLLECTIONS) {
    entityTables.set(
      collection,
      buildStatements(
        db,
        collection,
        ['ext_id', 'date', 'status', 'type', 'payload'],
        `SELECT seq, ext_id, date, status, type, payload FROM ${quoteTable(collection)} ORDER BY seq`,
      ),
    );
  }

  return {
    entityTables,
    // journals 表主键为 date（无自增 seq 列）；map 键序无序，按主键排序仅为确定性。
    journals: buildStatements(
      db,
      'journals',
      ['date', 'payload'],
      'SELECT date, payload FROM "journals" ORDER BY date',
    ),
    settingsKv: buildStatements(
      db,
      'settings_kv',
      ['key', 'value'],
      'SELECT key, value FROM "settings_kv" ORDER BY key',
    ),
  };
};

const getEntityStatements = (
  statements: StoreStatements,
  collection: ArrayCollection,
): TableStatements => {
  const found = statements.entityTables.get(collection);
  if (found === undefined) {
    throw new Error(`Missing prepared statements for collection: ${collection}`);
  }
  return found;
};

interface EntityPayloadRow {
  seq: number;
  ext_id: string | null;
  date: string | null;
  status: string | null;
  type: string | null;
  payload: string;
}

interface JournalPayloadRow {
  date: string;
  payload: string;
}

const updateHashField = (hash: crypto.Hash, value: string | null | undefined): void => {
  if (value === null || value === undefined) {
    hash.update('\0N\0');
  } else {
    hash.update(`\0S${value.length}:${value}`);
  }
};

const hashEntityRows = (rows: readonly EntityRow[]): string => {
  const hash = crypto.createHash('sha256');
  for (const row of rows) {
    updateHashField(hash, row.ext_id);
    updateHashField(hash, row.date);
    updateHashField(hash, row.status);
    updateHashField(hash, row.type);
    updateHashField(hash, row.payload);
  }
  return hash.digest('hex');
};

const hashJournalRows = (rows: readonly JournalRow[]): string => {
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const hash = crypto.createHash('sha256');
  for (const row of sorted) {
    updateHashField(hash, row.date);
    updateHashField(hash, row.payload);
  }
  return hash.digest('hex');
};

const hashSettingsRows = (rows: readonly SettingsKvRow[]): string => {
  const sorted = [...rows].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const hash = crypto.createHash('sha256');
  for (const row of sorted) {
    updateHashField(hash, row.key);
    updateHashField(hash, row.value);
  }
  return hash.digest('hex');
};

const persistCorruptRowsBackupBestEffort = (
  filePath: string,
  corruptRows: readonly CorruptRowInfo[],
): void => {
  if (
    corruptRows.length === 0
    || !filePath
    || filePath === ':memory:'
    || filePath.startsWith('file::memory:')
  ) {
    return;
  }
  try {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    let logPath = `${filePath}.corrupt-rows-${ts}.log`;
    if (fs.existsSync(logPath)) {
      let suffix = 1;
      while (fs.existsSync(`${filePath}.corrupt-rows-${ts}-${suffix}.log`)) {
        suffix += 1;
      }
      logPath = `${filePath}.corrupt-rows-${ts}-${suffix}.log`;
    }
    fs.writeFileSync(logPath, `${JSON.stringify(corruptRows, null, 2)}\n`, 'utf8');
    console.error(
      `[SqliteStore] Preserved ${corruptRows.length} corrupt row(s) to ${logPath} before continuing startup.`,
    );
  } catch (error) {
    console.error('[SqliteStore] Failed to write corrupt rows backup log:', error);
  }
};

/** 打开库后从磁盘全量加载 26 键 DBData 快照（空集合为空数组、journals 为 {}、settings 可为 undefined）。 */
const loadSnapshot = (
  statements: StoreStatements,
): { data: DBData; tableHashes: Map<string, string>; corruptRows: CorruptRowInfo[] } => {
  const snapshot: Record<string, unknown> = {};
  const tableHashes = new Map<string, string>();
  const corruptRows: CorruptRowInfo[] = [];

  for (const collection of ARRAY_COLLECTIONS) {
    const rows = getEntityStatements(statements, collection).selectAll.all() as EntityPayloadRow[];
    tableHashes.set(collection, hashEntityRows(rows));
    snapshot[collection] = decodeEntityRows(rows, (entry) => {
      corruptRows.push({
        ...entry,
        table: collection,
      });
    });
  }

  const journalRows = statements.journals.selectAll.all() as unknown as JournalPayloadRow[];
  tableHashes.set('journals', hashJournalRows(journalRows));
  snapshot.journals = decodeJournals(journalRows, (entry) => {
    corruptRows.push(entry);
  });

  const settingRows = statements.settingsKv.selectAll.all() as unknown as SettingsKvRow[];
  tableHashes.set('settings_kv', hashSettingsRows(settingRows));
  snapshot.settings = decodeSettings(settingRows, (entry) => {
    corruptRows.push(entry);
  });

  // 存储边界处的受控断言：快照逐键写入时已保证 26 键形状（数组集合空缺补空数组）
  return {
    data: snapshot as unknown as DBData,
    tableHashes,
    corruptRows,
  };
};

export class SqliteStore implements StoreHandle {
  /** 内存 DBData 快照；消费方（db.ts 及旁路写点）直接改它，再调 write() 整体落库。 */
  data: DBData;

  private readonly db: Database.Database;

  private readonly statements: StoreStatements;

  private tableHashes: Map<string, string>;

  private constructor(db: Database.Database, statements: StoreStatements, filePath: string) {
    this.db = db;
    this.statements = statements;
    const loaded = loadSnapshot(statements);
    this.data = loaded.data;
    this.tableHashes = loaded.tableHashes;
    persistCorruptRowsBackupBestEffort(filePath, loaded.corruptRows);
  }

  /**
   * 打开（或创建）SQLite 数据库文件，建齐 27 张表并全量加载快照。
   * 打开/建表/加载任一步失败时关闭连接并原样抛错，由调用方决定归档或回退。
   */
  static open(filePath: string): SqliteStore {
    const db = new Database(filePath);
    try {
      db.pragma('trusted_schema = OFF');
      db.pragma('busy_timeout = 5000');
      // 显式钉住 DELETE journal 模式：默认虽是 DELETE，但若文件曾被外部置为 WAL 会持续生效，
      // 破坏「单文件自洽、复制即备份」口径，故每次打开都归位。
      db.pragma('journal_mode = DELETE');
      ensureSchema(db);
      // T03-10: 建表与迁移完成后启用外键约束检查（保障 memory_provenance ON DELETE CASCADE 等外键约束）。
      db.pragma('foreign_keys = ON');
      return new SqliteStore(db, createStatements(db), filePath);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /**
   * 脏表级原子落库：仅对序列化摘要发生变更的集合在单同步事务内执行 DELETE + 批量 INSERT，
   * 未变动集合零 SQL 写入；任一记录不可序列化（如循环引用）时事务不落盘、库内容与缓存摘要均不变。
   */
  async write(): Promise<void> {
    if (!this.db.open) {
      throw new Error('SqliteStore is closed');
    }

    const nextHashes = new Map<string, string>();
    const dirtyEntities: Array<{ collection: ArrayCollection; rows: EntityRow[] }> = [];

    for (const collection of ARRAY_COLLECTIONS) {
      const records = this.data[collection];
      const rows = encodeEntityRows(collection, Array.isArray(records) ? records : []);
      const nextHash = hashEntityRows(rows);
      nextHashes.set(collection, nextHash);
      if (nextHash !== this.tableHashes.get(collection)) {
        dirtyEntities.push({ collection, rows });
      }
    }

    const journalRows = encodeJournals(this.data.journals);
    const nextJournalsHash = hashJournalRows(journalRows);
    nextHashes.set('journals', nextJournalsHash);
    const journalsDirty = nextJournalsHash !== this.tableHashes.get('journals');

    const settingRows = encodeSettings(this.data.settings);
    const nextSettingsHash = hashSettingsRows(settingRows);
    nextHashes.set('settings_kv', nextSettingsHash);
    const settingsDirty = nextSettingsHash !== this.tableHashes.get('settings_kv');

    if (dirtyEntities.length === 0 && !journalsDirty && !settingsDirty) {
      return;
    }

    const persist = this.db.transaction(() => {
      for (const { collection, rows } of dirtyEntities) {
        const tableStatements = getEntityStatements(this.statements, collection);
        tableStatements.deleteAll.run();
        for (const row of rows) {
          tableStatements.insert.run(row.ext_id, row.date, row.status, row.type, row.payload);
        }
      }

      if (journalsDirty) {
        this.statements.journals.deleteAll.run();
        for (const row of journalRows) {
          this.statements.journals.insert.run(row.date, row.payload);
        }
      }

      if (settingsDirty) {
        this.statements.settingsKv.deleteAll.run();
        for (const row of settingRows) {
          this.statements.settingsKv.insert.run(row.key, row.value);
        }
      }
    });

    persist();
    this.tableHashes = nextHashes;
  }

  /** 获取底层数据库连接，供 v2 扩展仓库共用同库事务；若已关闭则抛错。 */
  getDatabase(): Database.Database {
    if (!this.db.open) {
      throw new Error('SqliteStore is closed');
    }
    return this.db;
  }

  /** 关闭连接；幂等（重复关闭为 no-op）。 */
  close(): void {
    if (this.db.open) {
      this.db.close();
    }
  }
}
