import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings } from '../../../types';
import type { AIAssistantEntryContext } from '../../../types/ai';
import type { AgentRunInput, AgentRunResult } from '../../../types/aiAgent';
import type { AISecretStatus } from '../../../shared/ai/providerTypes';
import type { AIChatSessionStore } from './useAIChatSessionStore';
import type { AgentApprovalAndUndoStore } from './useAgentApprovalAndUndo';

const mocks = vi.hoisted(() => ({
  runAgentTurnThroughBridge: vi.fn(),
  resumeAgentRunThroughBridge: vi.fn(),
}));

vi.mock('../../../services/aiAgentBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/aiAgentBridge')>();
  return {
    ...actual,
    isAgentRuntimeAvailable: () => true,
    runAgentTurnThroughBridge: mocks.runAgentTurnThroughBridge,
    resumeAgentRunThroughBridge: mocks.resumeAgentRunThroughBridge,
  };
});

vi.mock('../../../repositories/aiChatRepository', () => ({
  aiChatRepository: {
    saveSession: vi.fn(async () => []),
    appendMessage: vi.fn(async () => []),
    patchMessage: vi.fn(async () => []),
    saveExecution: vi.fn(async () => []),
    readActiveSessions: vi.fn(async () => []),
    readMessages: vi.fn(async () => []),
    readProposals: vi.fn(async () => []),
    readExecutions: vi.fn(async () => []),
    readAllExecutions: vi.fn(async () => []),
  },
}));

import {
  RUN_HANG_WATCHDOG_TIMEOUT_MS,
  useAgentTurnRunner,
} from './useAgentTurnRunner';
import { acquireSessionUndoBusyLock } from './aiSessionBusyRegistry';
import type { AIChatMessage } from '../../../types/ai';

const makeStubSettings = (): AppSettings => ({
  ai: {
    providerPreset: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    enableStreaming: false,
    allowWellnessWrites: true,
  },
  schedule: { dayStartHour: 4, startOfWeek: 1 },
} as unknown as AppSettings);

const makeStubSecretStatus = (): AISecretStatus => ({
  hasKey: true,
  secretVersion: 1,
  available: true,
} as unknown as AISecretStatus);

const runTurnWithEntry = async (params: {
  entryContext: AIAssistantEntryContext | null;
  effectiveActiveDate: string;
  logicalToday: string;
  dayStartHour?: number;
}): Promise<AgentRunInput> => {
  mocks.runAgentTurnThroughBridge.mockClear();
  const chatSession = {
    id: 'incognito-test-session',
    title: '测试对话',
    source: 'ai-assistant' as const,
    topicKey: 'source:ai-assistant',
    activeDate: params.effectiveActiveDate,
    runtimeSettings: {
      mode: 'standard' as const,
      model: 'deepseek-chat',
      reasoningEffort: 'default' as const,
      replyLength: 'detailed' as const,
    },
    toolState: {
      localRecords: true,
      webSearch: false,
      knowledgeBase: false,
      mcp: false,
    },
    createdAt: '2026-12-22T10:00:00.000Z',
    updatedAt: '2026-12-22T10:00:00.000Z',
    archivedAt: null,
  };

  const sessionStoreStub = {
    chatSession,
    activeSession: null,
    messages: [],
    executions: [],
    persistedExecutions: [],
    clarifications: [],
    composerText: '喝了一杯水',
    activeQuickMode: null,
    activeChatModel: 'deepseek-chat',
    chatRuntimeSettings: chatSession.runtimeSettings,
    chatToolState: chatSession.toolState,
    chatTopicKey: 'source:ai-assistant',
    incognito: true,
    activeEntryContext: params.entryContext,
    effectiveActiveDate: params.effectiveActiveDate,
    getSnapshot: () => ({
      state: {
        activeSession: null,
        messages: [],
        executions: [],
        persistedExecutions: [],
        clarifications: [],
        composerText: '喝了一杯水',
        activeQuickMode: null,
        chatToolState: chatSession.toolState,
        incognito: true,
      },
      chatSession,
      activeEntryContext: params.entryContext,
      effectiveActiveDate: params.effectiveActiveDate,
      chatTopicKey: 'source:ai-assistant',
      chatRuntimeSettings: chatSession.runtimeSettings,
      activeChatModel: 'deepseek-chat',
      options: {
        dayStartHour: params.dayStartHour ?? 4,
        logicalToday: params.logicalToday,
      },
    }),
    setComposerText: vi.fn(),
    clearSentComposerDraft: vi.fn(),
    updateMessages: vi.fn(),
    patchMessage: vi.fn(),
    prependExecutions: vi.fn(),
    applyClarifications: vi.fn(),
    persistSessionPatch: vi.fn(async () => chatSession),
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
    enqueueUndoableActions: vi.fn(),
    resetTransientState: vi.fn(),
  } as unknown as AgentApprovalAndUndoStore;

  const result: AgentRunResult = {
    ok: true,
    status: 'completed',
    runId: 'run-tm24',
    sessionId: chatSession.id,
    assistantMessageId: 'assistant-tm24',
    route: 'agent_loop',
    emotionLevel: 'neutral',
    circadianWindow: 'morning',
    replyText: '已记录',
    toolTrace: [],
    usageSummary: { promptTokens: 1, completionTokens: 1, cachedInputTokens: 0, steps: 1, durationMs: 5 },
  };
  mocks.runAgentTurnThroughBridge.mockResolvedValue({
    userMessage: {
      id: 'user-tm24',
      sessionId: chatSession.id,
      role: 'user',
      text: '喝了一杯水',
      blocks: [{ kind: 'text', text: '喝了一杯水' }],
      createdAt: '2026-12-22T10:00:00.000Z',
      status: 'complete',
    },
    assistantMessage: {
      id: 'assistant-tm24',
      sessionId: chatSession.id,
      role: 'assistant',
      text: '已记录',
      blocks: [{ kind: 'text', text: '已记录' }],
      createdAt: '2026-12-22T10:00:00.000Z',
      status: 'complete',
    },
    result,
  });

  const { result: hookResult, unmount } = renderHook(() => useAgentTurnRunner({
    ownerId: 'tm24-runner-owner',
    sessionStore: sessionStoreStub,
    approvalStore: approvalStoreStub,
    settings: makeStubSettings(),
    secretStatus: makeStubSecretStatus(),
    providerPresetId: 'deepseek',
    normalizedBaseUrl: 'https://api.deepseek.com',
    streamingEnabled: false,
    onWriteFeedback: vi.fn(),
  }));

  await act(async () => {
    await hookResult.current.sendMessage('喝了一杯水');
  });
  const calledInput = mocks.runAgentTurnThroughBridge.mock.calls[0]?.[0]?.input as AgentRunInput;
  unmount();
  return calledInput;
};

