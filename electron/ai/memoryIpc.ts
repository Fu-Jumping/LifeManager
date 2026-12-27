import type Database from 'better-sqlite3';
import * as electron from 'electron';
import type { DBData } from '../../src/types';
import type {
  AgentMemoryCenterSnapshot,
  MemoryConsolidateRequest,
  MemoryConsolidationResult,
  MemoryForgetResult,
  MemoryItemForgetRequest,
  MemoryItemMutationResult,
  MemoryItemRestoreRequest,
  MemoryItemUpdateRequest,
  MemoryRestoreResult,
  MemorySnapshotQueryInput,
  ProfileFieldMutationResult,
  ProfileFieldUpsertRequest,
  ProfileProposalResolveResultView,
  ProfileResolveProposalRequest,
  ProfileSetLockRequest,
} from '../../src/types/aiMemory';
import * as dbModule from '../db';
import { getMainDB, getMainSqliteDatabase } from '../db';
import {
  createAgentMemoryRepository,
  type AgentMemoryRepository,
} from '../storage/agentMemoryRepository';
import { consolidateOfflineMemories } from './memory/sleepTimeConsolidator';
import { listSoftCommitmentSummaries } from './memory/softCommitments';
import {
  formatProfileFieldLabel,
  MEMORY_ERROR_REASON_MESSAGES,
} from '../../src/shared/ai/userFacingCopy';

const { ipcMain } = electron;

export const AI_MEMORY_IPC_CHANNELS = {
  snapshot: 'ai:memory-snapshot',
  profileUpsert: 'ai:profile-upsert',
  profileSetLock: 'ai:profile-set-lock',
  profileResolveProposal: 'ai:profile-resolve-proposal',
  memoryUpdate: 'ai:memory-update',
  memoryForget: 'ai:memory-forget',
  memoryRestore: 'ai:memory-restore',
  memoryConsolidate: 'ai:memory-consolidate',
} as const;

export interface CreateAIMemoryServiceDeps {
  getSnapshot?: () => DBData;
  getSqliteDatabase?: () => Database.Database | null;
  now?: () => string;
}

export interface AIMemoryService {
  getSnapshot: (query?: MemorySnapshotQueryInput) => AgentMemoryCenterSnapshot;
  upsertProfileField: (req: ProfileFieldUpsertRequest) => ProfileFieldMutationResult;
  setProfileLock: (req: ProfileSetLockRequest) => ProfileFieldMutationResult;
  resolveProfileProposal: (req: ProfileResolveProposalRequest) => ProfileProposalResolveResultView;
  updateMemoryItem: (req: MemoryItemUpdateRequest) => MemoryItemMutationResult;
  forgetMemoryItem: (req: MemoryItemForgetRequest) => MemoryForgetResult;
  restoreMemoryItem: (req: MemoryItemRestoreRequest) => MemoryRestoreResult;
  consolidate: (req?: MemoryConsolidateRequest) => MemoryConsolidationResult;
  resetCache: () => void;
}

const isBackupOperationInFlightSafe = (): boolean => {
  try {
    const fn = dbModule.isBackupOperationInFlight;
    return typeof fn === 'function' ? Boolean(fn()) : false;
  } catch {
    return false;
  }
};

const assertNoBackupInFlightSafe = (): void => {
  try {
    const assertFn = dbModule.assertNoBackupInFlight;
    if (typeof assertFn === 'function') {
      assertFn();
      return;
    }
  } catch (error) {
    // Re-throw genuine backup lock errors; only swallow Vitest partial-mock missing export errors.
    if (error instanceof Error && error.message.includes('备份或恢复')) {
      throw error;
    }
  }
  if (isBackupOperationInFlightSafe()) {
    throw new Error('正在执行备份或恢复操作，请等待完成后再试');
  }
};

