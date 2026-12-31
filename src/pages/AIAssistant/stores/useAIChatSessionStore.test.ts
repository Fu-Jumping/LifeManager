import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aiChatRepository } from '../../../repositories/aiChatRepository';
import {
  AI_ASSISTANT_DRAFT_STORAGE_KEY,
  readLocalAIAssistantDraft,
} from '../../../services/aiAssistantDraftStorage';
import type { AIProviderPreset } from '../../../shared/ai/providerTypes';
import type {
  AIAssistantDefaultToolState,
  AIAssistantEntryContext,
  AIChatMessage,
  AIChatSession,
} from '../../../types/ai';
import {
  normalizeChatRuntimeSettings,
  resolveSessionEffectiveModel,
} from '../utils/aiAssistantPageHelpers';
import {
  useAIChatSessionStore,
  type SessionStoreBridgeCallbacks,
} from './useAIChatSessionStore';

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

describe('useAIChatSessionStore (Stage 3 Store 1)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  const setupStoreHarness = (
    initialProps: {
      settingsLoaded: boolean;
      normalizedModel: string;
      providerPreset?: AIProviderPreset;
    },
    bridgeCallbacks?: Partial<SessionStoreBridgeCallbacks>,
  ) => {
    const callbacksRef: { current: SessionStoreBridgeCallbacks | null } = {
      current: {
        isTurnBusy: () => false,
        setPendingRuns: vi.fn(),
        resetTransientState: vi.fn(),
        cleanupIncognitoPendingRuns: vi.fn(),
        ...bridgeCallbacks,
      },
    };

    const hook = renderHook(
      (props: {
        settingsLoaded: boolean;
        normalizedModel: string;
        providerPreset?: AIProviderPreset;
      }) => useAIChatSessionStore({
        settingsLoaded: props.settingsLoaded,
        surfaceMode: 'workbench',
        isSurfaceActive: true,
        entryContext: null,
        providerPreset: props.providerPreset ?? 'deepseek',
        normalizedModel: props.normalizedModel,
        streamingEnabled: false,
        defaultReplyLength: 'detailed',
        dayStartHour: 0,
        logicalToday: '2026-12-22',
        defaultInspectorOpen: false,
        bridgeCallbacksRef: callbacksRef,
      }),
      { initialProps },
    );

    return { hook, callbacksRef };
  };

  it('un-sticks a persisted failed session when settings load with a new global model (RC-3)', async () => {
    const failedSession = makeSession({
      runtimeSettings: {
        mode: 'standard',
        model: 'Qwen/Qwen3-8B',
        modelSource: 'session-override',
        providerPreset: 'siliconflow',
      },
    });
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([failedSession]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([
      makeMessage('user', 'complete', 'u1'),
      makeMessage('assistant', 'failed', 'a1'),
    ]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'saveSession').mockResolvedValue([]);

    const { hook } = setupStoreHarness({
      settingsLoaded: false,
      normalizedModel: '',
      providerPreset: 'openai',
    });

    await waitFor(() => {
      expect(hook.result.current.messages).toHaveLength(2);
    });

    hook.rerender({
      settingsLoaded: true,
      normalizedModel: 'deepseek-chat',
      providerPreset: 'deepseek',
    });

    await waitFor(() => {
      expect(hook.result.current.activeChatModel).toBe('deepseek-chat');
    });
    expect(hook.result.current.activeSession?.runtimeSettings?.model).toBe('deepseek-chat');
    expect(hook.result.current.activeSession?.runtimeSettings?.modelSource).toBe('global');
  });

  it('keeps explicit same-provider model selection and persists modelSource: session-override (RC-3)', async () => {
    const cleanSession = makeSession({
      runtimeSettings: {
        mode: 'standard',
        model: 'deepseek-chat',
        modelSource: 'global',
        providerPreset: 'deepseek',
      },
    });
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([cleanSession]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([
      makeMessage('user', 'complete', 'u1'),
      makeMessage('assistant', 'complete', 'a1'),
    ]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);
    const saveSessionSpy = vi.spyOn(aiChatRepository, 'saveSession').mockResolvedValue([]);

    const { hook } = setupStoreHarness({
      settingsLoaded: true,
      normalizedModel: 'deepseek-chat',
      providerPreset: 'deepseek',
    });

    await waitFor(() => {
      expect(hook.result.current.activeChatModel).toBe('deepseek-chat');
    });

    act(() => {
      hook.result.current.handleChatModelChange('deepseek-reasoner');
    });

    expect(hook.result.current.activeChatModel).toBe('deepseek-reasoner');
    expect(saveSessionSpy).toHaveBeenCalledWith(expect.objectContaining({
      runtimeSettings: expect.objectContaining({
        model: 'deepseek-reasoner',
        modelSource: 'session-override',
        providerPreset: 'deepseek',
      }),
    }));
  });

  it('preserves user normal local draft intact across incognito enter/exit and cleans up incognito pending runs on exit and unmount', async () => {
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);
    const cleanupIncognitoPendingRuns = vi.fn();

    const { hook } = setupStoreHarness(
      {
        settingsLoaded: true,
        normalizedModel: 'deepseek-chat',
        providerPreset: 'deepseek',
      },
      { cleanupIncognitoPendingRuns },
    );

    // 1. 正常模式下写入未发送草稿（单一输入文本真源同步落盘）
    act(() => {
      hook.result.current.setComposerText('正常模式未发送草稿');
    });
    expect(readLocalAIAssistantDraft('source:ai-assistant')?.chatComposerText).toBe('正常模式未发送草稿');

    // 2. 进入无痕模式：不破坏 localStorage 里的正常草稿，输入无痕文本也不写盘
    act(() => {
      hook.result.current.handleToggleIncognito();
    });
    expect(hook.result.current.incognito).toBe(true);
    expect(hook.result.current.composerText).toBe('');
    expect(readLocalAIAssistantDraft('source:ai-assistant')?.chatComposerText).toBe('正常模式未发送草稿');

    act(() => {
      hook.result.current.setComposerText('无痕模式敏感输入');
    });
    expect(readLocalAIAssistantDraft('source:ai-assistant')?.chatComposerText).toBe('正常模式未发送草稿');

    // 3. 退出无痕模式：自动调用 cleanupIncognitoPendingRuns，并无损恢复正常本地草稿
    act(() => {
      hook.result.current.handleToggleIncognito();
    });
    expect(hook.result.current.incognito).toBe(false);
    expect(cleanupIncognitoPendingRuns).toHaveBeenCalledTimes(1);
    expect(hook.result.current.composerText).toBe('正常模式未发送草稿');
    expect(window.localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toContain('正常模式未发送草稿');

    // 4. 再次进入无痕并直接卸载：卸载清理自动触发 cleanupIncognitoPendingRuns
    act(() => {
      hook.result.current.handleToggleIncognito();
    });
    hook.unmount();
    expect(cleanupIncognitoPendingRuns).toHaveBeenCalledTimes(2);
  });

  it('saves and restores drafts across entryContext changes and session switches without wiping (T14-02)', async () => {
    const taskTopicKey = 'source:task-manager|activeView:table|activeDate:2026-12-25';
    const sessionA = makeSession({ id: 'sess-draft-a', title: '会话A', topicKey: taskTopicKey });
    const sessionB = makeSession({ id: 'sess-draft-b', title: '会话B', topicKey: taskTopicKey });
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([sessionA, sessionB]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);

    let currentEntry = {
      source: 'task-manager',
      currentPage: 'task-manager',
      sourceLabel: '任务管理',
      description: '从任务管理进入',
      activeDate: '2026-12-25',
      sourceState: {
        activeView: 'table',
        activeDate: '2026-12-25',
      },
      requestId: 'req-tasks',
    } as AIAssistantEntryContext | null;

    const { result, rerender } = renderHook(
      ({ entryContext }: { entryContext: AIAssistantEntryContext | null }) => useAIChatSessionStore({
        settingsLoaded: true,
        surfaceMode: 'workbench',
        isSurfaceActive: true,
        entryContext,
        providerPreset: 'deepseek',
        normalizedModel: 'deepseek-chat',
        streamingEnabled: false,
        defaultReplyLength: 'detailed',
        dayStartHour: 0,
        logicalToday: '2026-12-25',
      }),
      { initialProps: { entryContext: currentEntry } },
    );

    await waitFor(() => {
      expect(result.current.activeSession?.id).toBe('sess-draft-a');
    });

    // 在上下文 A / 会话 A 写入草稿
    act(() => {
      result.current.setComposerText('任务页会话A草稿');
    });

    // 切换到会话 B 写新草稿，再切回会话 A 恢复原草稿
    await act(async () => {
      await result.current.handleSelectConversation(sessionB);
    });
    expect(result.current.composerText).toBe('');
    act(() => {
      result.current.setComposerText('任务页会话B草稿');
    });
    await act(async () => {
      await result.current.handleSelectConversation(sessionA);
    });
    expect(result.current.composerText).toBe('任务页会话A草稿');

    // 切换到另一入口上下文再切回原入口上下文，草稿应保留并自动恢复
    currentEntry = {
      source: 'calendar',
      currentPage: 'calendar',
      sourceLabel: '日历',
      description: '从日历进入',
      activeDate: '2026-12-25',
      sourceState: {
        viewedDate: '2026-12-25',
      },
      requestId: 'req-notes',
    };
    rerender({ entryContext: currentEntry });
    await waitFor(() => {
      expect(result.current.composerText).toBe('');
    });

    currentEntry = {
      source: 'task-manager',
      currentPage: 'task-manager',
      sourceLabel: '任务管理',
      description: '从任务管理进入',
      activeDate: '2026-12-25',
      sourceState: {
        activeView: 'table',
        activeDate: '2026-12-25',
      },
      requestId: 'req-tasks-back',
    };
    rerender({ entryContext: currentEntry });
    await waitFor(() => {
      expect(result.current.composerText).toBe('任务页会话A草稿');
    });
  });

  it('queues pending hydration when skipped due to isTurnBusy and hydrates cleanly after onTurnSettled (T14-02)', async () => {
    const persisted = makeSession({ id: 'sess-deferred', title: '延迟水合会话' });
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([persisted]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);

    let busy = true;
    const bridgeRef = {
      current: {
        isTurnBusy: () => busy,
        setPendingRuns: vi.fn(),
        resetTransientState: vi.fn(),
        cleanupIncognitoPendingRuns: vi.fn(),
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
      logicalToday: '2026-12-25',
      bridgeCallbacksRef: bridgeRef,
    }));

    // 初始 busy=true 时跳过持久化会话水合
    await Promise.resolve();
    expect(result.current.activeSession).toBeNull();

    // 回合结束后调用 onTurnSettled 自动补水合
    busy = false;
    act(() => {
      result.current.onTurnSettled();
    });

    await waitFor(() => {
      expect(result.current.activeSession?.id).toBe('sess-deferred');
    });
  });

  it('does not silently fall back to gpt-4.1-mini when model is empty or switched across providers (T14-09)', async () => {
    const openAiSession = makeSession({
      id: 'sess-openai',
      runtimeSettings: {
        mode: 'standard',
        model: 'gpt-4.1-mini',
        modelSource: 'global',
        providerPreset: 'openai',
      },
    });
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([openAiSession]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([
      makeMessage('user', 'complete', 'u1', 'sess-openai'),
      makeMessage('assistant', 'complete', 'a1', 'sess-openai'),
    ]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);

    const { hook } = setupStoreHarness({
      settingsLoaded: true,
      normalizedModel: '',
      providerPreset: 'deepseek',
    });

    await waitFor(() => {
      expect(hook.result.current.activeSession?.id).toBe('sess-openai');
    });
    expect(hook.result.current.activeChatModel).toBe('');

    // 模型名被清空时同样不回退到 gpt-4.1-mini
    hook.rerender({
      settingsLoaded: true,
      normalizedModel: 'deepseek-chat',
      providerPreset: 'deepseek',
    });
    await waitFor(() => {
      expect(hook.result.current.activeChatModel).toBe('deepseek-chat');
    });

    hook.rerender({
      settingsLoaded: true,
      normalizedModel: '',
      providerPreset: 'deepseek',
    });
    await waitFor(() => {
      expect(hook.result.current.activeChatModel).toBe('');
    });
  });

  it('TM-24: unfreezes stale entry activeDate when logicalToday rolls forward and on handleNewConversation', async () => {
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);

    const entryContext: AIAssistantEntryContext = {
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '从每日总结进入',
      activeDate: '2026-12-22',
      sourceState: { activeDate: '2026-12-22' },
      requestId: 'req-rollover-1',
    };

    const hook = renderHook(
      (props: { logicalToday: string; entryContext: AIAssistantEntryContext | null }) => useAIChatSessionStore({
        settingsLoaded: true,
        surfaceMode: 'workbench',
        isSurfaceActive: true,
        entryContext: props.entryContext,
        providerPreset: 'deepseek',
        normalizedModel: 'deepseek-chat',
        streamingEnabled: false,
        defaultReplyLength: 'detailed',
        dayStartHour: 0,
        logicalToday: props.logicalToday,
      }),
      { initialProps: { logicalToday: '2026-12-22', entryContext } },
    );

    expect(hook.result.current.effectiveActiveDate).toBe('2026-12-22');
    expect(hook.result.current.activeEntryContext?.activeDate).toBe('2026-12-22');

    // 跨午夜推进到新逻辑日 -> 自动解除旧 activeDate 冻结
    hook.rerender({ logicalToday: '2026-12-23', entryContext });
    await waitFor(() => {
      expect(hook.result.current.effectiveActiveDate).toBe('2026-12-23');
    });
    expect(hook.result.current.activeEntryContext?.activeDate).toBeUndefined();

    // 若从历史日期进入并已有消息，点击新对话时同样清理过期的 workingEntryContext.activeDate
    const historicalEntry: AIAssistantEntryContext = {
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '查看历史总结',
      activeDate: '2026-12-10',
      sourceState: { activeDate: '2026-12-10' },
      requestId: 'req-hist-1',
    };
    hook.rerender({ logicalToday: '2026-12-23', entryContext: historicalEntry });
    await waitFor(() => {
      expect(hook.result.current.effectiveActiveDate).toBe('2026-12-10');
    });
    act(() => {
      hook.result.current.updateMessages(() => [makeMessage('user', 'complete', 'u-hist')]);
    });
    act(() => {
      hook.result.current.handleNewConversation();
    });
    await waitFor(() => {
      expect(hook.result.current.effectiveActiveDate).toBe('2026-12-23');
    });
    expect(hook.result.current.activeEntryContext?.activeDate).toBeUndefined();
    expect(hook.result.current.activeSession?.activeDate).toBe('2026-12-23');
  });

  it('TM-24: does not clear explicit entry activeDate when dayStartHour loads and shifts logicalToday backward', async () => {
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);

    const entryContext: AIAssistantEntryContext = {
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '凌晨进入',
      activeDate: '2026-12-22',
      sourceState: { activeDate: '2026-12-22' },
      requestId: 'req-backward-1',
    };

    const hook = renderHook(
      (props: { logicalToday: string }) => useAIChatSessionStore({
        settingsLoaded: true,
        surfaceMode: 'workbench',
        isSurfaceActive: true,
        entryContext,
        providerPreset: 'deepseek',
        normalizedModel: 'deepseek-chat',
        streamingEnabled: false,
        defaultReplyLength: 'detailed',
        dayStartHour: 4,
        logicalToday: props.logicalToday,
      }),
      { initialProps: { logicalToday: '2026-12-23' } },
    );

    hook.rerender({ logicalToday: '2026-12-22' });
    await Promise.resolve();
    expect(hook.result.current.activeEntryContext?.activeDate).toBe('2026-12-22');
    expect(hook.result.current.effectiveActiveDate).toBe('2026-12-22');
  });

  it('returns true from handleRestoreConversation when persistence succeeds even if auto-select is skipped while turn is busy', async () => {
    const deletedSession = makeSession({
      id: 'sess-deleted-busy',
      title: '被删会话',
      archivedAt: '2026-12-25T10:00:00.000Z',
    });
    const restoredSession = { ...deletedSession, archivedAt: null };
    let turnBusy = false;
    const saveSessionSpy = vi.spyOn(aiChatRepository, 'saveSession').mockImplementation(async () => {
      turnBusy = true;
      return [restoredSession];
    });
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([restoredSession]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);

    const { hook } = setupStoreHarness(
      {
        settingsLoaded: true,
        normalizedModel: 'deepseek-chat',
        providerPreset: 'deepseek',
      },
      {
        isTurnBusy: () => turnBusy,
      },
    );

    let restoredOk = false;
    await act(async () => {
      restoredOk = await hook.result.current.handleRestoreConversation(deletedSession);
    });

    expect(saveSessionSpy).toHaveBeenCalledWith(expect.objectContaining({
      id: 'sess-deleted-busy',
      archivedAt: null,
    }));
    expect(restoredOk).toBe(true);
  });
});
