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
  MAX_SEARCH_LIMIT,
  type AgentMemoryRepository,
} from '../storage/agentMemoryRepository';
import {
  containsControlTagBreakout,
  containsSensitiveCredential,
} from './memory/memoryGuards';
import {
  consolidateOfflineMemories,
  MAX_CONSOLIDATION_DAYS,
  runWithMemoryConsolidationLock,
} from './memory/sleepTimeConsolidator';
import { listSoftCommitmentSummaries } from './memory/softCommitments';
import { assertMainWindowSender } from '../ipcSenderGuard';
import {
  formatProfileFieldLabel,
  MEMORY_ERROR_REASON_MESSAGES,
  toUserFriendlyErrorMessage,
} from '../../src/shared/ai/userFacingCopy';

const VALID_PRIVACY_LEVELS = new Set(['standard', 'local_only', 'excluded_from_ai']);
const VALID_MEMORY_STATUSES = new Set(['active', 'archived', 'invalidated']);
const VALID_MEMORY_TYPES = new Set(['episodic', 'semantic', 'procedural']);
const VALID_PROPOSAL_DECISIONS = new Set(['accepted', 'rejected']);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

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

export type MemoryConsolidationResultWithStatus = MemoryConsolidationResult & {
  skipped?: boolean;
  reason?: 'busy' | 'unavailable' | 'error';
};

export interface AIMemoryService {
  getSnapshot: (query?: MemorySnapshotQueryInput) => AgentMemoryCenterSnapshot;
  upsertProfileField: (req: ProfileFieldUpsertRequest) => ProfileFieldMutationResult;
  setProfileLock: (req: ProfileSetLockRequest) => ProfileFieldMutationResult;
  resolveProfileProposal: (req: ProfileResolveProposalRequest) => ProfileProposalResolveResultView;
  updateMemoryItem: (req: MemoryItemUpdateRequest) => MemoryItemMutationResult;
  forgetMemoryItem: (req: MemoryItemForgetRequest) => MemoryForgetResult;
  restoreMemoryItem: (req: MemoryItemRestoreRequest) => MemoryRestoreResult;
  consolidate: (req?: MemoryConsolidateRequest) => MemoryConsolidationResultWithStatus;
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

