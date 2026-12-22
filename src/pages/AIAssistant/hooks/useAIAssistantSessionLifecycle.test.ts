import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { aiChatRepository } from '../../../repositories/aiChatRepository';
import type { AIProviderPreset } from '../../../shared/ai/providerTypes';
import type {
  AIAssistantDefaultToolState,
  AIChatMessage,
  AIChatSession,
  AIModelReasoningEffort,
  AIModelRuntimeSettings,
  AIReplyLength,
} from '../../../types/ai';
import {
  normalizeChatRuntimeSettings,
  resolveSessionEffectiveModel,
} from '../utils/aiAssistantPageHelpers';
import { useAIAssistantSessionLifecycle } from './useAIAssistantSessionLifecycle';

const NOW = '2026-12-22T09:00:00.000Z';

const DEFAULT_TOOLS: AIAssistantDefaultToolState = {
  localRecords: true,
  webSearch: false,
  knowledgeBase: false,
  mcp: false,
};

const makeSession = (overrides?: Partial<AIChatSession>): AIChatSession => ({
  id: 'session-1',
  title: '历史对话',
  source: 'ai-assistant',
  topicKey: 'source:ai-assistant',
  activeDate: '2026-12-22',
  runtimeSettings: {
    mode: 'standard',
    model: 'broken-old-model',
  },
  toolState: DEFAULT_TOOLS,
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
  ...overrides,
});

const makeMessage = (
  role: 'user' | 'assistant',
  status: AIChatMessage['status'],
  id: string,
  sessionId = 'session-1',
): AIChatMessage => ({
  id,
  sessionId,
  role,
  createdAt: NOW,
  text: role === 'user' ? '你好' : status === 'failed' ? '请求失败' : '正常回复',
  status,
  blocks: [{ kind: 'text', text: role === 'user' ? '你好' : '回复' }],
});

describe('resolveSessionEffectiveModel & normalizeChatRuntimeSettings (RC-3)', () => {
  it('preserves modelSource and providerPreset in normalizeChatRuntimeSettings', () => {
    const normalized = normalizeChatRuntimeSettings(
      {
        mode: 'standard',
        model: 'Qwen/Qwen3-8B',
        modelSource: 'session-override',
        providerPreset: 'siliconflow',
      },
      {
        mode: 'standard',
        model: 'deepseek-chat',
      },
    );
    expect(normalized.model).toBe('Qwen/Qwen3-8B');
    expect(normalized.modelSource).toBe('session-override');
    expect(normalized.providerPreset).toBe('siliconflow');
  });

  it('follows globalModel when session is null or modelSource is global', () => {
    expect(resolveSessionEffectiveModel({
      session: null,
      messages: [],
      globalModel: 'deepseek-chat',
      globalProviderPreset: 'deepseek',
    })).toEqual({ model: 'deepseek-chat', isExplicitOverride: false });

    expect(resolveSessionEffectiveModel({
      session: makeSession({
        runtimeSettings: {
          mode: 'standard',
          model: 'old-model',
          modelSource: 'global',
          providerPreset: 'deepseek',
        },
      }),
      messages: [makeMessage('assistant', 'complete', 'm1')],
      globalModel: 'deepseek-reasoner',
      globalProviderPreset: 'deepseek',
    })).toEqual({ model: 'deepseek-reasoner', isExplicitOverride: false });
  });

  it('un-sticks session model when providerPreset differs from globalProviderPreset', () => {
    expect(resolveSessionEffectiveModel({
      session: makeSession({
        runtimeSettings: {
          mode: 'standard',
          model: 'Qwen/Qwen3-8B',
          modelSource: 'session-override',
          providerPreset: 'siliconflow',
        },
      }),
      messages: [makeMessage('assistant', 'complete', 'm1')],
      globalModel: 'deepseek-chat',
      globalProviderPreset: 'deepseek',
    })).toEqual({ model: 'deepseek-chat', isExplicitOverride: false });
  });

  it('un-sticks failed or never-succeeded legacy sessions when globalModel changes', () => {
    // 末条助手消息失败（即便之前成功过或曾显式选过模型）
    expect(resolveSessionEffectiveModel({
      session: makeSession({
        runtimeSettings: {
          mode: 'standard',
          model: 'bad-model',
          modelSource: 'session-override',
          providerPreset: 'deepseek',
        },
      }),
      messages: [
        makeMessage('user', 'complete', 'u1'),
        makeMessage('assistant', 'complete', 'a1'),
        makeMessage('user', 'complete', 'u2'),
        makeMessage('assistant', 'failed', 'a2'),
      ],
      globalModel: 'deepseek-chat',
      globalProviderPreset: 'deepseek',
    })).toEqual({ model: 'deepseek-chat', isExplicitOverride: false });

    // 旧会话无 modelSource 且全无成功助手消息
    expect(resolveSessionEffectiveModel({
      session: makeSession({
        runtimeSettings: { mode: 'standard', model: 'legacy-broken' },
      }),
      messages: [makeMessage('user', 'complete', 'u1')],
      globalModel: 'deepseek-chat',
      globalProviderPreset: 'deepseek',
    })).toEqual({ model: 'deepseek-chat', isExplicitOverride: false });
  });

  it('keeps session model for explicit same-provider non-failed overrides and completed legacy sessions', () => {
    expect(resolveSessionEffectiveModel({
      session: makeSession({
        runtimeSettings: {
          mode: 'standard',
          model: 'Qwen/Qwen3-8B',
          modelSource: 'session-override',
          providerPreset: 'siliconflow',
        },
      }),
      messages: [],
      globalModel: 'deepseek-ai/DeepSeek-V3',
      globalProviderPreset: 'siliconflow',
    })).toEqual({ model: 'Qwen/Qwen3-8B', isExplicitOverride: true });

    expect(resolveSessionEffectiveModel({
      session: makeSession({
        runtimeSettings: { mode: 'standard', model: 'gpt-4o' },
      }),
      messages: [
        makeMessage('user', 'complete', 'u1'),
        makeMessage('assistant', 'complete', 'a1'),
      ],
      globalModel: 'gpt-4.1-mini',
      globalProviderPreset: 'openai',
    })).toEqual({ model: 'gpt-4o', isExplicitOverride: true });
  });
});

