import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  DryRunDiffSummary,
  DryRunFieldDiff,
  ExternalRiskLevel,
} from '../../src/shared/externalAgentTypes';
import type { DBData } from '../../src/types';
import type { AgentActiveViewContext } from '../../src/types/aiAgent';
import { classifyWriteRisk } from '../ai/tools/hitlGate';
import { hasExplicitTierCFlagDeep } from './riskEngine';
import { createMemoryTools } from '../ai/tools/memoryTools';
import { createNotesTools } from '../ai/tools/notesTools';
import { createReadTools } from '../ai/tools/readTools';
import { createSignatureTools } from '../ai/tools/signatureTools';
import type {
  AgentRegisteredTool,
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
  now: () => string;
  createId: () => string;
}

export interface DryRunPlannerInput {
  toolName: string;
  args?: Record<string, unknown>;
  getSnapshot: () => DBData;
  getNotesRoot?: () => Promise<string | null | undefined> | string | null | undefined;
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

const collectTextFilesRecursive = async (
  rootDir: string,
  currentDir: string,
  out: Map<string, string>,
): Promise<void> => {
  let entries;
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true });
  } catch {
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
      await collectTextFilesRecursive(rootDir, fullPath, out);
      continue;
    }
    if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!TEXT_SANDBOX_EXTENSIONS.has(ext)) {
        continue;
      }
      const rel = toPosixRel(rootDir, fullPath);
      const content = await fs.readFile(fullPath, 'utf8');
      out.set(rel, content);
    }
  }
};

const MAX_SANDBOX_COPY_FILE_BYTES = 10 * 1024 * 1024;
const SKIPPED_BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.pdf',
  '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.mp4', '.mov',
  '.zip', '.tar', '.gz', '.7z', '.rar', '.exe', '.dll',
]);

const copyDirectorySafely = async (srcDir: string, destDir: string): Promise<void> => {
  let entries;
  try {
    entries = await fs.readdir(srcDir, { withFileTypes: true });
  } catch {
    return;
  }

  await fs.mkdir(destDir, { recursive: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink() || SKIPPED_SANDBOX_NAMES.has(entry.name)) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirectorySafely(srcPath, destPath);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SKIPPED_BINARY_EXTENSIONS.has(ext)) {
        continue;
      }
      const stat = await fs.stat(srcPath).catch(() => null);
      if (stat && stat.size > MAX_SANDBOX_COPY_FILE_BYTES) {
        continue;
      }
      await fs.copyFile(srcPath, destPath);
    }
  }
};

const diffNotesFiles = (
  beforeFiles: Map<string, string>,
  afterFiles: Map<string, string>,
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

  return { affectedPaths, diffs };
};

const inferTargetCount = (args: Record<string, unknown>): number | undefined => {
  if (Array.isArray(args.items)) {
    return args.items.length;
  }
  if (Array.isArray(args.taskIds)) {
    return args.taskIds.length;
  }
  if (Array.isArray(args.entries)) {
    return args.entries.length;
  }
  return undefined;
};

const resolveRiskLevel = (
  tool: AgentRegisteredTool | undefined,
  toolName: string,
  args: Record<string, unknown>,
): ExternalRiskLevel => {
  const classified = classifyWriteRisk({
    toolName,
    args,
    targetCount: inferTargetCount(args),
  });
  if (
    tool?.riskTier === 'tier_c'
    || classified === 'tier_c'
    || hasExplicitTierCFlagDeep(args)
  ) {
    return 'R3';
  }
  if (!tool) {
    return classified === 'tier_a' ? 'R1' : 'R2';
  }
  if (tool.readOnly || tool.riskTier === 'read') {
    return 'R0';
  }
  if (classified === 'tier_b' || tool.riskTier === 'tier_b') {
    return 'R2';
  }
  return 'R1';
};

const buildDefaultToolBus = (deps: DryRunToolBusDeps): AgentToolBus => {
  const tools = [
    ...createReadTools({
      getSnapshot: deps.getSnapshot,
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
      memoryRepo: null,
      getSnapshot: deps.getSnapshot,
    }),
    ...createSignatureTools({
      getSnapshot: deps.getSnapshot,
      now: deps.now,
    }),
  ];

  return createAgentToolRegistry(tools);
};

/**
 * 在深拷贝的内存 DBData 沙箱与临时克隆笔记目录中执行预演，返回结构化前后 Diff 且不触碰真实状态。
 */
export const runDryRunPreview = async (
  input: DryRunPlannerInput,
): Promise<DryRunPreviewResult> => {
  const args = input.args ?? {};
  const nowIso = input.nowIso?.trim() ? input.nowIso.trim() : new Date().toISOString();
  let autoIdSeq = 0;
  const createId = input.createId ?? (() => `dry-run-${++autoIdSeq}-${randomUUID().slice(0, 8)}`);

  const beforeDb = cloneDbData(input.getSnapshot());
  let sandboxDb = cloneDbData(beforeDb);

  let sandboxNotesRoot: string | null = null;
  const beforeFiles = new Map<string, string>();
  const needsNotesSandbox = input.toolName.startsWith('notes.');

  try {
    if (needsNotesSandbox) {
      sandboxNotesRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-dry-run-notes-'));
      const realNotesRoot = input.getNotesRoot ? await input.getNotesRoot() : null;
      if (typeof realNotesRoot === 'string' && realNotesRoot.trim()) {
        await copyDirectorySafely(realNotesRoot.trim(), sandboxNotesRoot);
        await collectTextFilesRecursive(sandboxNotesRoot, sandboxNotesRoot, beforeFiles);
      }
    }

    const resolvedNotesRoot = sandboxNotesRoot ?? path.join(os.tmpdir(), 'lm-dry-run-unused');
    const busDeps: DryRunToolBusDeps = {
      getSnapshot: () => sandboxDb,
      mutateDB: async (mutator) => {
        const draft = cloneDbData(sandboxDb);
        const { changedKeys, result } = mutator(draft);
        if (changedKeys.length > 0) {
          sandboxDb = draft;
        }
        return result;
      },
      getNotesRoot: () => resolvedNotesRoot,
      now: () => nowIso,
      createId,
    };

    const toolBus = input.createToolBus
      ? input.createToolBus(busDeps)
      : buildDefaultToolBus(busDeps);

    const tool = toolBus.getTool(input.toolName);
    const riskLevel = resolveRiskLevel(tool, input.toolName, args);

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

    const dbDiff = diffDbSnapshots(beforeDb, sandboxDb);
    const afterFiles = new Map<string, string>();
    if (sandboxNotesRoot) {
      await collectTextFilesRecursive(sandboxNotesRoot, sandboxNotesRoot, afterFiles);
    }
    const notesDiff = diffNotesFiles(beforeFiles, afterFiles);

    const affectedCollections = Array.from(
      new Set([
        ...dbDiff.affectedCollections,
        ...(notesDiff.affectedPaths.length > 0 ? ['notes'] : []),
      ]),
    ).sort();

    const diffs = [...dbDiff.diffs, ...notesDiff.diffs];
    const dryRunSummary: DryRunDiffSummary = {
      dryRun: true,
      toolName: input.toolName,
      riskLevel,
      willRequireLease: riskLevel === 'R1' || riskLevel === 'R2',
      affectedCollections,
      affectedPaths: notesDiff.affectedPaths,
      summary: formatDryRunSummary(outcome.summary, diffs.length),
      diffs,
    };

    return {
      ok: true,
      riskLevel,
      dryRunSummary,
      outcome,
    };
  } finally {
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
