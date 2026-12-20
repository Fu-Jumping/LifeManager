// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReflectionLetter } from '../types';
import type { AIActionExecution } from '../types/ai';

const executeAIActionProposalMock = vi.hoisted(() => vi.fn());
const undoAIActionExecutionMock = vi.hoisted(() => vi.fn());
const saveProposalsMock = vi.hoisted(() => vi.fn());
const saveExecutionMock = vi.hoisted(() => vi.fn());
const readAllExecutionsMock = vi.hoisted(() => vi.fn());
const updateProposalStatusMock = vi.hoisted(() => vi.fn());
const updateReflectionLetterActionMock = vi.hoisted(() => vi.fn());
const listActiveReflectionLettersMock = vi.hoisted(() => vi.fn());

vi.mock('../commands/reflectionLetters', () => ({
  updateReflectionLetterAction: updateReflectionLetterActionMock,
  listActiveReflectionLetters: listActiveReflectionLettersMock,
}));

vi.mock('./aiActionExecutor', () => ({
  executeAIActionProposal: executeAIActionProposalMock,
  undoAIActionExecution: undoAIActionExecutionMock,
  // M7（2026-10-28）：风险裁决调用点改消费真实撤销信号；测试按「工具可撤销」放行。
  isAIActionToolUndoable: vi.fn(() => true),
}));

vi.mock('../repositories/aiChatRepository', () => ({
  aiChatRepository: {
    saveProposals: saveProposalsMock,
    saveExecution: saveExecutionMock,
    readAllExecutions: readAllExecutionsMock,
    updateProposalStatus: updateProposalStatusMock,
  },
}));

import {
  applyReflectionProposalConfirmed,
  applyReflectionProposalRejected,
  applyReflectionProposalUndone,
  buildReflectionLetterProposal,
  confirmReflectionLetterAction,
  getReflectionActionPlanDate,
  isReflectionProposalId,
  parseReflectionLetterId,
  undoReflectionLetterAction,
} from './reflectionActionBridge';

const createLetter = (overrides: Partial<ReflectionLetter> = {}): ReflectionLetter => ({
  id: 'letter-1',
  weekStart: '2026-03-09',
  weekEnd: '2026-03-15',
  generatedAt: '2026-03-15T20:00:00.000Z',
  observations: [],
  suggestedAction: { title: '本周尝试 23:30 前入睡', status: 'suggested' },
  encouragement: '加油',
  privacyLevel: 'S1-local',
  derivedFrom: [],
  createdAt: '2026-03-15T20:00:00.000Z',
  updatedAt: '2026-03-15T20:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createExecution = (overrides: Partial<AIActionExecution> = {}): AIActionExecution => ({
  id: 'execution-1',
  proposalId: 'reflection-action:letter-1',
  executedAt: '2026-03-15T21:00:00.000Z',
  executor: 'user-confirmed',
  commandName: 'task.create',
  resultSummary: '已创建任务「本周尝试 23:30 前入睡」',
  undoAvailable: true,
  undoPayload: { kind: 'create-rollback', domain: 'task', recordId: 'task-1' },
  ...overrides,
});

describe('reflection proposal id protocol', () => {
  it('recognizes and parses reflection proposal ids only', () => {
    expect(isReflectionProposalId('reflection-action:letter-1')).toBe(true);
    expect(isReflectionProposalId('ai-action:other')).toBe(false);
    expect(parseReflectionLetterId('reflection-action:letter-1')).toBe('letter-1');
    expect(parseReflectionLetterId('reflection-action:')).toBeUndefined();
    expect(parseReflectionLetterId('ai-action:letter-1')).toBeUndefined();
  });
});