describe('useAgentTurnRunner — TM-24 activeViewContext.selectedDate gating', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 22, 10, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('forwards selectedDate only for unexpired single-day views and omits it for range/multi-view or rolled-over entries', async () => {
    // 单日视图未过期 -> 透传 selectedDate
    const dailyInput = await runTurnWithEntry({
      entryContext: {
        source: 'daily-summary',
        currentPage: 'daily-summary',
        sourceLabel: '每日总结',
        description: '回顾当天',
        activeDate: '2026-12-22',
        sourceState: { activeDate: '2026-12-22' },
        requestId: 'req-daily',
      },
      effectiveActiveDate: '2026-12-22',
      logicalToday: '2026-12-22',
    });
    expect(dailyInput.activeViewContext?.selectedDate).toBe('2026-12-22');

    // 周复盘/周历/任务管理并非严格单日视图 -> 不透传 selectedDate
    const weeklyInput = await runTurnWithEntry({
      entryContext: {
        source: 'weekly-review',
        currentPage: 'weekly-review',
        sourceLabel: '周复盘',
        description: '查看本周',
        activeDate: '2026-12-21',
        sourceState: { weekStartDate: '2026-12-21' },
        requestId: 'req-weekly',
      },
      effectiveActiveDate: '2026-12-21',
      logicalToday: '2026-12-22',
    });
    expect(weeklyInput.activeViewContext?.selectedDate).toBeUndefined();

    const calendarInput = await runTurnWithEntry({
      entryContext: {
        source: 'calendar',
        currentPage: 'calendar',
        sourceLabel: '周历',
        description: '查看本周课表',
        activeDate: '2026-12-22',
        sourceState: { viewedDate: '2026-12-21' },
        requestId: 'req-cal',
      },
      effectiveActiveDate: '2026-12-22',
      logicalToday: '2026-12-22',
    });
    expect(calendarInput.activeViewContext?.selectedDate).toBeUndefined();

    const taskInput = await runTurnWithEntry({
      entryContext: {
        source: 'task-manager',
        currentPage: 'task-manager',
        sourceLabel: '任务管理',
        description: '任务列表',
        activeDate: '2026-12-22',
        sourceState: { activeView: 'table', activeDate: '2026-12-22' },
        requestId: 'req-task',
      },
      effectiveActiveDate: '2026-12-22',
      logicalToday: '2026-12-22',
    });
    expect(taskInput.activeViewContext?.selectedDate).toBeUndefined();

    // 时钟已跨入 2026-12-23（>= 04:00），但 store 仍停留在旧 logicalToday='2026-12-22' -> 不透传过期 selectedDate
    vi.setSystemTime(new Date(2026, 11, 23, 5, 0, 0));
    const rolledInput = await runTurnWithEntry({
      entryContext: {
        source: 'health-record',
        currentPage: 'health-record',
        sourceLabel: '健康记录',
        description: '查看健康记录',
        activeDate: '2026-12-22',
        sourceState: { selectedDate: '2026-12-22', activeSection: 'sleep' },
        requestId: 'req-rolled',
      },
      effectiveActiveDate: '2026-12-22',
      logicalToday: '2026-12-22',
    });
    expect(rolledInput.activeViewContext?.selectedDate).toBeUndefined();
  });

  it('settles the streaming placeholder on run watchdog timeout and reports owner-level undo busy in isBusy()', async () => {
    mocks.runAgentTurnThroughBridge.mockReset();
    mocks.runAgentTurnThroughBridge.mockImplementation(() => new Promise(() => {
      // Simulate hung bridge that never resolves
    }));

    let messages: AIChatMessage[] = [];
    const chatSession = {
      id: 'incognito-watchdog-session',
      title: '测试超时会话',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-22',
      runtimeSettings: {
        mode: 'standard' as const,
        model: 'deepseek-chat',
        reasoningEffort: 'default' as const,
        replyLength: 'detailed' as const,
      },
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      createdAt: '2026-12-22T10:00:00.000Z',
      updatedAt: '2026-12-22T10:00:00.000Z',
      archivedAt: null,
    };

    const sessionStoreStub = {
      chatSession,
      activeSession: null,
      messages,
      executions: [],
      persistedExecutions: [],
      clarifications: [],
      composerText: '测试超时',
      activeQuickMode: null,
      activeChatModel: 'deepseek-chat',
      chatRuntimeSettings: chatSession.runtimeSettings,
      chatToolState: chatSession.toolState,
      chatTopicKey: 'source:ai-assistant',
      incognito: true,
      activeEntryContext: null,
      effectiveActiveDate: '2026-12-22',
      getSnapshot: () => ({
        state: {
          activeSession: null,
          messages,
          executions: [],
          persistedExecutions: [],
          clarifications: [],
          composerText: '测试超时',
          activeQuickMode: null,
          chatToolState: chatSession.toolState,
          incognito: true,
        },
        chatSession,
        activeEntryContext: null,
        effectiveActiveDate: '2026-12-22',
        chatTopicKey: 'source:ai-assistant',
        chatRuntimeSettings: chatSession.runtimeSettings,
        activeChatModel: 'deepseek-chat',
        options: {
          dayStartHour: 4,
          logicalToday: '2026-12-22',
        },
      }),
      setComposerText: vi.fn(),
      clearSentComposerDraft: vi.fn(),
      updateMessages: vi.fn((updater: (prev: AIChatMessage[]) => AIChatMessage[]) => {
        messages = updater(messages);
      }),
      patchMessage: vi.fn((id: string, updater: (prev: AIChatMessage) => AIChatMessage) => {
        messages = messages.map((m) => (m.id === id ? updater(m) : m));
      }),
      prependExecutions: vi.fn(),
      applyClarifications: vi.fn(),
      persistSessionPatch: vi.fn(async () => chatSession),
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
      enqueueUndoableActions: vi.fn(),
      resetTransientState: vi.fn(),
    } as unknown as AgentApprovalAndUndoStore;

    const onWriteFeedback = vi.fn();
    const { result, unmount } = renderHook(() => useAgentTurnRunner({
      ownerId: 'owner-watchdog-test',
      sessionStore: sessionStoreStub,
      approvalStore: approvalStoreStub,
      settings: makeStubSettings(),
      secretStatus: makeStubSecretStatus(),
      providerPresetId: 'deepseek',
      normalizedBaseUrl: 'https://api.deepseek.com',
      streamingEnabled: true,
      onWriteFeedback,
    }));

    // Owner-level cross-session undo lock must surface through isBusy()
    const releaseUndoLock = acquireSessionUndoBusyLock('other-history-session', 'owner-watchdog-test');
    expect(result.current.isBusy()).toBe(true);
    releaseUndoLock();
    expect(result.current.isBusy()).toBe(false);

    act(() => {
      void result.current.sendMessage('测试超时');
    });
    expect(messages.some((m) => m.role === 'assistant' && m.status === 'streaming')).toBe(true);

    act(() => {
      vi.advanceTimersByTime(RUN_HANG_WATCHDOG_TIMEOUT_MS + 10);
    });

    expect(result.current.chatBusy).toBe(false);
    expect(messages.some((m) => m.status === 'streaming')).toBe(false);
    const settledAssistant = messages.find((m) => m.role === 'assistant');
    expect(settledAssistant?.status).toBe('failed');
    expect(settledAssistant?.text).toContain('超时');
    unmount();
  });

  it('reuses canonical userMessageId when retrying a failed turn throws again (no duplicate user message)', async () => {
    mocks.runAgentTurnThroughBridge.mockReset();
    mocks.runAgentTurnThroughBridge.mockRejectedValue(new Error('服务端再次报错'));

    const sessionId = 'incognito-retry-dedup-session';
    const originalUserMsg: AIChatMessage = {
      id: 'user-msg-orig-1',
      sessionId,
      role: 'user',
      text: '帮我查今天任务',
      createdAt: '2026-12-22T09:50:00.000Z',
      status: 'complete',
      blocks: [{ kind: 'text', text: '帮我查今天任务' }],
    };
    const originalFailedAssistantMsg: AIChatMessage = {
      id: 'asst-msg-fail-1',
      sessionId,
      role: 'assistant',
      text: '首次请求失败',
      createdAt: '2026-12-22T09:50:05.000Z',
      status: 'failed',
      errorMessage: '首次请求失败',
      blocks: [{ kind: 'warning', warnings: ['首次请求失败'] }],
    };
    let messages: AIChatMessage[] = [originalUserMsg, originalFailedAssistantMsg];
    const chatSession = {
      id: sessionId,
      title: '重试去重测试',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-22',
      runtimeSettings: {
        mode: 'standard' as const,
        model: 'deepseek-chat',
        reasoningEffort: 'default' as const,
        replyLength: 'detailed' as const,
      },
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      createdAt: '2026-12-22T09:50:00.000Z',
      updatedAt: '2026-12-22T09:50:05.000Z',
      archivedAt: null,
    };

    const sessionStoreStub = {
      chatSession,
      activeSession: null,
      messages,
      executions: [],
      persistedExecutions: [],
      clarifications: [],
      composerText: '',
      activeQuickMode: null,
      activeChatModel: 'deepseek-chat',
      chatRuntimeSettings: chatSession.runtimeSettings,
      chatToolState: chatSession.toolState,
      chatTopicKey: 'source:ai-assistant',
      incognito: true,
      activeEntryContext: null,
      effectiveActiveDate: '2026-12-22',
      getSnapshot: () => ({
        state: {
          activeSession: null,
          messages,
          executions: [],
          persistedExecutions: [],
          clarifications: [],
          composerText: '',
          activeQuickMode: null,
          chatToolState: chatSession.toolState,
          incognito: true,
        },
        chatSession,
        activeEntryContext: null,
        effectiveActiveDate: '2026-12-22',
        chatTopicKey: 'source:ai-assistant',
        chatRuntimeSettings: chatSession.runtimeSettings,
        activeChatModel: 'deepseek-chat',
        options: {
          dayStartHour: 4,
          logicalToday: '2026-12-22',
        },
      }),
      setComposerText: vi.fn(),
      clearSentComposerDraft: vi.fn(),
      updateMessages: vi.fn((updater: (prev: AIChatMessage[]) => AIChatMessage[]) => {
        messages = updater(messages);
      }),
      patchMessage: vi.fn((id: string, updater: (prev: AIChatMessage) => AIChatMessage) => {
        messages = messages.map((m) => (m.id === id ? updater(m) : m));
      }),
      prependExecutions: vi.fn(),
      applyClarifications: vi.fn(),
      persistSessionPatch: vi.fn(async () => chatSession),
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
      enqueueUndoableActions: vi.fn(),
      resetTransientState: vi.fn(),
    } as unknown as AgentApprovalAndUndoStore;

    const { result, unmount } = renderHook(() => useAgentTurnRunner({
      ownerId: 'owner-retry-dedup',
      sessionStore: sessionStoreStub,
      approvalStore: approvalStoreStub,
      settings: makeStubSettings(),
      secretStatus: makeStubSecretStatus(),
      providerPresetId: 'deepseek',
      normalizedBaseUrl: 'https://api.deepseek.com',
      streamingEnabled: true,
      onWriteFeedback: vi.fn(),
    }));

    await act(async () => {
      await result.current.sendMessage(originalUserMsg.text, {
        replaceRetryTarget: {
          userMessage: originalUserMsg,
          assistantMessage: originalFailedAssistantMsg,
        },
      });
    });

    const userMessages = messages.filter((m) => m.role === 'user');
    expect(userMessages).toHaveLength(1);
    expect(userMessages[0]?.id).toBe('user-msg-orig-1');
    expect(userMessages[0]?.createdAt).toBe('2026-12-22T09:50:00.000Z');
    const assistantMessages = messages.filter((m) => m.role === 'assistant');
    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0]?.id).toBe('asst-msg-fail-1');
    expect(assistantMessages[0]?.status).toBe('failed');
    unmount();
  });

  it('supports CLR-02 (incognito history), CLR-03 (cancel-local/focus-input zero LLM), STR-17 (remount adoption), STR-21 (supersede), STR-24 (in-place regenerate), and AI-UX-006 (conflict before missing key)', async () => {
    const { resetActiveRunRegistryForTests } = await import('./aiActiveRunRegistry');
    resetActiveRunRegistryForTests();
    mocks.runAgentTurnThroughBridge.mockReset();
    mocks.resumeAgentRunThroughBridge.mockReset();

    const chatSession = {
      id: 'incognito:clarify-session',
      title: '无痕会话',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-22',
      runtimeSettings: {
        mode: 'standard' as const,
        model: 'deepseek-chat',
        reasoningEffort: 'default' as const,
        replyLength: 'detailed' as const,
      },
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      createdAt: '2026-12-22T10:00:00.000Z',
      updatedAt: '2026-12-22T10:00:00.000Z',
      archivedAt: null,
    };

    let messages: AIChatMessage[] = [
      {
        id: 'u-1',
        sessionId: chatSession.id,
        role: 'user',
        createdAt: '2026-12-22T10:00:00.000Z',
        text: '第一句',
        status: 'complete',
        blocks: [{ kind: 'text', text: '第一句' }],
      },
      {
        id: 'a-1',
        sessionId: chatSession.id,
        role: 'assistant',
        createdAt: '2026-12-22T10:00:01.000Z',
        text: '第一句回复',
        status: 'complete',
        blocks: [{ kind: 'text', text: '第一句回复' }],
        durationMs: 400,
      },
    ];
    let clarifications = [
      {
        id: 'clar-1',
        kind: 'target-choice' as const,
        question: {
          id: 'q-1',
          question: '要删哪个？',
          selectionMode: 'single' as const,
          options: [
            { id: 'opt-focus', label: '我来输入名称', contextAppend: '', actionKind: 'focus-input' as const },
            { id: 'opt-cancel', label: '暂不删除', contextAppend: '', actionKind: 'cancel-local' as const },
          ],
        },
        relatedProposalIds: [],
        relatedCandidatePaths: [],
        status: 'pending' as const,
        allowFreeform: true,
      },
    ];

    const focusComposer = vi.fn();
    const markRunsSuperseded = vi.fn();
    const onWriteFeedback = vi.fn();
    let currentSessionId = chatSession.id;
    let currentIncognito = true;
    const conflictByRunId: Record<string, string> = { 'run-conflicted': '数据已变更，请先刷新' };

    const sessionStoreStub = {
      get chatSession() {
        return { ...chatSession, id: currentSessionId };
      },
      activeSession: null,
      get messages() {
        return messages;
      },
      executions: [],
      persistedExecutions: [],
      get clarifications() {
        return clarifications;
      },
      sessions: [],
      composerText: '',
      activeQuickMode: null,
      activeChatModel: 'deepseek-chat',
      chatRuntimeSettings: chatSession.runtimeSettings,
      chatToolState: chatSession.toolState,
      get incognito() {
        return currentIncognito;
      },
      activeEntryContext: null,
      effectiveActiveDate: '2026-12-22',
      getSnapshot: () => ({
        chatSession: { ...chatSession, id: currentSessionId },
        state: {
          activeSession: null,
          messages,
          executions: [],
          persistedExecutions: [],
          clarifications,
          composerText: '',
          activeQuickMode: null,
          chatToolState: chatSession.toolState,
          incognito: currentIncognito,
        },
        activeEntryContext: null,
        effectiveActiveDate: '2026-12-22',
        chatRuntimeSettings: chatSession.runtimeSettings,
        activeChatModel: 'deepseek-chat',
        options: { dayStartHour: 4, logicalToday: '2026-12-22' },
      }),
      setComposerText: vi.fn(),
      setActiveQuickMode: vi.fn(),
      clearSentComposerDraft: vi.fn(),
      focusComposer,
      updateMessages: vi.fn((updater: (prev: AIChatMessage[]) => AIChatMessage[]) => {
        messages = updater(messages);
      }),
      patchMessage: vi.fn((id: string, updater: (prev: AIChatMessage) => AIChatMessage) => {
        messages = messages.map((m) => (m.id === id ? updater(m) : m));
      }),
      prependExecutions: vi.fn(),
      applyClarifications: vi.fn((next: typeof clarifications) => {
        clarifications = next;
      }),
      persistSessionPatch: vi.fn(async () => chatSession),
      emitSurfaceSync: vi.fn(),
      syncCurrentSurfaceSession: vi.fn(),
      refreshSessionsAndExecutions: vi.fn(),
      markSyncTriggeredThisTurn: vi.fn(),
      runSerializedSessionWrite: vi.fn(async (_sid: string, fn: () => Promise<unknown>) => fn()),
      isSessionDeletingOrDeleted: () => false,
    } as unknown as AIChatSessionStore;

    const approvalStoreStub = {
      pendingRuns: [],
      pendingApprovalDraftsByRunId: {},
      conflictByRunId,
      externalWriteLeaseActive: false,
      readOnlyLeaseMessage: null,
      getPendingRunById: (runId: string) =>
        runId === 'run-conflicted'
          ? {
              runId,
              sessionId: currentSessionId,
              assistantMessageId: 'a-1',
              status: 'awaiting_approval',
              pendingActions: [],
              expiresAt: '2099-01-01T00:00:00.000Z',
              createdAt: '2026-12-22T10:00:00.000Z',
              updatedAt: '2026-12-22T10:00:00.000Z',
            }
          : undefined,
      isIncognitoPendingRun: () => false,
      setPendingRuns: vi.fn(),
      upsertPendingRun: vi.fn(),
      removePendingRun: vi.fn(),
      markRunsSuperseded,
      clearRunConflict: vi.fn(),
      clearRunDraft: vi.fn(),
      setRunConflict: vi.fn(),
      acquireRunLock: vi.fn(() => Symbol('lock')),
      releaseRunLock: vi.fn(),
      enqueueUndoableActions: vi.fn(),
      resetTransientState: vi.fn(),
    } as unknown as AgentApprovalAndUndoStore;

    const { result, unmount } = renderHook(() => useAgentTurnRunner({
      ownerId: 'owner-wave2-tests',
      sessionStore: sessionStoreStub,
      approvalStore: approvalStoreStub,
      settings: makeStubSettings(),
      secretStatus: null,
      providerPresetId: 'deepseek',
      normalizedBaseUrl: 'https://api.deepseek.com',
      streamingEnabled: true,
      onWriteFeedback,
    }));

    // AI-UX-006: 即使 secretStatus 为 null，冲突卡片也优先报冲突错误而非无密钥错
    await act(async () => {
      await result.current.handleApproveAgentRun({
        runId: 'run-conflicted',
        approvedToolCallIds: [],
        modifiedArgsByToolCallId: {},
      });
    });
    expect(onWriteFeedback).toHaveBeenCalledWith({
      type: 'error',
      text: '数据已变更，请先刷新',
    });
    expect(mocks.resumeAgentRunThroughBridge).not.toHaveBeenCalled();

    // CLR-03: focus-input 关闭澄清卡并聚焦输入框，零模型调用
    await act(async () => {
      await result.current.handleAnswerClarification({
        questionId: 'q-1',
        optionId: 'opt-focus',
      });
    });
    expect(clarifications[0]?.status).toBe('dismissed');
    expect(focusComposer).toHaveBeenCalledTimes(1);
    expect(mocks.runAgentTurnThroughBridge).not.toHaveBeenCalled();

    // CLR-03: cancel-local 同样本地关闭，零模型调用
    clarifications = [{ ...clarifications[0]!, status: 'pending' }];
    await act(async () => {
      await result.current.handleDismissClarification('q-1');
    });
    expect(clarifications[0]?.status).toBe('dismissed');
    expect(mocks.runAgentTurnThroughBridge).not.toHaveBeenCalled();

    // Re-render with valid secretStatus for CLR-02, STR-21, STR-24
    unmount();
    const { result: r2, unmount: unmount2 } = renderHook(() => useAgentTurnRunner({
      ownerId: 'owner-wave2-tests-2',
      sessionStore: sessionStoreStub,
      approvalStore: approvalStoreStub,
      settings: makeStubSettings(),
      secretStatus: makeStubSecretStatus(),
      providerPresetId: 'deepseek',
      normalizedBaseUrl: 'https://api.deepseek.com',
      streamingEnabled: true,
      onWriteFeedback,
    }));

    mocks.runAgentTurnThroughBridge.mockImplementationOnce(async ({ input }: { input: AgentRunInput }) => ({
      userMessage: {
        id: 'u-regen',
        sessionId: input.sessionId,
        role: 'user',
        createdAt: '2026-12-22T10:00:00.000Z',
        text: input.input,
        status: 'complete',
        blocks: [{ kind: 'text', text: input.input }],
      },
      assistantMessage: {
        id: input.assistantMessageId,
        sessionId: input.sessionId,
        role: 'assistant',
        createdAt: '2026-12-22T10:00:02.000Z',
        text: '重新生成的回复',
        status: 'complete',
        blocks: [{ kind: 'text', text: '重新生成的回复' }],
        durationMs: 320,
      },
      result: {
        ok: true,
        status: 'completed',
        runId: input.runId,
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '重新生成的回复',
        toolTrace: [],
        usageSummary: { promptTokens: 1, completionTokens: 1, cachedInputTokens: 0, steps: 1, durationMs: 320 },
      },
    }));

    // CLR-02 & STR-21: 无痕第二轮传递真实历史，且 supersedePendingApprovals 透传并标旧卡 superseded
    await act(async () => {
      await r2.current.sendMessage('第二句', { supersedePendingApprovals: true });
    });
    expect(markRunsSuperseded).toHaveBeenCalledWith(chatSession.id);
    expect(mocks.runAgentTurnThroughBridge).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          incognito: true,
          supersedePendingApprovals: true,
          history: [
            expect.objectContaining({ role: 'user', content: '第一句' }),
            expect.objectContaining({ role: 'assistant', content: '第一句回复' }),
          ],
        }),
      }),
    );

    // STR-24: 原位重新生成不追加重复用户气泡
    mocks.runAgentTurnThroughBridge.mockImplementationOnce(async ({ input }: { input: AgentRunInput }) => ({
      userMessage: {
        id: 'u-1',
        sessionId: input.sessionId,
        role: 'user',
        createdAt: '2026-12-22T10:00:00.000Z',
        text: '第一句',
        status: 'complete',
        blocks: [{ kind: 'text', text: '第一句' }],
      },
      assistantMessage: {
        id: 'a-1',
        sessionId: input.sessionId,
        role: 'assistant',
        createdAt: '2026-12-22T10:00:03.000Z',
        text: '第一句新版本',
        status: 'complete',
        blocks: [{ kind: 'text', text: '第一句新版本' }],
        durationMs: 250,
      },
      result: {
        ok: true,
        status: 'completed',
        runId: input.runId,
        sessionId: input.sessionId,
        assistantMessageId: 'a-1',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '第一句新版本',
        toolTrace: [],
        usageSummary: { promptTokens: 1, completionTokens: 1, cachedInputTokens: 0, steps: 1, durationMs: 250 },
      },
    }));
    act(() => {
      expect(r2.current.handleRegenerateMessage('a-1')).toBe(true);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(messages.filter((m) => m.role === 'user' && m.text === '第一句')).toHaveLength(1);
    expect(messages.find((m) => m.id === 'a-1')?.text).toBe('第一句新版本');
    unmount2();

    // STR-17: 挂载同 sessionId 时自动接管 aiActiveRunRegistry 活跃运行、回放快照并启用停止按钮
    currentSessionId = 'session-adopt-1';
    currentIncognito = false;
    messages = [];
    const { registerActiveRun } = await import('./aiActiveRunRegistry');
    const cancelSpy = vi.fn();
    registerActiveRun({
      sessionId: currentSessionId,
      runId: 'run-live-1',
      assistantMessageId: 'msg-live-1',
      ownerSurfaceId: 'old-drawer-owner',
      startedAtMs: Date.now() - 1200,
      isIncognito: false,
      cancelFn: cancelSpy,
      initialSnapshot: {
        text: '后台流式已吐出的文字',
        thinking: '',
        steps: [],
        statusText: '正在整理…',
        blocks: [{ kind: 'text', text: '后台流式已吐出的文字' }],
      },
    });
    const { result: rAdopt, unmount: unmountAdopt } = renderHook(() => useAgentTurnRunner({
      ownerId: 'new-workbench-owner',
      sessionStore: sessionStoreStub,
      approvalStore: approvalStoreStub,
      settings: makeStubSettings(),
      secretStatus: makeStubSecretStatus(),
      providerPresetId: 'deepseek',
      normalizedBaseUrl: 'https://api.deepseek.com',
      streamingEnabled: true,
      onWriteFeedback,
    }));
    expect(rAdopt.current.chatBusy).toBe(true);
    expect(rAdopt.current.externalSessionBusy).toBe(false);
    expect(messages.find((m) => m.id === 'msg-live-1')?.text).toBe('后台流式已吐出的文字');
    act(() => {
      rAdopt.current.cancelActiveRun();
    });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    unmountAdopt();
    resetActiveRunRegistryForTests();
  });

  it('preserves non-process blocks & deduplicates thinking by step on resume, appends warnings on late commit, and guards cross-session errors (STR-02/10/11/19/20/29)', async () => {
    const { resetActiveRunRegistryForTests } = await import('./aiActiveRunRegistry');
    resetActiveRunRegistryForTests();
    mocks.resumeAgentRunThroughBridge.mockReset();

    let currentSessionId = 'session-origin';
    let messages: AIChatMessage[] = [
      {
        id: 'asst-resume-1',
        sessionId: 'session-origin',
        role: 'assistant',
        createdAt: '2026-12-22T10:00:00.000Z',
        text: '准备确认操作。',
        status: 'complete',
        durationMs: 650,
        blocks: [
          { kind: 'thinking', text: '第 0 步思考', step: 0 },
          { kind: 'analysis-summary', title: '分析摘要', summary: '保留我' },
          { kind: 'citations', citations: [{ evidenceId: 'ev-1', label: '依据1', sourceType: 'task', sourceId: 't-1' }] },
          { kind: 'warning', warnings: ['原有提示必须保留'] },
        ],
      },
    ];
    const onWriteFeedback = vi.fn();
    const setRunConflict = vi.fn();
    const removePendingRun = vi.fn();
    const sessionStoreStub = {
      get chatSession() {
        return {
          id: currentSessionId,
          title: '会话',
          source: 'ai-assistant' as const,
          topicKey: 'source:ai-assistant',
          activeDate: '2026-12-22',
          runtimeSettings: {
            mode: 'standard' as const,
            model: 'deepseek-chat',
            reasoningEffort: 'default' as const,
            replyLength: 'detailed' as const,
          },
          toolState: {
            localRecords: true,
            webSearch: false,
            knowledgeBase: false,
            mcp: false,
          },
          createdAt: '2026-12-22T10:00:00.000Z',
          updatedAt: '2026-12-22T10:00:00.000Z',
          archivedAt: null,
        };
      },
      activeSession: null,
      get messages() {
        return messages;
      },
      executions: [],
      persistedExecutions: [],
      clarifications: [],
      sessions: [],
      composerText: '',
      activeQuickMode: null,
      activeChatModel: 'deepseek-chat',
      chatRuntimeSettings: { mode: 'standard' as const, model: 'deepseek-chat' },
      chatToolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      incognito: false,
      activeEntryContext: null,
      effectiveActiveDate: '2026-12-22',
      getSnapshot: () => ({
        chatSession: { id: currentSessionId, title: '会话', source: 'ai-assistant' as const, createdAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z', archivedAt: null },
        state: {
          activeSession: null,
          messages,
          executions: [],
          persistedExecutions: [],
          clarifications: [],
          composerText: '',
          activeQuickMode: null,
          chatToolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
          incognito: false,
        },
        activeEntryContext: null,
        effectiveActiveDate: '2026-12-22',
        chatRuntimeSettings: { mode: 'standard' as const, model: 'deepseek-chat' },
        activeChatModel: 'deepseek-chat',
        options: { dayStartHour: 4, logicalToday: '2026-12-22' },
      }),
      setComposerText: vi.fn(),
      clearSentComposerDraft: vi.fn(),
      updateMessages: vi.fn((updater: (prev: AIChatMessage[]) => AIChatMessage[]) => {
        messages = updater(messages);
      }),
      patchMessage: vi.fn((id: string, updater: (prev: AIChatMessage) => AIChatMessage) => {
        messages = messages.map((m) => (m.id === id ? updater(m) : m));
      }),
      prependExecutions: vi.fn(),
      applyClarifications: vi.fn(),
      persistSessionPatch: vi.fn(async () => ({})),
      emitSurfaceSync: vi.fn(),
      syncCurrentSurfaceSession: vi.fn(),
      refreshSessionsAndExecutions: vi.fn(),
      markSyncTriggeredThisTurn: vi.fn(),
      runSerializedSessionWrite: vi.fn(async (_sid: string, fn: () => Promise<unknown>) => fn()),
      isSessionDeletingOrDeleted: () => false,
    } as unknown as AIChatSessionStore;

    const approvalStoreStub = {
      pendingRuns: [],
      pendingApprovalDraftsByRunId: {},
      conflictByRunId: {},
      externalWriteLeaseActive: false,
      readOnlyLeaseMessage: null,
      getPendingRunById: () => ({
        runId: 'run-res-1',
        sessionId: 'session-origin',
        assistantMessageId: 'asst-resume-1',
        status: 'awaiting_approval',
        pendingActions: [],
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: '2026-12-22T10:00:00.000Z',
        updatedAt: '2026-12-22T10:00:00.000Z',
      }),
      isIncognitoPendingRun: () => false,
      setPendingRuns: vi.fn(),
      upsertPendingRun: vi.fn(),
      removePendingRun,
      setRunConflict,
      clearRunConflict: vi.fn(),
      clearRunDraft: vi.fn(),
      acquireRunLock: vi.fn(() => Symbol('lock')),
      releaseRunLock: vi.fn(),
      enqueueUndoableActions: vi.fn(),
      resetTransientState: vi.fn(),
    } as unknown as AgentApprovalAndUndoStore;

    // 1. STR-10 / STR-11 / STR-20 / STR-02: 续跑流中同 step 思考去重、保留全部非过程块、取消后迟到提交追加 warning 不覆盖旧 warning
    let resolveLate!: (val: AgentRunResult) => void;
    mocks.resumeAgentRunThroughBridge.mockImplementationOnce(({ streamHandle }: { streamHandle?: { onDelta?: (e: unknown) => void } }) => {
      streamHandle?.onDelta?.({ runId: 'run-res-1', kind: 'reasoning-delta', payload: '重复第0步思考', at: '2026-12-22T10:00:01.000Z', stepIndex: 0 });
      streamHandle?.onDelta?.({ runId: 'run-res-1', kind: 'text-delta', payload: '续跑半截文字', at: '2026-12-22T10:00:01.100Z', stepIndex: 1 });
      return new Promise<AgentRunResult>((resolve) => {
        resolveLate = resolve;
      });
    });

    const { result, unmount } = renderHook(() => useAgentTurnRunner({
      ownerId: 'owner-str-10-19',
      sessionStore: sessionStoreStub,
      approvalStore: approvalStoreStub,
      settings: makeStubSettings(),
      secretStatus: makeStubSecretStatus(),
      providerPresetId: 'deepseek',
      normalizedBaseUrl: 'https://api.deepseek.com',
      streamingEnabled: true,
      onWriteFeedback,
    }));

    let approvePromise!: Promise<void>;
    act(() => {
      approvePromise = result.current.handleApproveAgentRun({
        runId: 'run-res-1',
        approvedToolCallIds: [],
        modifiedArgsByToolCallId: {},
      });
    });
    const streamingMsg = messages.find((m) => m.id === 'asst-resume-1')!;
    expect(streamingMsg.blocks.filter((b) => b.kind === 'thinking')).toHaveLength(1);
    expect(streamingMsg.blocks.some((b) => b.kind === 'analysis-summary')).toBe(true);
    expect(streamingMsg.blocks.some((b) => b.kind === 'citations')).toBe(true);
    expect(streamingMsg.blocks.some((b) => b.kind === 'warning')).toBe(true);

    act(() => {
      result.current.cancelActiveRun();
    });
    await act(async () => {
      resolveLate({
        ok: true,
        status: 'completed',
        runId: 'run-res-1',
        sessionId: 'session-origin',
        assistantMessageId: 'asst-resume-1',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '已完成',
        toolTrace: [
          {
            toolCallId: 'tc-late',
            toolName: 'task.create',
            step: 1,
            riskTier: 'tier_b',
            status: 'succeeded',
            argumentSummary: '任务',
            resultSummary: '已创建',
            undoToken: 'tok-late',
            durationMs: 20,
          },
        ],
        usageSummary: { promptTokens: 1, completionTokens: 1, cachedInputTokens: 0, steps: 1, durationMs: 200 },
      });
      await approvePromise;
    });
    const afterCancelMsg = messages.find((m) => m.id === 'asst-resume-1')!;
    const allWarnings = afterCancelMsg.blocks
      .filter((b): b is Extract<typeof b, { kind: 'warning' }> => b.kind === 'warning')
      .flatMap((b) => b.warnings);
    expect(allWarnings).toContain('原有提示必须保留');
    expect(allWarnings.some((w) => w.includes('已提交了部分已确认操作'))).toBe(true);
    expect(afterCancelMsg.durationMs).toBeGreaterThanOrEqual(650);

    // 2. STR-19: 审批恢复请求期间切到 session-other，前置冲突/失效/异常均不得串写到新会话
    let resolveConflict!: (val: AgentRunResult) => void;
    mocks.resumeAgentRunThroughBridge.mockImplementationOnce(() => new Promise((resolve) => {
      resolveConflict = resolve;
    }));
    act(() => {
      approvePromise = result.current.handleApproveAgentRun({
        runId: 'run-res-1',
        approvedToolCallIds: [],
        modifiedArgsByToolCallId: {},
      });
    });
    currentSessionId = 'session-other';
    await act(async () => {
      resolveConflict({
        ok: false,
        status: 'error',
        runId: 'run-res-1',
        sessionId: 'session-origin',
        assistantMessageId: 'asst-resume-1',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 10 },
        error: { code: 'version_conflict', message: '版本冲突', retryable: false },
      });
      await approvePromise;
    });
    expect(setRunConflict).not.toHaveBeenCalled();
    expect(onWriteFeedback).not.toHaveBeenCalled();
    expect(removePendingRun).not.toHaveBeenCalled();

    unmount();
    resetActiveRunRegistryForTests();
  });

  it('forwards replacedFinalReply on stream flush, delivers adopted incognito completion, and unlocks adopted surface on watchdog timeout', async () => {
    const { getActiveRun, resetActiveRunRegistryForTests } = await import('./aiActiveRunRegistry');
    resetActiveRunRegistryForTests();
    mocks.runAgentTurnThroughBridge.mockReset();

    // 1) STR-12: replace-final-reply forwards replacedFinalReply to streaming message and clears on subsequent text-delta
    const incognitoSessionId = 'incognito:adopt-1';
    let messages: AIChatMessage[] = [];
    const upsertPendingRun = vi.fn();
    const applyClarifications = vi.fn();
    const prependExecutions = vi.fn();
    const enqueueUndoableActions = vi.fn();
    const openInspector = vi.fn();
    const onWriteFeedback = vi.fn();

    const makeStubStore = () => ({
      get chatSession() {
        return {
          id: incognitoSessionId,
          title: '无痕对话',
          source: 'ai-assistant' as const,
          topicKey: 'source:ai-assistant',
          activeDate: '2026-12-22',
          runtimeSettings: { mode: 'standard' as const, model: 'deepseek-chat' },
          toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
          createdAt: '2026-12-22T10:00:00.000Z',
          updatedAt: '2026-12-22T10:00:00.000Z',
          archivedAt: null,
        };
      },
      activeSession: null,
      get messages() {
        return messages;
      },
      executions: [],
      persistedExecutions: [],
      clarifications: [],
      sessions: [],
      composerText: '',
      activeQuickMode: null,
      activeChatModel: 'deepseek-chat',
      chatRuntimeSettings: { mode: 'standard' as const, model: 'deepseek-chat' },
      chatToolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      incognito: true,
      activeEntryContext: null,
      effectiveActiveDate: '2026-12-22',
      getSnapshot: () => ({
        chatSession: { id: incognitoSessionId, title: '无痕对话', source: 'ai-assistant' as const, createdAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z', archivedAt: null },
        state: {
          activeSession: null,
          messages,
          executions: [],
          persistedExecutions: [],
          clarifications: [],
          composerText: '',
          activeQuickMode: null,
          chatToolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
          incognito: true,
        },
        activeEntryContext: null,
        effectiveActiveDate: '2026-12-22',
        chatRuntimeSettings: { mode: 'standard' as const, model: 'deepseek-chat' },
        activeChatModel: 'deepseek-chat',
        options: { dayStartHour: 4, logicalToday: '2026-12-22' },
      }),
      setComposerText: vi.fn(),
      clearSentComposerDraft: vi.fn(),
      updateMessages: vi.fn((updater: (prev: AIChatMessage[]) => AIChatMessage[]) => {
        messages = updater(messages);
      }),
      patchMessage: vi.fn((id: string, updater: (prev: AIChatMessage) => AIChatMessage) => {
        messages = messages.map((m) => (m.id === id ? updater(m) : m));
      }),
      prependExecutions,
      applyClarifications,
      openInspector,
      persistSessionPatch: vi.fn(async () => ({})),
      emitSurfaceSync: vi.fn(),
      syncCurrentSurfaceSession: vi.fn(),
      refreshSessionsAndExecutions: vi.fn(),
      markSyncTriggeredThisTurn: vi.fn(),
      runSerializedSessionWrite: vi.fn(async (_sid: string, fn: () => Promise<unknown>) => fn()),
      isSessionDeletingOrDeleted: () => false,
    }) as unknown as AIChatSessionStore;

    const approvalStoreStub = {
      pendingRuns: [],
      pendingApprovalDraftsByRunId: {},
      conflictByRunId: {},
      externalWriteLeaseActive: false,
      readOnlyLeaseMessage: null,
      getPendingRunById: () => undefined,
      isIncognitoPendingRun: () => false,
      setPendingRuns: vi.fn(),
      upsertPendingRun,
      removePendingRun: vi.fn(),
      setRunConflict: vi.fn(),
      clearRunConflict: vi.fn(),
      clearRunDraft: vi.fn(),
      acquireRunLock: vi.fn(() => Symbol('lock')),
      releaseRunLock: vi.fn(),
      enqueueUndoableActions,
      resetTransientState: vi.fn(),
    } as unknown as AgentApprovalAndUndoStore;

    let streamDeltaRef: ((e: unknown) => void) | undefined;
    let resolveTurn!: (val: unknown) => void;
    mocks.runAgentTurnThroughBridge.mockImplementationOnce(({ streamHandle }: { streamHandle?: { onDelta?: (e: unknown) => void } }) => {
      streamDeltaRef = streamHandle?.onDelta;
      return new Promise((resolve) => {
        resolveTurn = resolve;
      });
    });

    const firstHook = renderHook(() => useAgentTurnRunner({
      ownerId: 'incognito-owner-1',
      sessionStore: makeStubStore(),
      approvalStore: approvalStoreStub,
      settings: makeStubSettings(),
      secretStatus: makeStubSecretStatus(),
      providerPresetId: 'deepseek',
      normalizedBaseUrl: 'https://api.deepseek.com',
      streamingEnabled: true,
      onWriteFeedback,
    }));

    let sendPromise!: Promise<void>;
    act(() => {
      sendPromise = firstHook.result.current.sendMessage('测试无痕接管');
    });
    act(() => {
      streamDeltaRef?.({ runId: 'r-inc', kind: 'replace-final-reply', payload: '修正后的完整正文', at: '2026-12-22T10:00:01.000Z' });
    });
    expect((messages.find((m) => m.role === 'assistant') as AIChatMessage & { replacedFinalReply?: boolean })?.replacedFinalReply).toBe(true);
    expect(getActiveRun(incognitoSessionId)?.snapshot.replacedFinalReply).toBe(true);

    // 卸载原表面，模拟切页后回到无痕会话并由新表面接管
    firstHook.unmount();
    const secondHook = renderHook(() => useAgentTurnRunner({
      ownerId: 'incognito-owner-2',
      sessionStore: makeStubStore(),
      approvalStore: approvalStoreStub,
      settings: makeStubSettings(),
      secretStatus: makeStubSecretStatus(),
      providerPresetId: 'deepseek',
      normalizedBaseUrl: 'https://api.deepseek.com',
      streamingEnabled: true,
      onWriteFeedback,
    }));
    expect(secondHook.result.current.chatBusy).toBe(true);

    const finalMsg = messages.find((m) => m.role === 'assistant')!;
    const pendingRun = {
      runId: 'inc-pending-1',
      sessionId: incognitoSessionId,
      assistantMessageId: finalMsg.id,
      status: 'awaiting_approval' as const,
      pendingActions: [],
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2026-12-22T10:00:00.000Z',
      updatedAt: '2026-12-22T10:00:01.000Z',
    };
    const clarification = {
      id: 'clr-inc-1',
      kind: 'target-choice' as const,
      question: { id: 'q-inc-1', question: '哪天？', selectionMode: 'single' as const, options: [] },
      relatedProposalIds: [],
      relatedCandidatePaths: [],
      status: 'pending' as const,
      allowFreeform: true,
    };

    await act(async () => {
      resolveTurn({
        result: {
          ok: true,
          status: 'awaiting_approval',
          runId: 'r-inc',
          sessionId: incognitoSessionId,
          assistantMessageId: finalMsg.id,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '已为你准备好无痕结果',
          toolTrace: [],
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 250 },
        },
        userMessage: messages.find((m) => m.role === 'user')!,
        assistantMessage: {
          ...finalMsg,
          status: 'complete',
          text: '已为你准备好无痕结果',
          blocks: [{ kind: 'text', text: '已为你准备好无痕结果' }],
        },
        pendingRun,
        clarification,
        cancelled: false,
      });
      await sendPromise;
    });

    expect(secondHook.result.current.chatBusy).toBe(false);
    expect(messages.find((m) => m.role === 'assistant')?.text).toBe('已为你准备好无痕结果');
    expect((messages.find((m) => m.role === 'assistant') as AIChatMessage & { replacedFinalReply?: boolean })?.replacedFinalReply).toBeUndefined();
    expect(upsertPendingRun).toHaveBeenCalledWith(pendingRun, true);
    expect(applyClarifications).toHaveBeenCalled();
    secondHook.unmount();

    // 2) Watchdog timeout completes active run in registry so adopted surface unlocks cleanly
    vi.useFakeTimers();
    try {
      mocks.runAgentTurnThroughBridge.mockImplementationOnce(() => new Promise(() => undefined));
      messages = [];
      const hangFirst = renderHook(() => useAgentTurnRunner({
        ownerId: 'hang-owner-1',
        sessionStore: makeStubStore(),
        approvalStore: approvalStoreStub,
        settings: makeStubSettings(),
        secretStatus: makeStubSecretStatus(),
        providerPresetId: 'deepseek',
        normalizedBaseUrl: 'https://api.deepseek.com',
        streamingEnabled: true,
        onWriteFeedback,
      }));
      act(() => {
        void hangFirst.result.current.sendMessage('测试挂死解锁');
      });
      hangFirst.unmount();
      const hangSecond = renderHook(() => useAgentTurnRunner({
        ownerId: 'hang-owner-2',
        sessionStore: makeStubStore(),
        approvalStore: approvalStoreStub,
        settings: makeStubSettings(),
        secretStatus: makeStubSecretStatus(),
        providerPresetId: 'deepseek',
        normalizedBaseUrl: 'https://api.deepseek.com',
        streamingEnabled: true,
        onWriteFeedback,
      }));
      expect(hangSecond.result.current.chatBusy).toBe(true);
      act(() => {
        vi.advanceTimersByTime(180_500);
      });
      expect(getActiveRun(incognitoSessionId)).toBeUndefined();
      expect(hangSecond.result.current.chatBusy).toBe(false);
      expect(messages.find((m) => m.role === 'assistant')?.status).toBe('failed');
      hangSecond.unmount();
    } finally {
      vi.useRealTimers();
    }
    resetActiveRunRegistryForTests();
  });
});
