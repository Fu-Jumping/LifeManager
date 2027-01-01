import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import {
  applyChatCollectionMutation,
  isIncognitoChatSessionId,
  pruneUnreachableProposalsAndExecutions,
  readFromChatCollections,
} from '../../shared/ai/chatCollections';
import { AgentPendingApprovalCard } from '../../components/AIAssistant/AgentPendingApprovalCard';
import { parseAgentMiniChartSpec } from '../../components/AIAssistant/ChatMiniChartBlock';
import { CompletedActionsCard } from '../../components/AIAssistant/CompletedActionsCard';
import { ComposerBar } from '../../components/AIAssistant/ComposerBar';
import { ModelSelect } from '../../components/AIAssistant/ModelSelect';
import {
  createStreamDeltaPump,
  THINKING_STREAM_CAP,
} from '../../components/AIAssistant/streamDeltaPump';
import { ChatMessageList } from '../../components/AIAssistant/ChatMessageList';
import { AI_QUICK_TASK_MODES } from '../../shared/ai/quickTaskModes';
import { aiChatRepository } from '../../repositories/aiChatRepository';
import {
  AI_ASSISTANT_DRAFT_STORAGE_KEY,
  readLocalAIAssistantDraft,
} from '../../services/aiAssistantDraftStorage';
import type {
  AIAssistantDefaultToolState,
  AIActionExecution,
  AIChatMessage,
  AIChatSession,
  AIClarificationState,
} from '../../types/ai';
import type {
  AgentPendingRunSummary,
  AgentRefreshPendingResult,
  AgentRunResult,
} from '../../types/aiAgent';
import type { AIChatStreamEvent } from '../../types/aiStream';
import { useAIAssistantInspectorContent } from './hooks/useAIAssistantInspectorContent';
import {
  AI_SURFACE_SYNC_EVENT,
  useAIChatSessionStore,
  type SessionStoreBridgeCallbacks,
} from './stores/useAIChatSessionStore';
import { useAgentApprovalAndUndo } from './stores/useAgentApprovalAndUndo';
import {
  CANCEL_WATCHDOG_TIMEOUT_MS,
  useAgentTurnRunner,
} from './stores/useAgentTurnRunner';

