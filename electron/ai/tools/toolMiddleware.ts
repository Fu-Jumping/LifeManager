import { randomUUID } from 'node:crypto';
import {
  formatToolDisplayName,
  formatVersionConflictMessage as formatUserFacingConflictMessage,
  toUserFriendlyErrorMessage,
} from '../../../src/shared/ai/userFacingCopy';
import type { DailyJournal, DBData } from '../../../src/types';
import type { ReflectionPackDomain } from '../../../src/types/ai';
import type {
  AgentExpectedVersion,
  AgentPendingActionDraft,
  AgentToolRiskTier,
} from '../../../src/types/aiAgent';
import { attachPostWriteCheckToUndoToken } from './agentUndo';
import {
  captureExpectedVersions,
  computeIdempotencyKey,
  verifyExpectedVersions,
  verifyExpectedVersionsSync,
  type ExpectedVersionRef,
  type VersionConflict,
} from './hitlGate';
import {
  classifyWriteRisk,
  isWellnessWriteBlocked,
  isWellnessWriteTool,
  WELLNESS_WRITE_BLOCKED_MESSAGE,
} from './riskPolicy';
import { blockedOutcome, buildObjectSchema } from './sharedToolUtils';
import type {
  AgentRegisteredTool,
  AgentToolContext,
  AgentToolExecutionOutcome,
  AgentToolValidationResult,
} from './toolContract';
import {
  findSensitiveCredentialInArgs,
  SENSITIVE_CREDENTIAL_BLOCK_MESSAGE,
} from './toolRegistry';
import {
  serializeTypedUndoToken,
  type UndoArrayEntityDomain,
  type UndoEntityRecord,
} from './undoTypes';

export interface WriteToolsDeps {
  getSnapshot: () => DBData;
  mutateDB: <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ctx?: AgentToolContext,
  ) => Promise<T>;
  createId?: () => string;
  now?: () => string;
  getExpectedVersions?: (
    idempotencyKey: string,
    toolCallId: string,
  ) => AgentExpectedVersion[] | undefined;
  hasExecutedIdempotencyKey?: (idempotencyKey: string) => boolean;
  onJournalMutated?: (date: string, entry: DailyJournal | undefined) => Promise<void> | void;
  generateReflectionLetter?: (input: {
    weekStart?: string;
    weekEnd?: string;
    userRequest?: string;
    excludedDomains?: ReflectionPackDomain[];
    runId?: string;
    signal?: AbortSignal;
  }) => Promise<unknown>;
}

interface RuntimeContextWithVersions extends AgentToolContext {
  expectedVersions?: AgentExpectedVersion[];
  expectedVersionsByToolCallId?: Record<string, AgentExpectedVersion[]>;
}

export interface PreparedWritePlan {
  versionRefs: ExpectedVersionRef[];
  targetCount?: number;
  overwritesExisting?: boolean;
  label: string;
  summary: string;
  mutate: (
    draft: DBData,
    nowIso: string,
    createId: () => string,
  ) => {
    changedKeys: Array<keyof DBData>;
    data: unknown;
    summary: string;
    undoToken?: string;
    mutatedCollections: string[];
    afterCommit?: () => Promise<void> | void;
  };
}

export type PrepareWriteResult =
  | { ok: true; plan: PreparedWritePlan }
  | { ok: false; outcome: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> };

export interface TieredWriteToolSpec {
  name: string;
  description: string;
  label: string;
  parameters: Record<string, unknown>;
  acceptedArgAliases?: readonly string[];
  defaultRiskTier: Exclude<AgentToolRiskTier, 'read' | 'tier_c'>;
  validateArgs: (args: Record<string, unknown>) => AgentToolValidationResult;
  prepare: (
    normalizedArgs: Record<string, unknown>,
    snapshot: DBData,
    ctx: AgentToolContext,
    nowIso: string,
  ) => PrepareWriteResult;
  prepareAsync?: (
    normalizedArgs: Record<string, unknown>,
    snapshot: DBData,
    ctx: AgentToolContext,
    nowIso: string,
    approved?: boolean,
  ) => Promise<PrepareWriteResult>;
}

