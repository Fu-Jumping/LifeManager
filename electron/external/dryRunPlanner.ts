import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { buildDailyStatsFromFocusLogs } from '../../src/commands/focusDerived';
import { normalizeDailyWaterRecord } from '../../src/commands/waterModel';
import type {
  DryRunDiffSummary,
  DryRunFieldDiff,
  ExternalRiskLevel,
} from '../../src/shared/externalAgentTypes';
import type { FocusSessionSnapshot } from '../../src/shared/focusSessionTypes';
import type { DBData } from '../../src/types';
import type { AgentActiveViewContext } from '../../src/types/aiAgent';
import { normalizeStoredDBSnapshot } from '../db';
import {
  createFocusSessionRuntime,
  type FocusSessionRuntime,
} from '../focusSessionRuntime';
import {
  createAgentMemoryRepository,
  type AgentMemoryRepository,
} from '../storage/agentMemoryRepository';
import { ensureSchema } from '../storage/schema';
import { classifyExternalRisk, inferExternalTargetCount } from './riskEngine';
import { wrapToolWithPermissionPolicy } from '../ai/agentRuntimeService';
import { isLocalRecordsReadBlocked, isNotesWriteBlocked } from '../ai/tools/riskPolicy';
import { createFocusControlTools } from '../ai/tools/focusControlTools';
import { createMemoryTools } from '../ai/tools/memoryTools';
import { createNotesTools } from '../ai/tools/notesTools';
import { createReadTools } from '../ai/tools/readTools';
import { createSignatureTools } from '../ai/tools/signatureTools';
import { createSummaryTools } from '../ai/tools/summaryTools';
import type {
  AgentToolBus,
  AgentToolContext,
  AgentToolExecutionOutcome,
} from '../ai/tools/toolContract';
import { createAgentToolRegistry } from '../ai/tools/toolRegistry';
import { createWriteTools } from '../ai/tools/writeTools';

export interface DryRunToolBusDeps {
  getSnapshot: () => DBData;
  mutateDB: <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ) => Promise<T>;
  getNotesRoot: () => Promise<string> | string;
  memoryRepo?: AgentMemoryRepository | null;
  focusRuntime?: FocusSessionRuntime | null;
  getLiveFocusSnapshot?: () => FocusSessionSnapshot | null;
  checkFocusLockGate?: (action: 'ai-focus-control' | 'cli-focus-control') => {
    allowed: boolean;
    reason?: string;
    mode?: 'off' | 'offscreen' | 'work-focus';
  };
  now: () => string;
  createId: () => string;
}

export interface DryRunPlannerInput {
  toolName: string;
  args?: Record<string, unknown>;
  getSnapshot: () => DBData;
  getNotesRoot?: () => Promise<string | null | undefined> | string | null | undefined;
  getSqliteDatabase?: () => Database.Database | null;
  getLiveFocusSnapshot?: () => FocusSessionSnapshot | null;
  checkFocusLockGate?: (action: 'ai-focus-control' | 'cli-focus-control') => {
    allowed: boolean;
    reason?: string;
    mode?: 'off' | 'offscreen' | 'work-focus';
  };
  createToolBus?: (deps: DryRunToolBusDeps) => AgentToolBus;
  nowIso?: string;
  createId?: () => string;
  activeViewContext?: AgentActiveViewContext;
  runId?: string;
  sessionId?: string;
}

export interface DryRunPreviewResult {
  ok: boolean;
  riskLevel: ExternalRiskLevel;
  dryRunSummary?: DryRunDiffSummary;
  outcome: AgentToolExecutionOutcome;
  errorCode?: string;
  errorMessage?: string;
}

export class DryRunBlockedError extends Error {
  readonly code: string;
  readonly riskLevel: ExternalRiskLevel;
  readonly outcome: AgentToolExecutionOutcome;

  constructor(
    message: string,
    code: string,
    riskLevel: ExternalRiskLevel,
    outcome: AgentToolExecutionOutcome,
  ) {
    super(message);
    this.name = 'DryRunBlockedError';
    this.code = code;
    this.riskLevel = riskLevel;
    this.outcome = outcome;
  }
}

const cloneDbData = <T>(value: T): T => {
  if (value === undefined) {
    return value;
  }
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const deepEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== typeof right || left === null || right === null) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    for (let i = 0; i < left.length; i += 1) {
      if (!deepEqual(left[i], right[i])) {
        return false;
      }
    }
    return true;
  }
  if (typeof left === 'object' && typeof right === 'object') {
    const leftRec = left as Record<string, unknown>;
    const rightRec = right as Record<string, unknown>;
    const keys = new Set([...Object.keys(leftRec), ...Object.keys(rightRec)]);
    for (const key of keys) {
      if (!deepEqual(leftRec[key], rightRec[key])) {
        return false;
      }
    }
    return true;
  }
  return false;
};

const resolveEntityKey = (item: unknown, fallbackIndex: number): string => {
  if (isPlainRecord(item)) {
    if (typeof item.id === 'string' && item.id) {
      return item.id;
    }
    if (typeof item.id === 'number' && Number.isFinite(item.id)) {
      return String(item.id);
    }
    if (typeof item.date === 'string' && item.date) {
      return item.date;
    }
    if (typeof item.fieldKey === 'string' && item.fieldKey) {
      return item.fieldKey;
    }
  }
  return `index:${fallbackIndex}`;
};

