#!/usr/bin/env node
'use strict';
/**
 * LifeManager 存储状态检查器（提交切片 S4，依据 docs/plans/2026-10-18-storage-sqlite-migration-plan.md §5.5.1 / §8.4）。
 *
 * 职责（只读，不写任何数据文件）：
 * 1. 默认运行（npm run migrate）：探测应用数据目录的两种大小写拼法（开发模式 Electron 按 package.json
 *    name=lifemanager 命名，打包版按 electron-builder productName=LifeManager 命名；Windows 文件系统
 *    大小写不敏感，两种拼法可能解析到同一个物理目录，本脚本会显式报告这一事实）；
 *    报告 db.json（旧版整文件 JSON 存储）与 lifemanager.db（新版单文件 SQLite 数据库）的存在性、
 *    大小、修改时间；读取 SQLite 库 meta 表（元数据表）中的 schema_version（表结构版本标记）与
 *    migration_from_json（JSON→SQLite 迁移审计记录）；逐集合输出行数/条数；文件不存在时输出明确状态，
 *    不再静默跳过（修复旧脚本「错误路径上静默 no-op」的问题）。
 * 2. --dump-json [outPath]：从 lifemanager.db 以只读连接导出「备份格式 JSON」（与设置页导出、
 *    评测备份 md5 口径同构：JSON.stringify(26 集合 DBData, null, 2)，数组按 seq 序、journals 按日期键、
 *    settings 按键序）。库不存在时报错并以退出码 1 结束。可选 --db <sqlitePath> 显式指定源库
 *    （供临时库演练，跳过目录探测）。
 *
 * 旧版本脚本承担的「legacy 字段一次性修复」逻辑已移除：该职责现由应用每次启动时的快照规范化
 * （electron/db.ts 的 normalizeStoredDBSnapshot 差异重写）统一承担，脚本侧不再保留第二份实现，
 * 避免双实现漂移。
 *
 * 集合清单的权威定义在 electron/storage/schema.ts（DB_COLLECTIONS / ARRAY_COLLECTIONS）。
 * 本脚本为独立 .cjs，不能直接 import 该 TypeScript 文件，故按同一清单在此复制一份；
 * 两处需同步维护。作为漂移兜底，本脚本会把库内实际表清单与预期清单做交叉核对并显式报告差异。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// ---------------------------------------------------------------------------
// 常量（与 electron/storage/schema.ts 保持同步；该文件为权威定义）
// ---------------------------------------------------------------------------

/** 数组集合（每集合一张实体表），共 24 个。 */
const ARRAY_COLLECTIONS = [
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
];

/** 日期键对象映射集合。 */
const MAP_COLLECTIONS = ['journals'];

/** 顶层字段逐键一行存储的键值集合。 */
const KV_COLLECTIONS = ['settings'];

/** DBData 全部 26 个集合键（展示顺序与 schema.ts 的 DB_COLLECTIONS 一致）。 */
const DB_COLLECTIONS = [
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
];

/** v1 基础物理表名集合（meta + settings_kv + journals + 24 张实体表，共 27 张）。 */
const V1_EXPECTED_TABLES = new Set([...ARRAY_COLLECTIONS, 'journals', 'settings_kv', 'meta']);

/** v2 新增常规表与 FTS5 虚拟表（与 electron/storage/schema.ts 保持同步）。 */
const V2_ENTITY_TABLES = [
  'user_profile_fields',
  'profile_revision_proposals',
  'memory_items',
  'memory_provenance',
  'memory_audit_log',
  'agent_pending_runs',
];

const V2_FTS_TABLES = [
  'memory_items_fts',
  'fts_records',
  'fts_notes',
];

const V2_FTS_SHADOW_PREFIXES = [
  'memory_items_fts_',
  'fts_records_',
  'fts_notes_',
];

const V2_OPTIONAL_TABLES = new Set(['agent_committed_idempotency', 'fts_record_ranges']);
const DANGEROUS_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** 库内应有的逻辑物理表名全集（v1 27 张 + v2 9 张 = 36 张）。 */
const EXPECTED_TABLES = new Set([
  ...V1_EXPECTED_TABLES,
  ...V2_ENTITY_TABLES,
  ...V2_FTS_TABLES,
]);

const SQLITE_FILE = 'lifemanager.db';
const JSON_FILE = 'db.json';
const SCHEMA_VERSION_META_KEY = 'schema_version';
const MIGRATION_META_KEY = 'migration_from_json';

