import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import AIAssistantPage from './index';
import {
  applyChatCollectionMutation,
  readFromChatCollections,
  type ChatCollectionMutation,
  type ChatCollectionReadRequest,
  type ChatCollectionsSnapshot,
} from '../../shared/ai/chatCollections';
import { AI_ASSISTANT_DRAFT_STORAGE_KEY } from '../../services/aiAssistantDraftStorage';
import { resetRawDbSnapshotForTests } from '../../services/dbSnapshot';
import type { AgentPendingRunSummary, AgentRunInput, AgentRunResult } from '../../types/aiAgent';
import type { AgentMemoryCenterSnapshot } from '../../types/aiMemory';
import type { AIChatStreamEvent } from '../../types/aiStream';

const {
  readSettingsSnapshotMock,
  readStatusMock,
  aiModelDiscoveryListModelsMock,
  readAllTasksMock,
  readAllJournalsMock,
  readAllWeeklyReviewsMock,
  readAllMemoryCardsMock,
  parseInputMock,
  runCoachMock,
  runFreeformChatMock,
  runReflectionMock,
  cancelRunMock,
  confirmTaskCandidateMock,
  saveReflectionLetterMock,
  listActiveReflectionLettersMock,
} = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
  readStatusMock: vi.fn(),
  aiModelDiscoveryListModelsMock: vi.fn(),
  readAllTasksMock: vi.fn(),
  readAllJournalsMock: vi.fn(),
  readAllWeeklyReviewsMock: vi.fn(),
  readAllMemoryCardsMock: vi.fn(),
  parseInputMock: vi.fn(),
  runCoachMock: vi.fn(),
  runFreeformChatMock: vi.fn(),
  runReflectionMock: vi.fn(),
  cancelRunMock: vi.fn(async () => true),
  confirmTaskCandidateMock: vi.fn(),
  saveReflectionLetterMock: vi.fn(),
  listActiveReflectionLettersMock: vi.fn(async () => []),
}));

vi.mock('../../services/settingsSnapshot', () => ({
  readSettingsSnapshot: readSettingsSnapshotMock,
}));

vi.mock('../../services/aiSecretStore', () => ({
  AI_SECRET_STATUS_CHANGED_EVENT: 'lifemanager:ai-secret-status-changed',
  aiSecretStore: {
    readStatus: readStatusMock,
  },
}));

vi.mock('../../services/aiModelDiscovery', () => ({
  aiModelDiscoveryService: {
    listModels: (...args: unknown[]) => aiModelDiscoveryListModelsMock(...args),
  },
}));

vi.mock('../../services/aiClient', () => ({
  aiClientService: {
    parseInput: parseInputMock,
    runCoach: runCoachMock,
    runFreeformChat: runFreeformChatMock,
    runReflection: runReflectionMock,
    cancelRun: cancelRunMock,
  },
}));

vi.mock('../../repositories/taskRepository', () => ({
  taskRepository: {
    readAll: readAllTasksMock,
    findById: vi.fn(async () => undefined),
  },
}));

vi.mock('../../repositories/journalRepository', () => ({
  journalRepository: {
    readAll: readAllJournalsMock,
  },
}));

vi.mock('../../repositories/weeklyReviewRepository', () => ({
  weeklyReviewRepository: {
    readAll: readAllWeeklyReviewsMock,
  },
}));

vi.mock('../../repositories/aiMemoryRepository', () => ({
  aiMemoryRepository: {
    readAll: readAllMemoryCardsMock,
  },
}));

vi.mock('../../commands/reflectionLetters', () => ({
  saveReflectionLetter: saveReflectionLetterMock,
  listActiveReflectionLetters: listActiveReflectionLettersMock,
  updateReflectionLetterAction: vi.fn(async () => ({ changed: true })),
  getReflectionLetterByWeek: vi.fn(async () => undefined),
}));

vi.mock('../../commands/aiAssistant', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../commands/aiAssistant')>();
  return {
    ...original,
    confirmTaskCandidate: confirmTaskCandidateMock,
  };
});

const createEmptyDbSnapshot = (): ChatCollectionsSnapshot & Record<string, unknown> => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  reflectionLetters: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiMemoryCards: [],
  settings: { general: {}, interface: {}, ai: {} },
});

const emptyMemorySnapshot: AgentMemoryCenterSnapshot = {
  generatedAt: '2026-12-17T08:00:00.000Z',
  profileFields: [],
  pendingProposals: [],
  memories: [],
  softCommitments: [],
};