    const safeQuery = isPlainObject(query) ? (query as MemorySnapshotQueryInput) : undefined;
    const validMemoryTypes = Array.isArray(safeQuery?.memoryTypes)
      ? safeQuery.memoryTypes.filter(
          (item): item is 'episodic' | 'semantic' | 'procedural' =>
            typeof item === 'string' && VALID_MEMORY_TYPES.has(item),
        )
      : [];
    try {
      const dbData = getDbSnapshot();
      const memories = repo.searchMemories({
        ...(typeof safeQuery?.query === 'string' && safeQuery.query.trim().length > 0
          ? { query: safeQuery.query }
          : {}),
        ...(Array.isArray(safeQuery?.domains) && safeQuery.domains.length > 0
          ? { domains: safeQuery.domains.filter((item): item is string => typeof item === 'string') }
          : {}),
        ...(validMemoryTypes.length > 0
          ? { memoryTypes: validMemoryTypes }
          : {}),
        includeArchived: safeQuery?.includeArchived ?? true,
        includeExcluded: safeQuery?.includeExcluded ?? true,
        includeLocalOnly: true,
        includeInvalidated: false,
        limit:
          typeof safeQuery?.limit === 'number' && Number.isFinite(safeQuery.limit)
            ? Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.trunc(safeQuery.limit)))
            : 100,
        nowIso,
      });

      return {
        generatedAt: nowIso,
        profileFields: repo.getProfileFields({ includeExcluded: true, includeLocalOnly: true }),
        pendingProposals: repo.listProfileProposals('pending'),
        memories: memories.map((item) => ({ ...item })),
        softCommitments: listSoftCommitmentSummaries({
          memoryRepo: repo,
          dbData,
          nowIso,
          includeLocalOnly: true,
        }),
      };
    } catch (error) {
      console.error('[MemoryIPC] getSnapshot failed:', error);
      return {
        generatedAt: nowIso,
        profileFields: [],
        pendingProposals: [],
        memories: [],
        softCommitments: [],
      };
    }
  };

  const upsertProfileField = (req: ProfileFieldUpsertRequest): ProfileFieldMutationResult => {
    const repo = ensureMemoryRepo();
    if (!repo) {
      return { ok: false, error: '记忆功能尚未准备好，请稍后再试' };
    }
    if (!isPlainObject(req)) {
      return { ok: false, error: '请求参数格式不正确' };
    }
    if (
      typeof req.fieldKey !== 'string'
      || typeof req.label !== 'string'
      || typeof req.valueText !== 'string'
    ) {
      return { ok: false, error: '请把偏好名称和内容填写完整' };
    }
    if (req.category !== undefined && typeof req.category !== 'string') {
      return { ok: false, error: '偏好分类格式不正确' };
    }
    if (req.lock !== undefined && typeof req.lock !== 'boolean') {
      return { ok: false, error: '锁定开关参数格式不正确' };
    }
    if (
      req.privacyLevel !== undefined
      && (typeof req.privacyLevel !== 'string' || !VALID_PRIVACY_LEVELS.has(req.privacyLevel))
    ) {
      return { ok: false, error: '隐私级别取值不合法' };
    }

    const fieldKey = req.fieldKey.trim();
    const label = req.label.trim();
    const valueText = req.valueText.trim();
    const category = req.category?.trim() || 'custom';

    if (!fieldKey || !label || !valueText) {
      return { ok: false, error: '请把偏好名称和内容填写完整' };
    }

    const effectivePrivacy = req.privacyLevel ?? 'standard';
    if (effectivePrivacy === 'standard') {
      const combined = `${label}\n${valueText}`;
      if (containsSensitiveCredential(combined).matched) {
        return {
          ok: false,
          error: '检测到疑似明文密码、密钥或银行卡号，禁止以「对助手公开」级别保存。',
        };
      }
      if (containsControlTagBreakout(combined)) {
        return {
          ok: false,
          error: '检测到疑似系统控制标签片段，禁止以「对助手公开」级别保存。',
        };
      }
    }

    try {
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
    } catch (error) {
      console.error('[MemoryIPC] upsertProfileField failed:', error);
      return {
        ok: false,
        error: toUserFriendlyErrorMessage(error, '保存个人偏好失败，请稍后重试。'),
      };
    }
  };

  const setProfileLock = (req: ProfileSetLockRequest): ProfileFieldMutationResult => {
    const repo = ensureMemoryRepo();
    if (!repo) {
      return { ok: false, error: '记忆功能尚未准备好，请稍后再试' };
    }
    if (!isPlainObject(req) || typeof req.fieldKey !== 'string' || typeof req.locked !== 'boolean') {
      return { ok: false, error: '请求参数格式不正确' };
    }

    const fieldKey = req.fieldKey.trim();
    if (!fieldKey) {
      return { ok: false, error: '未指定要调整的个人偏好' };
    }

    try {
      const updated = repo.setProfileFieldLock(fieldKey, req.locked, now());
      if (!updated) {
        return { ok: false, error: '未找到对应的个人偏好', field: null };
      }
      return { ok: true, field: updated };
    } catch (error) {
      console.error('[MemoryIPC] setProfileLock failed:', error);
      return {
        ok: false,
        error: toUserFriendlyErrorMessage(error, '更新偏好锁定状态失败，请稍后重试。'),
      };
    }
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
    if (
      !isPlainObject(req)
      || typeof req.proposalId !== 'string'
      || req.proposalId.trim().length === 0
      || typeof req.decision !== 'string'
      || !VALID_PROPOSAL_DECISIONS.has(req.decision)
    ) {
      return {
        ok: false,
        error: '请求参数格式不正确',
        proposal: null,
        field: null,
      };
    }
    if (req.editedValueText !== undefined && typeof req.editedValueText !== 'string') {
      return { ok: false, error: '编辑内容格式不正确', proposal: null, field: null };
    }
    if (req.category !== undefined && typeof req.category !== 'string') {
      return { ok: false, error: '分类参数格式不正确', proposal: null, field: null };
    }
    if (req.label !== undefined && typeof req.label !== 'string') {
      return { ok: false, error: '名称参数格式不正确', proposal: null, field: null };
    }
    if (req.cooldownDays !== undefined && (typeof req.cooldownDays !== 'number' || !Number.isFinite(req.cooldownDays))) {
      return { ok: false, error: '冷却天数格式不正确', proposal: null, field: null };
    }

    const nowIso = now();
    const proposalId = req.proposalId.trim();
    try {
      const pendingMatch = repo
        .listProfileProposals('pending')
        .find((item) => item.id === proposalId);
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

      const editedValue = typeof req.editedValueText === 'string'
        ? req.editedValueText.trim()
        : '';
      const effectiveValue = editedValue || pendingMatch?.proposedValue?.trim() || '';
      const effectivePrivacy = fieldBeforeResolve?.privacyLevel ?? 'standard';
      if (req.decision === 'accepted' && effectivePrivacy === 'standard') {
        const labelCheckText = [normalizedLabel ?? '', req.label ?? ''].filter(Boolean).join('\n');
        const combinedCheckText = [labelCheckText, effectiveValue].filter(Boolean).join('\n');
        if (combinedCheckText.length > 0) {
          if (containsSensitiveCredential(combinedCheckText).matched) {
            return {
              ok: false,
              error: '检测到疑似明文密码、密钥或银行卡号，禁止以「对助手公开」级别保存。',
              proposal: pendingMatch ?? null,
              field: fieldBeforeResolve,
            };
          }
          if (containsControlTagBreakout(combinedCheckText)) {
            return {
              ok: false,
              error: '检测到疑似系统控制标签片段，禁止以「对助手公开」级别保存。',
              proposal: pendingMatch ?? null,
              field: fieldBeforeResolve,
            };
          }
        }
      }

      const resolved = repo.resolveProfileProposal(proposalId, req.decision, {
        nowIso,
        ...(req.cooldownDays !== undefined ? { cooldownDays: req.cooldownDays } : {}),
        ...(req.category ? { category: req.category } : {}),
        ...(normalizedLabel ? { label: normalizedLabel } : {}),
        ...(req.decision === 'accepted' && wasLocked ? { preserveLock: true } : {}),
        ...(req.decision === 'accepted' && editedValue.length > 0
          ? { editedValueText: editedValue }
          : {}),
      });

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
    } catch (error) {
      console.error('[MemoryIPC] resolveProfileProposal failed:', error);
      return {
        ok: false,
        error: toUserFriendlyErrorMessage(error, '处理这条更新建议失败，请稍后重试。'),
        proposal: null,
        field: null,
      };
    }
  };

  const updateMemoryItem = (req: MemoryItemUpdateRequest): MemoryItemMutationResult => {
    const repo = ensureMemoryRepo();
    if (!repo) {
      return { ok: false, error: '记忆功能尚未准备好，请稍后再试' };
    }
    if (!isPlainObject(req) || typeof req.id !== 'string' || req.id.trim().length === 0) {
      return { ok: false, error: '请求参数格式不正确' };
    }
    if (req.title !== undefined && (typeof req.title !== 'string' || req.title.trim().length === 0)) {
      return { ok: false, error: '记忆标题必须是非空字符串' };
    }
    if (req.content !== undefined && (typeof req.content !== 'string' || req.content.trim().length === 0)) {
      return { ok: false, error: '记忆内容必须是非空字符串' };
    }
    if (req.pinned !== undefined && typeof req.pinned !== 'boolean') {
      return { ok: false, error: '置顶参数格式不正确' };
    }
    if (
      req.privacyLevel !== undefined
      && (typeof req.privacyLevel !== 'string' || !VALID_PRIVACY_LEVELS.has(req.privacyLevel))
    ) {
      return { ok: false, error: '隐私级别取值不合法' };
    }
    if (
      req.status !== undefined
      && (typeof req.status !== 'string' || !VALID_MEMORY_STATUSES.has(req.status))
    ) {
      return { ok: false, error: '记忆状态取值不合法' };
    }
    if (
      req.tags !== undefined
      && (!Array.isArray(req.tags) || req.tags.some((tag) => typeof tag !== 'string'))
    ) {
      return { ok: false, error: '标签必须是字符串数组' };
    }

    const id = req.id.trim();
    try {
      const existing = repo.getMemoryItem(id);
      if (!existing) {
        return { ok: false, error: '未找到对应的记忆内容', memory: null };
      }

      const nextTitle = req.title !== undefined ? req.title.trim() : existing.title;
      const nextContent = req.content !== undefined ? req.content.trim() : existing.content;
      const nextTags = req.tags !== undefined ? req.tags.map((tag) => tag.trim()).filter(Boolean) : existing.tags;
      const effectivePrivacy = req.privacyLevel ?? existing.privacyLevel;

      if (effectivePrivacy === 'standard') {
        const combined = [nextTitle, nextContent, ...nextTags].join('\n');
        if (containsSensitiveCredential(combined).matched) {
          return {
            ok: false,
            error: '检测到疑似明文密码、密钥或银行卡号，禁止以「对助手公开」级别保存。',
          };
        }
        if (containsControlTagBreakout(combined)) {
          return {
            ok: false,
            error: '检测到疑似系统控制标签片段，禁止以「对助手公开」级别保存。',
          };
        }
      }

      const updated = repo.updateMemoryItem(id, {
        ...(req.title !== undefined ? { title: nextTitle } : {}),
        ...(req.content !== undefined ? { content: nextContent } : {}),
        ...(req.privacyLevel !== undefined ? { privacyLevel: req.privacyLevel } : {}),
        ...(req.pinned !== undefined ? { pinned: req.pinned } : {}),
        ...(req.status !== undefined ? { status: req.status } : {}),
        ...(req.tags !== undefined ? { tags: nextTags } : {}),
        actor: 'user',
        reason: 'User updated memory item from Memory Center',
        nowIso: now(),
      });

      if (!updated) {
        return { ok: false, error: '未找到对应的记忆内容', memory: null };
      }

      return { ok: true, memory: updated };
    } catch (error) {
      console.error('[MemoryIPC] updateMemoryItem failed:', error);
      return {
        ok: false,
        error: toUserFriendlyErrorMessage(error, '更新记忆内容失败，请稍后重试。'),
      };
    }
  };

  const forgetMemoryItem = (req: MemoryItemForgetRequest): MemoryForgetResult => {
    const repo = ensureMemoryRepo();
    if (!repo) {
      return { ok: false, forgotten: false, error: '记忆功能尚未准备好，请稍后再试' };
    }
    if (!isPlainObject(req) || typeof req.id !== 'string' || req.id.trim().length === 0) {
      return { ok: false, forgotten: false, error: '未指定要遗忘的记忆条目' };
    }
    if (req.reason !== undefined && typeof req.reason !== 'string') {
      return { ok: false, forgotten: false, error: '遗忘原因格式不正确' };
    }
    if (req.soft !== undefined && typeof req.soft !== 'boolean') {
      return { ok: false, forgotten: false, error: '操作方式参数格式不正确' };
    }

    const nowIso = now();
    const id = req.id.trim();
    const reason = req.reason?.trim() || 'User forgot memory from Memory Center';
    try {
      if (req.soft === true && typeof repo.softForgetMemoryItem === 'function') {
        const result = repo.softForgetMemoryItem(id, {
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

      const forgotten = repo.forgetMemoryItem(id, {
        actor: 'user',
        reason,
        nowIso,
      });

      return {
        ok: forgotten,
        forgotten,
        ...(!forgotten ? { error: '未找到对应记忆条目' } : {}),
      };
    } catch (error) {
      console.error('[MemoryIPC] forgetMemoryItem failed:', error);
      return {
        ok: false,
        forgotten: false,
        error: toUserFriendlyErrorMessage(error, '遗忘记忆失败，请稍后重试。'),
      };
    }
  };

  const restoreMemoryItem = (req: MemoryItemRestoreRequest): MemoryRestoreResult => {
    const repo = ensureMemoryRepo();
    if (!repo || typeof repo.restoreForgottenMemoryItem !== 'function') {
      return { ok: false, restored: false, error: '记忆功能尚未准备好，请稍后再试' };
    }
    if (!isPlainObject(req)) {
      return { ok: false, restored: false, error: '请求参数格式不正确' };
    }
    const id = typeof req.id === 'string' ? req.id.trim() : '';
    if (!id) {
      return { ok: false, restored: false, error: '未指定要恢复的记忆条目' };
    }
    if (req.reason !== undefined && typeof req.reason !== 'string') {
      return { ok: false, restored: false, error: '恢复原因格式不正确' };
    }
    if (
      req.expectedDeletedAt !== undefined
      && req.expectedDeletedAt !== null
      && typeof req.expectedDeletedAt !== 'string'
    ) {
      return { ok: false, restored: false, error: '删除时间戳格式不正确' };
    }
    if (
      req.previousStatus !== undefined
      && (typeof req.previousStatus !== 'string' || !VALID_MEMORY_STATUSES.has(req.previousStatus))
    ) {
      return { ok: false, restored: false, error: '原记忆状态取值不合法' };
    }
    if (
      req.previousInvalidAt !== undefined
      && req.previousInvalidAt !== null
      && typeof req.previousInvalidAt !== 'string'
    ) {
      return { ok: false, restored: false, error: '原失效时间格式不正确' };
    }
    if (req.force !== undefined && typeof req.force !== 'boolean') {
      return { ok: false, restored: false, error: '强制恢复参数格式不正确' };
    }

    try {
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
    } catch (error) {
      console.error('[MemoryIPC] restoreMemoryItem failed:', error);
      return {
        ok: false,
        restored: false,
        error: toUserFriendlyErrorMessage(error, '恢复记忆失败，请稍后重试。'),
      };
    }
  };

  const consolidate = (req?: MemoryConsolidateRequest): MemoryConsolidationResultWithStatus => {
    const safeReq = isPlainObject(req) ? (req as MemoryConsolidateRequest) : undefined;
    const nowIso = typeof safeReq?.nowIso === 'string' && safeReq.nowIso.trim()
      ? safeReq.nowIso
      : now();
    const buildSkippedResult = (reason: 'busy' | 'unavailable' | 'error'): MemoryConsolidationResultWithStatus => ({
      scannedJournals: 0,
      scannedReviews: 0,
      extractedFacts: 0,
      promotedSemantic: 0,
      proposedProfileUpdates: 0,
      archivedByDecay: 0,
      skippedExcluded: 0,
      ranAt: nowIso,
      skipped: true,
      reason,
    });

    const repo = ensureMemoryRepo();
    if (!repo) {
      return buildSkippedResult('unavailable');
    }

    try {
      const lockedRun = runWithMemoryConsolidationLock(() => {
        const activeDb = cachedDb;
        return consolidateOfflineMemories({
          dbData: getDbSnapshot(),
          memoryRepo: repo,
          ...(typeof safeReq?.lookbackDays === 'number' && Number.isFinite(safeReq.lookbackDays)
            ? { lookbackDays: Math.min(MAX_CONSOLIDATION_DAYS, Math.max(1, Math.trunc(safeReq.lookbackDays))) }
            : {}),
          ...(typeof safeReq?.decayAfterDays === 'number' && Number.isFinite(safeReq.decayAfterDays)
            ? { decayAfterDays: Math.min(MAX_CONSOLIDATION_DAYS, Math.max(1, Math.trunc(safeReq.decayAfterDays))) }
            : {}),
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
      });
      if (!lockedRun.acquired) {
        return buildSkippedResult('busy');
      }
      return lockedRun.value;
    } catch (error) {
      console.error('[MemoryIPC] consolidate failed:', error);
      return buildSkippedResult('error');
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
    (event, query?: MemorySnapshotQueryInput) => {
      assertMainWindowSender(event, AI_MEMORY_IPC_CHANNELS.snapshot);
      return activeMemoryService!.getSnapshot(query);
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.profileUpsert,
    (event, req: ProfileFieldUpsertRequest) => {
      assertMainWindowSender(event, AI_MEMORY_IPC_CHANNELS.profileUpsert);
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.profileUpsert);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.profileUpsert, () =>
        activeMemoryService!.upsertProfileField(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.profileSetLock,
    (event, req: ProfileSetLockRequest) => {
      assertMainWindowSender(event, AI_MEMORY_IPC_CHANNELS.profileSetLock);
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.profileSetLock);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.profileSetLock, () =>
        activeMemoryService!.setProfileLock(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.profileResolveProposal,
    (event, req: ProfileResolveProposalRequest) => {
      assertMainWindowSender(event, AI_MEMORY_IPC_CHANNELS.profileResolveProposal);
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.profileResolveProposal);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.profileResolveProposal, () =>
        activeMemoryService!.resolveProfileProposal(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.memoryUpdate,
    (event, req: MemoryItemUpdateRequest) => {
      assertMainWindowSender(event, AI_MEMORY_IPC_CHANNELS.memoryUpdate);
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.memoryUpdate);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.memoryUpdate, () =>
        activeMemoryService!.updateMemoryItem(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.memoryForget,
    (event, req: MemoryItemForgetRequest) => {
      assertMainWindowSender(event, AI_MEMORY_IPC_CHANNELS.memoryForget);
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.memoryForget);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.memoryForget, () =>
        activeMemoryService!.forgetMemoryItem(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.memoryRestore,
    (event, req: MemoryItemRestoreRequest) => {
      assertMainWindowSender(event, AI_MEMORY_IPC_CHANNELS.memoryRestore);
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.memoryRestore);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.memoryRestore, () =>
        activeMemoryService!.restoreMemoryItem(req),
      );
    },
  );
  ipcMain.handle(
    AI_MEMORY_IPC_CHANNELS.memoryConsolidate,
    (event, req?: MemoryConsolidateRequest) => {
      assertMainWindowSender(event, AI_MEMORY_IPC_CHANNELS.memoryConsolidate);
      assertNoExternalWriteLease(AI_MEMORY_IPC_CHANNELS.memoryConsolidate);
      assertNoBackupInFlightSafe();
      return runSerializedMemoryMutation(AI_MEMORY_IPC_CHANNELS.memoryConsolidate, () =>
        activeMemoryService!.consolidate(req),
      );
    },
  );

  return activeMemoryService;
};