/** 应用数据目录的两种命名拼法（开发模式 name / 打包版 productName）。 */
const CANDIDATE_DIR_NAMES = ['lifemanager', 'LifeManager'];

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

const formatBytes = (bytes) => {
  if (bytes < 1024) return `${bytes} 字节`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatMtime = (mtime) => {
  const pad = (v) => String(v).padStart(2, '0');
  const d = new Date(mtime);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
};

const md5File = (filePath) =>
  crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** JSON 侧单集合计数：数组取长度、journals/settings 取键数；键缺席返回 0。 */
const countJsonCollection = (collection, value) => {
  if ((MAP_COLLECTIONS.includes(collection) || KV_COLLECTIONS.includes(collection))) {
    return isPlainObject(value) ? Object.keys(value).length : 0;
  }
  return Array.isArray(value) ? value.length : 0;
};

/** 集合计数分两组展示：有量的在前，空集合合并为一行。 */
const printCounts = (counts) => {
  const nonEmpty = [];
  const empty = [];
  for (const collection of DB_COLLECTIONS) {
    const count = counts[collection];
    if (count === undefined) continue;
    if (count > 0) nonEmpty.push(`${collection} = ${count}`);
    else empty.push(collection);
  }
  for (const line of nonEmpty) console.log(`    ${line}`);
  if (empty.length > 0) console.log(`    空集合（各 0 条）：${empty.join(', ')}`);
};

const loadBetterSqlite3 = () => {
  try {
    return require('better-sqlite3');
  } catch (error) {
    console.error(
      `  [错误] 无法加载 better-sqlite3（让 Node.js 读写 SQLite 单文件数据库的组件）：${(error && error.message) || error}`,
    );
    console.error('         请确认本脚本经 npm run migrate 在仓库根目录运行（依赖由仓库 node_modules 提供）。');
    return undefined;
  }
};

// ---------------------------------------------------------------------------
// 应用数据目录探测（双大小写拼法 → 物理目录去重）
// ---------------------------------------------------------------------------

const resolveBaseDir = () => {
  if (process.env.APPDATA) return process.env.APPDATA;
  if (process.platform === 'win32') return path.join(os.homedir(), 'AppData', 'Roaming');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
};

/**
 * 探测两种拼法并按物理路径去重。
 * 返回 [{ physicalDir, spellings: ['lifemanager', 'LifeManager'] }]；
 * Windows/macOS 大小写不敏感时两种拼法归并为同一物理目录（spellings 保留两个）。
 */
const probeAppDataDirs = (baseDir) => {
  const found = new Map();
  const isCaseInsensitiveFs = process.platform === 'win32' || process.platform === 'darwin';
  for (const name of CANDIDATE_DIR_NAMES) {
    const candidate = path.join(baseDir, name);
    let realPath;
    try {
      realPath = fs.realpathSync(candidate);
    } catch {
      continue; // 该拼法不存在
    }
    const key = isCaseInsensitiveFs ? realPath.toLowerCase() : realPath;
    if (!found.has(key)) {
      found.set(key, { physicalDir: realPath, spellings: [] });
    }
    found.get(key).spellings.push(name);
  }
  return [...found.values()];
};

// ---------------------------------------------------------------------------
// JSON 存储（db.json）状态
// ---------------------------------------------------------------------------

const inspectJsonFile = (filePath) => {
  const stat = fs.statSync(filePath);
  console.log(`  - db.json（旧版整文件 JSON 存储）: 存在（${formatBytes(stat.size)}，修改于 ${formatMtime(stat.mtime)}）`);
  try {
    const rawText = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const data = JSON.parse(rawText);
    if (!isPlainObject(data)) {
      console.log('      [警告] 文件可解析但顶层不是 JSON 对象，跳过逐集合计数。');
      return 1;
    }
    const counts = {};
    for (const collection of DB_COLLECTIONS) {
      counts[collection] = countJsonCollection(collection, data[collection]);
    }
    const missingKeys = DB_COLLECTIONS.filter((c) => data[c] === undefined);
    console.log(`      顶层集合键数: ${Object.keys(data).length}（权威全集 26；本文件缺省键: ${missingKeys.length > 0 ? missingKeys.join(', ') : '无'}）`);
    console.log('      逐集合条数:');
    printCounts(counts);
    return 0;
  } catch (error) {
    console.log(`      [错误] 读取/解析失败：${(error && error.message) || error}`);
    return 1;
  }
};

// ---------------------------------------------------------------------------
// SQLite 存储（lifemanager.db）状态
// ---------------------------------------------------------------------------

const inspectSqliteFile = (filePath) => {
  const stat = fs.statSync(filePath);
  console.log(`  - lifemanager.db（新版单文件 SQLite 数据库）: 存在（${formatBytes(stat.size)}，修改于 ${formatMtime(stat.mtime)}）`);

  const Database = loadBetterSqlite3();
  if (!Database) return 1;

  let db;
  try {
    db = new Database(filePath, { readonly: true, fileMustExist: true, timeout: 5000 });
    db.pragma('busy_timeout = 5000');
  } catch (error) {
    console.log(`      [错误] 无法以只读方式打开（可能损坏或被占用）：${(error && error.message) || error}`);
    return 1;
  }

  let hadError = 0;
  try {
    // —— meta 元数据表 ——
    let metaRows = null;
    try {
      const metaExists = db
        .prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
        .get().c > 0;
      if (!metaExists) {
        console.log('      [警告] meta 表不存在（疑似非本应用的数据库或结构异常）。');
        hadError = 1;
      } else {
        metaRows = db.prepare('SELECT key, value FROM meta ORDER BY key').all();
      }
    } catch (error) {
      console.log(`      [错误] 读取 meta 表失败：${(error && error.message) || error}`);
      hadError = 1;
    }

    // —— schema_version（表结构版本标记）——
    const versionRow = metaRows && metaRows.find((r) => r.key === SCHEMA_VERSION_META_KEY);
    let schemaVer = null;
    if (!versionRow) {
      console.log(`      meta.${SCHEMA_VERSION_META_KEY}: 缺失（无表结构版本标记）`);
      hadError = 1;
    } else {
      try {
        const parsed = JSON.parse(versionRow.value);
        if (typeof parsed === 'number' && Number.isInteger(parsed) && parsed >= 1) {
          schemaVer = parsed;
          console.log(`      meta.${SCHEMA_VERSION_META_KEY} = ${parsed}`);
        } else {
          throw new Error(`值 ${versionRow.value} 不是正整数`);
        }
      } catch (error) {
        console.log(`      [错误] meta.${SCHEMA_VERSION_META_KEY} 无效或不可解析：${(error && error.message) || error}`);
        hadError = 1;
      }
    }

    // —— migration_from_json（JSON→SQLite 迁移审计记录）——
    const migrationRow = metaRows && metaRows.find((r) => r.key === MIGRATION_META_KEY);
    if (!migrationRow) {
      console.log(`      meta.${MIGRATION_META_KEY}: 不存在（该库不是由 db.json 迁移而来，或审计记录缺席）`);
    } else {
      try {
        const record = JSON.parse(migrationRow.value);
        console.log(`      meta.${MIGRATION_META_KEY}（迁移审计记录）:`);
        console.log(`        迁移时间: ${record.migratedAt}，应用版本: ${record.appVersion}`);
        console.log(`        源文件: ${record.sourceFile}`);
        console.log(`        源 md5: ${record.sourceMd5}`);
        console.log(`        备份文件: ${record.backupFile}（md5: ${record.backupMd5}）`);
        console.log(`        迁移时逐集合计数: ${JSON.stringify(record.perCollectionCounts)}`);
      } catch (error) {
        console.log(`      [错误] meta.${MIGRATION_META_KEY} 不可解析：${(error && error.message) || error}`);
        hadError = 1;
      }
    }

    // —— 逐集合行数 ——
    const quote = (name) => `"${name}"`;
    const tableForCollection = (collection) => {
      if (collection === 'settings') return 'settings_kv';
      return collection;
    };
    try {
      console.log('      逐集合行数:');
      const counts = {};
      let tableErrors = 0;
      for (const collection of DB_COLLECTIONS) {
        const table = tableForCollection(collection);
        try {
          counts[collection] = db.prepare(`SELECT COUNT(*) AS c FROM ${quote(table)}`).get().c;
        } catch (error) {
          console.log(`        ${collection}: [错误] 表 ${table} 读取失败：${(error && error.message) || error}`);
          tableErrors += 1;
        }
      }
      printCounts(counts);
      if (tableErrors > 0) hadError = 1;
    } catch (error) {
      console.log(`      [错误] 逐集合行数统计失败：${(error && error.message) || error}`);
      hadError = 1;
    }

    // —— 实际表清单与预期清单交叉核对（漂移兜底）——
    try {
      const actualTables = new Set(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name),
      );
      if (schemaVer !== null && schemaVer > 2) {
        console.log(
          `      [警告] 数据库结构版本（v${schemaVer}）高于本脚本支持的 v2，跳过 v2 表清单核对（实际共 ${actualTables.size} 张表）。`,
        );
        hadError = 1;
      } else {
        const expectedSet = schemaVer === 1 ? V1_EXPECTED_TABLES : EXPECTED_TABLES;
        const isAllowedV2ShadowOrOptional = (name) =>
          schemaVer !== 1
          && (V2_FTS_SHADOW_PREFIXES.some((prefix) => name.startsWith(prefix))
            || V2_OPTIONAL_TABLES.has(name));

        const missing = [...expectedSet].filter((t) => !actualTables.has(t));
        const extra = [...actualTables].filter(
          (t) =>
            !expectedSet.has(t)
            && !t.startsWith('sqlite_')
            && !isAllowedV2ShadowOrOptional(t),
        );
        if (missing.length > 0) {
          console.log(`      [警告] 缺少预期表: ${missing.join(', ')}`);
          hadError = 1;
        }
        if (extra.length > 0) {
          console.log(`      [警告] 存在预期清单之外的表（若非有意为之需排查）: ${extra.join(', ')}`);
        }
        if (missing.length === 0 && extra.length === 0) {
          console.log(`      表清单核对: ${expectedSet.size} 张预期表全部齐备，无多余表。`);
        }
      }
    } catch (error) {
      console.log(`      [错误] 表清单核对失败：${(error && error.message) || error}`);
      hadError = 1;
    }
  } finally {
    db.close();
  }
  return hadError;
};

