import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { DailyJournal, DBData, ResolvedColorMode, ResolvedThemeMode } from '../../src/types';
import type {
  AgentPendingActionDraft,
  AgentPendingRunSummary,
  AgentRefreshPendingInput,
  AgentRefreshPendingResult,
  AgentRejectInput,
  AgentRejectResult,
  AgentResumeInput,
  AgentRunInput,
  AgentRunResult,
  AgentUndoInput,
  AgentUndoResult,
} from '../../src/types/aiAgent';
import * as dbModule from '../db';
import {
  getDBGenerationSnapshot,
  getMainDB,
  getMainSqliteDatabase,
  mutateMainDB,
} from '../db';
import type { ReflectionPackDomain } from '../../src/services/weeklyReflectionPack';
import {
  clearFtsRecordsRebuildPending,
  hasFtsRecordsRebuildPending,
} from '../storage/schema';
import { isAttachedRefsBlockedByPermissions } from '../../src/shared/ai/permissionGuards';
import {
  formatSkillDisplayName,
  toUserFriendlyErrorMessage,
} from '../../src/shared/ai/userFacingCopy';
import { ensureRootExists, isNotesFtsInitialized } from '../notes';
import type { FocusFloatingWindowManager } from '../focusFloatingWindow';
import type { FocusSessionRuntime } from '../focusSessionRuntime';
import { createOccVersionService } from './runtime/occVersionService';
import {
  createAgentIdempotencyRepository,
  createInMemoryAgentIdempotencyRepository,
  type AgentIdempotencyRepository,
} from '../storage/agentIdempotencyRepository';
import {
  createAgentMemoryRepository,
  type AgentMemoryRepository,
} from '../storage/agentMemoryRepository';
import {
  createAgentPendingRunRepository,
  type AgentPendingRun,
  type AgentPendingRunRepository,
  type PendingRunStatus,
  type TransitionRunStatusResult,
} from '../storage/agentPendingRunRepository';
import {
  getSharedFtsIndexRepository,
  type FtsIndexRepository,
} from '../storage/ftsIndexRepository';
import {
  DEFAULT_AGENT_SYSTEM_PROMPT,
  hasExplicitWriteRequest,
  refreshPendingAgentRun,
  rejectPendingAgentRun,
  resumeAgentLoop,
  runAgentLoop,
  supersedePendingRunsForSession,
} from './agent/agentLoop';
import { normalizeInputHistory } from './agent/runPreflight';
import { analyzeTier0Perception } from './agent/tier0Perception';
import { extractAndPersistInlineMemories } from './memory/inlineMemoryExtractor';
import {
  buildMemoryTailContext,
  isBarnumOrVagueStatement,
} from './memory/memoryGuards';
import {
  formatSoftCommitmentsForContext,
  listSoftCommitmentSummaries,
} from './memory/softCommitments';
import type { AIProviderRegistry } from './providerRegistry';
import { getAiSecretStore } from './secretStore';
import {
  formatExplicitSkillTailContext,
  formatSkillRoutingTailHint,
  suggestSkillsForTurn,
} from './skills/skillHintRouter';
import {
  activateSkillInRun,
  buildLevel1SkillsIndexPrompt,
  createRunSkillState,
  deserializeRunSkillState,
  getEffectiveAllowedTools,
  loadSkillBody,
  loadSkillCatalog,
  serializeRunSkillState,
} from './skills/skillLoader';
import type { RunSkillState } from './skills/skillTypes';
import { registerAIRun, type AIRunRegistration } from './runCancellation';
import { sendAIStreamDelta, type AIStreamDeltaKind } from './streamBridge';
import { executeAgentUndoToken, type ExportArtifactRegistryLike } from './tools/agentUndo';
import { createClarificationTools } from './tools/clarificationTools';
import { createFocusControlTools } from './tools/focusControlTools';
import { computeIdempotencyKey } from './tools/hitlGate';
import { createMemoryTools } from './tools/memoryTools';
import { createNotesTools } from './tools/notesTools';
import { createReadTools } from './tools/readTools';
import {
  isLocalRecordsReadBlocked,
  isNotesWriteBlocked,
  LOCAL_RECORDS_READ_BLOCKED_MESSAGE,
  NOTES_READ_ONLY_BLOCKED_MESSAGE,
  OUTBOUND_LOCAL_ONLY_BLOCKED_MESSAGE,
  WEB_SEARCH_DISABLED_BLOCKED_MESSAGE,
} from './tools/riskPolicy';
import { createSignatureTools } from './tools/signatureTools';
import { createSkillTools } from './tools/skillTools';
import { createSummaryTools } from './tools/summaryTools';
import { createToolDiscoveryTools } from './tools/toolDiscoveryTools';
import {
  getToolsForExtraDomains,
  isValidExtraToolDomain,
  type ExtraToolDomainId,
} from './tools/toolCatalogTiers';
import type { AgentRegisteredTool, AgentToolBus, AgentToolContext } from './tools/toolContract';
import { createAgentToolRegistry } from './tools/toolRegistry';
import { createWriteTools } from './tools/writeTools';
import { getAIWebSearchService, type AIWebSearchService } from './webSearch';
import type { SummaryExportService } from '../export/summaryExportService';

export interface CreateAIAgentServiceDeps {
  getSnapshot?: () => DBData;
  mutateDB?: <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ctx?: AgentToolContext,
  ) => Promise<T>;
  getSqliteDatabase?: () => Database.Database | null;
  getNotesRoot?: () => Promise<string> | string;
  getApiKey?: () => string | null;
  webSearch?: AIWebSearchService | null;
  registry?: AIProviderRegistry;
  onStreamDelta?: (
    runId: string,
    event: { kind: AIStreamDeltaKind; payload: string; stepIndex?: number },
  ) => void;
  skillsRoot?: string;
  systemPrompt?: string;
  budgetMs?: number;
  compactionMaxTokens?: number;
  exposeFullCatalog?: boolean;
  now?: () => string;
  createId?: () => string;
  getLiveFocusSnapshot?: () => unknown;
  focusRuntime?: FocusSessionRuntime | null;
  focusFloatingManager?: FocusFloatingWindowManager | null;
  getFocusFloatingManager?: () => FocusFloatingWindowManager | null;
  checkFocusLockGate?: (action: 'ai-focus-control' | 'cli-focus-control') => { allowed: boolean; reason?: string };
  onJournalMutated?: (date: string, entry: DailyJournal | undefined) => Promise<void> | void;
  onNotesMutated?: () => void;
  syncJournalMirror?: (date: string, entry: DailyJournal | undefined) => Promise<void> | void;
  /** 可选外部 AI 写租约检查函数，用于在长耗时模型返回后写入前二次复核。 */
  checkExternalWriteLease?: (channel: string) => void;
  /** 可选外部 AI 活跃写批次核验：仅当 ctx.externalBatchId 命中当前活跃写批次时，放行外联写库与记忆写。 */
  isActiveExternalBatch?: (batchId: string | undefined) => boolean;
  /** 主进程共享总结图导出服务（无 parent 隔离隐藏窗引擎）。 */
  summaryExportService?: SummaryExportService | null;
  /** 总结导出成果白名单仓库（安全打开与指纹撤销）。 */
  exportArtifactRegistry?: ExportArtifactRegistryLike | null;
  /** 返回当前 userData 路径，供导出目录校验与安全撤销使用。 */
  getUserDataDir?: () => string | undefined;
  /** 返回受管默认导出目录（默认 Documents/青竹/Exports）。 */
  getDefaultManagedExportDir?: () => string;
  /** 返回当前生效的主题与深浅色模式（含临时深浅覆盖态）。 */
  getResolvedThemeAndColorMode?: () => {
    theme: ResolvedThemeMode;
    colorMode: ResolvedColorMode;
  };
  /** 当前是否处于无头桥接模式。 */
  isHeadlessMode?: () => boolean;
  generateReflectionLetter?: (input: {
    weekStart?: string;
    weekEnd?: string;
    userRequest?: string;
    excludedDomains?: ReflectionPackDomain[];
    signal?: AbortSignal;
    runId?: string;
  }) => Promise<unknown>;
}

export interface ListPendingRunsOptions {
  /** 是否允许读取指定无痕会话的内存暂存待审批运行。 */
  incognito?: boolean;
}

export interface AIAgentService {
  run: (input: AgentRunInput) => Promise<AgentRunResult>;
  resume: (input: AgentResumeInput) => Promise<AgentRunResult>;
  reject: (input: AgentRejectInput) => Promise<AgentRejectResult>;
  refreshPending: (input: AgentRefreshPendingInput) => Promise<AgentRefreshPendingResult>;
  listPending: (sessionId?: string, options?: ListPendingRunsOptions) => AgentPendingRunSummary[];
  undo: (input: AgentUndoInput) => Promise<AgentUndoResult>;
  getToolBus: () => AgentToolBus;
  hasActiveRun: () => boolean;
  /** 数据库热切或清空后重置缓存的 SQLite 仓库句柄与内存态临时表。 */
  resetAfterDatabaseChange: () => void;
}

