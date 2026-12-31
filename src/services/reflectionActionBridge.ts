import type { ReflectionLetter } from '../types';
import type { AIActionExecution, AIActionProposal } from '../types/ai';
import { resolveReflectionActionPlanDate } from './reflectionWindow';
import {
  listActiveReflectionLetters,
  updateReflectionLetterAction,
  type UpdateReflectionLetterActionExpected,
  type UpdateReflectionLetterActionResult,
} from '../commands/reflectionLetters';
import { saveTask, softDeleteTask } from '../commands/tasks';
import { sanitizeTaskTitle } from '../shared/taskTitle';
import { readRawDbSnapshot } from './dbSnapshot';
import { readSettingsSnapshot } from './settingsSnapshot';

/**
 * 反思信行动 × 统一动作总线的桥接层。
 * 聊天确认链路与周复盘中心历史信件操作共用同一份构造/回写逻辑，
 * 提案 id 前缀 `reflection-action:{letterId}` 是两个宿主反查信件的协议。
 */

export const REFLECTION_ACTION_PROPOSAL_PREFIX = 'reflection-action:';

/** 独立宿主（非聊天会话）使用的虚拟会话 id，聊天内由编排器传真实会话 id。 */
export const REFLECTION_ACTION_SESSION_ID = 'reflection-letter';

export const isReflectionProposalId = (proposalId: string): boolean =>
  proposalId.startsWith(REFLECTION_ACTION_PROPOSAL_PREFIX);

export const parseReflectionLetterId = (proposalId: string): string | undefined => {
  if (!isReflectionProposalId(proposalId)) {
    return undefined;
  }
  const letterId = proposalId.slice(REFLECTION_ACTION_PROPOSAL_PREFIX.length);
  return letterId || undefined;
};

export const getReflectionActionPlanDate = (
  letter: ReflectionLetter,
  dayStartHour?: number,
): string => resolveReflectionActionPlanDate(letter.weekEnd, dayStartHour);

export interface ReflectionProposalBuildContext {
  sessionId: string;
  messageId: string;
  nowIso: string;
  dayStartHour?: number;
}