// ---------------------------------------------------------------------------
// 默认模式：存储状态检查
// ---------------------------------------------------------------------------

const listImportBackups = (dirPath) => {
  let entries;
  try {
    entries = fs.readdirSync(dirPath);
  } catch {
    return;
  }
  const backups = entries.filter((name) => name.startsWith(`${JSON_FILE}.import-backup-`) || name.startsWith(`${JSON_FILE}.pre-sqlite-`));
  const corrupt = entries.filter((name) => name.startsWith(`${SQLITE_FILE}.corrupt-`));
  if (backups.length > 0) {
    console.log(`  - 目录内 db.json 历史快照（import-backup-*/pre-sqlite-*）: ${backups.length} 个（仅供参考，不作为迁移基线）`);
  }
  if (corrupt.length > 0) {
    console.log(`  - 目录内损坏库归档（lifemanager.db.corrupt-*）: ${corrupt.length} 个`);
  }
};

const runStatus = (dbOverride) => {
  console.log('== LifeManager 存储状态检查（只读，不修改任何数据）==');
  if (dbOverride) {
    const targetPath = path.resolve(dbOverride);
    if (!fs.existsSync(targetPath)) {
      console.error(`[错误] 指定的源库或目录不存在: ${targetPath}`);
      return 1;
    }
    let targetStat;
    try {
      targetStat = fs.statSync(targetPath);
    } catch (error) {
      console.error(`[错误] 无法读取目标路径: ${targetPath} — ${(error && error.message) || error}`);
      return 1;
    }

    if (targetStat.isDirectory()) {
      console.log(`[目录] ${targetPath}（由 --db 显式指定，跳过 APPDATA 自动探测）`);
      let hadError = 0;
      const jsonPath = path.join(targetPath, JSON_FILE);
      const sqlitePath = path.join(targetPath, SQLITE_FILE);
      if (fs.existsSync(jsonPath)) {
        try {
          hadError = Math.max(hadError, inspectJsonFile(jsonPath));
        } catch (error) {
          console.log(`      [错误] 读取失败：${(error && error.message) || error}`);
          hadError = 1;
        }
      } else {
        console.log(`  - db.json（旧版整文件 JSON 存储）: 不存在`);
      }
      if (fs.existsSync(sqlitePath)) {
        try {
          hadError = Math.max(hadError, inspectSqliteFile(sqlitePath));
        } catch (error) {
          console.log(`      [错误] 读取失败：${(error && error.message) || error}`);
          hadError = 1;
        }
      } else {
        console.log(`  - lifemanager.db（新版单文件 SQLite 数据库）: [错误] 指定目录下不存在 ${SQLITE_FILE}`);
        hadError = 1;
      }
      listImportBackups(targetPath);
      console.log('');
      return hadError;
    }

    console.log(`[文件] ${targetPath}（由 --db 显式指定，跳过 APPDATA 自动探测）`);
    try {
      const hadError = inspectSqliteFile(targetPath);
      console.log('');
      return hadError;
    } catch (error) {
      console.log(`      [错误] 读取失败：${(error && error.message) || error}`);
      return 1;
    }
  }

  const baseDir = resolveBaseDir();
  if (!baseDir) {
    console.error('[错误] 未找到应用数据基础目录（APPDATA / XDG_CONFIG_HOME 均未设置）。');
    return 1;
  }
  console.log(`基础数据目录（APPDATA）: ${baseDir}`);
  console.log('说明：应用数据目录名存在两种大小写拼法——开发模式按 package.json name 为小写 lifemanager，打包版按 productName 为 LifeManager；Windows 文件系统大小写不敏感，两种拼法可能指向同一个物理目录。以下逐一探测。');
  console.log('');

  const dirs = probeAppDataDirs(baseDir);
  let hadError = 0;
  let foundAnyStorage = false;

  if (dirs.length === 0) {
    console.log(`[状态] 基础目录下不存在任何 ${CANDIDATE_DIR_NAMES.join(' / ')} 目录（应用从未在此机器运行过，属全新状态；非静默跳过）。`);
  }

  for (const dir of dirs) {
    const spellingNote = dir.spellings.length > 1
      ? `两种拼法 ${dir.spellings.join(' 与 ')} 解析到同一物理目录（Windows 大小写不敏感）`
      : `命中拼法: ${dir.spellings[0]}`;
    console.log(`[目录] ${dir.physicalDir}  → 存在（${spellingNote}）`);

    const jsonPath = path.join(dir.physicalDir, JSON_FILE);
    const sqlitePath = path.join(dir.physicalDir, SQLITE_FILE);
    const jsonExists = fs.existsSync(jsonPath);
    const sqliteExists = fs.existsSync(sqlitePath);

    if (jsonExists) {
      foundAnyStorage = true;
      try {
        hadError = Math.max(hadError, inspectJsonFile(jsonPath));
      } catch (error) {
        console.log(`      [错误] 读取失败：${(error && error.message) || error}`);
        hadError = 1;
      }
    } else {
      console.log(`  - db.json（旧版整文件 JSON 存储）: 不存在`);
    }

    if (sqliteExists) {
      foundAnyStorage = true;
      try {
        hadError = Math.max(hadError, inspectSqliteFile(sqlitePath));
      } catch (error) {
        console.log(`      [错误] 读取失败：${(error && error.message) || error}`);
        hadError = 1;
      }
    } else {
      console.log(`  - lifemanager.db（新版单文件 SQLite 数据库）: 不存在（尚未迁移或尚未首次启动新版本）`);
    }

    listImportBackups(dir.physicalDir);
    console.log('');
  }

  // —— 职责说明与结论 ——
  console.log('== 说明 ==');
  console.log('旧版 migrate 脚本的「任务/专注记录历史字段一次性修复」逻辑已移除：该职责现由应用每次启动时的快照规范化（electron/db.ts 的 normalizeStoredDBSnapshot 差异重写）统一承担，本脚本只做只读状态检查，避免脚本与应用两套修复逻辑漂移。');
  if (!foundAnyStorage) {
    console.log('[状态] 未找到任何存储文件（db.json 与 lifemanager.db 均不存在）——当前为全新安装状态。');
  } else if (dirs.length === 1) {
    const jsonExists = fs.existsSync(path.join(dirs[0].physicalDir, JSON_FILE));
    const sqliteExists = fs.existsSync(path.join(dirs[0].physicalDir, SQLITE_FILE));
    if (sqliteExists && !jsonExists) console.log('[状态] 当前生效存储: SQLite（lifemanager.db）。');
    else if (sqliteExists && jsonExists) console.log('[状态] db.json 与 lifemanager.db 并存——请结合上方迁移审计记录确认迁移状态；迁移完成后 db.json 会被删除，仅保留唯一备份 db.json.pre-sqlite-<时间戳>。');
    else if (jsonExists) console.log('[状态] 当前生效存储: 旧版 JSON（db.json），尚未迁移到 SQLite。');
  } else if (dirs.length > 1) {
    console.log(
      `[提示] 检测到 ${dirs.length} 个独立候选数据目录（${dirs.map((d) => d.physicalDir).join(' ； ')}），请结合上方详情核对当前实际生效目录。`,
    );
  }
  return hadError;
};