const HIGH_STEP_BUDGET_SKILLS = new Set<string>([
  'reflection-and-insights',
  'capture-and-triage',
  'planning-and-study',
]);
const HIGH_STEP_BUDGET_MIN_STEPS = 12;
const MAX_EPHEMERAL_PENDING_RUNS = 200;
const MAX_SESSION_STICKY_CACHE = 64;
const INCOGNITO_SESSION_PREFIX = 'incognito:';
const EMPTY_SESSION_LOCK_KEY = '__empty_session__';
const FTS_RECORD_COLLECTIONS: ReadonlyArray<keyof DBData> = [
  'tasks',
  'journals',
  'weeklyReviews',
  'reflectionLetters',
];
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_TERMINAL_RETENTION_DAYS = 30;

const isIncognitoSessionId = (sessionId: string | undefined): boolean =>
  typeof sessionId === 'string' && sessionId.trim().startsWith(INCOGNITO_SESSION_PREFIX);

const normalizeIncognitoSessionId = (rawSessionId: string | undefined, runId: string): string => {
  const trimmed = typeof rawSessionId === 'string' ? rawSessionId.trim() : '';
  if (trimmed.startsWith(INCOGNITO_SESSION_PREFIX)) {
    return trimmed;
  }
  return trimmed
    ? `${INCOGNITO_SESSION_PREFIX}${trimmed}`
    : `${INCOGNITO_SESSION_PREFIX}${runId}`;
};

interface ActiveRunState {
  sessionId: string;
  incognito: boolean;
  explicitWrite: boolean;
  skillState: RunSkillState;
  extraToolDomains: Set<ExtraToolDomainId>;
  webSearchEnabled?: boolean;
  cancelReg?: AIRunRegistration;
}

interface SqliteReposBundle {
  sqliteDb: Database.Database | null;
  getFtsRepo: () => FtsIndexRepository | null;
  getMemoryRepo: () => AgentMemoryRepository | null;
  getPendingRunRepo: () => AgentPendingRunRepository | null;
  getIdempotencyRepo: () => AgentIdempotencyRepository;
  getToolBus: () => AgentToolBus;
  webSearchService: AIWebSearchService | null;
}

const isBackupOperationInFlightSafe = (): boolean => {
  try {
    const fn = dbModule.isBackupOperationInFlight;
    return typeof fn === 'function' ? Boolean(fn()) : false;
  } catch {
    return false;
  }
};

const parsePendingActionsFromStateJson = (stateJson: string): AgentPendingActionDraft[] => {
  try {
    const parsed = JSON.parse(stateJson) as { pendingActions?: unknown };
    return Array.isArray(parsed?.pendingActions)
      ? (parsed.pendingActions as AgentPendingActionDraft[])
      : [];
  } catch {
    return [];
  }
};

const normalizeUtcIso = (value: string): string => {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : value;
};

const isIsoExpiredAt = (expiresAt: string, nowIso: string): boolean => {
  const expMs = Date.parse(expiresAt);
  const nowMs = Date.parse(nowIso);
  if (Number.isFinite(expMs) && Number.isFinite(nowMs)) {
    return expMs <= nowMs;
  }
  return expiresAt <= nowIso;
};

const createEphemeralPendingRunRepository = (
  store: Map<string, AgentPendingRun>,
  now: () => string,
): AgentPendingRunRepository => {
  const expireStaleRuns = (nowIso = now()): number => {
    const normalizedNow = normalizeUtcIso(nowIso);
    let expired = 0;
    for (const [id, item] of Array.from(store.entries())) {
      if (item.status === 'awaiting_approval' && isIsoExpiredAt(item.expiresAt, normalizedNow)) {
        store.set(id, { ...item, status: 'expired', updatedAt: normalizedNow });
        expired += 1;
      }
    }
    return expired;
  };

  const prune = (): void => {
    if (store.size <= MAX_EPHEMERAL_PENDING_RUNS) return;
    expireStaleRuns(now());
    for (const [id, item] of Array.from(store.entries())) {
      if (store.size <= MAX_EPHEMERAL_PENDING_RUNS) break;
      if (item.status !== 'awaiting_approval') store.delete(id);
    }
    if (store.size <= MAX_EPHEMERAL_PENDING_RUNS) return;
    const oldestFirst = [...store.entries()].sort((a, b) =>
      a[1].updatedAt.localeCompare(b[1].updatedAt),
    );
    for (const [id] of oldestFirst) {
      if (store.size <= MAX_EPHEMERAL_PENDING_RUNS) break;
      store.delete(id);
    }
  };

  const buildSavedRecord = (record: Parameters<AgentPendingRunRepository['savePendingRun']>[0]): AgentPendingRun => {
    const createdAt = normalizeUtcIso(record.createdAt ?? now());
    const updatedAt = normalizeUtcIso(record.updatedAt ?? createdAt);
    const expiresAt = normalizeUtcIso(record.expiresAt ?? createdAt);
    return {
      runId: record.runId,
      sessionId: normalizeIncognitoSessionId(record.sessionId, record.runId),
      assistantMessageId: record.assistantMessageId,
      stateJson: typeof record.stateJson === 'string'
        ? record.stateJson
        : JSON.stringify(record.stateJson),
      expectedVersions: Array.isArray(record.expectedVersions) ? [...record.expectedVersions] : [],
      idempotencyKey: record.idempotencyKey ?? null,
      status: record.status ?? 'awaiting_approval',
      expiresAt,
      createdAt,
      updatedAt,
    };
  };

  return {
    savePendingRun: (record) => {
      const saved = buildSavedRecord(record);
      store.set(saved.runId, saved);
      prune();
      return saved;
    },
    compareAndUpdatePendingRun: (record, expectedUpdatedAt) => {
      const hit = store.get(record.runId);
      if (!hit) {
        return { ok: false, transitioned: false, reason: 'not_found', run: null };
      }
      if (
        hit.status !== 'awaiting_approval'
        || normalizeUtcIso(hit.updatedAt) !== normalizeUtcIso(expectedUpdatedAt)
      ) {
        return { ok: false, transitioned: false, reason: 'status_mismatch', run: { ...hit } };
      }
      const saved = buildSavedRecord({ ...record, status: 'awaiting_approval' });
      store.set(saved.runId, saved);
      prune();
      return { ok: true, transitioned: true, run: { ...saved } };
    },
    getPendingRun: (id) => {
      const hit = store.get(id);
      return hit ? { ...hit } : null;
    },
    listAwaitingRuns: (sessionId) =>
      [...store.values()]
        .filter((item) => item.status === 'awaiting_approval' && (!sessionId || item.sessionId === sessionId))
        .map((item) => ({ ...item })),
    transitionRunStatus: (
      runId,
      expectedStatus: PendingRunStatus,
      nextStatus: PendingRunStatus,
      updatedAt = now(),
    ): TransitionRunStatusResult => {
      const hit = store.get(runId);
      if (!hit) return { ok: false, transitioned: false, reason: 'not_found', run: null };
      if (hit.status !== expectedStatus) {
        return { ok: false, transitioned: false, reason: 'status_mismatch', run: { ...hit } };
      }
      const next: AgentPendingRun = { ...hit, status: nextStatus, updatedAt: normalizeUtcIso(updatedAt) };
      if (nextStatus === 'rejected' || nextStatus === 'superseded') {
        store.set(runId, {
          ...next,
          stateJson: '{}',
          expectedVersions: [],
        });
        prune();
      } else {
        store.set(runId, next);
        prune();
      }
      return { ok: true, transitioned: true, run: { ...next } };
    },
    supersedePendingRunsForSession: (sessionId, updatedAt = now()) => {
      const trimmedSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';
      if (!trimmedSessionId) return 0;
      const normalizedUpdatedAt = normalizeUtcIso(updatedAt);
      let count = 0;
      for (const [id, item] of Array.from(store.entries())) {
        if (item.sessionId === trimmedSessionId && item.status === 'awaiting_approval') {
          store.set(id, {
            ...item,
            status: 'superseded',
            stateJson: '{}',
            expectedVersions: [],
            updatedAt: normalizedUpdatedAt,
          });
          count += 1;
        }
      }
      if (count > 0) prune();
      return count;
    },
    expireStaleRuns: (nowIso = now()) => {
      const expired = expireStaleRuns(nowIso);
      prune();
      return expired;
    },
    pruneTerminalRuns: (nowIso = now(), retentionDays = DEFAULT_TERMINAL_RETENTION_DAYS) => {
      const safeDays = Number.isFinite(retentionDays) ? Math.max(0, retentionDays) : DEFAULT_TERMINAL_RETENTION_DAYS;
      const nowMs = Date.parse(normalizeUtcIso(nowIso));
      const cutoffMs = (Number.isFinite(nowMs) ? nowMs : Date.now()) - safeDays * MS_PER_DAY;
      const cutoffIso = new Date(cutoffMs).toISOString();
      let removed = 0;
      for (const [id, item] of Array.from(store.entries())) {
        if (item.status !== 'awaiting_approval' && normalizeUtcIso(item.updatedAt) <= cutoffIso) {
          store.delete(id);
          removed += 1;
        }
      }
      return removed;
    },
    hasIdempotencyKey: (idempotencyKey) => {
      const needle = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
      if (!needle) return false;
      for (const item of store.values()) {
        if (item.idempotencyKey === needle) return true;
      }
      return false;
    },
  };
};