const diffObjectFields = (
  collection: string,
  entityId: string,
  beforeObj: Record<string, unknown>,
  afterObj: Record<string, unknown>,
): DryRunFieldDiff[] => {
  const diffs: DryRunFieldDiff[] = [];
  const allKeys = Array.from(new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)])).sort();

  for (const field of allKeys) {
    const beforeVal = beforeObj[field];
    const afterVal = afterObj[field];
    if (deepEqual(beforeVal, afterVal)) {
      continue;
    }
    const changeType: DryRunFieldDiff['changeType'] =
      beforeVal === undefined
        ? 'added'
        : afterVal === undefined
          ? 'removed'
          : 'modified';
    diffs.push({
      target: `${collection}.${entityId}.${field}`,
      collection,
      entityId,
      field,
      changeType,
      before: beforeVal,
      after: afterVal,
    });
  }

  return diffs;
};

const diffArrayCollection = (
  collection: string,
  beforeList: readonly unknown[],
  afterList: readonly unknown[],
): DryRunFieldDiff[] => {
  const diffs: DryRunFieldDiff[] = [];
  const beforeMap = new Map<string, unknown>();
  const afterMap = new Map<string, unknown>();

  beforeList.forEach((item, index) => {
    beforeMap.set(resolveEntityKey(item, index), item);
  });
  afterList.forEach((item, index) => {
    afterMap.set(resolveEntityKey(item, index), item);
  });

  const allKeys = Array.from(new Set([...beforeMap.keys(), ...afterMap.keys()])).sort();
  for (const entityId of allKeys) {
    const beforeItem = beforeMap.get(entityId);
    const afterItem = afterMap.get(entityId);
    if (beforeItem === undefined && afterItem !== undefined) {
      diffs.push({
        target: `${collection}.${entityId}`,
        collection,
        entityId,
        changeType: 'added',
        before: null,
        after: afterItem,
      });
      continue;
    }
    if (beforeItem !== undefined && afterItem === undefined) {
      diffs.push({
        target: `${collection}.${entityId}`,
        collection,
        entityId,
        changeType: 'removed',
        before: beforeItem,
        after: null,
      });
      continue;
    }
    if (beforeItem !== undefined && afterItem !== undefined && !deepEqual(beforeItem, afterItem)) {
      if (isPlainRecord(beforeItem) && isPlainRecord(afterItem)) {
        diffs.push(...diffObjectFields(collection, entityId, beforeItem, afterItem));
      } else {
        diffs.push({
          target: `${collection}.${entityId}`,
          collection,
          entityId,
          changeType: 'modified',
          before: beforeItem,
          after: afterItem,
        });
      }
    }
  }

  return diffs;
};

const diffDbSnapshots = (
  beforeDb: DBData,
  afterDb: DBData,
): { affectedCollections: string[]; diffs: DryRunFieldDiff[] } => {
  const diffs: DryRunFieldDiff[] = [];
  const affectedCollections = new Set<string>();

  const beforeRecord = beforeDb as unknown as Record<string, unknown>;
  const afterRecord = afterDb as unknown as Record<string, unknown>;
  const allCollections = Array.from(
    new Set([...Object.keys(beforeRecord), ...Object.keys(afterRecord)]),
  ).sort();

  for (const collection of allCollections) {
    const beforeVal = beforeRecord[collection];
    const afterVal = afterRecord[collection];
    if (deepEqual(beforeVal, afterVal)) {
      continue;
    }

    affectedCollections.add(collection);

    if (Array.isArray(beforeVal) || Array.isArray(afterVal)) {
      diffs.push(
        ...diffArrayCollection(
          collection,
          Array.isArray(beforeVal) ? beforeVal : [],
          Array.isArray(afterVal) ? afterVal : [],
        ),
      );
      continue;
    }

    if (isPlainRecord(beforeVal) || isPlainRecord(afterVal)) {
      const bMap = isPlainRecord(beforeVal) ? beforeVal : {};
      const aMap = isPlainRecord(afterVal) ? afterVal : {};
      if (collection === 'journals') {
        const dateKeys = Array.from(new Set([...Object.keys(bMap), ...Object.keys(aMap)])).sort();
        for (const dateKey of dateKeys) {
          const bEntry = bMap[dateKey];
          const aEntry = aMap[dateKey];
          if (deepEqual(bEntry, aEntry)) {
            continue;
          }
          if (bEntry === undefined) {
            diffs.push({
              target: `${collection}.${dateKey}`,
              collection,
              entityId: dateKey,
              changeType: 'added',
              before: null,
              after: aEntry,
            });
          } else if (aEntry === undefined) {
            diffs.push({
              target: `${collection}.${dateKey}`,
              collection,
              entityId: dateKey,
              changeType: 'removed',
              before: bEntry,
              after: null,
            });
          } else if (isPlainRecord(bEntry) && isPlainRecord(aEntry)) {
            diffs.push(...diffObjectFields(collection, dateKey, bEntry, aEntry));
          }
        }
      } else {
        diffs.push(...diffObjectFields(collection, collection, bMap, aMap));
      }
      continue;
    }

    diffs.push({
      target: collection,
      collection,
      changeType:
        beforeVal === undefined ? 'added' : afterVal === undefined ? 'removed' : 'modified',
      before: beforeVal,
      after: afterVal,
    });
  }

  return {
    affectedCollections: Array.from(affectedCollections).sort(),
    diffs,
  };
};

