import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIActionExecution } from '../../../types/ai';
import type { AgentPendingRunSummary, AgentRunResult } from '../../../types/aiAgent';
import type { ExternalAgentLeaseMode } from '../../../shared/externalAgentTypes';
import type { AIChatSessionStore } from './useAIChatSessionStore';

const mocks = vi.hoisted(() => ({
  listPendingAgentRuns: vi.fn(),
  rejectAgentRun: vi.fn(),
  refreshPendingAgentRun: vi.fn(),
  undoAgentActionViaBridge: vi.fn(),
  runAgentTurnThroughBridge: vi.fn(),
  resumeAgentRunThroughBridge: vi.fn(),
  saveSession: vi.fn(),
  appendMessage: vi.fn(),
  patchMessage: vi.fn(),
  saveExecution: vi.fn(),
}));

vi.mock('../../../services/aiAgentBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/aiAgentBridge')>();
  return {
    ...actual,
    isAgentRuntimeAvailable: () => true,
    listPendingAgentRuns: mocks.listPendingAgentRuns,
    rejectAgentRun: mocks.rejectAgentRun,
    refreshPendingAgentRun: mocks.refreshPendingAgentRun,
    undoAgentActionViaBridge: mocks.undoAgentActionViaBridge,
    runAgentTurnThroughBridge: mocks.runAgentTurnThroughBridge,
    resumeAgentRunThroughBridge: mocks.resumeAgentRunThroughBridge,
  };
});

vi.mock('../../../repositories/aiChatRepository', () => ({
  aiChatRepository: {
    saveSession: mocks.saveSession,
    appendMessage: mocks.appendMessage,
    patchMessage: mocks.patchMessage,
    saveExecution: mocks.saveExecution,
    readActiveSessions: vi.fn(async () => []),
    readMessages: vi.fn(async () => []),
    readProposals: vi.fn(async () => []),
    readExecutions: vi.fn(async () => []),
    readAllExecutions: vi.fn(async () => []),
  },
}));

import { useAgentApprovalAndUndo } from './useAgentApprovalAndUndo';
import { useAgentTurnRunner } from './useAgentTurnRunner';

const makeExecution = (
  id: string,
  executedAt: string,
  summary: string,
): AIActionExecution => ({
  id,
  proposalId: `prop-${id}`,
  sessionId: 'session-1',
  messageId: 'msg-1',
  runId: 'run-1',
  executedAt,
  executor: 'auto',
  commandName: 'task.create',
  resultSummary: summary,
  undoAvailable: true,
  undoPayload: {
    kind: 'agent.undoToken',
    undoToken: `token-${id}`,
    toolName: 'task.create',
  },
});

const makePendingRun = (runId: string): AgentPendingRunSummary => ({
  runId,
  sessionId: 'session-1',
  assistantMessageId: 'msg-1',
  status: 'awaiting_approval',
  pendingActions: [
    {
      toolCallId: 'tc-1',
      toolName: 'task.create',
      riskTier: 'tier_b',
      label: '创建任务',
      summary: '创建任务「写周报」',
      args: { title: '写周报' },
      expectedVersions: [],
      idempotencyKey: 'idem-1',
    },
  ],
  expiresAt: '2020-01-01T00:00:00.000Z',
  createdAt: '2020-01-01T00:00:00.000Z',
  updatedAt: '2020-01-01T00:00:00.000Z',
});