// ---------------------------------------------------------------------------
// --dump-json：从 lifemanager.db 只读导出备份格式 JSON
// ---------------------------------------------------------------------------

/** 组装 26 集合 DBData，装载口径与 electron/storage/sqliteStore.ts 的 loadSnapshot 一致，并统计损坏行与原表行数。 */
const loadSnapshotReadonly = (db) => {
  const snapshot = {};
  const rawCounts = {};
  let skippedRows = 0;

  for (const collection of ARRAY_COLLECTIONS) {
    rawCounts[collection] = db.prepare(`SELECT COUNT(*) AS c FROM "${collection}"`).get().c;
    const rows = db.prepare(`SELECT seq, payload FROM "${collection}" ORDER BY seq`).all();
    const decoded = [];
    for (const row of rows) {
      try {
        decoded.push(JSON.parse(row.payload));
      } catch (error) {
        skippedRows += 1;
        console.warn(
          `[警告] 跳过损坏行 ${collection} (seq=${row.seq ?? 'unknown'}): ${(error && error.message) || error}`,
        );
      }
    }
    snapshot[collection] = decoded;
  }

  rawCounts.journals = db.prepare('SELECT COUNT(*) AS c FROM "journals"').get().c;
  snapshot.journals = {};
  for (const row of db.prepare('SELECT date, payload FROM "journals" ORDER BY date').all()) {
    if (DANGEROUS_OBJECT_KEYS.has(row.date)) {
      skippedRows += 1;
      console.warn(`[警告] 跳过非法日记键 journals (date=${row.date})`);
      continue;
    }
    try {
      const parsed = JSON.parse(row.payload);
      if (isPlainObject(parsed)) {
        snapshot.journals[row.date] = parsed;
      } else {
        skippedRows += 1;
        console.warn(`[警告] 跳过非对象日记行 journals (date=${row.date})`);
      }
    } catch (error) {
      skippedRows += 1;
      console.warn(
        `[警告] 跳过损坏日记行 journals (date=${row.date}): ${(error && error.message) || error}`,
      );
    }
  }

  rawCounts.settings = db.prepare('SELECT COUNT(*) AS c FROM "settings_kv"').get().c;
  const settingRows = db.prepare('SELECT key, value FROM "settings_kv" ORDER BY key').all();
  if (settingRows.length > 0) {
    snapshot.settings = {};
    for (const row of settingRows) {
      if (DANGEROUS_OBJECT_KEYS.has(row.key)) {
        skippedRows += 1;
        console.warn(`[警告] 跳过非法设置键 settings_kv (key=${row.key})`);
        continue;
      }
      try {
        snapshot.settings[row.key] = JSON.parse(row.value);
      } catch (error) {
        skippedRows += 1;
        console.warn(
          `[警告] 跳过损坏设置键 settings_kv (key=${row.key}): ${(error && error.message) || error}`,
        );
      }
    }
  }
  // settings 为空表时不写 settings 键：JSON.stringify 会省略 undefined，与「清空数据（不保留设置）」语义一致。
  return { snapshot, skippedRows, rawCounts };
};

