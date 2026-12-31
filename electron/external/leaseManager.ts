import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type Database from 'better-sqlite3';
import { buildDailyStatsFromFocusLogs } from '../../src/commands/focusDerived';
import { normalizeDailyWaterRecord } from '../../src/commands/waterModel';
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
  assertScopeAllowsExecution,
  classifyExternalRisk,
  ExternalRiskError,
  inferExternalTargetCount,
} from './riskEngine';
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

export type FocusDeferralPolicy = 'auto' | 'prompt';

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
  getJournalRoot?: () => Promise<string> | string;
  reconcileJournalMirror?: (
    root: string,
    journals: DBData['journals'],
  ) => Promise<unknown>;
  getSqliteDatabase?: () => Database.Database | null;
  getFtsRepo?: () => FtsIndexRepository | null;
  ftsRepo?: FtsIndexRepository | null;
  getFocusSnapshot?: () => { status: string };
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
  broadcastAllRefresh?: () => Promise<void> | void;
  onLeaseChanged?: (state: ExternalAgentLeaseState) => void;
  onHubUpdated?: () => void;
  now?: () => string;
  nowMs?: () => number;
  createId?: () => string;
}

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
  getLeaseState: () => ExternalAgentLeaseState;
  assertCanHumanEdit: ExternalWriteLeaseGuard;
  isWriteLeaseActive: () => boolean;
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
  const listeners = new Set<(state: ExternalAgentLeaseState) => void>();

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
      lastError,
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
      const pendingBefore = deps.focusDeferralTray.getPendingItems();
      if (pendingBefore.length === 0) {
        break;
      }
      const focusLogIdsBefore = new Set(
        (deps.getDBData?.()?.focusLogs ?? []).map((item) => item.id),
      );
      const flushRes = await flushTraySafely();
      const remainingIds = new Set(
        (flushRes?.remainingItems ?? deps.focusDeferralTray.getPendingItems()).map(
          (item) => item.id,
        ),
      );
      const newlyFlushedFromSnapshot: FocusDeferralItem[] = [];
      for (const item of pendingBefore) {
        if (!remainingIds.has(item.id)) {
          newlyFlushedFromSnapshot.push(item);
        }
      }
      targetList.push(...newlyFlushedFromSnapshot);

      if (
        flushRes
        && flushRes.flushedCount > newlyFlushedFromSnapshot.length
        && deps.getDBData
      ) {
        const addedLogs = (deps.getDBData().focusLogs ?? []).filter(
          (log) => !focusLogIdsBefore.has(log.id),
        );
        const extraLogs = addedLogs.slice(newlyFlushedFromSnapshot.length);
        for (const extraLog of extraLogs) {
          const { id: _ignoredId, ...focusLogPayload } = extraLog;
          targetList.push({
            id: createId(),
            enqueuedAt: now(),
            focusLog: structuredClone(focusLogPayload),
            summary: extraLog.tag || '专注完成',
          });
        }
      }

      if (!flushRes || flushRes.failedCount > 0) {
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

    try {
      revertRes = await deps.batchUndoManager.rollbackBatch(targetBatchId);
      await deps.broadcastAllRefresh?.();
      await deps.auditStore.recordAuditEntry({
        id: createId(),
        timestamp: now(),
        clientId: targetClientId,
        toolName: 'lease.rollback',
        riskLevel: 'R2',
        scope: targetScope,
        batchId: targetBatchId,
        outcome: revertRes.ok ? 'ok' : 'failed',
        summary: reason,
        durationMs: 0,
        ...(revertRes.ok ? {} : { errorCode: revertRes.errorCode }),
      });
      finalError = revertRes.ok ? null : (revertRes.errorMessage ?? reason);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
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
      restored: revertRes.ok,
      batchId: targetBatchId,
      ...(revertRes.ok ? {} : { errorMessage: revertRes.errorMessage }),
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
    const focusStatus = deps.getFocusSnapshot?.()?.status ?? 'idle';
    if (
      !options?.skipFocusPromptCheck
      && focusPolicy === 'prompt'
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
      // 0 变更空批次跳过冗余的全量 DB/FTS5/日记镜像重刷，加快租约释放。
      if (!existingRecord || existingRecord.entries.length > 0) {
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
        const failMsg = commitRes.errorMessage ?? '批次提交失败';
        const rollbackRes = await rollbackActiveLeaseInternal(
          `批次提交失败，已自动恢复：${failMsg}`,
        ).catch((): ForceAbortResult => {
          resetToIdle(failMsg);
          return { ok: false, restored: false, batchId, errorMessage: failMsg };
        });
        if (rollbackRes.ok && rollbackRes.restored === true && flushedDeferredFocusItems.length > 0) {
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
      deps.onHubUpdated?.();
      return commitRes;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const rollbackRes = await rollbackActiveLeaseInternal(
        `批次提交校准失败，已自动恢复：${message}`,
      ).catch((): ForceAbortResult => {
        resetToIdle(message);
        return { ok: false, restored: false, batchId, errorMessage: message };
      });
      if (rollbackRes.ok && rollbackRes.restored === true && flushedDeferredFocusItems.length > 0) {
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

      // 历史批次撤销期间切入 rolling_back 保护窗，防止 SQLite 文件替换瞬间发生并发本地写入。
      leaseState = {
        ...leaseState,
        mode: 'rolling_back',
        batchId,
        currentActionSummary: '正在整批撤销并还原历史快照',
      };
      emitLeaseChanged();

      try {
        const undoRes = options
          ? await deps.batchUndoManager.undoBatch(batchId, options)
          : await deps.batchUndoManager.undoBatch(batchId);
        if (undoRes.ok) {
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
          await deps.broadcastAllRefresh?.();
        }
        resetToIdle(undoRes.ok ? null : (undoRes.errorMessage ?? null));
        await flushTraySafely();
        if (undoRes.ok) {
          deps.onHubUpdated?.();
        }
        const { preservedDeferredFocusItems: _ignoredPreserved, ...publicUndoRes } = undoRes;
        return publicUndoRes;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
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

  const executeTool = async (
    request: BridgeExecuteToolRequest,
  ): Promise<BridgeExecuteToolResponse> => {
    const startMs = watchdogNowMs();
    const meta = deps.getToolMeta?.(request.toolName);
    const riskLevel: ExternalRiskLevel = classifyExternalRisk({
      toolName: request.toolName,
      args: request.args,
      readOnly: meta?.readOnly,
      riskTier: meta?.riskTier,
      overwritesExisting: meta?.overwritesExisting,
      targetCount: inferExternalTargetCount(request.args, meta?.targetCount),
    });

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
            undoAvailable: false,
            errorCode: acquired.errorCode,
            errorMessage: acquired.errorMessage,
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
        const message = error instanceof Error ? error.message : String(error);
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
    listeners.clear();
  };

  return {
    handlesAutoBatch: true,
    executeTool,
    beginBatch,
    commitBatch,
    undoBatch,
    getStatus,
    getLeaseState,
    assertCanHumanEdit,
    isWriteLeaseActive,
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