describe('buildReflectionLetterProposal', () => {
  it('builds a task.create proposal bound to the given session and message', () => {
    const letter = createLetter();
    const proposal = buildReflectionLetterProposal(letter, '改写后的行动', {
      sessionId: 'session-1',
      messageId: 'assistant-message-pending',
      nowIso: '2026-03-15T21:00:00.000Z',
    });

    expect(proposal).toMatchObject({
      id: 'reflection-action:letter-1',
      sessionId: 'session-1',
      messageId: 'assistant-message-pending',
      toolName: 'task.create',
      executionMode: 'confirm',
      riskLevel: 'low',
      status: 'pending',
    });
    expect(proposal.arguments).toMatchObject({
      title: '改写后的行动',
      planDate: '2026-03-16',
    });
    expect(getReflectionActionPlanDate(letter)).toBe('2026-03-16');
  });

  it('carries the action note as the task description when present', () => {
    const letter = createLetter({
      suggestedAction: { title: '行动', note: '只写行为语义', status: 'suggested' },
    });

    expect(buildReflectionLetterProposal(letter, '行动', {
      sessionId: 's',
      messageId: 'm',
      nowIso: '2026-03-15T21:00:00.000Z',
    }).arguments).toMatchObject({ description: '只写行为语义' });
  });

  it('CAL-10: falls back safely when letter.weekEnd is invalid', () => {
    const planDate = getReflectionActionPlanDate(createLetter({ weekEnd: '2026-02-31' }));
    expect(planDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(planDate).not.toContain('Invalid');
  });
});

describe('applyReflectionProposal* write-backs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateReflectionLetterActionMock.mockResolvedValue({ changed: true });
    listActiveReflectionLettersMock.mockResolvedValue([createLetter()]);
  });

  it('writes confirmed status with task and undo handles', async () => {
    await applyReflectionProposalConfirmed({
      letterId: 'letter-1',
      execution: createExecution(),
      nowIso: '2026-03-15T21:00:01.000Z',
    });

    expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
      'letter-1',
      {
        status: 'confirmed',
        confirmedTaskId: 'task-1',
        actionExecutionId: 'execution-1',
      },
      '2026-03-15T21:00:01.000Z',
    );
  });

  it('writes rejected status', async () => {
    await applyReflectionProposalRejected('letter-1', '2026-03-15T21:00:02.000Z');

    expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
      'letter-1',
      { status: 'rejected' },
      '2026-03-15T21:00:02.000Z',
    );
  });

  it('clears handles and returns to suggested on undo write-back', async () => {
    await applyReflectionProposalUndone('letter-1', '2026-03-16T09:00:00.000Z');

    expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
      'letter-1',
      {
        status: 'suggested',
        confirmedTaskId: undefined,
        actionExecutionId: undefined,
      },
      '2026-03-16T09:00:00.000Z',
    );
  });
});

