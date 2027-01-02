import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import type Database from 'better-sqlite3';
import { buildDailyStatsFromFocusLogs } from '../../src/commands/focusDerived';
import { normalizeDailyWaterRecord } from '../../src/commands/waterModel';
import { APP_BRAND_NAME } from '../../src/shared/brand';
import { mergeSettings } from '../../src/shared/settings';
import {
  resolveSummaryExportWindow,
  type SummaryExportTemplate,
} from '../../src/shared/summaryAggregation';
import {
  EXTERNAL_CLIENT_IDS,
  EXTERNAL_CLIENT_META,
  type BatchUndoRecord,
  type BridgeClientPolicy,
  type BridgeScope,
  type DirtyRendererStateReport,
  type DryRunDiffSummary,
  type ExternalAgentLeaseState,
  type ExternalAuditEntry,
  type ExternalBridgeMode,
  type ExternalBridgeStatusSnapshot,
  type ExternalClientId,
  type ExternalRiskLevel,
  type FocusDeferralItem,
} from '../../src/shared/externalAgentTypes';
import type { DBData } from '../../src/types';
import type { AgentToolRiskTier } from '../../src/types/aiAgent';
import type {
  AgentToolContext,
  AgentToolExecutionOutcome,
} from '../ai/tools/toolContract';
import { isDBValueEqual } from '../db';
import type { FtsIndexRepository } from '../storage/ftsIndexRepository';
import type { ExternalAuditStore } from './auditStore';
import {
  extractPathsFromNoteUndoToken,
  type BatchOperationOutcome,
  type BatchUndoManager,
} from './batchUndoManager';
import {
  isToolAllowedByGroups,
  matchToolDomainGroup,
  type BridgeBatchOperationResult,
  type BridgeBeginBatchRequest,
  type BridgeExecuteToolRequest,
  type BridgeExecuteToolResponse,
  type BridgeUndoBatchOptions,
  type ExternalBridgeExecutor,
  type ExternalWriteLeaseGuard,
} from './bridgeContract';
import type { FlushFocusDeferralResult, FocusDeferralTray } from './focusDeferralTray';
import { DryRunBlockedError } from './dryRunPlanner';
import {
  assertExportScopeAllowed,
  assertScopeAllowsExecution,
  classifyExternalToolAccess,
  ExternalRiskError,
  inferExternalTargetCount,
} from './riskEngine';
import { sanitizeExportFileName, validateExportDirectory } from '../saveImage';
import { redactSensitiveText } from '../safeMainProcessLogging';
import {
  createFtsRepoResolver,
  type ExternalSnapshotService,
} from './snapshotService';
import { isInternalOnlyToolName } from './toolNaming';

export interface ExternalToolMeta {
  readOnly?: boolean;
  riskTier?: AgentToolRiskTier;
  internalOnly?: boolean;
  overwritesExisting?: boolean;
  targetCount?: number;
}

export type FocusDeferralPolicy = 'auto' | 'prompt' | 'confirm';

export interface LeaseFocusLockDecision {
  allowed: boolean;
  reason?: string;
  mode?: string;
}

export interface LeaseManagerDeps {
  auditStore: ExternalAuditStore;
  snapshotService: ExternalSnapshotService;
  batchUndoManager: BatchUndoManager;
  focusDeferralTray: FocusDeferralTray;
  executeToolCall: (
    call: { id: string; name: string; args: Record<string, unknown> },
    ctx: AgentToolContext,
  ) => Promise<AgentToolExecutionOutcome>;
  getToolMeta?: (toolName: string) => ExternalToolMeta | undefined;
  executeDryRun?: (request: BridgeExecuteToolRequest) => Promise<DryRunDiffSummary>;
  mutateDB?: <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ) => Promise<T>;
  getDBData?: () => DBData;
  getUserDataDir?: () => string | undefined;
  getDefaultManagedExportDir?: () => string;
  getJournalRoot?: () => Promise<string> | string;
  reconcileJournalMirror?: (
    root: string,
    journals: DBData['journals'],
  ) => Promise<unknown>;
  getSqliteDatabase?: () => Database.Database | null;
  getFtsRepo?: () => FtsIndexRepository | null;
  ftsRepo?: FtsIndexRepository | null;
  getFocusSnapshot?: () => { status: string };
  checkFocusLockGate?: () => LeaseFocusLockDecision;
  checkDestructiveFocusLockGate?: () => LeaseFocusLockDecision;
  hasActiveInternalAgentRun?: () => boolean;
  assertNoBackupInFlight?: () => void;
  focusDeferralPolicy?: FocusDeferralPolicy;
  getFocusDeferralPolicy?: () => FocusDeferralPolicy;
  cleanSlateSettleMs?: number;
  heartbeatTtlMs?: number;
  idleTtlMs?: number;
  getBridgeRuntimeInfo?: () => {
    running: boolean;
    mode: ExternalBridgeMode;
    host: string;
    port: number | null;
    protocolVersion: string;
    startedAt: string | null;
    idleTimeoutMs: number;
    clientPolicies?: Record<ExternalClientId, BridgeClientPolicy>;
  };
  broadcastAllRefresh?: (options?: {
    forceNotesReload?: boolean;
    forceJournalReload?: boolean;
    reason?: string;
  }) => Promise<void> | void;
  onLeaseChanged?: (state: ExternalAgentLeaseState) => void;
  onHubUpdated?: () => void;
  now?: () => string;
  nowMs?: () => number;
  createId?: () => string;
}

const DIRTY_SOURCE_LABELS: Record<string, string> = {
  'notes-editor': '本地笔记',
  'journal-library-editor': '日记库',
  'daily-summary-journal': '今日记录',
  'settings-center': '设置中心',
  'weekly-review': '每周回顾',
  'sleep-health': '睡眠记录',
};

const formatDirtySourceLabels = (ids: readonly string[]): string =>
  ids
    .map((id) => {
      const normalized = id.trim();
      return DIRTY_SOURCE_LABELS[normalized] ?? normalized;
    })
    .filter(Boolean)
    .join('、');

export type ExternalAgentLeaseManagerDeps = LeaseManagerDeps;

export interface CleanSlateCheckResult {
  ok: boolean;
  errorCode?: 'DIRTY_RENDERER_STATE';
  dirtySourceIds: string[];
}

export interface ForceAbortResult {
  ok: boolean;
  restored: boolean;
  batchId?: string | null;
  errorMessage?: string;
}

export interface ExternalAgentLeaseManager extends ExternalBridgeExecutor {
  executeExportTool: (request: BridgeExecuteToolRequest) => Promise<BridgeExecuteToolResponse>;
  getLeaseState: () => ExternalAgentLeaseState;
  assertCanHumanEdit: ExternalWriteLeaseGuard;
  isWriteLeaseActive: () => boolean;
  isActiveExternalBatch: (batchId: string | undefined) => boolean;
  checkCleanSlate: () => Promise<CleanSlateCheckResult>;
  reportDirtyState: (report: DirtyRendererStateReport) => void;
  approveDeferredWrite: (options?: { clientId?: string }) => Promise<BridgeBatchOperationResult>;
  rejectDeferredWrite: () => Promise<ExternalAgentLeaseState>;
  heartbeat: (batchIdOrLeaseId?: string) => boolean;
  forceAbortAndRestore: (reason?: string) => Promise<ForceAbortResult>;
  listBatches: (limit?: number) => Promise<BatchUndoRecord[]>;
  listAuditEntries: (limit?: number) => Promise<ExternalAuditEntry[]>;
  subscribeLeaseState: (listener: (state: ExternalAgentLeaseState) => void) => () => void;
  dispose: () => void;
}

interface PendingDeferredRequest {
  batchId: string;
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  summary: string;
}

const DEFAULT_HEARTBEAT_TTL_MS = 30_000;
const DEFAULT_IDLE_TTL_MS = 120_000;
const READ_DRAIN_TIMEOUT_MS = 5_000;

const redactErrorText = (message: string): string => redactSensitiveText(message);

const createIdleLeaseState = (pendingCount = 0, dirtyIds: string[] = []): ExternalAgentLeaseState => ({
  mode: 'idle',
  leaseId: null,
  batchId: null,
  clientId: null,
  clientDisplayName: null,
  currentActionSummary: null,
  startedAt: null,
  lastHeartbeatAt: null,
  expiresAt: null,
  readCountActive: 0,
  deferredFocusCount: pendingCount,
  deferredFocusItems: [],
  dirtySourceIds: [...dirtyIds],
  lastError: null,
});

const resolveClientDisplayName = (clientId: string | null): string | null => {
  if (!clientId) return null;
  const meta = EXTERNAL_CLIENT_META[clientId as ExternalClientId];
  return meta ? meta.displayName : clientId;
};

const buildDefaultClientPolicies = (
  nowIso: string,
): Record<ExternalClientId, BridgeClientPolicy> => {
  const entries = EXTERNAL_CLIENT_IDS.map((clientId) => [
    clientId,
    {
      clientId,
      enabled: true,
      scope: 'write_r2_trusted_snapshot' as BridgeScope,
      updatedAt: nowIso,
    },
  ]);
  return Object.fromEntries(entries) as Record<ExternalClientId, BridgeClientPolicy>;
};

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const resolveSafeNowIso = (candidate: unknown, fallback: () => string): string => {
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (
      trimmed
      && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.test(trimmed)
      && Number.isFinite(Date.parse(trimmed))
    ) {
      return trimmed;
    }
  }
  return fallback();
};

const resolveSafeNonEmptyString = (candidate: unknown): string | undefined =>
  typeof candidate === 'string' && candidate.trim().length > 0
    ? candidate.trim()
    : undefined;