const setupElectronApi = (
  dbSnapshot: ChatCollectionsSnapshot & Record<string, unknown>,
  options: {
    withAgentRuntime?: boolean;
    pendingRuns?: AgentPendingRunSummary[];
    aiAgentRun?: (input: AgentRunInput) => Promise<AgentRunResult>;
    aiAgentResume?: (input: { runId: string }) => Promise<AgentRunResult>;
    aiAgentReject?: (input: { runId: string }) => Promise<unknown>;
    subscribers?: Map<string, (event: AIChatStreamEvent) => void>;
  } = {},
) => {
  const pendingRuns = options.pendingRuns ?? [];
  const api: Record<string, unknown> = {
    dbRead: vi.fn(async () => dbSnapshot),
    dbUpdate: vi.fn(async (key: string, value: unknown) => {
      dbSnapshot[key] = value;
      return dbSnapshot;
    }),
    dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) =>
      readFromChatCollections(dbSnapshot, req)),
    dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
      const applied = applyChatCollectionMutation(dbSnapshot, mutation);
      Object.assign(dbSnapshot, applied.collections);
      return {
        changedKeys: applied.changedKeys,
        collections: applied.collections,
      };
    }),
  };

  if (options.withAgentRuntime) {
    api.aiAgentRun = vi.fn(async (input: AgentRunInput) => {
      if (options.aiAgentRun) {
        return options.aiAgentRun(input);
      }
      return {
        ok: true,
        status: 'completed',
        runId: input.runId ?? 'run-default',
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '默认回复',
        toolTrace: [],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
        error: null,
      } satisfies AgentRunResult;
    });
    api.aiAgentResume = vi.fn(async (input: { runId: string }) => {
      if (options.aiAgentResume) {
        return options.aiAgentResume(input);
      }
      return {
        ok: true,
        status: 'completed',
        runId: input.runId,
        sessionId: 's',
        assistantMessageId: 'a',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '已完成',
        toolTrace: [],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
        error: null,
      };
    });
    api.aiAgentReject = vi.fn(async (input: { runId: string }) => {
      if (options.aiAgentReject) {
        return options.aiAgentReject(input);
      }
      return { ok: true, runId: input.runId, status: 'rejected', message: 'ok' };
    });
    api.aiAgentListPending = vi.fn(async (sessionId?: string) =>
      sessionId ? pendingRuns.filter((run) => run.sessionId === sessionId) : [...pendingRuns]);
    api.aiAgentUndo = vi.fn(async () => ({ ok: true, message: '已撤销' }));
    api.aiStreamSubscribe = vi.fn((runId: string, cb: (evt: AIChatStreamEvent) => void) => {
      options.subscribers?.set(runId, cb);
      return () => options.subscribers?.delete(runId);
    });
    api.aiMemoryGetSnapshot = vi.fn(async () => emptyMemorySnapshot);
    api.aiProfileUpsert = vi.fn(async () => ({ ok: true }));
    api.aiProfileSetLock = vi.fn(async () => ({ ok: true }));
    api.aiProfileResolveProposal = vi.fn(async () => ({ ok: true }));
    api.aiMemoryUpdate = vi.fn(async () => ({ ok: true }));
    api.aiMemoryForget = vi.fn(async () => ({ ok: true, forgotten: true }));
    api.aiMemoryConsolidate = vi.fn(async () => ({
      scannedJournals: 0,
      scannedReviews: 0,
      extractedFacts: 0,
      promotedSemantic: 0,
      proposedProfileUpdates: 0,
      archivedByDecay: 0,
      skippedExcluded: 0,
      ranAt: '2026-12-17T08:00:00.000Z',
    }));
  }

  (window as typeof window & { electronAPI?: unknown }).electronAPI = api;
  return api;
};