const runWithMainDBWriteLockSafe = <T>(task: () => Promise<T>): Promise<T> => {
  let lockFn: unknown;
  try {
    lockFn = dbModule.runWithMainDBWriteLock;
  } catch {
    lockFn = undefined;
  }
  if (typeof lockFn === 'function') {
    return (lockFn as <R>(fn: () => Promise<R>) => Promise<R>)(task);
  }
  return task();
};

export const createAIMemoryService = (
  deps: CreateAIMemoryServiceDeps = {},
): AIMemoryService => {
  const getDbSnapshot = deps.getSnapshot ?? (() => getMainDB().data as DBData);
  const getSqliteDb = deps.getSqliteDatabase ?? getMainSqliteDatabase;
  const now = deps.now ?? (() => new Date().toISOString());

  let cachedDb: Database.Database | null = null;
  let cachedRepo: AgentMemoryRepository | null = null;

  const resetCache = (): void => {
    cachedDb = null;
    cachedRepo = null;
  };

  const ensureMemoryRepo = (): AgentMemoryRepository | null => {
    let db: Database.Database | null = null;
    try {
      db = getSqliteDb();
    } catch {
      resetCache();
      return null;
    }
    if (!db || db.open === false) {
      resetCache();
      return null;
    }
    if (cachedDb === db && cachedRepo) {
      return cachedRepo;
    }
    cachedDb = db;
    cachedRepo = createAgentMemoryRepository(db);
    return cachedRepo;
  };

  const getSnapshot = (query?: MemorySnapshotQueryInput): AgentMemoryCenterSnapshot => {
    const nowIso = now();
    const repo = ensureMemoryRepo();
    if (!repo) {
      return {
        generatedAt: nowIso,
        profileFields: [],
        pendingProposals: [],
        memories: [],
        softCommitments: [],
      };
    }

    const dbData = getDbSnapshot();
    const memories = repo.searchMemories({
      ...(query?.query ? { query: query.query } : {}),
      ...(query?.domains && query.domains.length > 0 ? { domains: query.domains } : {}),
      ...(query?.memoryTypes && query.memoryTypes.length > 0
        ? { memoryTypes: query.memoryTypes }
        : {}),
      includeArchived: query?.includeArchived ?? true,
      includeExcluded: query?.includeExcluded ?? true,
      includeInvalidated: false,
      limit:
        typeof query?.limit === 'number' && Number.isFinite(query.limit)
          ? Math.max(1, Math.min(500, Math.trunc(query.limit)))
          : 100,
      nowIso,
    });

    return {
      generatedAt: nowIso,
      profileFields: repo.getProfileFields({ includeExcluded: true }),
      pendingProposals: repo.listProfileProposals('pending'),
      memories: memories.map((item) => ({ ...item })),
      softCommitments: listSoftCommitmentSummaries({
        memoryRepo: repo,
        dbData,
        nowIso,
      }),
    };
  };

  const upsertProfileField = (req: ProfileFieldUpsertRequest): ProfileFieldMutationResult => {
    const repo = ensureMemoryRepo();
    if (!repo) {
      return { ok: false, error: '记忆功能尚未准备好，请稍后再试' };
    }

    const fieldKey = req.fieldKey?.trim() ?? '';
    const label = req.label?.trim() ?? '';
    const valueText = req.valueText?.trim() ?? '';
    const category = req.category?.trim() || 'custom';

    if (!fieldKey || !label || !valueText) {
      return { ok: false, error: '请把偏好名称和内容填写完整' };
    }

    const res = repo.upsertProfileField({
      fieldKey,
      category,
      label,
      valueText,
      actor: 'user',
      authority: req.lock ? 'user_locked' : 'user_edited',
      ...(req.privacyLevel ? { privacyLevel: req.privacyLevel } : {}),
      reason: 'User updated profile field from Memory Center',
      nowIso: now(),
    });

    return {
      ok: res.ok,
      field: res.field,
    };
  };

  const setProfileLock = (req: ProfileSetLockRequest): ProfileFieldMutationResult => {
    const repo = ensureMemoryRepo();
    if (!repo) {
      return { ok: false, error: '记忆功能尚未准备好，请稍后再试' };
    }

    const fieldKey = req.fieldKey?.trim() ?? '';
    if (!fieldKey) {
      return { ok: false, error: '未指定要调整的个人偏好' };
    }

    const updated = repo.setProfileFieldLock(fieldKey, Boolean(req.locked), now());
    if (!updated) {
      return { ok: false, error: '未找到对应的个人偏好', field: null };
    }
    return { ok: true, field: updated };
  };

  const resolveProfileProposal = (
    req: ProfileResolveProposalRequest,
  ): ProfileProposalResolveResultView => {
    const repo = ensureMemoryRepo();
    if (!repo) {
      return {
        ok: false,
        reason: 'unavailable',
        error: MEMORY_ERROR_REASON_MESSAGES.unavailable,
        proposal: null,
        field: null,
      };
    }

    const nowIso = now();
    const pendingMatch = repo
      .listProfileProposals('pending')
      .find((item) => item.id === req.proposalId);
    const fieldBeforeResolve = pendingMatch
      ? repo.getProfileField(pendingMatch.fieldKey)
      : null;
    const wasLocked = fieldBeforeResolve?.authority === 'user_locked';

    const preferredRawLabel =
      fieldBeforeResolve?.label && /[\u4e00-\u9fff]/.test(fieldBeforeResolve.label)
        ? fieldBeforeResolve.label
        : req.label ?? fieldBeforeResolve?.label;
    const normalizedLabel = pendingMatch
      ? formatProfileFieldLabel(pendingMatch.fieldKey, preferredRawLabel)
      : req.label
        ? formatProfileFieldLabel(undefined, req.label)
        : undefined;

    const resolved = repo.resolveProfileProposal(req.proposalId, req.decision, {
      nowIso,
      ...(req.cooldownDays !== undefined ? { cooldownDays: req.cooldownDays } : {}),
      ...(req.category ? { category: req.category } : {}),
      ...(normalizedLabel ? { label: normalizedLabel } : {}),
    });

    const editedValue = typeof req.editedValueText === 'string'
      ? req.editedValueText.trim()
      : '';

    if (
      resolved.ok
      && req.decision === 'accepted'
      && editedValue.length > 0
      && resolved.proposal
    ) {
      const baseField = resolved.field ?? repo.getProfileField(resolved.proposal.fieldKey);
      const upserted = repo.upsertProfileField({
        fieldKey: resolved.proposal.fieldKey,
        category: baseField?.category ?? req.category ?? 'preference',
        label: formatProfileFieldLabel(resolved.proposal.fieldKey, baseField?.label ?? req.label),
        valueText: editedValue,
        actor: 'user',
        authority: wasLocked ? 'user_locked' : 'user_edited',
        privacyLevel: baseField?.privacyLevel ?? 'standard',
        evidenceRefs: resolved.proposal.evidenceRefs,
        confidence: 1,
        reason: 'User edited and accepted profile proposal',
        nowIso,
      });
      return {
        ok: true,
        proposal: resolved.proposal,
        field: upserted.field,
      };
    }

    if (resolved.ok && req.decision === 'accepted' && wasLocked && resolved.proposal) {
      const relocked = repo.setProfileFieldLock(resolved.proposal.fieldKey, true, nowIso);
      return {
        ok: true,
        proposal: resolved.proposal,
        field: relocked ?? resolved.field,
      };
    }

    return {
      ok: resolved.ok,
      ...(resolved.reason ? { reason: resolved.reason } : {}),
      ...(!resolved.ok
        ? {
            error:
              (resolved.reason && MEMORY_ERROR_REASON_MESSAGES[resolved.reason])
              || '处理这条更新建议失败，请稍后重试。',
          }
        : {}),
      proposal: resolved.proposal,
      field: resolved.field,
    };
  };

  const updateMemoryItem = (req: MemoryItemUpdateRequest): MemoryItemMutationResult => {
    const repo = ensureMemoryRepo();
    if (!repo) {
      return { ok: false, error: '记忆功能尚未准备好，请稍后再试' };
    }

    const updated = repo.updateMemoryItem(req.id, {
      ...(req.title !== undefined ? { title: req.title.trim() } : {}),
      ...(req.content !== undefined ? { content: req.content.trim() } : {}),
      ...(req.privacyLevel !== undefined ? { privacyLevel: req.privacyLevel } : {}),
      ...(req.pinned !== undefined ? { pinned: req.pinned } : {}),
      ...(req.status !== undefined ? { status: req.status } : {}),
      ...(req.tags !== undefined ? { tags: req.tags } : {}),
      actor: 'user',
      reason: 'User updated memory item from Memory Center',
      nowIso: now(),
    });

    if (!updated) {
      return { ok: false, error: '未找到对应的记忆内容', memory: null };
    }

    return { ok: true, memory: updated };
  };

  const forgetMemoryItem = (req: MemoryItemForgetRequest): MemoryForgetResult => {
    const repo = ensureMemoryRepo();
    if (!repo) {
      return { ok: false, forgotten: false, error: '记忆功能尚未准备好，请稍后再试' };
    }

    const nowIso = now();
    const reason = req.reason?.trim() || 'User forgot memory from Memory Center';
    if (req.soft === true && typeof repo.softForgetMemoryItem === 'function') {
      const result = repo.softForgetMemoryItem(req.id, {
        actor: 'user',
        reason,
        nowIso,
      });
      if (!result.ok) {
        return { ok: false, forgotten: false, error: '未找到对应记忆条目' };
      }
      return {
        ok: true,
        forgotten: true,
        deletedAt: result.deletedAt,
        previousStatus: result.previousStatus,
        previousInvalidAt: result.previousInvalidAt,
      };
    }

    const forgotten = repo.forgetMemoryItem(req.id, {
      actor: 'user',
      reason,
      nowIso,
    });

    return {
      ok: forgotten,
      forgotten,
      ...(!forgotten ? { error: '未找到对应记忆条目' } : {}),
    };
  };

  const restoreMemoryItem = (req: MemoryItemRestoreRequest): MemoryRestoreResult => {
    const repo = ensureMemoryRepo();
    if (!repo || typeof repo.restoreForgottenMemoryItem !== 'function') {
      return { ok: false, restored: false, error: '记忆功能尚未准备好，请稍后再试' };
    }
    const id = typeof req?.id === 'string' ? req.id.trim() : '';
    if (!id) {
      return { ok: false, restored: false, error: '未指定要恢复的记忆条目' };
    }

    const res = repo.restoreForgottenMemoryItem(id, {
      actor: 'user',
      reason: req.reason?.trim() || 'User restored memory from Memory Center undo bar',
      nowIso: now(),
      ...(typeof req.expectedDeletedAt === 'string' ? { expectedDeletedAt: req.expectedDeletedAt } : {}),
      ...(req.previousStatus !== undefined ? { previousStatus: req.previousStatus } : {}),
      ...(req.previousInvalidAt !== undefined ? { previousInvalidAt: req.previousInvalidAt } : {}),
      ...(req.force === true ? { force: true } : {}),
    });

    if (!res.ok) {
      return {
        ok: false,
        restored: false,
        ...(res.conflict ? { conflict: true } : {}),
        error: res.message || '恢复记忆失败，请稍后重试',
      };
    }

    return {
      ok: true,
      restored: true,
      memory: res.item ?? null,
    };
  };

  let consolidateInFlight = false;

  const consolidate = (req?: MemoryConsolidateRequest): MemoryConsolidationResult => {
    const nowIso = req?.nowIso ?? now();
    if (consolidateInFlight) {
      return {
        scannedJournals: 0,
        scannedReviews: 0,
        extractedFacts: 0,
        promotedSemantic: 0,
        proposedProfileUpdates: 0,
        archivedByDecay: 0,
        skippedExcluded: 0,
        ranAt: nowIso,
      };
    }
    const repo = ensureMemoryRepo();
    if (!repo) {
      return {
        scannedJournals: 0,
        scannedReviews: 0,
        extractedFacts: 0,
        promotedSemantic: 0,
        proposedProfileUpdates: 0,
        archivedByDecay: 0,
        skippedExcluded: 0,
        ranAt: nowIso,
      };
    }

    consolidateInFlight = true;
    try {
      const activeDb = cachedDb;
      return consolidateOfflineMemories({
        dbData: getDbSnapshot(),
        memoryRepo: repo,
        ...(req?.lookbackDays !== undefined ? { lookbackDays: req.lookbackDays } : {}),
        ...(req?.decayAfterDays !== undefined ? { decayAfterDays: req.decayAfterDays } : {}),
        nowIso,
        shouldAbort: () => {
          if (isBackupOperationInFlightSafe()) {
            return true;
          }
          if (!activeDb || activeDb.open === false) {
            return true;
          }
          try {
            return getSqliteDb() !== activeDb;
          } catch {
            return true;
          }
        },
      });
    } finally {
      consolidateInFlight = false;
    }
  };

  return {
    getSnapshot,
    upsertProfileField,
    setProfileLock,
    resolveProfileProposal,
    updateMemoryItem,
    forgetMemoryItem,
    restoreMemoryItem,
    consolidate,
    resetCache,
  };
};