export interface SoftDeleteToolSpec<
  TCollection extends UndoArrayEntityDomain,
  TEntity extends UndoEntityRecord & { id: string; updatedAt?: string; deletedAt?: string | null },
> {
  name: string;
  description: string;
  label: string;
  collection: TCollection;
  parameters: Record<string, unknown>;
  acceptedArgAliases?: readonly string[];
  validateArgs: (args: Record<string, unknown>) => AgentToolValidationResult;
  resolveTarget: (
    args: Record<string, unknown>,
    snapshot: DBData,
    ctx: AgentToolContext,
    nowIso: string,
  ) =>
    | { ok: true; target: TEntity }
    | { ok: false; outcome: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> };
  buildSummary: (target: TEntity, snapshot: DBData) => string;
  buildDoneSummary: (target: TEntity, draft: DBData) => string;
  resultKey: string;
  patchDeleted?: (prev: TEntity, nowIso: string) => TEntity;
}

export interface DbWriteToolFactory {
  deps: WriteToolsDeps;
  buildWriteTool: (spec: TieredWriteToolSpec) => AgentRegisteredTool;
  defineSoftDeleteTool: <
    TCollection extends UndoArrayEntityDomain,
    TEntity extends UndoEntityRecord & { id: string; updatedAt?: string; deletedAt?: string | null },
  >(
    spec: SoftDeleteToolSpec<TCollection, TEntity>,
  ) => AgentRegisteredTool;
  createTierCGuardTool: (name: string, description: string) => AgentRegisteredTool;
}

const formatVersionConflictMessage = (conflicts: readonly VersionConflict[]): string =>
  formatUserFacingConflictMessage(conflicts);

const rememberBounded = <T>(map: Map<string, T>, key: string, value: T, maxSize = 1000): void => {
  if (map.size >= maxSize && !map.has(key)) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
};

const rememberBoundedSet = (set: Set<string>, key: string, maxSize = 2000): void => {
  if (set.size >= maxSize && !set.has(key)) {
    const oldestKey = set.values().next().value;
    if (oldestKey !== undefined) {
      set.delete(oldestKey);
    }
  }
  set.add(key);
};

const resolveStoredExpectedVersions = (
  ctx: AgentToolContext,
  args: Record<string, unknown>,
  idempotencyKey: string,
  toolCallId: string,
  pendingByKey: Map<string, AgentExpectedVersion[]>,
  pendingByCall: Map<string, AgentExpectedVersion[]>,
  getExpectedVersions?: WriteToolsDeps['getExpectedVersions'],
): AgentExpectedVersion[] | undefined => {
  const runtimeCtx = ctx as RuntimeContextWithVersions;
  if (
    toolCallId.length > 0
    && runtimeCtx.expectedVersionsByToolCallId
    && Array.isArray(runtimeCtx.expectedVersionsByToolCallId[toolCallId])
  ) {
    return runtimeCtx.expectedVersionsByToolCallId[toolCallId];
  }
  if (Array.isArray(runtimeCtx.expectedVersions)) {
    return runtimeCtx.expectedVersions;
  }
  const fromDeps = getExpectedVersions?.(idempotencyKey, toolCallId);
  if (Array.isArray(fromDeps)) {
    return fromDeps;
  }
  const fromPending =
    pendingByKey.get(idempotencyKey)
    ?? (toolCallId.length > 0 ? pendingByCall.get(`${ctx.runId}:${toolCallId}`) : undefined);
  if (Array.isArray(fromPending)) {
    return fromPending;
  }
  if (Array.isArray(args.expectedVersions)) {
    return args.expectedVersions as AgentExpectedVersion[];
  }
  return undefined;
};