describe('AIAssistant bugfixes (AI-01 ~ AI-09)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetRawDbSnapshotForTests();
    readSettingsSnapshotMock.mockResolvedValue({
      general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
      interface: {},
      diet: { dailyWaterGoal: 2000 },
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        enableStreaming: false,
        allowWellnessWrites: true,
      },
    });
    readStatusMock.mockResolvedValue({
      hasKey: true,
      secretVersion: 1,
      available: true,
    });
    aiModelDiscoveryListModelsMock.mockResolvedValue({
      ok: true,
      models: [{ id: 'gpt-4.1-mini' }],
      source: 'preset',
    });
    readAllTasksMock.mockResolvedValue([]);
    readAllJournalsMock.mockResolvedValue({});
    readAllWeeklyReviewsMock.mockResolvedValue([]);
    readAllMemoryCardsMock.mockResolvedValue([]);
    confirmTaskCandidateMock.mockResolvedValue({
      task: { id: 'created-task-1', title: '同步锁任务' },
      tasks: [{ id: 'created-task-1', title: '同步锁任务' }],
      created: true,
    });
    saveReflectionLetterMock.mockResolvedValue({
      letter: null,
      letters: [],
      created: true,
    });
  });

  it('AI-01: prevents same-tick double confirmation and unlocks immediately if synchronous error happens', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    setupElectronApi(dbSnapshot, { withAgentRuntime: false });

    let releaseFirstConfirm: (() => void) | null = null;
    confirmTaskCandidateMock
      .mockImplementationOnce(() => {
        throw new Error('同步抛出异常');
      })
      .mockImplementationOnce(() => new Promise((resolve) => {
        releaseFirstConfirm = () => resolve({
          task: { id: 'created-task-2', title: '同步锁任务' },
          tasks: [],
          created: true,
        });
      }));

    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-12-17T08:00:00.000Z',
      latencyMs: 10,
      message: 'ok',
      warnings: [],
      error: null,
      parsed: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [{ title: '同步锁任务', isDailyPlan: false }],
        taskUpdates: [],
        projectProgressCandidates: [],
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        memoryDrafts: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        waterCandidate: null,
      },
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '记一条任务' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('同步锁任务')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(await screen.findByRole('tab', { name: '候选' }));
    });

    const createBtn = await screen.findByRole('button', { name: '创建任务' });
    // 第一次点击触发同步抛错，不应永久锁死
    await act(async () => {
      fireEvent.click(createBtn);
    });
    expect(await screen.findByText('同步抛出异常')).toBeInTheDocument();
    expect(createBtn).not.toBeDisabled();

    // 同一 tick 连续两次点击：同步 ref 锁拦截第二次调用
    await act(async () => {
      fireEvent.click(createBtn);
      fireEvent.click(createBtn);
    });
    expect(confirmTaskCandidateMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      releaseFirstConfirm?.();
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '创建任务' })).not.toBeInTheDocument();
    });
  });

  it('AI-02: renders return-to-source and workbench settings DSButtons with FigmaIcon', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    setupElectronApi(dbSnapshot, { withAgentRuntime: false });

    const onReturnToSource = vi.fn();
    const onOpenSettings = vi.fn();
    const entryContext = {
      requestId: 'req-ai-02',
      source: 'daily-summary' as const,
      currentPage: 'daily-summary' as const,
      sourceLabel: '每日总结',
      description: '从每日总结进入',
    };

    const { rerender } = render(
      <AntdApp>
        <AIAssistantPage
          surfaceMode="workbench"
          entryContext={entryContext}
          onReturnToSource={onReturnToSource}
          onOpenSettings={onOpenSettings}
        />
      </AntdApp>,
    );

    const returnBtn = await screen.findByTestId('ai-topbar-return-source-btn');
    expect(returnBtn).toHaveClass('aiwb-top-link');
    expect(returnBtn).toHaveTextContent('返回原页面');
    expect(screen.queryByTestId('ai-topbar-settings-btn')).not.toBeInTheDocument();

    fireEvent.click(returnBtn);
    expect(onReturnToSource).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'req-ai-02',
      source: 'daily-summary',
    }));

    fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
    fireEvent.click(await screen.findByTestId('ai-chat-model-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    rerender(
      <AntdApp>
        <AIAssistantPage
          surfaceMode="drawer"
          entryContext={entryContext}
          onReturnToSource={onReturnToSource}
          onOpenSettings={onOpenSettings}
        />
      </AntdApp>,
    );

    expect(screen.queryByTestId('ai-topbar-return-source-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-topbar-settings-btn')).not.toBeInTheDocument();
  });

  it('AI-03: syncs messages, proposals, clarifications, and pendingAgentRuns on lifemanager:ai-surface-sync when idle and skips when busy', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const initialSession = {
      id: 'session-sync-1',
      title: '同步会话',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-17',
      runtimeSettings: {
        mode: 'standard' as const,
        model: 'gpt-4.1-mini',
        temperature: 0.7,
        topP: 1,
        streaming: false,
        reasoningEffort: 'default' as const,
        replyLength: 'detailed' as const,
        autoCollapseThinking: true,
      },
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      createdAt: '2026-12-17T08:00:00.000Z',
      updatedAt: '2026-12-17T08:00:00.000Z',
      archivedAt: null,
    };
    dbSnapshot.aiChatSessions = [initialSession];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-initial-1',
        sessionId: 'session-sync-1',
        role: 'assistant',
        createdAt: '2026-12-17T08:01:00.000Z',
        text: '初始欢迎消息',
        blocks: [{ kind: 'text', text: '初始欢迎消息' }],
        status: 'complete',
      },
    ];

    const pendingRunsStore: AgentPendingRunSummary[] = [];
    let releaseBusyRun: (() => void) | null = null;
    setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      pendingRuns: pendingRunsStore,
      aiAgentRun: vi.fn(async (input: AgentRunInput) => {
        await new Promise<void>((resolve) => {
          releaseBusyRun = resolve;
        });
        return {
          ok: true,
          status: 'completed',
          runId: input.runId ?? 'run-busy',
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '当前生成完成',
          toolTrace: [],
          usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
          error: null,
        };
      }),
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    expect(await screen.findByText('初始欢迎消息')).toBeInTheDocument();

    // 模拟另一个形态写入了新消息、提案、澄清和待审批操作
    dbSnapshot.aiChatSessions = [
      {
        ...initialSession,
        clarifications: [
          {
            id: 'clar-sync-1',
            kind: 'clarification',
            status: 'pending',
            question: {
              id: 'clar-sync-1',
              question: '同步过来的澄清问题？',
              options: [{ id: 'opt-1', label: '选项一' }],
              allowFreeform: true,
            },
            relatedProposalIds: [],
            createdAt: '2026-12-17T08:05:00.000Z',
          },
        ],
      },
    ];
    dbSnapshot.aiChatMessages = [
      ...(dbSnapshot.aiChatMessages as unknown[]),
      {
        id: 'msg-synced-2',
        sessionId: 'session-sync-1',
        role: 'assistant',
        createdAt: '2026-12-17T08:05:00.000Z',
        text: '抽屉形态刚生成的新回复',
        blocks: [
          { kind: 'text', text: '抽屉形态刚生成的新回复' },
          { kind: 'action-proposal', proposalIds: ['prop-sync-1'] },
        ],
        status: 'complete',
      },
    ];
    dbSnapshot.aiActionProposals = [
      {
        id: 'prop-sync-1',
        sessionId: 'session-sync-1',
        messageId: 'msg-synced-2',
        toolName: 'task.create',
        title: '同步过来的提案',
        summary: '同步提案摘要',
        arguments: {},
        riskLevel: 'low',
        executionMode: 'confirm',
        confidence: 0.9,
        targetRefs: [],
        createdAt: '2026-12-17T08:05:00.000Z',
        status: 'pending',
      },
    ];
    pendingRunsStore.push({
      runId: 'run-sync-pending',
      sessionId: 'session-sync-1',
      assistantMessageId: 'msg-synced-2',
      status: 'awaiting_approval',
      expiresAt: '2026-12-18T08:05:00.000Z',
      createdAt: '2026-12-17T08:05:00.000Z',
      updatedAt: '2026-12-17T08:05:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-sync-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '同步待确认动作',
          summary: '同步审批说明',
          args: { title: '同步任务' },
          expectedVersions: [],
          idempotencyKey: 'idem-sync-1',
        },
      ],
    });

    await act(async () => {
      window.dispatchEvent(new CustomEvent('lifemanager:ai-surface-sync'));
    });

    expect(await screen.findByText('抽屉形态刚生成的新回复')).toBeInTheDocument();
    expect(screen.getAllByText('同步过来的提案').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('同步过来的澄清问题？')).toBeInTheDocument();
    expect(screen.getAllByText('同步待确认动作').length).toBeGreaterThanOrEqual(1);

    // 若当前实例正在生成中，同步事件不应覆盖当前生成流
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '正在生成的新问题' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('正在生成的新问题')).toBeInTheDocument();

    dbSnapshot.aiChatMessages = [
      ...(dbSnapshot.aiChatMessages as unknown[]),
      {
        id: 'msg-should-not-overwrite-busy',
        sessionId: 'session-sync-1',
        role: 'assistant',
        createdAt: '2026-12-17T08:10:00.000Z',
        text: '不应覆盖在途生成的消息',
        blocks: [{ kind: 'text', text: '不应覆盖在途生成的消息' }],
        status: 'complete',
      },
    ];

    await act(async () => {
      window.dispatchEvent(new CustomEvent('lifemanager:ai-surface-sync'));
    });
    expect(screen.queryByText('不应覆盖在途生成的消息')).not.toBeInTheDocument();
    expect(screen.getByText('正在生成的新问题')).toBeInTheDocument();

    await act(async () => {
      releaseBusyRun?.();
    });
    expect(await screen.findByText('当前生成完成')).toBeInTheDocument();
  });

  it('AI-04: aligns taskIds by original surviving index in handleIgnoreAllCandidates so remaining task does not inherit deleted editing state', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    setupElectronApi(dbSnapshot, { withAgentRuntime: false });

    parseInputMock
      .mockResolvedValueOnce({
        ok: true,
        providerPreset: 'openai',
        providerKind: 'openai-compatible',
        normalizedBaseUrl: 'https://api.openai.com/v1',
        normalizedModel: 'gpt-4.1-mini',
        surface: 'responses',
        readiness: 'green',
        parsedAt: '2026-12-17T08:00:00.000Z',
        latencyMs: 10,
        message: 'ok',
        warnings: [],
        error: null,
        parsed: {
          clarifications: [],
          clarificationQuestions: [],
          tasks: [
            { title: '第一条任务A', isDailyPlan: false },
          ],
          taskUpdates: [],
          projectProgressCandidates: [],
          focusCandidates: [],
          dietCandidates: [],
          habitRecordCandidates: [],
          habitCandidates: [],
          memoryDrafts: [],
          dailySummaryDraft: null,
          weeklyReviewDraft: null,
          sleepCandidate: null,
          waterCandidate: null,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        providerPreset: 'openai',
        providerKind: 'openai-compatible',
        normalizedBaseUrl: 'https://api.openai.com/v1',
        normalizedModel: 'gpt-4.1-mini',
        surface: 'responses',
        readiness: 'green',
        parsedAt: '2026-12-17T08:00:00.000Z',
        latencyMs: 10,
        message: 'ok',
        warnings: [],
        error: null,
        parsed: {
          clarifications: [],
          clarificationQuestions: [],
          tasks: [
            { title: '第一条任务A', isDailyPlan: false },
            { title: '第二条任务B', isDailyPlan: false },
          ],
          taskUpdates: [],
          projectProgressCandidates: [],
          focusCandidates: [],
          dietCandidates: [],
          habitRecordCandidates: [],
          habitCandidates: [],
          memoryDrafts: [],
          dailySummaryDraft: null,
          weeklyReviewDraft: null,
          sleepCandidate: null,
          waterCandidate: null,
        },
      });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    // 第1轮先生成仅含任务A的消息（其消息块内「忽略」按钮只带任务A）
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '记一条任务A' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('第一条任务A')).toBeInTheDocument();

    // 第2轮右栏更新为任务A + 任务B
    const nextTextbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(nextTextbox, { target: { value: '记两条任务A和B' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('tab', { name: '候选' }));
    });
    expect(await screen.findByText('第二条任务B')).toBeInTheDocument();

    // 打开第一条任务A（index 0）的编辑态；第二条任务B（index 1）保持非编辑态
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-task-toggle-edit-0'));
    });
    expect(screen.getByTestId('ai-task-title-0')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-task-title-1')).not.toBeInTheDocument();

    // 点击第1轮消息气泡上的「忽略」，只忽略任务A；任务B移到下标0且不应继承任务A的编辑态
    const ignoreButtons = screen.getAllByRole('button', { name: '忽略' });
    await act(async () => {
      fireEvent.click(ignoreButtons[0]!);
    });

    await waitFor(() => {
      expect(screen.queryByDisplayValue('第一条任务A')).not.toBeInTheDocument();
    });
    expect(screen.getByText('第二条任务B')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-task-title-0')).not.toBeInTheDocument();
  });

  it('AI-05: routes weekly reflection requests and quick mode chips directly to aiAgentRun without ReflectionConsentModal', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const api = setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      aiAgentRun: vi.fn(async (input: AgentRunInput) => ({
        ok: true,
        status: 'completed',
        runId: input.runId ?? 'run-weekly-agent',
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '已按你的要求完成本周复盘。',
        toolTrace: [],
        usageSummary: { promptTokens: 10, completionTokens: 20, cachedInputTokens: 0, steps: 1, durationMs: 20 },
        error: null,
      })),
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      await Promise.resolve();
    });

    // 1. 自然语言周复盘：直接进入 Agent 运行时并显式绑定 periodic-reflection，不弹隐私确认窗。
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '复盘一下我这周' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    await waitFor(() => {
      expect(api.aiAgentRun).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('reflection-consent-modal')).not.toBeInTheDocument();
    expect(runReflectionMock).not.toHaveBeenCalled();
    expect((api.aiAgentRun as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatchObject({
      input: '复盘一下我这周',
      explicitSkill: 'periodic-reflection',
      explicitSkillMeta: { hasUserSupplement: true },
    });

    // 2. 通过 `/` 菜单选择扩展模式「精力排期」，保留已输入草稿，发送时透传 explicitSkill 且单轮卸下。
    const activeTextbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(activeTextbox, { target: { value: '优先排上午的高数' } });
    });
    fireEvent.click(screen.getByTestId('ai-composer-slash-trigger'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '精力排期' }));
    expect(await screen.findByTestId('ai-composer-active-mode')).toHaveTextContent('精力排期');
    expect(activeTextbox).toHaveValue('优先排上午的高数');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    await waitFor(() => {
      expect(api.aiAgentRun).toHaveBeenCalledTimes(2);
    });
    expect((api.aiAgentRun as ReturnType<typeof vi.fn>).mock.calls[1]?.[0]).toMatchObject({
      input: '优先排上午的高数',
      explicitSkill: 'task-and-energy-planning',
      explicitSkillMeta: {
        modeId: 'energy-planning',
        modeLabel: '精力排期',
        hasUserSupplement: true,
      },
    });
    expect(screen.queryByTestId('ai-composer-active-mode')).not.toBeInTheDocument();
    expect(screen.getByTestId('ai-msg-mode-badge')).toHaveTextContent('精力排期');
  });

  it('AI-06: retains user bubble with cancellation notice on backend cancelled: true and shows visible error on failure', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const api = setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      aiAgentRun: vi.fn(async (input: AgentRunInput) => {
        if (input.input.includes('触发异常')) {
          throw new Error('智能体通道异常断开');
        }
        return {
          ok: false,
          status: 'cancelled',
          runId: input.runId ?? 'run-backend-cancel',
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '',
          toolTrace: [],
          usageSummary: { promptTokens: 5, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 2 },
          error: null,
        } satisfies AgentRunResult;
      }),
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '后端超时取消的消息' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect((await screen.findAllByText('后端超时取消的消息')).length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText('本次回复已被取消，你可以直接重试或继续提问。')).toBeInTheDocument();
    expect(api.aiAgentRun).toHaveBeenCalledTimes(1);

    // 当底层抛出未捕获异常时落为可见失败消息
    const nextTextbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(nextTextbox, { target: { value: '触发异常请求' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect((await screen.findAllByText('触发异常请求')).length).toBeGreaterThanOrEqual(1);
    expect((await screen.findAllByText('智能体通道异常断开')).length).toBeGreaterThanOrEqual(1);
  });

  it('AI-07: enforces in-flight busy lock and try/catch error feedback for agent run approval and rejection', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    let rejectResume: ((error: Error) => void) | null = null;
    const aiAgentResume = vi.fn(async () => new Promise<AgentRunResult>((_resolve, reject) => {
      rejectResume = reject;
    }));
    const aiAgentReject = vi.fn(async () => {
      throw new Error('拒绝动作失败');
    });

    const pendingRunsStore: AgentPendingRunSummary[] = [];
    setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      pendingRuns: pendingRunsStore,
      aiAgentResume,
      aiAgentReject,
      aiAgentRun: vi.fn(async (input: AgentRunInput) => {
        const pending: AgentPendingRunSummary = {
          runId: input.runId ?? 'run-lock-1',
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          status: 'awaiting_approval',
          expiresAt: '2026-12-18T08:00:00.000Z',
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T08:00:00.000Z',
          pendingActions: [
            {
              toolCallId: 'tc-lock-1',
              toolName: 'task.create',
              riskTier: 'tier_b',
              label: '待锁定动作',
              summary: '确认前需锁按钮',
              args: { title: '锁定测试' },
              expectedVersions: [],
              idempotencyKey: 'idem-lock-1',
            },
          ],
        };
        pendingRunsStore.push(pending);
        return {
          ok: true,
          status: 'awaiting_approval',
          runId: pending.runId,
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '请审批该操作',
          pendingActions: pending.pendingActions,
          toolTrace: [],
          usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
          error: null,
        };
      }),
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '创建一条待审批任务' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    // 流内仅呈轻摘要，点击「在工作台核对并执行」打开右侧工作台后再执行审批
    const openInspectorBtn = await screen.findByRole('button', { name: '在工作台核对并执行' });
    await act(async () => {
      fireEvent.click(openInspectorBtn);
    });
    const approveBtns = await screen.findAllByRole('button', { name: '确认执行' });
    const rejectBtns = await screen.findAllByRole('button', { name: '取消操作' });

    // 在途审批期间，消息流与工作台两处的审批/取消按钮均进入禁用态，连击不会二次调用 resume
    await act(async () => {
      fireEvent.click(approveBtns[0]!);
    });
    expect(aiAgentResume).toHaveBeenCalledTimes(1);
    for (const btn of screen.getAllByRole('button', { name: '确认执行' })) {
      expect(btn).toBeDisabled();
    }
    for (const btn of screen.getAllByRole('button', { name: '取消操作' })) {
      expect(btn).toBeDisabled();
    }

    await act(async () => {
      fireEvent.click(approveBtns[0]!);
    });
    expect(aiAgentResume).toHaveBeenCalledTimes(1);

    // 审批失败时应反馈给用户并解除禁用
    await act(async () => {
      rejectResume?.(new Error('审批通道异常'));
    });
    expect(await screen.findByText('审批通道异常')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '确认执行' })[0]).not.toBeDisabled();

    // 拒绝失败同样兜底反馈并解除禁用
    await act(async () => {
      fireEvent.click(rejectBtns[0]!);
    });
    expect(await screen.findByText('拒绝动作失败')).toBeInTheDocument();
  });

  it('AI-08: keeps incognito turns strictly in-memory across fallback, draft storage, cancel, and approval', async () => {
    localStorage.setItem(AI_ASSISTANT_DRAFT_STORAGE_KEY, JSON.stringify({
      version: 2,
      scopes: {
        'source:ai-assistant': {
          savedAt: '2026-12-17T07:00:00.000Z',
          input: '残留旧草稿',
          followUpInput: '',
          clarificationThread: { baseInput: '', followUps: [] },
          clarificationSelections: {},
          parseResult: null,
          chatComposerText: '残留旧草稿',
        },
      },
    }));

    const dbSnapshot = createEmptyDbSnapshot();
    const api = setupElectronApi(dbSnapshot, { withAgentRuntime: false });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-12-17T08:00:00.000Z',
      latencyMs: 10,
      message: 'ok',
      warnings: [],
      error: null,
      parsed: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        projectProgressCandidates: [],
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        memoryDrafts: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        waterCandidate: null,
      },
    });
    runFreeformChatMock.mockResolvedValue({
      ok: true,
      replyText: '兜底无痕回复',
      repliedAt: '2026-12-17T08:00:00.000Z',
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      latencyMs: 10,
      message: 'ok',
      warnings: [],
      error: null,
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    expect(textbox).toHaveValue('残留旧草稿');

    // 先发送一条正常消息（进入库与候选池/历史）
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我写一段早安问候' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('兜底无痕回复')).toBeInTheDocument();
    const persistedMessageCountBeforeIncognito = (dbSnapshot.aiChatMessages as unknown[]).length;
    expect(persistedMessageCountBeforeIncognito).toBe(2);

    // 切入无痕模式：立即清理残留草稿，后续输入不再写入 localStorage
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    const incognitoBtn = screen.getByTestId('ai-composer-incognito-toggle');
    await act(async () => {
      fireEvent.click(incognitoBtn);
    });
    expect(incognitoBtn).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();

    const liveTextbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(liveTextbox, { target: { value: '再写一段无痕短句' } });
      fireEvent.blur(liveTextbox);
    });
    expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();

    // 发送无痕消息：兜底分支不带任何 history，且完全跳过 persistChatTurnResult 落库
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    await waitFor(() => {
      expect(runFreeformChatMock).toHaveBeenCalledTimes(2);
    });
    const incognitoCallArgs = runFreeformChatMock.mock.calls[1]?.[0];
    expect(incognitoCallArgs?.history ?? []).toEqual([]);
    expect((dbSnapshot.aiChatMessages as unknown[]).length).toBe(persistedMessageCountBeforeIncognito);

    // 即使在无痕态下手动取消生成，也不得将取消记录落库
    let rejectPending: ((err: Error) => void) | null = null;
    runFreeformChatMock.mockImplementationOnce(
      () => new Promise((_resolve, reject) => {
        rejectPending = reject;
      }),
    );
    await act(async () => {
      fireEvent.change(liveTextbox, { target: { value: '写一段待取消的无痕长文' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    const stopBtn = await screen.findByTestId('ai-chat-stop');
    await act(async () => {
      fireEvent.click(stopBtn);
    });
    expect(await screen.findByText('已手动停止本次生成。')).toBeInTheDocument();
    expect((dbSnapshot.aiChatMessages as unknown[]).length).toBe(persistedMessageCountBeforeIncognito);

    await act(async () => {
      rejectPending?.(new Error('late'));
    });
    expect(api.dbChatMutate).not.toHaveBeenCalledWith(expect.objectContaining({
      entity: 'messages',
    }));
  });

  it('AI-08b: skips local history/proposal persistence when approving agent run in incognito mode', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const pendingRunsStore: AgentPendingRunSummary[] = [];
    const aiAgentResume = vi.fn(async (input: { runId: string }) => {
      pendingRunsStore.length = 0;
      return {
        ok: true,
        status: 'completed',
        runId: input.runId,
        sessionId: 'ignored',
        assistantMessageId: 'ignored',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '无痕操作已执行。',
        executedActions: [
          {
            toolCallId: 'tc-incog-1',
            toolName: 'task.create',
            label: '创建无痕审批测试任务',
            resultSummary: '已创建无痕审批测试任务',
          },
        ],
        toolTrace: [],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
        error: null,
      } satisfies AgentRunResult;
    });

    const api = setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      pendingRuns: pendingRunsStore,
      aiAgentResume,
      aiAgentRun: vi.fn(async (input: AgentRunInput) => {
        const pending: AgentPendingRunSummary = {
          runId: input.runId ?? 'incognito-run-1',
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          status: 'awaiting_approval',
          expiresAt: '2026-12-18T08:00:00.000Z',
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T08:00:00.000Z',
          pendingActions: [
            {
              toolCallId: 'tc-incog-1',
              toolName: 'task.create',
              riskTier: 'tier_b',
              label: '创建无痕审批测试任务',
              summary: '创建无痕审批测试任务',
              args: { title: '创建无痕审批测试任务' },
              expectedVersions: [],
              idempotencyKey: 'idem-incog-1',
            },
          ],
        };
        pendingRunsStore.push(pending);
        return {
          ok: true,
          status: 'awaiting_approval',
          runId: pending.runId,
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '需要确认操作。',
          pendingActions: pending.pendingActions,
          toolTrace: [],
          usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
          error: null,
        } satisfies AgentRunResult;
      }),
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-composer-incognito-toggle'));
    });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我新建一个无痕测试任务' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    const openBtn = await screen.findByRole('button', { name: '在工作台核对并执行' });
    await act(async () => {
      fireEvent.click(openBtn);
    });
    const approveButtons = await screen.findAllByRole('button', { name: '确认执行' });
    await act(async () => {
      fireEvent.click(approveButtons[0]!);
    });

    await waitFor(() => {
      expect(api.aiAgentResume).toHaveBeenCalledTimes(1);
    });
    expect(api.dbChatMutate).not.toHaveBeenCalled();
    expect((dbSnapshot.aiChatMessages as unknown[]).length).toBe(0);
    expect((dbSnapshot.aiActionExecutions as unknown[]).length).toBe(0);
  });

  it('AI-09: disables clear-context while generating and resets workbenchState, reflectionConsent, and latestUndoableAction on session switch and new conversation', async () => {
    const session1 = {
      id: 'session-reset-1',
      title: '会话一',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-17',
      runtimeSettings: {
        mode: 'standard' as const,
        model: 'gpt-4.1-mini',
        temperature: 0.7,
        topP: 1,
        streaming: true,
        reasoningEffort: 'default' as const,
        replyLength: 'detailed' as const,
        autoCollapseThinking: true,
      },
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      createdAt: '2026-12-17T08:00:00.000Z',
      updatedAt: '2026-12-17T09:00:00.000Z',
      archivedAt: null,
    };
    const session2 = {
      ...session1,
      id: 'session-reset-2',
      title: '会话二',
      updatedAt: '2026-12-17T08:30:00.000Z',
    };
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [session1, session2];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-s1',
        sessionId: session1.id,
        role: 'assistant',
        createdAt: '2026-12-17T08:01:00.000Z',
        text: '会话一历史',
        blocks: [{ kind: 'text', text: '会话一历史' }],
        status: 'complete',
      },
      {
        id: 'msg-s2',
        sessionId: session2.id,
        role: 'assistant',
        createdAt: '2026-12-17T08:31:00.000Z',
        text: '会话二历史',
        blocks: [{ kind: 'text', text: '会话二历史' }],
        status: 'complete',
      },
    ];

    const subscribers = new Map<string, (event: AIChatStreamEvent) => void>();
    let releaseSecondRun: (() => void) | null = null;
    let callCount = 0;

    setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      subscribers,
      aiAgentRun: vi.fn(async (input: AgentRunInput) => {
        callCount += 1;
        if (callCount === 1) {
          const emit = subscribers.get(input.runId ?? '');
          emit?.({
            runId: input.runId!,
            kind: 'ui-state-snapshot',
            payload: JSON.stringify({
              revision: 1,
              updatedAt: '2026-12-17T09:01:00.000Z',
              dirtyByUser: false,
              artifact: {
                id: 'note-reset-1',
                kind: 'note-draft',
                title: '会话一笔记草稿',
                content: '草稿正文',
              },
            }),
            at: '2026-12-17T09:01:00.000Z',
          });
          return {
            ok: true,
            status: 'completed',
            runId: input.runId!,
            sessionId: input.sessionId,
            assistantMessageId: input.assistantMessageId,
            route: 'agent_loop',
            emotionLevel: 'neutral',
            circadianWindow: 'morning',
            replyText: '已更新工作台草稿并自动记录喝水。',
            toolTrace: [
              {
                toolCallId: 'call-tier-a-reset',
                toolName: 'water.setAmount',
                step: 1,
                riskTier: 'tier_a',
                status: 'succeeded',
                argumentSummary: 'amount=500',
                resultSummary: '已记录饮水 500ml',
                undoToken: 'undo-token-reset',
                durationMs: 3,
              },
            ],
            usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
            error: null,
          };
        }
        await new Promise<void>((resolve) => {
          releaseSecondRun = resolve;
        });
        return {
          ok: true,
          status: 'completed',
          runId: input.runId!,
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '二次生成结束',
          toolTrace: [],
          usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
          error: null,
        };
      }),
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    expect(await screen.findByText('会话一历史')).toBeInTheDocument();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '生成草稿和自动记录' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect(await screen.findByTestId('ai-inspector-workbench-note-draft')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '立即撤销' })).toBeInTheDocument();

    // 切换到会话二：workbenchState 与 latestUndoableAction 必须同步重置
    const sidebarItems = await screen.findAllByTestId('ai-chat-sidebar-item');
    const session2Btn = sidebarItems.find((item) => item.dataset.sessionId === session2.id);
    expect(session2Btn).toBeDefined();
    await act(async () => {
      fireEvent.click(session2Btn!);
    });

    expect(await screen.findByText('会话二历史')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-inspector-workbench-note-draft')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '立即撤销' })).not.toBeInTheDocument();

    // 生成中禁用「清空上下文」按钮
    await act(async () => {
      fireEvent.change(screen.getByRole('textbox', { name: 'AI 输入' }), {
        target: { value: '测试生成中禁用清空' },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    expect(screen.getByRole('menuitem', { name: '清空上下文' })).toBeDisabled();

    await act(async () => {
      releaseSecondRun?.();
    });
    expect(await screen.findByText('二次生成结束')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '清空上下文' })).not.toBeDisabled();

    // 新建对话同样重置工作台态
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-sidebar-new'));
    });
    expect(screen.queryByTestId('ai-inspector-workbench-note-draft')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '立即撤销' })).not.toBeInTheDocument();
  });
});