export const buildReflectionLetterProposal = (
  letter: ReflectionLetter,
  finalTitle: string,
  context: ReflectionProposalBuildContext,
): AIActionProposal => {
  const planDate = getReflectionActionPlanDate(letter, context.dayStartHour);
  return {
    id: `${REFLECTION_ACTION_PROPOSAL_PREFIX}${letter.id}`,
    sessionId: context.sessionId,
    messageId: context.messageId,
    toolName: 'task.create',
    title: '把本周行动写入任务管理',
    summary: `创建任务「${finalTitle}」，计划日期 ${planDate}`,
    arguments: {
      title: finalTitle,
      ...(letter.suggestedAction.note ? { description: letter.suggestedAction.note } : {}),
      planDate,
    },
    preview: {
      targetLabel: '任务管理',
      fieldChanges: [
        { field: 'title', label: '任务标题', before: null, after: finalTitle },
        { field: 'planDate', label: '计划日期', before: null, after: planDate },
      ],
      impactSummary: '写入后可在任务管理查看；撤销会把任务移入回收站',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 1,
    targetRefs: [],
    createdAt: context.nowIso,
    status: 'pending',
  };
};

export const readTaskCreateRollbackTaskId = (undoPayload: unknown): string | undefined => {
  if (!undoPayload || typeof undoPayload !== 'object' || Array.isArray(undoPayload)) {
    return undefined;
  }
  const payload = undoPayload as Record<string, unknown>;
  return payload.kind === 'create-rollback'
    && payload.domain === 'task'
    && typeof payload.recordId === 'string'
    ? payload.recordId
    : undefined;
};

export interface ReflectionProposalConfirmedInput {
  letterId: string;
  execution: AIActionExecution;
  /** 聊天内按提案原样确认时不传；周复盘中心改写确认时传最终标题。 */
  finalTitle?: string;
  nowIso?: string;
}

/** 执行成功后把结果回写信件（确认状态 + 任务句柄 + 撤销句柄）。 */
export const applyReflectionProposalConfirmed = async (
  input: ReflectionProposalConfirmedInput,
): Promise<void> => {
  const confirmedTaskId = readTaskCreateRollbackTaskId(input.execution.undoPayload);
  await updateReflectionLetterAction(
    input.letterId,
    {
      status: 'confirmed',
      rewrittenTitle: undefined,
      ...(confirmedTaskId ? { confirmedTaskId } : {}),
      actionExecutionId: input.execution.id,
    },
    input.nowIso ?? new Date().toISOString(),
  );
};

/** 改写确认（周复盘中心）：标题由用户改写过，信内保留改写版本。 */
export const applyReflectionProposalRewritten = async (
  input: ReflectionProposalConfirmedInput & { finalTitle: string },
): Promise<void> => {
  const confirmedTaskId = readTaskCreateRollbackTaskId(input.execution.undoPayload);
  await updateReflectionLetterAction(
    input.letterId,
    {
      status: 'rewritten',
      rewrittenTitle: input.finalTitle,
      ...(confirmedTaskId ? { confirmedTaskId } : {}),
      actionExecutionId: input.execution.id,
    },
    input.nowIso ?? new Date().toISOString(),
  );
};

export const applyReflectionProposalRejected = async (
  letterId: string,
  nowIso?: string,
  expected?: UpdateReflectionLetterActionExpected,
): Promise<UpdateReflectionLetterActionResult> => {
  const iso = nowIso ?? new Date().toISOString();
  const patch = {
    status: 'rejected' as const,
    rewrittenTitle: undefined,
  };
  if (expected) {
    return updateReflectionLetterAction(letterId, patch, iso, expected);
  }
  return updateReflectionLetterAction(letterId, patch, iso);
};

export const applyReflectionProposalUndone = async (
  letterId: string,
  nowIso?: string,
  expected?: UpdateReflectionLetterActionExpected,
): Promise<UpdateReflectionLetterActionResult> => {
  const iso = nowIso ?? new Date().toISOString();
  const patch = {
    status: 'suggested' as const,
    rewrittenTitle: undefined,
    confirmedTaskId: undefined,
    actionExecutionId: undefined,
  };
  if (expected) {
    return updateReflectionLetterAction(letterId, patch, iso, expected);
  }
  return updateReflectionLetterAction(letterId, patch, iso);
};

export interface ConfirmReflectionLetterActionResult {
  ok: boolean;
  reason?: string;
  conflict?: boolean;
  taskId?: string;
  execution?: AIActionExecution;
}

const inFlightLetterActionIds = new Set<string>();

const createReflectionTaskId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `reflection-task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
};

/**
 * 周复盘中心的完整确认流程（支持改写标题）：
 * 直接调用任务命令 `saveTask` 落库，再回写信件状态与 `confirmedTaskId`（不再依赖旧动作执行器）。
 */
export const confirmReflectionLetterAction = async (
  letter: ReflectionLetter,
  finalTitle: string,
  context: ReflectionProposalBuildContext,
): Promise<ConfirmReflectionLetterActionResult> => {
  if (letter.suggestedAction.status !== 'suggested') {
    return { ok: false, reason: '这份复盘的行动已经处理过了' };
  }
  if (inFlightLetterActionIds.has(letter.id)) {
    return { ok: false, reason: '正在处理这份复盘的行动，请稍候' };
  }
  const trimmedTitle = sanitizeTaskTitle(finalTitle);
  if (!trimmedTitle) {
    return { ok: false, reason: '行动内容不能为空，请填写具体行动后再保存' };
  }

  inFlightLetterActionIds.add(letter.id);
  try {
    if (typeof listActiveReflectionLetters === 'function') {
      const latestLetters = await listActiveReflectionLetters();
      const latestLetter = latestLetters.find((item) => item.id === letter.id);
      if (!latestLetter) {
        return { ok: false, reason: '这份复盘已不存在或已被删除，无法写入任务' };
      }
      if (latestLetter.generatedAt !== letter.generatedAt) {
        return { ok: false, reason: '本周复盘已被重新生成替换，请刷新后查看最新复盘再确认' };
      }
      if (latestLetter.suggestedAction.status !== 'suggested') {
        return { ok: false, reason: '这份复盘的行动已经处理过了' };
      }
      if (
        latestLetter.updatedAt !== letter.updatedAt
        || latestLetter.suggestedAction.title !== letter.suggestedAction.title
      ) {
        return { ok: false, reason: '这份复盘内容已变化，请刷新后再确认' };
      }
    }

    let resolvedDayStartHour = context.dayStartHour;
    if (resolvedDayStartHour === undefined && typeof window !== 'undefined') {
      const settings = await readSettingsSnapshot().catch(() => undefined);
      resolvedDayStartHour = settings?.schedule?.dayStartHour;
    }

    const normalizedOriginalTitle =
      sanitizeTaskTitle(letter.suggestedAction.title) || letter.suggestedAction.title.trim();
    const planDate = getReflectionActionPlanDate(letter, resolvedDayStartHour);
    const taskId = createReflectionTaskId();
    const saved = await saveTask(
      {
        id: taskId,
        title: trimmedTitle,
        ...(letter.suggestedAction.note ? { description: letter.suggestedAction.note } : {}),
        status: 'todo',
        planDate,
        startDate: planDate,
        dateMode: 'single',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: context.nowIso,
        updatedAt: context.nowIso,
      },
      context.nowIso,
    );
    const confirmedTaskId = saved?.task?.id ?? taskId;
    const persistedTitle = saved?.task?.title?.trim() || trimmedTitle;
    const isRewritten = persistedTitle !== normalizedOriginalTitle;

    const expected: UpdateReflectionLetterActionExpected = {
      status: 'suggested',
      generatedAt: letter.generatedAt,
      updatedAt: letter.updatedAt,
    };
    let updateResult: UpdateReflectionLetterActionResult | undefined;
    try {
      updateResult = await updateReflectionLetterAction(
        letter.id,
        isRewritten
          ? {
            status: 'rewritten',
            rewrittenTitle: persistedTitle,
            confirmedTaskId,
          }
          : {
            status: 'confirmed',
            rewrittenTitle: undefined,
            confirmedTaskId,
          },
        context.nowIso,
        expected,
      );
    } catch (error) {
      let rolledBack = false;
      try {
        const deleteRes = await Promise.resolve(softDeleteTask(confirmedTaskId, context.nowIso));
        rolledBack = deleteRes?.changed !== false;
      } catch {
        rolledBack = false;
      }
      if (!rolledBack) {
        const causeMsg = error instanceof Error && error.message ? `（${error.message}）` : '';
        throw new Error(`回写复盘状态失败且自动撤销刚创建的任务未成功${causeMsg}，请在任务列表中手动清理重复任务`);
      }
      throw error;
    }
    if (!updateResult?.changed) {
      let rolledBack = false;
      try {
        const deleteRes = await Promise.resolve(softDeleteTask(confirmedTaskId, context.nowIso));
        rolledBack = deleteRes?.changed !== false;
      } catch {
        rolledBack = false;
      }
      const rollbackSuffix = rolledBack
        ? '已自动撤销刚创建的任务'
        : '但自动撤销刚创建的任务失败，请在任务列表中手动清理重复任务';
      return {
        ok: false,
        reason: updateResult?.reason === 'not_found'
          ? `这份复盘在写入期间已被删除，${rollbackSuffix}`
          : `这份复盘在写入期间已被更新或替换，${rollbackSuffix}，请刷新后再确认`,
      };
    }

    return { ok: true, taskId: confirmedTaskId };
  } finally {
    inFlightLetterActionIds.delete(letter.id);
  }
};

/** 周复盘中心的完整撤销流程：先校验最新信件未删未替换及任务未遭后续手改，再原子回退信件状态并软删关联任务。 */
export const undoReflectionLetterAction = async (
  letter: ReflectionLetter,
  nowIso?: string,
  options?: { force?: boolean; dayStartHour?: number },
): Promise<ConfirmReflectionLetterActionResult> => {
  if (inFlightLetterActionIds.has(letter.id)) {
    return { ok: false, reason: '正在处理这份复盘的行动，请稍候' };
  }
  const confirmedTaskId = letter.suggestedAction.confirmedTaskId;
  if (!confirmedTaskId) {
    return { ok: false, reason: '没有找到可撤销的写入记录' };
  }

  inFlightLetterActionIds.add(letter.id);
  try {
    if (typeof listActiveReflectionLetters === 'function') {
      const latestLetters = await listActiveReflectionLetters();
      const latestLetter = latestLetters.find((item) => item.id === letter.id);
      if (!latestLetter) {
        return { ok: false, reason: '这份复盘已不存在或已被删除，无法撤销' };
      }
      if (latestLetter.generatedAt !== letter.generatedAt) {
        return { ok: false, reason: '本周复盘已被重新生成替换，无法撤销旧版复盘的行动写入' };
      }
      if (
        latestLetter.suggestedAction.status !== 'confirmed'
        && latestLetter.suggestedAction.status !== 'rewritten'
      ) {
        return { ok: false, reason: '这份复盘的行动当前不是已写入状态，无法撤销' };
      }
      if (latestLetter.suggestedAction.confirmedTaskId !== confirmedTaskId) {
        return { ok: false, reason: '这份复盘关联的任务记录已变化，请刷新后再操作' };
      }
      if (
        letter.suggestedAction.actionExecutionId !== undefined
        && latestLetter.suggestedAction.actionExecutionId !== letter.suggestedAction.actionExecutionId
      ) {
        return { ok: false, reason: '这份复盘的执行记录已变化，请刷新后再操作' };
      }
      if (latestLetter.updatedAt !== letter.updatedAt) {
        return { ok: false, reason: '这份复盘状态已变化，请刷新后再操作' };
      }
    }

    if (!options?.force && typeof window !== 'undefined') {
      const snapshot = await readRawDbSnapshot().catch(() => undefined);
      const targetTask = Array.isArray(snapshot?.tasks)
        ? snapshot.tasks.find((task) => task.id === confirmedTaskId && !task.deletedAt)
        : undefined;
      if (targetTask) {
        const expectedTitle = (
          letter.suggestedAction.status === 'rewritten' && letter.suggestedAction.rewrittenTitle
            ? letter.suggestedAction.rewrittenTitle
            : letter.suggestedAction.title
        ).trim();
        const normalizedExpectedTitle = sanitizeTaskTitle(expectedTitle) || expectedTitle;
        let resolvedDayStartHour = options?.dayStartHour;
        if (resolvedDayStartHour === undefined) {
          const settings = await readSettingsSnapshot().catch(() => undefined);
          resolvedDayStartHour = settings?.schedule?.dayStartHour;
        }
        const expectedPlanDate = getReflectionActionPlanDate(letter, resolvedDayStartHour);
        const modifiedByUser =
          targetTask.title.trim() !== normalizedExpectedTitle
          || targetTask.status !== 'todo'
          || (Boolean(targetTask.planDate) && targetTask.planDate !== expectedPlanDate)
          || (Boolean(targetTask.updatedAt) && Boolean(letter.updatedAt) && targetTask.updatedAt > letter.updatedAt);
        if (modifiedByUser) {
          return {
            ok: false,
            conflict: true,
            reason: '这条任务在创建后你又手动修改过，请确认后再撤销',
          };
        }
      }
    }

    const undoIso = nowIso ?? new Date().toISOString();
    const expected: UpdateReflectionLetterActionExpected = {
      status: letter.suggestedAction.status,
      confirmedTaskId,
      ...(letter.suggestedAction.actionExecutionId !== undefined
        ? { actionExecutionId: letter.suggestedAction.actionExecutionId }
        : {}),
      generatedAt: letter.generatedAt,
      updatedAt: letter.updatedAt,
    };
    const updateResult = await applyReflectionProposalUndone(letter.id, undoIso, expected);
    if (!updateResult?.changed) {
      return {
        ok: false,
        reason: updateResult?.reason === 'not_found'
          ? '这份复盘已不存在或已被删除，无法撤销'
          : '这份复盘在撤销期间已被更新或替换，未能完成撤销，请刷新列表',
      };
    }
    try {
      await softDeleteTask(confirmedTaskId, undoIso);
    } catch (error) {
      let rollbackOk = false;
      try {
        const rollbackResult = await Promise.resolve(
          updateReflectionLetterAction(
            letter.id,
            {
              status: letter.suggestedAction.status,
              confirmedTaskId,
              ...(letter.suggestedAction.rewrittenTitle !== undefined
                ? { rewrittenTitle: letter.suggestedAction.rewrittenTitle }
                : {}),
              ...(letter.suggestedAction.actionExecutionId !== undefined
                ? { actionExecutionId: letter.suggestedAction.actionExecutionId }
                : {}),
            },
            letter.updatedAt,
            {
              status: 'suggested',
              updatedAt: updateResult.letter?.updatedAt ?? undoIso,
              generatedAt: letter.generatedAt,
            },
          ),
        );
        rollbackOk = rollbackResult?.changed !== false;
      } catch {
        rollbackOk = false;
      }
      if (!rollbackOk) {
        const causeMsg = error instanceof Error && error.message ? `（${error.message}）` : '';
        throw new Error(`撤销关联任务失败且自动恢复复盘状态未成功${causeMsg}，请刷新列表核对任务与复盘状态`);
      }
      throw error;
    }
    return { ok: true, taskId: confirmedTaskId };
  } finally {
    inFlightLetterActionIds.delete(letter.id);
  }
};
