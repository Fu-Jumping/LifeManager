import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyAIAssistantParsePayload } from '../../shared/ai/schemas';
import { aiClientService } from '../../services/aiClient';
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

    it('占位消息与正式 assistant 消息共用同一 id：in-flight 与完成后该 id 只出现一次且状态从 streaming 变 complete', async () => {
      let sharedId = '';
      let releaseTurn: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      const { result } = renderHook(() => useAIChatController({
        initialSession: session,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        streamingEnabled: true,
        onSendMessage: vi.fn(async (_text: string, stream?: { runId: string; assistantMessageId: string; onDelta: (event: { kind: string; payload: string }) => void }) => {
          sharedId = stream?.assistantMessageId ?? '';
          await gate;
          return {
            userMessage: {
              id: 'user-same-id',
              sessionId: session.id,
              role: 'user',
              createdAt: NOW,
              status: 'complete',
              text: '问题',
              blocks: [{ kind: 'text', text: '问题' }],
            },
            // 正式 assistant 消息 id 与占位一致（编排器 assistantMessageId 预指定语义）。
            assistantMessage: {
              id: sharedId,
              sessionId: session.id,
              role: 'assistant',
              createdAt: NOW,
              status: 'complete',
              text: '正式回复',
              blocks: [{ kind: 'text', text: '正式回复' }],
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

    it('reset 事件清空已累积的正文与思考（保留过程状态）并立即上屏空态', async () => {
      let capturedStream: { runId: string; onDelta: (event: { kind: string; payload: string }) => void } | undefined;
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
          capturedStream = stream;
          await gate;
          return {
            userMessage: {
              id: 'user-reset',
              sessionId: session.id,
              role: 'user',
              createdAt: NOW,
              status: 'complete',
              text: '问题',
              blocks: [{ kind: 'text', text: '问题' }],
            },
            assistantMessage: {
              id: 'assistant-reset',
              sessionId: session.id,
              role: 'assistant',
              createdAt: NOW,
              status: 'complete',
              text: '重试后的回复',
              blocks: [{ kind: 'text', text: '重试后的回复' }],
            },
          };
        }),
      }));

      let turnPromise: Promise<void> | null = null;
      act(() => {
        turnPromise = result.current.sendMessage('问题').then(() => undefined);
      });

      // 先积累正文/思考/状态并等节流 flush 落地。
      act(() => {
        capturedStream?.onDelta({ kind: 'status', payload: '正在检索本地记录…' } as never);
        capturedStream?.onDelta({ kind: 'text-delta', payload: '半截正文' } as never);
        capturedStream?.onDelta({ kind: 'reasoning-delta', payload: '思考片段' } as never);
      });
      await flushTimers();

      const streaming = result.current.messages.find((item) => item.status === 'streaming');
      expect(streaming?.text).toBe('半截正文');
      expect(streaming?.blocks.find((block) => block.kind === 'thinking')?.text).toBe('思考片段');
      expect(streaming?.streamStatus).toBe('正在检索本地记录…');

      // 主进程重试前重置：正文与思考清空，statusText 保留；控制器侧立即 flush 上屏空态。
      act(() => {
        capturedStream?.onDelta({ kind: 'reset', payload: '' } as never);
      });
      const resetStreaming = result.current.messages.find((item) => item.status === 'streaming');
      expect(resetStreaming?.text).toBe('');
      expect(resetStreaming?.blocks.find((block) => block.kind === 'thinking')).toBeUndefined();
      expect(resetStreaming?.streamStatus).toBe('正在检索本地记录…');

      await act(async () => {
        releaseTurn?.();
        await turnPromise;
      });
      // 收口后流内只剩正式消息。
      expect(result.current.messages.map((item) => item.id)).toEqual(['user-reset', 'assistant-reset']);
    });

    it('status 事件把过程状态写入占位消息 streamStatus，正式消息不携带', async () => {
      let capturedStream: { runId: string; onDelta: (event: { kind: string; payload: string }) => void } | undefined;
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
          capturedStream = stream;
          await gate;
          return {
            userMessage: {
              id: 'user-status',
              sessionId: session.id,
              role: 'user',
              createdAt: NOW,
              status: 'complete',
              text: '问题',
              blocks: [{ kind: 'text', text: '问题' }],
            },
            assistantMessage: {
              id: 'assistant-status',
              sessionId: session.id,
              role: 'assistant',
              createdAt: NOW,
              status: 'complete',
              text: '回复',
              blocks: [{ kind: 'text', text: '回复' }],
            },
          };
        }),
      }));

      let turnPromise: Promise<void> | null = null;
      act(() => {
        turnPromise = result.current.sendMessage('问题').then(() => undefined);
      });

      act(() => {
        capturedStream?.onDelta({ kind: 'status', payload: '正在整理你的请求…' } as never);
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

    it('思考增量超过 20000 字符软上限后停止追加（终态由编排器 8000 截断收口）', async () => {
      let capturedStream: { runId: string; onDelta: (event: { kind: string; payload: string }) => void } | undefined;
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
          capturedStream = stream;
          await gate;
          return {
            userMessage: {
              id: 'user-cap',
              sessionId: session.id,
              role: 'user',
              createdAt: NOW,
              status: 'complete',
              text: '问题',
              blocks: [{ kind: 'text', text: '问题' }],
            },
            assistantMessage: {
              id: 'assistant-cap',
              sessionId: session.id,
              role: 'assistant',
              createdAt: NOW,
              status: 'complete',
              text: '回复',
              blocks: [{ kind: 'text', text: '回复' }],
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
        capturedStream?.onDelta({ kind: 'reasoning-delta', payload: '思'.repeat(25000) } as never);
        capturedStream?.onDelta({ kind: 'reasoning-delta', payload: '新增思考' } as never);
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

describe('useAIChatController 会话级候选池（P4-S2）', () => {
  const candidatePayload = {
    ...createEmptyAIAssistantParsePayload(),
    tasks: [{ title: '组会', planDate: '2026-05-26', startTime: '09:00', isDailyPlan: false }],
  };

  const buildTurnResult = (payload: typeof candidatePayload) => ({
    userMessage: {
      id: 'user-turn',
      sessionId: session.id,
      role: 'user' as const,
      createdAt: NOW,
      text: '帮我记个组会',
      status: 'complete' as const,
      blocks: [{ kind: 'text' as const, text: '帮我记个组会' }],
    },
    assistantMessage: {
      id: 'assistant-turn',
      sessionId: session.id,
      role: 'assistant' as const,
      createdAt: NOW,
      status: 'complete' as const,
      blocks: [{ kind: 'candidate-set' as const, payload }],
    },
  });

  const renderPoolController = (
    overrides: Partial<Parameters<typeof useAIChatController>[0]> = {},
  ) => renderHook(() => useAIChatController({
    initialSession: session,
    runtimeSettings,
    toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
    ...overrides,
  }));

  it('每轮 capture 候选入池；同类型同摘要去重；不同候选累加', async () => {
    const onSendMessage = vi.fn(async () => buildTurnResult(candidatePayload));
    const { result } = renderPoolController({ onSendMessage });

    expect(result.current.pendingCandidates).toEqual([]);

    await act(async () => result.current.sendMessage('帮我记个组会'));
    expect(result.current.pendingCandidates).toHaveLength(1);
    expect(result.current.pendingCandidates[0]).toMatchObject({ kind: 'tasks', index: 0 });
    expect(result.current.pendingCandidates[0].summary).toContain('组会');

    // 同候选再来一轮：去重不加。
    await act(async () => result.current.sendMessage('帮我记个组会'));
    expect(result.current.pendingCandidates).toHaveLength(1);

    // 不同候选：累加（保留最近 10 条语义见 mergePendingCandidateRefs 单测）。
    const nextPayload = {
      ...createEmptyAIAssistantParsePayload(),
      tasks: [{ title: '交作业', isDailyPlan: false }],
    };
    (onSendMessage as ReturnType<typeof vi.fn>).mockResolvedValue(buildTurnResult(nextPayload));
    await act(async () => result.current.sendMessage('帮我记个交作业'));
    expect(result.current.pendingCandidates).toHaveLength(2);
  });

  it('清空上下文清空候选池；切会话 hydrate 恢复该会话快照', async () => {
    const onSendMessage = vi.fn(async () => buildTurnResult(candidatePayload));
    const { result } = renderPoolController({ onSendMessage });

    await act(async () => result.current.sendMessage('帮我记个组会'));
    expect(result.current.pendingCandidates).toHaveLength(1);

    await act(async () => result.current.clearContext());
    expect(result.current.pendingCandidates).toEqual([]);

    // 切会话：恢复目标会话快照。
    const otherSession: AIChatSession = {
      ...session,
      id: 'session-2',
      lastPendingCandidates: [{
        kind: 'tasks',
        index: 0,
        payload: { title: '快照候选', isDailyPlan: false },
        summary: '新建任务「快照候选」',
        createdAt: NOW,
      }],
    };
    act(() => result.current.hydrate({ session: otherSession }));
    expect(result.current.pendingCandidates).toHaveLength(1);
    expect(result.current.pendingCandidates[0].summary).toContain('快照候选');

    // 旧数据（无快照字段）缺省空池。
    act(() => result.current.hydrate({ session }));
    expect(result.current.pendingCandidates).toEqual([]);
  });

  it('removePendingCandidates 按谓词移除（S5 确认后移除的控制器半边）', async () => {
    const onSendMessage = vi.fn(async () => buildTurnResult(candidatePayload));
    const { result } = renderPoolController({ onSendMessage });

    await act(async () => result.current.sendMessage('帮我记个组会'));
    expect(result.current.pendingCandidates).toHaveLength(1);

    act(() => result.current.removePendingCandidates((ref) => {
      const payload = ref.payload as { title?: string };
      return ref.kind === 'tasks' && payload.title === '组会';
    }));
    expect(result.current.pendingCandidates).toEqual([]);
  });

  describe('cancelTurn 中断与竞态收口（M1）', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('case (a): 流式有未 flush 的局部正文时立即定格正文、附加停顿提醒并忽略晚到返回与提案', async () => {
      const cancelRunSpy = vi.spyOn(aiClientService, 'cancelRun').mockResolvedValue(true);
      const onCancelTurn = vi.fn(async () => undefined);
      let releaseTurn: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      let capturedStream: {
        runId: string;
        assistantMessageId: string;
        isCancelled: () => boolean;
        onDelta?: (event: { kind: string; payload: string }) => void;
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
            proposals: [proposal],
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

      // 放行晚到结果，并等待节流周期，确保消息、提案与执行记录都不被覆盖。
      releaseTurn?.();
      await act(async () => {
        await sendPromise;
        await new Promise((resolve) => setTimeout(resolve, 140));
      });

      expect(result.current.messages).toHaveLength(2);
      expect(result.current.messages[1]?.text).toBe('已输出一半的正文');
      expect(result.current.proposals).toEqual([]);
      expect(result.current.executions).toEqual([]);
    });

    it('case (b): 尚未输出正文时保留用户消息并显示固定提示，同时保留忙碌期预输入草稿且忽略晚到报错', async () => {
      const cancelRunSpy = vi.spyOn(aiClientService, 'cancelRun').mockResolvedValue(true);
      const onCancelTurn = vi.fn(async () => undefined);
      let rejectTurn: ((error: Error) => void) | null = null;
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
      let releaseRun1: (() => void) | null = null;
      let releaseRun2: (() => void) | null = null;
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
              proposals: [],
              executions: [],
            };
          }
          await new Promise<void>((resolve) => {
            releaseRun2 = resolve;
          });
          return {
            userMessage: { ...message, id: 'u2', role: 'user' as const, text },
            assistantMessage: { ...message, id: 'a2', text: '轮次2成功' },
            proposals: [],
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
  });

  describe('lastRouteId 运行态生命周期与取消竞态保护（第 4 批 M5）', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('初始化与 hydrate 按 session.lastRouteId ?? null 恢复，回合完成同步更新，clearContext 归零', async () => {
      const initialAdviceSession: AIChatSession = {
        ...session,
        lastRouteId: 'advice',
      };
      const onSendMessage = vi.fn(async () => ({
        userMessage: {
          ...message,
          id: 'u-write',
          role: 'user' as const,
          text: '写一封请假条',
          blocks: [{ kind: 'text' as const, text: '写一封请假条' }],
        },
        assistantMessage: {
          ...message,
          id: 'a-write',
          text: '请假条正文',
          blocks: [{ kind: 'text' as const, text: '请假条正文' }],
        },
        routeId: 'writing' as const,
      }));
      const onClearContext = vi.fn(async () => undefined);

      const { result } = renderHook(() => useAIChatController({
        initialSession: initialAdviceSession,
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        onSendMessage,
        onClearContext,
      }));

      expect(result.current.lastRouteId).toBe('advice');

      await act(async () => result.current.sendMessage('写一封请假条'));
      expect(result.current.lastRouteId).toBe('writing');

      await act(async () => result.current.clearContext());
      expect(onClearContext).toHaveBeenCalledTimes(1);
      expect(result.current.lastRouteId).toBeNull();

      // 切到带历史路由的会话：恢复；切到无 lastRouteId 的新建会话：归零。
      act(() => result.current.hydrate({
        session: {
          ...session,
          id: 'session-emotion',
          lastRouteId: 'emotional-support',
        },
      }));
      expect(result.current.lastRouteId).toBe('emotional-support');

      act(() => result.current.hydrate({
        session: {
          ...session,
          id: 'session-new',
        },
      }));
      expect(result.current.lastRouteId).toBeNull();
    });

    it('手动取消或 result.cancelled 为真时绝不覆盖控制器 lastRouteId', async () => {
      vi.spyOn(aiClientService, 'cancelRun').mockResolvedValue(true);
      let releaseTurn: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      const onSendMessage = vi.fn(async () => {
        await gate;
        return {
          userMessage: {
            ...message,
            id: 'u-late',
            role: 'user' as const,
            text: '生成反思信',
            blocks: [{ kind: 'text' as const, text: '生成反思信' }],
          },
          assistantMessage: {
            ...message,
            id: 'a-late',
            text: '晚到结果',
            blocks: [{ kind: 'text' as const, text: '晚到结果' }],
          },
          routeId: 'weekly-reflection' as const,
        };
      });

      const { result } = renderHook(() => useAIChatController({
        initialSession: { ...session, lastRouteId: 'advice' },
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        onSendMessage,
      }));

      expect(result.current.lastRouteId).toBe('advice');

      let p!: Promise<void>;
      act(() => {
        p = result.current.sendMessage('生成反思信');
      });
      await waitFor(() => expect(result.current.chatBusy).toBe(true));

      act(() => {
        result.current.cancelTurn();
      });

      releaseTurn?.();
      await act(async () => {
        await p;
      });

      expect(result.current.lastRouteId).toBe('advice');
    });

    it('blocks clearContext while a turn is in flight (AI-09)', async () => {
      let releaseTurn: (() => void) | null = null;
      const onClearContext = vi.fn(async () => undefined);
      const { result } = renderHook(() => useAIChatController({
        initialSession: { ...session, lastRouteId: 'advice' },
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
      expect(result.current.lastRouteId).toBe('advice');

      releaseTurn?.();
      await act(async () => {
        await pendingSend;
      });
    });

    it('preserves user bubble and normalizes empty assistant cancelled turn (AI-06)', async () => {
      const { result } = renderHook(() => useAIChatController({
        initialSession: { ...session, lastRouteId: 'advice' },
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
      expect(result.current.lastRouteId).toBe('advice');
    });

    it('drops same-frame duplicate sendMessage calls synchronously (A-01)', async () => {
      let releaseTurn: (() => void) | null = null;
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

    it('preserves concurrent patchProposal and upsertExecution updates without stale overwrite (A-02)', () => {
      const p1 = {
        id: 'prop-1',
        sessionId: session.id,
        messageId: 'm-1',
        title: '提案 1',
        summary: '摘要 1',
        riskLevel: 'low' as const,
        executionMode: 'confirm' as const,
        status: 'pending' as const,
        commandName: 'tasks.create',
        payload: {},
        createdAt: NOW,
      };
      const p2 = { ...p1, id: 'prop-2', title: '提案 2' };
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
        initialProposals: [p1, p2],
        initialExecutions: [],
        runtimeSettings,
        toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
        onSendMessage: vi.fn(async () => undefined),
      }));

      act(() => {
        result.current.patchProposal('prop-1', (item) => ({ ...item, status: 'executed' }));
        result.current.patchProposal('prop-2', (item) => ({ ...item, status: 'rejected' }));
        result.current.upsertExecution(e1);
        result.current.upsertExecution(e2);
      });

      expect(result.current.proposals.find((item) => item.id === 'prop-1')?.status).toBe('executed');
      expect(result.current.proposals.find((item) => item.id === 'prop-2')?.status).toBe('rejected');
      expect(result.current.executions.map((item) => item.id)).toEqual(['exec-1', 'exec-2']);

      act(() => {
        result.current.upsertExecution({ ...e1, undoAvailable: false, undoneAt: NOW });
      });

      expect(result.current.executions.find((item) => item.id === 'exec-1')?.undoneAt).toBe(NOW);
      expect(result.current.executions.find((item) => item.id === 'exec-2')?.resultSummary).toBe('已创建 2');
    });

    it('replace-final-reply immediately replaces streamed text, cancels pending throttle timer, and preserves thinking + statusText (RC-3)', async () => {
      let capturedStream: {
        runId: string;
        assistantMessageId: string;
        onDelta?: (event: { runId: string; kind: string; payload: string; at: string; stepIndex?: number }) => void;
      } | undefined;
      let releaseTurn: (() => void) | null = null;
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

      // 2) 立即发出 replace-final-reply：无需等待 100ms，马上替换正文并保留 thinking 与 streamStatus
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
      expect(streamingMsg?.streamStatus).toBe('正在整理最终回复…');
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
  });
});
