import { act, renderHook, waitFor } from '@testing-library/react';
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

  it('keeps prior selection locator fields when switching tabs and clears them explicitly (侧边栏#6)', () => {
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

    // 先点引用 chip（依据页签 + citationId）。
    act(() => result.current.openInspector({
      tab: 'evidence',
      citationId: 'citation-1',
    }));
    expect(result.current.inspectorSelection).toMatchObject({
      tab: 'evidence',
      citationId: 'citation-1',
    });

    // 切到其他页签（如动作页）：未显式给出的 citationId 从当前 selection 保留。
    act(() => result.current.openInspector({ tab: 'actions' }));
    expect(result.current.inspectorSelection).toMatchObject({
      tab: 'actions',
      citationId: 'citation-1',
    });

    // 点回依据页：citationId 仍在，定位不丢。
    act(() => result.current.openInspector({ tab: 'evidence' }));
    expect(result.current.inspectorSelection).toMatchObject({
      tab: 'evidence',
      citationId: 'citation-1',
    });

    // 新定位覆盖同名字段：blockId 进入 selection。
    act(() => result.current.openInspector({ tab: 'candidates', blockId: 'block-1' }));
    expect(result.current.inspectorSelection).toMatchObject({
      tab: 'candidates',
      citationId: 'citation-1',
      blockId: 'block-1',
    });

    // 显式传 undefined 清除该定位字段。
    act(() => result.current.openInspector({
      tab: 'candidates',
      citationId: undefined,
      blockId: undefined,
    }));
    expect(result.current.inspectorSelection).toEqual({ tab: 'candidates' });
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

    expect(callbacks.onSendMessage).toHaveBeenCalledWith('发送', undefined);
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

  describe('流式路径（真流式 delta 拼接）', () => {
    const flushTimers = async () => {
      // onDelta 以 ~100ms 节流批量拼接；等待足够时间让节流 flush 落地。
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
      });
    };

    it('creates a streaming placeholder and appends deltas in order, then replaces with the final result', async () => {
      const finalAssistant: AIChatMessage = {
        id: 'assistant-final',
        sessionId: session.id,
        role: 'assistant',
        createdAt: NOW,
        status: 'complete',
        text: '正式回复全文',
        blocks: [{ kind: 'text', text: '正式回复全文' }],
      };
      let capturedStream: { runId: string; onDelta: (event: { kind: string; payload: string }) => void } | undefined;
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (text: string, stream?: { runId: string; onDelta: (event: { kind: string; payload: string }) => void }) => {
          capturedStream = stream;
          stream?.onDelta({ kind: 'status', payload: '正在整理你的请求…' } as never);
          stream?.onDelta({ kind: 'reasoning-delta', payload: '先思考' } as never);
          stream?.onDelta({ kind: 'text-delta', payload: '分段一' } as never);
          stream?.onDelta({ kind: 'text-delta', payload: '分段二' } as never);
          await flushTimers();
          return {
            userMessage: {
              id: 'user-final',
              sessionId: session.id,
              role: 'user',
              createdAt: NOW,
              status: 'complete',
              text,
              blocks: [{ kind: 'text', text }],
            },
            assistantMessage: finalAssistant,
          };
        }),
      }));

      await act(async () => {
        await result.current.sendMessage('帮我写点东西');
      });

      expect(capturedStream?.runId).toMatch(/^ai-run:/);

      // 正式结果替换占位消息：流内只有正式 user + assistant 两条，无 streaming 残留。
      await waitFor(() => {
        expect(result.current.messages.map((item) => item.id)).toEqual([
          'user-final',
          'assistant-final',
        ]);
      });
      expect(result.current.chatBusy).toBe(false);
    });

    it('shows the streaming placeholder with deltas while the turn is in flight', async () => {
      let releaseTurn: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; onDelta: (event: { kind: string; payload: string }) => void }) => {
          stream?.onDelta({ kind: 'text-delta', payload: '增量' } as never);
          await flushTimers();
          await gate;
          return {
            userMessage: {
              id: 'user-late',
              sessionId: session.id,
              role: 'user',
              createdAt: NOW,
              status: 'complete',
              text: 'q',
              blocks: [{ kind: 'text', text: 'q' }],
            },
            assistantMessage: {
              id: 'assistant-late',
              sessionId: session.id,
              role: 'assistant',
              createdAt: NOW,
              status: 'complete',
              text: 'done',
              blocks: [{ kind: 'text', text: 'done' }],
            },
          };
        }),
      }));

      let turnPromise: Promise<void> | null = null;
      act(() => {
        turnPromise = result.current.sendMessage('问题').then(() => undefined);
      });
      await flushTimers();

      // 占位 assistant 消息（status:'streaming'）在轮次进行中可见，且携带拼接后的正文。
      const streamingMessage = result.current.messages.find((item) => item.status === 'streaming');
      expect(streamingMessage).toBeDefined();
      expect(streamingMessage?.role).toBe('assistant');
      expect(streamingMessage?.text).toBe('增量');
      expect(result.current.streamVersion).toBeGreaterThan(0);

      await act(async () => {
        releaseTurn?.();
        await turnPromise;
      });
      expect(result.current.messages.map((item) => item.id)).toEqual(['user-late', 'assistant-late']);
    });

    it('rolls back the streaming placeholder and restores the composer when the turn throws', async () => {
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; onDelta: (event: { kind: string; payload: string }) => void }) => {
          stream?.onDelta({ kind: 'text-delta', payload: '半截' } as never);
          await flushTimers();
          throw new Error('轮次失败');
        }),
      }));

      act(() => {
        result.current.setComposerText('问题');
      });
      await act(async () => {
        await expect(result.current.sendMessage()).rejects.toThrow('轮次失败');
      });

      // 占位 + 乐观用户消息全部回滚；composer 草稿还原。
      expect(result.current.messages).toEqual([]);
      expect(result.current.composerText).toBe('问题');
      expect(result.current.chatBusy).toBe(false);
    });

    it('skips the streaming placeholder when streamingEnabled is false (整段兜底)', async () => {
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: false,
        onSendMessage: vi.fn(async (text: string) => ({
          userMessage: {
            id: 'user-plain',
            sessionId: session.id,
            role: 'user' as const,
            createdAt: NOW,
            status: 'complete' as const,
            text,
            blocks: [{ kind: 'text' as const, text }],
          },
          assistantMessage: {
            id: 'assistant-plain',
            sessionId: session.id,
            role: 'assistant' as const,
            createdAt: NOW,
            status: 'complete' as const,
            text: '回复',
            blocks: [{ kind: 'text' as const, text: '回复' }],
          },
        })),
      }));

      await act(async () => {
        await result.current.sendMessage('问题');
      });

      expect(result.current.messages.map((item) => item.id)).toEqual(['user-plain', 'assistant-plain']);
      expect(result.current.messages.every((item) => item.status !== 'streaming')).toBe(true);
    });

    it('flushes the first delta immediately (leading edge) without waiting for the throttle window', async () => {
      let capturedStream: { runId: string; onDelta: (event: { kind: string; payload: string }) => void } | undefined;
      const gate = new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; onDelta: (event: { kind: string; payload: string }) => void }) => {
          capturedStream = stream;
          await gate;
          return {
            userMessage: {
              id: 'user-first-frame',
              sessionId: session.id,
              role: 'user',
              createdAt: NOW,
              status: 'complete',
              text: 'q',
              blocks: [{ kind: 'text', text: 'q' }],
            },
            assistantMessage: {
              id: 'assistant-first-frame',
              sessionId: session.id,
              role: 'assistant',
              createdAt: NOW,
              status: 'complete',
              text: 'done',
              blocks: [{ kind: 'text', text: 'done' }],
            },
          };
        }),
      }));

      let turnPromise: Promise<void> | null = null;
      act(() => {
        turnPromise = result.current.sendMessage('问题').then(() => undefined);
      });
      const versionBeforeDelta = result.current.streamVersion;

      // 首个 delta 到达：不等 100ms 节流窗口，立即 flush 上屏。
      act(() => {
        capturedStream?.onDelta({ kind: 'text-delta', payload: '首帧' } as never);
      });

      const streamingMessage = result.current.messages.find((item) => item.status === 'streaming');
      expect(streamingMessage?.text).toBe('首帧');
      expect(result.current.streamVersion).toBe(versionBeforeDelta + 1);

      await act(async () => {
        await turnPromise;
      });
      expect(result.current.messages.map((item) => item.id)).toEqual([
        'user-first-frame',
        'assistant-first-frame',
      ]);
    });

    it('short-circuits pending flushes after unmount without throwing (流式#5)', async () => {
      let capturedStream: { runId: string; onDelta: (event: { kind: string; payload: string }) => void } | undefined;
      let releaseTurn: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      const { result, unmount } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; onDelta: (event: { kind: string; payload: string }) => void }) => {
          capturedStream = stream;
          await gate;
          return {
            userMessage: {
              id: 'user-unmount',
              sessionId: session.id,
              role: 'user',
              createdAt: NOW,
              status: 'complete',
              text: 'q',
              blocks: [{ kind: 'text', text: 'q' }],
            },
            assistantMessage: {
              id: 'assistant-unmount',
              sessionId: session.id,
              role: 'assistant',
              createdAt: NOW,
              status: 'complete',
              text: 'done',
              blocks: [{ kind: 'text', text: 'done' }],
            },
          };
        }),
      }));

      let turnPromise: Promise<void> | null = null;
      act(() => {
        turnPromise = result.current.sendMessage('问题').then(() => undefined);
      });

      // 首帧 flush（leading edge）后卸载；随后 delta 只会进入 100ms 定时器路径。
      act(() => {
        capturedStream?.onDelta({ kind: 'text-delta', payload: '首帧' } as never);
      });
      act(() => {
        capturedStream?.onDelta({ kind: 'text-delta', payload: '后续' } as never);
      });
      const versionAtUnmount = result.current.streamVersion;
      unmount();

      // 卸载后定时器到点：flush 回调检查挂载态直接短路，不再 setState、不抛错。
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        releaseTurn?.();
        await turnPromise;
      });

      // 卸载后挂载组件的状态读取保持最后一次提交值（无异常即收口路径干净）。
      expect(result.current.streamVersion).toBe(versionAtUnmount);
    });
  });
});
