import dayjs from 'dayjs';
import type { ReflectionLetter } from '../types';
import type { AIActionExecution, AIActionProposal } from '../types/ai';
import { formatLogicalDate, isValidCalendarDate } from '../utils/logicalDate';
import {
  listActiveReflectionLetters,
  updateReflectionLetterAction,
} from '../commands/reflectionLetters';
import { executeAIActionProposal, undoAIActionExecution, isAIActionToolUndoable } from './aiActionExecutor';
import { decideAIActionExecutionMode } from './aiActionRiskPolicy';
import { aiChatRepository } from '../repositories/aiChatRepository';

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

export const getReflectionActionPlanDate = (letter: ReflectionLetter): string => {
  const parsed = isValidCalendarDate(letter.weekEnd) ? dayjs(letter.weekEnd) : dayjs(NaN);
  const base = parsed.isValid() ? parsed : dayjs(formatLogicalDate());
  return base.add(1, 'day').format('YYYY-MM-DD');
};

export interface ReflectionProposalBuildContext {
  sessionId: string;
  messageId: string;
  nowIso: string;
}

export const buildReflectionLetterProposal = (
  letter: ReflectionLetter,
  finalTitle: string,
  context: ReflectionProposalBuildContext,
): AIActionProposal => {
  const planDate = getReflectionActionPlanDate(letter);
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
): Promise<void> => {
  await updateReflectionLetterAction(
    letterId,
    { status: 'rejected' },
    nowIso ?? new Date().toISOString(),
  );
};

export const applyReflectionProposalUndone = async (
  letterId: string,
  nowIso?: string,
): Promise<void> => {
  await updateReflectionLetterAction(
    letterId,
    {
      status: 'suggested',
      confirmedTaskId: undefined,
      actionExecutionId: undefined,
    },
    nowIso ?? new Date().toISOString(),
  );
};

export interface ConfirmReflectionLetterActionResult {
  ok: boolean;
  reason?: string;
  execution?: AIActionExecution;
}

const inFlightLetterActionIds = new Set<string>();

/**
 * 周复盘中心的完整确认流程（支持改写标题）：
 * 构造提案 → 本地风险裁决 → 总线执行 → 持久化 → 回写信件。
 * 聊天内的确认不走这里（执行由聊天确认链路完成，回写走 applyReflectionProposalConfirmed）。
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
  inFlightLetterActionIds.add(letter.id);
  try {
    if (typeof listActiveReflectionLetters === 'function') {
      const latestLetters = await listActiveReflectionLetters();
      const latestLetter = latestLetters.find((item) => item.id === letter.id);
      if (latestLetter && latestLetter.suggestedAction.status !== 'suggested') {
        return { ok: false, reason: '这份复盘的行动已经处理过了' };
      }
    }
    const originalTitle = letter.suggestedAction.title;
    const isRewritten = finalTitle !== originalTitle;
    const proposal = buildReflectionLetterProposal(letter, finalTitle, context);
    // M7：真实撤销信号（执行器全部非 blocked 工具均携带 undoPayload）。
    const decision = decideAIActionExecutionMode(proposal, {
      undoAvailable: isAIActionToolUndoable(proposal.toolName),
    });
    if (decision.executionMode === 'blocked') {
      return { ok: false, reason: `这个动作没有通过本地安全校验：${decision.reason}` };
    }

    const planDate = getReflectionActionPlanDate(letter);
    const result = await executeAIActionProposal({
      proposal,
      activeDate: planDate,
      weekRange: { start: letter.weekStart, end: letter.weekEnd },
      executor: 'user-confirmed',
      nowIso: context.nowIso,
    });
    await aiChatRepository.saveProposals([result.proposal]);
    await aiChatRepository.saveExecution(result.execution);
    if (isRewritten) {
      await applyReflectionProposalRewritten({
        letterId: letter.id,
        execution: result.execution,
        finalTitle,
        nowIso: context.nowIso,
      });
    } else {
      await applyReflectionProposalConfirmed({
        letterId: letter.id,
        execution: result.execution,
        nowIso: context.nowIso,
      });
    }
    return { ok: true, execution: result.execution };
  } finally {
    inFlightLetterActionIds.delete(letter.id);
  }
};

/** 周复盘中心的完整撤销流程：按信上的执行句柄定位 → 撤销 → 提案置 undone → 信回 suggested。 */
export const undoReflectionLetterAction = async (
  letter: ReflectionLetter,
  nowIso?: string,
): Promise<ConfirmReflectionLetterActionResult> => {
  if (inFlightLetterActionIds.has(letter.id)) {
    return { ok: false, reason: '正在处理这份复盘的行动，请稍候' };
  }
  const executionId = letter.suggestedAction.actionExecutionId;
  if (!executionId) {
    return { ok: false, reason: '没有找到可撤销的写入记录' };
  }

  inFlightLetterActionIds.add(letter.id);
  try {
    const executions = await aiChatRepository.readAllExecutions();
    const execution = executions.find((item) => item.id === executionId);
    if (!execution || execution.undoneAt) {
      return { ok: false, reason: '没有找到可撤销的写入记录' };
    }

    const undone = await undoAIActionExecution(execution);
    await aiChatRepository.saveExecution(undone);
    await aiChatRepository.updateProposalStatus(execution.proposalId, { status: 'undone' });
    await applyReflectionProposalUndone(letter.id, nowIso ?? new Date().toISOString());
    return { ok: true, execution: undone };
  } finally {
    inFlightLetterActionIds.delete(letter.id);
  }
};