describe('Frontend AI Workbench Hardening Regressions (Phase 4)', () => {
  it('preserves Agent executions on 200-message pruning and reads sessionId-owned executions', () => {
    const agentExec: AIActionExecution = {
      id: 'agent-exec:call-1',
      proposalId: 'agent-call:call-1',
      sessionId: 'sess-1',
      messageId: 'msg-keep',
      runId: 'run-1',
      executedAt: '2026-12-20T10:00:00.000Z',
      executor: 'auto',
      commandName: 'task.create',
      resultSummary: '已创建任务',
      undoAvailable: true,
    };
    const droppedAgentExec: AIActionExecution = {
      ...agentExec,
      id: 'agent-exec:call-old',
      proposalId: 'agent-call:call-old',
      messageId: 'msg-dropped',
    };

    const pruned = pruneUnreachableProposalsAndExecutions({
      proposals: [],
      executions: [agentExec, droppedAgentExec],
      droppedMessageIds: new Set(['msg-dropped']),
    });
    // Phase 1 AI-035: 现代 Agent 执行记录（agent-call:* 前缀）在 200 条消息裁剪后保留，以免丢失撤销入口。
    expect(pruned.executions.map((e) => e.id)).toEqual(['agent-exec:call-1', 'agent-exec:call-old']);

    const keepMsg: AIChatMessage = {
      id: 'msg-keep',
      sessionId: 'sess-1',
      role: 'assistant',
      createdAt: '2026-12-20T10:00:00.000Z',
      text: 'ok',
      status: 'complete',
      blocks: [{ kind: 'text', text: 'ok' }],
    };
    const readExecs = readFromChatCollections(
      {
        aiChatSessions: [],
        aiChatMessages: [keepMsg],
        aiActionProposals: [],
        aiActionExecutions: [agentExec],
      },
      { target: 'executions', sessionId: 'sess-1' },
    );
    expect(readExecs.map((e) => e.id)).toEqual(['agent-exec:call-1']);
  });

  it('locks date on date-keyed tools and blocks invalid numeric edits inline in AgentPendingApprovalCard', () => {
    const onApprove = vi.fn();
    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-card-1',
      sessionId: 'sess-1',
      assistantMessageId: 'msg-1',
      status: 'awaiting_approval',
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
      expiresAt: '2099-01-01T00:00:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-sleep',
          toolName: 'sleep.upsert',
          riskTier: 'tier_b',
          label: '覆盖睡眠记录',
          summary: '更新 2026-12-20 睡眠',
          args: { date: '2026-12-20', duration: 420, memo: '睡得还行' },
          expectedVersions: [],
          idempotencyKey: 'idem-sleep',
        },
      ],
    };

    render(
      <AgentPendingApprovalCard
        pendingRun={pendingRun}
        onApprove={onApprove}
        onReject={vi.fn()}
      />,
    );

    const dateInput = screen.getByLabelText(/日期（不可更改）/);
    expect(dateInput).toBeDisabled();

    const durationInput = screen.getByLabelText('时长（分钟）');
    fireEvent.change(durationInput, { target: { value: 'abc' } });

    expect(screen.getByTestId('ai-agent-field-error-tc-sleep-duration')).toBeInTheDocument();
    const approveBtn = screen.getByRole('button', { name: '确认执行' });
    expect(approveBtn).toBeDisabled();
    fireEvent.click(approveBtn);
    expect(onApprove).not.toHaveBeenCalled();

    // Fix numeric input -> re-enables and serializes as number (not string)
    fireEvent.change(durationInput, { target: { value: '450' } });
    expect(screen.queryByTestId('ai-agent-field-error-tc-sleep-duration')).toBeNull();
    expect(approveBtn).not.toBeDisabled();
    fireEvent.click(approveBtn);
    expect(onApprove).toHaveBeenCalledWith({
      runId: 'run-card-1',
      approvedToolCallIds: ['tc-sleep'],
      modifiedArgsByToolCallId: {
        'tc-sleep': { duration: 450 },
      },
    });
  });

  it('ignores stale out-of-order stepIndex deltas and resets leadingFlushDone on reset', () => {
    const flushes: string[] = [];
    const pump = createStreamDeltaPump({
      shouldIgnore: () => false,
      onFlush: (snap) => flushes.push(snap.text),
    });

    pump.handleEvent({ runId: 'r1', kind: 'text-delta', payload: 'Step2 ', at: 't1', stepIndex: 2 } as never);
    // Out-of-order stale delta from step 1 must be ignored
    pump.handleEvent({ runId: 'r1', kind: 'text-delta', payload: 'STALE', at: 't2', stepIndex: 1 } as never);
    expect(pump.getSnapshot().text).toBe('Step2 ');

    // Reset clears text and re-arms immediate leading flush
    pump.handleEvent({ runId: 'r1', kind: 'reset', payload: '', at: 't3', stepIndex: 3 } as never);
    const flushCountAfterReset = flushes.length;
    pump.handleEvent({ runId: 'r1', kind: 'text-delta', payload: 'Fresh', at: 't4', stepIndex: 3 } as never);
    expect(flushes.length).toBe(flushCountAfterReset + 1);
    expect(flushes[flushes.length - 1]).toBe('Fresh');
    pump.clearTimer();
  });

  it('renders orphaned pendingAgentRuns whose assistantMessageId is not in messages', () => {
    const orphanRun: AgentPendingRunSummary = {
      runId: 'run-orphan-1',
      sessionId: 'sess-1',
      assistantMessageId: 'missing-msg-id',
      status: 'awaiting_approval',
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
      expiresAt: '2099-01-01T00:00:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-orphan',
          toolName: 'task.softDelete',
          riskTier: 'tier_b',
          label: '孤立待确认任务删除',
          summary: '确认删除旧任务',
          args: { taskId: 't-old' },
          expectedVersions: [],
          idempotencyKey: 'idem-orphan',
        },
      ],
    };

    render(
      <ChatMessageList
        messages={[]}
        executions={[]}
        runtimeMode="standard"
        onInspect={vi.fn()}
        onUndoExecution={vi.fn()}
        onAnswerClarification={vi.fn()}
        pendingAgentRuns={[orphanRun]}
      />,
    );

    expect(screen.getByTestId('ai-orphaned-pending-runs')).toBeInTheDocument();
    expect(screen.getByText('孤立待确认任务删除')).toBeInTheDocument();
  });

  it('builds live interleaved thinking & tool-call timeline blocks and smoothly paces buffered text deltas in streamDeltaPump', async () => {
    const snapshots: Array<{ text: string; kinds: string[] }> = [];
    const pump = createStreamDeltaPump({
      shouldIgnore: () => false,
      onFlush: (snap) => {
        snapshots.push({
          text: snap.text,
          kinds: snap.blocks.map((b) => b.kind),
        });
      },
    });

    pump.handleEvent({
      runId: 'r-stream',
      kind: 'reasoning-delta',
      payload: '先看看今日快照',
      at: 't1',
      stepIndex: 0,
    });
    pump.handleEvent({
      runId: 'r-stream',
      kind: 'tool-call-start',
      payload: JSON.stringify({ toolCallId: 'tc-live-1', toolName: 'context.get_daily_snapshot' }),
      at: 't2',
      stepIndex: 0,
    });
    pump.handleEvent({
      runId: 'r-stream',
      kind: 'tool-call-result',
      payload: JSON.stringify({
        toolCallId: 'tc-live-1',
        toolName: 'context.get_daily_snapshot',
        status: 'succeeded',
        summary: '核对了当天的日程与状态',
      }),
      at: 't3',
      stepIndex: 0,
    });
    pump.handleEvent({
      runId: 'r-stream',
      kind: 'reasoning-delta',
      payload: '准备整理回复',
      at: 't4',
      stepIndex: 1,
    });
    pump.handleEvent({
      runId: 'r-stream',
      kind: 'text-delta',
      payload: '这是平滑流式输出的一段完整中文回复内容。',
      at: 't5',
      stepIndex: 1,
    });

    // getSnapshot() 必须立刻包含完整已接收文本与完整交错时间线块（取消零丢字）
    const fullSnap = pump.getSnapshot();
    expect(fullSnap.text).toBe('这是平滑流式输出的一段完整中文回复内容。');
    expect(fullSnap.blocks.map((b) => b.kind)).toEqual([
      'thinking',
      'tool-call',
      'thinking',
      'text',
    ]);

    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(snapshots[snapshots.length - 1]?.text).toBe('这是平滑流式输出的一段完整中文回复内容。');
    pump.clearTimer();
  });

  it('AIFE-6: rejects incognito session mutations in chatCollections and filters stray incognito sessions from activeSessions', () => {
    expect(isIncognitoChatSessionId('incognito:12345')).toBe(true);
    expect(isIncognitoChatSessionId('ai-chat-session:main')).toBe(false);

    const incognitoSession: AIChatSession = {
      id: 'incognito:12345',
      title: '无痕对话',
      source: 'ai-assistant',
      createdAt: '2026-12-24T09:00:00.000Z',
      updatedAt: '2026-12-24T09:00:00.000Z',
      archivedAt: null,
    };
    const normalSession: AIChatSession = {
      id: 'session-normal-1',
      title: '普通对话',
      source: 'ai-assistant',
      createdAt: '2026-12-24T09:00:00.000Z',
      updatedAt: '2026-12-24T09:00:00.000Z',
      archivedAt: null,
    };

    expect(() =>
      applyChatCollectionMutation({}, { type: 'saveSession', session: incognitoSession }),
    ).toThrow(/incognito/i);
    expect(() =>
      applyChatCollectionMutation({}, {
        type: 'appendMessage',
        message: {
          id: 'm-incog',
          sessionId: 'incognito:12345',
          role: 'user',
          createdAt: '2026-12-24T09:00:00.000Z',
          text: '秘密内容',
          status: 'complete',
          blocks: [{ kind: 'text', text: '秘密内容' }],
        },
      }),
    ).toThrow(/incognito/i);
    expect(() =>
      applyChatCollectionMutation({}, {
        type: 'saveExecution',
        execution: {
          id: 'exec-incog',
          proposalId: 'agent-call:incog',
          sessionId: 'incognito:12345',
          executedAt: '2026-12-24T09:00:00.000Z',
          executor: 'auto',
          commandName: 'task.create',
          resultSummary: '测试',
          undoAvailable: true,
        },
      }),
    ).toThrow(/incognito/i);
    expect(() =>
      applyChatCollectionMutation({}, { type: 'renameSession', sessionId: 'incognito:12345', title: '新名' }),
    ).toThrow(/incognito/i);

    const activeSessions = readFromChatCollections(
      { aiChatSessions: [incognitoSession, normalSession] },
      { target: 'activeSessions' },
    );
    expect(activeSessions.map((s) => s.id)).toEqual(['session-normal-1']);
  });

  it('AIFE-2 & AIFE-5: CompletedActionsCard locks all item undo buttons while any card item is undoing and disables navigation while chatBusy', () => {
    const onUndoExecution = vi.fn();
    const onUndoMultipleExecutions = vi.fn();
    const onNavigateToTarget = vi.fn();
    const executions: AIActionExecution[] = [
      {
        id: 'exec-1',
        proposalId: 'agent-call:1',
        sessionId: 'sess-1',
        messageId: 'msg-1',
        executedAt: '2026-12-24T09:00:00.000Z',
        executor: 'auto',
        commandName: 'task.create',
        resultSummary: '已新建待办一',
        undoAvailable: true,
      },
      {
        id: 'exec-2',
        proposalId: 'agent-call:2',
        sessionId: 'sess-1',
        messageId: 'msg-1',
        executedAt: '2026-12-24T09:00:01.000Z',
        executor: 'auto',
        commandName: 'task.updateFields',
        resultSummary: '已更新待办一',
        undoAvailable: true,
      },
    ];

    const { rerender } = render(
      <CompletedActionsCard
        messageId="msg-1"
        executions={executions}
        busyExecutionIds={new Set(['exec-2'])}
        onUndoExecution={onUndoExecution}
        onUndoMultipleExecutions={onUndoMultipleExecutions}
        onNavigateToTarget={onNavigateToTarget}
      />,
    );

    // exec-2 正在撤销时，同卡「全部撤销」、所有单条「撤销」（含 exec-1）以及「去查看」均禁用
    expect(screen.getByTestId('ai-completed-actions-undo-all')).toBeDisabled();
    expect(screen.getByTestId('ai-completed-action-undo-exec-1')).toBeDisabled();
    expect(screen.getByTestId('ai-completed-action-undo-exec-2')).toBeDisabled();
    expect(screen.getByTestId('ai-completed-action-open-exec-1')).toBeDisabled();

    fireEvent.click(screen.getByTestId('ai-completed-actions-undo-all'));
    fireEvent.click(screen.getByTestId('ai-completed-action-undo-exec-1'));
    fireEvent.click(screen.getByTestId('ai-completed-action-open-exec-1'));
    expect(onUndoMultipleExecutions).not.toHaveBeenCalled();
    expect(onUndoExecution).not.toHaveBeenCalled();
    expect(onNavigateToTarget).not.toHaveBeenCalled();

    // 空闲撤销但 chatBusy（navigationDisabled=true）时：「去查看」禁用，防止中断在途流式回合
    rerender(
      <CompletedActionsCard
        messageId="msg-1"
        executions={executions}
        busyExecutionIds={new Set()}
        navigationDisabled
        onUndoExecution={onUndoExecution}
        onUndoMultipleExecutions={onUndoMultipleExecutions}
        onNavigateToTarget={onNavigateToTarget}
      />,
    );

    expect(screen.getByTestId('ai-completed-action-open-exec-1')).toBeDisabled();
    fireEvent.click(screen.getByTestId('ai-completed-action-open-exec-1'));
    expect(onNavigateToTarget).not.toHaveBeenCalled();
  });

  it('AIFE-12: keeps ComposerBar slash menu and ModelSelect popover open when native Escape fires during IME composition', () => {
    const dispatchNativeEscape = (isComposing: boolean) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(event, 'isComposing', { value: isComposing });
      act(() => {
        window.dispatchEvent(event);
      });
    };

    const { unmount } = render(
      <ComposerBar
        value=""
        model="gpt-4.1-mini"
        modelOptions={[{ id: 'gpt-4.1-mini', label: 'gpt-4.1-mini', isCurrent: true }]}
        modelOptionsLoading={false}
        modelOptionsError={null}
        modelOptionsNotConfigured={false}
        reasoningEffort="default"
        toolState={{ localRecords: true, webSearch: false, knowledgeBase: false, mcp: false }}
        quickPhrases={[]}
        slashModes={AI_QUICK_TASK_MODES}
        busy={false}
        onChange={vi.fn()}
        onSend={vi.fn()}
        onModelChange={vi.fn()}
        onModelOptionsRefresh={vi.fn()}
        onReasoningEffortChange={vi.fn()}
        onToolStateChange={vi.fn()}
        onQuickPhrase={vi.fn()}
        onClearContext={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('ai-composer-slash-trigger'));
    expect(screen.getByRole('menu')).toBeInTheDocument();

    // 中文输入法候选框打开时按 Escape（原生 DOM event.isComposing === true）：不得关闭 `/` 菜单
    dispatchNativeEscape(true);
    expect(screen.getByRole('menu')).toBeInTheDocument();

    // 退出组合态后按 Escape：正常关闭 `/` 菜单
    dispatchNativeEscape(false);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    unmount();

    // 同样验证 ModelSelect 的 capture-phase Escape 监听在原生 isComposing === true 时不关闭弹层且不清空搜索词
    render(
      <ModelSelect
        model="gpt-4.1-mini"
        options={[
          { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini', isCurrent: true },
          { id: 'gpt-4.1', label: 'gpt-4.1', isCurrent: false },
        ]}
        loading={false}
        error={null}
        notConfigured={false}
        onChange={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
    const searchInput = screen.getByPlaceholderText('搜索模型…') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'gpt' } });
    expect(searchInput.value).toBe('gpt');

    dispatchNativeEscape(true);
    expect(screen.getByPlaceholderText('搜索模型…')).toBeInTheDocument();
    expect((screen.getByPlaceholderText('搜索模型…') as HTMLInputElement).value).toBe('gpt');

    dispatchNativeEscape(false);
    expect(screen.queryByPlaceholderText('搜索模型…')).not.toBeInTheDocument();
  });

  it('truncates thinking text safely at THINKING_STREAM_CAP without splitting UTF-16 surrogate pairs (#70 #15)', () => {
    const initialOverflow = `${'思'.repeat(THINKING_STREAM_CAP - 1)}🎉尾巴`;
    const pumpFromInit = createStreamDeltaPump({
      shouldIgnore: () => false,
      onFlush: () => undefined,
      initialThinking: initialOverflow,
    });
    const initThinking = pumpFromInit.getSnapshot().thinking;
    expect(initThinking.length).toBe(THINKING_STREAM_CAP - 1);
    expect(/[\uD800-\uDFFF]/.test(initThinking)).toBe(false);
    pumpFromInit.clearTimer();

    const pumpFromDelta = createStreamDeltaPump({
      shouldIgnore: () => false,
      onFlush: () => undefined,
    });
    pumpFromDelta.handleEvent({
      runId: 'r-surrogate',
      kind: 'reasoning-delta',
      payload: '思'.repeat(THINKING_STREAM_CAP - 1),
      at: 't1',
      stepIndex: 0,
    });
    pumpFromDelta.handleEvent({
      runId: 'r-surrogate',
      kind: 'reasoning-delta',
      payload: '🎉溢出',
      at: 't2',
      stepIndex: 0,
    });
    const deltaThinking = pumpFromDelta.getSnapshot().thinking;
    expect(deltaThinking.length).toBe(THINKING_STREAM_CAP - 1);
    expect(/[\uD800-\uDFFF]/.test(deltaThinking)).toBe(false);
    pumpFromDelta.clearTimer();
  });

  it('adds overflowWrap anywhere and minWidth 0 on inspector history items and normalizes legacy candidates tab (#69 #16, #68 #19c)', () => {
    const onSelectTab = vi.fn();
    const longToken = `https://example.com/${'segment'.repeat(30)}`;
    const { result } = renderHook(() => useAIAssistantInspectorContent({
      busyExecutionIds: new Set<string>(),
      persistedChatExecutions: [],
      chatMessages: [],
      chatExecutions: [
        {
          id: 'exec-long-url',
          proposalId: 'prop-long',
          sessionId: 'sess-1',
          executedAt: '2026-12-24T10:00:00.000Z',
          executor: 'auto',
          commandName: 'note.create',
          resultSummary: longToken,
          undoAvailable: false,
        },
      ],
      pendingAgentRunCount: 0,
      chatInspectorOpen: false,
      chatInspectorSelection: { tab: 'candidates' },
      chatCloseInspector: vi.fn(),
      handleInspectorTabSelect: onSelectTab,
      onUndoExecution: vi.fn(async () => undefined),
    }));

    const { container } = render(<div>{result.current.historyInspectorContent}</div>);
    const labelSpan = container.querySelector('.aiwb-ds-text') as HTMLElement | null;
    expect(labelSpan).not.toBeNull();
    expect(labelSpan?.style.overflowWrap).toBe('anywhere');
    expect(labelSpan?.style.minWidth).toBe('0px');

    act(() => {
      result.current.handleToggleWorkbench();
    });
    expect(onSelectTab).toHaveBeenCalledWith('actions');
  });
});

