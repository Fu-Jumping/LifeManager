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
}));

vi.mock('../../../services/aiAgentBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/aiAgentBridge')>();
  return {
    ...actual,
    isAgentRuntimeAvailable: () => true,
    runAgentTurnThroughBridge: mocks.runAgentTurnThroughBridge,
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

import { useAgentTurnRunner } from './useAgentTurnRunner';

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
});