describe('useAIAssistantSessionLifecycle model un-stickiness (RC-3)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  const setupLifecycleHarness = (initialProps: {
    settingsLoaded: boolean;
    normalizedModel: string;
    providerPreset?: AIProviderPreset;
  }) => {
    const persistChatSessionPatch = vi.fn(async (patch: Partial<AIChatSession>) => ({
      ...makeSession(),
      ...patch,
    }));

    return renderHook(
      (props: {
        settingsLoaded: boolean;
        normalizedModel: string;
        providerPreset?: AIProviderPreset;
      }) => {
        const [chatModel, setChatModel] = useState('');
        const [reasoningEffort, setChatReasoningEffort] = useState<AIModelReasoningEffort>('default');
        const [replyLength, setChatReplyLength] = useState<AIReplyLength>('detailed');
        const [chatToolState, setChatToolState] = useState<AIAssistantDefaultToolState>(DEFAULT_TOOLS);
        const [activeChatSession, setActiveChatSession] = useState<AIChatSession | null>(null);
        const [chatSessions, setChatSessions] = useState<AIChatSession[]>([]);
        const [messages, setMessages] = useState<AIChatMessage[]>([]);
        const [controllerSession, setControllerSession] = useState<AIChatSession | null>(null);
        const [, setInput] = useState('');
        const [, setParseResult] = useState<null>(null);
        const [, setCandidateUiMeta] = useState({
          taskIds: [],
          taskUpdateIds: [],
          projectProgressIds: [],
          focusIds: [],
          dietIds: [],
          habitRecordIds: [],
          habitIds: [],
          memoryDraftIds: [],
          waterIntakeIds: [],
        });

        const chatRuntimeSettings: AIModelRuntimeSettings = {
          mode: 'standard',
          model: chatModel || props.normalizedModel || 'gpt-4.1-mini',
          reasoningEffort,
          replyLength,
        };

        const chatSession = activeChatSession ?? makeSession({ runtimeSettings: chatRuntimeSettings });

        const lifecycle = useAIAssistantSessionLifecycle({
          settingsLoaded: props.settingsLoaded,
          surfaceMode: 'workbench',
          providerPreset: props.providerPreset,
          normalizedModel: props.normalizedModel,
          defaultReplyLength: 'detailed',
          effectiveActiveDate: '2026-12-22',
          chatTopicKeys: ['source:ai-assistant'],
          chatTopicKey: 'source:ai-assistant',
          chatRuntimeSettings,
          chatToolState,
          chatModel,
          setChatModel,
          setChatReasoningEffort,
          setChatReplyLength,
          setChatToolState,
          setActiveChatSession,
          chatSession,
          setChatSessions,
          chatController: {
            activeSession: controllerSession,
            messages,
            chatBusy: false,
            hydrate: (input) => {
              if ('session' in input) {
                setControllerSession(input.session ?? null);
              }
              if (input.messages) {
                setMessages(input.messages);
              }
            },
            setComposerText: () => undefined,
          },
          persistChatSessionPatch,
          applyChatClarifications: () => undefined,
          setPersistedChatExecutions: () => undefined,
          setInput,
          setParseResult: setParseResult as never,
          setCandidateUiMeta,
        });

        return {
          lifecycle,
          chatModel,
          activeChatSession,
          chatSessions,
          messages,
          setMessages,
          persistChatSessionPatch,
        };
      },
      { initialProps },
    );
  };

  it('auto-switches a failed historical session to the new global model on cold boot (async settings load)', async () => {
    const failedSession = makeSession({
      id: 'session-failed',
      runtimeSettings: { mode: 'standard', model: 'invalid-old-model' },
    });
    const failedMessages = [
      makeMessage('user', 'complete', 'u1', 'session-failed'),
      makeMessage('assistant', 'failed', 'a1', 'session-failed'),
    ];

    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([failedSession]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue(failedMessages);
    vi.spyOn(aiChatRepository, 'readProposals').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);

    // 模拟冷重启：先空设置水合失败历史会话，随后异步设置载入新全局模型
    const { result, rerender } = setupLifecycleHarness({
      settingsLoaded: false,
      normalizedModel: '',
      providerPreset: undefined,
    });

    await waitFor(() => {
      expect(result.current.activeChatSession?.id).toBe('session-failed');
    });

    rerender({
      settingsLoaded: true,
      normalizedModel: 'deepseek-chat',
      providerPreset: 'deepseek',
    });

    await waitFor(() => {
      expect(result.current.chatModel).toBe('deepseek-chat');
    });
    expect(result.current.activeChatSession?.runtimeSettings?.model).toBe('deepseek-chat');
    expect(result.current.activeChatSession?.runtimeSettings?.modelSource).toBe('global');
  });

  it('auto-switches when selecting a failed conversation, un-sticks in-place on global settings change, and preserves manual override', async () => {
    const healthySession = makeSession({
      id: 'session-ok',
      runtimeSettings: {
        mode: 'standard',
        model: 'Qwen/Qwen3-8B',
        modelSource: 'session-override',
        providerPreset: 'siliconflow',
      },
    });
    const failedSession = makeSession({
      id: 'session-fail-2',
      runtimeSettings: {
        mode: 'standard',
        model: 'broken-model-2',
        providerPreset: 'siliconflow',
      },
    });

    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([healthySession, failedSession]);
    vi.spyOn(aiChatRepository, 'readMessages').mockImplementation(async (sessionId: string) => (
      sessionId === 'session-fail-2'
        ? [
            makeMessage('user', 'complete', 'u-f', 'session-fail-2'),
            makeMessage('assistant', 'failed', 'a-f', 'session-fail-2'),
          ]
        : [
            makeMessage('user', 'complete', 'u-ok', 'session-ok'),
            makeMessage('assistant', 'complete', 'a-ok', 'session-ok'),
          ]
    ));
    vi.spyOn(aiChatRepository, 'readProposals').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);

    const { result, rerender } = setupLifecycleHarness({
      settingsLoaded: true,
      normalizedModel: 'deepseek-ai/DeepSeek-V3',
      providerPreset: 'siliconflow',
    });

    // 1) 同服务商显式覆盖且成功的会话保留原模型
    await waitFor(() => {
      expect(result.current.chatModel).toBe('Qwen/Qwen3-8B');
    });

    // 2) 手动下拉切换模型写入 modelSource: 'session-override' 和 providerPreset，同服务商修改全局默认模型时不覆盖
    act(() => {
      result.current.lifecycle.handleChatModelChange('THUDM/GLM-4-9B');
    });
    expect(result.current.chatModel).toBe('THUDM/GLM-4-9B');
    expect(result.current.persistChatSessionPatch).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeSettings: expect.objectContaining({
          model: 'THUDM/GLM-4-9B',
          modelSource: 'session-override',
          providerPreset: 'siliconflow',
        }),
      }),
    );

    rerender({
      settingsLoaded: true,
      normalizedModel: 'deepseek-ai/DeepSeek-R1',
      providerPreset: 'siliconflow',
    });
    expect(result.current.chatModel).toBe('THUDM/GLM-4-9B');

    // 3) 切换到历史失败会话 -> 自动切换为当前全局模型
    await act(async () => {
      await result.current.lifecycle.handleSelectConversation(failedSession);
    });
    expect(result.current.chatModel).toBe('deepseek-ai/DeepSeek-R1');

    // 4) 原地修改全局设置：在失败会话中修改全局模型，即使此前手动选过模型也立即解粘滞同步
    act(() => {
      result.current.lifecycle.handleChatModelChange('still-bad-model');
    });
    expect(result.current.chatModel).toBe('still-bad-model');

    rerender({
      settingsLoaded: true,
      normalizedModel: 'deepseek-ai/DeepSeek-V4',
      providerPreset: 'siliconflow',
    });
    await waitFor(() => {
      expect(result.current.chatModel).toBe('deepseek-ai/DeepSeek-V4');
    });

    // 5) 跨服务商切换：即使在健康会话里手动选了旧服务商模型，切到新服务商立即解粘滞
    await act(async () => {
      await result.current.lifecycle.handleSelectConversation(healthySession);
    });
    expect(result.current.chatModel).toBe('Qwen/Qwen3-8B');

    rerender({
      settingsLoaded: true,
      normalizedModel: 'deepseek-chat',
      providerPreset: 'deepseek',
    });
    await waitFor(() => {
      expect(result.current.chatModel).toBe('deepseek-chat');
    });
  });
});
