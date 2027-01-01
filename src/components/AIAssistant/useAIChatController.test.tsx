import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiClientService } from '../../services/aiClient';
import { createStreamDeltaPump, useAIChatController } from './useAIChatController';
import type {
  AIActionExecution,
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
  text: '测试回复',
  blocks: [
    {
      kind: 'text',
      text: '测试回复',
    },
  ],
};

const execution: AIActionExecution = {
  id: 'execution-1',
  proposalId: 'proposal-1',
  executedAt: NOW,
  executor: 'auto',
  commandName: 'task.updateFields',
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
      proposalId: 'proposal-1',
    }));

    expect(result.current.inspectorOpen).toBe(true);
    expect(result.current.inspectorSelection).toMatchObject({
      tab: 'actions',
      proposalId: 'proposal-1',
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

  it('selectTab clears stale locator fields when switching inspector tabs', () => {
    const { result } = renderHook(() => useAIChatController({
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
      proposalId: 'proposal-1',
      citationId: 'citation-1',
    }));
    act(() => result.current.selectTab('candidates'));

    expect(result.current.inspectorSelection).toEqual({ tab: 'candidates' });
    expect(result.current.inspectorOpen).toBe(true);
  });

  it('hydrate can clear composer text when switching sessions', () => {
    const { result } = renderHook(() => useAIChatController({
      runtimeSettings,
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
    }));

    act(() => result.current.setComposerText('上一会话的草稿'));
    act(() => result.current.hydrate({ composerText: '' }));

    expect(result.current.composerText).toBe('');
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
        executions: [execution],
      })),
      onClearMessages: vi.fn(async () => undefined),
      onClearContext: vi.fn(async () => undefined),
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
    await act(async () => result.current.undoExecution('execution-1'));
    await act(async () => result.current.answerClarification({
      questionId: 'question-1',
      optionId: 'option-1',
    }));
    await act(async () => result.current.clearContext());
    await act(async () => result.current.clearMessages());

    expect(callbacks.onSendMessage).toHaveBeenCalledWith(
      '发送',
      expect.objectContaining({
        runId: expect.stringMatching(/^ai-run:/),
        assistantMessageId: expect.stringMatching(/^ai-chat:/),
        isCancelled: expect.any(Function),
      }),
    );
    expect(
      (callbacks.onSendMessage as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]?.onDelta,
    ).toBeUndefined();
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
      executions: [execution],
      composerText: '恢复的输入',
      inspectorOpen: true,
      inspectorSelection: {
        tab: 'actions',
        proposalId: 'proposal-1',
      },
    }));

    expect(result.current.activeSession).toBe(session);
    expect(result.current.messages).toEqual([message]);
    expect(result.current.executions).toEqual([execution]);
    expect(result.current.composerText).toBe('恢复的输入');
    expect(result.current.inspectorOpen).toBe(true);
    expect(result.current.inspectorSelection).toMatchObject({
      tab: 'actions',
      proposalId: 'proposal-1',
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
      let capturedStream: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void } | undefined;
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (text: string, stream?: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void }) => {
          capturedStream = stream;
          stream?.onDelta?.({ kind: 'status', payload: '正在整理你的请求…' } as never);
          stream?.onDelta?.({ kind: 'reasoning-delta', payload: '先思考' } as never);
          stream?.onDelta?.({ kind: 'text-delta', payload: '分段一' } as never);
          stream?.onDelta?.({ kind: 'text-delta', payload: '分段二' } as never);
          await flushTimers();
          return {
            userMessage: {
              id: 'user-final',
              sessionId: session.id,
              role: 'user' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text,
              blocks: [{ kind: 'text' as const, text }],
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
      let releaseTurn: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void }) => {
          stream?.onDelta?.({ kind: 'text-delta', payload: '增量' } as never);
          await flushTimers();
          await gate;
          return {
            userMessage: {
              id: 'user-late',
              sessionId: session.id,
              role: 'user' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: 'q',
              blocks: [{ kind: 'text' as const, text: 'q' }],
            },
            assistantMessage: {
              id: 'assistant-late',
              sessionId: session.id,
              role: 'assistant' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: 'done',
              blocks: [{ kind: 'text' as const, text: 'done' }],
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
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void }) => {
          stream?.onDelta?.({ kind: 'text-delta', payload: '半截' } as never);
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
      let capturedStream: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void } | undefined;
      const gate = new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void }) => {
          capturedStream = stream;
          await gate;
          return {
            userMessage: {
              id: 'user-first-frame',
              sessionId: session.id,
              role: 'user' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: 'q',
              blocks: [{ kind: 'text' as const, text: 'q' }],
            },
            assistantMessage: {
              id: 'assistant-first-frame',
              sessionId: session.id,
              role: 'assistant' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: 'done',
              blocks: [{ kind: 'text' as const, text: 'done' }],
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
        capturedStream?.onDelta?.({ kind: 'text-delta', payload: '首帧' } as never);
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
      let capturedStream: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void } | undefined;
      let releaseTurn: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      const { result, unmount } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void }) => {
          capturedStream = stream;
          await gate;
          return {
            userMessage: {
              id: 'user-unmount',
              sessionId: session.id,
              role: 'user' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: 'q',
              blocks: [{ kind: 'text' as const, text: 'q' }],
            },
            assistantMessage: {
              id: 'assistant-unmount',
              sessionId: session.id,
              role: 'assistant' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: 'done',
              blocks: [{ kind: 'text' as const, text: 'done' }],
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
        capturedStream?.onDelta?.({ kind: 'text-delta', payload: '首帧' } as never);
      });
      act(() => {
        capturedStream?.onDelta?.({ kind: 'text-delta', payload: '后续' } as never);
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

    it('占位消息与正式 assistant 消息共用同一 id：in-flight 与完成后该 id 只出现一次且状态从 streaming 变 complete', async () => {
      let sharedId = '';
      let releaseTurn: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; assistantMessageId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void }) => {
          sharedId = stream?.assistantMessageId ?? '';
          await gate;
          return {
            userMessage: {
              id: 'user-same-id',
              sessionId: session.id,
              role: 'user' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: '问题',
              blocks: [{ kind: 'text' as const, text: '问题' }],
            },
            // 正式 assistant 消息 id 与占位一致（编排器 assistantMessageId 预指定语义）。
            assistantMessage: {
              id: sharedId,
              sessionId: session.id,
              role: 'assistant' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: '正式回复',
              blocks: [{ kind: 'text' as const, text: '正式回复' }],
            },
          };
        }),
      }));

      let turnPromise: Promise<void> | null = null;
      act(() => {
        turnPromise = result.current.sendMessage('问题').then(() => undefined);
      });

      // in-flight：占位消息 id 就是 streamHandle 预指定的正式消息 id（ai-chat: 前缀）。
      const streamingMessage = result.current.messages.find((item) => item.status === 'streaming');
      expect(sharedId).toMatch(/^ai-chat:/);
      expect(streamingMessage?.id).toBe(sharedId);
      expect(result.current.messages.filter((item) => item.id === sharedId)).toHaveLength(1);

      await act(async () => {
        releaseTurn?.();
        await turnPromise;
      });

      // 完成后：同 id 只出现一次（原地替换，不残留两份），状态已变 complete。
      expect(result.current.messages.map((item) => item.id)).toEqual([
        'user-same-id',
        sharedId,
      ]);
      expect(result.current.messages.filter((item) => item.id === sharedId)).toHaveLength(1);
      expect(result.current.messages.find((item) => item.id === sharedId)?.status).toBe('complete');
    });

    it('reset 事件清空已累积的正文、思考与过程状态并重置步序，支持后续从 step 0 重新流式输出 (T14-10)', async () => {
      let capturedStream: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void } | undefined;
      let releaseTurn: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void }) => {
          capturedStream = stream;
          await gate;
          return {
            userMessage: {
              id: 'user-reset',
              sessionId: session.id,
              role: 'user' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: '问题',
              blocks: [{ kind: 'text' as const, text: '问题' }],
            },
            assistantMessage: {
              id: 'assistant-reset',
              sessionId: session.id,
              role: 'assistant' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: '重试后的回复',
              blocks: [{ kind: 'text' as const, text: '重试后的回复' }],
            },
          };
        }),
      }));

      let turnPromise: Promise<void> | null = null;
      act(() => {
        turnPromise = result.current.sendMessage('问题').then(() => undefined);
      });

      // 先积累状态并确认上屏，随后推入正文与思考（STR-09：首个非空正文增量即清空过程状态）。
      act(() => {
        capturedStream?.onDelta?.({ kind: 'status', payload: '正在检索本地记录…', stepIndex: 2 } as never);
      });
      expect(result.current.messages.find((item) => item.status === 'streaming')?.streamStatus).toBe('正在检索本地记录…');

      act(() => {
        capturedStream?.onDelta?.({ kind: 'text-delta', payload: '半截正文', stepIndex: 2 } as never);
        capturedStream?.onDelta?.({ kind: 'reasoning-delta', payload: '思考片段', stepIndex: 2 } as never);
      });
      await flushTimers();

      const streaming = result.current.messages.find((item) => item.status === 'streaming');
      expect(streaming?.text).toBe('半截正文');
      expect(streaming?.blocks.find((block) => block.kind === 'thinking')?.text).toBe('思考片段');
      expect(streaming?.streamStatus).toBeUndefined();

      // 主进程重试前重置：正文、思考与 statusText 均清空，activeStepIndex 重置。
      act(() => {
        capturedStream?.onDelta?.({ kind: 'reset', payload: '' } as never);
      });
      const resetStreaming = result.current.messages.find((item) => item.status === 'streaming');
      expect(resetStreaming?.text).toBe('');
      expect(resetStreaming?.blocks.find((block) => block.kind === 'thinking')).toBeUndefined();
      expect(resetStreaming?.streamStatus).toBeUndefined();

      // 重置后以 stepIndex: 0 推送新内容也能正常上屏
      act(() => {
        capturedStream?.onDelta?.({ kind: 'text-delta', payload: '重跑首帧', stepIndex: 0 } as never);
      });
      expect(result.current.messages.find((item) => item.status === 'streaming')?.text).toBe('重跑首帧');

      await act(async () => {
        releaseTurn?.();
        await turnPromise;
      });
      // 收口后流内只剩正式消息。
      expect(result.current.messages.map((item) => item.id)).toEqual(['user-reset', 'assistant-reset']);
    });

    it('status 事件把过程状态写入占位消息 streamStatus，正式消息不携带', async () => {
      let capturedStream: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void } | undefined;
      let releaseTurn: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void }) => {
          capturedStream = stream;
          await gate;
          return {
            userMessage: {
              id: 'user-status',
              sessionId: session.id,
              role: 'user' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: '问题',
              blocks: [{ kind: 'text' as const, text: '问题' }],
            },
            assistantMessage: {
              id: 'assistant-status',
              sessionId: session.id,
              role: 'assistant' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: '回复',
              blocks: [{ kind: 'text' as const, text: '回复' }],
            },
          };
        }),
      }));

      let turnPromise: Promise<void> | null = null;
      act(() => {
        turnPromise = result.current.sendMessage('问题').then(() => undefined);
      });

      act(() => {
        capturedStream?.onDelta?.({ kind: 'status', payload: '正在整理你的请求…' } as never);
      });
      await flushTimers();

      expect(result.current.messages.find((item) => item.status === 'streaming')?.streamStatus)
        .toBe('正在整理你的请求…');

      await act(async () => {
        releaseTurn?.();
        await turnPromise;
      });
      // 收口后流内只剩正式消息，正式消息不携带 streamStatus（过程状态只属于流式占位）。
      expect(result.current.messages.every((item) => item.streamStatus === undefined)).toBe(true);
    });

    it('思考增量超过 20000 字符软上限后停止追加（当前统一对齐 THINKING_STREAM_CAP = 20000）', async () => {
      let capturedStream: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void } | undefined;
      let releaseTurn: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void }) => {
          capturedStream = stream;
          await gate;
          return {
            userMessage: {
              id: 'user-cap',
              sessionId: session.id,
              role: 'user' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: '问题',
              blocks: [{ kind: 'text' as const, text: '问题' }],
            },
            assistantMessage: {
              id: 'assistant-cap',
              sessionId: session.id,
              role: 'assistant' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: '回复',
              blocks: [{ kind: 'text' as const, text: '回复' }],
            },
          };
        }),
      }));

      let turnPromise: Promise<void> | null = null;
      act(() => {
        turnPromise = result.current.sendMessage('问题').then(() => undefined);
      });

      // 单个增量超上限：slice 收口到 20000；上限后再来增量：不再增长。
      act(() => {
        capturedStream?.onDelta?.({ kind: 'reasoning-delta', payload: '思'.repeat(25000) } as never);
        capturedStream?.onDelta?.({ kind: 'reasoning-delta', payload: '新增思考' } as never);
      });
      await flushTimers();

      const streaming = result.current.messages.find((item) => item.status === 'streaming');
      const thinkingText = streaming?.blocks.find((block) => block.kind === 'thinking')?.text ?? '';
      expect(thinkingText).toHaveLength(20000);

      await act(async () => {
        releaseTurn?.();
        await turnPromise;
      });
      expect(result.current.messages.map((item) => item.id)).toEqual(['user-cap', 'assistant-cap']);
    });
  });
});