let activeMemoryService: AIMemoryService | null = null;

export const resetSharedAIMemoryCache = (): void => {
  activeMemoryService?.resetCache();
};

export type ExternalWriteLeaseGuard = (channel: string) => void;

let externalWriteLeaseGuard: ExternalWriteLeaseGuard | null = null;

export const setExternalWriteLeaseGuard = (guard: ExternalWriteLeaseGuard | null): void => {
  externalWriteLeaseGuard = guard;
};

const assertNoExternalWriteLease = (channel: string): void => {
  externalWriteLeaseGuard?.(channel);
};

const runSerializedMemoryMutation = <T>(
  channel: string,
  task: () => T,
): Promise<T> =>
  runWithMainDBWriteLockSafe(async () => {
    assertNoExternalWriteLease(channel);
    assertNoBackupInFlightSafe();
    return task();
  });

export const setupAIMemory = (deps?: CreateAIMemoryServiceDeps): AIMemoryService => {
  activeMemoryService = createAIMemoryService(deps);

  for (const channel of Object.values(AI_MEMORY_IPC_CHANNELS)) {
    ipcMain.removeHandler?.(channel);
  }

  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.snapshot,
    (_event, query?: MemorySnapshotQueryInput) => activeMemoryService!.getSnapshot(query),
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.profileUpsert,
    (_event, req: ProfileFieldUpsertRequest) => {
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.profileUpsert);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.profileUpsert, () =>
        activeMemoryService!.upsertProfileField(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.profileSetLock,
    (_event, req: ProfileSetLockRequest) => {
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.profileSetLock);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.profileSetLock, () =>
        activeMemoryService!.setProfileLock(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.profileResolveProposal,
    (_event, req: ProfileResolveProposalRequest) => {
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.profileResolveProposal);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.profileResolveProposal, () =>
        activeMemoryService!.resolveProfileProposal(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.memoryUpdate,
    (_event, req: MemoryItemUpdateRequest) => {
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.memoryUpdate);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.memoryUpdate, () =>
        activeMemoryService!.updateMemoryItem(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.memoryForget,
    (_event, req: MemoryItemForgetRequest) => {
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.memoryForget);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.memoryForget, () =>
        activeMemoryService!.forgetMemoryItem(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.memoryRestore,
    (_event, req: MemoryItemRestoreRequest) => {
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.memoryRestore);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.memoryRestore, () =>
        activeMemoryService!.restoreMemoryItem(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.memoryConsolidate,
    (_event, req?: MemoryConsolidateRequest) => {
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.memoryConsolidate);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.memoryConsolidate, () =>
        activeMemoryService!.consolidate(req),
      );
    },
  );

  return activeMemoryService;
};