const detectTargetSwapInVersionSet = (
  storedExpectedVersions: readonly AgentExpectedVersion[],
  currentExpectedVersions: readonly AgentExpectedVersion[],
): boolean => {
  const storedTargetKeys = new Set(
    storedExpectedVersions
      .filter(
        (item) =>
          typeof item.collection === 'string'
          && typeof item.entityId === 'string'
          && item.entityId.trim().length > 0,
      )
      .map((item) => `${item.collection}:${item.entityId.trim()}`),
  );
  return currentExpectedVersions.some((currentVer) => {
    const entityId = currentVer.entityId.trim();
    if (!entityId) {
      return false;
    }
    if (storedTargetKeys.has(`${currentVer.collection}:${entityId}`)) {
      return false;
    }
    if (storedExpectedVersions.length > 0) {
      return true;
    }
    return (
      (currentVer.expectedUpdatedAt !== undefined && currentVer.expectedUpdatedAt !== null)
      || (currentVer.expectedContentHash !== undefined && currentVer.expectedContentHash !== null)
    );
  });
};

const detectTargetSwap = (
  storedExpectedVersions: readonly AgentExpectedVersion[],
  currentExpectedVersions: readonly AgentExpectedVersion[],
): boolean => {
  const storedPrimary = storedExpectedVersions.filter((item) => item.role !== 'side_effect');
  const currentPrimary = currentExpectedVersions.filter((item) => item.role !== 'side_effect');
  if (storedPrimary.length > 0 && currentPrimary.length === 0) {
    return true;
  }
  return (
    detectTargetSwapInVersionSet(storedPrimary, currentPrimary)
    || detectTargetSwapInVersionSet(storedExpectedVersions, currentExpectedVersions)
  );
};

const isApprovedContext = (
  ctx: AgentToolContext,
  toolCallId: string,
  idempotencyKey: string,
): boolean =>
  ctx.bypassHitlWithSnapshot === true
  || (toolCallId.length > 0 && Boolean(ctx.approvedToolCallIds?.has(toolCallId)))
  || Boolean(ctx.approvedIdempotencyKeys?.has(idempotencyKey));

/**
 * 构建 DB 域统一写工具中间件工厂（Risk / AllowedTools / Abort / Wellness / Idempotency / OCC / PostWriteCheck）。
 */