const toPosixRel = (rootDir: string, fullPath: string): string =>
  path.relative(rootDir, fullPath).split(path.sep).join('/');

const SKIPPED_SANDBOX_NAMES = new Set(['.git', 'node_modules', '.DS_Store', 'Thumbs.db']);
const TEXT_SANDBOX_EXTENSIONS = new Set(['.md', '.markdown', '.json', '.txt']);
const READ_ONLY_NOTES_TOOLS = new Set([
  'notes.list_tree',
  'notes.read',
  'notes.search',
  'notes.meta_get',
]);
const MAX_SANDBOX_WARNINGS = 50;

const pushSandboxWarning = (warnings: string[] | undefined, message: string): void => {
  if (!warnings) {
    return;
  }
  if (warnings.length < MAX_SANDBOX_WARNINGS) {
    warnings.push(message);
  }
};

const collectTextFilesRecursive = async (
  rootDir: string,
  currentDir: string,
  out: Map<string, string>,
  dirs?: Set<string>,
  warnings?: string[],
): Promise<void> => {
  let entries;
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true });
  } catch (error) {
    const relDir = toPosixRel(rootDir, currentDir) || '.';
    pushSandboxWarning(
      warnings,
      `读取笔记目录失败（${relDir}）: ${error instanceof Error ? error.message : String(error)}`,
    );
    return;
  }

  for (const entry of entries) {
    if (SKIPPED_SANDBOX_NAMES.has(entry.name)) {
      continue;
    }
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isSymbolicLink()) {
      continue;
    }
    if (entry.isDirectory()) {
      if (dirs && !entry.name.startsWith('.')) {
        dirs.add(toPosixRel(rootDir, fullPath));
      }
      await collectTextFilesRecursive(rootDir, fullPath, out, dirs, warnings);
      continue;
    }
    if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!TEXT_SANDBOX_EXTENSIONS.has(ext)) {
        continue;
      }
      const rel = toPosixRel(rootDir, fullPath);
      try {
        const content = await fs.readFile(fullPath, 'utf8');
        out.set(rel, content);
      } catch (error) {
        pushSandboxWarning(
          warnings,
          `读取笔记文件失败（${rel}）: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
};

const MAX_SANDBOX_COPY_FILE_BYTES = 10 * 1024 * 1024;
const MAX_SANDBOX_COPY_TOTAL_BYTES = 100 * 1024 * 1024;
const SKIPPED_BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.pdf',
  '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.mp4', '.mov',
  '.zip', '.tar', '.gz', '.7z', '.rar', '.exe', '.dll',
]);

interface SandboxCopyBudget {
  copiedBytes: number;
  budgetExhaustedWarned: boolean;
}

const copyDirectorySafely = async (
  srcDir: string,
  destDir: string,
  warnings?: string[],
  budget: SandboxCopyBudget = { copiedBytes: 0, budgetExhaustedWarned: false },
): Promise<void> => {
  if (budget.copiedBytes >= MAX_SANDBOX_COPY_TOTAL_BYTES) {
    return;
  }
  let entries;
  try {
    entries = await fs.readdir(srcDir, { withFileTypes: true });
  } catch (error) {
    pushSandboxWarning(
      warnings,
      `扫描源笔记目录失败（${path.basename(srcDir) || srcDir}）: ${error instanceof Error ? error.message : String(error)}`,
    );
    return;
  }

  try {
    await fs.mkdir(destDir, { recursive: true });
  } catch (error) {
    pushSandboxWarning(
      warnings,
      `创建沙箱笔记目录失败: ${error instanceof Error ? error.message : String(error)}`,
    );
    return;
  }
  for (const entry of entries) {
    if (budget.copiedBytes >= MAX_SANDBOX_COPY_TOTAL_BYTES) {
      break;
    }
    if (
      entry.isSymbolicLink()
      || SKIPPED_SANDBOX_NAMES.has(entry.name)
      || (path.basename(srcDir) === '.lifemanager' && entry.name === 'undo-snapshots')
    ) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirectorySafely(srcPath, destPath, warnings, budget);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SKIPPED_BINARY_EXTENSIONS.has(ext)) {
        continue;
      }
      let stat = null;
      try {
        stat = await fs.stat(srcPath);
      } catch (error) {
        pushSandboxWarning(
          warnings,
          `读取文件信息失败（${entry.name}）: ${error instanceof Error ? error.message : String(error)}`,
        );
        continue;
      }
      if (stat.size > MAX_SANDBOX_COPY_FILE_BYTES) {
        pushSandboxWarning(warnings, `跳过超过 10 MiB 的文件（${entry.name}）`);
        continue;
      }
      if (budget.copiedBytes + stat.size > MAX_SANDBOX_COPY_TOTAL_BYTES) {
        if (!budget.budgetExhaustedWarned) {
          budget.budgetExhaustedWarned = true;
          pushSandboxWarning(warnings, '沙箱笔记复制总量已达 100 MiB 上限，已跳过剩余文件');
        }
        continue;
      }
      try {
        await fs.copyFile(srcPath, destPath);
        budget.copiedBytes += stat.size;
      } catch (error) {
        pushSandboxWarning(
          warnings,
          `复制沙箱文件失败（${entry.name}）: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
};

const diffNotesFiles = (
  beforeFiles: Map<string, string>,
  afterFiles: Map<string, string>,
  beforeDirs?: Set<string>,
  afterDirs?: Set<string>,
): { affectedPaths: string[]; diffs: DryRunFieldDiff[] } => {
  const diffs: DryRunFieldDiff[] = [];
  const affectedPaths: string[] = [];
  const allPaths = Array.from(new Set([...beforeFiles.keys(), ...afterFiles.keys()])).sort();

  for (const relPath of allPaths) {
    const beforeContent = beforeFiles.get(relPath);
    const afterContent = afterFiles.get(relPath);
    if (beforeContent === afterContent) {
      continue;
    }
    affectedPaths.push(relPath);
    if (beforeContent === undefined && afterContent !== undefined) {
      diffs.push({
        target: `notes:${relPath}`,
        collection: 'notes',
        path: relPath,
        field: 'content',
        changeType: 'added',
        before: null,
        after: afterContent,
      });
    } else if (beforeContent !== undefined && afterContent === undefined) {
      diffs.push({
        target: `notes:${relPath}`,
        collection: 'notes',
        path: relPath,
        field: 'content',
        changeType: 'removed',
        before: beforeContent,
        after: null,
      });
    } else {
      diffs.push({
        target: `notes:${relPath}`,
        collection: 'notes',
        path: relPath,
        field: 'content',
        changeType: 'modified',
        before: beforeContent,
        after: afterContent,
      });
    }
  }

  if (beforeDirs && afterDirs) {
    const allDirs = Array.from(new Set([...beforeDirs, ...afterDirs])).sort();
    for (const dirPath of allDirs) {
      const existedBefore = beforeDirs.has(dirPath);
      const existsAfter = afterDirs.has(dirPath);
      if (existedBefore === existsAfter) continue;
      affectedPaths.push(dirPath);
      diffs.push({
        target: `notes:${dirPath}/`,
        collection: 'notes',
        path: dirPath,
        field: 'directory',
        changeType: existsAfter ? 'added' : 'removed',
        before: existedBefore ? dirPath : null,
        after: existsAfter ? dirPath : null,
      });
    }
  }

  return { affectedPaths, diffs };
};

const MEMORY_SANDBOX_TABLES = [
  'user_profile_fields',
  'profile_revision_proposals',
  'memory_items',
  'memory_provenance',
  'memory_audit_log',
] as const;

const sqliteTableExists = (db: Database.Database, tableName: string): boolean => {
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName) as { cnt: number } | undefined;
  return (row?.cnt ?? 0) > 0;
};