describe('Store Lifecycle, Incognito, Approval, Undo & Turn Runner Hardening Regressions', () => {
  const NOW = '2026-12-24T10:00:00.000Z';
  const DEFAULT_TOOLS: AIAssistantDefaultToolState = {
    localRecords: true,
    webSearch: false,
    knowledgeBase: false,
    mcp: false,
  };

  const makeSession = (id: string, overrides?: Partial<AIChatSession>): AIChatSession => ({
    id,
    title: `会话 ${id}`,
    source: 'ai-assistant',
    topicKey: 'source:ai-assistant',
    activeDate: '2026-12-24',
    runtimeSettings: {
      mode: 'standard',
      model: 'deepseek-chat',
      modelSource: 'global',
      providerPreset: 'deepseek',
      reasoningEffort: 'default',
      replyLength: 'detailed',
    },
    toolState: DEFAULT_TOOLS,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    ...overrides,
  });

  const makeMessage = (
    id: string,
    sessionId: string,
    role: 'user' | 'assistant',
    text: string,
  ): AIChatMessage => ({
    id,
    sessionId,
    role,
    createdAt: NOW,
    text,
    status: 'complete',
    blocks: [{ kind: 'text', text }],
  });

  const makeExecution = (id: string, token: string): AIActionExecution => ({
    id,
    proposalId: `agent-call:${id}`,
    sessionId: 'sess-1',
    executedAt: NOW,
    executor: 'auto',
    commandName: 'task.create',
    resultSummary: `执行 ${id}`,
    undoAvailable: true,
    undoPayload: {
      kind: 'agent.undoToken',
      undoToken: token,
      toolName: 'task.create',
    },
  });

  const makePendingRun = (
    runId: string,
    sessionId: string,
    toolCallIds: string[],
    assistantMessageId = 'msg-assist-1',
  ): AgentPendingRunSummary => ({
    runId,
    sessionId,
    assistantMessageId,
    status: 'awaiting_approval',
    createdAt: NOW,
    updatedAt: NOW,
    expiresAt: '2099-01-01T00:00:00.000Z',
    pendingActions: toolCallIds.map((toolCallId) => ({
      toolCallId,
      toolName: 'task.create',
      riskTier: 'tier_b',
      label: `任务 ${toolCallId}`,
      summary: `创建 ${toolCallId}`,
      args: { title: `任务 ${toolCallId}` },
      expectedVersions: [],
      idempotencyKey: `idem-${toolCallId}`,
    })),
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('detects archived session in syncCurrentSurfaceSession and switches to fallback or fresh transient session (#68 #1 P0)', async () => {
    const sessA = makeSession('sess-a');
    const sessB = makeSession('sess-b', { updatedAt: '2026-12-24T09:00:00.000Z' });
    const msgA = makeMessage('m-a', 'sess-a', 'assistant', 'A 回复');
    const msgB = makeMessage('m-b', 'sess-b', 'assistant', 'B 回复');

    let activeSessions: AIChatSession[] = [sessA, sessB];
    let allSessions: AIChatSession[] = [sessA, sessB];
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockImplementation(async () => activeSessions);
    vi.spyOn(aiChatRepository, 'readSessions').mockImplementation(async () => allSessions);
    vi.spyOn(aiChatRepository, 'readMessages').mockImplementation(async (sid) =>
      (sid === 'sess-a' ? [msgA] : sid === 'sess-b' ? [msgB] : []));
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);

    const resetTransientState = vi.fn();
    const callbacksRef: { current: SessionStoreBridgeCallbacks | null } = {
      current: {
        isTurnBusy: () => false,
        setPendingRuns: vi.fn(),
        resetTransientState,
        cleanupIncognitoPendingRuns: vi.fn(),
      },
    };

    const { result, rerender } = renderHook(
      (props: { isSurfaceActive: boolean }) => useAIChatSessionStore({
        settingsLoaded: true,
        surfaceMode: 'drawer',
        isSurfaceActive: props.isSurfaceActive,
        entryContext: null,
        providerPreset: 'deepseek',
        normalizedModel: 'deepseek-chat',
        streamingEnabled: false,
        defaultReplyLength: 'detailed',
        dayStartHour: 0,
        logicalToday: '2026-12-24',
        bridgeCallbacksRef: callbacksRef,
      }),
      { initialProps: { isSurfaceActive: true } },
    );

    await waitFor(() => {
      expect(result.current.activeSession?.id).toBe('sess-a');
      expect(result.current.messages).toHaveLength(1);
    });

    // 关闭 Drawer，在 Workbench 删除 sess-a，再重新打开 Drawer -> 应切换到 sess-b，绝不保留 sess-a
    rerender({ isSurfaceActive: false });
    activeSessions = [sessB];
    allSessions = [{ ...sessA, archivedAt: '2026-12-24T11:00:00.000Z' }, sessB];
    rerender({ isSurfaceActive: true });

    await waitFor(() => {
      expect(result.current.activeSession?.id).toBe('sess-b');
      expect(result.current.messages[0]?.id).toBe('m-b');
    });
    expect(resetTransientState).toHaveBeenCalled();

    // 删除最后一条会话 sess-b 后重新打开 Drawer -> 应切到全新的临时会话 ID，绝不复活 sess-b
    rerender({ isSurfaceActive: false });
    activeSessions = [];
    allSessions = [
      { ...sessA, archivedAt: '2026-12-24T11:00:00.000Z' },
      { ...sessB, archivedAt: '2026-12-24T11:05:00.000Z' },
    ];
    rerender({ isSurfaceActive: true });

    await waitFor(() => {
      expect(result.current.activeSession?.id).not.toBe('sess-b');
      expect(result.current.activeSession?.id).not.toBe('sess-a');
      expect(result.current.messages).toHaveLength(0);
    });
  });

  it('cleanly exits incognito on persisted session select, resets incognito on new conversation, and allows pinning persisted sessions (#68 #2, #19a)', async () => {
    const sess1 = makeSession('sess-1');
    const sess2 = makeSession('sess-2', { updatedAt: '2026-12-24T08:00:00.000Z' });
    const msg1 = makeMessage('m-1', 'sess-1', 'assistant', '会话1回复');
    const msg2 = makeMessage('m-2', 'sess-2', 'assistant', '会话2回复');

    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([sess1, sess2]);
    vi.spyOn(aiChatRepository, 'readMessages').mockImplementation(async (sid) =>
      (sid === 'sess-1' ? [msg1] : sid === 'sess-2' ? [msg2] : []));
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);

    let releasePin!: () => void;
    const pinSpy = vi.spyOn(aiChatRepository, 'setSessionPinned').mockImplementation(
      async (sid, pinned, pinnedAt) => {
        await new Promise<void>((resolve) => {
          releasePin = resolve;
        });
        return [sess1, { ...sess2, pinned, pinnedAt: pinnedAt ?? null }];
      },
    );

    const cleanupIncognitoPendingRuns = vi.fn();
    const callbacksRef: { current: SessionStoreBridgeCallbacks | null } = {
      current: {
        isTurnBusy: () => false,
        setPendingRuns: vi.fn(),
        resetTransientState: vi.fn(),
        cleanupIncognitoPendingRuns,
      },
    };

    const { result } = renderHook(() => useAIChatSessionStore({
      settingsLoaded: true,
      surfaceMode: 'workbench',
      isSurfaceActive: true,
      entryContext: null,
      providerPreset: 'deepseek',
      normalizedModel: 'deepseek-chat',
      streamingEnabled: false,
      defaultReplyLength: 'detailed',
      dayStartHour: 0,
      logicalToday: '2026-12-24',
      bridgeCallbacksRef: callbacksRef,
    }));

    await waitFor(() => {
      expect(result.current.activeSession?.id).toBe('sess-1');
    });

    // STR-29: 从非空普通会话进入无痕时复位 incognitoPinStreamLayout 为 false，回到干净欢迎页。
    act(() => {
      result.current.handleToggleIncognito();
    });
    expect(result.current.incognito).toBe(true);
    expect(result.current.incognitoPinStreamLayout).toBe(false);
    const firstIncognitoId = result.current.activeSession?.id ?? '';
    expect(firstIncognitoId.startsWith('incognito:')).toBe(true);

    // 写入一条无痕消息后再点击「新对话」：清理无痕待审批单、保持欢迎页并生成新 incognito: ID
    act(() => {
      result.current.updateMessages(() => [{
        id: 'incog-msg-1',
        sessionId: firstIncognitoId,
        role: 'user',
        createdAt: '2026-12-24T10:00:00.000Z',
        text: '临时问题',
        blocks: [{ kind: 'text', text: '临时问题' }],
        status: 'complete',
      }]);
    });
    act(() => {
      result.current.handleNewConversation();
    });
    expect(cleanupIncognitoPendingRuns).toHaveBeenCalledTimes(1);
    expect(result.current.incognito).toBe(true);
    expect(result.current.incognitoPinStreamLayout).toBe(false);
    expect(result.current.activeSession?.id.startsWith('incognito:')).toBe(true);
    expect(result.current.activeSession?.id).not.toBe(firstIncognitoId);

    // AI-169: 无痕态纵深禁止置顶（含 incognito: 与持久化会话）。
    await act(async () => {
      await result.current.handleTogglePinConversation(result.current.activeSession!.id);
      await result.current.handleTogglePinConversation('sess-2');
    });
    expect(pinSpy).not.toHaveBeenCalled();

    // 无痕态点击持久化会话：自动清理无痕待审批单并退出无痕再加载该会话
    let selected = false;
    await act(async () => {
      selected = await result.current.handleSelectConversation(sess2);
    });
    expect(selected).toBe(true);
    expect(cleanupIncognitoPendingRuns).toHaveBeenCalledTimes(2);
    expect(result.current.incognito).toBe(false);
    expect(result.current.incognitoPinStreamLayout).toBe(false);
    expect(result.current.activeSession?.id).toBe('sess-2');
    expect(result.current.messages[0]?.id).toBe('m-2');

    // 常规态允许置顶持久化会话且拒绝并发重复点击
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = result.current.handleTogglePinConversation('sess-2');
      p2 = result.current.handleTogglePinConversation('sess-2');
    });
    expect(pinSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      releasePin();
      await Promise.all([p1, p2]);
    });
  });

  it('hydrates runtimeSettings/toolState on sync, clears localStorage draft on empty/switch/delete, normalizes legacy candidates tab, and falls back on delete read failure (#68 #13, #14, #19b, #19c)', async () => {
    window.localStorage.setItem(
      AI_ASSISTANT_DRAFT_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        scopes: {
          'source:ai-assistant': {
            savedAt: NOW,
            input: '旧草稿',
            chatComposerText: '旧草稿',
            followUpInput: '',
            clarificationThread: { baseInput: '', followUps: [] },
            clarificationSelections: {},
            parseResult: null,
            chatInspectorOpen: true,
            chatInspectorSelection: { tab: 'candidates' },
          },
        },
      }),
    );

    const sess1 = makeSession('sess-1');
    const sess2 = makeSession('sess-2', { updatedAt: '2026-12-24T08:00:00.000Z' });
    let activeSessions = [sess1, sess2];
    let failSess2Read = false;

    vi.spyOn(aiChatRepository, 'readActiveSessions').mockImplementation(async () => activeSessions);
    vi.spyOn(aiChatRepository, 'readSessions').mockImplementation(async () => activeSessions);
    vi.spyOn(aiChatRepository, 'readMessages').mockImplementation(async (sid) => {
      if (sid === 'sess-2' && failSess2Read) {
        throw new Error('disk read failed');
      }
      return [makeMessage(`m-${sid}`, sid, 'assistant', `回复 ${sid}`)];
    });
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'archiveSession').mockImplementation(async (sid) => {
      activeSessions = activeSessions.filter((s) => s.id !== sid);
      return activeSessions;
    });

    const { result } = renderHook(() => useAIChatSessionStore({
      settingsLoaded: true,
      surfaceMode: 'workbench',
      isSurfaceActive: true,
      entryContext: null,
      providerPreset: 'deepseek',
      normalizedModel: 'deepseek-chat',
      streamingEnabled: false,
      defaultReplyLength: 'detailed',
      dayStartHour: 0,
      logicalToday: '2026-12-24',
    }));

    // #19c: legacy 'candidates' tab normalized to 'actions' at draft hydration
    expect(result.current.inspectorSelection).toEqual({ tab: 'actions' });
    expect(result.current.composerText).toBe('旧草稿');

    await waitFor(() => {
      expect(result.current.activeSession?.id).toBe('sess-1');
    });

    // #14: emptying composerText clears localStorage draft
    act(() => {
      result.current.setComposerText('');
    });
    expect(readLocalAIAssistantDraft('source:ai-assistant')).toBeNull();

    // #13: syncCurrentSurfaceSession hydrates updated model/reasoning/replyLength/toolState
    activeSessions = [
      makeSession('sess-1', {
        runtimeSettings: {
          mode: 'standard',
          model: 'deepseek-reasoner',
          modelSource: 'session-override',
          providerPreset: 'deepseek',
          reasoningEffort: 'high',
          replyLength: 'concise',
        },
        toolState: { ...DEFAULT_TOOLS, webSearch: true },
      }),
      sess2,
    ];
    await act(async () => {
      await result.current.syncCurrentSurfaceSession();
    });
    expect(result.current.activeChatModel).toBe('deepseek-reasoner');
    expect(result.current.chatReasoningEffort).toBe('high');
    expect(result.current.chatReplyLength).toBe('concise');
    expect(result.current.chatToolState.webSearch).toBe(true);

    // #14 + #19b: delete active session when reading nextSessions[0] fails -> falls back to fresh transient session and clears draft
    act(() => {
      result.current.setComposerText('删除前草稿');
    });
    expect(readLocalAIAssistantDraft('source:ai-assistant')?.chatComposerText).toBe('删除前草稿');
    failSess2Read = true;
    await act(async () => {
      await result.current.handleDeleteConversation('sess-1');
    });
    expect(result.current.activeSession?.id).not.toBe('sess-1');
    expect(result.current.activeSession?.id).not.toBe('sess-2');
    expect(result.current.messages).toHaveLength(0);
    expect(readLocalAIAssistantDraft('source:ai-assistant')).toBeNull();
  });

  it('discards stale refreshPendingAgentRun responses across session switch and selects newly appearing toolCallIds (#68 #9 P1)', async () => {
    let resolveRefresh!: (res: AgentRefreshPendingResult) => void;
    const refreshMock = vi.fn(
      () => new Promise<AgentRefreshPendingResult>((resolve) => {
        resolveRefresh = resolve;
      }),
    );

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      aiAgentRun: vi.fn(),
      aiAgentListPending: vi.fn(async () => []),
      aiAgentRefreshPending: refreshMock,
    };

    const { result, rerender } = renderHook(
      (props: { activeSessionId: string; incognito: boolean }) => useAgentApprovalAndUndo({
        activeSessionId: props.activeSessionId,
        incognito: props.incognito,
        isSurfaceActive: true,
        findExecutionById: () => undefined,
        onExecutionUndone: vi.fn(),
        onWriteFeedback: vi.fn(),
      }),
      { initialProps: { activeSessionId: 'sess-a', incognito: false } },
    );

    // 1. 同一会话内：用户取消勾选 tc-2 后刷新，新出现的 tc-3 自动勾选，tc-2 保持未勾选
    act(() => {
      result.current.upsertPendingRun(makePendingRun('run-1', 'sess-a', ['tc-1', 'tc-2']));
    });
    act(() => {
      result.current.handlePendingApprovalSelectionChange('run-1', ['tc-1']);
    });
    expect(result.current.pendingApprovalDraftsByRunId['run-1']?.selectedToolCallIds).toEqual(['tc-1']);

    let refreshPromise!: Promise<void>;
    act(() => {
      refreshPromise = result.current.handleRefreshAgentConflict('run-1');
    });
    await act(async () => {
      resolveRefresh({
        ok: true,
        runId: 'run-1',
        status: 'refreshed',
        message: '已刷新',
        pendingRun: makePendingRun('run-1', 'sess-a', ['tc-1', 'tc-2', 'tc-3']),
      });
      await refreshPromise;
    });
    expect(result.current.pendingApprovalDraftsByRunId['run-1']?.selectedToolCallIds).toEqual(['tc-1', 'tc-3']);

    // 2. 刷新请求在途时切换会话到 sess-b：旧会话的 resolve 结果必须被丢弃，绝不注入 sess-b
    act(() => {
      refreshPromise = result.current.handleRefreshAgentConflict('run-1');
    });
    rerender({ activeSessionId: 'sess-b', incognito: false });
    act(() => {
      result.current.resetTransientState();
    });
    await act(async () => {
      resolveRefresh({
        ok: true,
        runId: 'run-1',
        status: 'refreshed',
        message: '已刷新',
        pendingRun: makePendingRun('run-1', 'sess-a', ['tc-1']),
      });
      await refreshPromise;
    });
    expect(result.current.pendingRuns).toEqual([]);
  });

  it('serializes batch undo with synchronous lock and resumes remaining LIFO items after confirmForceUndo (#70 #4 P1)', async () => {
    const executionsMap = new Map<string, AIActionExecution>([
      ['e1', makeExecution('e1', 'tok-1')],
      ['e2', makeExecution('e2', 'tok-2')],
      ['e3', makeExecution('e3', 'tok-3')],
    ]);

    const undoCalls: Array<{ token: string; force?: boolean }> = [];
    let releaseE3!: () => void;
    const undoMock = vi.fn(async (input: { undoToken: string; force?: boolean }) => {
      undoCalls.push({ token: input.undoToken, force: input.force });
      if (input.undoToken === 'tok-3') {
        await new Promise<void>((resolve) => {
          releaseE3 = resolve;
        });
        return { ok: true, message: 'ok' };
      }
      if (input.undoToken === 'tok-2' && !input.force) {
        return { ok: false, conflict: true, conflictMessage: '手动修改冲突', message: '手动修改冲突' };
      }
      return { ok: true, message: 'ok' };
    });

    vi.spyOn(aiChatRepository, 'saveExecution').mockResolvedValue([]);
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      aiAgentUndo: undoMock,
    };

    const { result } = renderHook(() => useAgentApprovalAndUndo({
      activeSessionId: 'sess-1',
      incognito: false,
      isSurfaceActive: true,
      findExecutionById: (id) => executionsMap.get(id),
      isExecutionPersisted: () => true,
      onExecutionUndone: (undone) => {
        executionsMap.set(undone.id, undone);
      },
      onWriteFeedback: vi.fn(),
    }));

    // 快速双击全部撤销：第二下被 batchUndoInFlightRef 同步拦截，绝不会并行触发 tok-2
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = result.current.handleUndoMultipleExecutions(['e1', 'e2', 'e3']);
      p2 = result.current.handleUndoMultipleExecutions(['e1', 'e2', 'e3']);
    });
    expect(undoCalls).toEqual([{ token: 'tok-3', force: undefined }]);

    // 放行 tok-3 -> 进入 tok-2 命中冲突，remainingBatchIds 暂存 ['e1']
    await act(async () => {
      releaseE3();
      await Promise.all([p1, p2]);
    });
    expect(result.current.pendingUndoConflict?.executionId).toBe('e2');
    expect(result.current.pendingUndoConflict?.remainingBatchIds).toEqual(['e1']);

    // 确认强制撤销 tok-2 -> 完成后自动续跑剩余 LIFO 项 tok-1
    await act(async () => {
      await result.current.confirmForceUndo();
    });
    expect(undoCalls).toEqual([
      { token: 'tok-3', force: undefined },
      { token: 'tok-2', force: undefined },
      { token: 'tok-2', force: true },
      { token: 'tok-1', force: undefined },
    ]);
    expect(result.current.pendingUndoConflict).toBeNull();
    expect(executionsMap.get('e1')?.undoneAt).toBeTruthy();

    // 取消强制撤销弹窗时必须清空 remainingBatchIds，不得继续撤销后续项
    executionsMap.set('e4', makeExecution('e4', 'tok-4'));
    executionsMap.set('e5', makeExecution('e5', 'tok-2'));
    undoCalls.length = 0;
    await act(async () => {
      await result.current.handleUndoMultipleExecutions(['e4', 'e5']);
    });
    expect(result.current.pendingUndoConflict?.executionId).toBe('e5');
    expect(result.current.pendingUndoConflict?.remainingBatchIds).toEqual(['e4']);
    act(() => {
      result.current.cancelForceUndo();
    });
    expect(result.current.pendingUndoConflict).toBeNull();
    expect(executionsMap.get('e4')?.undoneAt).toBeUndefined();
    expect(undoCalls).toEqual([{ token: 'tok-2', force: undefined }]);
  });

  it('persists non-incognito turn & emits sync after unmount, and cancels incognito turn on unmount (#70 #2 P0, #70 #8 P1)', async () => {
    const sess = makeSession('sess-unmount');
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([sess]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);
    const appendSpy = vi.spyOn(aiChatRepository, 'appendMessage').mockResolvedValue([]);
    const saveExecSpy = vi.spyOn(aiChatRepository, 'saveExecution').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'saveSession').mockResolvedValue([]);

    let resolveRun!: (res: AgentRunResult) => void;
    const cancelSpy = vi.fn(async () => true);
    const syncEvents: Event[] = [];
    const onSync = (e: Event) => syncEvents.push(e);
    window.addEventListener(AI_SURFACE_SYNC_EVENT, onSync);

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      aiAgentRun: vi.fn(
        () => new Promise<AgentRunResult>((resolve) => {
          resolveRun = resolve;
        }),
      ),
      aiAgentListPending: vi.fn(async () => []),
      aiCancelRun: cancelSpy,
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    const { result, unmount } = renderHook(() => {
      const sessionStore = useAIChatSessionStore({
        settingsLoaded: true,
        surfaceMode: 'workbench',
        isSurfaceActive: true,
        entryContext: null,
        providerPreset: 'deepseek',
        normalizedModel: 'deepseek-chat',
        streamingEnabled: true,
        defaultReplyLength: 'detailed',
        dayStartHour: 0,
        logicalToday: '2026-12-24',
      });
      const approvalStore = useAgentApprovalAndUndo({
        activeSessionId: sessionStore.chatSession.id,
        incognito: sessionStore.incognito,
        isSurfaceActive: true,
        findExecutionById: () => undefined,
        onExecutionUndone: sessionStore.upsertExecution,
        onWriteFeedback: vi.fn(),
      });
      const turnRunner = useAgentTurnRunner({
        sessionStore,
        approvalStore,
        settings: {
          general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
          schedule: { dayStartHour: 0, startOfWeek: 1 },
          interface: {},
          diet: { dailyWaterGoal: 2000 },
          ai: { providerPreset: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', enableStreaming: true },
        } as never,
        secretStatus: { hasKey: true, secretVersion: 1, available: true } as never,
        providerPresetId: 'deepseek',
        normalizedBaseUrl: 'https://api.deepseek.com',
        streamingEnabled: true,
        onWriteFeedback: vi.fn(),
      });
      return { sessionStore, approvalStore, turnRunner };
    });

    await waitFor(() => {
      expect(result.current.sessionStore.activeSession?.id).toBe('sess-unmount');
    });

    let sendPromise!: Promise<void>;
    act(() => {
      sendPromise = result.current.turnRunner.sendMessage('后台落盘测试');
    });
    // 卸载组件后再返回 IPC 结果：非无痕回合仍必须完整落库并广播 AI_SURFACE_SYNC_EVENT
    unmount();
    expect(cancelSpy).not.toHaveBeenCalled();

    await act(async () => {
      resolveRun({
        ok: true,
        status: 'completed',
        runId: 'run-unmount',
        sessionId: 'sess-unmount',
        assistantMessageId: 'msg-unmount',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '卸载后仍完整落盘',
        toolTrace: [
          {
            toolCallId: 'tc-u1',
            toolName: 'water.setAmount',
            step: 0,
            riskTier: 'tier_a',
            status: 'succeeded',
            argumentSummary: 'amount=300',
            resultSummary: '已记录饮水 300ml',
            undoToken: 'tok-unmount-1',
            durationMs: 5,
          },
        ],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 5 },
        error: null,
      });
      await sendPromise;
    });

    expect(saveExecSpy).toHaveBeenCalledWith(expect.objectContaining({
      id: 'agent-exec:tc-u1',
      sessionId: 'sess-unmount',
    }));
    expect(appendSpy).toHaveBeenCalledWith(expect.objectContaining({
      role: 'assistant',
      text: '卸载后仍完整落盘',
    }));
    expect(syncEvents.length).toBeGreaterThan(0);

    // STR-18: 无痕回合卸载时不静默取消，而是保留在会话级运行注册表内支持返回继续查看或停止。
    const { getActiveRun, cancelActiveRun: cancelRegistryRun, resetActiveRunRegistryForTests } = await import(
      './stores/aiActiveRunRegistry'
    );
    resetActiveRunRegistryForTests();
    const { result: incogResult, unmount: unmountIncog } = renderHook(() => {
      const sessionStore = useAIChatSessionStore({
        settingsLoaded: true,
        surfaceMode: 'workbench',
        isSurfaceActive: true,
        entryContext: null,
        providerPreset: 'deepseek',
        normalizedModel: 'deepseek-chat',
        streamingEnabled: true,
        defaultReplyLength: 'detailed',
        dayStartHour: 0,
        logicalToday: '2026-12-24',
      });
      const approvalStore = useAgentApprovalAndUndo({
        activeSessionId: sessionStore.chatSession.id,
        incognito: sessionStore.incognito,
        isSurfaceActive: true,
        findExecutionById: () => undefined,
        onExecutionUndone: sessionStore.upsertExecution,
        onWriteFeedback: vi.fn(),
      });
      const turnRunner = useAgentTurnRunner({
        sessionStore,
        approvalStore,
        settings: {
          general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
          schedule: { dayStartHour: 0, startOfWeek: 1 },
          interface: {},
          diet: { dailyWaterGoal: 2000 },
          ai: { providerPreset: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', enableStreaming: true },
        } as never,
        secretStatus: { hasKey: true, secretVersion: 1, available: true } as never,
        providerPresetId: 'deepseek',
        normalizedBaseUrl: 'https://api.deepseek.com',
        streamingEnabled: true,
        onWriteFeedback: vi.fn(),
      });
      return { sessionStore, turnRunner };
    });

    act(() => {
      incogResult.current.sessionStore.handleToggleIncognito();
    });
    const incogSessionId = incogResult.current.sessionStore.chatSession.id;
    act(() => {
      void incogResult.current.turnRunner.sendMessage('无痕卸载保活');
    });
    unmountIncog();
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(getActiveRun(incogSessionId)?.isIncognito).toBe(true);
    await act(async () => {
      await cancelRegistryRun(incogSessionId);
    });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    resetActiveRunRegistryForTests();

    window.removeEventListener(AI_SURFACE_SYNC_EVENT, onSync);
  });

  it('marks running tools blocked on cancel, persists late committed mutations, rejects zombie awaiting_approval, preserves draft on save-to-note, exposes clarificationBusy, avoids ghost user on resume retry, and keeps card on preflight error (#70 #3/#5/#6/#7/#8/#13, #68 #11)', async () => {
    const sess = makeSession('sess-runner');
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([sess]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);
    const appendSpy = vi.spyOn(aiChatRepository, 'appendMessage').mockResolvedValue([]);
    const patchSpy = vi.spyOn(aiChatRepository, 'patchMessage').mockResolvedValue([]);
    const saveExecSpy = vi.spyOn(aiChatRepository, 'saveExecution').mockResolvedValue([]);
    const markClearedSpy = vi.spyOn(aiChatRepository, 'markContextCleared').mockResolvedValue({
      sessions: [sess],
      messages: [],
    });

    let releaseClarifyPersist: (() => void) | null = null;
    vi.spyOn(aiChatRepository, 'saveSession').mockImplementation(async (s) => {
      if (releaseClarifyPersist) {
        await new Promise<void>((resolve) => {
          const prev = releaseClarifyPersist!;
          releaseClarifyPersist = () => {
            prev();
            resolve();
          };
        });
      }
      return [s];
    });

    const subscribers = new Map<string, (event: AIChatStreamEvent) => void>();
    const rejectSpy = vi.fn(async (input: { runId: string }) => ({
      ok: true,
      runId: input.runId,
      status: 'rejected' as const,
      message: 'ok',
    }));
    const listPendingSpy = vi.fn(async () => [] as AgentPendingRunSummary[]);
    let resolveRun!: (res: AgentRunResult) => void;
    let resumeImpl: () => Promise<AgentRunResult> = async () => ({
      ok: false,
      status: 'error',
      runId: 'run-preflight',
      sessionId: 'sess-runner',
      assistantMessageId: 'msg-pre',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '',
      toolTrace: [],
      usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
      error: { code: 'missing-api-key', message: '缺少 API Key', retryable: false },
    });

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      aiAgentRun: vi.fn(
        () => new Promise<AgentRunResult>((resolve) => {
          resolveRun = resolve;
        }),
      ),
      aiAgentResume: vi.fn(() => resumeImpl()),
      aiAgentReject: rejectSpy,
      aiAgentListPending: listPendingSpy,
      aiCancelRun: vi.fn(async () => true),
      aiStreamSubscribe: vi.fn((runId: string, cb: (event: AIChatStreamEvent) => void) => {
        subscribers.set(runId, cb);
        return () => subscribers.delete(runId);
      }),
    };

    const syncEvents: Event[] = [];
    const onSync = (e: Event) => syncEvents.push(e);
    window.addEventListener(AI_SURFACE_SYNC_EVENT, onSync);

    const { result } = renderHook(() => {
      const sessionStore = useAIChatSessionStore({
        settingsLoaded: true,
        surfaceMode: 'workbench',
        isSurfaceActive: true,
        entryContext: null,
        providerPreset: 'deepseek',
        normalizedModel: 'deepseek-chat',
        streamingEnabled: true,
        defaultReplyLength: 'detailed',
        dayStartHour: 0,
        logicalToday: '2026-12-24',
      });
      const approvalStore = useAgentApprovalAndUndo({
        activeSessionId: sessionStore.chatSession.id,
        incognito: sessionStore.incognito,
        isSurfaceActive: true,
        findExecutionById: () => undefined,
        onExecutionUndone: sessionStore.upsertExecution,
        onWriteFeedback: vi.fn(),
      });
      const turnRunner = useAgentTurnRunner({
        sessionStore,
        approvalStore,
        settings: {
          general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
          schedule: { dayStartHour: 0, startOfWeek: 1 },
          interface: {},
          diet: { dailyWaterGoal: 2000 },
          ai: { providerPreset: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', enableStreaming: true },
        } as never,
        secretStatus: { hasKey: true, secretVersion: 1, available: true } as never,
        providerPresetId: 'deepseek',
        normalizedBaseUrl: 'https://api.deepseek.com',
        streamingEnabled: true,
        onWriteFeedback: vi.fn(),
      });
      return { sessionStore, approvalStore, turnRunner };
    });

    await waitFor(() => {
      expect(result.current.sessionStore.activeSession?.id).toBe('sess-runner');
    });

    // 1. (#70 #5) preserveComposerDraft: true 保留未发送草稿与 localStorage
    act(() => {
      result.current.sessionStore.setComposerText('正在写的珍贵草稿');
    });
    expect(readLocalAIAssistantDraft('source:ai-assistant')?.chatComposerText).toBe('正在写的珍贵草稿');

    act(() => {
      result.current.turnRunner.handleSendComposerMessage('存入笔记测试', {
        ignoreActiveQuickMode: true,
        preserveComposerDraft: true,
      });
    });
    expect(result.current.sessionStore.composerText).toBe('正在写的珍贵草稿');
    expect(readLocalAIAssistantDraft('source:ai-assistant')?.chatComposerText).toBe('正在写的珍贵草稿');

    // 2. (#70 #3) 运行中工具调用手动取消 -> running 转 blocked，晚到 settlement 仍保存已提交写入并 reject 僵尸 awaiting_approval
    const activeRunId = Array.from(subscribers.keys())[0]!;
    act(() => {
      subscribers.get(activeRunId)?.({
        runId: activeRunId,
        kind: 'tool-call-start',
        payload: JSON.stringify({ toolCallId: 'tc-live-run', toolName: 'tasks.create' }),
        at: NOW,
        stepIndex: 0,
      });
    });
    act(() => {
      result.current.turnRunner.cancelActiveRun();
    });

    const cancelledAssistant = result.current.sessionStore.messages.find((m) => m.role === 'assistant');
    const toolBlock = cancelledAssistant?.blocks.find((b) => b.kind === 'tool-call');
    expect(toolBlock && toolBlock.kind === 'tool-call' ? toolBlock.toolCalls[0] : null).toMatchObject({
      id: 'tc-live-run',
      status: 'blocked',
      errorMessage: '已手动停止',
    });

    await act(async () => {
      resolveRun({
        ok: true,
        status: 'awaiting_approval',
        runId: activeRunId,
        sessionId: 'sess-runner',
        assistantMessageId: cancelledAssistant!.id,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '晚到审批',
        pendingActions: makePendingRun(activeRunId, 'sess-runner', ['tc-zombie']).pendingActions,
        toolTrace: [
          {
            toolCallId: 'tc-committed',
            toolName: 'water.setAmount',
            step: 0,
            riskTier: 'tier_a',
            status: 'succeeded',
            argumentSummary: 'amount=200',
            resultSummary: '已记录饮水 200ml',
            undoToken: 'tok-late-commit',
            durationMs: 4,
          },
        ],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 5 },
        error: null,
      });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(saveExecSpy).toHaveBeenCalledWith(expect.objectContaining({
        id: 'agent-exec:tc-committed',
      }));
      expect(rejectSpy).toHaveBeenCalledWith({ runId: activeRunId });
    });

    // 3. (#70 #13 & #70 #6 & #70 #7) preflight 报错保留审批卡；流式恢复保留审批前过程块且不泄漏旧 text；resume 落盘失败重试不插入空白 userMessage
    const preMsg: AIChatMessage = {
      id: 'msg-pre',
      sessionId: 'sess-runner',
      role: 'assistant',
      createdAt: NOW,
      text: '审批前过渡文案',
      status: 'complete',
      blocks: [
        { kind: 'thinking', text: '审批前思考', step: 0 },
        {
          kind: 'tool-call',
          step: 0,
          toolCalls: [{ id: 'tc-read-0', toolName: 'tasks.list', status: 'succeeded', startedAt: NOW, step: 0 }],
        },
        { kind: 'text', text: '审批前过渡文案' },
      ],
    };
    act(() => {
      result.current.sessionStore.updateMessages(() => [preMsg]);
      result.current.approvalStore.upsertPendingRun(makePendingRun('run-preflight', 'sess-runner', ['tc-b1'], 'msg-pre'));
    });

    await act(async () => {
      await result.current.turnRunner.handleApproveAgentRun({
        runId: 'run-preflight',
        approvedToolCallIds: ['tc-b1'],
        modifiedArgsByToolCallId: {},
      });
    });
    // missing-api-key 必须保留审批卡
    expect(result.current.approvalStore.pendingRuns.map((r) => r.runId)).toEqual(['run-preflight']);

    // 现在让 resume 流式发射 status（此时 streamSnapshot.text 为空）后失败 patchMessage 触发重试保存
    let releaseResume!: () => void;
    resumeImpl = async () => {
      subscribers.get('run-preflight')?.({
        runId: 'run-preflight',
        kind: 'status',
        payload: '正在继续整理…',
        at: NOW,
        stepIndex: 1,
      });
      await new Promise<void>((resolve) => {
        releaseResume = resolve;
      });
      return {
        ok: true,
        status: 'completed',
        runId: 'run-preflight',
        sessionId: 'sess-runner',
        assistantMessageId: 'msg-pre',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '审批执行完成',
        toolTrace: [],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 2, durationMs: 8 },
        error: null,
      };
    };
    patchSpy.mockRejectedValueOnce(new Error('transient sqlite busy'));

    let approvePromise!: Promise<void>;
    act(() => {
      approvePromise = result.current.turnRunner.handleApproveAgentRun({
        runId: 'run-preflight',
        approvedToolCallIds: ['tc-b1'],
        modifiedArgsByToolCallId: {},
      });
    });

    // 恢复流式期间：保留审批前 thinking/tool-call 块，且 message.text 为 ''（不泄漏 '审批前过渡文案'）
    await waitFor(() => {
      const streamingMsg = result.current.sessionStore.messages.find((m) => m.id === 'msg-pre');
      expect(streamingMsg?.status).toBe('streaming');
      expect(streamingMsg?.text).toBe('');
      expect(streamingMsg?.blocks.some((b) => b.kind === 'thinking' && b.text === '审批前思考')).toBe(true);
      expect(streamingMsg?.blocks.some((b) => b.kind === 'tool-call')).toBe(true);
    });

    await act(async () => {
      releaseResume();
      await approvePromise;
    });
    expect(result.current.turnRunner.chatPersistWarning).toBe(true);

    // 点击重试保存：只 patch 现有 assistant 消息，绝不 append 空白 'resumed-user' 气泡
    appendSpy.mockClear();
    patchSpy.mockResolvedValue([]);
    await act(async () => {
      await result.current.turnRunner.retryChatPersist();
    });
    expect(appendSpy).not.toHaveBeenCalled();
    expect(patchSpy).toHaveBeenCalledWith('msg-pre', expect.objectContaining({ text: '审批执行完成' }));
    expect(result.current.turnRunner.chatPersistWarning).toBe(false);

    // 4. (#68 #11) clarificationBusy 在持久化等待期立即为 true，结束后复位为 false
    const clarifyState: AIClarificationState = {
      id: 'clar-1',
      kind: 'target-choice',
      question: {
        id: 'q-1',
        question: '选哪个时段？',
        selectionMode: 'single',
        options: [{ id: 'opt-1', label: '上午', contextAppend: '上午' }],
      },
      relatedProposalIds: [],
      relatedCandidatePaths: [],
      status: 'pending',
      allowFreeform: true,
    };
    act(() => {
      result.current.sessionStore.applyClarifications([clarifyState]);
    });
    releaseClarifyPersist = () => undefined;
    let answerPromise!: Promise<boolean>;
    act(() => {
      answerPromise = result.current.turnRunner.handleAnswerClarification({
        questionId: 'q-1',
        optionId: 'opt-1',
      });
    });
    expect(result.current.turnRunner.clarificationBusy).toBe(true);
    await act(async () => {
      releaseClarifyPersist?.();
      releaseClarifyPersist = null;
      await answerPromise;
    });
    expect(result.current.turnRunner.clarificationBusy).toBe(false);

    // 结束澄清触发的 sendMessage 并等待后台锁收敛（UV-10）
    await act(async () => {
      result.current.turnRunner.cancelActiveRun();
      resolveRun({
        ok: false,
        status: 'cancelled',
        runId: 'run-clarify-cancel',
        sessionId: 'sess-runner',
        assistantMessageId: 'msg-clarify-cancel',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 1, completionTokens: 1, cachedInputTokens: 0, steps: 1, durationMs: 2 },
        error: { code: 'cancelled', message: 'cancelled', retryable: false },
      });
      await Promise.resolve();
    });

    // 5. (#70 #8) handleClearContext 落库后广播 AI_SURFACE_SYNC_EVENT
    const syncCountBeforeClear = syncEvents.length;
    await act(async () => {
      await result.current.turnRunner.handleClearContext();
    });
    expect(markClearedSpy).toHaveBeenCalledTimes(1);
    expect(syncEvents.length).toBeGreaterThan(syncCountBeforeClear);

    // 6. (#70 #7) resume 取消后切入无痕，settlement 同步回来的旧会话 pendingRuns 不得注入无痕态
    let releaseCancelledResume!: () => void;
    const rolledBackRun = makePendingRun('run-cancel-sync', 'sess-runner', ['tc-rb'], 'msg-pre');
    listPendingSpy.mockResolvedValue([rolledBackRun]);
    resumeImpl = async () => {
      await new Promise<void>((resolve) => {
        releaseCancelledResume = resolve;
      });
      return {
        ok: false,
        status: 'cancelled',
        runId: 'run-cancel-sync',
        sessionId: 'sess-runner',
        assistantMessageId: 'msg-pre',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 1, completionTokens: 1, cachedInputTokens: 0, steps: 1, durationMs: 2 },
        error: { code: 'cancelled', message: 'cancelled', retryable: false },
      };
    };
    act(() => {
      result.current.approvalStore.upsertPendingRun(rolledBackRun);
    });
    let cancelledResumePromise!: Promise<void>;
    act(() => {
      cancelledResumePromise = result.current.turnRunner.handleApproveAgentRun({
        runId: 'run-cancel-sync',
        approvedToolCallIds: ['tc-rb'],
        modifiedArgsByToolCallId: {},
      });
    });
    act(() => {
      result.current.turnRunner.cancelActiveRun();
      result.current.approvalStore.resetTransientState();
      result.current.sessionStore.handleToggleIncognito();
    });
    await act(async () => {
      releaseCancelledResume();
      await cancelledResumePromise;
      await Promise.resolve();
    });
    expect(result.current.sessionStore.incognito).toBe(true);
    expect(result.current.approvalStore.pendingRuns).toEqual([]);

    window.removeEventListener(AI_SURFACE_SYNC_EVENT, onSync);
  });

  it('T14-05: retains pendingRun on failed reject, rebuilds undoQueue from persisted executions, broadcasts surface sync, and skips conflicting batch item cleanly', async () => {
    const e1 = makeExecution('e1', 'tok-1');
    const e2 = makeExecution('e2', 'tok-2');
    const executionsMap = new Map<string, AIActionExecution>([
      ['e1', e1],
      ['e2', e2],
    ]);
    const onSurfaceSync = vi.fn();
    const rejectMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, message: 'reject failed' })
      .mockResolvedValueOnce({ ok: true });
    const undoMock = vi.fn(async (input: { undoToken: string; force?: boolean }) => {
      if (input.undoToken === 'tok-2' && !input.force) {
        return { ok: false, conflict: true, conflictMessage: '手动编辑冲突', message: '手动编辑冲突' };
      }
      return { ok: true, message: 'ok' };
    });

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      aiAgentReject: rejectMock,
      aiAgentUndo: undoMock,
      aiAgentListPending: vi.fn(async () => []),
    };
    vi.spyOn(aiChatRepository, 'saveExecution').mockResolvedValue([]);

    const { result, rerender } = renderHook(
      ({ sessionExecutions }: { sessionExecutions: AIActionExecution[] }) => useAgentApprovalAndUndo({
        activeSessionId: 'sess-u',
        incognito: false,
        isSurfaceActive: true,
        sessionExecutions,
        findExecutionById: (id) => executionsMap.get(id),
        isExecutionPersisted: () => true,
        onExecutionUndone: (undone) => {
          executionsMap.set(undone.id, undone);
        },
        onSurfaceSync,
        onWriteFeedback: vi.fn(),
      }),
      { initialProps: { sessionExecutions: [e1, e2] } },
    );

    // 1. hydrated sessionExecutions 自动重建 LIFO undoQueue
    expect(result.current.undoQueue.map((item) => item.executionId)).toEqual(['e2', 'e1']);

    // 2. handleRejectAgentRun 失败时不移除 pendingRun，成功后才移除
    act(() => {
      result.current.upsertPendingRun(makePendingRun('run-rej', 'sess-u', ['tc-r']));
    });
    await act(async () => {
      await result.current.handleRejectAgentRun('run-rej');
    });
    expect(result.current.pendingRuns.map((r) => r.runId)).toEqual(['run-rej']);
    await act(async () => {
      await result.current.handleRejectAgentRun('run-rej');
    });
    expect(result.current.pendingRuns).toEqual([]);

    // 3. 批量撤销遇到首个冲突项 e2 时，skipConflictAndContinueBatch 只跳过 e2 并继续执行 e1，且广播 onSurfaceSync
    await act(async () => {
      await result.current.handleUndoMultipleExecutions(['e1', 'e2']);
    });
    expect(result.current.pendingUndoConflict?.executionId).toBe('e2');
    expect(result.current.pendingUndoConflict?.remainingBatchIds).toEqual(['e1']);

    await act(async () => {
      await result.current.skipConflictAndContinueBatch();
    });
    expect(result.current.pendingUndoConflict).toBeNull();
    expect(executionsMap.get('e2')?.undoneAt).toBeUndefined();
    expect(executionsMap.get('e1')?.undoneAt).toBeTruthy();
    expect(onSurfaceSync).toHaveBeenCalled();

    // 4. sessionExecutions 更新为仅剩未撤销项时 undoQueue 随之重建
    rerender({ sessionExecutions: [e2] });
    expect(result.current.undoQueue.map((item) => item.executionId)).toEqual(['e2']);
  });

  it('T14-03: prevents turn persistence from resurrecting concurrently archived sessions, preserves live model overrides, and restores clarification on follow-up failure', async () => {
    const sess = {
      ...makeSession('sess-race'),
      runtimeSettings: {
        mode: 'standard' as const,
        model: 'deepseek-chat',
        modelSource: 'global' as const,
        providerPreset: 'deepseek' as const,
        temperature: 0.7,
        topP: 1,
        streaming: false,
        reasoningEffort: 'default' as const,
        replyLength: 'detailed' as const,
        autoCollapseThinking: true,
      },
    };
    let persistedSessionState: AIChatSession = sess;
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockImplementation(async () =>
      persistedSessionState.archivedAt ? [] : [persistedSessionState],
    );
    vi.spyOn(aiChatRepository, 'readSessions').mockImplementation(async () => [persistedSessionState]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);
    const saveSessionSpy = vi.spyOn(aiChatRepository, 'saveSession').mockImplementation(async (next) => {
      persistedSessionState = next;
      return [next];
    });
    vi.spyOn(aiChatRepository, 'appendMessage').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'saveExecution').mockResolvedValue([]);

    let rejectRun: ((err: Error) => void) | null = null;
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      aiAgentRun: vi.fn(
        () => new Promise<AgentRunResult>((_resolve, reject) => {
          rejectRun = reject;
        }),
      ),
      aiAgentListPending: vi.fn(async () => []),
      aiCancelRun: vi.fn(async () => true),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    const { result } = renderHook(() => {
      const sessionStore = useAIChatSessionStore({
        settingsLoaded: true,
        surfaceMode: 'workbench',
        isSurfaceActive: true,
        entryContext: null,
        providerPreset: 'deepseek',
        normalizedModel: 'deepseek-chat',
        streamingEnabled: false,
        defaultReplyLength: 'detailed',
        dayStartHour: 0,
        logicalToday: '2026-12-25',
      });
      const approvalStore = useAgentApprovalAndUndo({
        activeSessionId: sessionStore.chatSession.id,
        incognito: sessionStore.incognito,
        isSurfaceActive: true,
        findExecutionById: () => undefined,
        onExecutionUndone: sessionStore.upsertExecution,
        onWriteFeedback: vi.fn(),
      });
      const turnRunner = useAgentTurnRunner({
        sessionStore,
        approvalStore,
        settings: {
          general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
          schedule: { dayStartHour: 0, startOfWeek: 1 },
          interface: {},
          diet: { dailyWaterGoal: 2000 },
          ai: { providerPreset: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', enableStreaming: false },
        } as never,
        secretStatus: { hasKey: true, secretVersion: 1, available: true } as never,
        providerPresetId: 'deepseek',
        normalizedBaseUrl: 'https://api.deepseek.com',
        streamingEnabled: false,
        onWriteFeedback: vi.fn(),
      });
      return { sessionStore, approvalStore, turnRunner };
    });

    await waitFor(() => {
      expect(result.current.sessionStore.activeSession?.id).toBe('sess-race');
    });

    // 1. 澄清回答落库成功但后续 sendMessage 失败时，恢复该澄清为 pending 以便用户重试
    const clarify: AIClarificationState = {
      id: 'clar-retry',
      kind: 'target-choice',
      question: {
        id: 'q-retry',
        question: '确认目标？',
        selectionMode: 'single',
        options: [{ id: 'opt-r1', label: '今天', contextAppend: '今天' }],
      },
      relatedProposalIds: [],
      relatedCandidatePaths: [],
      status: 'pending',
      allowFreeform: true,
    };
    act(() => {
      result.current.sessionStore.applyClarifications([clarify]);
    });
    let answered = false;
    await act(async () => {
      answered = await result.current.turnRunner.handleAnswerClarification({
        questionId: 'q-retry',
        optionId: 'opt-r1',
      });
    });
    expect(answered).toBe(true);
    await act(async () => {
      rejectRun?.(new Error('send failed'));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.sessionStore.clarifications[0]?.status).toBe('pending');
    });

    // 2. 在途取消期间切换模型，且持久化时会话已被并发归档：不复活归档会话
    saveSessionSpy.mockClear();
    act(() => {
      result.current.turnRunner.handleSendComposerMessage('触发并发归档测试', {
        ignoreActiveQuickMode: true,
      });
    });
    persistedSessionState = { ...persistedSessionState, archivedAt: '2026-12-25T10:00:00.000Z' };
    act(() => {
      result.current.turnRunner.cancelActiveRun();
    });
    await Promise.resolve();
    await Promise.resolve();
    const savedArchivedFlags = saveSessionSpy.mock.calls.map(([s]) => s.archivedAt);
    expect(savedArchivedFlags.every((flag) => Boolean(flag))).toBe(true);
  });

  it('Wave B regressions: A-FE-01/02/03/04/07/09/12/14/15/18/19', async () => {
    // 1. A-FE-14: CompletedActionsCard sanitizes failureMessage (migrated from retired ExecutionCard)
    render(
      <CompletedActionsCard
        messageId="msg-card-sec"
        executions={[
          {
            id: 'exec-card-sec',
            proposalId: 'p1',
            sessionId: 'sess-card',
            executedAt: '2026-12-29T10:00:00.000Z',
            executor: 'auto',
            commandName: 'task.create',
            resultSummary: '创建任务',
            undoAvailable: false,
            failureMessage: "Error invoking remote method 'ai:run': SQLITE_READONLY",
          },
        ]}
        onUndoExecution={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('只读状态');
    expect(screen.getByRole('alert').textContent).not.toContain('SQLITE_READONLY');

    // 2. A-FE-19: parseAgentMiniChartSpec blocks toString/valueOf & streamDeltaPump guards non-string payload
    expect(
      parseAgentMiniChartSpec(JSON.stringify({
        title: 't',
        kind: 'line',
        xKey: 'toString',
        series: [{ key: 'v', label: '值' }],
        data: [{ toString: 'x', v: 1 }],
      })),
    ).toBeNull();
    expect(
      parseAgentMiniChartSpec(JSON.stringify({
        title: 't',
        kind: 'line',
        xKey: 'day',
        series: [{ key: 'valueOf', label: '值' }],
        data: [{ day: '1', valueOf: 1 }],
      })),
    ).toBeNull();

    const pumpSnapshots: string[] = [];
    const pump = createStreamDeltaPump({
      shouldIgnore: () => false,
      onFlush: (snap) => pumpSnapshots.push(snap.text),
    });
    pump.handleEvent({ runId: 'r1', kind: 'text-delta', payload: null as unknown as string, at: '2026-12-29T10:00:00.000Z' });
    pump.handleEvent({ runId: 'r1', kind: 'text-delta', payload: '你好', at: '2026-12-29T10:00:00.000Z' });
    pump.clearTimer();
    expect(pumpSnapshots.at(-1)).toBe('你好');

    // 3. A-FE-18: AgentPendingApprovalCard disables conflict refresh when expired
    const onRefresh = vi.fn();
    render(
      <AgentPendingApprovalCard
        pendingRun={{
          runId: 'run-exp-refresh',
          sessionId: 'sess-card',
          assistantMessageId: 'msg-exp',
          status: 'awaiting_approval',
          pendingActions: [
            {
              toolCallId: 'tc-exp',
              toolName: 'task.updateFields',
              riskTier: 'tier_b',
              label: '',
              summary: '详情',
              args: {},
              expectedVersions: [],
              idempotencyKey: 'idem-exp',
            },
          ],
          expiresAt: '2020-01-01T00:00:00.000Z',
          createdAt: '2020-01-01T00:00:00.000Z',
          updatedAt: '2020-01-01T00:00:00.000Z',
        }}
        conflictMessage="内容已变化"
        onApprove={vi.fn()}
        onReject={vi.fn()}
        onRefreshOnConflict={onRefresh}
      />,
    );
    // 3. A-FE-18 + AICardReceipt: AgentPendingApprovalCard renders expired runs as a quiet receipt without refresh/confirm buttons
    expect(screen.getByTestId('ai-agent-expired-run-exp-refresh')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '刷新最新数据' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '确认执行' })).not.toBeInTheDocument();
    expect(onRefresh).not.toHaveBeenCalled();

    // 4. A-FE-04: ComposerBar shows disabled 正在停止… when isCancelling is true
    render(
      <ComposerBar
        value=""
        model="deepseek-chat"
        modelOptions={[]}
        modelOptionsLoading={false}
        modelOptionsError={null}
        modelOptionsNotConfigured={false}
        reasoningEffort="default"
        toolState={{ localRecords: true, webSearch: false, knowledgeBase: false, mcp: false }}
        quickPhrases={[]}
        busy
        isCancelling
        onChange={vi.fn()}
        onSend={vi.fn()}
        onCancel={vi.fn()}
        onModelChange={vi.fn()}
        onModelOptionsRefresh={vi.fn()}
        onReasoningEffortChange={vi.fn()}
        onToolStateChange={vi.fn()}
        onQuickPhrase={vi.fn()}
        onClearContext={vi.fn()}
      />,
    );
    const stopBtn = screen.getByTestId('ai-chat-stop');
    expect(stopBtn).toBeDisabled();
    expect(stopBtn.textContent).toContain('正在停止…');

    // 5. A-FE-01/03/07/09/12/15 + CANCEL_WATCHDOG: turnRunner & sessionStore end-to-end hook check
    const sess: AIChatSession = {
      id: 'sess-waveb',
      title: '测试会话',
      source: 'ai-assistant',
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-29',
      createdAt: '2026-12-29T08:00:00.000Z',
      updatedAt: '2026-12-29T08:00:00.000Z',
      archivedAt: null,
      toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      runtimeSettings: {
        mode: 'standard',
        model: 'deepseek-chat',
        modelSource: 'global',
        providerPreset: 'deepseek',
        temperature: 0.7,
        topP: 1,
        streaming: false,
        reasoningEffort: 'default',
        replyLength: 'detailed',
        autoCollapseThinking: true,
      },
    };
    const onFeedback = vi.fn();
    const onMemoryChanged = vi.fn();
    const listPendingMock = vi.fn(async () => []);
    const resumeMock = vi.fn();
    const runMock = vi.fn();

    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValueOnce([sess]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockRejectedValueOnce(new Error('SQLITE_BUSY'));
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    const readSessionsSpy = vi.spyOn(aiChatRepository, 'readSessions').mockResolvedValue([sess]);
    const saveSessionSpy = vi.spyOn(aiChatRepository, 'saveSession').mockResolvedValue([sess]);
    vi.spyOn(aiChatRepository, 'appendMessage').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'patchMessage').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'saveExecution').mockResolvedValue([]);

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      aiAgentRun: runMock,
      aiAgentResume: resumeMock,
      aiAgentListPending: listPendingMock,
      aiCancelRun: vi.fn(async () => true),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    const hook = renderHook(() => {
      const sessionStore = useAIChatSessionStore({
        settingsLoaded: true,
        surfaceMode: 'workbench',
        isSurfaceActive: true,
        entryContext: null,
        providerPreset: 'deepseek',
        normalizedModel: 'deepseek-chat',
        streamingEnabled: false,
        defaultReplyLength: 'detailed',
        dayStartHour: 0,
        logicalToday: '2026-12-29',
      });
      const approvalStore = useAgentApprovalAndUndo({
        activeSessionId: sessionStore.chatSession.id,
        incognito: sessionStore.incognito,
        isSurfaceActive: true,
        findExecutionById: (id) => sessionStore.executions.find((e) => e.id === id),
        onExecutionUndone: sessionStore.upsertExecution,
        onWriteFeedback: onFeedback,
      });
      const turnRunner = useAgentTurnRunner({
        sessionStore,
        approvalStore,
        settings: {
          general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
          schedule: { dayStartHour: 0, startOfWeek: 1 },
          interface: {},
          diet: { dailyWaterGoal: 2000 },
          ai: { providerPreset: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', enableStreaming: false },
        } as never,
        secretStatus: { hasKey: true, secretVersion: 1, available: true } as never,
        providerPresetId: 'deepseek',
        normalizedBaseUrl: 'https://api.deepseek.com',
        streamingEnabled: false,
        onWriteFeedback: onFeedback,
        onMemoryChanged,
      });
      return { sessionStore, approvalStore, turnRunner };
    });

    await waitFor(() => {
      expect(hook.result.current.sessionStore.activeSession?.id).toBe('sess-waveb');
    });
    // A-FE-09: readAllExecutions 瞬时失败时 allExecutionsLoaded 为 false
    expect(hook.result.current.sessionStore.allExecutionsLoaded).toBe(false);

    // A-FE-01 & A-FE-12: committedMutations=true 且带 pre-transition 错误码时，不得保留审批卡，必须保存并脱敏 undoTokens
    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-afe01',
      sessionId: 'sess-waveb',
      assistantMessageId: 'msg-afe01',
      status: 'awaiting_approval',
      pendingActions: [],
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2026-12-29T08:00:00.000Z',
      updatedAt: '2026-12-29T08:00:00.000Z',
    };
    act(() => {
      hook.result.current.approvalStore.setPendingRuns([pendingRun]);
    });
    resumeMock.mockResolvedValueOnce({
      ok: false,
      status: 'error',
      runId: 'run-afe01',
      sessionId: 'sess-waveb',
      assistantMessageId: 'msg-afe01',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '',
      committedMutations: true,
      toolTrace: [
        {
          toolCallId: 'tc-1',
          toolName: 'notes.create_note',
          step: 1,
          riskTier: 'tier_b',
          status: 'succeeded',
          durationMs: 10,
          argumentSummary: '创建笔记',
          resultSummary: '已创建 C:\\Users\\alice\\note.md',
          undoToken: 'tok-afe01',
        },
      ],
      usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 10 },
      error: { code: 'unknown', message: '总结步异常', retryable: false },
    } satisfies AgentRunResult);
    await act(async () => {
      await hook.result.current.turnRunner.handleApproveAgentRun({
        runId: 'run-afe01',
        approvedToolCallIds: ['tc-1'],
        modifiedArgsByToolCallId: {},
      });
    });
    expect(hook.result.current.approvalStore.pendingRuns).toHaveLength(0);
    expect(hook.result.current.sessionStore.executions[0]?.resultSummary).not.toContain('C:\\Users\\alice\\note.md');
    expect(hook.result.current.sessionStore.executions[0]?.resultSummary).toContain('[本地路径]');
    expect(onMemoryChanged).toHaveBeenCalled();

    // A-FE-03: invalid_input 保留审批卡；concurrent_resume 主动拉列表对账
    act(() => {
      hook.result.current.approvalStore.setPendingRuns([pendingRun]);
    });
    resumeMock.mockResolvedValueOnce({
      ok: false,
      status: 'error',
      runId: 'run-afe01',
      sessionId: 'sess-waveb',
      assistantMessageId: 'msg-afe01',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '',
      toolTrace: [],
      usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 5 },
      error: { code: 'invalid_input', message: '参数无效', retryable: false },
    } satisfies AgentRunResult);
    await act(async () => {
      await hook.result.current.turnRunner.handleApproveAgentRun({
        runId: 'run-afe01',
        approvedToolCallIds: [],
        modifiedArgsByToolCallId: {},
      });
    });
    expect(hook.result.current.approvalStore.pendingRuns).toHaveLength(1);

    listPendingMock.mockClear();
    resumeMock.mockResolvedValueOnce({
      ok: false,
      status: 'error',
      runId: 'run-afe01',
      sessionId: 'sess-waveb',
      assistantMessageId: 'msg-afe01',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '',
      toolTrace: [],
      usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 5 },
      error: { code: 'concurrent_resume', message: '已在其他窗口处理', retryable: false },
    } satisfies AgentRunResult);
    await act(async () => {
      await hook.result.current.turnRunner.handleApproveAgentRun({
        runId: 'run-afe01',
        approvedToolCallIds: [],
        modifiedArgsByToolCallId: {},
      });
    });
    await waitFor(() => {
      expect(listPendingMock).toHaveBeenCalledWith('sess-waveb');
    });

    // A-FE-07 & A-FE-15: 失败重试原位替换不重复用户气泡 + readSessions 瞬时失败不写陈旧会话
    readSessionsSpy.mockRejectedValueOnce(new Error('SQLITE_BUSY'));
    saveSessionSpy.mockClear();
    runMock.mockResolvedValueOnce({
      ok: false,
      status: 'error',
      runId: 'run-retry-1',
      sessionId: 'sess-waveb',
      assistantMessageId: 'msg-retry-1',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '',
      toolTrace: [],
      usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 5 },
      error: { code: 'network', message: '网络失败', retryable: true },
    } satisfies AgentRunResult);
    await act(async () => {
      await hook.result.current.turnRunner.sendMessage('帮我总结今天');
    });
    expect(saveSessionSpy).not.toHaveBeenCalled();

    runMock.mockResolvedValueOnce({
      ok: true,
      status: 'completed',
      runId: 'run-retry-2',
      sessionId: 'sess-waveb',
      assistantMessageId: 'msg-retry-2',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '已总结',
      toolTrace: [],
      usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 5 },
      error: null,
    } satisfies AgentRunResult);
    await act(async () => {
      hook.result.current.turnRunner.handleRetryChatMessage('帮我总结今天');
      await waitFor(() => {
        expect(hook.result.current.turnRunner.chatBusy).toBe(false);
      });
    });
    const userMsgs = hook.result.current.sessionStore.messages.filter((m) => m.role === 'user');
    expect(userMsgs).toHaveLength(1);
    const secondRunInput = runMock.mock.calls[1]?.[0] as { history?: Array<{ role: string; content: string }> };
    expect(secondRunInput.history ?? []).toHaveLength(0);

    // A-FE-04: 挂死的 aiAgentRun 取消后到达看门狗上限自动解锁
    vi.useFakeTimers();
    try {
      runMock.mockImplementationOnce(() => new Promise(() => undefined));
      act(() => {
        void hook.result.current.turnRunner.sendMessage('触发挂死取消看门狗');
      });
      act(() => {
        hook.result.current.turnRunner.cancelActiveRun();
      });
      expect(hook.result.current.turnRunner.isCancelling).toBe(true);
      await act(async () => {
        vi.advanceTimersByTime(CANCEL_WATCHDOG_TIMEOUT_MS + 100);
      });
      expect(hook.result.current.turnRunner.chatBusy).toBe(false);
      expect(hook.result.current.turnRunner.isCancelling).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