export const createDbWriteToolFactory = (deps: WriteToolsDeps): DbWriteToolFactory => {
  const createId = deps.createId ?? (() => randomUUID());
  const nowFallback = deps.now ?? (() => new Date().toISOString());

  const pendingExpectedVersionsByKey = new Map<string, AgentExpectedVersion[]>();
  const pendingExpectedVersionsByRunCall = new Map<string, AgentExpectedVersion[]>();
  const executedIdempotencyKeys = new Set<string>();

  const rememberPendingVersions = (
    key: string,
    runCallKey: string | null,
    versions: AgentExpectedVersion[],
  ): void => {
    rememberBounded(pendingExpectedVersionsByKey, key, versions, 1000);
    if (runCallKey) {
      rememberBounded(pendingExpectedVersionsByRunCall, runCallKey, versions, 1000);
    }
  };

  const createTierCGuardTool = (
    name: string,
    description: string,
  ): AgentRegisteredTool => ({
    definition: {
      name,
      description,
      parameters: buildObjectSchema([], {
        reason: { type: 'string' },
      }),
    },
    riskTier: 'tier_c',
    readOnly: false,
    validateArgs: (args) => ({ ok: true, normalized: args }),
    execute: async () =>
      blockedOutcome(
        'tier_c_forbidden',
        '出于数据与隐私安全考虑，助手不允许执行这项高风险操作。',
        false,
      ),
  });

  const buildWriteTool = (spec: TieredWriteToolSpec): AgentRegisteredTool => ({
    definition: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
    riskTier: spec.defaultRiskTier,
    readOnly: false,
    ...(spec.acceptedArgAliases ? { acceptedArgAliases: spec.acceptedArgAliases } : {}),
    validateArgs: spec.validateArgs,
    execute: async (rawArgs, ctx): Promise<AgentToolExecutionOutcome> => {
      const preClassification = classifyWriteRisk({
        toolName: spec.name,
        args: rawArgs,
        isProactiveSuggestion: ctx.isProactiveSuggestion,
      });
      if (preClassification === 'tier_c') {
        return blockedOutcome(
          'tier_c_forbidden',
          '出于数据与隐私安全考虑，助手不允许执行这项高风险操作。',
          false,
        );
      }

      if (ctx.allowedTools !== undefined && !ctx.allowedTools.has(spec.name)) {
        return blockedOutcome(
          'tool_not_allowed',
          `当前对话状态下暂不允许执行「${formatToolDisplayName(spec.name)}」。`,
          false,
        );
      }

      if (ctx.signal?.aborted) {
        return blockedOutcome('error', '当前运行已取消，未执行写入。', false);
      }

      if (isWellnessWriteTool(spec.name)) {
        const preSnapshot = deps.getSnapshot();
        if (isWellnessWriteBlocked(spec.name, preSnapshot.settings)) {
          return blockedOutcome('permission_denied', WELLNESS_WRITE_BLOCKED_MESSAGE, false);
        }
      }

      const validation = spec.validateArgs(rawArgs);
      if (!validation.ok) {
        return blockedOutcome('invalid_args', validation.error, true);
      }
      const normalizedArgs = validation.normalized;

      if (findSensitiveCredentialInArgs(normalizedArgs).matched) {
        return blockedOutcome('permission_denied', SENSITIVE_CREDENTIAL_BLOCK_MESSAGE, false);
      }

      const nowIso = ctx.nowIso?.trim() ? ctx.nowIso.trim() : nowFallback();
      const toolCallId = ctx.currentToolCallId?.trim() ?? '';
      const idempotencyKey =
        ctx.idempotencyKey?.trim()
        || computeIdempotencyKey(ctx.runId, toolCallId, spec.name, normalizedArgs);

      if (
        deps.hasExecutedIdempotencyKey?.(idempotencyKey)
        || executedIdempotencyKeys.has(idempotencyKey)
      ) {
        return blockedOutcome(
          'duplicate_idempotency',
          '这项操作刚刚已经执行过了，已自动防止重复保存。',
          false,
        );
      }

      const approved = isApprovedContext(ctx, toolCallId, idempotencyKey);
      const snapshot = deps.getSnapshot();
      const runCallKey = toolCallId.length > 0 ? `${ctx.runId}:${toolCallId}` : null;

      const storedExpectedVersions = approved
        ? resolveStoredExpectedVersions(
          ctx,
          rawArgs,
          idempotencyKey,
          toolCallId,
          pendingExpectedVersionsByKey,
          pendingExpectedVersionsByRunCall,
          deps.getExpectedVersions,
        )
        : undefined;

      if (approved && storedExpectedVersions && storedExpectedVersions.length > 0) {
        const occCheck = await verifyExpectedVersions({
          snapshot,
          expectedVersions: storedExpectedVersions,
        });
        if (!occCheck.ok) {
          return blockedOutcome(
            'version_conflict',
            formatVersionConflictMessage(occCheck.conflicts),
            false,
          );
        }
      }

      const prepared = spec.prepareAsync
        ? await spec.prepareAsync(normalizedArgs, snapshot, ctx, nowIso, approved)
        : spec.prepare(normalizedArgs, snapshot, ctx, nowIso);
      if (!prepared.ok) {
        return prepared.outcome;
      }

      const effectiveSnapshot = spec.prepareAsync ? deps.getSnapshot() : snapshot;
      const { plan } = prepared;
      const hitlRisk = classifyWriteRisk({
        toolName: spec.name,
        args: normalizedArgs,
        isProactiveSuggestion: ctx.isProactiveSuggestion,
        targetCount: plan.targetCount,
        overwritesExisting: plan.overwritesExisting,
        autoLowRiskWrites: ctx.autoLowRiskWrites ?? effectiveSnapshot.settings?.ai?.autoLowRiskWrites,
      });

      if (hitlRisk === 'tier_c') {
        return blockedOutcome(
          'tier_c_forbidden',
          '出于数据与隐私安全考虑，助手不允许执行这项高风险操作。',
          false,
        );
      }

      const autoLowRiskWrites = ctx.autoLowRiskWrites ?? effectiveSnapshot.settings?.ai?.autoLowRiskWrites;
      const resolvedRiskTier: Exclude<AgentToolRiskTier, 'read' | 'tier_c'> =
        spec.defaultRiskTier === 'tier_b' || hitlRisk === 'tier_b' || autoLowRiskWrites === false
          ? 'tier_b'
          : 'tier_a';

      const expectedVersions = captureExpectedVersions(effectiveSnapshot, plan.versionRefs);

      if (
        approved
        && storedExpectedVersions !== undefined
        && (plan.versionRefs.length > 0 || storedExpectedVersions.length > 0)
      ) {
        if (detectTargetSwap(storedExpectedVersions, expectedVersions)) {
          return blockedOutcome(
            'version_conflict',
            '待确认操作的目标记录已变化，与审批前不一致，请取消后重新发起。',
            false,
          );
        }
      }

      if (resolvedRiskTier === 'tier_b' && !approved) {
        rememberPendingVersions(idempotencyKey, runCallKey, expectedVersions);
        return {
          kind: 'needs_approval',
          draft: {
            toolCallId,
            toolName: spec.name,
            riskTier: 'tier_b',
            label: plan.label,
            summary: plan.summary,
            args: normalizedArgs,
            expectedVersions,
            idempotencyKey,
          },
        };
      }

      const expectedVersionsToVerify = approved
        ? (storedExpectedVersions ?? expectedVersions)
        : [];

      let pendingAfterCommit: (() => Promise<void> | void) | undefined;
      const outcome = await deps.mutateDB<AgentToolExecutionOutcome>((draft) => {
        if (resolvedRiskTier === 'tier_b' && expectedVersionsToVerify.length > 0) {
          const draftOcc = verifyExpectedVersionsSync(draft, expectedVersionsToVerify);
          if (!draftOcc.ok) {
            return {
              changedKeys: [],
              result: blockedOutcome(
                'version_conflict',
                formatVersionConflictMessage(draftOcc.conflicts),
                false,
              ),
            };
          }
        }

        const mutation = plan.mutate(draft, nowIso, createId);
        pendingAfterCommit = mutation.afterCommit;
        return {
          changedKeys: mutation.changedKeys,
          result: {
            kind: 'ok',
            data: mutation.data,
            summary: mutation.summary,
            ...(mutation.undoToken ? { undoToken: mutation.undoToken } : {}),
            mutatedCollections: mutation.mutatedCollections,
          },
        };
      }, ctx);

      if (outcome.kind === 'ok') {
        pendingExpectedVersionsByKey.delete(idempotencyKey);
        if (runCallKey) {
          pendingExpectedVersionsByRunCall.delete(runCallKey);
        }
        if (resolvedRiskTier === 'tier_b' || toolCallId.length > 0) {
          rememberBoundedSet(executedIdempotencyKeys, idempotencyKey);
        }
        const postCommitWarnings: string[] = [];
        if (pendingAfterCommit) {
          try {
            await pendingAfterCommit();
          } catch (error) {
            const safeMsg = toUserFriendlyErrorMessage(error, '后续同步未完成');
            console.warn('[toolMiddleware] afterCommit hook failed after DB commit:', safeMsg);
            postCommitWarnings.push(`记录已保存，但后续同步未完成（${safeMsg}）`);
          }
        }
        let nextUndoToken = outcome.undoToken;
        if (outcome.undoToken) {
          try {
            nextUndoToken = attachPostWriteCheckToUndoToken(deps.getSnapshot(), outcome.undoToken);
          } catch (error) {
            const safeMsg = toUserFriendlyErrorMessage(error, '撤销校验信息生成失败');
            console.warn('[toolMiddleware] attachPostWriteCheckToUndoToken failed after DB commit:', safeMsg);
            postCommitWarnings.push('记录已保存，但附加撤销校验信息失败，撤销时请留意最新状态');
          }
        }
        const nextSummary = postCommitWarnings.length > 0
          ? `${outcome.summary}（提示：${postCommitWarnings.join('；')}）`
          : outcome.summary;
        return {
          ...outcome,
          summary: nextSummary,
          ...(nextUndoToken ? { undoToken: nextUndoToken } : {}),
        };
      }

      return outcome;
    },
  });

  const defineSoftDeleteTool = <
    TCollection extends UndoArrayEntityDomain,
    TEntity extends UndoEntityRecord & { id: string; updatedAt?: string; deletedAt?: string | null },
  >(
    spec: SoftDeleteToolSpec<TCollection, TEntity>,
  ): AgentRegisteredTool =>
    buildWriteTool({
      name: spec.name,
      description: spec.description,
      label: spec.label,
      defaultRiskTier: 'tier_b',
      parameters: spec.parameters,
      ...(spec.acceptedArgAliases ? { acceptedArgAliases: spec.acceptedArgAliases } : {}),
      validateArgs: spec.validateArgs,
      prepare: (args, snapshot, ctx, nowIso) => {
        const resolved = spec.resolveTarget(args, snapshot, ctx, nowIso);
        if (!resolved.ok) {
          return resolved;
        }
        const { target } = resolved;
        return {
          ok: true,
          plan: {
            versionRefs: [{ collection: spec.collection, entityId: target.id }],
            targetCount: 1,
            label: spec.label,
            summary: spec.buildSummary(target, snapshot),
            mutate: (draft, writeNowIso) => {
              const list = (draft[spec.collection] ?? []) as unknown as TEntity[];
              const idx = list.findIndex((item) => item.id === target.id && !item.deletedAt);
              if (idx < 0) {
                return {
                  changedKeys: [],
                  data: { missing: true, id: target.id },
                  summary: `记录已不存在：${target.id}`,
                  mutatedCollections: [],
                };
              }
              const prev = list[idx];
              const deleted: TEntity = spec.patchDeleted
                ? spec.patchDeleted(prev, writeNowIso)
                : ({ ...prev, updatedAt: writeNowIso, deletedAt: writeNowIso } as TEntity);
              (draft[spec.collection] as unknown as TEntity[]) = list.map((item, i) =>
                i === idx ? deleted : item,
              );
              return {
                changedKeys: [spec.collection],
                data: { [spec.resultKey]: deleted },
                summary: spec.buildDoneSummary(prev, draft),
                undoToken: serializeTypedUndoToken({
                  kind: 'restore-soft-delete',
                  domain: spec.collection,
                  previousSnapshot: prev,
                }),
                mutatedCollections: [spec.collection],
              };
            },
          },
        };
      },
    });

  return {
    deps,
    buildWriteTool,
    defineSoftDeleteTool,
    createTierCGuardTool,
  };
};