describe('Batch 2F AUD-148 & AUD-175: expired pending run removal & LIFO undo queue ordering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listPendingAgentRuns.mockResolvedValue([]);
    mocks.saveSession.mockResolvedValue([]);
    mocks.appendMessage.mockResolvedValue([]);
    mocks.patchMessage.mockResolvedValue([]);
    mocks.saveExecution.mockResolvedValue([]);
  });

  it('AUD-148: handleRejectAgentRun removes pending run and emits friendly feedback when backend returns expired or not_found', async () => {
    const onWriteFeedback = vi.fn();
    const { result } = renderHook(() =>
      useAgentApprovalAndUndo({
        ownerId: 'owner-1',
        activeSessionId: 'session-1',
        incognito: false,
        isSurfaceActive: true,
        sessionExecutions: [],
        findExecutionById: () => undefined,
        onExecutionUndone: vi.fn(),
        onWriteFeedback,
      }),
    );

    act(() => {
      result.current.setPendingRuns([makePendingRun('run-expired'), makePendingRun('run-missing')]);
    });
    expect(result.current.pendingRuns).toHaveLength(2);

    mocks.rejectAgentRun.mockResolvedValueOnce({
      ok: false,
      runId: 'run-expired',
      status: 'expired',
      message: 'expired',
    });

    await act(async () => {
      await result.current.handleRejectAgentRun('run-expired');
    });

    expect(result.current.pendingRuns.map((r) => r.runId)).toEqual(['run-missing']);
    expect(onWriteFeedback).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('过期'),
      }),
    );

    mocks.rejectAgentRun.mockResolvedValueOnce({
      ok: false,
      runId: 'run-missing',
      status: 'not_found',
      message: 'not found',
    });

    await act(async () => {
      await result.current.handleRejectAgentRun('run-missing');
    });

    expect(result.current.pendingRuns).toEqual([]);
  });

  it('AUD-175: SYNC_UNDO_QUEUE_FROM_EXECUTIONS preserves LIFO order when hydrated executions share identical executedAt', () => {
    const sameTs = '2026-05-10T10:00:00.000Z';
    const exec1 = makeExecution('exec-1', sameTs, '第一次写入');
    const exec2 = makeExecution('exec-2', sameTs, '第二次写入');

    const { result } = renderHook(
      ({ executions }: { executions: AIActionExecution[] }) =>
        useAgentApprovalAndUndo({
          ownerId: 'owner-2',
          activeSessionId: 'session-1',
          incognito: false,
          isSurfaceActive: true,
          sessionExecutions: executions,
          findExecutionById: (id) => executions.find((e) => e.id === id),
          onExecutionUndone: vi.fn(),
          onWriteFeedback: vi.fn(),
        }),
      { initialProps: { executions: [exec1, exec2] } },
    );

    // Chronological array [exec1, exec2] with identical executedAt must reverse to LIFO [exec2, exec1].
    expect(result.current.undoQueue.map((item) => item.executionId)).toEqual(['exec-2', 'exec-1']);
    expect(result.current.latestUndoableAction?.executionId).toBe('exec-2');
  });

  it('AUD-175: multi-write agent turn assigns strictly increasing executedAt timestamps in undo bundle', async () => {
    const appendedExecutions: AIActionExecution[] = [];
    const enqueuedUndoActions: Array<{ executionId: string; executedAt: string }> = [];

    const sessionStoreStub = {
      chatSession: {
        id: 'session-1',
        title: '新对话',
        source: 'ai-assistant',
        topicKey: 'source:ai-assistant',
        activeDate: '2026-05-10',
        createdAt: '2026-05-10T09:00:00.000Z',
        updatedAt: '2026-05-10T09:00:00.000Z',
        archivedAt: null,
        pinned: false,
        pinnedAt: null,
      },
      activeSession: null,
      messages: [],
      executions: [],
      persistedExecutions: [],
      clarifications: [],
      composerText: '连续写入两个任务',
      activeQuickMode: null,
      activeChatModel: 'gpt-4o',
      chatRuntimeSettings: {
        providerPreset: 'openai',
        model: 'gpt-4o',
        modelSource: 'default',
        reasoningEffort: 'medium',
        replyLength: 'detailed',
        streamingEnabled: false,
      },
      chatToolState: { webSearchEnabled: false, complexModeEnabled: false },
      chatTopicKey: 'source:ai-assistant',
      incognito: true,
      activeEntryContext: null,
      effectiveActiveDate: '2026-05-10',
      getSnapshot: () => ({
        state: {
          activeSession: null,
          messages: [],
          executions: [],
          persistedExecutions: [],
          clarifications: [],
          composerText: '连续写入两个任务',
          activeQuickMode: null,
          chatToolState: { webSearchEnabled: false, complexModeEnabled: false },
          incognito: true,
        },
        chatSession: sessionStoreStub.chatSession,
        activeEntryContext: null,
        effectiveActiveDate: '2026-05-10',
        chatTopicKey: 'source:ai-assistant',
        chatRuntimeSettings: sessionStoreStub.chatRuntimeSettings,
        activeChatModel: 'gpt-4o',
        options: { dayStartHour: 0 },
      }),
      setComposerText: vi.fn(),
      clearSentComposerDraft: vi.fn(),
      updateMessages: vi.fn(),
      patchMessage: vi.fn(),
      prependExecutions: vi.fn((execs: AIActionExecution[]) => {
        appendedExecutions.push(...execs);
      }),
      applyClarifications: vi.fn(),
      persistSessionPatch: vi.fn(async () => sessionStoreStub.chatSession),
      emitSurfaceSync: vi.fn(),
      markSyncTriggeredThisTurn: vi.fn(),
      runSerializedSessionWrite: vi.fn(async (_sid: string, fn: () => Promise<unknown>) => fn()),
      isSessionDeletingOrDeleted: () => false,
    } as unknown as AIChatSessionStore;

    const approvalStoreStub = {
      pendingRuns: [],
      pendingApprovalDraftsByRunId: {},
      setPendingRuns: vi.fn(),
      upsertPendingRun: vi.fn(),
      removePendingRun: vi.fn(),
      clearRunConflict: vi.fn(),
      clearRunDraft: vi.fn(),
      enqueueUndoableActions: vi.fn((actions: Array<{ executionId: string; executedAt: string }>) => {
        enqueuedUndoActions.push(...actions);
      }),
      resetTransientState: vi.fn(),
    } as unknown as ReturnType<typeof useAgentApprovalAndUndo>;

    const runResult: AgentRunResult = {
      ok: true,
      status: 'completed',
      runId: 'run-multi-write',
      sessionId: 'session-1',
      assistantMessageId: 'assistant-msg-1',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '已完成两项写入',
      toolTrace: [
        {
          toolCallId: 'tc-1',
          toolName: 'task.create',
          step: 1,
          riskTier: 'tier_a',
          status: 'succeeded',
          argumentSummary: '任务 A',
          resultSummary: '已创建任务 A',
          undoToken: 'tok-1',
          durationMs: 10,
        },
        {
          toolCallId: 'tc-2',
          toolName: 'task.create',
          step: 2,
          riskTier: 'tier_a',
          status: 'succeeded',
          argumentSummary: '任务 B',
          resultSummary: '已创建任务 B',
          undoToken: 'tok-2',
          durationMs: 10,
        },
      ],
      usageSummary: {
        promptTokens: 10,
        completionTokens: 10,
        cachedInputTokens: 0,
        steps: 2,
        durationMs: 20,
      },
    };

    mocks.runAgentTurnThroughBridge.mockResolvedValue({
      userMessage: {
        id: 'user-msg-1',
        sessionId: 'session-1',
        role: 'user',
        text: '连续写入两个任务',
        blocks: [{ kind: 'text', text: '连续写入两个任务' }],
        createdAt: '2026-05-10T10:00:00.000Z',
        status: 'complete',
      },
      assistantMessage: {
        id: 'assistant-msg-1',
        sessionId: 'session-1',
        role: 'assistant',
        text: '已完成两项写入',
        blocks: [{ kind: 'text', text: '已完成两项写入' }],
        createdAt: '2026-05-10T10:00:00.000Z',
        status: 'complete',
      },
      result: runResult,
    });

    const { result } = renderHook(() =>
      useAgentTurnRunner({
        ownerId: 'runner-owner',
        sessionStore: sessionStoreStub,
        approvalStore: approvalStoreStub,
        settings: {
          ai: {
            providerPreset: 'openai',
            baseUrl: 'https://api.example.com/v1',
            model: 'gpt-4o',
            enableStreaming: false,
            allowWellnessWrites: true,
          },
          schedule: { dayStartHour: 0, startOfWeek: 1 },
        } as any,
        secretStatus: {
          configured: true,
          source: 'safeStorage',
          canPersist: true,
          secretVersion: 1,
        } as any,
        providerPresetId: 'openai',
        normalizedBaseUrl: 'https://api.example.com/v1',
        streamingEnabled: false,
        onWriteFeedback: vi.fn(),
      }),
    );

    await act(async () => {
      await result.current.sendMessage('连续写入两个任务');
    });

    await waitFor(() => expect(appendedExecutions).toHaveLength(2));
    expect(appendedExecutions[1]!.executedAt > appendedExecutions[0]!.executedAt).toBe(true);
    expect(enqueuedUndoActions).toHaveLength(2);
    expect(enqueuedUndoActions[1]!.executedAt > enqueuedUndoActions[0]!.executedAt).toBe(true);
  });

  it('blocks undo while turn is busy, blocks persist/sync in incognito, stops LIFO batch on failed, and queues undone saveExecution failure (AI-030/AI-031/AI-102/AI-103)', async () => {
    const exec1 = makeExecution('exec-b1', '2026-05-10T10:00:00.000Z', '步骤一');
    const exec2 = makeExecution('exec-b2', '2026-05-10T10:00:01.000Z', '步骤二');
    const executions = [exec1, exec2];
    const onExecutionUndone = vi.fn();
    const onPersistUndoneExecutionFailed = vi.fn();
    const onWriteFeedback = vi.fn();
    const onMemoryChanged = vi.fn();
    const onSurfaceSync = vi.fn();

    // AI-030: 同表面 turn 忙碌时拦截撤销
    const busyHook = renderHook(() =>
      useAgentApprovalAndUndo({
        ownerId: 'owner-p2',
        activeSessionId: 'session-1',
        incognito: false,
        isSurfaceActive: true,
        sessionExecutions: executions,
        findExecutionById: (id) => executions.find((e) => e.id === id),
        isTurnBusy: () => true,
        onExecutionUndone,
        onPersistUndoneExecutionFailed,
        onWriteFeedback,
        onMemoryChanged,
        onSurfaceSync,
      }),
    );
    let busyOutcome: string | undefined;
    await act(async () => {
      busyOutcome = await busyHook.result.current.handleUndoExecution('exec-b2');
    });
    expect(busyOutcome).toBe('skipped');
    expect(mocks.undoAgentActionViaBridge).not.toHaveBeenCalled();

    // AI-031: 无痕态即使 isExecutionPersisted 返回 true 也禁写库/禁同步/禁刷记忆
    mocks.undoAgentActionViaBridge.mockResolvedValueOnce({ ok: true, message: '已撤销' });
    const incogHook = renderHook(() =>
      useAgentApprovalAndUndo({
        ownerId: 'owner-incog',
        activeSessionId: 'incognito:1',
        incognito: true,
        isSurfaceActive: true,
        sessionExecutions: executions,
        findExecutionById: (id) => executions.find((e) => e.id === id),
        isExecutionPersisted: () => true,
        onExecutionUndone,
        onPersistUndoneExecutionFailed,
        onWriteFeedback,
        onMemoryChanged,
        onSurfaceSync,
      }),
    );
    await act(async () => {
      await incogHook.result.current.handleUndoExecution('exec-b2');
    });
    expect(mocks.saveExecution).not.toHaveBeenCalled();
    expect(onSurfaceSync).not.toHaveBeenCalled();
    expect(onMemoryChanged).not.toHaveBeenCalled();
    expect(onExecutionUndone).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'exec-b2', undoAvailable: false }),
      false,
    );

    // AI-102: 逆序批量撤销遇 failed 立即中断并保留错误汇总提示
    mocks.undoAgentActionViaBridge.mockReset();
    onWriteFeedback.mockClear();
    mocks.undoAgentActionViaBridge.mockResolvedValueOnce({ ok: false, message: '数据库繁忙' });
    const batchHook = renderHook(() =>
      useAgentApprovalAndUndo({
        ownerId: 'owner-batch',
        activeSessionId: 'session-1',
        incognito: false,
        isSurfaceActive: true,
        sessionExecutions: executions,
        findExecutionById: (id) => executions.find((e) => e.id === id),
        onExecutionUndone,
        onPersistUndoneExecutionFailed,
        onWriteFeedback,
        onMemoryChanged,
        onSurfaceSync,
      }),
    );
    await act(async () => {
      await batchHook.result.current.handleUndoMultipleExecutions(['exec-b1', 'exec-b2']);
    });
    expect(mocks.undoAgentActionViaBridge).toHaveBeenCalledTimes(1);
    expect(onWriteFeedback).toHaveBeenLastCalledWith({
      type: 'error',
      text: expect.stringContaining('已停止继续撤销其余 1 项'),
    });

    // AI-103: 主进程撤销 ok 后 saveExecution 失败仍立即更新内存状态并入重试队列
    mocks.undoAgentActionViaBridge.mockReset();
    mocks.saveExecution.mockReset();
    onExecutionUndone.mockClear();
    onPersistUndoneExecutionFailed.mockClear();
    onWriteFeedback.mockClear();
    mocks.undoAgentActionViaBridge.mockResolvedValueOnce({ ok: true, message: '已撤销' });
    mocks.saveExecution.mockRejectedValueOnce(new Error('SQLite busy'));
    await act(async () => {
      await batchHook.result.current.handleUndoExecution('exec-b2');
    });
    expect(onExecutionUndone).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'exec-b2', undoAvailable: false }),
      true,
    );
    expect(onPersistUndoneExecutionFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'exec-b2', undoAvailable: false }),
    );
    expect(onWriteFeedback).toHaveBeenLastCalledWith({
      type: 'error',
      text: '操作已撤销，但撤销记录同步失败，可稍后重试保存',
    });
  });

  it('LM-029 & LM-030: sorts batch undo strictly by executedAt LIFO and resets batchUndoing if context changes during confirmForceUndo', async () => {
    const older = makeExecution('exec-old', '2026-12-28T10:00:01.000Z', '先创建');
    const newer = makeExecution('exec-new', '2026-12-28T10:00:02.000Z', '后修改');
    const executions = [newer, older]; // 存储顺序颠倒
    const onWriteFeedback = vi.fn();
    const calledIds: string[] = [];

    mocks.undoAgentActionViaBridge.mockImplementation(async (payload: { undoToken: string }) => {
      calledIds.push(payload.undoToken);
      return { ok: true, message: '已撤销' };
    });

    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string }) =>
        useAgentApprovalAndUndo({
          ownerId: 'owner-lm-029-030',
          activeSessionId: sessionId,
          incognito: false,
          isSurfaceActive: true,
          sessionExecutions: executions,
          findExecutionById: (id) => executions.find((e) => e.id === id),
          onExecutionUndone: vi.fn(),
          onWriteFeedback,
        }),
      { initialProps: { sessionId: 'session-1' } },
    );

    // LM-030: 即使传入顺序为 [exec-old, exec-new] 或 [exec-new, exec-old]，仍应先撤 exec-new 再撤 exec-old
    await act(async () => {
      await result.current.handleUndoMultipleExecutions(['exec-new', 'exec-old']);
    });
    expect(calledIds).toEqual(['token-exec-new', 'token-exec-old']);

    // LM-029: 冲突弹窗强制撤销后，在 saveExecution 挂起期间切会话（递增 contextGeneration）
    calledIds.length = 0;
    mocks.undoAgentActionViaBridge.mockClear();
    let releaseSave!: () => void;
    mocks.undoAgentActionViaBridge
      .mockResolvedValueOnce({ ok: false, conflict: true, message: '内容已被修改' })
      .mockResolvedValueOnce({ ok: true, message: '已强制撤销' });
    mocks.saveExecution.mockImplementationOnce(
      () => new Promise<AIActionExecution[]>((resolve) => {
        releaseSave = () => resolve([]);
      }),
    );

    await act(async () => {
      await result.current.handleUndoMultipleExecutions(['exec-old', 'exec-new']);
    });
    expect(result.current.pendingUndoConflict?.executionId).toBe('exec-new');

    let confirmPromise!: Promise<void>;
    act(() => {
      confirmPromise = result.current.confirmForceUndo();
    });
    await waitFor(() => expect(releaseSave).toBeDefined());

    // 切换会话使 contextGeneration 递增，然后释放 saveExecution
    rerender({ sessionId: 'session-2' });
    await act(async () => {
      releaseSave();
      await confirmPromise;
    });

    // 不得继续撤销剩余的 exec-old；且 batchUndoing 锁已复位，后续批量撤销仍可正常工作
    expect(mocks.undoAgentActionViaBridge).toHaveBeenCalledTimes(2);
    mocks.undoAgentActionViaBridge.mockResolvedValueOnce({ ok: true, message: '已撤销' });
    await act(async () => {
      await result.current.handleUndoMultipleExecutions(['exec-old']);
    });
    expect(mocks.undoAgentActionViaBridge).toHaveBeenCalledTimes(3);
  });

  it('A-FE-08, A-TL-14, A-FE-14, A-FE-16: captures originIncognito before undo await, reports succeeded+remaining counts, notifies busy lock, sanitizes conflict text, and handles reject/refresh terminal statuses', async () => {
    // 1. A-FE-08: 撤销 IPC 在途时切换无痕，仍按发起作用域落盘 undoneAt 并同步
    const exec1 = makeExecution('exec-origin-1', '2026-12-28T10:00:01.000Z', '常规写入');
    let resolveUndo!: (val: { ok: boolean; message: string }) => void;
    mocks.undoAgentActionViaBridge.mockReset();
    mocks.saveExecution.mockReset();
    mocks.undoAgentActionViaBridge.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveUndo = resolve;
      }),
    );
    mocks.saveExecution.mockResolvedValue([]);
    const onExecutionUndone = vi.fn();
    const onSurfaceSync = vi.fn();
    const onMemoryChanged = vi.fn();
    const onWriteFeedback = vi.fn();

    const originHook = renderHook(
      ({ incognito }: { incognito: boolean }) =>
        useAgentApprovalAndUndo({
          ownerId: 'owner-afe08',
          activeSessionId: incognito ? 'incognito-sess-1' : 'session-1',
          incognito,
          isSurfaceActive: true,
          sessionExecutions: [exec1],
          findExecutionById: (id) => (id === exec1.id ? exec1 : undefined),
          isExecutionPersisted: () => !incognito,
          onExecutionUndone,
          onWriteFeedback,
          onSurfaceSync,
          onMemoryChanged,
        }),
      { initialProps: { incognito: false } },
    );

    let undoPromise!: Promise<string>;
    act(() => {
      undoPromise = originHook.result.current.handleUndoExecution(exec1.id);
    });
    originHook.rerender({ incognito: true });
    await act(async () => {
      resolveUndo({ ok: true, message: '已撤销，路径 C:\\Users\\alice\\secret.md' });
      await undoPromise;
    });
    expect(onExecutionUndone).toHaveBeenCalledWith(expect.objectContaining({ id: exec1.id }), true);
    expect(mocks.saveExecution).toHaveBeenCalledTimes(1);
    expect(onSurfaceSync).toHaveBeenCalledTimes(1);
    expect(onMemoryChanged).toHaveBeenCalledTimes(1);
    // 切换至无痕上下文后不再向新上下文弹出旧会话的撤销轻提示
    expect(onWriteFeedback).not.toHaveBeenCalled();

    // A-FE-14: 同上下文撤销成功提示同步脱敏本机路径
    const execSanitize = makeExecution('exec-afe14', '2026-12-28T10:00:00.500Z', '脱敏测试');
    mocks.undoAgentActionViaBridge.mockResolvedValueOnce({
      ok: true,
      message: '已撤销，路径 C:\\Users\\alice\\secret.md',
    });
    const sameContextHook = renderHook(() =>
      useAgentApprovalAndUndo({
        ownerId: 'owner-afe14',
        activeSessionId: 'session-1',
        incognito: false,
        isSurfaceActive: true,
        sessionExecutions: [execSanitize],
        findExecutionById: (id) => (id === execSanitize.id ? execSanitize : undefined),
        isExecutionPersisted: () => true,
        onExecutionUndone,
        onWriteFeedback,
        onSurfaceSync,
        onMemoryChanged,
      }),
    );
    await act(async () => {
      await sameContextHook.result.current.handleUndoExecution(execSanitize.id);
    });
    expect(onWriteFeedback).toHaveBeenLastCalledWith({
      type: 'success',
      text: expect.not.stringContaining('C:\\Users\\alice\\secret.md'),
    });

    // 2. A-TL-14: LIFO 批量撤销中途失败报出已撤销项数与剩余项数，以及 confirmForceUndo 忙锁提示
    const e1 = makeExecution('e1', '2026-12-28T10:00:01.000Z', '步骤1');
    const e2 = makeExecution('e2', '2026-12-28T10:00:02.000Z', '步骤2');
    const e3 = makeExecution('e3', '2026-12-28T10:00:03.000Z', '步骤3');
    const batchList = [e1, e2, e3];
    onWriteFeedback.mockClear();
    mocks.undoAgentActionViaBridge.mockReset();
    mocks.undoAgentActionViaBridge
      .mockResolvedValueOnce({ ok: true, message: '已撤销3' })
      .mockResolvedValueOnce({ ok: false, message: 'SQLITE_READONLY' });

    const lifoHook = renderHook(() =>
      useAgentApprovalAndUndo({
        ownerId: 'owner-atl14',
        activeSessionId: 'session-1',
        incognito: false,
        isSurfaceActive: true,
        sessionExecutions: batchList,
        findExecutionById: (id) => batchList.find((e) => e.id === id),
        onExecutionUndone: vi.fn(),
        onWriteFeedback,
      }),
    );
    await act(async () => {
      await lifoHook.result.current.handleUndoMultipleExecutions(['e1', 'e2', 'e3']);
    });
    expect(onWriteFeedback).toHaveBeenLastCalledWith({
      type: 'error',
      text: '已撤销 1 项，第 2 项撤销失败，已停止继续撤销其余 1 项',
    });

    // A-FE-14 冲突提示脱敏 + A-TL-14 confirmForceUndo 忙碌拦截温和提示
    mocks.undoAgentActionViaBridge.mockResolvedValueOnce({
      ok: false,
      conflict: true,
      conflictMessage: '冲突：Error invoking remote method \'x\': 密钥 sk-proj-1234567890abcdef',
    });
    let turnBusy = false;
    const conflictHook = renderHook(() =>
      useAgentApprovalAndUndo({
        ownerId: 'owner-atl14-busy',
        activeSessionId: 'session-1',
        incognito: false,
        isSurfaceActive: true,
        sessionExecutions: [e1],
        findExecutionById: (id) => (id === e1.id ? e1 : undefined),
        isTurnBusy: () => turnBusy,
        onExecutionUndone: vi.fn(),
        onWriteFeedback,
      }),
    );
    await act(async () => {
      await conflictHook.result.current.handleUndoExecution(e1.id);
    });
    expect(conflictHook.result.current.pendingUndoConflict?.message).not.toContain('sk-proj-1234567890abcdef');
    expect(conflictHook.result.current.pendingUndoConflict?.message).not.toContain('Error invoking remote method');
    turnBusy = true;
    onWriteFeedback.mockClear();
    await act(async () => {
      await conflictHook.result.current.confirmForceUndo();
    });
    expect(onWriteFeedback).toHaveBeenCalledWith({
      type: 'error',
      text: '当前对话或操作正在处理中，请稍后再确认撤销。',
    });

    // 3. A-FE-16: reject status_mismatch 清理失效卡（但 transientError 保留）; refresh unrefreshable 标过期
    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-term-1',
      sessionId: 'session-1',
      assistantMessageId: 'msg-1',
      status: 'awaiting_approval',
      pendingActions: [],
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    };
    const statusHook = renderHook(() =>
      useAgentApprovalAndUndo({
        ownerId: 'owner-afe16',
        activeSessionId: 'session-1',
        incognito: false,
        isSurfaceActive: true,
        findExecutionById: () => undefined,
        onExecutionUndone: vi.fn(),
        onWriteFeedback,
      }),
    );
    act(() => {
      statusHook.result.current.setPendingRuns([pendingRun]);
    });
    mocks.refreshPendingAgentRun.mockResolvedValueOnce({
      ok: false,
      runId: 'run-term-1',
      status: 'unrefreshable',
      message: '目标数据已无法刷新',
    });
    await act(async () => {
      await statusHook.result.current.handleRefreshAgentConflict('run-term-1');
    });
    // STR-22: 移除 1970-01-01 假过期 hack，改为真实 status: 'expired'。
    expect(statusHook.result.current.pendingRuns[0]?.status).toBe('expired');
    expect(statusHook.result.current.pendingRuns[0]?.expiresAt).toBe('2099-01-01T00:00:00.000Z');

    mocks.rejectAgentRun.mockResolvedValueOnce({
      ok: false,
      runId: 'run-term-1',
      status: 'status_mismatch',
      message: '已处理',
    });
    await act(async () => {
      await statusHook.result.current.handleRejectAgentRun('run-term-1');
    });
    expect(statusHook.result.current.pendingRuns).toHaveLength(0);
  });

  it('prevents cross-session pending run and undo/inspector leakage when switching sessions mid-turn', async () => {
    mocks.rejectAgentRun.mockReset();
    mocks.rejectAgentRun.mockResolvedValue({ ok: true, runId: 'run-incog-a', status: 'rejected' });

    // 1. upsertPendingRun rejects cross-session regular runs (without rejecting backend) and rejects orphaned incognito runs
    const approvalHook = renderHook(
      ({ activeSessionId, incognito }: { activeSessionId: string; incognito: boolean }) =>
        useAgentApprovalAndUndo({
          ownerId: 'owner-cross-session',
          activeSessionId,
          incognito,
          isSurfaceActive: true,
          findExecutionById: () => undefined,
          onExecutionUndone: vi.fn(),
          onWriteFeedback: vi.fn(),
        }),
      { initialProps: { activeSessionId: 'session-B', incognito: false } },
    );

    act(() => {
      approvalHook.result.current.upsertPendingRun(makePendingRun('run-from-session-1'), false);
    });
    expect(approvalHook.result.current.pendingRuns).toHaveLength(0);
    expect(mocks.rejectAgentRun).not.toHaveBeenCalled();

    approvalHook.rerender({ activeSessionId: 'incognito:session-B', incognito: true });
    act(() => {
      approvalHook.result.current.upsertPendingRun(
        { ...makePendingRun('run-incog-a'), sessionId: 'incognito:session-A' },
        true,
      );
    });
    expect(approvalHook.result.current.pendingRuns).toHaveLength(0);
    expect(mocks.rejectAgentRun).toHaveBeenCalledWith({ runId: 'run-incog-a' });

    // 2. useAgentTurnRunner does not open inspector or enqueue undo actions into Session B when Session A turn resolves after switch
    let activeSessionId = 'session-1';
    let resolveTurn!: (val: unknown) => void;
    mocks.runAgentTurnThroughBridge.mockReset();
    mocks.runAgentTurnThroughBridge.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveTurn = resolve;
      }),
    );

    const openInspector = vi.fn();
    const enqueueUndoableActions = vi.fn();
    const upsertPendingRun = vi.fn();

    const makeSessionObj = (id: string) => ({
      id,
      title: id,
      topicKey: `source:${id}`,
      activeDate: '2026-12-28',
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
      lastMessageAt: '2026-12-28T10:00:00.000Z',
      messageCount: 0,
      archivedAt: null,
      pinned: false,
      pinnedAt: null,
    });

    const sessionStoreStub = {
      get chatSession() {
        return makeSessionObj(activeSessionId);
      },
      incognito: false,
      sessions: [makeSessionObj('session-1'), makeSessionObj('session-2')],
      getSnapshot: () => ({
        state: {
          activeSession: null,
          incognito: false,
          composerText: '',
          activeQuickMode: null,
          messages: [],
          clarifications: [],
          executions: [],
          persistedExecutions: [],
          chatToolState: { webSearch: false, webSearchEnabled: false, complexModeEnabled: false },
        },
        chatSession: makeSessionObj(activeSessionId),
        chatTopicKey: `source:${activeSessionId}`,
        activeChatModel: 'gpt-4o',
        chatRuntimeSettings: {
          providerPreset: 'openai',
          model: 'gpt-4o',
          modelSource: 'default',
          reasoningEffort: 'medium',
          replyLength: 'detailed',
          streamingEnabled: false,
        },
        activeEntryContext: null,
        effectiveActiveDate: '2026-12-28',
        options: { dayStartHour: 0, logicalToday: '2026-12-28' },
      }),
      setComposerText: vi.fn(),
      clearSentComposerDraft: vi.fn(),
      updateMessages: vi.fn(),
      patchMessage: vi.fn(),
      prependExecutions: vi.fn(),
      applyClarifications: vi.fn(),
      openInspector,
      persistSessionPatch: vi.fn(async () => makeSessionObj(activeSessionId)),
      emitSurfaceSync: vi.fn(),
      refreshSessionsAndExecutions: vi.fn(async () => undefined),
      markSyncTriggeredThisTurn: vi.fn(),
      runSerializedSessionWrite: vi.fn(async (_sid: string, fn: () => Promise<unknown>) => fn()),
      isSessionDeletingOrDeleted: () => false,
    } as unknown as AIChatSessionStore;

    const approvalStoreStub = {
      pendingRuns: [],
      pendingApprovalDraftsByRunId: {},
      setPendingRuns: vi.fn(),
      upsertPendingRun,
      removePendingRun: vi.fn(),
      clearRunConflict: vi.fn(),
      clearRunDraft: vi.fn(),
      enqueueUndoableActions,
      resetTransientState: vi.fn(),
    } as unknown as ReturnType<typeof useAgentApprovalAndUndo>;

    const runnerHook = renderHook(() =>
      useAgentTurnRunner({
        ownerId: 'runner-cross-session',
        sessionStore: sessionStoreStub,
        approvalStore: approvalStoreStub,
        settings: {
          ai: {
            providerPreset: 'openai',
            baseUrl: 'https://api.example.com/v1',
            model: 'gpt-4o',
            enableStreaming: false,
            allowWellnessWrites: true,
          },
          schedule: { dayStartHour: 0, startOfWeek: 1 },
        } as any,
        secretStatus: {
          configured: true,
          source: 'safeStorage',
          canPersist: true,
          secretVersion: 1,
        } as any,
        providerPresetId: 'openai',
        normalizedBaseUrl: 'https://api.example.com/v1',
        streamingEnabled: false,
        onWriteFeedback: vi.fn(),
      }),
    );

    let sendPromise!: Promise<void>;
    act(() => {
      sendPromise = runnerHook.result.current.sendMessage('跨会话测试');
    });
    await waitFor(() => expect(resolveTurn).toBeDefined());

    // Simulate user switching to session-2 while session-1 turn is still in flight
    activeSessionId = 'session-2';

    const crossResult: AgentRunResult = {
      ok: true,
      status: 'awaiting_approval',
      runId: 'run-cross-1',
      sessionId: 'session-1',
      assistantMessageId: 'assistant-cross-1',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '请确认写入',
      toolTrace: [
        {
          toolCallId: 'tc-cross-1',
          toolName: 'task.create',
          step: 1,
          riskTier: 'tier_a',
          status: 'succeeded',
          argumentSummary: '任务 A',
          resultSummary: '已创建任务 A',
          undoToken: 'tok-cross-1',
          durationMs: 10,
        },
      ],
      usageSummary: { promptTokens: 10, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 10 },
    };

    await act(async () => {
      resolveTurn({
        userMessage: {
          id: 'u-cross-1',
          sessionId: 'session-1',
          role: 'user',
          text: '跨会话测试',
          blocks: [{ kind: 'text', text: '跨会话测试' }],
          createdAt: '2026-12-28T10:00:00.000Z',
          status: 'complete',
        },
        assistantMessage: {
          id: 'assistant-cross-1',
          sessionId: 'session-1',
          role: 'assistant',
          text: '请确认写入',
          blocks: [{ kind: 'text', text: '请确认写入' }],
          createdAt: '2026-12-28T10:00:00.000Z',
          status: 'complete',
        },
        pendingRun: makePendingRun('run-cross-1'),
        result: crossResult,
      });
      await sendPromise;
    });

    expect(openInspector).not.toHaveBeenCalled();
    expect(enqueueUndoableActions).not.toHaveBeenCalled();
  });

  it('guards cross-session undo completion against stale context writes and reports owner undo busy state', async () => {
    const { isOwnerUndoBusy } = await import('./aiSessionBusyRegistry');
    const exec1 = makeExecution('exec-cross-undo', '2026-12-28T10:00:00.000Z', '跨会话撤销');
    let resolveUndo!: (val: { ok: boolean; message: string }) => void;
    mocks.undoAgentActionViaBridge.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveUndo = resolve;
      }),
    );

    const onExecutionUndone = vi.fn();
    const onWriteFeedback = vi.fn();
    const onMemoryChanged = vi.fn();
    const onSurfaceSync = vi.fn();

    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string }) =>
        useAgentApprovalAndUndo({
          ownerId: 'owner-cross-undo',
          activeSessionId: sessionId,
          incognito: false,
          isSurfaceActive: true,
          sessionExecutions: [exec1],
          findExecutionById: (id) => (id === exec1.id ? exec1 : undefined),
          onExecutionUndone,
          onWriteFeedback,
          onMemoryChanged,
          onSurfaceSync,
        }),
      { initialProps: { sessionId: 'session-a' } },
    );

    let undoPromise!: Promise<unknown>;
    act(() => {
      undoPromise = result.current.handleUndoExecution(exec1.id);
    });
    expect(isOwnerUndoBusy('owner-cross-undo')).toBe(true);

    // Switch session while undo IPC is still in flight
    rerender({ sessionId: 'session-b' });

    await act(async () => {
      resolveUndo({ ok: true, message: '已撤销' });
      await undoPromise;
    });

    expect(isOwnerUndoBusy('owner-cross-undo')).toBe(false);
    // Still records original Session A execution for persisted cache/retry sync, while suppressing stale Session B toast
    expect(onExecutionUndone).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'exec-cross-undo', sessionId: 'session-1', undoAvailable: false }),
      true,
    );
    expect(onWriteFeedback).not.toHaveBeenCalled();
  });

  it('caches approval drafts per session, smartly merges conflict refreshes, marks superseded, detects cross-midnight/lease, and serializes cross-turn undo (STR-21/22/23/28)', async () => {
    const { resetSessionApprovalDraftCacheForTests } = await import('./useAIChatSessionStore');
    const { READ_ONLY_EXTERNAL_WRITE_LEASE_MESSAGE } = await import('./useAgentApprovalAndUndo');
    resetSessionApprovalDraftCacheForTests();
    mocks.listPendingAgentRuns.mockResolvedValue([]);
    mocks.undoAgentActionViaBridge.mockResolvedValue({ ok: true, message: '已撤销' });

    const runA: AgentPendingRunSummary = {
      runId: 'run-draft-a',
      sessionId: 'session-draft-a',
      assistantMessageId: 'msg-draft-a',
      status: 'awaiting_approval',
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2020-01-01T08:00:00.000Z',
      updatedAt: '2020-01-01T08:00:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-1',
          toolName: 'task.update',
          riskTier: 'tier_b',
          label: '更新任务',
          summary: '更新标题与备注',
          args: { title: '原标题', note: '原备注' },
          expectedVersions: [],
          idempotencyKey: 'idem-d1',
        },
      ],
    };

    const onWriteFeedback = vi.fn();
    const hook = renderHook(
      ({ sessionId }: { sessionId: string }) =>
        useAgentApprovalAndUndo({
          ownerId: 'owner-str-batch',
          activeSessionId: sessionId,
          incognito: false,
          isSurfaceActive: true,
          dayStartHour: 0,
          findExecutionById: () => undefined,
          onExecutionUndone: vi.fn(),
          onWriteFeedback,
        }),
      { initialProps: { sessionId: 'session-draft-a' } },
    );

    act(() => {
      hook.result.current.setPendingRuns([runA]);
      hook.result.current.handlePendingApprovalEditsChange('run-draft-a', {
        'tc-1': { title: '用户改后的标题', note: '用户改后的备注' },
      });
    });

    // STR-28: 跨午夜旧审批卡标注
    expect(hook.result.current.crossMidnightRunIds.has('run-draft-a')).toBe(true);

    // STR-22: 切去 session-b 重置瞬态再切回 session-a，草稿仍保留
    act(() => {
      hook.result.current.resetTransientState();
    });
    hook.rerender({ sessionId: 'session-draft-b' });
    hook.rerender({ sessionId: 'session-draft-a' });
    act(() => {
      hook.result.current.setPendingRuns([runA]);
    });
    expect(hook.result.current.pendingApprovalDraftsByRunId['run-draft-a']?.editedValuesByToolCallId['tc-1']).toEqual({
      title: '用户改后的标题',
      note: '用户改后的备注',
    });

    // STR-22: 冲突刷新时仅保留服务端未变字段(note)，丢弃服务端已变字段(title)并显式提醒
    mocks.refreshPendingAgentRun.mockResolvedValueOnce({
      ok: true,
      runId: 'run-draft-a',
      status: 'refreshed',
      message: 'ok',
      pendingRun: {
        ...runA,
        pendingActions: [
          {
            ...runA.pendingActions[0]!,
            args: { title: '服务端新标题', note: '原备注' },
          },
        ],
      },
    });
    await act(async () => {
      await hook.result.current.handleRefreshAgentConflict('run-draft-a');
    });
    expect(hook.result.current.pendingApprovalDraftsByRunId['run-draft-a']?.editedValuesByToolCallId['tc-1']).toEqual({
      note: '用户改后的备注',
    });
    expect(hook.result.current.refreshedConflictFieldsByRunId['run-draft-a']).toContain('标题');
    expect(onWriteFeedback).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        text: expect.stringContaining('标题'),
      }),
    );

    // STR-21: markRunsSuperseded 将旧审批卡标为 superseded 且不删卡
    act(() => {
      hook.result.current.markRunsSuperseded('session-draft-a');
    });
    expect(hook.result.current.pendingRuns[0]?.status).toBe('superseded');

    // STR-23: 若存在更晚一轮对同一记录的未撤销修改，撤销较早一轮会提示先撤较晚一轮
    const olderExec = makeExecution('exec-old', '2026-12-28T09:00:00.000Z', '更新任务「高数」');
    const newerExec = makeExecution('exec-new', '2026-12-28T10:00:00.000Z', '更新任务「高数」');
    const orderFeedback = vi.fn();
    mocks.undoAgentActionViaBridge.mockClear();
    const orderHook = renderHook(() =>
      useAgentApprovalAndUndo({
        ownerId: 'owner-order',
        activeSessionId: 'session-1',
        incognito: false,
        isSurfaceActive: true,
        sessionExecutions: [olderExec, newerExec],
        findExecutionById: (id) => (id === olderExec.id ? olderExec : id === newerExec.id ? newerExec : undefined),
        onExecutionUndone: vi.fn(),
        onWriteFeedback: orderFeedback,
      }),
    );
    let outcome = '';
    await act(async () => {
      outcome = await orderHook.result.current.handleUndoExecution(olderExec.id);
    });
    expect(outcome).toBe('skipped');
    expect(mocks.undoAgentActionViaBridge).not.toHaveBeenCalled();
    expect(orderFeedback).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        text: expect.stringContaining('请先撤销较晚一轮'),
      }),
    );

    // STR-28: 外部写锁生效时暴露 readOnlyLeaseMessage 并阻止撤销
    const prevApi = window.electronAPI;
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      ...prevApi,
      externalAgentGetLeaseState: vi.fn(async () => ({
        mode: 'active_write_lease' as ExternalAgentLeaseMode,
        leaseId: 'lease-1',
        batchId: null,
        clientId: 'codex',
        readCountActive: 0,
        deferredFocusCount: 0,
      })),
    };
    const leaseFeedback = vi.fn();
    const leaseHook = renderHook(() =>
      useAgentApprovalAndUndo({
        ownerId: 'owner-lease',
        activeSessionId: 'session-1',
        incognito: false,
        isSurfaceActive: true,
        sessionExecutions: [newerExec],
        findExecutionById: (id) => (id === newerExec.id ? newerExec : undefined),
        onExecutionUndone: vi.fn(),
        onWriteFeedback: leaseFeedback,
      }),
    );
    await waitFor(() => {
      expect(leaseHook.result.current.externalWriteLeaseActive).toBe(true);
    });
    expect(leaseHook.result.current.readOnlyLeaseMessage).toBe(READ_ONLY_EXTERNAL_WRITE_LEASE_MESSAGE);
    await act(async () => {
      await leaseHook.result.current.handleUndoExecution(newerExec.id);
    });
    expect(leaseFeedback).toHaveBeenCalledWith({
      type: 'error',
      text: READ_ONLY_EXTERNAL_WRITE_LEASE_MESSAGE,
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = prevApi;
    resetSessionApprovalDraftCacheForTests();
  });

  it('preserves versionConflictRunIds when handleRefreshAgentConflict fails or throws (AI-UX-006)', async () => {
    const run = makePendingRun('run-conflict-keep');
    mocks.listPendingAgentRuns.mockResolvedValue([run]);
    mocks.refreshPendingAgentRun
      .mockResolvedValueOnce({ ok: false, status: 'storage_error', message: '网络暂不可用' })
      .mockRejectedValueOnce(new Error('刷新通道异常'));

    const feedback = vi.fn();
    const { result } = renderHook(() =>
      useAgentApprovalAndUndo({
        ownerId: 'owner-conflict-keep',
        activeSessionId: 'session-1',
        incognito: false,
        isSurfaceActive: true,
        sessionExecutions: [],
        findExecutionById: () => undefined,
        onExecutionUndone: vi.fn(),
        onWriteFeedback: feedback,
      }),
    );

    await waitFor(() => {
      expect(result.current.pendingRuns).toHaveLength(1);
    });

    act(() => {
      result.current.setRunConflict(run.runId, '记录已被修改，请先刷新最新状态', {
        isVersionConflict: true,
      });
    });
    expect(result.current.versionConflictRunIds.has(run.runId)).toBe(true);

    await act(async () => {
      await result.current.handleRefreshAgentConflict(run.runId);
    });
    expect(result.current.versionConflictRunIds.has(run.runId)).toBe(true);
    expect(result.current.conflictByRunId[run.runId]).toContain('网络暂不可用');

    await act(async () => {
      await result.current.handleRefreshAgentConflict(run.runId);
    });
    expect(result.current.versionConflictRunIds.has(run.runId)).toBe(true);
    expect(result.current.conflictByRunId[run.runId]).toContain('刷新通道异常');
  });
});