const isEffectiveWebSearchEnabled = (
  aiSettings: NonNullable<DBData['settings']>['ai'] | undefined,
  webSearchService: AIWebSearchService | null | undefined,
  inputFlag?: boolean,
): boolean => {
  if (aiSettings?.outboundPolicy === 'local-only') {
    return false;
  }
  if (inputFlag === false) {
    return false;
  }
  if (typeof aiSettings?.enableWebSearch === 'boolean') {
    return aiSettings.enableWebSearch;
  }
  return Boolean(webSearchService?.readConfig().enabled);
};

/**
 * 装配主进程 AI Agent 统一运行时服务：
 * - 通过 `AgentToolContext` 传递 `expectedVersions` 与 `idempotencyKey`，废除旧版 7 个闭包共享可变 Map；
 * - 已提交幂等键持久化至 SQLite `agent_committed_idempotency`（带 TTL 清理，无 SQLite 时回退有界内存）；
 * - 单轮仅执行一次 `analyzeTier0Perception` 并向 `runAgentLoop` 透传复用。
 */
export const wrapToolWithPermissionPolicy = (
  tool: AgentRegisteredTool,
  getSnapshot: () => DBData,
  getWebSearchService?: () => AIWebSearchService | null | undefined,
  getRunWebSearchEnabled?: (runId: string) => boolean | undefined,
): AgentRegisteredTool => ({
  ...tool,
  execute: async (args, ctx) => {
    const settings = getSnapshot().settings;
    const aiSettings = settings?.ai;
    const toolName = tool.definition.name;

    if (isLocalRecordsReadBlocked(toolName, settings)) {
      return {
        kind: 'blocked',
        code: 'permission_denied',
        message: LOCAL_RECORDS_READ_BLOCKED_MESSAGE,
        recoverable: false,
      };
    }

    if (isNotesWriteBlocked(toolName, settings)) {
      return {
        kind: 'blocked',
        code: 'permission_denied',
        message: NOTES_READ_ONLY_BLOCKED_MESSAGE,
        recoverable: false,
      };
    }

    if (toolName === 'web.search') {
      if (aiSettings?.outboundPolicy === 'local-only') {
        return {
          kind: 'blocked',
          code: 'permission_denied',
          message: OUTBOUND_LOCAL_ONLY_BLOCKED_MESSAGE,
          recoverable: false,
        };
      }
      const turnWebSearchEnabled = getRunWebSearchEnabled?.(ctx.runId);
      const webSearchBlockedByToggle =
        turnWebSearchEnabled === false
        || (getWebSearchService
          ? !isEffectiveWebSearchEnabled(aiSettings, getWebSearchService(), turnWebSearchEnabled)
          : aiSettings?.enableWebSearch === false);
      if (webSearchBlockedByToggle) {
        return {
          kind: 'blocked',
          code: 'permission_denied',
          message: WEB_SEARCH_DISABLED_BLOCKED_MESSAGE,
          recoverable: false,
        };
      }
      if (aiSettings?.outboundPolicy === 'confirm-local') {
        const toolCallId = ctx.currentToolCallId?.trim() ?? '';
        const idempotencyKey =
          ctx.idempotencyKey?.trim()
          || computeIdempotencyKey(ctx.runId, toolCallId, toolName, args);
        const approved =
          ctx.bypassHitlWithSnapshot === true
          || (toolCallId.length > 0 && Boolean(ctx.approvedToolCallIds?.has(toolCallId)))
          || Boolean(ctx.approvedIdempotencyKeys?.has(idempotencyKey));
        if (!approved) {
          const query = typeof args.query === 'string' ? args.query.trim() : '';
          return {
            kind: 'needs_approval',
            draft: {
              toolCallId,
              toolName,
              riskTier: 'tier_b',
              label: '确认联网搜索',
              summary: `当前外发策略要求联网前确认，是否允许搜索「${query || '公开网页'}」？`,
              args,
              expectedVersions: [],
              idempotencyKey,
            },
          };
        }
      }
    }

    const effectiveCtx =
      aiSettings?.autoLowRiskWrites === false && ctx.autoLowRiskWrites === undefined
        ? { ...ctx, autoLowRiskWrites: false }
        : ctx;

    return tool.execute(args, effectiveCtx);
  },
});

