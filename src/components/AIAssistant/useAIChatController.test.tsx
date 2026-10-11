import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createEmptyAIAssistantParsePayload } from '../../shared/ai/schemas';
import { useAIChatController } from './useAIChatController';
import type {
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
  AIModelRuntimeSettings,
} from '../../types/ai';

const NOW = '2026-05-24T09:00:00.000Z';

const session: AIChatSession = {
  id: 'session-1',
  title: 'AI 助手',
  source: 'ai-assistant',
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
};

const message: AIChatMessage = {
  id: 'message-1',
  sessionId: session.id,
  role: 'assistant',
  createdAt: NOW,
  status: 'complete',
  blocks: [
    {
      kind: 'candidate-set',
      payload: createEmptyAIAssistantParsePayload(),
    },
  ],
};

const proposal: AIActionProposal = {
  id: 'proposal-1',
  sessionId: session.id,
  messageId: message.id,
  toolName: 'task.updateFields',
  title: '调整任务日期',
  summary: '改到明天',
  arguments: {},
  riskLevel: 'low',
  executionMode: 'confirm',
  confidence: 0.9,
  targetRefs: [],
  createdAt: NOW,
  status: 'pending',
};

const execution: AIActionExecution = {
  id: 'execution-1',
  proposalId: proposal.id,
  executedAt: NOW,
  executor: 'auto',
  commandName: proposal.toolName,
  resultSummary: '已执行',
  undoAvailable: true,
};

const runtimeSettings: AIModelRuntimeSettings = {
  mode: 'standard',
  model: 'gpt-test',
};