const countSnapshot = (snapshot) => {
  const counts = {};
  for (const collection of DB_COLLECTIONS) {
    const value = snapshot[collection];
    if (value === undefined) {
      counts[collection] = 0;
      continue;
    }
    counts[collection] = countJsonCollection(collection, value);
  }
  return counts;
};

const runDump = (outPathArg, dbOverride) => {
  console.log('== 从 lifemanager.db 只读导出备份格式 JSON ==');

  // —— 定位源库 ——
  let sqlitePath;
  if (dbOverride) {
    const resolvedOverride = path.resolve(dbOverride);
    if (fs.existsSync(resolvedOverride) && fs.statSync(resolvedOverride).isDirectory()) {
      sqlitePath = path.join(resolvedOverride, SQLITE_FILE);
    } else {
      sqlitePath = resolvedOverride;
    }
  } else {
    const baseDir = resolveBaseDir();
    if (!baseDir) {
      console.error('[错误] 未找到应用数据基础目录（APPDATA / XDG_CONFIG_HOME 均未设置）。');
      return 1;
    }
    const candidateSqlitePaths = [];
    for (const dir of probeAppDataDirs(baseDir)) {
      const candidate = path.join(dir.physicalDir, SQLITE_FILE);
      if (fs.existsSync(candidate)) {
        candidateSqlitePaths.push(candidate);
      }
    }
    if (candidateSqlitePaths.length === 0) {
      console.error(`[错误] 未找到 ${SQLITE_FILE}（在 ${baseDir} 下按 ${CANDIDATE_DIR_NAMES.join(' / ')} 两种拼法探测均未命中）。`);
      console.error('       应用可能尚未完成 SQLite 迁移（迁移在应用首次启动新版本时自动执行）。');
      return 1;
    }
    sqlitePath = candidateSqlitePaths[0];
    if (candidateSqlitePaths.length > 1) {
      console.warn(
        `[警告] 检测到多个候选 ${SQLITE_FILE}（共 ${candidateSqlitePaths.length} 个），将导出首个命中库: ${sqlitePath}；其余候选: ${candidateSqlitePaths.slice(1).join(', ')}`,
      );
    }
  }
  if (!fs.existsSync(sqlitePath)) {
    console.error(`[错误] 指定的源库不存在: ${sqlitePath}`);
    return 1;
  }

  const Database = loadBetterSqlite3();
  if (!Database) return 1;

  const stat = fs.statSync(sqlitePath);
  console.log(`源库: ${sqlitePath}（${formatBytes(stat.size)}，只读连接打开）`);

  let db;
  let dumpResult;
  let metaInfo = { available: false, versionValue: '缺失', hasMigration: false };
  try {
    db = new Database(sqlitePath, { readonly: true, fileMustExist: true, timeout: 5000 });
    db.pragma('busy_timeout = 5000');

    const readInSingleTx = db.transaction(() => {
      const loaded = loadSnapshotReadonly(db);
      let nextMetaInfo = { available: false, versionValue: '缺失', hasMigration: false };
      try {
        const metaRows = db.prepare('SELECT key, value FROM meta ORDER BY key').all();
        const versionRow = metaRows.find((r) => r.key === SCHEMA_VERSION_META_KEY);
        const migrationRow = metaRows.find((r) => r.key === MIGRATION_META_KEY);
        nextMetaInfo = {
          available: true,
          versionValue: versionRow ? versionRow.value : '缺失',
          hasMigration: Boolean(migrationRow),
        };
      } catch {
        nextMetaInfo = { available: false, versionValue: '缺失', hasMigration: false };
      }
      return { loaded, nextMetaInfo };
    });

    const txOutcome = readInSingleTx();
    dumpResult = txOutcome.loaded;
    metaInfo = txOutcome.nextMetaInfo;
  } catch (error) {
    console.error(`[错误] 无法读取源库（可能损坏或被占用）：${(error && error.message) || error}`);
    return 1;
  } finally {
    if (db && db.open) db.close();
  }

  const { snapshot, skippedRows, rawCounts } = dumpResult;
  const counts = countSnapshot(snapshot);

  if (metaInfo.available) {
    console.log(`meta.schema_version = ${metaInfo.versionValue}`);
    console.log(`meta.migration_from_json = ${metaInfo.hasMigration ? '存在' : '不存在'}`);
  } else {
    console.log('meta 表不可读（继续导出集合数据）');
  }

  // —— 先校验后原子落盘：避免损坏或不完整快照覆盖目标文件 ——
  let verifyOk = true;
  if (skippedRows > 0) {
    console.error(`[错误] 校验失败: 读取源库时跳过了 ${skippedRows} 条损坏或非法记录，导出结果不完整。`);
    verifyOk = false;
  }
  for (const collection of DB_COLLECTIONS) {
    if (counts[collection] !== rawCounts[collection]) {
      console.error(`[错误] 校验失败: ${collection} 源库行数 ${rawCounts[collection]} != 解析计数 ${counts[collection]}`);
      verifyOk = false;
    }
  }
  if (!verifyOk) return 1;

  const outPath = outPathArg
    ? path.resolve(outPathArg)
    : path.resolve(process.cwd(), `lifemanager-dump-${formatMtime(new Date()).replace(/[^0-9]/g, '')}.json`);
  const json = JSON.stringify(snapshot, null, 2);
  const outDir = path.dirname(outPath);
  const tempOutPath = path.join(
    outDir,
    `.${path.basename(outPath)}.${process.pid}.${Date.now()}.tmp`,
  );
  const cleanupTempOut = () => {
    try {
      if (fs.existsSync(tempOutPath)) {
        fs.rmSync(tempOutPath, { force: true });
      }
    } catch {
      // Best-effort cleanup of temp file.
    }
  };
  try {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(tempOutPath, json, 'utf8');
  } catch (error) {
    cleanupTempOut();
    console.error(`[错误] 写出失败: ${outPath} — ${(error && error.message) || error}`);
    return 1;
  }

  // 回读临时文件校验：确认落盘内容可重新解析且逐集合计数一致后，再原子替换目标文件
  try {
    const roundTrip = JSON.parse(fs.readFileSync(tempOutPath, 'utf8'));
    const roundTripCounts = countSnapshot(roundTrip);
    for (const collection of DB_COLLECTIONS) {
      if (roundTripCounts[collection] !== counts[collection]) {
        console.error(`[错误] 校验失败: ${collection} 导出计数 ${roundTripCounts[collection]} != 源库计数 ${counts[collection]}`);
        verifyOk = false;
      }
    }
  } catch (error) {
    console.error(`[错误] 校验失败: 导出文件无法重新解析 — ${(error && error.message) || error}`);
    verifyOk = false;
  }
  if (!verifyOk) {
    cleanupTempOut();
    return 1;
  }

  try {
    fs.renameSync(tempOutPath, outPath);
  } catch (error) {
    cleanupTempOut();
    console.error(`[错误] 写出失败: ${outPath} — ${(error && error.message) || error}`);
    return 1;
  }

  const dumpMd5 = md5File(outPath);
  const outStat = fs.statSync(outPath);
  console.log(`写入: ${outPath}（${formatBytes(outStat.size)}）`);
  console.log(`md5: ${dumpMd5}`);
  console.log('逐集合条数（与源库一致，已通过导出回读校验）:');
  printCounts(counts);
  console.log('说明：本导出与设置页「数据导出」、评测备份为同一备份格式（JSON.stringify(26 集合, null, 2)，只读导出，不改动源库）；safeStorage 加密的 API 密钥不在数据库内，继续保存在同目录 config.json 中。');
  return 0;
};