export const createExternalAgentLeaseManager = (
  deps: LeaseManagerDeps,
): ExternalAgentLeaseManager => {
  const now = deps.now ?? (() => new Date().toISOString());
  const watchdogNowMs = deps.nowMs ?? (() => performance.now());
  const createId = deps.createId ?? (() => randomUUID());
  const heartbeatTtlMs = Math.max(50, deps.heartbeatTtlMs ?? DEFAULT_HEARTBEAT_TTL_MS);
  const idleTtlMs = Math.max(50, deps.idleTtlMs ?? DEFAULT_IDLE_TTL_MS);
  const cleanSlateSettleMs = Math.max(0, deps.cleanSlateSettleMs ?? 0);
  const resolveFtsRepo = createFtsRepoResolver(deps);

  let dirtySourceIds: string[] = [];
  let acquiringWriteLease = false;
  let leaseState: ExternalAgentLeaseState = createIdleLeaseState(
    deps.focusDeferralTray.getPendingCount(),
    dirtySourceIds,
  );
  let pendingDeferred: PendingDeferredRequest | null = null;
  let activeScope: BridgeScope | null = null;
  let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let deferredTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatGeneration = 0;
  let idleGeneration = 0;
  let deferredGeneration = 0;
  let heartbeatDeadlineMs: number | null = null;
  let idleDeadlineMs: number | null = null;
  let deferredDeadlineMs: number | null = null;
  let disposed = false;
  let transitionQueue: Promise<unknown> = Promise.resolve();
  let readDrainWaiters: Array<() => void> = [];
  const listeners = new Set<(state: ExternalAgentLeaseState) => void>();

  const notifyReadCountUpdated = () => {
    if (leaseState.readCountActive <= 0 && readDrainWaiters.length > 0) {
      const waiters = readDrainWaiters;
      readDrainWaiters = [];
      for (const resolve of waiters) {
        resolve();
      }
    }
  };

  const waitForActiveReadsToDrain = async (
    timeoutMs = READ_DRAIN_TIMEOUT_MS,
  ): Promise<boolean> => {
    if (leaseState.readCountActive <= 0) {
      return true;
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (drained: boolean) => {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(drained);
      };
      const onDrain = () => finish(true);
      readDrainWaiters.push(onDrain);
      timer = setTimeout(() => {
        readDrainWaiters = readDrainWaiters.filter((fn) => fn !== onDrain);
        finish(false);
      }, timeoutMs);
      timer.unref?.();
    });
  };

  const serializeTransition = <T>(task: () => Promise<T>): Promise<T> => {
    const run = transitionQueue.then(task, task);
    transitionQueue = run.catch(() => undefined);
    return run;
  };

  const snapshotLeaseState = (): ExternalAgentLeaseState => ({
    ...leaseState,
    deferredFocusCount: deps.focusDeferralTray.getPendingCount(),
    deferredFocusItems: deps.focusDeferralTray.getPendingItems(),
    dirtySourceIds: [...dirtySourceIds],
  });

  const emitLeaseChanged = () => {
    const snap = snapshotLeaseState();
    leaseState = snap;
    deps.onLeaseChanged?.(snap);
    for (const listener of listeners) {
      listener(snap);
    }
  };

  const clearHeartbeatTimerOnly = () => {
    heartbeatGeneration += 1;
    if (heartbeatTimer !== null) {
      clearTimeout(heartbeatTimer);
      heartbeatTimer = null;
    }
    heartbeatDeadlineMs = null;
  };

  const clearIdleTimerOnly = () => {
    idleGeneration += 1;
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    idleDeadlineMs = null;
  };

  const clearWatchdogs = () => {
    clearHeartbeatTimerOnly();
    clearIdleTimerOnly();
  };

  const clearDeferredTimer = () => {
    deferredGeneration += 1;
    if (deferredTimer !== null) {
      clearTimeout(deferredTimer);
      deferredTimer = null;
    }
    deferredDeadlineMs = null;
  };

  const resolveWallNowMs = (): number => {
    const parsed = Date.parse(now());
    return Number.isFinite(parsed) ? parsed : Date.now();
  };

  const computeActiveExpiresAtIso = (): string | null => {
    const candidates = [heartbeatDeadlineMs, idleDeadlineMs].filter(
      (value): value is number => typeof value === 'number' && Number.isFinite(value),
    );
    if (candidates.length === 0) return null;
    const minDeadlineMs = Math.min(...candidates);
    const remainingMs = Math.max(0, minDeadlineMs - watchdogNowMs());
    return new Date(resolveWallNowMs() + remainingMs).toISOString();
  };

  const armHeartbeatTimer = (
    gen: number,
    expectedLeaseId: string,
    expectedBatchId: string,
    delayMs: number,
  ) => {
    if (heartbeatTimer !== null) {
      clearTimeout(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (disposed) return;

    heartbeatTimer = setTimeout(() => {
      void serializeTransition(async () => {
        if (
          disposed
          || gen !== heartbeatGeneration
          || leaseState.mode !== 'active_write_lease'
          || leaseState.leaseId !== expectedLeaseId
          || leaseState.batchId !== expectedBatchId
        ) {
          return;
        }
        const currentMs = watchdogNowMs();
        if (heartbeatDeadlineMs !== null && currentMs < heartbeatDeadlineMs) {
          if (heartbeatDeadlineMs - currentMs > heartbeatTtlMs) {
            heartbeatDeadlineMs = currentMs + heartbeatTtlMs;
          }
          const remainingMs = Math.min(
            heartbeatTtlMs,
            Math.max(10, heartbeatDeadlineMs - currentMs),
          );
          armHeartbeatTimer(gen, expectedLeaseId, expectedBatchId, remainingMs);
          return;
        }
        await rollbackActiveLeaseInternal('租约心跳超时，已自动收回并回滚未提交变更');
      });
    }, delayMs);
    heartbeatTimer.unref?.();
  };

  const scheduleHeartbeatWatchdog = (expectedLeaseId: string, expectedBatchId: string) => {
    clearHeartbeatTimerOnly();
    if (disposed) return;

    const gen = heartbeatGeneration;
    heartbeatDeadlineMs = watchdogNowMs() + heartbeatTtlMs;
    armHeartbeatTimer(gen, expectedLeaseId, expectedBatchId, heartbeatTtlMs);
  };

  const armIdleTimer = (
    gen: number,
    expectedLeaseId: string,
    expectedBatchId: string,
    delayMs: number,
  ) => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (disposed) return;

    idleTimer = setTimeout(() => {
      void serializeTransition(async () => {
        if (
          disposed
          || gen !== idleGeneration
          || leaseState.mode !== 'active_write_lease'
          || leaseState.leaseId !== expectedLeaseId
          || leaseState.batchId !== expectedBatchId
        ) {
          return;
        }
        const currentMs = watchdogNowMs();
        if (idleDeadlineMs !== null && currentMs < idleDeadlineMs) {
          if (idleDeadlineMs - currentMs > idleTtlMs) {
            idleDeadlineMs = currentMs + idleTtlMs;
          }
          const remainingMs = Math.min(
            idleTtlMs,
            Math.max(10, idleDeadlineMs - currentMs),
          );
          armIdleTimer(gen, expectedLeaseId, expectedBatchId, remainingMs);
          return;
        }
        await rollbackActiveLeaseInternal('租约空闲超时，已自动收回并回滚未提交变更');
      });
    }, delayMs);
    idleTimer.unref?.();
  };

  const scheduleIdleWatchdog = (expectedLeaseId: string, expectedBatchId: string) => {
    clearIdleTimerOnly();
    if (disposed) return;

    const gen = idleGeneration;
    idleDeadlineMs = watchdogNowMs() + idleTtlMs;
    armIdleTimer(gen, expectedLeaseId, expectedBatchId, idleTtlMs);
  };

  const scheduleWatchdogs = (expectedLeaseId: string, expectedBatchId: string) => {
    scheduleHeartbeatWatchdog(expectedLeaseId, expectedBatchId);
    scheduleIdleWatchdog(expectedLeaseId, expectedBatchId);
  };

  const armDeferredTimer = (
    gen: number,
    expectedBatchId: string,
    delayMs: number,
  ) => {
    if (deferredTimer !== null) {
      clearTimeout(deferredTimer);
      deferredTimer = null;
    }
    if (disposed) return;

    deferredTimer = setTimeout(() => {
      void serializeTransition(async () => {
        if (
          disposed
          || gen !== deferredGeneration
          || leaseState.mode !== 'deferred_focus_active'
          || pendingDeferred?.batchId !== expectedBatchId
          || leaseState.batchId !== expectedBatchId
        ) {
          return;
        }
        const currentMs = watchdogNowMs();
        if (deferredDeadlineMs !== null && currentMs < deferredDeadlineMs) {
          if (deferredDeadlineMs - currentMs > idleTtlMs) {
            deferredDeadlineMs = currentMs + idleTtlMs;
          }
          const remainingMs = Math.min(
            idleTtlMs,
            Math.max(10, deferredDeadlineMs - currentMs),
          );
          armDeferredTimer(gen, expectedBatchId, remainingMs);
          return;
        }
        resetToIdle('专注期外部写入等待确认超时，已自动释放');
        await flushTraySafely();
        deps.onHubUpdated?.();
      });
    }, delayMs);
    deferredTimer.unref?.();
  };

  const scheduleDeferredTimeout = (expectedBatchId: string, deadlineMs: number) => {
    clearDeferredTimer();
    if (disposed) return;

    const gen = deferredGeneration;
    deferredDeadlineMs = deadlineMs;
    const delayMs = Math.max(0, deadlineMs - watchdogNowMs());
    armDeferredTimer(gen, expectedBatchId, delayMs);
  };

  const touchToolActivity = (expectedBatchId: string): void => {
    if (
      leaseState.mode !== 'active_write_lease'
      || leaseState.batchId !== expectedBatchId
      || !leaseState.leaseId
    ) {
      return;
    }
    const nowIso = now();
    scheduleWatchdogs(leaseState.leaseId, expectedBatchId);
    leaseState = {
      ...leaseState,
      lastHeartbeatAt: nowIso,
      expiresAt: computeActiveExpiresAtIso(),
    };
    emitLeaseChanged();
  };

  const resetToIdle = (lastError: string | null = null) => {
    clearWatchdogs();
    clearDeferredTimer();
    pendingDeferred = null;
    activeScope = null;
    leaseState = {
      ...createIdleLeaseState(deps.focusDeferralTray.getPendingCount(), dirtySourceIds),
      readCountActive: leaseState.readCountActive,
      lastError: lastError ? redactErrorText(lastError) : null,
    };
    emitLeaseChanged();
  };

  const expireDeferredIfStale = async (): Promise<boolean> => {
    if (leaseState.mode !== 'deferred_focus_active') {
      return false;
    }
    if (deferredDeadlineMs !== null) {
      if (watchdogNowMs() >= deferredDeadlineMs) {
        resetToIdle('专注期外部写入等待确认已过期，已自动释放');
        await flushTraySafely();
        deps.onHubUpdated?.();
        return true;
      }
      return false;
    }
    const expiresWallMs = leaseState.expiresAt ? Date.parse(leaseState.expiresAt) : Number.NaN;
    if (Number.isFinite(expiresWallMs) && resolveWallNowMs() >= expiresWallMs) {
      resetToIdle('专注期外部写入等待确认已过期，已自动释放');
      await flushTraySafely();
      deps.onHubUpdated?.();
      return true;
    }
    return false;
  };

  const NON_DB_TOOL_PREFIXES = ['notes.', 'memory.', 'profile.'] as const;
  const FTS_RECONCILE_COLLECTIONS = [
    'journals',
    'tasks',
    'weeklyReviews',
    'reflectionLetters',
  ] as const;

  const deriveAffectedCollectionSet = (
    existingRecord?: Pick<BatchUndoRecord, 'affectedCollections' | 'entries'> | null,
  ): Set<string> | null => {
    if (!existingRecord) {
      return null;
    }
    if (existingRecord.affectedCollections.length > 0) {
      return new Set(existingRecord.affectedCollections);
    }
    const allEntriesExplicitOrNonDb = existingRecord.entries.every(
      (entry) =>
        Array.isArray(entry.mutatedCollections)
        || NON_DB_TOOL_PREFIXES.some((prefix) => entry.toolName.startsWith(prefix)),
    );
    return allEntriesExplicitOrNonDb ? new Set<string>() : null;
  };

  const runPostBatchReconciliation = async (
    existingRecord?: Pick<BatchUndoRecord, 'affectedCollections' | 'entries'> | null,
  ): Promise<void> => {
    const affectedSet = deriveAffectedCollectionSet(existingRecord);
    const shouldRecomputeWater =
      affectedSet === null || affectedSet.has('waterRecords') || affectedSet.has('settings');
    const shouldRecomputeDailyStats =
      affectedSet === null || affectedSet.has('focusLogs');

    if (deps.mutateDB && (shouldRecomputeWater || shouldRecomputeDailyStats)) {
      await deps.mutateDB((draft) => {
        const changedKeys: Array<keyof DBData> = [];

        if (shouldRecomputeWater) {
          const beforeWater = draft.waterRecords;
          const defaultGoal = draft.settings?.diet?.dailyWaterGoal ?? 2000;
          const normalizedWater = (draft.waterRecords ?? []).map((record) =>
            normalizeDailyWaterRecord(record, defaultGoal),
          );
          if (!isDBValueEqual(beforeWater, normalizedWater)) {
            draft.waterRecords = normalizedWater;
            changedKeys.push('waterRecords');
          }
        }

        if (shouldRecomputeDailyStats) {
          const beforeStats = draft.dailyStats;
          const nextStats = buildDailyStatsFromFocusLogs(draft.focusLogs ?? []);
          if (!isDBValueEqual(beforeStats, nextStats)) {
            draft.dailyStats = nextStats;
            changedKeys.push('dailyStats');
          }
        }

        return {
          changedKeys,
          result: undefined,
        };
      });
    }

    const shouldSyncFts =
      affectedSet === null
      || FTS_RECONCILE_COLLECTIONS.some((col) => affectedSet.has(col));
    const shouldReconcileJournalMirror =
      affectedSet === null || affectedSet.has('journals');

    if (shouldSyncFts || shouldReconcileJournalMirror) {
      const dbData = deps.getDBData?.();
      if (dbData) {
        if (shouldSyncFts) {
          resolveFtsRepo()?.syncRecordsFromSnapshot(dbData);
        }
        if (shouldReconcileJournalMirror && deps.getJournalRoot && deps.reconcileJournalMirror) {
          const journalRoot = await deps.getJournalRoot();
          await deps.reconcileJournalMirror(journalRoot, dbData.journals ?? {});
        }
      }
    }
  };

  const flushTraySafely = async (): Promise<FlushFocusDeferralResult | null> => {
    if (checkBackupNotInFlight('')) {
      return null;
    }
    try {
      return await deps.focusDeferralTray.flushPendingFocusCompletions();
    } catch {
      // Tray retains failed items; avoid breaking lease recovery
      return null;
    }
  };

  const checkBackupNotInFlight = (
    batchId: string,
  ): BridgeBatchOperationResult | null => {
    if (!deps.assertNoBackupInFlight) {
      return null;
    }
    try {
      deps.assertNoBackupInFlight();
      return null;
    } catch (error) {
      return {
        ok: false,
        batchId,
        errorCode: 'LEASE_BUSY',
        errorMessage:
          error instanceof Error && error.message
            ? error.message
            : '正在执行备份或恢复操作，请等待完成后再试',
      };
    }
  };

  const drainDeferredFocusTrayIntoList = async (
    targetList: FocusDeferralItem[],
  ): Promise<void> => {
    for (let pass = 0; pass < 3; pass += 1) {
      if (deps.focusDeferralTray.getPendingCount() === 0) {
        break;
      }
      const flushRes = await flushTraySafely();
      if (!flushRes) {
        break;
      }
      if (Array.isArray(flushRes.flushedItems) && flushRes.flushedItems.length > 0) {
        targetList.push(...flushRes.flushedItems);
      }
      if (flushRes.failedCount > 0) {
        break;
      }
    }
  };

  const rollbackActiveLeaseInternal = async (
    reason: string,
  ): Promise<ForceAbortResult> => {
    if (leaseState.mode === 'deferred_focus_active') {
      resetToIdle(reason);
      await flushTraySafely();
      deps.onHubUpdated?.();
      return { ok: true, restored: false, batchId: null };
    }

    if (leaseState.mode !== 'active_write_lease' || !leaseState.batchId) {
      return { ok: true, restored: false, batchId: null };
    }

    const targetBatchId = leaseState.batchId;
    const targetClientId = leaseState.clientId ?? 'unknown';
    const targetScope = activeScope ?? 'write_r2_trusted_snapshot';
    clearWatchdogs();

    leaseState = {
      ...leaseState,
      mode: 'rolling_back',
      currentActionSummary: reason,
    };
    emitLeaseChanged();

    let revertRes: BatchOperationOutcome = {
      ok: false,
      batchId: targetBatchId,
      errorCode: 'ROLLBACK_FAILED',
      errorMessage: '回滚执行异常',
    };
    let finalError: string | null = reason;

    let dbRestored = false;
    try {
      const drained = await waitForActiveReadsToDrain();
      if (!drained) {
        console.warn('[LeaseManager] Active read drain timed out before rollback:', targetBatchId);
      }
      revertRes = await deps.batchUndoManager.rollbackBatch(targetBatchId);
      dbRestored = revertRes.ok || revertRes.errorCode === 'JOURNAL_RECONCILE_FAILED';
      if (dbRestored) {
        try {
          await deps.broadcastAllRefresh?.({
            forceNotesReload: true,
            forceJournalReload: true,
            reason: 'external-rollback',
          });
        } catch (refreshError) {
          console.warn('[LeaseManager] broadcastAllRefresh failed after rollback:', refreshError);
        }
      }
      await deps.auditStore.recordAuditEntry({
        id: createId(),
        timestamp: now(),
        clientId: targetClientId,
        toolName: 'lease.rollback',
        riskLevel: 'R2',
        scope: targetScope,
        batchId: targetBatchId,
        outcome: revertRes.ok ? 'ok' : 'failed',
        summary: redactErrorText(reason),
        durationMs: 0,
        ...(revertRes.ok ? {} : { errorCode: revertRes.errorCode }),
      });
      finalError = revertRes.ok ? null : redactErrorText(revertRes.errorMessage ?? reason);
    } catch (error) {
      const message = redactErrorText(error instanceof Error ? error.message : String(error));
      revertRes = {
        ok: false,
        batchId: targetBatchId,
        errorCode: 'ROLLBACK_FAILED',
        errorMessage: message,
      };
      finalError = message;
    } finally {
      resetToIdle(finalError);
      await flushTraySafely();
      deps.onHubUpdated?.();
    }

    return {
      ok: revertRes.ok,
      restored: dbRestored,
      batchId: targetBatchId,
      ...(revertRes.ok
        ? {}
        : { errorMessage: revertRes.errorMessage ? redactErrorText(revertRes.errorMessage) : undefined }),
    };
  };

  const checkCleanSlate = async (): Promise<CleanSlateCheckResult> => {
    if (dirtySourceIds.length > 0) {
      return {
        ok: false,
        errorCode: 'DIRTY_RENDERER_STATE',
        dirtySourceIds: [...dirtySourceIds],
      };
    }

    if (cleanSlateSettleMs > 0) {
      await sleepMs(cleanSlateSettleMs);
      if (dirtySourceIds.length > 0) {
        return {
          ok: false,
          errorCode: 'DIRTY_RENDERER_STATE',
          dirtySourceIds: [...dirtySourceIds],
        };
      }
    }

    return { ok: true, dirtySourceIds: [] };
  };

  const acquireWriteLeaseInternal = async (
    request: {
      batchId: string;
      clientId: ExternalClientId | string;
      scope: BridgeScope;
      summary: string;
    },
    options?: { skipFocusPromptCheck?: boolean },
  ): Promise<BridgeBatchOperationResult> => {
    await expireDeferredIfStale();

    const initialBackupBlocked = checkBackupNotInFlight(request.batchId);
    if (initialBackupBlocked) {
      return initialBackupBlocked;
    }

    const initialFocusLock = deps.checkFocusLockGate?.();
    if (initialFocusLock && initialFocusLock.allowed === false) {
      return {
        ok: false,
        batchId: request.batchId,
        errorCode: 'FOCUS_LOCK_ACTIVE',
        errorMessage:
          initialFocusLock.reason
          ?? '当前处于严格专注锁定期间，已暂停外部常规写入',
      };
    }

    if (deps.hasActiveInternalAgentRun?.()) {
      return {
        ok: false,
        batchId: request.batchId,
        errorCode: 'LEASE_BUSY',
        errorMessage: '内置 AI 助手正在处理对话，请稍后再试',
      };
    }

    if (
      acquiringWriteLease
      || leaseState.mode === 'active_write_lease'
      || leaseState.mode === 'rolling_back'
      || (leaseState.mode === 'deferred_focus_active' && !options?.skipFocusPromptCheck)
    ) {
      return {
        ok: false,
        batchId: request.batchId,
        errorCode: 'LEASE_BUSY',
        errorMessage: '已有其他外部智能体持有写租约或正在恢复中，请稍后重试',
      };
    }

    const cleanSlate = await checkCleanSlate();
    if (!cleanSlate.ok) {
      return {
        ok: false,
        batchId: request.batchId,
        errorCode: 'DIRTY_RENDERER_STATE',
        errorMessage: `界面存在未保存草稿（${cleanSlate.dirtySourceIds.join('、')}），已拒绝外部写入接管`,
      };
    }

    if (
      options?.skipFocusPromptCheck
      && (leaseState.mode !== 'deferred_focus_active' || pendingDeferred?.batchId !== request.batchId)
    ) {
      return {
        ok: false,
        batchId: request.batchId,
        errorCode: 'DEFERRED_WRITE_CANCELLED',
        errorMessage: '专注期延后写入请求已被暂缓或取消',
      };
    }

    const focusPolicy = deps.getFocusDeferralPolicy?.() ?? deps.focusDeferralPolicy ?? 'auto';
    const requiresFocusPrompt = focusPolicy === 'prompt' || focusPolicy === 'confirm';
    const focusStatus = deps.getFocusSnapshot?.()?.status ?? 'idle';
    if (
      !options?.skipFocusPromptCheck
      && requiresFocusPrompt
      && (focusStatus === 'running' || focusStatus === 'paused')
    ) {
      const startedIso = now();
      const deferredDeadline = watchdogNowMs() + idleTtlMs;
      const parsedStartedWallMs = Date.parse(startedIso);
      const deferredExpiresWallMs =
        (Number.isFinite(parsedStartedWallMs) ? parsedStartedWallMs : Date.now()) + idleTtlMs;
      pendingDeferred = {
        batchId: request.batchId,
        clientId: request.clientId,
        scope: request.scope,
        summary: request.summary,
      };
      activeScope = request.scope;
      leaseState = {
        ...leaseState,
        mode: 'deferred_focus_active',
        leaseId: null,
        batchId: request.batchId,
        clientId: request.clientId,
        clientDisplayName: resolveClientDisplayName(String(request.clientId)),
        currentActionSummary: request.summary,
        startedAt: startedIso,
        lastHeartbeatAt: startedIso,
        expiresAt: new Date(deferredExpiresWallMs).toISOString(),
        lastError: null,
      };
      emitLeaseChanged();
      scheduleDeferredTimeout(request.batchId, deferredDeadline);
      return {
        ok: false,
        batchId: request.batchId,
        errorCode: 'DEFERRED_FOCUS_CONFIRMATION_REQUIRED',
        errorMessage: '当前正在专注计时，等待用户确认是否放行外部写入（专注完成事件将延后入库）',
      };
    }

    // SHELL-2: 在 captureSnapshot 开始前同步锁住人工编辑与专注落盘，消除快照窗口 TOCTOU 竞态。
    acquiringWriteLease = true;
    let activatedLease = false;
    let snapshotCaptured = false;
    try {
      const postLockBackupBlocked = checkBackupNotInFlight(request.batchId);
      if (postLockBackupBlocked) {
        return postLockBackupBlocked;
      }

      const postLockFocusGate = deps.checkFocusLockGate?.();
      if (postLockFocusGate && postLockFocusGate.allowed === false) {
        return {
          ok: false,
          batchId: request.batchId,
          errorCode: 'FOCUS_LOCK_ACTIVE',
          errorMessage:
            postLockFocusGate.reason
            ?? '当前处于严格专注锁定期间，已暂停外部常规写入',
        };
      }

      if (deps.hasActiveInternalAgentRun?.()) {
        return {
          ok: false,
          batchId: request.batchId,
          errorCode: 'LEASE_BUSY',
          errorMessage: '内置 AI 助手正在处理对话，请稍后再试',
        };
      }

      if (dirtySourceIds.length > 0) {
        return {
          ok: false,
          batchId: request.batchId,
          errorCode: 'DIRTY_RENDERER_STATE',
          errorMessage: `界面存在未保存草稿（${dirtySourceIds.join('、')}），已拒绝外部写入接管`,
        };
      }

      const startedIso = now();
      const snapshotResult = await deps.snapshotService.captureSnapshot({
        batchId: request.batchId,
        clientId: String(request.clientId),
        capturedAt: startedIso,
      });
      snapshotCaptured = true;

      if (dirtySourceIds.length > 0) {
        await deps.snapshotService.deleteSnapshot?.(request.batchId).catch(() => undefined);
        snapshotCaptured = false;
        return {
          ok: false,
          batchId: request.batchId,
          errorCode: 'DIRTY_RENDERER_STATE',
          errorMessage: `快照采集期间界面出现未保存草稿（${dirtySourceIds.join('、')}），已中止外部写入接管`,
        };
      }

      const beginRes: BatchOperationOutcome = await deps.batchUndoManager.beginBatch({
        batchId: request.batchId,
        clientId: request.clientId,
        scope: request.scope,
        summary: request.summary,
        startedAt: startedIso,
        snapshotResult,
      });
      if (!beginRes.ok) {
        await deps.snapshotService.deleteSnapshot?.(request.batchId).catch(() => undefined);
        snapshotCaptured = false;
        return beginRes;
      }

      if (dirtySourceIds.length > 0) {
        await deps.auditStore
          .markBatchStatus(request.batchId, 'rolled_back', {
            undoneAt: now(),
            undoAvailable: false,
          })
          .catch(() => undefined);
        await deps.snapshotService.deleteSnapshot?.(request.batchId).catch(() => undefined);
        snapshotCaptured = false;
        return {
          ok: false,
          batchId: request.batchId,
          errorCode: 'DIRTY_RENDERER_STATE',
          errorMessage: `批次建档期间界面出现未保存草稿（${dirtySourceIds.join('、')}），已中止外部写入接管`,
        };
      }

      const leaseId = createId();
      clearDeferredTimer();
      pendingDeferred = null;
      activeScope = request.scope;
      leaseState = {
        ...leaseState,
        mode: 'active_write_lease',
        leaseId,
        batchId: request.batchId,
        clientId: request.clientId,
        clientDisplayName: resolveClientDisplayName(String(request.clientId)),
        currentActionSummary: request.summary,
        startedAt: startedIso,
        lastHeartbeatAt: startedIso,
        expiresAt: null,
        lastError: null,
      };
      scheduleWatchdogs(leaseId, request.batchId);
      leaseState = {
        ...leaseState,
        expiresAt: computeActiveExpiresAtIso(),
      };
      activatedLease = true;
      emitLeaseChanged();
      deps.onHubUpdated?.();

      return {
        ok: true,
        batchId: request.batchId,
        record: beginRes.record,
      };
    } finally {
      if (!activatedLease && snapshotCaptured) {
        await deps.snapshotService.deleteSnapshot?.(request.batchId).catch(() => undefined);
      }
      acquiringWriteLease = false;
      if (
        !activatedLease
        && leaseState.mode === 'idle'
        && deps.focusDeferralTray.getPendingCount() > 0
        && !checkBackupNotInFlight(request.batchId)
      ) {
        await flushTraySafely();
      }
    }
  };

  const beginBatch = (
    request: BridgeBeginBatchRequest,
  ): Promise<BridgeBatchOperationResult> =>
    serializeTransition(async () => {
      if (request.scope === 'read') {
        return {
          ok: false,
          batchId: '',
          errorCode: 'SCOPE_INSUFFICIENT',
          errorMessage: 'read 作用域不允许开启写批处理租约',
        };
      }
      const batchId = createId();
      return acquireWriteLeaseInternal({
        batchId,
        clientId: request.clientId,
        scope: request.scope,
        summary: resolveSafeNonEmptyString(request.summary) ?? '外部智能体协同写入',
      });
    });

  const isActiveWriteLeaseExpiredNow = (): boolean => {
    if (leaseState.mode !== 'active_write_lease') {
      return false;
    }
    const currentMs = watchdogNowMs();
    if (heartbeatDeadlineMs !== null && currentMs >= heartbeatDeadlineMs) {
      return true;
    }
    if (idleDeadlineMs !== null && currentMs >= idleDeadlineMs) {
      return true;
    }
    return false;
  };

  const commitBatchInternal = async (
    batchId: string,
    options?: { clientId?: ExternalClientId | string; skipExpiryCheck?: boolean },
  ): Promise<BridgeBatchOperationResult> => {
    if (leaseState.mode !== 'active_write_lease' || leaseState.batchId !== batchId) {
      return {
        ok: false,
        batchId,
        errorCode: 'LEASE_NOT_ACTIVE',
        errorMessage: `当前没有与批次 ${batchId} 匹配的活跃写租约`,
      };
    }
    if (
      options?.clientId
      && options.clientId !== 'master'
      && leaseState.clientId
      && leaseState.clientId !== options.clientId
    ) {
      return {
        ok: false,
        batchId,
        errorCode: 'CLIENT_MISMATCH',
        errorMessage: `客户端「${options.clientId}」无权提交由「${leaseState.clientId}」开启的写入批次`,
      };
    }
    if (!options?.skipExpiryCheck && isActiveWriteLeaseExpiredNow()) {
      await rollbackActiveLeaseInternal('租约已超时，无法提交，已自动收回并回滚未提交变更');
      return {
        ok: false,
        batchId,
        errorCode: 'LEASE_NOT_ACTIVE',
        errorMessage: `批次 ${batchId} 持有的写租约已超时并自动回滚`,
      };
    }

    clearWatchdogs();
    const flushedDeferredFocusItems: FocusDeferralItem[] = [];
    try {
      const existingRecord = await deps.batchUndoManager.getBatch(batchId);
      const hasMutations = !existingRecord || existingRecord.entries.length > 0;
      // 0 变更空批次跳过冗余的全量 DB/FTS5/日记镜像重刷，加快租约释放。
      if (hasMutations) {
        await runPostBatchReconciliation(existingRecord);
      }
      // SHELL-3: 先排空租约期延后的专注完成记录，再计算批后水印并登记待保留项，
      // 避免批后水印立即漂移导致界面一键撤销报 POST_BATCH_CONFLICT，且撤销时无损保留该专注记录。
      await drainDeferredFocusTrayIntoList(flushedDeferredFocusItems);
      const commitRes = await deps.batchUndoManager.commitBatch(
        batchId,
        flushedDeferredFocusItems.length > 0
          ? { flushedDeferredFocusItems }
          : undefined,
      );
      if (!commitRes.ok) {
        const failMsg = redactErrorText(commitRes.errorMessage ?? '批次提交失败');
        const rollbackRes = await rollbackActiveLeaseInternal(
          `批次提交失败，已自动恢复：${failMsg}`,
        ).catch((): ForceAbortResult => {
          resetToIdle(failMsg);
          return { ok: false, restored: false, batchId, errorMessage: failMsg };
        });
        if (rollbackRes.restored === true && flushedDeferredFocusItems.length > 0) {
          for (const item of flushedDeferredFocusItems) {
            deps.focusDeferralTray.enqueueFocusCompletion(item.focusLog, item.summary);
          }
          await flushTraySafely();
        }
        deps.onHubUpdated?.();
        return {
          ok: false,
          batchId,
          errorCode: commitRes.errorCode ?? 'COMMIT_FAILED',
          errorMessage: failMsg,
        };
      }
      if (deps.focusDeferralTray.getPendingCount() > 0) {
        const prevCount = flushedDeferredFocusItems.length;
        await drainDeferredFocusTrayIntoList(flushedDeferredFocusItems);
        if (
          flushedDeferredFocusItems.length > prevCount
          && deps.snapshotService.recordPostBatchWatermark
        ) {
          await deps.snapshotService.recordPostBatchWatermark(batchId, {
            flushedDeferredFocusItems,
          });
        }
      }
      resetToIdle(null);
      await flushTraySafely();
      if (commitRes.ok && (hasMutations || flushedDeferredFocusItems.length > 0)) {
        try {
          await deps.broadcastAllRefresh?.();
        } catch (refreshError) {
          console.warn('[LeaseManager] broadcastAllRefresh failed after batch commit:', refreshError);
        }
      }
      deps.onHubUpdated?.();
      return commitRes;
    } catch (error) {
      const message = redactErrorText(error instanceof Error ? error.message : String(error));
      const rollbackRes = await rollbackActiveLeaseInternal(
        `批次提交校准失败，已自动恢复：${message}`,
      ).catch((): ForceAbortResult => {
        resetToIdle(message);
        return { ok: false, restored: false, batchId, errorMessage: message };
      });
      if (rollbackRes.restored === true && flushedDeferredFocusItems.length > 0) {
        for (const item of flushedDeferredFocusItems) {
          deps.focusDeferralTray.enqueueFocusCompletion(item.focusLog, item.summary);
        }
        await flushTraySafely();
      }
      deps.onHubUpdated?.();
      return {
        ok: false,
        batchId,
        errorCode: 'COMMIT_FAILED',
        errorMessage: `批次提交失败：${message}`,
      };
    }
  };

  const commitBatch = (
    batchId: string,
    options?: { clientId?: ExternalClientId | string },
  ): Promise<BridgeBatchOperationResult> =>
    serializeTransition(() => commitBatchInternal(batchId, options));

  const undoBatch = (
    batchId: string,
    options?: BridgeUndoBatchOptions,
  ): Promise<BridgeBatchOperationResult> =>
    serializeTransition(async () => {
      await expireDeferredIfStale();
      if (options?.scope === 'read') {
        return {
          ok: false,
          batchId,
          errorCode: 'SCOPE_INSUFFICIENT',
          errorMessage: '只读作用域不允许撤销写入批次',
        };
      }
      const initialBackupBlocked = checkBackupNotInFlight(batchId);
      if (initialBackupBlocked) {
        return initialBackupBlocked;
      }
      const isAbortingActiveLease =
        leaseState.mode === 'active_write_lease' && leaseState.batchId === batchId;
      // CTR-01: 专注锁定（含严格离屏与防分心模式）期间禁止通过外部批次撤销整库回滚或绕过锁定设置；
      // 但允许中止并回滚当前已开启且尚未提交的活跃写租约，避免锁定期把活跃租约卡死。
      if (!isAbortingActiveLease) {
        const initialFocusLock =
          deps.checkDestructiveFocusLockGate?.() ?? deps.checkFocusLockGate?.();
        if (initialFocusLock && !initialFocusLock.allowed) {
          return {
            ok: false,
            batchId,
            errorCode: 'FOCUS_LOCKED',
            errorMessage: initialFocusLock.reason ?? '当前处于专注锁定期间，禁止撤销历史写入批次',
          };
        }
      }
      if (deps.hasActiveInternalAgentRun?.()) {
        return {
          ok: false,
          batchId,
          errorCode: 'LEASE_BUSY',
          errorMessage: '内置 AI 助手正在处理对话，请稍后再试',
        };
      }

      const existingRecord = await deps.batchUndoManager.getBatch(batchId);
      if (
        options?.clientId
        && options.clientId !== 'master'
        && existingRecord?.clientId
        && existingRecord.clientId !== options.clientId
      ) {
        return {
          ok: false,
          batchId,
          errorCode: 'CLIENT_MISMATCH',
          errorMessage: `客户端「${options.clientId}」无权撤销由「${existingRecord.clientId}」创建的写入批次`,
        };
      }
      if (options?.scope && existingRecord) {
        const hasR2Mutation =
          existingRecord.entries.some((entry) => entry.riskLevel === 'R2')
          || (existingRecord.entries.length === 0
            && existingRecord.scope === 'write_r2_trusted_snapshot');
        if (hasR2Mutation && options.scope !== 'write_r2_trusted_snapshot') {
          return {
            ok: false,
            batchId,
            errorCode: 'SCOPE_INSUFFICIENT',
            errorMessage: `当前作用域「${options.scope}」不足以撤销包含 R2 高影响变更的批次`,
          };
        }
      }
      if (leaseState.mode === 'active_write_lease' && leaseState.batchId === batchId) {
        const abortRes = await rollbackActiveLeaseInternal('用户撤销当前未提交写批次');
        const record = (await deps.batchUndoManager.getBatch(batchId)) ?? undefined;
        return {
          ok: abortRes.ok,
          batchId,
          record,
          ...(abortRes.ok ? {} : { errorCode: 'ROLLBACK_FAILED', errorMessage: abortRes.errorMessage }),
        };
      }

      if (acquiringWriteLease || leaseState.mode !== 'idle') {
        return {
          ok: false,
          batchId,
          errorCode: 'LEASE_BUSY',
          errorMessage: '当前有正在进行的写入或回滚，请先完成后再撤销历史批次',
        };
      }

      const preRestoreBackupBlocked = checkBackupNotInFlight(batchId);
      if (preRestoreBackupBlocked) {
        return preRestoreBackupBlocked;
      }
      const preRestoreFocusLock =
        deps.checkDestructiveFocusLockGate?.() ?? deps.checkFocusLockGate?.();
      if (preRestoreFocusLock && !preRestoreFocusLock.allowed) {
        return {
          ok: false,
          batchId,
          errorCode: 'FOCUS_LOCKED',
          errorMessage: preRestoreFocusLock.reason ?? '当前处于专注锁定期间，禁止撤销历史写入批次',
        };
      }
      if (deps.hasActiveInternalAgentRun?.()) {
        return {
          ok: false,
          batchId,
          errorCode: 'LEASE_BUSY',
          errorMessage: '内置 AI 助手正在处理对话，请稍后再试',
        };
      }

      const isRecordAlreadyNonUndoable = Boolean(
        existingRecord
        && (!existingRecord.undoAvailable
          || existingRecord.status === 'undone'
          || existingRecord.status === 'rolled_back'),
      );
      if (!options?.force && !isRecordAlreadyNonUndoable && dirtySourceIds.length > 0) {
        const labels = formatDirtySourceLabels(dirtySourceIds);
        return {
          ok: false,
          batchId,
          conflict: true,
          errorCode: 'POST_BATCH_CONFLICT',
          errorMessage: `检测到「${labels}」存在尚未保存的本地修改，继续撤销将覆盖这些未保存草稿并恢复到该批次执行前的状态。`,
        };
      }

      // 历史批次撤销期间切入 rolling_back 保护窗，防止 SQLite 文件替换瞬间发生并发本地写入或只读冲突。
      leaseState = {
        ...leaseState,
        mode: 'rolling_back',
        batchId,
        currentActionSummary: '正在整批撤销并还原历史快照',
      };
      emitLeaseChanged();

      try {
        const drained = await waitForActiveReadsToDrain();
        if (!drained) {
          console.warn('[LeaseManager] Active read drain timed out before undo:', batchId);
        }
        const undoRes = options
          ? await deps.batchUndoManager.undoBatch(batchId, options)
          : await deps.batchUndoManager.undoBatch(batchId);
        const dbRestored = undoRes.ok || undoRes.errorCode === 'JOURNAL_RECONCILE_FAILED';
        if (dbRestored) {
          const preservedItems = undoRes.preservedDeferredFocusItems ?? [];
          if (preservedItems.length > 0) {
            for (const item of preservedItems) {
              deps.focusDeferralTray.enqueueFocusCompletion(item.focusLog, item.summary);
            }
            await flushTraySafely();
            const latestDb = deps.getDBData?.();
            if (latestDb) {
              resolveFtsRepo()?.syncRecordsFromSnapshot(latestDb);
            }
          }
          try {
            await deps.broadcastAllRefresh?.({
              forceNotesReload: true,
              forceJournalReload: true,
              reason: 'external-undo',
            });
          } catch (refreshError) {
            console.warn('[LeaseManager] broadcastAllRefresh failed after undo:', refreshError);
          }
        }
        resetToIdle(
          undoRes.ok
            ? null
            : (undoRes.errorMessage ? redactErrorText(undoRes.errorMessage) : null),
        );
        await flushTraySafely();
        if (dbRestored) {
          deps.onHubUpdated?.();
        }
        const { preservedDeferredFocusItems: _ignoredPreserved, ...publicUndoRes } = undoRes;
        return publicUndoRes.errorMessage
          ? { ...publicUndoRes, errorMessage: redactErrorText(publicUndoRes.errorMessage) }
          : publicUndoRes;
      } catch (error) {
        const message = redactErrorText(error instanceof Error ? error.message : String(error));
        resetToIdle(message);
        await flushTraySafely();
        deps.onHubUpdated?.();
        return {
          ok: false,
          batchId,
          errorCode: 'UNDO_FAILED',
          errorMessage: message,
        };
      }
    });

  const approveDeferredWrite = (options?: {
    clientId?: string;
  }): Promise<BridgeBatchOperationResult> =>
    serializeTransition(async () => {
      if (await expireDeferredIfStale()) {
        return {
          ok: false,
          batchId: '',
          errorCode: 'DEFERRED_WRITE_EXPIRED',
          errorMessage: '专注期外部写入等待确认已过期，请重新发起写入请求',
        };
      }
      if (leaseState.mode !== 'deferred_focus_active' || !pendingDeferred) {
        return {
          ok: false,
          batchId: '',
          errorCode: 'NO_DEFERRED_WRITE_PENDING',
          errorMessage: '当前没有等待专注延后放行的外部写入请求',
        };
      }

      if (options?.clientId && options.clientId !== pendingDeferred.clientId) {
        return {
          ok: false,
          batchId: pendingDeferred.batchId,
          errorCode: 'CLIENT_MISMATCH',
          errorMessage: '请求放行的客户端与当前挂起请求不匹配',
        };
      }

      const req = pendingDeferred;
      try {
        const acquired = await acquireWriteLeaseInternal(req, { skipFocusPromptCheck: true });
        if (!acquired.ok && leaseState.mode === 'deferred_focus_active') {
          resetToIdle(acquired.errorMessage ?? null);
          if (!checkBackupNotInFlight(req.batchId)) {
            await flushTraySafely();
          }
        }
        return acquired;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (leaseState.mode === 'deferred_focus_active') {
          resetToIdle(message);
          if (!checkBackupNotInFlight(req.batchId)) {
            await flushTraySafely();
          }
        }
        throw error;
      }
    });

  const rejectDeferredWrite = (): Promise<ExternalAgentLeaseState> =>
    serializeTransition(async () => {
      if (leaseState.mode === 'deferred_focus_active') {
        resetToIdle('用户暂缓了本次专注期外部写入');
        deps.onHubUpdated?.();
      }
      return snapshotLeaseState();
    });

  const heartbeat = (batchIdOrLeaseId?: string): boolean => {
    if (leaseState.mode !== 'active_write_lease') {
      return false;
    }
    if (
      batchIdOrLeaseId
      && batchIdOrLeaseId !== leaseState.batchId
      && batchIdOrLeaseId !== leaseState.leaseId
    ) {
      return false;
    }
    if (isActiveWriteLeaseExpiredNow()) {
      return false;
    }
    const nowIso = now();
    if (leaseState.leaseId && leaseState.batchId) {
      // FOC-10: 心跳仅续期 heartbeatTimer，绝不重置 idleTimer，防止空心跳无限霸占写租约。
      scheduleHeartbeatWatchdog(leaseState.leaseId, leaseState.batchId);
    }
    leaseState = {
      ...leaseState,
      lastHeartbeatAt: nowIso,
      expiresAt: computeActiveExpiresAtIso(),
    };
    emitLeaseChanged();
    return true;
  };

  const forceAbortAndRestore = (reason = '用户一键强制收回并还原'): Promise<ForceAbortResult> =>
    serializeTransition(() => rollbackActiveLeaseInternal(reason));

  const recordAuditSafe = async (entry: ExternalAuditEntry): Promise<void> => {
    try {
      await deps.auditStore.recordAuditEntry(entry);
    } catch {
      // Never block tool response on audit write error
    }
  };

  const VALID_EXPORT_TEMPLATES = new Set<string>(['daily', 'weekly', 'monthly', 'range']);
  const EXPORT_TEMPLATE_PREFIX: Record<SummaryExportTemplate, string> = {
    daily: '每日总结',
    weekly: '每周总结',
    monthly: '每月总结',
    range: '区间总结',
  };
  const FORBIDDEN_EXPORT_PATH_KEYS = new Set<string>([
    'outputpath',
    'output_path',
    'dirpath',
    'dir_path',
    'filepath',
    'file_path',
    'savepath',
    'save_path',
    'exportpath',
    'export_path',
    'targetdir',
    'target_dir',
    'targetpath',
    'target_path',
    'outputdir',
    'output_dir',
    'dir',
    'directory',
    'folder',
    'path',
  ]);

  const extractExportAuditMeta = (
    args: Record<string, unknown>,
    outcome?: AgentToolExecutionOutcome,
  ): ExternalAuditEntry['meta'] | undefined => {
    const meta: NonNullable<ExternalAuditEntry['meta']> = {};
    const rawTemplate = typeof args.template === 'string' ? args.template.trim() : '';
    if (VALID_EXPORT_TEMPLATES.has(rawTemplate)) {
      meta.template = rawTemplate as SummaryExportTemplate;
    }

    if (outcome?.kind === 'ok' && outcome.data && typeof outcome.data === 'object' && !Array.isArray(outcome.data)) {
      const data = outcome.data as Record<string, unknown>;
      const win =
        data.window && typeof data.window === 'object' && !Array.isArray(data.window)
          ? (data.window as Record<string, unknown>)
          : null;
      const art =
        data.artifact && typeof data.artifact === 'object' && !Array.isArray(data.artifact)
          ? (data.artifact as Record<string, unknown>)
          : null;

      const winTemplate = typeof win?.template === 'string' ? win.template : typeof art?.template === 'string' ? art.template : '';
      if (VALID_EXPORT_TEMPLATES.has(winTemplate)) {
        meta.template = winTemplate as SummaryExportTemplate;
      }
      if (typeof art?.rangeLabel === 'string' && art.rangeLabel.trim()) {
        meta.dateRange = art.rangeLabel.trim();
      } else if (typeof win?.startDate === 'string' && typeof win?.endDate === 'string') {
        meta.dateRange = win.startDate === win.endDate ? win.startDate : `${win.startDate} ~ ${win.endDate}`;
      }
      if (typeof data.resolvedOutputPath === 'string' && data.resolvedOutputPath.trim()) {
        meta.resolvedOutputPath = data.resolvedOutputPath.trim();
      } else if (typeof art?.filePath === 'string' && art.filePath.trim()) {
        meta.resolvedOutputPath = art.filePath.trim();
      }
      if (typeof data.byteSize === 'number' && Number.isFinite(data.byteSize)) {
        meta.byteSize = data.byteSize;
      } else if (typeof art?.byteSize === 'number' && Number.isFinite(art.byteSize)) {
        meta.byteSize = art.byteSize;
      }
      if (typeof data.sha256 === 'string' && data.sha256.trim()) {
        meta.sha256 = data.sha256.trim();
      }
      if (typeof data.degraded === 'boolean') {
        meta.degraded = data.degraded;
      }
    }

    if (!meta.dateRange) {
      if (typeof args.date === 'string' && args.date.trim()) {
        meta.dateRange = args.date.trim();
      } else if (typeof args.startDate === 'string' && typeof args.endDate === 'string') {
        meta.dateRange = `${args.startDate.trim()} ~ ${args.endDate.trim()}`;
      }
    }

    return Object.keys(meta).length > 0 ? meta : undefined;
  };

  const executeExportToolInternal = async (
    request: BridgeExecuteToolRequest,
    startMs: number,
  ): Promise<BridgeExecuteToolResponse> => {
    const riskLevel: ExternalRiskLevel = 'R0';

    try {
      assertExportScopeAllowed(request.context.allowExport, request.context.scope);
    } catch (error) {
      const riskErr = error instanceof ExternalRiskError ? error : null;
      const errorCode = riskErr?.code ?? 'EXPORT_SCOPE_REQUIRED';
      const errorMessage =
        riskErr?.message ?? (error instanceof Error ? error.message : String(error));
      await recordAuditSafe({
        id: createId(),
        timestamp: now(),
        clientId: request.context.clientId,
        toolName: request.toolName,
        riskLevel,
        scope: request.context.scope,
        batchId: null,
        outcome: 'blocked',
        summary: errorMessage,
        durationMs: Math.max(0, watchdogNowMs() - startMs),
        errorCode,
      });
      return {
        ok: false,
        toolName: request.toolName,
        riskLevel,
        undoAvailable: false,
        errorCode,
        errorMessage,
      };
    }

    const backupBlocked = checkBackupNotInFlight('');
    if (backupBlocked) {
      const errorMessage = backupBlocked.errorMessage ?? '正在执行备份或恢复操作，请等待完成后再试';
      await recordAuditSafe({
        id: createId(),
        timestamp: now(),
        clientId: request.context.clientId,
        toolName: request.toolName,
        riskLevel,
        scope: request.context.scope,
        batchId: null,
        outcome: 'blocked',
        summary: errorMessage,
        durationMs: Math.max(0, watchdogNowMs() - startMs),
        errorCode: 'LEASE_BUSY',
      });
      return {
        ok: false,
        toolName: request.toolName,
        riskLevel,
        undoAvailable: false,
        errorCode: 'LEASE_BUSY',
        errorMessage,
      };
    }

    if (
      acquiringWriteLease
      || leaseState.mode === 'rolling_back'
      || leaseState.mode === 'active_write_lease'
    ) {
      const errorMessage =
        leaseState.mode === 'rolling_back'
          ? '当前正在执行快照回退还原，请稍后重试总结图导出'
          : '当前已有活跃外部写租约正在执行，请待提交完成后再导出总结图';
      await recordAuditSafe({
        id: createId(),
        timestamp: now(),
        clientId: request.context.clientId,
        toolName: request.toolName,
        riskLevel,
        scope: request.context.scope,
        batchId: null,
        outcome: 'blocked',
        summary: errorMessage,
        durationMs: Math.max(0, watchdogNowMs() - startMs),
        errorCode: 'LEASE_BUSY',
      });
      return {
        ok: false,
        toolName: request.toolName,
        riskLevel,
        undoAvailable: false,
        errorCode: 'LEASE_BUSY',
        errorMessage,
      };
    }

    if (request.context.dryRun === true) {
      const forbiddenKeys = Object.keys(request.args).filter((key) => {
        if (request.args[key] === undefined) return false;
        const lower = key.trim().toLowerCase();
        return (
          FORBIDDEN_EXPORT_PATH_KEYS.has(lower)
          || lower.endsWith('path')
          || lower.endsWith('dir')
          || lower.endsWith('folder')
        );
      });
      if (forbiddenKeys.length > 0) {
        const errorMessage = `严禁传入自定义导出路径参数（${forbiddenKeys.join('、')}）`;
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel,
          scope: request.context.scope,
          batchId: null,
          outcome: 'blocked',
          summary: errorMessage,
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          errorCode: 'invalid_args',
        });
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'invalid_args',
          errorMessage,
        };
      }

      const rawTemplate = typeof request.args.template === 'string' ? request.args.template.trim() : '';
      if (!VALID_EXPORT_TEMPLATES.has(rawTemplate)) {
        const errorMessage = 'summary.export_image template 必须为 daily / weekly / monthly / range 之一';
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel,
          scope: request.context.scope,
          batchId: null,
          outcome: 'blocked',
          summary: errorMessage,
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          errorCode: 'invalid_args',
        });
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'invalid_args',
          errorMessage,
        };
      }
      const template = rawTemplate as SummaryExportTemplate;
      const merged = mergeSettings(deps.getDBData?.()?.settings);
      const safeNowIso = resolveSafeNowIso(request.context.nowIso, now);
      const window = resolveSummaryExportWindow({
        template,
        date: typeof request.args.date === 'string' ? request.args.date : undefined,
        startDate: typeof request.args.startDate === 'string' ? request.args.startDate : undefined,
        endDate: typeof request.args.endDate === 'string' ? request.args.endDate : undefined,
        now: safeNowIso,
        dayStartHour: merged.schedule.dayStartHour,
        startOfWeek: merged.schedule.startOfWeek,
      });

      if (!window.allowed) {
        const errorMessage = window.warningMessage || '当前时间范围暂不支持直接导出该模板总结图';
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel,
          scope: request.context.scope,
          batchId: null,
          outcome: 'blocked',
          summary: errorMessage,
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          errorCode: 'invalid_args',
        });
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'invalid_args',
          errorMessage,
        };
      }

      const rawExportPath =
        typeof merged.general.exportPath === 'string' ? merged.general.exportPath.trim() : '';
      const dirValidation = rawExportPath
        ? await validateExportDirectory(rawExportPath, {
            userDataDir: deps.getUserDataDir?.(),
            checkWritable: false,
          })
        : { ok: false as const };
      const managedFallbackDir =
        deps.getDefaultManagedExportDir?.()
        ?? path.join(os.homedir(), 'Documents', APP_BRAND_NAME, 'Exports');
      const targetDir = dirValidation.ok ? dirValidation.normalizedDir : managedFallbackDir;
      const rawPrefix =
        typeof request.args.fileNamePrefix === 'string' && request.args.fileNamePrefix.trim()
          ? request.args.fileNamePrefix.trim()
          : EXPORT_TEMPLATE_PREFIX[template];
      const expectedFileName = `${sanitizeExportFileName(`${rawPrefix}_${window.fileNameToken || window.startDate}.png`).name}.png`;
      const expectedOutputPath = path.join(targetDir, expectedFileName);
      const dateRange =
        window.startDate === window.endDate
          ? window.startDate
          : `${window.startDate} ~ ${window.endDate}`;

      const dryRunSummary: DryRunDiffSummary = {
        dryRun: true,
        toolName: request.toolName,
        riskLevel,
        willRequireLease: false,
        affectedCollections: [],
        affectedPaths: [expectedOutputPath],
        summary: `预演导出 ${EXPORT_TEMPLATE_PREFIX[template]}（${dateRange}）至 ${expectedOutputPath}（不写入磁盘、不申请写租约）`,
        diffs: [],
      };
      await recordAuditSafe({
        id: createId(),
        timestamp: now(),
        clientId: request.context.clientId,
        toolName: request.toolName,
        riskLevel,
        scope: request.context.scope,
        batchId: null,
        outcome: 'dry_run',
        summary: dryRunSummary.summary,
        durationMs: Math.max(0, watchdogNowMs() - startMs),
        meta: {
          template,
          dateRange,
          resolvedOutputPath: expectedOutputPath,
        },
      });
      return {
        ok: true,
        toolName: request.toolName,
        riskLevel,
        dryRunSummary,
        undoAvailable: false,
      };
    }

    // 专属 export 通道：不签发独占写租约、不进观战锁、不做全库快照，仅持共享读计数。
    leaseState = {
      ...leaseState,
      readCountActive: leaseState.readCountActive + 1,
    };
    try {
      const safeRequestId = resolveSafeNonEmptyString(request.context.requestId);
      const toolCtx: AgentToolContext = {
        runId: safeRequestId ?? createId(),
        sessionId: `external:${request.context.clientId}`,
        nowIso: resolveSafeNowIso(request.context.nowIso, now),
        userInput: request.toolName,
        activeViewContext: request.context.activeViewContext,
        externalClientId: String(request.context.clientId),
      };
      const outcome = await deps.executeToolCall(
        {
          id: safeRequestId ?? createId(),
          name: request.toolName,
          args: request.args,
        },
        toolCtx,
      );
      const ok = outcome.kind === 'ok';
      const auditMeta = extractExportAuditMeta(request.args, outcome);
      const errorCode = ok
        ? undefined
        : outcome.kind === 'blocked'
          ? outcome.code
          : 'TOOL_FAILED';
      const summary = ok
        ? outcome.summary
        : outcome.kind === 'blocked'
          ? outcome.message
          : '总结图导出失败';
      await recordAuditSafe({
        id: createId(),
        timestamp: now(),
        clientId: request.context.clientId,
        toolName: request.toolName,
        riskLevel,
        scope: request.context.scope,
        batchId: null,
        outcome: ok ? 'ok' : outcome.kind === 'blocked' ? 'blocked' : 'failed',
        summary,
        durationMs: Math.max(0, watchdogNowMs() - startMs),
        ...(errorCode ? { errorCode } : {}),
        ...(auditMeta ? { meta: auditMeta } : {}),
      });
      return {
        ok,
        toolName: request.toolName,
        riskLevel,
        outcome,
        ...(ok && typeof outcome.undoToken === 'string' ? { undoToken: outcome.undoToken } : {}),
        undoAvailable: false,
        ...(ok
          ? {}
          : {
              errorCode,
              errorMessage: summary,
            }),
      };
    } catch (error) {
      const message = redactErrorText(error instanceof Error ? error.message : String(error));
      await recordAuditSafe({
        id: createId(),
        timestamp: now(),
        clientId: request.context.clientId,
        toolName: request.toolName,
        riskLevel,
        scope: request.context.scope,
        batchId: null,
        outcome: 'failed',
        summary: message,
        durationMs: Math.max(0, watchdogNowMs() - startMs),
        errorCode: 'TOOL_EXCEPTION',
      });
      return {
        ok: false,
        toolName: request.toolName,
        riskLevel,
        undoAvailable: false,
        errorCode: 'TOOL_EXCEPTION',
        errorMessage: message,
      };
    } finally {
      leaseState = {
        ...leaseState,
        readCountActive: Math.max(0, leaseState.readCountActive - 1),
      };
      notifyReadCountUpdated();
    }
  };

  const executeTool = async (
    request: BridgeExecuteToolRequest,
  ): Promise<BridgeExecuteToolResponse> => {
    const startMs = watchdogNowMs();
    const meta = deps.getToolMeta?.(request.toolName);
    const access = classifyExternalToolAccess({
      toolName: request.toolName,
      args: request.args,
      readOnly: meta?.readOnly,
      riskTier: meta?.riskTier,
      overwritesExisting: meta?.overwritesExisting,
      targetCount: inferExternalTargetCount(request.args, meta?.targetCount),
    });
    const riskLevel: ExternalRiskLevel = access.riskLevel;

    if (isInternalOnlyToolName(request.toolName) || meta?.internalOnly === true) {
      const errorMessage = `工具 ${request.toolName} 仅限内置 AI 助手内部使用，不对外部智能体开放`;
      await recordAuditSafe({
        id: createId(),
        timestamp: now(),
        clientId: request.context.clientId,
        toolName: request.toolName,
        riskLevel,
        scope: request.context.scope,
        batchId: request.context.batchId ?? null,
        outcome: 'blocked',
        summary: errorMessage,
        durationMs: Math.max(0, watchdogNowMs() - startMs),
        errorCode: 'TOOL_FORBIDDEN',
      });
      return {
        ok: false,
        toolName: request.toolName,
        riskLevel,
        undoAvailable: false,
        errorCode: 'TOOL_FORBIDDEN',
        errorMessage,
      };
    }

    if (!isToolAllowedByGroups(request.toolName, request.context.allowedGroups)) {
      const errorMessage = `客户端 ${request.context.clientId} 未获授权访问工具 ${request.toolName}`;
      await recordAuditSafe({
        id: createId(),
        timestamp: now(),
        clientId: request.context.clientId,
        toolName: request.toolName,
        riskLevel,
        scope: request.context.scope,
        batchId: request.context.batchId ?? null,
        outcome: 'blocked',
        summary: errorMessage,
        durationMs: Math.max(0, watchdogNowMs() - startMs),
        errorCode: 'GROUP_FORBIDDEN',
      });
      return {
        ok: false,
        toolName: request.toolName,
        riskLevel,
        undoAvailable: false,
        errorCode: 'GROUP_FORBIDDEN',
        errorMessage,
      };
    }

    if (request.context.group && !matchToolDomainGroup(request.toolName, request.context.group)) {
      const errorMessage = `工具 ${request.toolName} 不在允许的领域分组（${request.context.group}）内`;
      await recordAuditSafe({
        id: createId(),
        timestamp: now(),
        clientId: request.context.clientId,
        toolName: request.toolName,
        riskLevel,
        scope: request.context.scope,
        batchId: request.context.batchId ?? null,
        outcome: 'blocked',
        summary: errorMessage,
        durationMs: Math.max(0, watchdogNowMs() - startMs),
        errorCode: 'GROUP_FORBIDDEN',
      });
      return {
        ok: false,
        toolName: request.toolName,
        riskLevel,
        undoAvailable: false,
        errorCode: 'GROUP_FORBIDDEN',
        errorMessage,
      };
    }

    if (access.requiresExportScope) {
      return executeExportToolInternal(request, startMs);
    }

    if (
      riskLevel === 'R3'
      || request.context.dryRun !== true
      || (request.context.scope === 'read' && (riskLevel === 'R1' || riskLevel === 'R2'))
    ) {
      try {
        assertScopeAllowsExecution(riskLevel, request.context.scope);
      } catch (error) {
        const riskErr = error instanceof ExternalRiskError ? error : null;
        const errorCode = riskErr?.code ?? 'SCOPE_INSUFFICIENT';
        const errorMessage = riskErr?.message ?? (error instanceof Error ? error.message : String(error));
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel,
          scope: request.context.scope,
          batchId: request.context.batchId ?? null,
          outcome: 'blocked',
          summary: errorMessage,
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          errorCode,
        });
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          undoAvailable: false,
          errorCode,
          errorMessage,
        };
      }
    }

    if (request.context.dryRun === true) {
      const backupBlocked = checkBackupNotInFlight(request.context.batchId ?? '');
      if (backupBlocked) {
        const errorMessage = backupBlocked.errorMessage ?? '正在执行备份或恢复操作，请等待完成后再试';
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel,
          scope: request.context.scope,
          batchId: request.context.batchId ?? null,
          outcome: 'blocked',
          summary: errorMessage,
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          errorCode: 'LEASE_BUSY',
        });
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'LEASE_BUSY',
          errorMessage,
        };
      }
      if (leaseState.mode === 'rolling_back') {
        const errorMessage = '当前正在执行快照回退还原，请稍后重试 Dry-Run 预演';
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel,
          scope: request.context.scope,
          batchId: request.context.batchId ?? null,
          outcome: 'blocked',
          summary: errorMessage,
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          errorCode: 'LEASE_BUSY',
        });
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'LEASE_BUSY',
          errorMessage,
        };
      }
      if (!deps.executeDryRun) {
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'DRY_RUN_UNAVAILABLE',
          errorMessage: '当前桥接实例未配置 Dry-Run 沙箱预演器',
        };
      }
      leaseState = {
        ...leaseState,
        readCountActive: leaseState.readCountActive + 1,
      };
      let dryRunSummary: DryRunDiffSummary;
      try {
        dryRunSummary = await deps.executeDryRun(request);
      } catch (error) {
        const isBlocked = error instanceof DryRunBlockedError;
        const errorCode = isBlocked ? error.code : 'DRY_RUN_FAILED';
        const errorMessage = error instanceof Error ? error.message : String(error);
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel: isBlocked ? error.riskLevel : riskLevel,
          scope: request.context.scope,
          batchId: request.context.batchId ?? null,
          outcome: isBlocked ? 'blocked' : 'failed',
          summary: errorMessage,
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          errorCode,
        });
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel: isBlocked ? error.riskLevel : riskLevel,
          ...(isBlocked ? { outcome: error.outcome } : {}),
          undoAvailable: false,
          errorCode,
          errorMessage,
        };
      } finally {
        leaseState = {
          ...leaseState,
          readCountActive: Math.max(0, leaseState.readCountActive - 1),
        };
        notifyReadCountUpdated();
      }
      await recordAuditSafe({
        id: createId(),
        timestamp: now(),
        clientId: request.context.clientId,
        toolName: request.toolName,
        riskLevel,
        scope: request.context.scope,
        batchId: request.context.batchId ?? null,
        outcome: 'dry_run',
        summary: dryRunSummary.summary,
        durationMs: Math.max(0, watchdogNowMs() - startMs),
      });
      return {
        ok: true,
        toolName: request.toolName,
        riskLevel,
        dryRunSummary,
        undoAvailable: false,
      };
    }

    // R0 只读调用：常规无锁直通；但回退还原快照期间拒绝并发读，避免命中主库切换或笔记目录重建窗口。
    if (riskLevel === 'R0') {
      if (leaseState.mode === 'rolling_back') {
        const errorMessage = '当前正在执行快照回退还原，请稍后重试只读查询';
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel,
          scope: request.context.scope,
          outcome: 'blocked',
          summary: errorMessage,
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          errorCode: 'LEASE_BUSY',
        });
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'LEASE_BUSY',
          errorMessage,
        };
      }
      leaseState = {
        ...leaseState,
        readCountActive: leaseState.readCountActive + 1,
      };
      try {
        const safeRequestId = resolveSafeNonEmptyString(request.context.requestId);
        const toolCtx: AgentToolContext = {
          runId: safeRequestId ?? createId(),
          sessionId: `external:${request.context.clientId}`,
          nowIso: resolveSafeNowIso(request.context.nowIso, now),
          userInput: request.toolName,
          activeViewContext: request.context.activeViewContext,
          externalClientId: String(request.context.clientId),
        };
        const outcome = await deps.executeToolCall(
          {
            id: safeRequestId ?? createId(),
            name: request.toolName,
            args: request.args,
          },
          toolCtx,
        );
        const ok = outcome.kind === 'ok';
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel,
          scope: request.context.scope,
          outcome: ok ? 'ok' : 'failed',
          summary: ok ? outcome.summary : (outcome.kind === 'blocked' ? outcome.message : '只读执行失败'),
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          ...(ok ? {} : { errorCode: outcome.kind === 'blocked' ? outcome.code : 'TOOL_FAILED' }),
        });
        return {
          ok,
          toolName: request.toolName,
          riskLevel,
          outcome,
          undoAvailable: false,
          ...(ok
            ? {}
            : {
                errorCode: outcome.kind === 'blocked' ? outcome.code : 'TOOL_FAILED',
                errorMessage:
                  outcome.kind === 'blocked' ? outcome.message : '工具需要审批或无法只读完成',
              }),
        };
      } finally {
        leaseState = {
          ...leaseState,
          readCountActive: Math.max(0, leaseState.readCountActive - 1),
        };
        notifyReadCountUpdated();
      }
    }

    // R1 / R2 写入调用：走独占写租约 + 操作前快照 + 批封装
    return serializeTransition(async () => {
      const explicitBatchId = resolveSafeNonEmptyString(request.context.batchId);
      const safeRequestId = resolveSafeNonEmptyString(request.context.requestId);
      let managedAutoBatch = false;
      let targetBatchId = explicitBatchId ?? '';

      if (explicitBatchId) {
        if (
          leaseState.mode !== 'active_write_lease'
          || leaseState.batchId !== explicitBatchId
        ) {
          return {
            ok: false,
            toolName: request.toolName,
            riskLevel,
            undoAvailable: false,
            errorCode: 'LEASE_NOT_ACTIVE',
            errorMessage: `批次 ${explicitBatchId} 未持有活跃写租约`,
          };
        }
        if (
          request.context.clientId !== 'master'
          && leaseState.clientId
          && leaseState.clientId !== request.context.clientId
        ) {
          return {
            ok: false,
            toolName: request.toolName,
            riskLevel,
            undoAvailable: false,
            errorCode: 'CLIENT_MISMATCH',
            errorMessage: `客户端「${request.context.clientId}」无权向由「${leaseState.clientId}」持有的批次写入`,
          };
        }
        if (isActiveWriteLeaseExpiredNow()) {
          await rollbackActiveLeaseInternal('租约已超时，已自动收回并回滚未提交变更');
          return {
            ok: false,
            toolName: request.toolName,
            riskLevel,
            undoAvailable: false,
            errorCode: 'LEASE_NOT_ACTIVE',
            errorMessage: `批次 ${explicitBatchId} 持有的写租约已超时并自动回滚`,
          };
        }
        const batchFocusLock = deps.checkFocusLockGate?.();
        if (batchFocusLock && batchFocusLock.allowed === false) {
          return {
            ok: false,
            toolName: request.toolName,
            riskLevel,
            batchId: explicitBatchId,
            undoAvailable: false,
            errorCode: 'FOCUS_LOCK_ACTIVE',
            errorMessage:
              batchFocusLock.reason
              ?? '当前处于严格专注锁定期间，已暂停外部常规写入',
          };
        }
        touchToolActivity(explicitBatchId);
      } else {
        targetBatchId = createId();
        const acquired = await acquireWriteLeaseInternal({
          batchId: targetBatchId,
          clientId: request.context.clientId,
          scope: request.context.scope,
          summary: `执行 ${request.toolName}`,
        });
        if (!acquired.ok) {
          return {
            ok: false,
            toolName: request.toolName,
            riskLevel,
            ...(acquired.errorCode === 'DEFERRED_FOCUS_CONFIRMATION_REQUIRED'
              ? { batchId: targetBatchId }
              : {}),
            undoAvailable: false,
            errorCode: acquired.errorCode,
            errorMessage: acquired.errorMessage
              ? redactErrorText(acquired.errorMessage)
              : acquired.errorMessage,
          };
        }
        managedAutoBatch = true;
      }

      const toolCtx: AgentToolContext = {
        runId: safeRequestId ?? targetBatchId,
        sessionId: `external:${request.context.clientId}`,
        nowIso: resolveSafeNowIso(request.context.nowIso, now),
        userInput: request.toolName,
        activeViewContext: request.context.activeViewContext,
        bypassHitlWithSnapshot: true,
        externalClientId: String(request.context.clientId),
        externalBatchId: targetBatchId,
      };

      let outcome: AgentToolExecutionOutcome;
      try {
        outcome = await deps.executeToolCall(
          {
            id: safeRequestId ?? createId(),
            name: request.toolName,
            args: request.args,
          },
          toolCtx,
        );
      } catch (error) {
        const message = redactErrorText(error instanceof Error ? error.message : String(error));
        if (managedAutoBatch) {
          await rollbackActiveLeaseInternal(`单步写入异常回滚：${message}`);
        }
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel,
          scope: request.context.scope,
          batchId: targetBatchId,
          outcome: 'failed',
          summary: message,
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          errorCode: 'TOOL_EXCEPTION',
        });
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          batchId: targetBatchId,
          undoAvailable: false,
          errorCode: 'TOOL_EXCEPTION',
          errorMessage: message,
        };
      }

      if (outcome.kind !== 'ok') {
        const errorCode = outcome.kind === 'blocked' ? outcome.code : 'NEEDS_APPROVAL';
        const errorMessage =
          outcome.kind === 'blocked'
            ? outcome.message
            : '工具意外请求交互式审批，已取消本次写入';
        if (managedAutoBatch) {
          await rollbackActiveLeaseInternal(`单步写入未完成：${errorMessage}`);
        }
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel,
          scope: request.context.scope,
          batchId: targetBatchId,
          outcome: outcome.kind === 'blocked' ? 'blocked' : 'failed',
          summary: errorMessage,
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          errorCode,
        });
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          outcome,
          batchId: targetBatchId,
          undoAvailable: false,
          errorCode,
          errorMessage,
        };
      }

      leaseState = {
        ...leaseState,
        currentActionSummary: outcome.summary,
      };
      emitLeaseChanged();

      const collectedPaths = [
        request.args.path,
        request.args.relativePath,
        request.args.sourcePath,
        request.args.targetPath,
        request.args.oldPath,
        request.args.newPath,
      ]
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .map((value) => value.trim());
      if (outcome.data && typeof outcome.data === 'object' && !Array.isArray(outcome.data)) {
        const dataRecord = outcome.data as Record<string, unknown>;
        for (const key of ['path', 'relativePath', 'sourcePath', 'targetPath', 'oldPath', 'newPath']) {
          const val = dataRecord[key];
          if (typeof val === 'string' && val.trim().length > 0) {
            collectedPaths.push(val.trim());
          }
        }
        for (const listKey of ['deletedNotePaths', 'restoredPaths']) {
          const listVal = dataRecord[listKey];
          if (Array.isArray(listVal)) {
            for (const item of listVal) {
              if (typeof item === 'string' && item.trim().length > 0) {
                collectedPaths.push(item.trim());
              }
            }
          }
        }
      }
      if (typeof outcome.undoToken === 'string' && outcome.undoToken.trim().length > 0) {
        collectedPaths.push(...extractPathsFromNoteUndoToken(outcome.undoToken));
      }
      const affectedPaths = collectedPaths.length > 0 ? Array.from(new Set(collectedPaths)) : undefined;

      let recordOutcome: unknown;
      try {
        recordOutcome = await deps.batchUndoManager.recordMutation(targetBatchId, {
          toolName: request.toolName,
          riskLevel,
          summary: outcome.summary,
          undoToken: outcome.undoToken,
          mutatedCollections: outcome.mutatedCollections,
          affectedPaths,
          executedAt: now(),
        });
      } catch (recordError) {
        const message = recordError instanceof Error ? recordError.message : String(recordError);
        recordOutcome = { ok: false, errorCode: 'AUDIT_RECORD_FAILED', errorMessage: message };
      }
      if (
        recordOutcome
        && typeof recordOutcome === 'object'
        && 'ok' in recordOutcome
        && (recordOutcome as { ok?: unknown }).ok === false
      ) {
        const recErr = recordOutcome as { errorCode?: unknown; errorMessage?: unknown };
        const errorCode =
          typeof recErr.errorCode === 'string' && recErr.errorCode.trim()
            ? recErr.errorCode.trim()
            : 'AUDIT_RECORD_FAILED';
        const errorMessage =
          typeof recErr.errorMessage === 'string' && recErr.errorMessage.trim()
            ? recErr.errorMessage.trim()
            : '写入撤销记录失败，本次变更已中止。';
        if (managedAutoBatch) {
          await rollbackActiveLeaseInternal(`撤销记录登记失败回滚：${errorMessage}`);
        }
        await recordAuditSafe({
          id: createId(),
          timestamp: now(),
          clientId: request.context.clientId,
          toolName: request.toolName,
          riskLevel,
          scope: request.context.scope,
          batchId: targetBatchId,
          outcome: 'failed',
          summary: errorMessage,
          durationMs: Math.max(0, watchdogNowMs() - startMs),
          errorCode,
        });
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          batchId: targetBatchId,
          undoAvailable: false,
          errorCode,
          errorMessage,
        };
      }

      await recordAuditSafe({
        id: createId(),
        timestamp: now(),
        clientId: request.context.clientId,
        toolName: request.toolName,
        riskLevel,
        scope: request.context.scope,
        batchId: targetBatchId,
        outcome: 'ok',
        summary: outcome.summary,
        durationMs: Math.max(0, watchdogNowMs() - startMs),
      });

      let undoAvailable = false;
      if (managedAutoBatch) {
        const commitRes = await commitBatchInternal(targetBatchId, { skipExpiryCheck: true });
        if (!commitRes.ok) {
          return {
            ok: false,
            toolName: request.toolName,
            riskLevel,
            batchId: targetBatchId,
            errorCode: commitRes.errorCode ?? 'COMMIT_FAILED',
            errorMessage: commitRes.errorMessage ?? '批次提交失败',
            undoAvailable: false,
          };
        }
        undoAvailable = Boolean(commitRes.record?.undoAvailable);
      } else {
        touchToolActivity(targetBatchId);
        const batchRecord = await deps.batchUndoManager.getBatch(targetBatchId);
        undoAvailable = Boolean(
          batchRecord?.undoAvailable
            ?? (batchRecord
              ? (batchRecord.hasFullSnapshot
                || (batchRecord.entries.length > 0
                  && batchRecord.entries.every((e) => Boolean(e.undoToken))))
              : outcome.undoToken),
        );
      }

      return {
        ok: true,
        toolName: request.toolName,
        riskLevel,
        outcome,
        batchId: targetBatchId,
        undoToken: outcome.undoToken,
        undoAvailable,
      };
    });
  };

  const assertCanHumanEdit: ExternalWriteLeaseGuard = (_channel: string): void => {
    if (
      acquiringWriteLease
      || leaseState.mode === 'active_write_lease'
      || leaseState.mode === 'rolling_back'
    ) {
      const error = new Error(
        '当前处于 AI 协同只读观战模式，暂不支持本地编辑（可点击顶部横幅「一键强制收回并还原」）',
      ) as Error & { code?: string };
      error.code = 'EXTERNAL_WRITE_LEASE_ACTIVE';
      throw error;
    }
  };

  const isWriteLeaseActive = (): boolean =>
    acquiringWriteLease
    || leaseState.mode === 'active_write_lease'
    || leaseState.mode === 'rolling_back';

  const isActiveExternalBatch = (batchId: string | undefined): boolean =>
    typeof batchId === 'string'
    && batchId.trim().length > 0
    && leaseState.mode === 'active_write_lease'
    && leaseState.batchId === batchId.trim();

  const reportDirtyState = (report: DirtyRendererStateReport): void => {
    dirtySourceIds = report.isDirty
      ? [...new Set(report.dirtySourceIds.filter((id) => typeof id === 'string' && id.trim().length > 0))]
      : [];
    leaseState = {
      ...leaseState,
      dirtySourceIds: [...dirtySourceIds],
    };
    emitLeaseChanged();
  };

  const getLeaseState = (): ExternalAgentLeaseState => snapshotLeaseState();

  const getStatus = async (): Promise<ExternalBridgeStatusSnapshot> => {
    const runtime = deps.getBridgeRuntimeInfo?.();
    const cached = deps.auditStore.getCachedSnapshot();
    const recentBatches =
      cached.batches.length > 0
        ? cached.batches.slice(0, 20)
        : await deps.auditStore.listBatchRecords(20);
    const recentAuditEntries =
      cached.auditEntries.length > 0
        ? cached.auditEntries.slice(0, 50)
        : await deps.auditStore.listAuditEntries(50);

    return {
      running: runtime?.running ?? true,
      mode: runtime?.mode ?? 'gui',
      host: runtime?.host ?? '127.0.0.1',
      port: runtime?.port ?? null,
      protocolVersion: runtime?.protocolVersion ?? '2025-11-25',
      startedAt: runtime?.startedAt ?? null,
      idleTimeoutMs: runtime?.idleTimeoutMs ?? 300_000,
      leaseState: snapshotLeaseState(),
      clientPolicies: runtime?.clientPolicies ?? buildDefaultClientPolicies(now()),
      recentBatches,
      recentAuditEntries,
    };
  };

  const listBatches = (limit?: number) => deps.batchUndoManager.listBatches(limit);
  const listAuditEntries = (limit?: number) => deps.auditStore.listAuditEntries(limit);

  const subscribeLeaseState = (
    listener: (state: ExternalAgentLeaseState) => void,
  ): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const dispose = (): void => {
    disposed = true;
    clearWatchdogs();
    clearDeferredTimer();
    const waiters = readDrainWaiters;
    readDrainWaiters = [];
    for (const resolve of waiters) {
      resolve();
    }
    listeners.clear();
  };

  return {
    handlesAutoBatch: true,
    executeTool,
    executeExportTool: (request: BridgeExecuteToolRequest) => executeTool(request),
    beginBatch,
    commitBatch,
    undoBatch,
    getStatus,
    getLeaseState,
    assertCanHumanEdit,
    isWriteLeaseActive,
    isActiveExternalBatch,
    checkCleanSlate,
    reportDirtyState,
    approveDeferredWrite,
    rejectDeferredWrite,
    heartbeat,
    forceAbortAndRestore,
    listBatches,
    listAuditEntries,
    subscribeLeaseState,
    dispose,
  };
};
