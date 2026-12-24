import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  applyChatCollectionMutation,
  isIncognitoChatSessionId,
  pruneUnreachableProposalsAndExecutions,
  readFromChatCollections,
} from '../../shared/ai/chatCollections';
import { AgentPendingApprovalCard } from '../../components/AIAssistant/AgentPendingApprovalCard';
import { CompletedActionsCard } from '../../components/AIAssistant/CompletedActionsCard';
import { ComposerBar } from '../../components/AIAssistant/ComposerBar';
import { ModelSelect } from '../../components/AIAssistant/ModelSelect';
import { createStreamDeltaPump } from '../../components/AIAssistant/streamDeltaPump';
import { ChatMessageList } from '../../components/AIAssistant/ChatMessageList';
import { AI_QUICK_TASK_MODES } from '../../shared/ai/quickTaskModes';
import type { AIActionExecution, AIChatMessage, AIChatSession } from '../../types/ai';
import type { AgentPendingRunSummary } from '../../types/aiAgent';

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
    expect(pruned.executions.map((e) => e.id)).toEqual(['agent-exec:call-1']);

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
      expiresAt: '2026-12-21T10:00:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-sleep',
          toolName: 'sleep.upsert',
          riskTier: 'tier_b',
          label: '覆盖睡眠记录',
          summary: '更新 2026-12-20 睡眠',
          args: { date: '2026-12-20', duration: 420, memo: '睡得还行' },
          expectedVersions: [],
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
      expiresAt: '2026-12-21T10:00:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-orphan',
          toolName: 'task.softDelete',
          riskTier: 'tier_b',
          label: '孤立待确认任务删除',
          summary: '确认删除旧任务',
          args: { taskId: 't-old' },
          expectedVersions: [],
        },
      ],
    };

    render(
      <ChatMessageList
        messages={[]}
        executions={[]}
        runtimeMode="standard"
        onInspect={vi.fn()}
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
        modelOptions={[{ id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' }]}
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
          { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
          { id: 'gpt-4.1', label: 'gpt-4.1' },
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
});