describe('confirmReflectionLetterAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveProposalsMock.mockResolvedValue([]);
    saveExecutionMock.mockResolvedValue([]);
    updateReflectionLetterActionMock.mockResolvedValue({ changed: true });
    listActiveReflectionLettersMock.mockResolvedValue([createLetter()]);
  });

  it('runs the risk decision, executes through the bus and writes the letter back', async () => {
    executeAIActionProposalMock.mockResolvedValue({
      proposal: { id: 'reflection-action:letter-1', status: 'executed' },
      execution: createExecution(),
    });

    const result = await confirmReflectionLetterAction(createLetter(), '本周尝试 23:30 前入睡', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T21:00:00.000Z',
    });

    expect(result.ok).toBe(true);
    expect(executeAIActionProposalMock).toHaveBeenCalledTimes(1);
    const input = executeAIActionProposalMock.mock.calls[0][0];
    expect(input.proposal.toolName).toBe('task.create');
    expect(input.executor).toBe('user-confirmed');
    expect(saveProposalsMock).toHaveBeenCalledTimes(1);
    expect(saveExecutionMock).toHaveBeenCalledTimes(1);
    expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
      'letter-1',
      {
        status: 'confirmed',
        confirmedTaskId: 'task-1',
        actionExecutionId: 'execution-1',
      },
      '2026-03-15T21:00:00.000Z',
    );
  });

  it('marks rewritten status when the title differs from the original action', async () => {
    executeAIActionProposalMock.mockResolvedValue({
      proposal: { id: 'reflection-action:letter-1', status: 'executed' },
      execution: createExecution(),
    });

    await confirmReflectionLetterAction(createLetter(), '改成更合适的版本', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T21:00:00.000Z',
    });

    expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
      'letter-1',
      {
        status: 'rewritten',
        rewrittenTitle: '改成更合适的版本',
        confirmedTaskId: 'task-1',
        actionExecutionId: 'execution-1',
      },
      '2026-03-15T21:00:00.000Z',
    );
  });

  it('refuses without executing when the local risk decision blocks', async () => {
    // 空标题使提案参数不满足 task.create 合同 → 本地裁决 blocked。
    const result = await confirmReflectionLetterAction(createLetter(), '', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T21:00:00.000Z',
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('本地');
    expect(executeAIActionProposalMock).not.toHaveBeenCalled();
    expect(updateReflectionLetterActionMock).not.toHaveBeenCalled();
  });

  it('rejects concurrent duplicate confirmations and already-handled letters', async () => {
    let releaseFirst!: () => void;
    executeAIActionProposalMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        releaseFirst = () => resolve({
          proposal: { id: 'reflection-action:letter-1', status: 'executed' },
          execution: createExecution(),
        });
      }),
    );

    const firstPromise = confirmReflectionLetterAction(createLetter(), '行动', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T21:00:00.000Z',
    });
    const duplicateResult = await confirmReflectionLetterAction(createLetter(), '行动', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T21:00:00.000Z',
    });
    expect(duplicateResult.ok).toBe(false);
    releaseFirst();
    const firstResult = await firstPromise;
    expect(firstResult.ok).toBe(true);
    expect(executeAIActionProposalMock).toHaveBeenCalledTimes(1);

    listActiveReflectionLettersMock.mockResolvedValueOnce([
      createLetter({ suggestedAction: { title: '行动', status: 'confirmed' } }),
    ]);
    const alreadyConfirmed = await confirmReflectionLetterAction(createLetter(), '行动', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T21:00:00.000Z',
    });
    expect(alreadyConfirmed.ok).toBe(false);
    expect(executeAIActionProposalMock).toHaveBeenCalledTimes(1);
  });
});

describe('undoReflectionLetterAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveExecutionMock.mockResolvedValue([]);
    updateProposalStatusMock.mockResolvedValue([]);
    updateReflectionLetterActionMock.mockResolvedValue({ changed: true });
    listActiveReflectionLettersMock.mockResolvedValue([createLetter()]);
  });

  it('undoes via the execution handle and returns the letter to suggested', async () => {
    const execution = createExecution();
    readAllExecutionsMock.mockResolvedValue([execution]);
    undoAIActionExecutionMock.mockResolvedValue({ ...execution, undoneAt: '2026-03-16T09:00:00.000Z' });

    const result = await undoReflectionLetterAction(
      createLetter({
        suggestedAction: {
          title: '行动',
          status: 'confirmed',
          confirmedTaskId: 'task-1',
          actionExecutionId: 'execution-1',
        },
      }),
      '2026-03-16T09:00:01.000Z',
    );

    expect(result.ok).toBe(true);
    expect(undoAIActionExecutionMock).toHaveBeenCalledWith(execution);
    expect(updateProposalStatusMock).toHaveBeenCalledWith('reflection-action:letter-1', {
      status: 'undone',
    });
    expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
      'letter-1',
      {
        status: 'suggested',
        confirmedTaskId: undefined,
        actionExecutionId: undefined,
      },
      '2026-03-16T09:00:01.000Z',
    );
  });

  it('fails gracefully when no execution handle exists', async () => {
    const result = await undoReflectionLetterAction(createLetter());

    expect(result.ok).toBe(false);
    expect(undoAIActionExecutionMock).not.toHaveBeenCalled();
  });
});