export const createAIAgentService = (
  deps: CreateAIAgentServiceDeps = {},
): AIAgentService => {
  const getSnapshot = deps.getSnapshot ?? (() => getMainDB().data);
  const mutateDB = deps.mutateDB ?? mutateMainDB;
  const isAuthorizedExternalBatchCtx = (
    ctx?: Pick<AgentToolContext, 'externalBatchId'>,
  ): boolean =>
    Boolean(
      typeof ctx?.externalBatchId === 'string'
      && ctx.externalBatchId.trim().length > 0
      && deps.isActiveExternalBatch?.(ctx.externalBatchId.trim()) === true,
    );
  const mutateDBForTool = <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ctx?: AgentToolContext,
  ): Promise<T> => {
    if (deps.mutateDB) {
      return deps.mutateDB(mutator, ctx);
    }
    if (isAuthorizedExternalBatchCtx(ctx)) {
      return mutateMainDB(mutator, {
        channel: 'external-bridge:tool-write',
        bypassExternalWriteLeaseGuard: true,
      });
    }
    return mutateMainDB(mutator);
  };
  const getSqliteDatabase = deps.getSqliteDatabase ?? getMainSqliteDatabase;
  const resolveNotesRoot = async (): Promise<string> =>
    deps.getNotesRoot ? await deps.getNotesRoot() : await ensureRootExists();
  const getApiKey = deps.getApiKey ?? (() => getAiSecretStore().readApiKey());
  const now = deps.now ?? (() => new Date().toISOString());
  const emitDelta = deps.onStreamDelta ?? sendAIStreamDelta;
  let skillCatalog: ReturnType<typeof loadSkillCatalog>;
  try {
    skillCatalog = loadSkillCatalog(deps.skillsRoot);
  } catch (error) {
    console.error('[AgentRuntime] Failed to load skill catalog, falling back to empty catalog:', error);
    skillCatalog = { rootDir: deps.skillsRoot ?? '', skills: [], byName: new Map() };
  }
  const level1SkillsIndexPrompt = buildLevel1SkillsIndexPrompt(skillCatalog);
  const defaultSystemPrompt = level1SkillsIndexPrompt
    ? `${DEFAULT_AGENT_SYSTEM_PROMPT}\n\n${level1SkillsIndexPrompt}`
    : DEFAULT_AGENT_SYSTEM_PROMPT;

  const activeRuns = new Map<string, ActiveRunState>();
  const activeRunBySessionId = new Map<string, string>();
  const inFlightPendingRunIds = new Set<string>();
  const ephemeralPendingRuns = new Map<string, AgentPendingRun>();
  const ephemeralPendingRunRepo = createEphemeralPendingRunRepository(ephemeralPendingRuns, now);
  let ephemeralIdempotencyRepo = createInMemoryAgentIdempotencyRepository();
  let activeUndoCount = 0;
  /** FTS 增量同步快照/代数跟踪（避免同快照重复全量扫描与中文分词）。 */
  let lastSyncedFtsSqliteDb: Database.Database | null = null;
  let lastSyncedMainGen: number | null = null;
  let lastSyncedCollectionGens: Partial<Record<keyof DBData, number>> = {};
  let lastSyncedSnapshotRef: DBData | null = null;
  let lastSyncedCollectionRefs: Partial<Record<keyof DBData, unknown>> = {};
  /** 同会话跨轮延续已加载的低频工具领域（仅尾部追加保 KV 缓存，消除跨轮遗忘与重复 load_extra）。 */
  const sessionStickyExtraDomains = new Map<string, Set<ExtraToolDomainId>>();
  const sessionTurnCounter = new Map<string, number>();

  const resetFtsSyncCursor = (): void => {
    lastSyncedFtsSqliteDb = null;
    lastSyncedMainGen = null;
    lastSyncedCollectionGens = {};
    lastSyncedSnapshotRef = null;
    lastSyncedCollectionRefs = {};
  };

  const touchBoundedSessionMap = <V>(map: Map<string, V>, key: string, value: V): void => {
    if (map.has(key)) {
      map.delete(key);
    }
    map.set(key, value);
    if (map.size > MAX_SESSION_STICKY_CACHE) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) {
        map.delete(oldestKey);
      }
    }
  };

  const recordSessionExtraDomain = (sessionId: string, domain: ExtraToolDomainId, incognito: boolean): void => {
    if (!sessionId || incognito) return;
    const existing = sessionStickyExtraDomains.get(sessionId) ?? new Set<ExtraToolDomainId>();
    existing.add(domain);
    touchBoundedSessionMap(sessionStickyExtraDomains, sessionId, existing);
  };

  const ensureActiveRunState = (runId: string): ActiveRunState => {
    let state = activeRuns.get(runId);
    if (!state) {
      state = {
        sessionId: '',
        incognito: ephemeralPendingRuns.has(runId),
        explicitWrite: false,
        skillState: createRunSkillState(),
        extraToolDomains: new Set<ExtraToolDomainId>(),
      };
      activeRuns.set(runId, state);
    }
    return state;
  };

  const resolveDynamicMinMaxSteps = (activeRunId: string): number | undefined => {
    const state = activeRuns.get(activeRunId)?.skillState;
    if (!state) return undefined;
    if (
      (state.activePrimary && HIGH_STEP_BUDGET_SKILLS.has(state.activePrimary))
      || state.loadedHistory.some((name) => HIGH_STEP_BUDGET_SKILLS.has(name))
    ) {
      return HIGH_STEP_BUDGET_MIN_STEPS;
    }
    return undefined;
  };

  let cachedBundle: SqliteReposBundle | null = null;

  const isWriteBlockedNow = (channel: string): boolean => {
    if (isBackupOperationInFlightSafe()) {
      return true;
    }
    try {
      deps.checkExternalWriteLease?.(channel);
      return false;
    } catch {
      return true;
    }
  };

  const ensureReposBundle = (): SqliteReposBundle => {
    let rawSqliteDb: Database.Database | null = null;
    try {
      rawSqliteDb = getSqliteDatabase();
    } catch (error) {
      console.error('[AgentRuntime] Failed to access SQLite handle:', error);
      rawSqliteDb = null;
    }
    const sqliteDb = rawSqliteDb && rawSqliteDb.open !== false ? rawSqliteDb : null;
    if (cachedBundle && cachedBundle.sqliteDb === sqliteDb) {
      return cachedBundle;
    }

    let ftsRepoLoaded = false;
    let ftsRepoCache: FtsIndexRepository | null = null;
    const getFtsRepo = (): FtsIndexRepository | null => {
      if (!sqliteDb) return null;
      if (ftsRepoLoaded) return ftsRepoCache;
      ftsRepoLoaded = true;
      try {
        ftsRepoCache = getSharedFtsIndexRepository(sqliteDb);
      } catch (error) {
        console.error('[AgentRuntime] Failed to initialize FTS repository, degrading to no-index mode:', error);
        ftsRepoCache = null;
      }
      return ftsRepoCache;
    };

    let memoryRepoLoaded = false;
    let memoryRepoCache: AgentMemoryRepository | null = null;
    const getMemoryRepo = (): AgentMemoryRepository | null => {
      if (!sqliteDb) return null;
      if (memoryRepoLoaded) return memoryRepoCache;
      memoryRepoLoaded = true;
      try {
        memoryRepoCache = createAgentMemoryRepository(sqliteDb);
      } catch (error) {
        console.error('[AgentRuntime] Failed to initialize memory repository, degrading cleanly:', error);
        memoryRepoCache = null;
      }
      return memoryRepoCache;
    };

    let pendingRunRepoLoaded = false;
    let pendingRunRepoCache: AgentPendingRunRepository | null = null;
    const getPendingRunRepo = (): AgentPendingRunRepository | null => {
      if (!sqliteDb) return null;
      if (pendingRunRepoLoaded) return pendingRunRepoCache;
      pendingRunRepoLoaded = true;
      try {
        pendingRunRepoCache = createAgentPendingRunRepository(sqliteDb);
      } catch (error) {
        console.error('[AgentRuntime] Failed to initialize pending run repository:', error);
        pendingRunRepoCache = null;
      }
      return pendingRunRepoCache;
    };

    let idempotencyRepoCache: AgentIdempotencyRepository | null = null;
    const getIdempotencyRepo = (): AgentIdempotencyRepository => {
      if (idempotencyRepoCache) return idempotencyRepoCache;
      if (sqliteDb) {
        try {
          idempotencyRepoCache = createAgentIdempotencyRepository(sqliteDb);
          return idempotencyRepoCache;
        } catch (error) {
          console.error('[AgentRuntime] Failed to initialize idempotency repository, falling back to memory:', error);
        }
      }
      idempotencyRepoCache = createInMemoryAgentIdempotencyRepository();
      return idempotencyRepoCache;
    };

    const webSearchService = (() => {
      if (deps.webSearch !== undefined) return deps.webSearch;
      try {
        return getAIWebSearchService();
      } catch (error) {
        console.error('[AgentRuntime] Failed to initialize web search service:', error);
        return null;
      }
    })();

    let toolBusCache: AgentToolBus | null = null;
    const getToolBus = (): AgentToolBus => {
      if (toolBusCache) return toolBusCache;
      const ftsRepo = getFtsRepo();
      const memoryRepo = getMemoryRepo();
      const idempotencyRepo = getIdempotencyRepo();

      const readTools = createReadTools({
        getSnapshot,
        ftsRepo,
        memoryRepo,
        webSearch: webSearchService,
        getLiveFocusSnapshot:
          deps.getLiveFocusSnapshot
          ?? (deps.focusRuntime ? () => deps.focusRuntime!.getSnapshot() : undefined),
        getSnapshotGeneration: deps.getSnapshot
          ? undefined
          : () => {
              if (
                lastSyncedFtsSqliteDb !== sqliteDb
                || (sqliteDb !== null && hasFtsRecordsRebuildPending(sqliteDb))
              ) {
                return null;
              }
              return getDBGenerationSnapshot().mainDBGeneration;
            },
        getDirtyFtsCollections: deps.getSnapshot
          ? undefined
          : () => {
              if (
                lastSyncedFtsSqliteDb !== sqliteDb
                || (sqliteDb !== null && hasFtsRecordsRebuildPending(sqliteDb))
              ) {
                return null;
              }
              const genSnap = getDBGenerationSnapshot();
              const dirty = new Set<keyof DBData>();
              for (const col of FTS_RECORD_COLLECTIONS) {
                if (genSnap.collectionGenerations[col] !== lastSyncedCollectionGens[col]) {
                  dirty.add(col);
                }
              }
              return dirty;
            },
        now,
      });

      const memoryTools = createMemoryTools({
        memoryRepo,
        getSnapshot,
        isBarnumStatement: isBarnumOrVagueStatement,
        checkCanWrite: (toolName, ctx) => {
          if (isAuthorizedExternalBatchCtx(ctx)) {
            return;
          }
          deps.checkExternalWriteLease?.(`ai:tool:${toolName}`);
        },
        shouldAbort: (ctx) => {
          if (isBackupOperationInFlightSafe()) {
            return true;
          }
          if (isAuthorizedExternalBatchCtx(ctx)) {
            return false;
          }
          return isWriteBlockedNow('ai:tool:memory.consolidate');
        },
      });

      const notesTools = createNotesTools({
        getNotesRoot: resolveNotesRoot,
        ftsRepo,
        isNotesFtsInitialized,
        now,
        onNotesMutated: deps.onNotesMutated,
      });

      const focusControlTools = createFocusControlTools({
        focusRuntime: deps.focusRuntime,
        focusFloatingManager: deps.focusFloatingManager,
        getFocusFloatingManager: deps.getFocusFloatingManager,
        getSnapshot,
        checkFocusLockGate: deps.checkFocusLockGate,
      });

      const signatureTools = createSignatureTools({ getSnapshot, now });

      const summaryTools = createSummaryTools({
        getSnapshot,
        summaryExportService: deps.summaryExportService,
        getUserDataDir: deps.getUserDataDir,
        getDefaultManagedExportDir: deps.getDefaultManagedExportDir,
        getResolvedThemeAndColorMode: deps.getResolvedThemeAndColorMode,
        isHeadlessMode: deps.isHeadlessMode,
        now,
      });

      const skillTools = createSkillTools({
        catalog: skillCatalog,
        getRunSkillState: (runId) => ensureActiveRunState(runId).skillState,
        getEmotionLevel: (runId) => activeRuns.get(runId)?.skillState.emotionLevel,
        hasExplicitWriteRequest: (runId) => activeRuns.get(runId)?.explicitWrite === true,
        // 取消跨轮省略 skills.load 正文：历史消息不包含前轮工具返回的技能全文，始终返回完整规程。
        wasSkillBodyInjectedInSession: () => false,
        onSkillLoaded: (runId, summary) => {
          emitDelta(runId, {
            kind: 'skill-loaded',
            payload: JSON.stringify({
              name: summary.name,
              title: formatSkillDisplayName(summary.name),
              category: summary.category,
              composability: summary.composability,
              references: summary.references,
            }),
          });
        },
      });

      const writeTools = createWriteTools({
        getSnapshot,
        mutateDB: async (mutator, ctx) => await mutateDBForTool(mutator, ctx),
        now,
        createId: deps.createId,
        hasExecutedIdempotencyKey: (key) => {
          try {
            if (idempotencyRepo.hasKey(key, now())) return true;
          } catch (error) {
            console.error('[AgentRuntime] Failed to check persistent idempotency key:', error);
          }
          return ephemeralIdempotencyRepo.hasKey(key, now());
        },
        onJournalMutated: deps.onJournalMutated,
        generateReflectionLetter: deps.generateReflectionLetter,
      });

      const isIncognitoContext = (ctx: { runId: string; incognito?: boolean }): boolean =>
        ctx.incognito === true
        || activeRuns.get(ctx.runId)?.incognito === true
        || ephemeralPendingRuns.has(ctx.runId);

      const recordCommittedExecution = (ctx: {
        runId: string;
        incognito?: boolean;
        currentToolCallId?: string;
        idempotencyKey?: string;
        approvedToolCallIds?: ReadonlySet<string>;
        approvedIdempotencyKeys?: ReadonlySet<string>;
      }): void => {
        const callId = ctx.currentToolCallId?.trim() ?? '';
        const explicitKey = ctx.idempotencyKey?.trim() ?? '';
        const approvedByCallId = Boolean(callId && ctx.approvedToolCallIds?.has(callId));
        const approvedByKey = Boolean(explicitKey && ctx.approvedIdempotencyKeys?.has(explicitKey));
        if (!approvedByCallId && !approvedByKey) return;
        const key =
          explicitKey
          || (ctx.approvedIdempotencyKeys?.size === 1 ? [...ctx.approvedIdempotencyKeys][0] : '');
        if (!key) return;
        const targetRepo = isIncognitoContext(ctx) ? ephemeralIdempotencyRepo : idempotencyRepo;
        try {
          targetRepo.recordKey({ key, runId: ctx.runId, toolCallId: callId || key, nowIso: now() });
        } catch (error) {
          // A-LP-07 / A-SV-03：工具已提交成功后绝不因幂等键落盘失败覆写成功态或丢失 undoToken。
          console.error('[AgentRuntime] Failed to record idempotency key after committed execution:', error);
        }
      };

      const checkExplicitIdempotencyReplay = (ctx: {
        runId: string;
        incognito?: boolean;
        idempotencyKey?: string;
      }) => {
        const explicitKey = ctx.idempotencyKey?.trim();
        if (!explicitKey) return null;
        const currentNow = now();
        const targetRepo = isIncognitoContext(ctx) ? ephemeralIdempotencyRepo : idempotencyRepo;
        try {
          if (targetRepo.hasKey(explicitKey, currentNow)) {
            return {
              kind: 'blocked' as const,
              code: 'duplicate_idempotency' as const,
              message: '这项操作刚刚已经执行过了，已自动防止重复保存。',
              recoverable: false,
            };
          }
        } catch (error) {
          console.error('[AgentRuntime] Failed to check explicit idempotency replay:', error);
        }
        return null;
      };

      const wrapWithPersistentIdempotency = (tools: typeof writeTools) =>
        tools.map((tool) => (
          tool.readOnly
            ? tool
            : {
                ...tool,
                execute: async (args: Record<string, unknown>, ctx: Parameters<typeof tool.execute>[1]) => {
                  const duplicateBlocked = checkExplicitIdempotencyReplay(ctx);
                  if (duplicateBlocked) return duplicateBlocked;
                  const outcome = await tool.execute(args, ctx);
                  if (outcome.kind === 'ok') recordCommittedExecution(ctx);
                  return outcome;
                },
              }
        ));

      const wrappedReadTools = readTools.map((tool) =>
        wrapToolWithPermissionPolicy(
          tool,
          getSnapshot,
          () => webSearchService,
          (activeRunId) => activeRuns.get(activeRunId)?.webSearchEnabled,
        ),
      );
      const wrappedSignatureTools = signatureTools.map((tool) => wrapToolWithPermissionPolicy(tool, getSnapshot));
      const wrappedSummaryTools = wrapWithPersistentIdempotency(summaryTools).map((tool) =>
        wrapToolWithPermissionPolicy(tool, getSnapshot),
      );
      const wrappedWriteTools = wrapWithPersistentIdempotency(writeTools).map((tool) =>
        wrapToolWithPermissionPolicy(tool, getSnapshot),
      );
      const wrappedNotesTools = wrapWithPersistentIdempotency(notesTools).map((tool) =>
        wrapToolWithPermissionPolicy(tool, getSnapshot),
      );
      const wrappedFocusControlTools = wrapWithPersistentIdempotency(focusControlTools).map((tool) =>
        wrapToolWithPermissionPolicy(tool, getSnapshot),
      );

      const wrappedMemoryTools = memoryTools.map((tool) =>
        wrapToolWithPermissionPolicy(
          {
            ...tool,
            execute: async (args: Record<string, unknown>, ctx: Parameters<typeof tool.execute>[1]) => {
              const duplicateBlocked = checkExplicitIdempotencyReplay(ctx);
              if (duplicateBlocked) return duplicateBlocked;
              const isIncog =
                ctx.incognito === true
                || activeRuns.get(ctx.runId)?.incognito === true
                || ephemeralPendingRuns.has(ctx.runId);
              const effectiveCtx = isIncog ? { ...ctx, incognito: true } : ctx;
              const outcome = await tool.execute(args, effectiveCtx);
              if (outcome.kind === 'ok') recordCommittedExecution(effectiveCtx);
              return outcome;
            },
          },
          getSnapshot,
        ),
      );

      const toolDiscoveryTools = createToolDiscoveryTools({
        getToolBus: () => getToolBus(),
        onLoadExtraDomains: (activeRunId, domains) => {
          const runState = ensureActiveRunState(activeRunId);
          for (const domain of domains) {
            runState.extraToolDomains.add(domain);
            recordSessionExtraDomain(runState.sessionId, domain, runState.incognito);
          }
        },
      });

      toolBusCache = createAgentToolRegistry([
        ...wrappedReadTools,
        ...wrappedSummaryTools,
        ...wrappedNotesTools,
        ...wrappedFocusControlTools,
        ...wrappedSignatureTools,
        ...skillTools,
        ...toolDiscoveryTools,
        ...createClarificationTools(),
        ...wrappedWriteTools,
        ...wrappedMemoryTools,
      ]);
      return toolBusCache;
    };

    cachedBundle = {
      sqliteDb,
      getFtsRepo,
      getMemoryRepo,
      getPendingRunRepo,
      getIdempotencyRepo,
      getToolBus,
      webSearchService,
    };
    return cachedBundle;
  };

  const occVersionService = createOccVersionService({
    getSnapshot,
    resolveNotesRoot,
    getMemoryRepo: () => ensureReposBundle().getMemoryRepo(),
  });

  const verifyVersionsForResume = occVersionService.verifyForResume;
  const refreshVersionsForPending = occVersionService.refreshForPending;
  const refreshCustomOccToken = occVersionService.refreshCustomOccToken;

  const syncFtsBestEffort = (ftsRepo: FtsIndexRepository | null, sqliteDb: Database.Database | null) => {
    if (!ftsRepo || isWriteBlockedNow('ai:agent-fts-sync')) return;
    try {
      const snapshot = getSnapshot();
      const pendingRebuild = sqliteDb !== null && hasFtsRecordsRebuildPending(sqliteDb);
      const isDifferentDb = lastSyncedFtsSqliteDb !== sqliteDb;

      if (pendingRebuild || isDifferentDb) {
        ftsRepo.syncRecordsFromSnapshot(snapshot);
        if (sqliteDb && pendingRebuild) {
          clearFtsRecordsRebuildPending(sqliteDb);
        }
        lastSyncedFtsSqliteDb = sqliteDb;
        if (!deps.getSnapshot) {
          const genSnap = getDBGenerationSnapshot();
          lastSyncedMainGen = genSnap.mainDBGeneration;
          lastSyncedCollectionGens = { ...genSnap.collectionGenerations };
        }
        lastSyncedSnapshotRef = snapshot;
        lastSyncedCollectionRefs = Object.fromEntries(
          FTS_RECORD_COLLECTIONS.map((col) => [col, snapshot[col]]),
        );
        return;
      }

      const dirtyCollections = new Set<keyof DBData>();
      if (!deps.getSnapshot) {
        const genSnap = getDBGenerationSnapshot();
        if (lastSyncedMainGen === genSnap.mainDBGeneration) {
          return;
        }
        for (const col of FTS_RECORD_COLLECTIONS) {
          if (genSnap.collectionGenerations[col] !== lastSyncedCollectionGens[col]) {
            dirtyCollections.add(col);
          }
        }
        if (dirtyCollections.size === 0) {
          lastSyncedMainGen = genSnap.mainDBGeneration;
          lastSyncedCollectionGens = { ...genSnap.collectionGenerations };
          return;
        }
        ftsRepo.syncRecordsFromSnapshot(snapshot, { collections: dirtyCollections });
        lastSyncedMainGen = genSnap.mainDBGeneration;
        lastSyncedCollectionGens = { ...genSnap.collectionGenerations };
        return;
      }

      if (lastSyncedSnapshotRef === snapshot) {
        return;
      }
      for (const col of FTS_RECORD_COLLECTIONS) {
        if (lastSyncedCollectionRefs[col] !== snapshot[col]) {
          dirtyCollections.add(col);
        }
      }
      if (dirtyCollections.size === 0) {
        lastSyncedSnapshotRef = snapshot;
        return;
      }
      ftsRepo.syncRecordsFromSnapshot(snapshot, { collections: dirtyCollections });
      lastSyncedSnapshotRef = snapshot;
      lastSyncedCollectionRefs = Object.fromEntries(
        FTS_RECORD_COLLECTIONS.map((col) => [col, snapshot[col]]),
      );
    } catch (error) {
      console.error('[AgentIPC FTS Sync] Failed to refresh FTS index before run:', error);
    }
  };

  const buildSharedLoopDynamicDeps = () => ({
    getDynamicAllowedTools: (activeRunId: string) => {
      const state = activeRuns.get(activeRunId)?.skillState;
      return state ? getEffectiveAllowedTools(state) ?? undefined : undefined;
    },
    getDynamicExtraToolNames: (activeRunId: string) => {
      const domains = activeRuns.get(activeRunId)?.extraToolDomains;
      if (!domains || domains.size === 0) return undefined;
      return new Set(getToolsForExtraDomains([...domains]));
    },
    getSerializableExtraToolDomains: (activeRunId: string) => {
      const domains = activeRuns.get(activeRunId)?.extraToolDomains;
      return domains && domains.size > 0 ? [...domains] : undefined;
    },
    getSerializableSkillState: (activeRunId: string) => {
      const state = activeRuns.get(activeRunId)?.skillState;
      return state ? serializeRunSkillState(state) : undefined;
    },
    getDynamicMinMaxSteps: resolveDynamicMinMaxSteps,
  });

  const tryReclaimCancelledSessionLock = (sessionLockKey: string, incomingRunId: string): void => {
    const existingRunId = activeRunBySessionId.get(sessionLockKey);
    if (!existingRunId || existingRunId === incomingRunId) {
      return;
    }
    const existingState = activeRuns.get(existingRunId);
    if (existingState?.cancelReg?.signal?.aborted) {
      activeRunBySessionId.delete(sessionLockKey);
    }
  };

  const run = async (input: AgentRunInput): Promise<AgentRunResult> => {
    const runId = typeof input.runId === 'string' && input.runId.trim().length > 0
      ? input.runId.trim()
      : randomUUID();
    const rawSessionKey = input.sessionId?.trim() || '';
    const isIncognito = input.incognito === true || isIncognitoSessionId(rawSessionKey);
    const sessionKey = isIncognito
      ? normalizeIncognitoSessionId(rawSessionKey, runId)
      : rawSessionKey;
    const sessionLockKey = sessionKey || EMPTY_SESSION_LOCK_KEY;
    tryReclaimCancelledSessionLock(sessionLockKey, runId);
    if (
      activeRuns.has(runId)
      || inFlightPendingRunIds.has(runId)
      || activeRunBySessionId.has(sessionLockKey)
    ) {
      return {
        ok: false,
        status: 'error',
        runId,
        sessionId: sessionKey || input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'fast_path',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
        error: { code: 'SESSION_BUSY', message: '上一条对话还在处理中，请稍候再发送。', retryable: true },
      };
    }

    const resolvedNowIso = input.nowIso ?? now();
    let scheduleSettings: NonNullable<DBData['settings']>['schedule'] | undefined;
    try {
      scheduleSettings = getSnapshot().settings?.schedule;
    } catch (error) {
      console.error('[AgentRuntime] Failed to read schedule settings:', error);
    }
    const effectiveDayStartHour = input.dayStartHour ?? scheduleSettings?.dayStartHour;
    const effectiveStartOfWeek: 0 | 1 = input.startOfWeek ?? (scheduleSettings?.startOfWeek === 0 ? 0 : 1);
    const hasNormalizedHistory = normalizeInputHistory(input.history).length > 0;

    // 每轮仅计算一次 Tier 0 感知，并在下方透传给 runAgentLoop 复用；出错时统一返回受控错误。
    let perception: ReturnType<typeof analyzeTier0Perception>;
    try {
      perception = analyzeTier0Perception(input.input, {
        activeViewContext: input.activeViewContext,
        nowIso: resolvedNowIso,
        hasHistory: hasNormalizedHistory,
        dayStartHour: effectiveDayStartHour,
        startOfWeek: effectiveStartOfWeek,
        replyLength: input.replyLength,
      });
    } catch (perceptionError) {
      return {
        ok: false,
        status: 'error',
        runId,
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'fast_path',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
        error: {
          code: 'invalid_input',
          message: perceptionError instanceof Error ? perceptionError.message : '请求参数无效，无法启动对话。',
          retryable: false,
        },
      };
    }

    const stickyDomains =
      !isIncognito && sessionKey && hasNormalizedHistory
        ? sessionStickyExtraDomains.get(sessionKey)
        : undefined;
    if (!isIncognito && sessionKey) {
      if (!hasNormalizedHistory) {
        sessionStickyExtraDomains.delete(sessionKey);
        touchBoundedSessionMap(sessionTurnCounter, sessionKey, 1);
      } else {
        touchBoundedSessionMap(
          sessionTurnCounter,
          sessionKey,
          (sessionTurnCounter.get(sessionKey) ?? 0) + 1,
        );
      }
    }

    const runState: ActiveRunState = {
      sessionId: sessionKey,
      incognito: isIncognito,
      explicitWrite: hasExplicitWriteRequest(input.input),
      skillState: createRunSkillState(perception.emotionLevel),
      extraToolDomains: new Set<ExtraToolDomainId>(stickyDomains ?? []),
      cancelReg: registerAIRun(runId),
    };
    activeRuns.set(runId, runState);
    activeRunBySessionId.set(sessionLockKey, runId);

    try {
      const bundle = ensureReposBundle();
      const ftsRepo = bundle.getFtsRepo();
      const memoryRepo = bundle.getMemoryRepo();
      const toolBus = bundle.getToolBus();
      const pendingRunRepo = bundle.getPendingRunRepo();
      if (input.supersedePendingApprovals === true && sessionKey) {
        try {
          supersedePendingRunsForSession(
            sessionKey,
            {
              pendingRunRepo: isIncognito ? ephemeralPendingRunRepo : pendingRunRepo,
              now,
            },
            resolvedNowIso,
          );
        } catch (supersedeError) {
          console.warn('[AgentRuntime] Failed to supersede pending runs for session:', sessionKey, supersedeError);
        }
      }
      syncFtsBestEffort(ftsRepo, bundle.sqliteDb);

      const requestedExplicitSkill =
        typeof input.explicitSkill === 'string' ? input.explicitSkill.trim() : '';
      const effectiveRoute =
        requestedExplicitSkill && perception.emotionLevel !== 'crisis' && perception.route === 'fast_path'
          ? 'agent_loop'
          : perception.route;

      const runSnapshot = getSnapshot();
      const runAiSettings = runSnapshot.settings?.ai;
      const localRecordsBlocked = isAttachedRefsBlockedByPermissions(runAiSettings);

      const tailSections: string[] = [];
      if (!isIncognito && memoryRepo) {
        try {
          const commitments = listSoftCommitmentSummaries({
            memoryRepo,
            dbData: localRecordsBlocked ? undefined : runSnapshot,
            nowIso: resolvedNowIso,
            includeLocalOnly: false,
          });
          const assembled = buildMemoryTailContext({
            memoryRepo,
            userInput: input.input,
            softCommitmentsSection: formatSoftCommitmentsForContext(commitments),
            nowIso: resolvedNowIso,
            dayStartHour: effectiveDayStartHour,
          });
          if (assembled) tailSections.push(assembled);
        } catch (error) {
          console.error('[AgentRuntime] Failed to assemble memory context, continuing without it:', error);
        }
      }

      let explicitSkillActivated = false;
      if (requestedExplicitSkill && perception.emotionLevel !== 'crisis' && effectiveRoute === 'agent_loop') {
        const skillRecord = skillCatalog.byName.get(requestedExplicitSkill);
        const loaded = loadSkillBody(skillCatalog, requestedExplicitSkill);
        if (skillRecord && loaded) {
          const activation = activateSkillInRun(runState.skillState, skillRecord, {
            emotionLevel: perception.emotionLevel,
          });
          if (activation.ok) {
            explicitSkillActivated = true;
            emitDelta(runId, {
              kind: 'skill-loaded',
              payload: JSON.stringify({
                name: loaded.summary.name,
                title: loaded.summary.title,
                category: loaded.summary.category,
                composability: loaded.summary.composability,
              }),
            });
            const declaredTools = loaded.summary.allowedTools;
            const readOnlyMode =
              Array.isArray(declaredTools)
              && declaredTools.length > 0
              && declaredTools.every((toolName) => toolBus.getTool(toolName)?.readOnly === true);
            tailSections.push(
              formatExplicitSkillTailContext({
                skillName: loaded.summary.name,
                skillTitle: loaded.summary.title ?? formatSkillDisplayName(loaded.summary.name),
                modeLabel: input.explicitSkillMeta?.modeLabel,
                body: loaded.body,
                references: loaded.summary.references,
                hasUserSupplement: input.explicitSkillMeta?.hasUserSupplement !== false,
                readOnlyMode,
              }),
            );
          }
        }
      }

      if (!explicitSkillActivated && effectiveRoute === 'agent_loop') {
        const suggestedSkills = suggestSkillsForTurn({
          input: input.input,
          emotionLevel: perception.emotionLevel,
          catalog: skillCatalog,
        });
        const skillTailHint = formatSkillRoutingTailHint(suggestedSkills);
        if (skillTailHint) tailSections.push(skillTailHint);
      }

      const memoryTailContext = tailSections.length > 0 ? tailSections.join('\n\n') : undefined;
      const latestRunAiSettings = getSnapshot().settings?.ai ?? runAiSettings;
      // LM-028 (Q2=2): 关闭「允许读取本机记录」或设为「仅本地处理」时，主进程强制二次剥离 attachedRefs。
      const sanitizedAttachedRefs = isAttachedRefsBlockedByPermissions(latestRunAiSettings)
        ? undefined
        : input.attachedRefs;
      const effectiveWebSearchEnabled = isEffectiveWebSearchEnabled(
        latestRunAiSettings,
        bundle.webSearchService,
        input.webSearchEnabled,
      );
      runState.webSearchEnabled = effectiveWebSearchEnabled;

      const result = await runAgentLoop(
        {
          ...input,
          attachedRefs: sanitizedAttachedRefs,
          sessionId: sessionKey || input.sessionId,
          incognito: isIncognito,
          webSearchEnabled: effectiveWebSearchEnabled,
          dayStartHour: effectiveDayStartHour,
          startOfWeek: effectiveStartOfWeek,
          runId,
          nowIso: resolvedNowIso,
        },
        {
          apiKey: deps.getApiKey ? getApiKey() : getAiSecretStore().readApiKey(input.providerPreset),
          registry: deps.registry,
          toolBus,
          pendingRunRepo: isIncognito ? null : pendingRunRepo,
          saveEphemeralPendingRun: isIncognito
            ? (record) => ephemeralPendingRunRepo.savePendingRun(record)
            : undefined,
          precomputedPerception: perception,
          verifyExpectedVersions: verifyVersionsForResume,
          ...buildSharedLoopDynamicDeps(),
          ...(deps.exposeFullCatalog !== undefined ? { exposeFullCatalog: deps.exposeFullCatalog } : {}),
          ...(memoryTailContext ? { memoryTailContext } : {}),
          onStreamDelta: emitDelta,
          systemPrompt: deps.systemPrompt ?? defaultSystemPrompt,
          budgetMs: deps.budgetMs,
          ...(deps.compactionMaxTokens !== undefined ? { compactionMaxTokens: deps.compactionMaxTokens } : {}),
          now,
          createId: deps.createId,
        },
      );

      const hasMemoryForgetInTurn =
        Boolean(result.pendingActions?.some((action) => action.toolName === 'memory.forget'))
        || result.toolTrace.some((item) => item.toolName === 'memory.forget');

      if (
        !isIncognito
        && !hasMemoryForgetInTurn
        && memoryRepo
        && perception.emotionLevel !== 'crisis'
        && (result.status === 'completed'
          || result.status === 'awaiting_approval'
          || result.status === 'clarify_required')
      ) {
        if (isWriteBlockedNow('ai:agent-inline-memory')) {
          console.warn('[AgentIPC InlineMemory] Skipping inline memory extraction due to active backup or external write lease.');
        } else {
          try {
            await extractAndPersistInlineMemories({
              memoryRepo,
              userInput: input.input,
              sessionId: input.sessionId,
              messageId: result.assistantMessageId,
              incognito: false,
              nowIso: resolvedNowIso,
              dayStartHour: effectiveDayStartHour,
            });
          } catch (error) {
            console.error('[AgentIPC InlineMemory] Failed to extract inline memories:', error);
          }
        }
      }

      return result;
    } catch (error) {
      console.error('[AgentRuntime] run failed unexpectedly:', error);
      return {
        ok: false,
        status: 'error',
        runId,
        sessionId: sessionKey || input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: perception.route,
        emotionLevel: perception.emotionLevel,
        circadianWindow: perception.circadianWindow,
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
        error: {
          code: 'internal_error',
          message: toUserFriendlyErrorMessage(error, '对话处理时遇到异常，请稍后重试。'),
          retryable: false,
        },
      };
    } finally {
      runState.cancelReg?.cleanup();
      if (activeRuns.get(runId) === runState) {
        activeRuns.delete(runId);
      }
      if (activeRunBySessionId.get(sessionLockKey) === runId) {
        activeRunBySessionId.delete(sessionLockKey);
      }
    }
  };

  const resume = async (input: AgentResumeInput): Promise<AgentRunResult> => {
    const normalizedRunId = typeof input.runId === 'string' ? input.runId.trim() : '';
    if (!normalizedRunId) {
      return {
        ok: false,
        status: 'error',
        runId: '',
        sessionId: '',
        assistantMessageId: '',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
        error: { code: 'invalid_input', message: '审批恢复缺少有效的运行编号，请重试。', retryable: false },
      };
    }
    if (inFlightPendingRunIds.has(normalizedRunId)) {
      return {
        ok: false,
        status: 'error',
        runId: normalizedRunId,
        sessionId: '',
        assistantMessageId: '',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
        error: { code: 'concurrent_resume', message: '正在处理审批请求，请勿重复点击。', retryable: true },
      };
    }

    inFlightPendingRunIds.add(normalizedRunId);
    let pendingSessionLockKey = '';
    let ownsActiveRun = false;
    let ownedRunState: ActiveRunState | null = null;
    const ownedCancelRegHolder: { current: AIRunRegistration | null } = { current: null };
    let pendingSessionId = '';
    let pendingAssistantMessageId = '';

    try {
      const bundle = ensureReposBundle();
      const isEphemeral = ephemeralPendingRuns.has(normalizedRunId);
      const pendingRepo: AgentPendingRunRepository | null = isEphemeral
        ? ephemeralPendingRunRepo
        : bundle.getPendingRunRepo();
      const pending = pendingRepo?.getPendingRun(normalizedRunId) ?? null;
      if (pending) {
        pendingSessionId = pending.sessionId ?? '';
        pendingAssistantMessageId = pending.assistantMessageId ?? '';
        const candidateSessionKey = pending.sessionId?.trim() || EMPTY_SESSION_LOCK_KEY;
        tryReclaimCancelledSessionLock(candidateSessionKey, normalizedRunId);
        if (activeRunBySessionId.has(candidateSessionKey)) {
          return {
            ok: false,
            status: 'error',
            runId: normalizedRunId,
            sessionId: pending.sessionId ?? '',
            assistantMessageId: pending.assistantMessageId ?? '',
            route: 'agent_loop',
            emotionLevel: 'neutral',
            circadianWindow: 'morning',
            replyText: '',
            toolTrace: [],
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
            error: { code: 'SESSION_BUSY', message: '当前对话正在执行中，请稍候再处理审批。', retryable: true },
          };
        }
        pendingSessionLockKey = candidateSessionKey;
        activeRunBySessionId.set(pendingSessionLockKey, normalizedRunId);
      }

      syncFtsBestEffort(bundle.getFtsRepo(), bundle.sqliteDb);
      const toolBus = bundle.getToolBus();
      const resumeSnapshot = getSnapshot();
      const resumeAiSettings = resumeSnapshot.settings?.ai;
      const resumeScheduleSettings = resumeSnapshot.settings?.schedule;
      let checkpointDisabledWebSearch = false;
      if (pending?.stateJson) {
        try {
          const parsedState = JSON.parse(pending.stateJson) as {
            inputContext?: { webSearchEnabled?: unknown };
          };
          checkpointDisabledWebSearch = parsedState?.inputContext?.webSearchEnabled === false;
        } catch {
          checkpointDisabledWebSearch = false;
        }
      }
      const effectiveWebSearchEnabled = isEffectiveWebSearchEnabled(
        resumeAiSettings,
        bundle.webSearchService,
        checkpointDisabledWebSearch ? false : input.webSearchEnabled,
      );

      return await resumeAgentLoop(
        { ...input, runId: normalizedRunId, webSearchEnabled: effectiveWebSearchEnabled },
        {
          apiKey: deps.getApiKey ? getApiKey() : getAiSecretStore().readApiKey(input.providerPreset),
          registry: deps.registry,
          toolBus,
          pendingRunRepo: pendingRepo,
          dayStartHour: resumeScheduleSettings?.dayStartHour,
          startOfWeek: resumeScheduleSettings?.startOfWeek === 0 ? 0 : 1,
          ...(isEphemeral
            ? { saveEphemeralPendingRun: (record) => ephemeralPendingRunRepo.savePendingRun(record) }
            : {}),
          ...buildSharedLoopDynamicDeps(),
          ...(deps.exposeFullCatalog !== undefined ? { exposeFullCatalog: deps.exposeFullCatalog } : {}),
          onResumeInit: (activeRunId, resumeCtx) => {
            const runState = ensureActiveRunState(activeRunId);
            ownsActiveRun = true;
            ownedRunState = runState;
            runState.sessionId = resumeCtx.sessionId;
            runState.incognito = resumeCtx.incognito || isEphemeral;
            runState.explicitWrite = hasExplicitWriteRequest(resumeCtx.userInput);
            runState.skillState.emotionLevel = resumeCtx.emotionLevel;
            runState.webSearchEnabled = effectiveWebSearchEnabled;
            if (!runState.cancelReg) {
              runState.cancelReg = registerAIRun(activeRunId);
            }
            ownedCancelRegHolder.current = runState.cancelReg;
            if (!runState.incognito && resumeCtx.sessionId) {
              const sticky = sessionStickyExtraDomains.get(resumeCtx.sessionId);
              if (sticky) {
                for (const domain of sticky) {
                  runState.extraToolDomains.add(domain);
                }
              }
            }
          },
          restoreExtraToolDomains: (activeRunId, rawDomains) => {
            const valid = rawDomains.filter(isValidExtraToolDomain);
            if (valid.length > 0) {
              const runState = ensureActiveRunState(activeRunId);
              for (const domain of valid) {
                runState.extraToolDomains.add(domain);
                recordSessionExtraDomain(runState.sessionId, domain, runState.incognito);
              }
            }
          },
          restoreRunSkillState: (activeRunId, rawState) => {
            const restored = deserializeRunSkillState(rawState, skillCatalog);
            if (restored) {
              const runState = ensureActiveRunState(activeRunId);
              runState.skillState = restored;
            }
          },
          verifyExpectedVersions: verifyVersionsForResume,
          onStreamDelta: emitDelta,
          systemPrompt: deps.systemPrompt ?? defaultSystemPrompt,
          budgetMs: deps.budgetMs,
          ...(deps.compactionMaxTokens !== undefined ? { compactionMaxTokens: deps.compactionMaxTokens } : {}),
          now,
          createId: deps.createId,
        },
      );
    } catch (error) {
      console.error('[AgentRuntime] resume failed unexpectedly:', error);
      return {
        ok: false,
        status: 'error',
        runId: normalizedRunId,
        sessionId: pendingSessionId,
        assistantMessageId: pendingAssistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
        error: {
          code: 'internal_error',
          message: toUserFriendlyErrorMessage(error, '处理审批请求时遇到异常，请稍后重试。'),
          retryable: false,
        },
      };
    } finally {
      inFlightPendingRunIds.delete(normalizedRunId);
      ownedCancelRegHolder.current?.cleanup();
      if (ownsActiveRun && (!ownedRunState || activeRuns.get(normalizedRunId) === ownedRunState)) {
        activeRuns.delete(normalizedRunId);
      }
      if (pendingSessionLockKey && activeRunBySessionId.get(pendingSessionLockKey) === normalizedRunId) {
        activeRunBySessionId.delete(pendingSessionLockKey);
      }
    }
  };

  const reject = async (input: AgentRejectInput): Promise<AgentRejectResult> => {
    const normalizedRunId = typeof input.runId === 'string' ? input.runId.trim() : '';
    if (!normalizedRunId) {
      return {
        ok: false,
        runId: '',
        status: 'not_found',
        message: '拒绝请求缺少有效的运行编号，请重试。',
      };
    }
    if (inFlightPendingRunIds.has(normalizedRunId)) {
      return {
        ok: false,
        runId: normalizedRunId,
        status: 'status_mismatch',
        message: '正在处理该待确认操作，请稍候再试。',
      };
    }
    inFlightPendingRunIds.add(normalizedRunId);
    try {
      const bundle = ensureReposBundle();
      const isEphemeral = ephemeralPendingRuns.has(normalizedRunId);
      const pendingRepo: AgentPendingRunRepository | null = isEphemeral
        ? ephemeralPendingRunRepo
        : bundle.getPendingRunRepo();
      return await rejectPendingAgentRun(
        { ...input, runId: normalizedRunId },
        { pendingRunRepo: pendingRepo, now },
      );
    } catch (error) {
      console.error('[AgentRuntime] reject failed unexpectedly:', error);
      return {
        ok: false,
        runId: normalizedRunId,
        status: 'status_mismatch',
        message: toUserFriendlyErrorMessage(error, '取消待确认操作时遇到异常，请稍后重试。'),
      };
    } finally {
      inFlightPendingRunIds.delete(normalizedRunId);
    }
  };

  const refreshPending = async (
    input: AgentRefreshPendingInput,
  ): Promise<AgentRefreshPendingResult> => {
    const normalizedRunId = typeof input.runId === 'string' ? input.runId.trim() : '';
    if (!normalizedRunId) {
      return {
        ok: false,
        runId: '',
        status: 'error',
        message: '刷新待确认操作缺少有效的运行编号，请重试。',
      };
    }
    if (inFlightPendingRunIds.has(normalizedRunId)) {
      return {
        ok: false,
        runId: normalizedRunId,
        status: 'status_mismatch',
        message: '正在处理审批请求，请稍后再刷新。',
      };
    }
    inFlightPendingRunIds.add(normalizedRunId);
    try {
      const bundle = ensureReposBundle();
      const isEphemeral = ephemeralPendingRuns.has(normalizedRunId);
      const pendingRepo: AgentPendingRunRepository | null = isEphemeral
        ? ephemeralPendingRunRepo
        : bundle.getPendingRunRepo();
      return await refreshPendingAgentRun(
        { ...input, runId: normalizedRunId },
        {
          pendingRunRepo: pendingRepo,
          refreshExpectedVersions: refreshVersionsForPending,
          refreshCustomOccToken,
          now,
        },
      );
    } catch (error) {
      console.error('[AgentRuntime] refreshPending failed unexpectedly:', error);
      return {
        ok: false,
        runId: normalizedRunId,
        status: 'error',
        message: toUserFriendlyErrorMessage(error, '刷新待确认操作时遇到异常，请稍后重试。'),
      };
    } finally {
      inFlightPendingRunIds.delete(normalizedRunId);
    }
  };

  const listPending = (
    sessionId?: string,
    options?: ListPendingRunsOptions,
  ): AgentPendingRunSummary[] => {
    try {
      const bundle = ensureReposBundle();
      const pendingRunRepo = bundle.getPendingRunRepo();
      const nowIso = now();
      try {
        ephemeralPendingRunRepo.expireStaleRuns(nowIso);
      } catch (error) {
        console.error('[AgentRuntime] Failed to expire ephemeral pending runs:', error);
      }
      if (pendingRunRepo) {
        try {
          pendingRunRepo.expireStaleRuns(nowIso);
        } catch (error) {
          console.error('[AgentRuntime] Failed to expire persistent pending runs:', error);
        }
      }

      const trimmedSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';
      const isExactIncognitoSession = isIncognitoSessionId(trimmedSessionId);
      const mergedById = new Map<string, AgentPendingRun>();

      if (options?.incognito === true) {
        // 无痕查询仅允许返回“精确匹配的无痕会话 ID”对应的内存暂存待审批记录，绝不混入持久化会话或全局泄漏。
        if (isExactIncognitoSession) {
          for (const row of ephemeralPendingRunRepo.listAwaitingRuns(trimmedSessionId)) {
            mergedById.set(row.runId, row);
          }
        }
      } else if (options?.incognito === false) {
        // 显式非无痕查询绝不返回任何无痕待审批记录。
        if (!isExactIncognitoSession && pendingRunRepo) {
          for (const row of pendingRunRepo.listAwaitingRuns(trimmedSessionId || undefined)) {
            if (!isIncognitoSessionId(row.sessionId)) {
              mergedById.set(row.runId, row);
            }
          }
        }
      } else if (isExactIncognitoSession) {
        // 兼容仅传 sessionId 的单参 IPC：只有精确传入 incognito:* 会话 ID 时才返回该无痕会话的内存暂存记录。
        for (const row of ephemeralPendingRunRepo.listAwaitingRuns(trimmedSessionId)) {
          mergedById.set(row.runId, row);
        }
      } else if (pendingRunRepo) {
        // 普通会话查询或全局无参查询（例如抽屉全局拉取）：仅读取持久化库，绝不泄漏任何无痕待审批运行。
        for (const row of pendingRunRepo.listAwaitingRuns(trimmedSessionId || undefined)) {
          if (!isIncognitoSessionId(row.sessionId)) {
            mergedById.set(row.runId, row);
          }
        }
      }

      return [...mergedById.values()]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((row) => ({
          runId: row.runId,
          sessionId: row.sessionId,
          assistantMessageId: row.assistantMessageId,
          status: row.status,
          pendingActions: parsePendingActionsFromStateJson(row.stateJson),
          expiresAt: row.expiresAt,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        }));
    } catch (error) {
      console.error('[AgentRuntime] listPending failed unexpectedly:', error);
      return [];
    }
  };

  const undo = async (input: AgentUndoInput): Promise<AgentUndoResult> => {
    activeUndoCount += 1;
    try {
      const bundle = ensureReposBundle();
      return await executeAgentUndoToken(input, {
        mutateDB,
        syncJournalMirror: deps.syncJournalMirror ?? deps.onJournalMutated,
        memoryRepo: bundle.getMemoryRepo(),
        getNotesRoot: resolveNotesRoot,
        ftsRepo: bundle.getFtsRepo(),
        onNotesMutated: deps.onNotesMutated,
        exportArtifactRegistry: deps.exportArtifactRegistry,
        getUserDataDir: deps.getUserDataDir,
        now,
      });
    } catch (error) {
      console.error('[AgentRuntime] undo failed unexpectedly:', error);
      return {
        ok: false,
        message: toUserFriendlyErrorMessage(error, '撤销操作时遇到异常，请稍后重试。'),
      };
    } finally {
      activeUndoCount -= 1;
    }
  };

  const hasActiveRun = (): boolean =>
    activeRuns.size > 0
    || activeRunBySessionId.size > 0
    || inFlightPendingRunIds.size > 0
    || activeUndoCount > 0;

  const resetAfterDatabaseChange = (): void => {
    cachedBundle = null;
    resetFtsSyncCursor();
    ephemeralPendingRuns.clear();
    ephemeralIdempotencyRepo = createInMemoryAgentIdempotencyRepository();
    sessionStickyExtraDomains.clear();
    sessionTurnCounter.clear();
  };

  return {
    run,
    resume,
    reject,
    refreshPending,
    listPending,
    undo,
    getToolBus: () => ensureReposBundle().getToolBus(),
    hasActiveRun,
    resetAfterDatabaseChange,
  };
};
