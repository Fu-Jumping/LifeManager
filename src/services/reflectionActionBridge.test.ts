// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReflectionLetter } from '../types';
import type { AIActionExecution } from '../types/ai';

const saveTaskMock = vi.hoisted(() => vi.fn());
const softDeleteTaskMock = vi.hoisted(() => vi.fn());
const updateReflectionLetterActionMock = vi.hoisted(() => vi.fn());
const listActiveReflectionLettersMock = vi.hoisted(() => vi.fn());
const readRawDbSnapshotMock = vi.hoisted(() => vi.fn(async (): Promise<unknown> => null));
const readSettingsSnapshotMock = vi.hoisted(() => vi.fn(async (): Promise<unknown> => null));

vi.mock('../commands/reflectionLetters', () => ({
  updateReflectionLetterAction: updateReflectionLetterActionMock,
  listActiveReflectionLetters: listActiveReflectionLettersMock,
}));

vi.mock('../commands/tasks', () => ({
  saveTask: saveTaskMock,
  softDeleteTask: softDeleteTaskMock,
}));

vi.mock('./dbSnapshot', () => ({
  readRawDbSnapshot: readRawDbSnapshotMock,
}));

vi.mock('./settingsSnapshot', () => ({
  readSettingsSnapshot: readSettingsSnapshotMock,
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

  it('writes confirmed status with task and undo handles and clears rewrittenTitle', async () => {
    await applyReflectionProposalConfirmed({
      letterId: 'letter-1',
      execution: createExecution(),
      nowIso: '2026-03-15T21:00:01.000Z',
    });

    const [, patch, iso] = updateReflectionLetterActionMock.mock.calls[0];
    expect(iso).toBe('2026-03-15T21:00:01.000Z');
    expect(patch).toStrictEqual({
      status: 'confirmed',
      rewrittenTitle: undefined,
      confirmedTaskId: 'task-1',
      actionExecutionId: 'execution-1',
    });
  });

  it('writes rejected status and clears rewrittenTitle', async () => {
    await applyReflectionProposalRejected('letter-1', '2026-03-15T21:00:02.000Z');

    const [, patch, iso] = updateReflectionLetterActionMock.mock.calls[0];
    expect(iso).toBe('2026-03-15T21:00:02.000Z');
    expect(patch).toStrictEqual({
      status: 'rejected',
      rewrittenTitle: undefined,
    });
  });

  it('clears handles and rewrittenTitle and returns to suggested on undo write-back', async () => {
    await applyReflectionProposalUndone('letter-1', '2026-03-16T09:00:00.000Z');

    const [, patch, iso] = updateReflectionLetterActionMock.mock.calls[0];
    expect(iso).toBe('2026-03-16T09:00:00.000Z');
    expect(patch).toStrictEqual({
      status: 'suggested',
      rewrittenTitle: undefined,
      confirmedTaskId: undefined,
      actionExecutionId: undefined,
    });
  });
});

describe('confirmReflectionLetterAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveTaskMock.mockImplementation(async (task) => ({
      task: { ...task, id: 'task-1' },
      tasks: [{ ...task, id: 'task-1' }],
      created: true,
    }));
    softDeleteTaskMock.mockResolvedValue({ changed: true });
    updateReflectionLetterActionMock.mockResolvedValue({ changed: true });
    listActiveReflectionLettersMock.mockResolvedValue([createLetter()]);
  });

  it('creates the task directly via task commands and writes the letter back', async () => {
    const result = await confirmReflectionLetterAction(createLetter(), '本周尝试 23:30 前入睡', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T21:00:00.000Z',
    });

    expect(result).toEqual({ ok: true, taskId: 'task-1' });
    expect(saveTaskMock).toHaveBeenCalledTimes(1);
    expect(saveTaskMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '本周尝试 23:30 前入睡',
        status: 'todo',
        planDate: '2026-03-16',
        startDate: '2026-03-16',
        dateMode: 'single',
        isDailyPlan: false,
        timeSpent: 0,
      }),
      '2026-03-15T21:00:00.000Z',
    );
    const [, confirmPatch] = updateReflectionLetterActionMock.mock.calls[0];
    expect(confirmPatch).toStrictEqual({
      status: 'confirmed',
      rewrittenTitle: undefined,
      confirmedTaskId: 'task-1',
    });
    expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
      'letter-1',
      {
        status: 'confirmed',
        rewrittenTitle: undefined,
        confirmedTaskId: 'task-1',
      },
      '2026-03-15T21:00:00.000Z',
      {
        status: 'suggested',
        generatedAt: '2026-03-15T20:00:00.000Z',
        updatedAt: '2026-03-15T20:00:00.000Z',
      },
    );
  });

  it('marks rewritten status and forwards note as task description when the title differs', async () => {
    const notedLetter = createLetter({
      suggestedAction: { title: '本周尝试 23:30 前入睡', note: '只写行为本身', status: 'suggested' },
    });
    listActiveReflectionLettersMock.mockResolvedValueOnce([notedLetter]);
    await confirmReflectionLetterAction(
      notedLetter,
      '改成更合适的版本',
      {
        sessionId: 'reflection-letter',
        messageId: 'letter-1',
        nowIso: '2026-03-15T21:00:00.000Z',
      },
    );

    expect(saveTaskMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '改成更合适的版本',
        description: '只写行为本身',
        planDate: '2026-03-16',
      }),
      '2026-03-15T21:00:00.000Z',
    );
    expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
      'letter-1',
      {
        status: 'rewritten',
        rewrittenTitle: '改成更合适的版本',
        confirmedTaskId: 'task-1',
      },
      '2026-03-15T21:00:00.000Z',
      {
        status: 'suggested',
        generatedAt: '2026-03-15T20:00:00.000Z',
        updatedAt: '2026-03-15T20:00:00.000Z',
      },
    );
  });

  it('refuses without creating a task when the trimmed title is empty', async () => {
    const result = await confirmReflectionLetterAction(createLetter(), '   ', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T21:00:00.000Z',
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('不能为空');
    expect(saveTaskMock).not.toHaveBeenCalled();
    expect(updateReflectionLetterActionMock).not.toHaveBeenCalled();
  });

  it('rejects concurrent duplicate confirmations and already-handled letters', async () => {
    let releaseFirst!: () => void;
    saveTaskMock.mockImplementationOnce(
      (task) => new Promise((resolve) => {
        releaseFirst = () => resolve({
          task: { ...task, id: 'task-1' },
          tasks: [{ ...task, id: 'task-1' }],
          created: true,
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
    expect(saveTaskMock).toHaveBeenCalledTimes(1);

    listActiveReflectionLettersMock.mockResolvedValueOnce([
      createLetter({ suggestedAction: { title: '行动', status: 'confirmed' } }),
    ]);
    const alreadyConfirmed = await confirmReflectionLetterAction(createLetter(), '行动', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T21:00:00.000Z',
    });
    expect(alreadyConfirmed.ok).toBe(false);
    expect(saveTaskMock).toHaveBeenCalledTimes(1);
  });

  it('AIFE-7: rejects confirming when the target letter was soft-deleted instead of creating an orphan task', async () => {
    listActiveReflectionLettersMock.mockResolvedValueOnce([]);

    const result = await confirmReflectionLetterAction(createLetter(), '本周尝试 23:30 前入睡', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T21:05:00.000Z',
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('删除');
    expect(saveTaskMock).not.toHaveBeenCalled();
    expect(updateReflectionLetterActionMock).not.toHaveBeenCalled();
  });

  it('AIFE-7: rejects confirming when the same-week letter was regenerated with a newer generatedAt', async () => {
    listActiveReflectionLettersMock.mockResolvedValueOnce([
      createLetter({
        generatedAt: '2026-03-15T22:00:00.000Z',
        updatedAt: '2026-03-15T22:00:00.000Z',
        suggestedAction: { title: '新版复盘建议', status: 'suggested' },
      }),
    ]);

    const result = await confirmReflectionLetterAction(createLetter(), '旧版复盘建议', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T22:01:00.000Z',
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('重新生成');
    expect(saveTaskMock).not.toHaveBeenCalled();
    expect(updateReflectionLetterActionMock).not.toHaveBeenCalled();
  });

  it('AIFE-7: rolls back newly created task if updateReflectionLetterAction reports changed: false mid-flight', async () => {
    updateReflectionLetterActionMock.mockResolvedValueOnce({ changed: false, reason: 'not_found' });

    const result = await confirmReflectionLetterAction(createLetter(), '本周尝试 23:30 前入睡', {
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      nowIso: '2026-03-15T21:10:00.000Z',
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('删除');
    expect(saveTaskMock).toHaveBeenCalledTimes(1);
    expect(softDeleteTaskMock).toHaveBeenCalledWith('task-1', '2026-03-15T21:10:00.000Z');
  });
});

describe('undoReflectionLetterAction', () => {
  const confirmedLetter = createLetter({
    suggestedAction: {
      title: '行动',
      status: 'confirmed',
      confirmedTaskId: 'task-1',
      actionExecutionId: 'exec-1',
    },
  });

  beforeEach(() => {
    vi.clearAllMocks();
    softDeleteTaskMock.mockResolvedValue({ changed: true });
    updateReflectionLetterActionMock.mockResolvedValue({ changed: true });
    listActiveReflectionLettersMock.mockResolvedValue([confirmedLetter]);
  });

  it('soft-deletes the confirmed task directly and returns the letter to suggested', async () => {
    const result = await undoReflectionLetterAction(
      confirmedLetter,
      '2026-03-16T09:00:01.000Z',
    );

    expect(result).toEqual({ ok: true, taskId: 'task-1' });
    expect(softDeleteTaskMock).toHaveBeenCalledWith('task-1', '2026-03-16T09:00:01.000Z');
    expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
      'letter-1',
      {
        status: 'suggested',
        confirmedTaskId: undefined,
        actionExecutionId: undefined,
      },
      '2026-03-16T09:00:01.000Z',
      {
        status: 'confirmed',
        confirmedTaskId: 'task-1',
        actionExecutionId: 'exec-1',
        generatedAt: '2026-03-15T20:00:00.000Z',
        updatedAt: '2026-03-15T20:00:00.000Z',
      },
    );
  });

  it('fails gracefully when no confirmed task handle exists', async () => {
    const result = await undoReflectionLetterAction(createLetter());

    expect(result.ok).toBe(false);
    expect(softDeleteTaskMock).not.toHaveBeenCalled();
  });

  it('AIFE-7: rejects undo when target letter was soft-deleted without deleting task or mutating DB', async () => {
    listActiveReflectionLettersMock.mockResolvedValueOnce([]);

    const result = await undoReflectionLetterAction(confirmedLetter, '2026-03-16T09:00:01.000Z');

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('删除');
    expect(softDeleteTaskMock).not.toHaveBeenCalled();
    expect(updateReflectionLetterActionMock).not.toHaveBeenCalled();
  });

  it('AIFE-7: rejects undo when same-week letter was regenerated (same id, reset action) or actionExecutionId mismatches', async () => {
    listActiveReflectionLettersMock.mockResolvedValueOnce([
      createLetter({
        generatedAt: '2026-03-16T08:00:00.000Z',
        updatedAt: '2026-03-16T08:00:00.000Z',
        suggestedAction: { title: '重生成的新行动', status: 'suggested' },
      }),
    ]);

    const regeneratedResult = await undoReflectionLetterAction(
      confirmedLetter,
      '2026-03-16T09:00:01.000Z',
    );
    expect(regeneratedResult.ok).toBe(false);
    expect(regeneratedResult.reason).toContain('重新生成');
    expect(softDeleteTaskMock).not.toHaveBeenCalled();
    expect(updateReflectionLetterActionMock).not.toHaveBeenCalled();

    listActiveReflectionLettersMock.mockResolvedValueOnce([
      createLetter({
        suggestedAction: {
          title: '行动',
          status: 'confirmed',
          confirmedTaskId: 'task-1',
          actionExecutionId: 'exec-other',
        },
      }),
    ]);

    const mismatchedExecResult = await undoReflectionLetterAction(
      confirmedLetter,
      '2026-03-16T09:00:02.000Z',
    );
    expect(mismatchedExecResult.ok).toBe(false);
    expect(mismatchedExecResult.reason).toContain('执行记录');
    expect(softDeleteTaskMock).not.toHaveBeenCalled();
    expect(updateReflectionLetterActionMock).not.toHaveBeenCalled();
  });

  it('AIFE-7: skips softDeleteTask if atomic updateReflectionLetterAction returns changed: false', async () => {
    updateReflectionLetterActionMock.mockResolvedValueOnce({ changed: false, reason: 'stale' });

    const result = await undoReflectionLetterAction(confirmedLetter, '2026-03-16T09:00:01.000Z');

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('更新');
    expect(softDeleteTaskMock).not.toHaveBeenCalled();
  });
});

describe('commands/reflectionLetters expected precondition guard (AIFE-7)', () => {
  it('blocks updateReflectionLetterAction when letter is deleted or regenerated/stale', async () => {
    const actual = await vi.importActual<typeof import('../commands/reflectionLetters')>(
      '../commands/reflectionLetters',
    );
    let stored: ReflectionLetter[] = [
      createLetter({
        generatedAt: '2026-03-15T22:00:00.000Z',
        updatedAt: '2026-03-15T22:00:00.000Z',
        suggestedAction: { title: '新版行动', status: 'suggested' },
      }),
    ];
    const commands = actual.createReflectionLetterCommands({
      repository: {
        readAll: async () => stored,
        writeAll: async (letters) => {
          stored = letters;
          return letters;
        },
      },
    });

    const staleRes = await commands.updateReflectionLetterAction(
      'letter-1',
      { status: 'confirmed', confirmedTaskId: 'task-stale' },
      '2026-03-15T22:05:00.000Z',
      {
        status: 'suggested',
        generatedAt: '2026-03-15T20:00:00.000Z',
        updatedAt: '2026-03-15T20:00:00.000Z',
      },
    );
    expect(staleRes).toMatchObject({ changed: false, reason: 'stale' });
    expect(stored[0]?.suggestedAction.status).toBe('suggested');
    expect(stored[0]?.suggestedAction.confirmedTaskId).toBeUndefined();

    stored = [{ ...stored[0]!, deletedAt: '2026-03-15T22:06:00.000Z' }];
    const deletedRes = await commands.updateReflectionLetterAction(
      'letter-1',
      { status: 'rejected' },
      '2026-03-15T22:07:00.000Z',
      { status: 'suggested' },
    );
    expect(deletedRes).toMatchObject({ changed: false, reason: 'not_found' });
  });

  it('CAL-4: clears rewrittenTitle in stored letter when undoing a rewritten action and re-confirming original or rejecting', async () => {
    const actual = await vi.importActual<typeof import('../commands/reflectionLetters')>(
      '../commands/reflectionLetters',
    );
    let stored: ReflectionLetter[] = [
      createLetter({
        suggestedAction: {
          title: '每天 23:00 前放下手机',
          rewrittenTitle: '每天 23:30 关电脑',
          status: 'rewritten',
          confirmedTaskId: 'task-1',
        },
      }),
    ];
    const commands = actual.createReflectionLetterCommands({
      repository: {
        readAll: async () => stored,
        writeAll: async (letters) => {
          stored = letters;
          return letters;
        },
      },
    });

    await commands.updateReflectionLetterAction(
      'letter-1',
      {
        status: 'suggested',
        rewrittenTitle: undefined,
        confirmedTaskId: undefined,
        actionExecutionId: undefined,
      },
      '2026-03-16T08:00:00.000Z',
    );
    expect(stored[0]?.suggestedAction.status).toBe('suggested');
    expect(stored[0]?.suggestedAction.rewrittenTitle).toBeUndefined();

    await commands.updateReflectionLetterAction(
      'letter-1',
      {
        status: 'confirmed',
        rewrittenTitle: undefined,
        confirmedTaskId: 'task-2',
      },
      '2026-03-16T08:05:00.000Z',
    );
    expect(stored[0]?.suggestedAction.status).toBe('confirmed');
    expect(stored[0]?.suggestedAction.rewrittenTitle).toBeUndefined();
  });

  it('T14-11: respects configured dayStartHour in getReflectionActionPlanDate and buildReflectionLetterProposal', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 2, 16, 1, 30, 0));
      const fallbackLetter = createLetter({ weekEnd: '' });

      // 凌晨 1:30 在 dayStartHour=5 下逻辑今天为 2026-03-15，+1 天即 2026-03-16；dayStartHour=0 下为 2026-03-17
      expect(getReflectionActionPlanDate(fallbackLetter, 5)).toBe('2026-03-16');
      expect(getReflectionActionPlanDate(fallbackLetter, 0)).toBe('2026-03-17');

      const proposal = buildReflectionLetterProposal(fallbackLetter, '早睡测试', {
        sessionId: 'sess-1',
        messageId: 'msg-1',
        nowIso: '2026-03-16T01:30:00.000Z',
        dayStartHour: 5,
      });
      expect(proposal.summary).toContain('计划日期 2026-03-16');
      expect(proposal.arguments).toMatchObject({ planDate: '2026-03-16' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('T14-11: detects manual task edits on undoReflectionLetterAction unless force is passed', async () => {
    vi.stubGlobal('window', {});
    try {
      const letter = createLetter({
        suggestedAction: {
          title: '每天 23:00 前放下手机',
          status: 'confirmed',
          confirmedTaskId: 'task-edited',
          appliedAt: '2026-03-15T20:00:00.000Z',
        } as unknown as import('../types').ReflectionLetterAction,
      });
      listActiveReflectionLettersMock.mockResolvedValue([letter]);
      readRawDbSnapshotMock.mockResolvedValue({
        tasks: [
          {
            id: 'task-edited',
            title: '用户已手动修改过标题',
            updatedAt: '2026-03-15T21:00:00.000Z',
            deletedAt: null,
          },
        ],
      });

      const blocked = await undoReflectionLetterAction(letter, '2026-03-15T22:00:00.000Z');
      expect(blocked).toMatchObject({ ok: false, conflict: true });
      expect(softDeleteTaskMock).not.toHaveBeenCalled();

      softDeleteTaskMock.mockResolvedValueOnce(undefined);
      updateReflectionLetterActionMock.mockResolvedValueOnce({
        changed: true,
        letter: { ...letter, suggestedAction: { ...letter.suggestedAction, status: 'suggested' } },
      });
      const forced = await undoReflectionLetterAction(
        letter,
        '2026-03-15T22:00:00.000Z',
        { force: true },
      );
      expect(forced.ok).toBe(true);
      expect(softDeleteTaskMock).toHaveBeenCalledWith('task-edited', expect.any(String));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('sanitizes multiline action title on confirm so immediate undo succeeds, and restores original letter.updatedAt on undo rollback', async () => {
    vi.stubGlobal('window', {});
    try {
      const letter = createLetter({
        updatedAt: '2026-03-15T20:00:00.000Z',
        suggestedAction: {
          title: '每天 23:30 前放下手机',
          status: 'suggested',
        },
      });
      listActiveReflectionLettersMock.mockResolvedValueOnce([letter]);
      saveTaskMock.mockResolvedValueOnce({
        task: { id: 'task-multiline', title: '每天 23:30 前放下手机' },
      });
      updateReflectionLetterActionMock.mockResolvedValueOnce({
        changed: true,
        letter: {
          ...letter,
          updatedAt: '2026-03-15T20:05:00.000Z',
          suggestedAction: {
            title: letter.suggestedAction.title,
            status: 'confirmed',
            confirmedTaskId: 'task-multiline',
          },
        },
      });

      const confirmed = await confirmReflectionLetterAction(
        letter,
        '每天 23:30 前\n放下手机',
        { sessionId: 'sess-1', messageId: 'msg-1', nowIso: '2026-03-15T20:05:00.000Z' },
      );
      expect(confirmed).toEqual({ ok: true, taskId: 'task-multiline' });
      expect(saveTaskMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: '每天 23:30 前放下手机' }),
        '2026-03-15T20:05:00.000Z',
      );

      // When softDeleteTask throws during undo, rollback must restore original letter.updatedAt
      const confirmedLetter = createLetter({
        updatedAt: '2026-03-15T20:05:00.000Z',
        suggestedAction: {
          title: '每天 23:30 前\n放下手机',
          status: 'confirmed',
          confirmedTaskId: 'task-multiline',
        },
      });
      listActiveReflectionLettersMock.mockResolvedValueOnce([confirmedLetter]);
      readRawDbSnapshotMock.mockResolvedValueOnce({
        tasks: [
          {
            id: 'task-multiline',
            title: '每天 23:30 前放下手机',
            status: 'todo',
            planDate: '2026-03-16',
            updatedAt: '2026-03-15T20:05:00.000Z',
            deletedAt: null,
          },
        ],
      });
      updateReflectionLetterActionMock
        .mockResolvedValueOnce({
          changed: true,
          letter: { ...confirmedLetter, updatedAt: '2026-03-15T21:00:00.000Z', suggestedAction: { ...confirmedLetter.suggestedAction, status: 'suggested' } },
        })
        .mockResolvedValueOnce({ changed: true, letter: confirmedLetter });
      softDeleteTaskMock.mockRejectedValueOnce(new Error('disk busy'));

      await expect(
        undoReflectionLetterAction(confirmedLetter, '2026-03-15T21:00:00.000Z'),
      ).rejects.toThrow('disk busy');
      expect(updateReflectionLetterActionMock).toHaveBeenLastCalledWith(
        confirmedLetter.id,
        expect.objectContaining({ status: 'confirmed', confirmedTaskId: 'task-multiline' }),
        '2026-03-15T20:05:00.000Z',
        expect.objectContaining({ status: 'suggested' }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