// ── 通用非 DB 域（Notes / Memory / FocusControl）统一写中间件 ───────────────────

export interface ScopedWritePlan {
  label: string;
  summary: string;
  draftArgs: Record<string, unknown>;
  expectedVersions: AgentExpectedVersion[];
  /** 可选额外并发校验指纹（如目录文件列表哈希、笔记元数据哈希、回收站清单哈希）。 */
  customOccToken?: string;
  targetCount?: number;
  overwritesExisting?: boolean;
  execute: () => Promise<AgentToolExecutionOutcome>;
}

export type PrepareScopedWriteResult =
  | { ok: true; plan: ScopedWritePlan }
  | { ok: false; outcome: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> };

export interface RunScopedWriteInput {
  toolName: string;
  defaultRiskTier: Exclude<AgentToolRiskTier, 'read' | 'tier_c'>;
  rawArgs: Record<string, unknown>;
  normalizedArgs: Record<string, unknown>;
  ctx: AgentToolContext;
  beforeGuard?: () => Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> | null;
  verifyResumeOcc?: (input: {
    storedExpectedVersions?: AgentExpectedVersion[];
    storedCustomOccToken?: string;
  }) => Promise<Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> | null>;
  prepare: (approved: boolean) => Promise<PrepareScopedWriteResult>;
}