// ---------------------------------------------------------------------------
// CLI 入口
// ---------------------------------------------------------------------------

const printHelp = () => {
  console.log('用法：');
  console.log('  npm run migrate                        存储状态检查（只读：目录探测、文件存在性、meta 记录、逐集合行数）');
  console.log('  npm run migrate -- --db <sqlite路径或目录>');
  console.log('                                         只读检查指定 SQLite 库或数据目录（跳过默认目录探测）');
  console.log('  npm run migrate -- --dump-json [路径]   从 lifemanager.db 只读导出备份格式 JSON（默认写到当前目录 lifemanager-dump-<时间戳>.json）');
  console.log('  npm run migrate -- --db <sqlite路径> --dump-json <路径>');
  console.log('                                         显式指定源库（跳过目录探测，供临时库演练）');
  console.log('  npm run migrate -- --help              显示本帮助');
};

const main = () => {
  const argv = process.argv.slice(2);
  if (argv.length === 0) return runStatus();

  let mode = 'status';
  let outPathArg;
  let dbOverride;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      return 0;
    }
    if (arg === '--dump-json' || arg.startsWith('--dump-json=')) {
      mode = 'dump';
      if (arg.includes('=')) {
        outPathArg = arg.slice('--dump-json='.length);
        if (!outPathArg) {
          console.error('[错误] --dump-json= 参数缺少输出文件路径。');
          printHelp();
          return 1;
        }
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          outPathArg = next;
          i += 1;
        }
      }
      continue;
    }
    if (arg === '--db' || arg.startsWith('--db=')) {
      if (arg.includes('=')) {
        dbOverride = arg.slice('--db='.length);
        if (!dbOverride) {
          console.error('[错误] --db= 参数缺少数据库文件路径。');
          printHelp();
          return 1;
        }
      } else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) {
          console.error('[错误] --db 参数缺少数据库文件路径。');
          printHelp();
          return 1;
        }
        dbOverride = next;
        i += 1;
      }
      continue;
    }
    console.error(`[错误] 无法识别的参数: ${arg}`);
    printHelp();
    return 1;
  }

  return mode === 'dump' ? runDump(outPathArg, dbOverride) : runStatus(dbOverride);
};

process.exitCode = main();