const createSandboxMemoryDb = (
  sourceDb?: Database.Database | null,
): Database.Database => {
  const memDb = new Database(':memory:');
  ensureSchema(memDb);

  if (sourceDb && sourceDb.open) {
    const prevForeignKeys = Boolean(memDb.pragma('foreign_keys', { simple: true }));
    const copyTx = memDb.transaction(() => {
      for (const table of MEMORY_SANDBOX_TABLES) {
        if (!sqliteTableExists(sourceDb, table) || !sqliteTableExists(memDb, table)) {
          continue;
        }
        const rows = sourceDb.prepare(`SELECT * FROM "${table}"`).all() as Array<
          Record<string, unknown>
        >;
        if (rows.length === 0) continue;
        const targetCols = new Set(
          (memDb.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map(
            (col) => col.name,
          ),
        );
        const cols = Object.keys(rows[0]!).filter((col) => targetCols.has(col));
        if (cols.length === 0) continue;
        const quotedCols = cols.map((col) => `"${col}"`).join(', ');
        const placeholders = cols.map(() => '?').join(', ');
        const insertStmt = memDb.prepare(
          `INSERT INTO "${table}" (${quotedCols}) VALUES (${placeholders})`,
        );
        for (const row of rows) {
          insertStmt.run(...cols.map((col) => row[col]));
        }
      }

      if (
        sqliteTableExists(sourceDb, 'memory_items_fts')
        && sqliteTableExists(memDb, 'memory_items_fts')
      ) {
        const ftsRows = sourceDb
          .prepare('SELECT memory_id, segmented_text, tags_text FROM "memory_items_fts"')
          .all() as Array<{
            memory_id: string;
            segmented_text: string;
            tags_text: string;
          }>;
        const insertFts = memDb.prepare(
          'INSERT INTO "memory_items_fts" (memory_id, segmented_text, tags_text) VALUES (?, ?, ?)',
        );
        for (const row of ftsRows) {
          insertFts.run(row.memory_id, row.segmented_text, row.tags_text);
        }
      }
    });

    memDb.pragma('foreign_keys = OFF');
    try {
      copyTx();
    } finally {
      memDb.pragma(`foreign_keys = ${prevForeignKeys ? 'ON' : 'OFF'}`);
    }
  }

  return memDb;
};

interface SandboxMemorySnapshot {
  memoryItems: Array<Record<string, unknown>>;
  userProfileFields: Array<Record<string, unknown>>;
  profileRevisionProposals: Array<Record<string, unknown>>;
  memoryProvenance: Array<Record<string, unknown>>;
  memoryAuditLog: Array<Record<string, unknown>>;
}

const readSandboxTableSorted = (
  memDb: Database.Database,
  table: string,
): Array<Record<string, unknown>> => {
  if (!sqliteTableExists(memDb, table)) {
    return [];
  }
  const cols = (memDb.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map(
    (col) => col.name,
  );
  const orderBy = cols.includes('id') ? 'id ASC' : 'rowid ASC';
  return memDb
    .prepare(`SELECT * FROM "${table}" ORDER BY ${orderBy}`)
    .all() as Array<Record<string, unknown>>;
};

const readSandboxMemorySnapshot = (memDb: Database.Database): SandboxMemorySnapshot => ({
  memoryItems: memDb
    .prepare(
      `SELECT id, memory_type, domain, title, content, tags_json, valid_from, valid_to,
        created_at, invalid_at, superseded_by, status, importance, confidence, evidence_count,
        last_confirmed_at, pinned, authority, privacy_level, deleted_at
        FROM "memory_items" ORDER BY id ASC`,
    )
    .all() as Array<Record<string, unknown>>,
  userProfileFields: memDb
    .prepare(
      `SELECT field_key AS fieldKey, category, label, value_text, authority, confidence,
        evidence_count, evidence_refs_json, privacy_level, updated_by, created_at, updated_at
        FROM "user_profile_fields" ORDER BY field_key ASC`,
    )
    .all() as Array<Record<string, unknown>>,
  profileRevisionProposals: memDb
    .prepare('SELECT * FROM "profile_revision_proposals" ORDER BY id ASC')
    .all() as Array<Record<string, unknown>>,
  memoryProvenance: readSandboxTableSorted(memDb, 'memory_provenance'),
  memoryAuditLog: readSandboxTableSorted(memDb, 'memory_audit_log'),
});

const diffSandboxMemorySnapshots = (
  before: SandboxMemorySnapshot,
  after: SandboxMemorySnapshot,
): { affectedCollections: string[]; diffs: DryRunFieldDiff[] } => {
  const affectedCollections: string[] = [];
  const diffs: DryRunFieldDiff[] = [];

  for (const collection of [
    'memoryItems',
    'userProfileFields',
    'profileRevisionProposals',
    'memoryProvenance',
    'memoryAuditLog',
  ] as const) {
    const colDiffs = diffArrayCollection(collection, before[collection], after[collection]);
    if (colDiffs.length > 0) {
      affectedCollections.push(collection);
      diffs.push(...colDiffs);
    }
  }

  return { affectedCollections, diffs };
};

const buildDefaultToolBus = (deps: DryRunToolBusDeps): AgentToolBus => {
  const tools = [
    ...createReadTools({
      getSnapshot: deps.getSnapshot,
      memoryRepo: deps.memoryRepo ?? null,
      getLiveFocusSnapshot:
        deps.getLiveFocusSnapshot
        ?? (deps.focusRuntime ? () => deps.focusRuntime!.getSnapshot() : undefined),
      now: deps.now,
    }),
    ...createWriteTools({
      getSnapshot: deps.getSnapshot,
      mutateDB: deps.mutateDB,
      now: deps.now,
      createId: deps.createId,
    }),
    ...createNotesTools({
      getNotesRoot: deps.getNotesRoot,
      now: deps.now,
    }),
    ...createMemoryTools({
      memoryRepo: deps.memoryRepo ?? null,
      getSnapshot: deps.getSnapshot,
    }),
    ...createFocusControlTools({
      focusRuntime: deps.focusRuntime ?? null,
      focusFloatingManager: null,
      getSnapshot: deps.getSnapshot,
      checkFocusLockGate: deps.checkFocusLockGate,
    }),
    ...createSummaryTools({
      getSnapshot: deps.getSnapshot,
      summaryExportService: null,
      now: deps.now,
    }),
    ...createSignatureTools({
      getSnapshot: deps.getSnapshot,
      now: deps.now,
    }),
  ];

  return createAgentToolRegistry(
    tools.map((tool) => wrapToolWithPermissionPolicy(tool, deps.getSnapshot)),
  );
};

/**
 * 在深拷贝的内存 DBData 沙箱、内存记忆库、无头专注运行时与临时克隆笔记目录中执行预演，返回结构化前后 Diff 且不触碰真实状态。
 */
export const runDryRunPreview = async (
  input: DryRunPlannerInput,
): Promise<DryRunPreviewResult> => {
  const args = isPlainRecord(input.args) ? input.args : {};
  const rawNowIso = typeof input.nowIso === 'string' ? input.nowIso.trim() : '';
  const nowIso =
    rawNowIso
    && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.test(rawNowIso)
    && Number.isFinite(Date.parse(rawNowIso))
      ? rawNowIso
      : new Date().toISOString();
  let autoIdSeq = 0;
  const createId = input.createId ?? (() => `dry-run-${++autoIdSeq}-${randomUUID().slice(0, 8)}`);

  const beforeDb = cloneDbData(input.getSnapshot());
  let sandboxDb = cloneDbData(beforeDb);

  let sandboxNotesRoot: string | null = null;
  let sandboxMemoryDb: Database.Database | null = null;
  let sandboxFocusRuntime: FocusSessionRuntime | null = null;
  let beforeMemorySnapshot: SandboxMemorySnapshot | null = null;
  const beforeFiles = new Map<string, string>();
  const beforeDirs = new Set<string>();
  const sandboxWarnings: string[] = [];
  const needsNotesSandbox = input.toolName.startsWith('notes.');
  const isReadOnlyNotesTool = READ_ONLY_NOTES_TOOLS.has(input.toolName);
  const localRecordsReadBlocked = isLocalRecordsReadBlocked(input.toolName, beforeDb.settings);
  const notesWriteBlocked = isNotesWriteBlocked(input.toolName, beforeDb.settings);
  if (needsNotesSandbox && (localRecordsReadBlocked || notesWriteBlocked)) {
    const blockedMsg = notesWriteBlocked
      ? '当前已在权限设置中开启「笔记只读」，预演已拦截该笔记写入操作。'
      : '当前已在权限设置中关闭「读取本地记录」，预演已拦截该笔记读取操作。';
    const blockedOutcome: AgentToolExecutionOutcome = {
      kind: 'blocked',
      code: 'permission_denied',
      message: blockedMsg,
      recoverable: true,
    };
    return {
      ok: false,
      riskLevel: classifyExternalRisk({
        toolName: input.toolName,
        args,
        readOnly: isReadOnlyNotesTool,
        targetCount: inferExternalTargetCount(args),
      }),
      outcome: blockedOutcome,
      errorCode: 'permission_denied',
      errorMessage: blockedMsg,
    };
  }
  let sandboxDbMutated = false;
  const mutatedSandboxKeys = new Set<keyof DBData>();

  try {
    const rawNotesRoot = needsNotesSandbox && input.getNotesRoot
      ? await input.getNotesRoot()
      : null;
    const realNotesRoot =
      typeof rawNotesRoot === 'string' && rawNotesRoot.trim()
        ? rawNotesRoot.trim()
        : null;

    if (needsNotesSandbox && !isReadOnlyNotesTool) {
      sandboxNotesRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-dry-run-notes-'));
      if (realNotesRoot) {
        await copyDirectorySafely(realNotesRoot, sandboxNotesRoot, sandboxWarnings);
        await collectTextFilesRecursive(
          sandboxNotesRoot,
          sandboxNotesRoot,
          beforeFiles,
          beforeDirs,
          sandboxWarnings,
        );
      }
    }

    const mutateSandboxDb = async <T>(
      mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ): Promise<T> => {
      const draft = cloneDbData(sandboxDb);
      const { changedKeys, result } = mutator(draft);
      if (changedKeys.length > 0) {
        sandboxDb = draft;
        sandboxDbMutated = true;
        for (const key of changedKeys) {
          mutatedSandboxKeys.add(key);
        }
      }
      return result;
    };

    let sandboxMemoryRepo: AgentMemoryRepository | null = null;
    let beforeFocusSnapshot: FocusSessionSnapshot | null = null;
    if (!input.createToolBus) {
      sandboxMemoryDb = createSandboxMemoryDb(input.getSqliteDatabase?.() ?? null);
      sandboxMemoryRepo = createAgentMemoryRepository(sandboxMemoryDb);
      beforeMemorySnapshot = readSandboxMemorySnapshot(sandboxMemoryDb);

      const parsedNowMs = Date.parse(nowIso);
      const fixedNowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
      const liveFocusBefore = input.getLiveFocusSnapshot?.() ?? null;
      sandboxFocusRuntime = createFocusSessionRuntime({
        initialSnapshot: liveFocusBefore,
        addFocusSession: async (log) => {
          await mutateSandboxDb((draft) => {
            draft.focusLogs = [
              ...(draft.focusLogs ?? []),
              {
                ...log,
                id: createId(),
                createdAt: nowIso,
                updatedAt: nowIso,
                deletedAt: null,
              },
            ];
            return { changedKeys: ['focusLogs'], result: undefined };
          });
        },
        now: () => fixedNowMs,
        monotonicNow: () => fixedNowMs,
        setInterval: (() => 0) as unknown as typeof setInterval,
        clearInterval: (() => undefined) as unknown as typeof clearInterval,
      });
      beforeFocusSnapshot = structuredClone(sandboxFocusRuntime.getSnapshot());
    }

    const resolvedNotesRoot = isReadOnlyNotesTool
      ? (realNotesRoot ?? path.join(os.tmpdir(), 'lm-dry-run-unused'))
      : (sandboxNotesRoot ?? path.join(os.tmpdir(), 'lm-dry-run-unused'));
    const busDeps: DryRunToolBusDeps = {
      getSnapshot: () => sandboxDb,
      mutateDB: mutateSandboxDb,
      getNotesRoot: () => resolvedNotesRoot,
      memoryRepo: sandboxMemoryRepo,
      focusRuntime: sandboxFocusRuntime,
      getLiveFocusSnapshot:
        sandboxFocusRuntime
          ? () => sandboxFocusRuntime!.getSnapshot()
          : input.getLiveFocusSnapshot,
      checkFocusLockGate: input.checkFocusLockGate,
      now: () => nowIso,
      createId,
    };

    const toolBus = input.createToolBus
      ? input.createToolBus(busDeps)
      : buildDefaultToolBus(busDeps);

    const tool = toolBus.getTool(input.toolName);
    const riskLevel = classifyExternalRisk({
      toolName: input.toolName,
      args,
      readOnly: Boolean(tool && (tool.readOnly || tool.riskTier === 'read')),
      riskTier: tool?.riskTier,
      targetCount: inferExternalTargetCount(args),
    });

    if (riskLevel === 'R3') {
      const blockedOutcome: AgentToolExecutionOutcome = {
        kind: 'blocked',
        code: 'tier_c_forbidden',
        message: '出于数据与隐私安全考虑，助手不允许执行这项高风险操作。',
        recoverable: false,
      };
      return {
        ok: false,
        riskLevel: 'R3',
        outcome: blockedOutcome,
        errorCode: 'tier_c_forbidden',
        errorMessage: blockedOutcome.message,
      };
    }

    const callId = 'dry-run-call';
    const ctx: AgentToolContext = {
      runId: input.runId ?? `dry-run-${randomUUID()}`,
      sessionId: input.sessionId ?? 'dry-run-session',
      nowIso,
      userInput: `dry-run ${input.toolName}`,
      bypassHitlWithSnapshot: true,
      approvedToolCallIds: new Set([callId]),
      currentToolCallId: callId,
      ...(input.activeViewContext ? { activeViewContext: input.activeViewContext } : {}),
    };

    const outcome = await toolBus.executeToolCall(
      { id: callId, name: input.toolName, args },
      ctx,
    );

    if (outcome.kind !== 'ok') {
      const errorCode = outcome.kind === 'blocked' ? outcome.code : 'needs_approval';
      const errorMessage =
        outcome.kind === 'blocked'
          ? outcome.message
          : `操作「${input.toolName}」需要人工确认后才能执行`;
      return {
        ok: false,
        riskLevel,
        outcome,
        errorCode,
        errorMessage,
      };
    }

    if (sandboxDbMutated) {
      const derivedKeys = new Set<keyof DBData>(mutatedSandboxKeys);
      if (
        (mutatedSandboxKeys.has('waterRecords') || mutatedSandboxKeys.has('settings'))
        && (mutatedSandboxKeys.has('waterRecords') || Array.isArray(sandboxDb.waterRecords))
      ) {
        const defaultGoal = sandboxDb.settings?.diet?.dailyWaterGoal ?? 2000;
        sandboxDb.waterRecords = (sandboxDb.waterRecords ?? []).map((record) =>
          normalizeDailyWaterRecord(record, defaultGoal),
        );
        derivedKeys.add('waterRecords');
      }
      if (mutatedSandboxKeys.has('focusLogs')) {
        sandboxDb.dailyStats = buildDailyStatsFromFocusLogs(sandboxDb.focusLogs ?? []);
        derivedKeys.add('dailyStats');
      }
      const normalized = normalizeStoredDBSnapshot(cloneDbData(sandboxDb)) as unknown as Record<
        string,
        unknown
      >;
      const sandboxRecord = sandboxDb as unknown as Record<string, unknown>;
      for (const key of derivedKeys) {
        const keyStr = String(key);
        if (Object.prototype.hasOwnProperty.call(normalized, keyStr)) {
          sandboxRecord[keyStr] = normalized[keyStr];
        }
      }
    }

    const dbDiff = diffDbSnapshots(beforeDb, sandboxDb);
    const memoryDiff =
      sandboxMemoryDb && beforeMemorySnapshot
        ? diffSandboxMemorySnapshots(beforeMemorySnapshot, readSandboxMemorySnapshot(sandboxMemoryDb))
        : { affectedCollections: [] as string[], diffs: [] as DryRunFieldDiff[] };
    const afterFiles = new Map<string, string>();
    const afterDirs = new Set<string>();
    if (sandboxNotesRoot) {
      await collectTextFilesRecursive(
        sandboxNotesRoot,
        sandboxNotesRoot,
        afterFiles,
        afterDirs,
        sandboxWarnings,
      );
    }
    const notesDiff = diffNotesFiles(beforeFiles, afterFiles, beforeDirs, afterDirs);
    const focusDiffs: DryRunFieldDiff[] = [];
    if (sandboxFocusRuntime && beforeFocusSnapshot) {
      const afterFocusSnapshot = sandboxFocusRuntime.getSnapshot();
      const beforeView = {
        status: beforeFocusSnapshot.status,
        mode: beforeFocusSnapshot.mode,
        customMinutes: beforeFocusSnapshot.customMinutes,
        initialTimeSeconds: beforeFocusSnapshot.initialTimeSeconds,
        selection: beforeFocusSnapshot.selection,
      };
      const afterView = {
        status: afterFocusSnapshot.status,
        mode: afterFocusSnapshot.mode,
        customMinutes: afterFocusSnapshot.customMinutes,
        initialTimeSeconds: afterFocusSnapshot.initialTimeSeconds,
        selection: afterFocusSnapshot.selection,
      };
      if (JSON.stringify(beforeView) !== JSON.stringify(afterView)) {
        focusDiffs.push({
          target: 'focusSession',
          collection: 'focusSession',
          changeType: 'modified',
          before: beforeView,
          after: afterView,
        });
      }
    }

    const affectedCollections = Array.from(
      new Set([
        ...dbDiff.affectedCollections,
        ...memoryDiff.affectedCollections,
        ...(focusDiffs.length > 0 ? ['focusSession'] : []),
        ...(notesDiff.affectedPaths.length > 0 ? ['notes'] : []),
      ]),
    ).sort();

    const rawDiffs = [...dbDiff.diffs, ...memoryDiff.diffs, ...focusDiffs, ...notesDiff.diffs];
    const localRecordsReadDisabled = beforeDb.settings?.ai?.allowLocalRecordsRead === false;
    const redactedAffectedPaths = localRecordsReadDisabled
      ? notesDiff.affectedPaths.map((_filePath, index) => `[已受隐私策略隐藏:${index + 1}]`)
      : notesDiff.affectedPaths;
    const diffs = localRecordsReadDisabled
      ? rawDiffs.map((diff, index) => ({
          ...diff,
          ...(diff.collection === 'notes' && diff.path !== undefined
            ? {
                path: `[已受隐私策略隐藏:${index + 1}]`,
                target: `notes:[已受隐私策略隐藏:${index + 1}]`,
              }
            : {}),
          ...(diff.before !== undefined ? { before: '[已受隐私策略隐藏]' } : {}),
          ...(diff.after !== undefined ? { after: '[已受隐私策略隐藏]' } : {}),
        }))
      : rawDiffs;
    const baseSummary = localRecordsReadDisabled
      ? `${DRY_RUN_PREFIX}预计影响 ${affectedCollections.length > 0 ? affectedCollections.join('、') : '0'} 项集合（共 ${diffs.length} 处变更，详细内容受隐私策略隐藏）`
      : formatDryRunSummary(outcome.summary, diffs.length);
    const summaryWithWarnings =
      !localRecordsReadDisabled && sandboxWarnings.length > 0
        ? `${baseSummary}（沙箱提示：${sandboxWarnings.slice(0, 3).join('；')}${sandboxWarnings.length > 3 ? ` 等 ${sandboxWarnings.length} 条` : ''}）`
        : baseSummary;
    const dryRunSummary: DryRunDiffSummary = {
      dryRun: true,
      toolName: input.toolName,
      riskLevel,
      willRequireLease: riskLevel === 'R1' || riskLevel === 'R2',
      affectedCollections,
      affectedPaths: redactedAffectedPaths,
      summary: summaryWithWarnings,
      diffs,
      ...(!localRecordsReadDisabled && sandboxWarnings.length > 0 ? { warnings: sandboxWarnings } : {}),
    };

    return {
      ok: true,
      riskLevel,
      dryRunSummary,
      outcome,
    };
  } finally {
    sandboxFocusRuntime?.dispose();
    if (sandboxMemoryDb && sandboxMemoryDb.open) {
      sandboxMemoryDb.close();
    }
    if (sandboxNotesRoot) {
      await fs.rm(sandboxNotesRoot, { recursive: true, force: true }).catch(() => {});
    }
  }
};

const DRY_RUN_PREFIX = '【预演·未落盘】';

const DRY_RUN_VERB_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  ['已软删除', '将软删除'],
  ['已创建', '将创建'],
  ['已新增', '将新增'],
  ['已添加', '将添加'],
  ['已更新', '将更新'],
  ['已修改', '将修改'],
  ['已替换', '将替换'],
  ['已覆盖', '将覆盖'],
  ['已追加', '将追加'],
  ['已写入', '将写入'],
  ['已记录', '将记录'],
  ['已删除', '将删除'],
  ['已移除', '将移除'],
  ['已归档', '将归档'],
  ['已恢复', '将恢复'],
  ['已保存', '将保存'],
  ['已生成', '将生成'],
  ['已重命名', '将重命名'],
  ['已移动', '将移动'],
  ['已打卡', '将打卡'],
  ['已完成', '将完成'],
  ['已批量', '将批量'],
  ['已设置', '将设置'],
  ['已启动', '将启动'],
  ['已暂停', '将暂停'],
  ['已停止', '将停止'],
];

/**
 * 将执行器返回的完成态中文摘要规范化为预演态描述，避免误导为已真实落盘。
 */
export const formatDryRunSummary = (rawSummary: string, diffCount: number): string => {
  const trimmed = rawSummary.trim();
  if (!trimmed) {
    return `${DRY_RUN_PREFIX}预计产生 ${diffCount} 项变更`;
  }
  if (trimmed.startsWith(DRY_RUN_PREFIX)) {
    return trimmed;
  }
  let normalized = trimmed;
  for (const [pastVerb, futureVerb] of DRY_RUN_VERB_REPLACEMENTS) {
    normalized = normalized.replaceAll(pastVerb, futureVerb);
  }
  return `${DRY_RUN_PREFIX}${normalized}`;
};

/**
 * 执行预演并直接返回 DryRunDiffSummary；若被 R3 或校验规则拦截则抛出 DryRunBlockedError。
 */
export const executeDryRunPreview = async (
  input: DryRunPlannerInput,
): Promise<DryRunDiffSummary> => {
  const result = await runDryRunPreview(input);
  if (!result.ok || !result.dryRunSummary) {
    throw new DryRunBlockedError(
      result.errorMessage ?? `预演失败: ${input.toolName}`,
      result.errorCode ?? 'dry_run_failed',
      result.riskLevel,
      result.outcome,
    );
  }
  return result.dryRunSummary;
};