export interface ScopedWriteMiddleware {
  run: (input: RunScopedWriteInput) => Promise<AgentToolExecutionOutcome>;
}

/**
 * 为非 DB 写工具（Notes / Memory 等）提供与 DB 写工具一致的统一执行中间件：
 * Tier C 拦截 -> allowedTools -> signal -> 自定义前置守卫（如无痕模式）-> 内容感知幂等去重 ->
 * 审批恢复 OCC 校验 -> 目标防调包校验 -> Tier B 暂停草稿 -> 执行与幂等登记。
 */
export const createScopedWriteMiddleware = (): ScopedWriteMiddleware => {
  const pendingExpectedVersionsByKey = new Map<string, AgentExpectedVersion[]>();
  const pendingExpectedVersionsByRunCall = new Map<string, AgentExpectedVersion[]>();
  const pendingCustomTokenByKey = new Map<string, string>();
  const pendingCustomTokenByRunCall = new Map<string, string>();
  const executedIdempotencyKeys = new Set<string>();

  return {
    run: async (input): Promise<AgentToolExecutionOutcome> => {
      const { toolName, defaultRiskTier, rawArgs, normalizedArgs, ctx } = input;

      const preClassification = classifyWriteRisk({
        toolName,
        args: rawArgs,
        isProactiveSuggestion: ctx.isProactiveSuggestion,
      });
      if (preClassification === 'tier_c') {
        return blockedOutcome(
          'tier_c_forbidden',
          '出于数据与隐私安全考虑，助手不允许执行这项高风险操作。',
          false,
        );
      }

      if (ctx.allowedTools !== undefined && !ctx.allowedTools.has(toolName)) {
        return blockedOutcome(
          'tool_not_allowed',
          `当前对话状态下暂不允许执行「${formatToolDisplayName(toolName)}」。`,
          false,
        );
      }

      if (ctx.signal?.aborted) {
        return blockedOutcome('error', '当前运行已取消，未执行写入。', false);
      }

      if (findSensitiveCredentialInArgs(normalizedArgs).matched) {
        return blockedOutcome('permission_denied', SENSITIVE_CREDENTIAL_BLOCK_MESSAGE, false);
      }

      const preBlocked = input.beforeGuard?.();
      if (preBlocked) {
        return preBlocked;
      }

      const toolCallId = ctx.currentToolCallId?.trim() ?? '';
      const idempotencyKey =
        ctx.idempotencyKey?.trim()
        || computeIdempotencyKey(ctx.runId, toolCallId, toolName, normalizedArgs);

      if (executedIdempotencyKeys.has(idempotencyKey)) {
        return blockedOutcome(
          'duplicate_idempotency',
          '这项操作刚刚已经执行过了，已自动防止重复保存。',
          false,
        );
      }

      const approved = isApprovedContext(ctx, toolCallId, idempotencyKey);
      const runCallKey = toolCallId.length > 0 ? `${ctx.runId}:${toolCallId}` : null;

      const storedExpectedVersions = approved
        ? resolveStoredExpectedVersions(
          ctx,
          rawArgs,
          idempotencyKey,
          toolCallId,
          pendingExpectedVersionsByKey,
          pendingExpectedVersionsByRunCall,
        )
        : undefined;
      const storedCustomOccToken = approved
        ? (ctx.customOccToken
          ?? pendingCustomTokenByKey.get(idempotencyKey)
          ?? (runCallKey ? pendingCustomTokenByRunCall.get(runCallKey) : undefined))
        : undefined;

      if (
        approved
        && input.verifyResumeOcc
        && (
          (storedExpectedVersions !== undefined && storedExpectedVersions.length > 0)
          || storedCustomOccToken !== undefined
        )
      ) {
        const occFailure = await input.verifyResumeOcc({
          storedExpectedVersions,
          storedCustomOccToken,
        });
        if (occFailure) {
          return occFailure;
        }
      }

      const prepared = await input.prepare(approved);
      if (!prepared.ok) {
        return prepared.outcome;
      }

      const { plan } = prepared;
      const hitlRisk = classifyWriteRisk({
        toolName,
        args: normalizedArgs,
        isProactiveSuggestion: ctx.isProactiveSuggestion,
        targetCount: plan.targetCount,
        overwritesExisting: plan.overwritesExisting,
        autoLowRiskWrites: ctx.autoLowRiskWrites,
      });
      if (hitlRisk === 'tier_c') {
        return blockedOutcome(
          'tier_c_forbidden',
          '出于数据与隐私安全考虑，助手不允许执行这项高风险操作。',
          false,
        );
      }

      const resolvedRiskTier: Exclude<AgentToolRiskTier, 'read' | 'tier_c'> =
        defaultRiskTier === 'tier_b' || hitlRisk === 'tier_b' || ctx.autoLowRiskWrites === false
          ? 'tier_b'
          : 'tier_a';

      if (
        approved
        && storedExpectedVersions !== undefined
        && (plan.expectedVersions.length > 0 || storedExpectedVersions.length > 0)
      ) {
        if (detectTargetSwap(storedExpectedVersions, plan.expectedVersions)) {
          return blockedOutcome(
            'version_conflict',
            '待确认操作的目标记录已变化，与审批前不一致，请取消后重新发起。',
            false,
          );
        }
      }

      if (resolvedRiskTier === 'tier_b' && !approved) {
        rememberBounded(pendingExpectedVersionsByKey, idempotencyKey, plan.expectedVersions, 1000);
        if (runCallKey) {
          rememberBounded(pendingExpectedVersionsByRunCall, runCallKey, plan.expectedVersions, 1000);
        }
        if (plan.customOccToken !== undefined) {
          rememberBounded(pendingCustomTokenByKey, idempotencyKey, plan.customOccToken, 1000);
          if (runCallKey) {
            rememberBounded(pendingCustomTokenByRunCall, runCallKey, plan.customOccToken, 1000);
          }
        }
        const draft: AgentPendingActionDraft = {
          toolCallId,
          toolName,
          riskTier: 'tier_b',
          label: plan.label,
          summary: plan.summary,
          args: plan.draftArgs,
          expectedVersions: plan.expectedVersions,
          idempotencyKey,
          ...(plan.customOccToken !== undefined ? { customOccToken: plan.customOccToken } : {}),
        };
        return { kind: 'needs_approval', draft };
      }

      const outcome = await plan.execute();
      if (outcome.kind === 'ok') {
        pendingExpectedVersionsByKey.delete(idempotencyKey);
        pendingCustomTokenByKey.delete(idempotencyKey);
        if (runCallKey) {
          pendingExpectedVersionsByRunCall.delete(runCallKey);
          pendingCustomTokenByRunCall.delete(runCallKey);
        }
        if (resolvedRiskTier === 'tier_b' || toolCallId.length > 0) {
          rememberBoundedSet(executedIdempotencyKeys, idempotencyKey);
        }
      }

      return outcome;
    },
  };
};