describe('useAIChatController 中断与竞态收口（M1 / A-01 / RC-3）', () => {
  describe('cancelTurn 中断与竞态收口（M1）', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('case (a): 流式有未 flush 的局部正文时立即定格正文、附加停顿提醒并忽略晚到返回与执行记录', async () => {
      const cancelRunSpy = vi.spyOn(aiClientService, 'cancelRun').mockResolvedValue(true);
      const onCancelTurn = vi.fn(async () => undefined);
      let releaseTurn: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      let capturedStream: {
        runId: string;
        assistantMessageId: string;
        isCancelled: () => boolean;
        onDelta?: (event: import('../../types/aiStream').AIChatStreamEvent) => void;
      } | undefined;

      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onCancelTurn,
        onSendMessage: vi.fn(async (_text: string, stream) => {
          capturedStream = stream as typeof capturedStream;
          // status 触发 leading-edge flush；紧随其后的 text-delta 留在 100ms 节流缓冲中。
          stream?.onDelta?.({ kind: 'status', payload: '正在组织答复…' } as never);
          stream?.onDelta?.({ kind: 'reasoning-delta', payload: '先梳理要点' } as never);
          stream?.onDelta?.({ kind: 'text-delta', payload: '已输出一半' } as never);
          stream?.onDelta?.({ kind: 'text-delta', payload: '的正文' } as never);
          await gate;
          // 模拟停下后才晚到到达的增量与完整返回。
          stream?.onDelta?.({ kind: 'text-delta', payload: '不应出现' } as never);
          return {
            userMessage: {
              ...message,
              id: 'late-user-1',
              role: 'user' as const,
              text: '写一段长回复',
              blocks: [{ kind: 'text' as const, text: '写一段长回复' }],
            },
            assistantMessage: {
              ...message,
              id: 'late-assistant-1',
              text: '完整晚到回复',
              blocks: [{ kind: 'text' as const, text: '完整晚到回复' }],
            },
            executions: [execution],
          };
        }),
      }));

      let sendPromise!: Promise<void>;
      act(() => {
        sendPromise = result.current.sendMessage('写一段长回复');
      });

      await waitFor(() => {
        expect(capturedStream?.runId).toMatch(/^ai-run:/);
        expect(result.current.chatBusy).toBe(true);
      });

      act(() => {
        result.current.cancelTurn();
      });

      expect(cancelRunSpy).toHaveBeenCalledWith(capturedStream?.runId);
      expect(capturedStream?.isCancelled()).toBe(true);
      expect(result.current.chatBusy).toBe(false);

      const userMsg = result.current.messages.find((item) => item.role === 'user');
      const assistantMsg = result.current.messages.find((item) => item.role === 'assistant');
      expect(userMsg?.id).toMatch(/^ai-chat-user:/);
      expect(assistantMsg?.status).toBe('complete');
      expect(assistantMsg?.text).toBe('已输出一半的正文');
      expect(assistantMsg?.blocks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'text', text: '已输出一半的正文' }),
          expect.objectContaining({ kind: 'warning', warnings: ['已手动停止生成'] }),
        ]),
      );
      expect(onCancelTurn).toHaveBeenCalledWith(expect.objectContaining({
        runId: capturedStream?.runId,
        userMessage: expect.objectContaining({ id: userMsg?.id, text: '写一段长回复' }),
        assistantMessage: expect.objectContaining({ status: 'complete', text: '已输出一半的正文' }),
      }));

      // 放行晚到结果，并等待节流周期，确保消息与执行记录都不被覆盖。
      releaseTurn?.();
      await act(async () => {
        await sendPromise;
        await new Promise((resolve) => setTimeout(resolve, 140));
      });

      expect(result.current.messages).toHaveLength(2);
      expect(result.current.messages[1]?.text).toBe('已输出一半的正文');
      expect(result.current.executions).toEqual([]);
    });

    it('case (b): 尚未输出正文时保留用户消息并显示固定提示，同时保留忙碌期预输入草稿且忽略晚到报错', async () => {
      const cancelRunSpy = vi.spyOn(aiClientService, 'cancelRun').mockResolvedValue(true);
      const onCancelTurn = vi.fn(async () => undefined);
      let rejectTurn: (error: Error) => void = () => {};
      const gate = new Promise<never>((_resolve, reject) => {
        rejectTurn = reject;
      });
      let capturedStream: { runId: string; isCancelled: () => boolean } | undefined;

      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: false,
        onCancelTurn,
        onSendMessage: vi.fn(async (_text: string, stream) => {
          capturedStream = stream as typeof capturedStream;
          return await gate;
        }),
      }));

      let sendPromise!: Promise<void>;
      act(() => {
        sendPromise = result.current.sendMessage('非流式待取消问题');
      });

      await waitFor(() => {
        expect(result.current.chatBusy).toBe(true);
      });

      // 生成期间用户在输入框写下的预输入草稿，在停止与晚到异常时都必须保留。
      act(() => {
        result.current.setComposerText('下一条预输入草稿');
      });

      act(() => {
        result.current.cancelTurn();
      });

      expect(cancelRunSpy).toHaveBeenCalledWith(capturedStream?.runId);
      expect(result.current.chatBusy).toBe(false);
      expect(result.current.composerText).toBe('下一条预输入草稿');
      expect(result.current.messages).toHaveLength(2);
      expect(result.current.messages[0]?.id).toMatch(/^ai-chat-user:/);
      expect(result.current.messages[0]?.text).toBe('非流式待取消问题');
      expect(result.current.messages[1]?.status).toBe('complete');
      expect(result.current.messages[1]?.text).toBe('已手动停止本次生成。');
      expect(onCancelTurn).toHaveBeenCalledTimes(1);

      rejectTurn?.(new Error('Provider aborted late'));
      await act(async () => {
        await sendPromise;
      });

      expect(result.current.chatBusy).toBe(false);
      expect(result.current.composerText).toBe('下一条预输入草稿');
      expect(result.current.messages).toHaveLength(2);
      expect(result.current.messages[1]?.text).toBe('已手动停止本次生成。');
    });

    it('取消第 1 轮后立即发送第 2 轮时，第 1 轮晚到完成不会错误解除第 2 轮忙碌态', async () => {
      vi.spyOn(aiClientService, 'cancelRun').mockResolvedValue(true);
      let releaseRun1: () => void = () => {};
      let releaseRun2: () => void = () => {};
      let callCount = 0;

      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (text: string) => {
          callCount += 1;
          if (callCount === 1) {
            await new Promise<void>((resolve) => {
              releaseRun1 = resolve;
            });
            return {
              userMessage: { ...message, id: 'late-u1', role: 'user' as const, text },
              assistantMessage: { ...message, id: 'late-a1', text: '轮次1晚到' },
              executions: [],
            };
          }
          await new Promise<void>((resolve) => {
            releaseRun2 = resolve;
          });
          return {
            userMessage: { ...message, id: 'u2', role: 'user' as const, text },
            assistantMessage: { ...message, id: 'a2', text: '轮次2成功' },
            executions: [],
          };
        }),
      }));

      let p1!: Promise<void>;
      act(() => {
        p1 = result.current.sendMessage('问题一');
      });
      await waitFor(() => expect(result.current.chatBusy).toBe(true));

      act(() => {
        result.current.cancelTurn();
      });
      expect(result.current.chatBusy).toBe(false);

      let p2!: Promise<void>;
      act(() => {
        p2 = result.current.sendMessage('问题二');
      });
      await waitFor(() => expect(result.current.chatBusy).toBe(true));

      // 第 1 轮晚到结束：第 2 轮的 chatBusy 必须保持 true。
      releaseRun1?.();
      await act(async () => {
        await p1;
      });
      expect(result.current.chatBusy).toBe(true);

      // 放行第 2 轮。
      releaseRun2?.();
      await act(async () => {
        await p2;
      });
      expect(result.current.chatBusy).toBe(false);
      expect(result.current.messages.map((item) => item.text)).toEqual([
        '问题一',
        '已手动停止本次生成。',
        '问题二',
        '轮次2成功',
      ]);
    });

    it('preserves multi-step thinking and tool-call blocks on cancel while marking running tools blocked (#70 #19)', async () => {
      vi.spyOn(aiClientService, 'cancelRun').mockResolvedValue(true);
      let releaseTurn: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      let capturedStream: {
        runId: string;
        onDelta?: (event: { runId: string; kind: string; payload: string; at: string; stepIndex?: number }) => void;
      } | undefined;

      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream) => {
          capturedStream = stream as typeof capturedStream;
          await gate;
          return undefined;
        }),
      }));

      let sendPromise!: Promise<void>;
      act(() => {
        sendPromise = result.current.sendMessage('多步查询测试');
      });
      await waitFor(() => {
        expect(capturedStream?.onDelta).toBeDefined();
      });

      const runId = capturedStream!.runId;
      act(() => {
        capturedStream?.onDelta?.({ runId, kind: 'reasoning-delta', payload: '第0步思考', at: NOW, stepIndex: 0 });
        capturedStream?.onDelta?.({
          runId,
          kind: 'tool-call-start',
          payload: JSON.stringify({ toolCallId: 'tc-done', toolName: 'tasks.list' }),
          at: NOW,
          stepIndex: 0,
        });
        capturedStream?.onDelta?.({
          runId,
          kind: 'tool-call-result',
          payload: JSON.stringify({ toolCallId: 'tc-done', toolName: 'tasks.list', status: 'succeeded', summary: '已读取任务' }),
          at: NOW,
          stepIndex: 0,
        });
        capturedStream?.onDelta?.({ runId, kind: 'reasoning-delta', payload: '第1步思考', at: NOW, stepIndex: 1 });
        capturedStream?.onDelta?.({
          runId,
          kind: 'tool-call-start',
          payload: JSON.stringify({ toolCallId: 'tc-running', toolName: 'notes.search' }),
          at: NOW,
          stepIndex: 1,
        });
      });

      act(() => {
        result.current.cancelTurn();
      });

      const assistantMsg = result.current.messages.find((item) => item.role === 'assistant');
      expect(assistantMsg?.blocks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'thinking', text: '第0步思考', step: 0 }),
          expect.objectContaining({
            kind: 'tool-call',
            step: 0,
            toolCalls: [expect.objectContaining({ id: 'tc-done', status: 'succeeded' })],
          }),
          expect.objectContaining({ kind: 'thinking', text: '第1步思考', step: 1 }),
          expect.objectContaining({
            kind: 'tool-call',
            step: 1,
            toolCalls: [
              expect.objectContaining({
                id: 'tc-running',
                status: 'blocked',
                errorMessage: '已手动停止',
              }),
            ],
          }),
        ]),
      );

      releaseTurn?.();
      await act(async () => {
        await sendPromise;
      });
    });
  });

  describe('状态保护与流式覆盖（AI-06 / AI-09 / A-01 / A-02 / RC-3）', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('blocks clearContext while a turn is in flight (AI-09)', async () => {
      let releaseTurn: () => void = () => {};
      const onClearContext = vi.fn(async () => undefined);
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        onSendMessage: vi.fn(async () => {
          await new Promise<void>((resolve) => {
            releaseTurn = resolve;
          });
          return {
            userMessage: { ...message, id: 'u-1', role: 'user' as const, text: '你好' },
            assistantMessage: { ...message, id: 'a-1', text: '收到' },
          };
        }),
        onClearContext,
      }));

      let pendingSend!: Promise<void>;
      act(() => {
        pendingSend = result.current.sendMessage('你好');
      });
      await waitFor(() => expect(result.current.chatBusy).toBe(true));

      await act(async () => {
        await result.current.clearContext();
      });
      expect(onClearContext).not.toHaveBeenCalled();

      releaseTurn?.();
      await act(async () => {
        await pendingSend;
      });
    });

    it('preserves user bubble and normalizes empty assistant cancelled turn (AI-06)', async () => {
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        onSendMessage: vi.fn(async () => ({
          userMessage: {
            ...message,
            id: 'u-cancelled',
            role: 'user' as const,
            text: '后台被取消的问题',
            blocks: [{ kind: 'text' as const, text: '后台被取消的问题' }],
          },
          assistantMessage: {
            ...message,
            id: 'a-cancelled',
            text: undefined,
            blocks: [],
          },
          cancelled: true,
        })),
      }));

      await act(async () => {
        await result.current.sendMessage('后台被取消的问题');
      });

      expect(result.current.messages).toHaveLength(2);
      expect(result.current.messages[0]?.text).toBe('后台被取消的问题');
      expect(result.current.messages[1]?.text).toBe('本次生成已取消。');
    });

    it('drops same-frame duplicate sendMessage calls synchronously (A-01)', async () => {
      let releaseTurn: () => void = () => {};
      const onSendMessage = vi.fn(async () => {
        await new Promise<void>((resolve) => {
          releaseTurn = resolve;
        });
        return {
          userMessage: { ...message, id: 'u-double', role: 'user' as const, text: '你好' },
          assistantMessage: { ...message, id: 'a-double', text: '收到' },
        };
      });
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        onSendMessage,
      }));

      let p1!: Promise<void>;
      let p2!: Promise<void>;
      act(() => {
        p1 = result.current.sendMessage('你好');
        p2 = result.current.sendMessage('你好');
      });

      expect(onSendMessage).toHaveBeenCalledTimes(1);

      releaseTurn?.();
      await act(async () => {
        await Promise.all([p1, p2]);
      });
    });

    it('preserves concurrent upsertExecution updates without stale overwrite (A-02)', () => {
      const e1 = {
        id: 'exec-1',
        proposalId: 'prop-1',
        sessionId: session.id,
        commandName: 'tasks.create',
        executor: 'user-confirmed' as const,
        executedAt: NOW,
        resultSummary: '已创建 1',
        undoAvailable: true,
      };
      const e2 = { ...e1, id: 'exec-2', proposalId: 'prop-2', resultSummary: '已创建 2' };

      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        initialExecutions: [],
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        onSendMessage: vi.fn(async () => undefined),
      }));

      act(() => {
        result.current.upsertExecution(e1);
        result.current.upsertExecution(e2);
      });

      expect(result.current.executions.map((item) => item.id)).toEqual(['exec-1', 'exec-2']);

      act(() => {
        result.current.upsertExecution({ ...e1, undoAvailable: false, undoneAt: NOW });
      });

      expect(result.current.executions.find((item) => item.id === 'exec-1')?.undoneAt).toBe(NOW);
      expect(result.current.executions.find((item) => item.id === 'exec-2')?.resultSummary).toBe('已创建 2');
    });

    it('replace-final-reply immediately replaces streamed text, cancels pending throttle timer, and preserves thinking while keeping statusText cleared after text-delta (RC-3 / STR-09)', async () => {
      let capturedStream: {
        runId: string;
        assistantMessageId: string;
        onDelta?: (event: { runId: string; kind: string; payload: string; at: string; stepIndex?: number }) => void;
      } | undefined;
      let releaseTurn: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });

      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream) => {
          capturedStream = stream as typeof capturedStream;
          await gate;
          return {
            userMessage: {
              id: 'u-replace',
              sessionId: session.id,
              role: 'user' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: '查一下今日安排',
              blocks: [{ kind: 'text' as const, text: '查一下今日安排' }],
            },
            assistantMessage: {
              id: stream!.assistantMessageId,
              sessionId: session.id,
              role: 'assistant' as const,
              createdAt: NOW,
              status: 'complete' as const,
              text: '纠偏后的最终回复。',
              blocks: [
                { kind: 'thinking' as const, text: '先检查日程再总结' },
                { kind: 'text' as const, text: '纠偏后的最终回复。' },
              ],
            },
          };
        }),
      }));

      let sendPromise!: Promise<void>;
      act(() => {
        sendPromise = result.current.sendMessage('查一下今日安排');
      });

      await waitFor(() => {
        expect(capturedStream?.onDelta).toBeDefined();
      });

      const runId = capturedStream!.runId;
      // 1) 首帧上屏思考与状态，随后追加两段文本（第二段挂起在 100ms flushTimer 中）
      act(() => {
        capturedStream?.onDelta?.({ runId, kind: 'status', payload: '正在整理最终回复…', at: NOW });
        capturedStream?.onDelta?.({ runId, kind: 'reasoning-delta', payload: '先检查日程再总结', at: NOW });
        capturedStream?.onDelta?.({ runId, kind: 'text-delta', payload: '过渡文案：我先查一下', at: NOW });
        capturedStream?.onDelta?.({ runId, kind: 'text-delta', payload: '（未刷新尾巴）', at: NOW });
      });

      // 2) 立即发出 replace-final-reply：无需等待 100ms，马上替换正文并保留 thinking；
      // 此前首个非空 text-delta 已按 STR-09 清空 streamStatus，此处应保持 undefined。
      act(() => {
        capturedStream?.onDelta?.({
          runId,
          kind: 'replace-final-reply',
          payload: '纠偏后的最终回复。',
          at: NOW,
          stepIndex: 2,
        });
      });

      const streamingMsg = result.current.messages.find((item) => item.status === 'streaming');
      expect(streamingMsg?.text).toBe('纠偏后的最终回复。');
      expect(streamingMsg?.streamStatus).toBeUndefined();
      expect(streamingMsg?.blocks).toEqual([
        { kind: 'thinking', text: '先检查日程再总结' },
        { kind: 'text', text: '纠偏后的最终回复。' },
      ]);

      // 3) 等待超过 100ms 节流期，确认被清理的旧定时器不会回写旧文本
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 140));
      });
      const afterWaitMsg = result.current.messages.find((item) => item.status === 'streaming');
      expect(afterWaitMsg?.text).toBe('纠偏后的最终回复。');
      expect(afterWaitMsg?.blocks).toEqual([
        { kind: 'thinking', text: '先检查日程再总结' },
        { kind: 'text', text: '纠偏后的最终回复。' },
      ]);

      // 4) 空串 replace-final-reply（如孤立 </think> 清空前置独白）后再推新 text-delta 应立即首帧上屏
      act(() => {
        capturedStream?.onDelta?.({ runId, kind: 'replace-final-reply', payload: '', at: NOW });
        capturedStream?.onDelta?.({ runId, kind: 'text-delta', payload: '清理后的新正文', at: NOW });
      });
      const afterClearMsg = result.current.messages.find((item) => item.status === 'streaming');
      expect(afterClearMsg?.text).toBe('清理后的新正文');
      expect(afterClearMsg?.blocks).toEqual([
        { kind: 'thinking', text: '先检查日程再总结' },
        { kind: 'text', text: '清理后的新正文' },
      ]);

      releaseTurn?.();
      await act(async () => {
        await sendPromise;
      });
    });

    it('T14-10: invalidates in-flight activeRun on hydrate and clearMessages so trailing chunks never leak', async () => {
      vi.spyOn(aiClientService, 'cancelRun').mockResolvedValue(true);
      let capturedStream: {
        runId: string;
        onDelta?: (event: { runId: string; kind: string; payload: string; at: string }) => void;
      } | undefined;
      let releaseTurn: () => void = () => {};

      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onClearMessages: vi.fn(async () => undefined),
        onSendMessage: vi.fn(async (_text: string, stream) => {
          capturedStream = stream as typeof capturedStream;
          await new Promise<void>((resolve) => {
            releaseTurn = resolve;
          });
          return {
            userMessage: { ...message, id: 'leak-u', role: 'user' as const, text: '旧会话问题' },
            assistantMessage: { ...message, id: 'leak-a', text: '不应泄露的晚到回复' },
          };
        }),
      }));

      let p1!: Promise<void>;
      act(() => {
        p1 = result.current.sendMessage('旧会话问题');
      });
      await waitFor(() => expect(result.current.chatBusy).toBe(true));

      // 切换会话调用 hydrate：立即作废在途 run 并释放 busy
      act(() => {
        result.current.hydrate({
          session: { ...session, id: 'session-2' },
          messages: [{ ...message, id: 'm-s2', sessionId: 'session-2', text: '新会话已有消息' }],
        });
      });
      expect(result.current.chatBusy).toBe(false);

      act(() => {
        capturedStream?.onDelta?.({ runId: capturedStream.runId, kind: 'text-delta', payload: '泄露片段', at: NOW });
      });
      releaseTurn?.();
      await act(async () => {
        await p1;
      });
      expect(result.current.messages.map((item) => item.id)).toEqual(['m-s2']);

      // 再次发起流式并在途中 clearMessages：同样不得泄露
      let p2!: Promise<void>;
      act(() => {
        p2 = result.current.sendMessage('待清空问题');
      });
      await waitFor(() => expect(result.current.chatBusy).toBe(true));
      await act(async () => {
        await result.current.clearMessages();
      });
      expect(result.current.chatBusy).toBe(false);
      expect(result.current.messages).toEqual([]);

      act(() => {
        capturedStream?.onDelta?.({ runId: capturedStream.runId, kind: 'text-delta', payload: '清空后泄露', at: NOW });
      });
      releaseTurn?.();
      await act(async () => {
        await p2;
      });
      expect(result.current.messages).toEqual([]);
    });

    it('T14-10: streamDeltaPump merges out-of-order prior-step tool-call-result and reasoning updates', () => {
      const pump = createStreamDeltaPump({
        shouldIgnore: () => false,
        onFlush: () => {},
      });

      pump.handleEvent({
        runId: 'r-ooo',
        kind: 'tool-call-start',
        payload: JSON.stringify({ toolCallId: 'tc-0', toolName: 'tasks.list' }),
        at: NOW,
        stepIndex: 0,
      });
      pump.handleEvent({
        runId: 'r-ooo',
        kind: 'status',
        payload: '正在进入第 1 步…',
        at: NOW,
        stepIndex: 1,
      });
      pump.handleEvent({
        runId: 'r-ooo',
        kind: 'reasoning-delta',
        payload: '第 1 步思考',
        at: NOW,
        stepIndex: 1,
      });

      // 第 0 步工具结果与思考补充晚于第 1 步到达 -> 合并进第 0 步而不覆盖第 1 步状态
      pump.handleEvent({
        runId: 'r-ooo',
        kind: 'reasoning-delta',
        payload: '第 0 步补充思考',
        at: NOW,
        stepIndex: 0,
      });
      pump.handleEvent({
        runId: 'r-ooo',
        kind: 'tool-call-result',
        payload: JSON.stringify({
          toolCallId: 'tc-0',
          toolName: 'tasks.list',
          status: 'succeeded',
          summary: '读取了 3 条任务',
        }),
        at: NOW,
        stepIndex: 0,
      });

      const snap = pump.getSnapshot();
      expect(snap.statusText).toBe('正在进入第 1 步…');
      const step0Tools = snap.blocks.find(
        (b) => b.kind === 'tool-call' && b.step === 0,
      );
      expect(step0Tools).toMatchObject({
        kind: 'tool-call',
        step: 0,
        toolCalls: [
          expect.objectContaining({
            id: 'tc-0',
            status: 'succeeded',
            resultSummary: '读取了 3 条任务',
          }),
        ],
      });
      const step0Thinking = snap.blocks.find(
        (b) => b.kind === 'thinking' && b.step === 0,
      );
      expect(step0Thinking).toMatchObject({
        kind: 'thinking',
        step: 0,
        text: '第 0 步补充思考',
      });
      pump.clearTimer();
    });

    it('coerces non-string replace-final-reply payloads and flushes retained prior-step reasoning on step-scoped reset', () => {
      const flushed: { snapshot: ReturnType<ReturnType<typeof createStreamDeltaPump>['getSnapshot']> | null } = {
        snapshot: null,
      };
      const pump = createStreamDeltaPump({
        shouldIgnore: () => false,
        onFlush: (snapshot) => {
          flushed.snapshot = snapshot;
        },
      });

      const longReasoning = '前序步骤思考'.repeat(40);
      pump.handleEvent({
        runId: 'r-step-reset',
        kind: 'reasoning-delta',
        payload: longReasoning,
        at: NOW,
        stepIndex: 0,
      });
      pump.handleEvent({
        runId: 'r-step-reset',
        kind: 'reset',
        payload: '',
        at: NOW,
        stepIndex: 1,
      });
      expect(flushed.snapshot?.thinking).toBe(longReasoning);

      expect(() => {
        pump.handleEvent({
          runId: 'r-step-reset',
          kind: 'replace-final-reply',
          payload: null as unknown as string,
          at: NOW,
          stepIndex: 1,
        });
      }).not.toThrow();
      expect(flushed.snapshot?.text).toBe('');
      pump.clearTimer();
    });
  });

  it('ignores clearContext completion if session switched via hydrate mid-flight', async () => {
    let releaseClear: () => void = () => {};
    const clearGate = new Promise<void>((resolve) => {
      releaseClear = resolve;
    });
    const sessionA = { ...session, id: 'session-clear-a' };
    const sessionB = { ...session, id: 'session-clear-b', title: '新会话B' };
    const msgA = {
      id: 'msg-a1',
      sessionId: sessionA.id,
      role: 'user' as const,
      createdAt: NOW,
      status: 'complete' as const,
      text: '会话A消息',
      blocks: [{ kind: 'text' as const, text: '会话A消息' }],
    };
    const msgB = {
      id: 'msg-b1',
      sessionId: sessionB.id,
      role: 'user' as const,
      createdAt: NOW,
      status: 'complete' as const,
      text: '会话B消息',
      blocks: [{ kind: 'text' as const, text: '会话B消息' }],
    };
    const { result } = renderHook(() => useAIChatController({
      initialSession: sessionA,
      initialMessages: [msgA],
      runtimeSettings,
      toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      streamingEnabled: false,
      onSendMessage: vi.fn(),
      onClearContext: vi.fn(async () => {
        await clearGate;
      }),
    }));

    let clearPromise: Promise<void> | null = null;
    act(() => {
      clearPromise = result.current.clearContext();
    });

    act(() => {
      result.current.hydrate({ session: sessionB, messages: [msgB], executions: [] });
    });

    await act(async () => {
      releaseClear();
      await clearPromise;
    });

    expect(result.current.activeSession?.id).toBe(sessionB.id);
    expect(result.current.messages[0]?.contextExcluded).not.toBe(true);
  });
});