describe('useAIChatController', () => {
  it('exposes chat state and owns composer text', () => {
    const { result } = renderHook(() => useAIChatController({
      initialSession: session,
      initialMessages: [message],
      initialProposals: [proposal],
      initialExecutions: [execution],
      runtimeSettings,
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
    }));

    expect(result.current.activeSession).toBe(session);
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.proposals).toHaveLength(1);
    expect(result.current.executions).toHaveLength(1);
    expect(result.current.runtimeSettings.model).toBe('gpt-test');
    expect(result.current.toolState.localRecords).toBe(true);

    act(() => result.current.setComposerText('你好'));

    expect(result.current.composerText).toBe('你好');
  });

  it('opens and closes inspector selections without DOM coupling', () => {
    const { result } = renderHook(() => useAIChatController({
      initialSession: session,
      runtimeSettings,
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
    }));

    act(() => result.current.openInspector({
      tab: 'actions',
      proposalId: proposal.id,
    }));

    expect(result.current.inspectorOpen).toBe(true);
    expect(result.current.inspectorSelection).toMatchObject({
      tab: 'actions',
      proposalId: proposal.id,
    });

    act(() => result.current.closeInspector());

    expect(result.current.inspectorOpen).toBe(false);
  });

  it('routes commands through callbacks', async () => {
    const callbacks = {
      onSendMessage: vi.fn(async () => ({
        userMessage: {
          ...message,
          id: 'user-message-1',
          role: 'user' as const,
          text: '发送',
          blocks: [{ kind: 'text' as const, text: '发送' }],
        },
        assistantMessage: message,
        proposals: [proposal],
        executions: [execution],
      })),
      onClearMessages: vi.fn(async () => undefined),
      onClearContext: vi.fn(async () => undefined),
      onConfirmProposal: vi.fn(async () => undefined),
      onRejectProposal: vi.fn(async () => undefined),
      onUndoExecution: vi.fn(async () => undefined),
      onAnswerClarification: vi.fn(async () => undefined),
    };
    const { result } = renderHook(() => useAIChatController({
      initialSession: session,
      runtimeSettings,
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      ...callbacks,
    }));

    act(() => result.current.setComposerText('发送'));
    await act(async () => result.current.sendMessage());
    await act(async () => result.current.confirmProposal('proposal-1'));
    await act(async () => result.current.rejectProposal('proposal-1'));
    await act(async () => result.current.undoExecution('execution-1'));
    await act(async () => result.current.answerClarification({
      questionId: 'question-1',
      optionId: 'option-1',
    }));
    await act(async () => result.current.clearContext());
    await act(async () => result.current.clearMessages());

    expect(callbacks.onSendMessage).toHaveBeenCalledWith('发送');
    expect(callbacks.onConfirmProposal).toHaveBeenCalledWith('proposal-1');
    expect(callbacks.onRejectProposal).toHaveBeenCalledWith('proposal-1');
    expect(callbacks.onUndoExecution).toHaveBeenCalledWith('execution-1');
    expect(callbacks.onAnswerClarification).toHaveBeenCalledWith({
      questionId: 'question-1',
      optionId: 'option-1',
    });
    expect(callbacks.onClearContext).toHaveBeenCalled();
    expect(callbacks.onClearMessages).toHaveBeenCalled();
    expect(result.current.composerText).toBe('');
    expect(result.current.messages).toHaveLength(0);
  });

  it('hydrates persisted chat state after the first render', async () => {
    const { result } = renderHook(() => useAIChatController({
      runtimeSettings,
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
    }));

    act(() => result.current.hydrate({
      session,
      messages: [message],
      proposals: [proposal],
      executions: [execution],
      composerText: '恢复的输入',
      inspectorOpen: true,
      inspectorSelection: {
        tab: 'actions',
        proposalId: proposal.id,
      },
    }));

    expect(result.current.activeSession).toBe(session);
    expect(result.current.messages).toEqual([message]);
    expect(result.current.proposals).toEqual([proposal]);
    expect(result.current.executions).toEqual([execution]);
    expect(result.current.composerText).toBe('恢复的输入');
    expect(result.current.inspectorOpen).toBe(true);
    expect(result.current.inspectorSelection).toMatchObject({
      tab: 'actions',
      proposalId: proposal.id,
    });
  });

  it('keeps messages visible but excludes them from future context when clearing context', async () => {
    const { result } = renderHook(() => useAIChatController({
      initialSession: session,
      initialMessages: [message],
      runtimeSettings,
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      onClearContext: vi.fn(async () => undefined),
    }));

    await act(async () => result.current.clearContext());

    expect(result.current.messages).toEqual([
      expect.objectContaining({
        id: message.id,
        contextExcluded: true,
      }),
    ]);
  });

  it('shows the user message immediately and clears the composer while the turn is in flight', async () => {
    let resolveTurn: ((value: {
      userMessage: AIChatMessage;
      assistantMessage: AIChatMessage;
    }) => void) | undefined;
    const onSendMessage = vi.fn(
      () => new Promise<{ userMessage: AIChatMessage; assistantMessage: AIChatMessage }>(
        (resolve) => {
          resolveTurn = resolve;
        },
      ),
    );
    const { result } = renderHook(() => useAIChatController({
      initialSession: session,
      runtimeSettings,
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      onSendMessage,
    }));

    act(() => result.current.setComposerText('马上发送'));
    let sendPromise: Promise<void> | undefined;
    act(() => {
      sendPromise = result.current.sendMessage();
    });

    // 编排未返回前：乐观用户消息已上屏，输入框已清空，busy 置位。
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      role: 'user',
      text: '马上发送',
      sessionId: session.id,
    });
    expect(result.current.messages[0].id).toMatch(/^ai-chat-optimistic:/);
    expect(result.current.composerText).toBe('');
    expect(result.current.chatBusy).toBe(true);

    await act(async () => {
      resolveTurn?.({
        userMessage: {
          ...message,
          id: 'canonical-user',
          role: 'user',
          text: '马上发送',
          blocks: [{ kind: 'text', text: '马上发送' }],
        },
        assistantMessage: message,
      });
      await sendPromise;
    });

    // 完成后乐观消息被正式消息替换，不重复、不留临时 id。
    expect(result.current.messages.map((item) => item.id)).toEqual([
      'canonical-user',
      message.id,
    ]);
    expect(result.current.chatBusy).toBe(false);
  });

  it('rolls back the optimistic message and restores the composer when the turn throws', async () => {
    const onSendMessage = vi.fn(async () => {
      throw new Error('provider down');
    });
    const { result } = renderHook(() => useAIChatController({
      initialSession: session,
      runtimeSettings,
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      onSendMessage,
    }));

    act(() => result.current.setComposerText('会失败'));
    let caught: unknown = null;
    await act(async () => {
      try {
        await result.current.sendMessage();
      } catch (error) {
        caught = error;
      }
    });

    expect(caught).toBeInstanceOf(Error);
    expect(result.current.messages).toHaveLength(0);
    expect(result.current.composerText).toBe('会失败');
    expect(result.current.chatBusy).toBe(false);
  });

  it('keeps the composer untouched when sending with an override text (retry path)', async () => {
    const onSendMessage = vi.fn(async () => ({
      userMessage: {
        ...message,
        id: 'retry-user',
        role: 'user' as const,
        text: '重试内容',
        blocks: [{ kind: 'text' as const, text: '重试内容' }],
      },
      assistantMessage: message,
    }));
    const { result } = renderHook(() => useAIChatController({
      initialSession: session,
      runtimeSettings,
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      onSendMessage,
    }));

    act(() => result.current.setComposerText('输入框里的其他草稿'));
    await act(async () => result.current.sendMessage('重试内容'));

    expect(result.current.messages.map((item) => item.id)).toEqual([
      'retry-user',
      message.id,
    ]);
    expect(result.current.composerText).toBe('输入框里的其他草稿');
  });
});
