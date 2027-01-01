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
import { registerGlobalToastHandler } from '../../services/globalToast';
import type { AgentPendingRunSummary, AgentRunInput, AgentRunResult } from '../../types/aiAgent';
import type { AgentMemoryCenterSnapshot } from '../../types/aiMemory';
import type { AIChatStreamEvent } from '../../types/aiStream';

const {
  readSettingsSnapshotMock,
  readStatusMock,
  aiModelDiscoveryListModelsMock,
  cancelRunMock,
  listActiveReflectionLettersMock,
} = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
  readStatusMock: vi.fn(),
  aiModelDiscoveryListModelsMock: vi.fn(),
  cancelRunMock: vi.fn(async () => true),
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
    cancelRun: cancelRunMock,
  },
}));

vi.mock('../../commands/reflectionLetters', () => ({
  listActiveReflectionLetters: listActiveReflectionLettersMock,
  updateReflectionLetterAction: vi.fn(async () => ({ changed: true })),
  getReflectionLetterByWeek: vi.fn(async () => undefined),
}));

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

  (window as typeof window & { electronAPI?: unknown }).electronAPI =
    api as unknown as Window['electronAPI'];
  return api;
};

describe('AIAssistant bugfixes (AI-02 ~ AI-09 & BUG-05b)', () => {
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
      sourceState: {
        activeDate: '2026-12-17',
      },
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

  it('AI-03: syncs messages, clarifications, and pendingAgentRuns on lifemanager:ai-surface-sync when idle and skips when busy', async () => {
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
      aiAgentRun: vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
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
            kind: 'target-choice',
            status: 'pending',
            question: {
              id: 'clar-sync-1',
              question: '同步过来的澄清问题？',
              selectionMode: 'single',
              options: [{ id: 'opt-1', label: '选项一', contextAppend: '选项一' }],
            },
            relatedProposalIds: [],
            relatedCandidatePaths: [],
            allowFreeform: true,
          },
        ],
      },
    ];
    dbSnapshot.aiChatMessages = [
      ...dbSnapshot.aiChatMessages,
      {
        id: 'msg-synced-2',
        sessionId: 'session-sync-1',
        role: 'assistant' as const,
        createdAt: '2026-12-17T08:05:00.000Z',
        text: '抽屉形态刚生成的新回复',
        blocks: [
          { kind: 'text' as const, text: '抽屉形态刚生成的新回复' },
        ],
        status: 'complete' as const,
      },
    ];
    pendingRunsStore.push({
      runId: 'run-sync-pending',
      sessionId: 'session-sync-1',
      assistantMessageId: 'msg-synced-2',
      status: 'awaiting_approval',
      expiresAt: '2099-01-01T00:00:00.000Z',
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
    // STR-21: 若会话仍有挂起审批卡，先确认放弃旧待确认再发起新生成
    const supersedeBtn = screen.queryByTestId('ai-pending-approval-supersede-btn');
    if (supersedeBtn) {
      await act(async () => {
        fireEvent.click(supersedeBtn);
      });
    }
    expect(await screen.findByText('正在生成的新问题')).toBeInTheDocument();

    dbSnapshot.aiChatMessages = [
      ...dbSnapshot.aiChatMessages,
      {
        id: 'msg-should-not-overwrite-busy',
        sessionId: 'session-sync-1',
        role: 'assistant' as const,
        createdAt: '2026-12-17T08:10:00.000Z',
        text: '不应覆盖在途生成的消息',
        blocks: [{ kind: 'text' as const, text: '不应覆盖在途生成的消息' }],
        status: 'complete' as const,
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

  it('AI-05: routes weekly reflection requests and quick mode chips directly to aiAgentRun without ReflectionConsentModal', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const api = setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      aiAgentRun: vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => ({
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

    // 1. 自然语言周复盘：直接进入 Agent 运行时并显式绑定 reflection-and-insights，不弹隐私确认窗。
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
    expect((api.aiAgentRun as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatchObject({
      input: '复盘一下我这周',
      explicitSkill: 'reflection-and-insights',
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
      explicitSkill: 'planning-and-study',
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
      aiAgentRun: vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
        const pending: AgentPendingRunSummary = {
          runId: input.runId ?? 'run-lock-1',
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          status: 'awaiting_approval',
          expiresAt: '2099-01-01T00:00:00.000Z',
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

    // 流内展示可勾选卡片与「在工作台细调」入口，点击打开右侧工作台后再执行审批
    const openInspectorBtn = await screen.findByRole('button', { name: '在工作台细调' });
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

  it('AI-08: keeps incognito turns strictly in-memory across agent turns, draft storage, and cancel', async () => {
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
    let rejectPending: ((err: Error) => void) | null = null;
    let callIndex = 0;
    const aiAgentRun = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
      callIndex += 1;
      if (callIndex === 3) {
        return new Promise<AgentRunResult>((_resolve, reject) => {
          rejectPending = reject;
        });
      }
      return {
        ok: true,
        status: 'completed',
        runId: input.runId ?? `run-incognito-${callIndex}`,
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: callIndex === 1 ? '正常持久化回复' : '无痕不落库回复',
        toolTrace: [],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
        error: null,
      };
    });
    const api = setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      aiAgentRun,
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    expect(textbox).toHaveValue('残留旧草稿');

    // 先发送一条正常消息（进入本地会话存储）
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我写一段早安问候' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('正常持久化回复')).toBeInTheDocument();
    const persistedMessageCountBeforeIncognito = (dbSnapshot.aiChatMessages as unknown[]).length;
    expect(persistedMessageCountBeforeIncognito).toBe(2);

    // 切入无痕模式：立即清理残留草稿，后续输入不再写入 localStorage（STR-29 重置欢迎页后重开工具菜单断言）
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    const incognitoBtn = screen.getByTestId('ai-composer-incognito-toggle');
    await act(async () => {
      fireEvent.click(incognitoBtn);
    });
    expect(screen.getByTestId('ai-composer-flag-incognito')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    expect(screen.getByTestId('ai-composer-incognito-toggle')).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();

    const liveTextbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(liveTextbox, { target: { value: '再写一段无痕短句' } });
      fireEvent.blur(liveTextbox);
    });
    expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();

    // 发送无痕消息：不带历史、携带 incognito: true，且完全跳过 persistChatTurnResult 落库
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    await waitFor(() => {
      expect(aiAgentRun).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText('无痕不落库回复')).toBeInTheDocument();
    const incognitoCallArgs = aiAgentRun.mock.calls[1]?.[0];
    expect(incognitoCallArgs?.incognito).toBe(true);
    expect(incognitoCallArgs?.history ?? []).toEqual([]);
    expect((dbSnapshot.aiChatMessages as unknown[]).length).toBe(persistedMessageCountBeforeIncognito);

    // 即使在无痕态下手动取消生成，也不得将取消记录落库（回复落定后 ChatShell 切换为流式底栏，需重查输入框）
    const mutateCountBeforeCancel = (api.dbChatMutate as ReturnType<typeof vi.fn>).mock.calls.length;
    const streamTextbox = screen.getByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(streamTextbox, { target: { value: '写一段待取消的无痕长文' } });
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
    expect((api.dbChatMutate as ReturnType<typeof vi.fn>).mock.calls.length).toBe(mutateCountBeforeCancel);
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
        toolTrace: [
          {
            toolCallId: 'tc-incog-1',
            toolName: 'task.create',
            step: 1,
            riskTier: 'tier_b',
            status: 'succeeded',
            argumentSummary: '创建无痕审批测试任务',
            resultSummary: '已创建无痕审批测试任务',
            undoToken: 'undo-incog-1',
            durationMs: 2,
          },
        ],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
        error: null,
      } satisfies AgentRunResult;
    });

    const api = setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      pendingRuns: pendingRunsStore,
      aiAgentResume,
      aiAgentRun: vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
        const pending: AgentPendingRunSummary = {
          runId: input.runId ?? 'incognito-run-1',
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          status: 'awaiting_approval',
          expiresAt: '2099-01-01T00:00:00.000Z',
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

    const openBtn = await screen.findByRole('button', { name: '在工作台细调' });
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
      aiAgentRun: vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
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

    expect(await screen.findByTestId('ai-completed-action-undo-agent-exec:call-tier-a-reset')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-quick-undo-banner')).not.toBeInTheDocument();

    // 切换到会话二：会话一的成果卡片与瞬态撤销态不跨会话泄漏
    const sidebarItems = await screen.findAllByTestId('ai-chat-sidebar-item');
    const session2Btn = sidebarItems.find((item) => item.dataset.sessionId === session2.id);
    expect(session2Btn).toBeDefined();
    await act(async () => {
      fireEvent.click(session2Btn!);
    });

    expect(await screen.findByText('会话二历史')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-completed-actions-card')).not.toBeInTheDocument();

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

    // 新建对话同样重置瞬态成果与撤销栈
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-sidebar-new'));
    });
    expect(screen.queryByTestId('ai-completed-actions-card')).not.toBeInTheDocument();
  });

  it('BUG-05b: skips redundant DB/memory refreshes while surface is inactive and reliably resyncs messages & pending runs on false -> true activation', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const initialSession = {
      id: 'session-drawer-sync-1',
      title: '抽屉同步会话',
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
        id: 'msg-drawer-init-1',
        sessionId: 'session-drawer-sync-1',
        role: 'assistant',
        createdAt: '2026-12-17T08:01:00.000Z',
        text: '抽屉首次打开时的消息',
        blocks: [{ kind: 'text', text: '抽屉首次打开时的消息' }],
        status: 'complete',
      },
    ];

    const pendingRunsStore: AgentPendingRunSummary[] = [];
    const hubListeners = new Set<() => void>();
    const aiMemoryGetSnapshotMock = vi.fn(async () => ({
      generatedAt: '2026-12-17T08:00:00.000Z',
      profileFields: [],
      pendingProposals: [],
      memories: [],
      softCommitments: [],
    }));
    setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      pendingRuns: pendingRunsStore,
    });
    const api = (window as unknown as { electronAPI: Record<string, unknown> }).electronAPI;
    api.aiMemoryGetSnapshot = aiMemoryGetSnapshotMock;
    api.externalAgentSubscribeHubUpdated = vi.fn((cb: () => void) => {
      hubListeners.add(cb);
      return () => {
        hubListeners.delete(cb);
      };
    });

    const { rerender } = render(
      <AntdApp>
        <AIAssistantPage surfaceMode="drawer" isSurfaceActive={true} />
      </AntdApp>,
    );

    expect(await screen.findByText('抽屉首次打开时的消息')).toBeInTheDocument();
    await waitFor(() => {
      expect(aiMemoryGetSnapshotMock).toHaveBeenCalledTimes(1);
    });
    expect(hubListeners.size).toBe(1);

    // 关闭抽屉（destroyOnHidden=false 场景下组件仍挂载，仅 isSurfaceActive 变为 false）
    rerender(
      <AntdApp>
        <AIAssistantPage surfaceMode="drawer" isSurfaceActive={false} />
      </AntdApp>,
    );

    // 隐藏态下必须解绑外部中心监听，且对 DB_UPDATED_EVENT 零冗余刷新
    expect(hubListeners.size).toBe(0);
    const dbReadMock = api.dbRead as ReturnType<typeof vi.fn>;
    dbReadMock.mockClear();
    aiMemoryGetSnapshotMock.mockClear();
    readSettingsSnapshotMock.mockClear();

    await act(async () => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', { detail: { key: 'tasks' } }));
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', { detail: { key: 'settings' } }));
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', { detail: { key: 'reflectionLetters' } }));
      window.dispatchEvent(new CustomEvent('lifemanager:ai-surface-sync'));
    });

    expect(dbReadMock).not.toHaveBeenCalled();
    expect(aiMemoryGetSnapshotMock).not.toHaveBeenCalled();
    expect(readSettingsSnapshotMock).not.toHaveBeenCalled();

    // 模拟工作台写入新消息与待确认操作，随后重新打开抽屉（isSurfaceActive: false -> true）
    dbSnapshot.aiChatMessages = [
      ...dbSnapshot.aiChatMessages,
      {
        id: 'msg-drawer-resync-2',
        sessionId: 'session-drawer-sync-1',
        role: 'assistant' as const,
        createdAt: '2026-12-17T08:12:00.000Z',
        text: '工作台写入后抽屉重开立刻同步到的消息',
        blocks: [{ kind: 'text' as const, text: '工作台写入后抽屉重开立刻同步到的消息' }],
        status: 'complete' as const,
      },
    ];
    pendingRunsStore.push({
      runId: 'run-drawer-resync-1',
      sessionId: 'session-drawer-sync-1',
      assistantMessageId: 'msg-drawer-resync-2',
      status: 'awaiting_approval',
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2026-12-17T08:12:00.000Z',
      updatedAt: '2026-12-17T08:12:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-drawer-resync-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '重开抽屉同步到的待确认动作',
          summary: '同步校验说明',
          args: { title: '同步任务' },
          expectedVersions: [],
          idempotencyKey: 'idem-drawer-resync-1',
        },
      ],
    });

    rerender(
      <AntdApp>
        <AIAssistantPage surfaceMode="drawer" isSurfaceActive={true} />
      </AntdApp>,
    );

    expect(await screen.findByText('工作台写入后抽屉重开立刻同步到的消息')).toBeInTheDocument();
    expect(await screen.findByText('重开抽屉同步到的待确认动作')).toBeInTheDocument();
    expect(aiMemoryGetSnapshotMock).toHaveBeenCalledTimes(1);
    expect(hubListeners.size).toBe(1);
  });

  it('AIFE-2: persists chat messages and undo execution tokens even after mid-run or mid-resume page unmount and disables CompletedActionsCard navigation while chatBusy', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const session = {
      id: 'session-unmount-1',
      title: '切页持久化会话',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-24',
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
      createdAt: '2026-12-24T08:00:00.000Z',
      updatedAt: '2026-12-24T08:00:00.000Z',
      archivedAt: null,
    };
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-prev-assistant',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T08:01:00.000Z',
        text: '此前已创建过待办。',
        blocks: [{ kind: 'text', text: '此前已创建过待办。' }],
        status: 'complete',
      },
    ];
    dbSnapshot.aiActionExecutions = [
      {
        id: 'exec-prev-open',
        proposalId: 'agent-call:prev-open',
        sessionId: session.id,
        messageId: 'msg-prev-assistant',
        executedAt: '2026-12-24T08:01:00.000Z',
        executor: 'auto',
        commandName: 'task.create',
        resultSummary: '已创建旧待办',
        undoAvailable: true,
      },
    ];

    let releaseRun: (() => void) | null = null;
    let releaseResume: (() => void) | null = null;
    const pendingRunsStore: AgentPendingRunSummary[] = [];
    const onNavigateToPage = vi.fn();
    const syncEventListener = vi.fn();
    window.addEventListener('lifemanager:ai-surface-sync', syncEventListener);

    setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      pendingRuns: pendingRunsStore,
      aiAgentRun: vi.fn(async (input: AgentRunInput) => {
        await new Promise<void>((resolve) => {
          releaseRun = resolve;
        });
        return {
          ok: true,
          status: 'completed',
          runId: input.runId ?? 'run-unmount-1',
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '切页卸载后依然落库的回复。',
          toolTrace: [
            {
              toolCallId: 'tc-unmount-run-1',
              toolName: 'water.setAmount',
              step: 1,
              riskTier: 'tier_a',
              status: 'succeeded',
              argumentSummary: 'amount=300',
              resultSummary: '已记录饮水 300ml',
              undoToken: 'undo-token-unmount-run',
              durationMs: 6,
            },
          ],
          usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 6 },
          error: null,
        } satisfies AgentRunResult;
      }),
      aiAgentResume: vi.fn(async (input: { runId: string }) => {
        await new Promise<void>((resolve) => {
          releaseResume = resolve;
        });
        pendingRunsStore.length = 0;
        return {
          ok: true,
          status: 'completed',
          runId: input.runId,
          sessionId: session.id,
          assistantMessageId: 'msg-pending-unmount',
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '审批恢复在切页后也完整落库。',
          committedMutations: true,
          toolTrace: [
            {
              toolCallId: 'tc-unmount-resume-1',
              toolName: 'task.softDelete',
              step: 1,
              riskTier: 'tier_b',
              status: 'succeeded',
              argumentSummary: 'taskId=t1',
              resultSummary: '已删除旧待办',
              undoToken: 'undo-token-unmount-resume',
              durationMs: 7,
            },
          ],
          usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 7 },
          error: null,
        } satisfies AgentRunResult;
      }),
    });

    try {
      // 1. 发送新消息并在途时：旧卡片上的「去查看」必须禁用；随后卸载页面，后台完成后仍落库消息与撤销令牌
      const view1 = render(
        <AntdApp>
          <AIAssistantPage surfaceMode="workbench" onNavigateToPage={onNavigateToPage} />
        </AntdApp>,
      );

      expect(await screen.findByText('此前已创建过待办。')).toBeInTheDocument();
      const openPrevBtn = screen.getByTestId('ai-completed-action-open-exec-prev-open');
      expect(openPrevBtn).not.toBeDisabled();

      await act(async () => {
        fireEvent.change(screen.getByRole('textbox', { name: 'AI 输入' }), {
          target: { value: '帮我记录喝水 300ml' },
        });
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '发送' }));
      });

      await waitFor(() => {
        expect(openPrevBtn).toBeDisabled();
      });
      fireEvent.click(openPrevBtn);
      expect(onNavigateToPage).not.toHaveBeenCalled();

      // 模拟用户在流式请求未返回前切换到其他主页面（卸载工作台）
      view1.unmount();

      await act(async () => {
        releaseRun?.();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(
          dbSnapshot.aiChatMessages.some((m) => m.text === '切页卸载后依然落库的回复。'),
        ).toBe(true);
        expect(
          dbSnapshot.aiActionExecutions.some((e) => (
            (e.undoPayload as { undoToken?: string } | undefined)?.undoToken === 'undo-token-unmount-run'
          )),
        ).toBe(true);
      });
      expect(syncEventListener).toHaveBeenCalled();

      // 2. 审批恢复在途卸载：后台完成后仍更新原助手消息并落库 Tier B 撤销令牌
      dbSnapshot.aiChatMessages.push({
        id: 'msg-pending-unmount',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T08:05:00.000Z',
        text: '请确认是否删除旧待办。',
        blocks: [{ kind: 'text', text: '请确认是否删除旧待办。' }],
        status: 'complete',
      });
      pendingRunsStore.push({
        runId: 'run-unmount-resume-1',
        sessionId: session.id,
        assistantMessageId: 'msg-pending-unmount',
        status: 'awaiting_approval',
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: '2026-12-24T08:05:00.000Z',
        updatedAt: '2026-12-24T08:05:00.000Z',
        pendingActions: [
          {
            toolCallId: 'tc-unmount-resume-1',
            toolName: 'task.softDelete',
            riskTier: 'tier_b',
            label: '删除旧待办',
            summary: '删除旧待办',
            args: { taskId: 't1' },
            expectedVersions: [],
            idempotencyKey: 'idem-unmount-resume-1',
          },
        ],
      });

      const view2 = render(
        <AntdApp>
          <AIAssistantPage surfaceMode="workbench" />
        </AntdApp>,
      );

      expect(await screen.findByText('切页卸载后依然落库的回复。')).toBeInTheDocument();
      const approveBtn = (await screen.findAllByRole('button', { name: '确认执行' }))[0]!;
      await act(async () => {
        fireEvent.click(approveBtn);
      });

      view2.unmount();

      await act(async () => {
        releaseResume?.();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(
          dbSnapshot.aiChatMessages.find((m) => m.id === 'msg-pending-unmount')?.text,
        ).toBe('审批恢复在切页后也完整落库。');
        expect(
          dbSnapshot.aiActionExecutions.some((e) => (
            (e.undoPayload as { undoToken?: string } | undefined)?.undoToken === 'undo-token-unmount-resume'
          )),
        ).toBe(true);
      });
      expect(dbSnapshot.aiChatMessages.some((m) => m.id === 'resumed-user')).toBe(false);
    } finally {
      window.removeEventListener('lifemanager:ai-surface-sync', syncEventListener);
    }
  });

  it('AIFE-4: preserves pending approval card, user edits, and original assistant message on preflight errors and avoids overwriting original message on expired cards', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const session = {
      id: 'session-preflight-1',
      title: '预检失败保护会话',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-24',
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
      createdAt: '2026-12-24T08:00:00.000Z',
      updatedAt: '2026-12-24T08:00:00.000Z',
      archivedAt: null,
    };
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-proposal-1',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T08:01:00.000Z',
        text: '原始助手提案：请确认是否创建该待办。',
        blocks: [{ kind: 'text', text: '原始助手提案：请确认是否创建该待办。' }],
        status: 'complete',
      },
    ];

    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-preflight-1',
      sessionId: session.id,
      assistantMessageId: 'msg-proposal-1',
      status: 'awaiting_approval',
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2026-12-24T08:01:00.000Z',
      updatedAt: '2026-12-24T08:01:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-preflight-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建待办：旧任务名',
          summary: '创建待办草稿',
          args: { title: '旧任务名', planDate: '2026-12-24' },
          expectedVersions: [],
          idempotencyKey: 'idem-preflight-1',
        },
      ],
    };

    const resumeErrors: Array<{ code: string; message: string }> = [
      { code: 'missing-api-key', message: '请先在设置中填写并保存访问密钥' },
      { code: 'missing-base-url', message: '请先在设置中填写有效的服务地址' },
      { code: 'missing-model', message: '请先填写模型名称' },
      { code: 'unsupported_agent_step', message: '当前连接的 AI 服务暂不支持助手自动操作，请更换模型或服务设置。' },
    ];
    let resumeAttempt = 0;
    const aiAgentResume = vi.fn(async (input: { runId: string; modifiedArgsByToolCallId?: Record<string, Record<string, unknown>> }) => {
      const idx = resumeAttempt;
      resumeAttempt += 1;
      if (idx < resumeErrors.length) {
        const err = resumeErrors[idx]!;
        return {
          ok: false,
          status: 'error',
          runId: input.runId,
          sessionId: session.id,
          assistantMessageId: 'msg-proposal-1',
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '',
          toolTrace: [],
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 2 },
          error: { ...err, retryable: false },
        } satisfies AgentRunResult;
      }
      return {
        ok: true,
        status: 'completed',
        runId: input.runId,
        sessionId: session.id,
        assistantMessageId: 'msg-proposal-1',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '配置修复后已成功创建待办。',
        toolTrace: [],
        usageSummary: { promptTokens: 10, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 10 },
        error: null,
      } satisfies AgentRunResult;
    });

    const api = setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      pendingRuns: [pendingRun],
      aiAgentResume: aiAgentResume as unknown as (input: { runId: string }) => Promise<AgentRunResult>,
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    expect(await screen.findByText('原始助手提案：请确认是否创建该待办。')).toBeInTheDocument();

    // 在工作台里修改草稿标题
    fireEvent.click(await screen.findByRole('button', { name: '在工作台细调' }));
    const titleInput = (await screen.findByLabelText('标题')) as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: '用户精修后的任务名' } });
    expect(titleInput.value).toBe('用户精修后的任务名');

    // 连续触发 4 类预检失败：确认卡、用户修改与原助手消息必须全部完好保留，绝不覆写 DB 消息
    for (const err of resumeErrors) {
      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: '确认执行' })[0]!);
      });
      expect((await screen.findAllByText(err.message)).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByTestId('ai-agent-pending-approval-run-preflight-1').length).toBeGreaterThanOrEqual(1);
      expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('用户精修后的任务名');
      expect(screen.getByText('原始助手提案：请确认是否创建该待办。')).toBeInTheDocument();
      expect(dbSnapshot.aiChatMessages.find((m) => m.id === 'msg-proposal-1')?.text).toBe(
        '原始助手提案：请确认是否创建该待办。',
      );
      expect(api.dbChatMutate).not.toHaveBeenCalled();
    }

    // 修复配置后再次点击「确认执行」：仍完整带上用户之前修改的标题并顺利完成
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: '确认执行' })[0]!);
    });
    expect(await screen.findByText('配置修复后已成功创建待办。')).toBeInTheDocument();
    expect(aiAgentResume).toHaveBeenLastCalledWith(expect.objectContaining({
      runId: 'run-preflight-1',
      modifiedArgsByToolCallId: {
        'tc-preflight-1': { title: '用户精修后的任务名' },
      },
    }));
  });

  it('AIFE-4b: removes expired pending card without overwriting the original assistant proposal message in DB', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const session = {
      id: 'session-expired-1',
      title: '过期审批保护会话',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-24',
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
      createdAt: '2026-12-24T08:00:00.000Z',
      updatedAt: '2026-12-24T08:00:00.000Z',
      archivedAt: null,
    };
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-expired-orig',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T08:01:00.000Z',
        text: '请确认以下已整理好的周计划建议。',
        blocks: [{ kind: 'text', text: '请确认以下已整理好的周计划建议。' }],
        status: 'complete',
      },
    ];
    const expiredRun: AgentPendingRunSummary = {
      runId: 'run-expired-1',
      sessionId: session.id,
      assistantMessageId: 'msg-expired-orig',
      status: 'awaiting_approval',
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2026-12-24T08:01:00.000Z',
      updatedAt: '2026-12-24T08:01:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-exp-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '过期草稿',
          summary: '过期草稿',
          args: { title: '过期草稿' },
          expectedVersions: [],
          idempotencyKey: 'idem-exp-1',
        },
      ],
    };
    const api = setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      pendingRuns: [expiredRun],
      aiAgentResume: vi.fn(async (input: { runId: string }): Promise<AgentRunResult> => ({
        ok: false,
        status: 'error',
        runId: input.runId,
        sessionId: session.id,
        assistantMessageId: 'msg-expired-orig',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 2 },
        error: { code: 'expired', message: '该待审批操作已过期，请重新发起请求。', retryable: false },
      })),
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    expect(await screen.findByText('请确认以下已整理好的周计划建议。')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: '确认执行' }))[0]!);
    });

    expect(await screen.findByText('该待审批操作已过期，请重新发起请求。')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-agent-pending-approval-run-expired-1')).not.toBeInTheDocument();
    expect(screen.getByText('请确认以下已整理好的周计划建议。')).toBeInTheDocument();
    expect(dbSnapshot.aiChatMessages.find((m) => m.id === 'msg-expired-orig')?.text).toBe(
      '请确认以下已整理好的周计划建议。',
    );
    expect(api.dbChatMutate).not.toHaveBeenCalled();
  });

  it('AIFE-8: cancels 180ms cancel-resume refresh timer on session switch, incognito toggle, and unmount so Session A pending card never overwrites Session B or incognito', async () => {
    const baseRuntime = {
      mode: 'standard' as const,
      model: 'gpt-4.1-mini',
      temperature: 0.7,
      topP: 1,
      streaming: false,
      reasoningEffort: 'default' as const,
      replyLength: 'detailed' as const,
      autoCollapseThinking: true,
    };
    const baseTools = {
      localRecords: true,
      webSearch: false,
      knowledgeBase: false,
      mcp: false,
    };
    const sessionA = {
      id: 'session-cancel-a',
      title: '会话A',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-24',
      runtimeSettings: baseRuntime,
      toolState: baseTools,
      createdAt: '2026-12-24T08:00:00.000Z',
      updatedAt: '2026-12-24T10:00:00.000Z',
      archivedAt: null,
    };
    const sessionB = {
      ...sessionA,
      id: 'session-cancel-b',
      title: '会话B',
      updatedAt: '2026-12-24T09:00:00.000Z',
    };
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [sessionA, sessionB];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-cancel-a',
        sessionId: sessionA.id,
        role: 'assistant',
        createdAt: '2026-12-24T10:00:00.000Z',
        text: '会话A待审批消息',
        blocks: [{ kind: 'text', text: '会话A待审批消息' }],
        status: 'complete',
      },
      {
        id: 'msg-cancel-b',
        sessionId: sessionB.id,
        role: 'assistant',
        createdAt: '2026-12-24T09:00:00.000Z',
        text: '会话B正常历史消息',
        blocks: [{ kind: 'text', text: '会话B正常历史消息' }],
        status: 'complete',
      },
    ];
    const pendingRunA: AgentPendingRunSummary = {
      runId: 'run-cancel-a',
      sessionId: sessionA.id,
      assistantMessageId: 'msg-cancel-a',
      status: 'awaiting_approval',
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2026-12-24T10:00:00.000Z',
      updatedAt: '2026-12-24T10:00:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-cancel-a',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '会话A专属审批卡',
          summary: '会话A专属审批说明',
          args: { title: '会话A任务' },
          expectedVersions: [],
          idempotencyKey: 'idem-cancel-a',
        },
      ],
    };

    const rejectPendingResumes: Array<(err: Error) => void> = [];
    const api = setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      pendingRuns: [pendingRunA],
      aiAgentResume: vi.fn(() => new Promise<AgentRunResult>((_resolve, reject) => {
        rejectPendingResumes.push(reject);
      })),
    });

    const view = render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    expect(await screen.findByText('会话A专属审批卡')).toBeInTheDocument();

    // 1. 点击「确认执行」-> 立刻点「停止生成」触发 180ms 刷新定时器 -> 立刻切到会话 B
    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: '确认执行' }))[0]!);
    });
    const stopBtn = await screen.findByTestId('ai-chat-stop');
    const listPendingMock = api.aiAgentListPending as ReturnType<typeof vi.fn>;
    listPendingMock.mockClear();
    await act(async () => {
      fireEvent.click(stopBtn);
    });
    // UV-10: 释放第一次已取消的后台 resume 让锁收敛后再切会话（A-FE-02 会在 finally 立即对账当前会话 A），
    // 随后清空调用计数以专测 180ms 定时器不会在切到会话 B 后串台拉取会话 A。
    await act(async () => {
      rejectPendingResumes.shift()?.(new Error('cancelled 1'));
    });
    listPendingMock.mockClear();

    const sidebarItems = await screen.findAllByTestId('ai-chat-sidebar-item');
    const sessionBBtn = sidebarItems.find((item) => item.dataset.sessionId === sessionB.id);
    expect(sessionBBtn).toBeDefined();
    await act(async () => {
      fireEvent.click(sessionBBtn!);
    });
    expect(await screen.findByText('会话B正常历史消息')).toBeInTheDocument();

    // 等待超过 180ms：会话 A 的定时器已被取消，不会拉取会话 A 审批单，也不会覆盖会话 B
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(screen.queryByText('会话A专属审批卡')).not.toBeInTheDocument();
    expect(
      listPendingMock.mock.calls.some((call) => call[0] === sessionA.id),
    ).toBe(false);

    // 2. 切回会话 A，再次「确认执行」->「停止生成」-> 立刻切入无痕模式：会话 A 审批卡绝不泄漏进无痕模式
    const sessionABtn = (await screen.findAllByTestId('ai-chat-sidebar-item')).find(
      (item) => item.dataset.sessionId === sessionA.id,
    );
    await act(async () => {
      fireEvent.click(sessionABtn!);
    });
    expect(await screen.findByText('会话A专属审批卡')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: '确认执行' })[0]).not.toBeDisabled();
    });
    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: '确认执行' }))[0]!);
    });
    const stopBtn2 = await screen.findByTestId('ai-chat-stop');
    listPendingMock.mockClear();
    await act(async () => {
      fireEvent.click(stopBtn2);
    });
    // UV-10: 释放第二次已取消的后台 resume 让锁收敛后再切无痕（A-FE-02 会在 finally 对账当前会话 A），
    // 随后清空调用计数以专测 180ms 定时器不会在切入无痕后泄漏拉取会话 A。
    await act(async () => {
      rejectPendingResumes.shift()?.(new Error('cancelled 2'));
    });
    listPendingMock.mockClear();
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-composer-incognito-toggle'));
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(screen.queryByText('会话A专属审批卡')).not.toBeInTheDocument();
    expect(listPendingMock).not.toHaveBeenCalled();

    // 3. 退出无痕回到会话 A，再次「确认执行」->「停止生成」-> 立刻卸载页面：定时器必须被清理
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-composer-flag-incognito'));
    });
    expect(await screen.findByText('会话A专属审批卡')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: '确认执行' })[0]).not.toBeDisabled();
    });
    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: '确认执行' }))[0]!);
    });
    const stopBtn3 = await screen.findByTestId('ai-chat-stop');
    listPendingMock.mockClear();
    await act(async () => {
      fireEvent.click(stopBtn3);
    });
    view.unmount();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(listPendingMock).not.toHaveBeenCalled();
  });

  it('AIFE-10: preserves unsent composer draft and localStorage backup when clicking save-to-note and sends full >1500-char reply (warning only when >20000 chars)', async () => {
    const longReply = `${'这是一段完整的长篇学习指南与复盘总结内容。'.repeat(120)}【尾段完整标记】`;
    expect(longReply.length).toBeGreaterThan(2200);
    const hugeReply = `${'超长正文片段'.repeat(3500)}【超大尾段】`;
    expect(hugeReply.length).toBeGreaterThan(20_000);

    const dbSnapshot = createEmptyDbSnapshot();
    const session = {
      id: 'session-save-note-1',
      title: '存入笔记草稿保护会话',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-24',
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
      createdAt: '2026-12-24T08:00:00.000Z',
      updatedAt: '2026-12-24T08:00:00.000Z',
      archivedAt: null,
    };
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-long-guide',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T08:01:00.000Z',
        text: longReply,
        blocks: [{ kind: 'text', text: longReply }],
        status: 'complete',
      },
      {
        id: 'msg-huge-guide',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T08:02:00.000Z',
        text: hugeReply,
        blocks: [{ kind: 'text', text: hugeReply }],
        status: 'complete',
      },
    ];

    const toasts: Array<{ type?: string; content: string }> = [];
    const unregisterToast = registerGlobalToastHandler((payload) => {
      toasts.push(payload);
    });
    const api = setupElectronApi(dbSnapshot, {
      withAgentRuntime: true,
      aiAgentRun: vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => ({
        ok: true,
        status: 'completed',
        runId: input.runId ?? 'run-save-note',
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '已为你整理好笔记保存卡片。',
        toolTrace: [],
        usageSummary: { promptTokens: 10, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 5 },
        error: null,
      })),
    });

    try {
      render(
        <AntdApp>
          <AIAssistantPage surfaceMode="workbench" />
        </AntdApp>,
      );

      await screen.findAllByTestId('ai-msg-save-to-note');
      const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
      const unsentDraft = '这是我还没发出去的多段追问草稿，千万别清掉！';
      await act(async () => {
        fireEvent.change(textbox, { target: { value: unsentDraft } });
      });
      await act(async () => {
        fireEvent.blur(textbox);
      });
      expect(textbox).toHaveValue(unsentDraft);
      expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toContain(unsentDraft);

      // 1. 点击 >1500 字回复的「存入笔记」：弹出二选一确认后选 AI 整理，不截断、不弹窗误报、不清空输入框草稿与 localStorage
      const saveBtns = await screen.findAllByTestId('ai-msg-save-to-note');
      await act(async () => {
        fireEvent.click(saveBtns[0]!);
      });
      await screen.findByTestId('ai-save-to-note-modal');
      expect(api.aiAgentRun).toHaveBeenCalledTimes(0);
      await act(async () => {
        fireEvent.click(screen.getByTestId('ai-save-to-note-ai'));
      });
      await waitFor(() => {
        expect(api.aiAgentRun).toHaveBeenCalledTimes(1);
      });
      const firstInput = (api.aiAgentRun as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as AgentRunInput;
      expect(firstInput.input).toContain('【尾段完整标记】');
      expect(textbox).toHaveValue(unsentDraft);
      expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toContain(unsentDraft);
      expect(toasts).toHaveLength(0);

      // 2. 点击 >20,000 字回复的「存入笔记」：确认选 AI 整理后按安全上限截断并显式给出 warning 提示，仍保留未发送草稿
      const saveBtnsAfter = await screen.findAllByTestId('ai-msg-save-to-note');
      await act(async () => {
        fireEvent.click(saveBtnsAfter[1]!);
      });
      await screen.findByTestId('ai-save-to-note-modal');
      await act(async () => {
        fireEvent.click(screen.getByTestId('ai-save-to-note-ai'));
      });
      await waitFor(() => {
        expect(api.aiAgentRun).toHaveBeenCalledTimes(2);
      });
      const secondInput = (api.aiAgentRun as ReturnType<typeof vi.fn>).mock.calls[1]?.[0] as AgentRunInput;
      expect(secondInput.input).not.toContain('【超大尾段】');
      expect(toasts).toContainEqual(
        expect.objectContaining({
          type: 'warning',
          content: expect.stringContaining('20,000'),
        }),
      );
      expect(textbox).toHaveValue(unsentDraft);
      expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toContain(unsentDraft);
    } finally {
      unregisterToast();
    }
  });

  it('AIFE-11: serializes rapid double-click pin toggles per session and prevents stale readActiveSessions from resurrecting deleted sessions', async () => {
    const baseRuntime = {
      mode: 'standard' as const,
      model: 'gpt-4.1-mini',
      temperature: 0.7,
      topP: 1,
      streaming: false,
      reasoningEffort: 'default' as const,
      replyLength: 'detailed' as const,
      autoCollapseThinking: true,
    };
    const baseTools = {
      localRecords: true,
      webSearch: false,
      knowledgeBase: false,
      mcp: false,
    };
    const sessionA = {
      id: 'sess-race-a',
      title: '会话A',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-24',
      runtimeSettings: baseRuntime,
      toolState: baseTools,
      createdAt: '2026-12-24T08:00:00.000Z',
      updatedAt: '2026-12-24T10:00:00.000Z',
      archivedAt: null,
    };
    const sessionB = {
      ...sessionA,
      id: 'sess-race-b',
      title: '会话B',
      updatedAt: '2026-12-24T09:00:00.000Z',
    };
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [sessionA, sessionB];

    let deferPinMutate = false;
    let releasePinMutate: (() => void) | null = null;
    let deferNextActiveSessionsRead = false;
    let releaseStaleRead: (() => void) | null = null;
    const pinCalls: Array<{ sessionId: string; pinned: boolean }> = [];

    const api = setupElectronApi(dbSnapshot, { withAgentRuntime: true });
    const rawChatMutate = api.dbChatMutate as (mutation: ChatCollectionMutation) => Promise<unknown>;
    const rawChatRead = api.dbChatRead as (req: ChatCollectionReadRequest) => Promise<unknown>;

    api.dbChatMutate = vi.fn(async (mutation: ChatCollectionMutation) => {
      if (mutation.type === 'setSessionPinned') {
        pinCalls.push({ sessionId: mutation.sessionId, pinned: mutation.pinned });
        if (deferPinMutate) {
          deferPinMutate = false;
          await new Promise<void>((resolve) => {
            releasePinMutate = resolve;
          });
        }
      }
      return rawChatMutate(mutation);
    });

    api.dbChatRead = vi.fn(async (req: ChatCollectionReadRequest) => {
      if (req.target === 'activeSessions' && deferNextActiveSessionsRead) {
        deferNextActiveSessionsRead = false;
        const staleSnapshot = await rawChatRead(req);
        await new Promise<void>((resolve) => {
          releaseStaleRead = resolve;
        });
        return staleSnapshot;
      }
      return rawChatRead(req);
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    const findPinBtn = async (id: string) => {
      const buttons = await screen.findAllByTestId('ai-chat-sidebar-pin');
      const matched = buttons.find((btn) => btn.getAttribute('data-session-id') === id);
      expect(matched).toBeDefined();
      return matched!;
    };

    // 1. 同一帧快速双击 Pin：单会话互斥锁只放行第一次 setSessionPinned(true)，不会发出两次 true
    deferPinMutate = true;
    const pinBtnA = await findPinBtn(sessionA.id);
    await act(async () => {
      fireEvent.click(pinBtnA);
      fireEvent.click(pinBtnA);
    });
    expect(pinCalls).toEqual([{ sessionId: sessionA.id, pinned: true }]);

    await act(async () => {
      releasePinMutate?.();
    });
    await waitFor(() => {
      expect(dbSnapshot.aiChatSessions.find((s) => s.id === sessionA.id)?.pinned).toBe(true);
    });

    // 第一次完成后再次点击 Pin：可靠切回 pinned: false
    const pinBtnAAfter = await findPinBtn(sessionA.id);
    await act(async () => {
      fireEvent.click(pinBtnAAfter);
    });
    await waitFor(() => {
      expect(pinCalls).toEqual([
        { sessionId: sessionA.id, pinned: true },
        { sessionId: sessionA.id, pinned: false },
      ]);
      expect(dbSnapshot.aiChatSessions.find((s) => s.id === sessionA.id)?.pinned).toBe(false);
    });

    // 2. 会话 A 置顶触发的 readActiveSessions 慢返回（含旧列表 [A, B]），期间删除会话 B 先完成：
    //    随后旧 readActiveSessions 晚到，单调 listSeq 必须丢弃过期列表，绝不复活已删的会话 B！
    deferNextActiveSessionsRead = true;
    await act(async () => {
      fireEvent.click(await findPinBtn(sessionA.id));
    });
    await waitFor(() => {
      expect(releaseStaleRead).not.toBeNull();
    });

    // 删除会话 B 并确认
    const deleteBtns = screen.getAllByTestId('ai-chat-sidebar-delete');
    const deleteBtnB = deleteBtns.find((btn) => btn.getAttribute('data-session-id') === sessionB.id);
    expect(deleteBtnB).toBeDefined();
    await act(async () => {
      fireEvent.click(deleteBtnB!);
    });
    const deleteModal = await screen.findByTestId('ai-delete-session-modal');
    await act(async () => {
      fireEvent.click(deleteModal.querySelector('button.lm-ds-btn--danger') ?? screen.getByRole('button', { name: '确认删除' }));
    });
    await waitFor(() => {
      const ids = screen
        .getAllByTestId('ai-chat-sidebar-item')
        .map((el) => el.getAttribute('data-session-id'));
      expect(ids).toEqual([sessionA.id]);
    });

    // 放行会话 A 滞后的 readActiveSessions（其中仍带有 sessionB）：会话 B 绝不能复活
    await act(async () => {
      releaseStaleRead?.();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const finalIds = screen
      .getAllByTestId('ai-chat-sidebar-item')
      .map((el) => el.getAttribute('data-session-id'));
    expect(finalIds).toEqual([sessionA.id]);
  });

  it('SHELL-10: blocks global Ctrl+K and Ctrl+Shift+N shortcuts behind open modals, during IME composition, on key repeat, and when defaultPrevented', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const session = {
      id: 'session-shell-10',
      title: '快捷键拦截验证会话',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-24',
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
      createdAt: '2026-12-24T08:00:00.000Z',
      updatedAt: '2026-12-24T08:00:00.000Z',
      archivedAt: null,
    };
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-shell-10-1',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T08:01:00.000Z',
        text: '快捷键拦截期间应保持在当前会话。',
        blocks: [{ kind: 'text', text: '快捷键拦截期间应保持在当前会话。' }],
        status: 'complete',
      },
    ];

    setupElectronApi(dbSnapshot, { withAgentRuntime: true });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    expect(await screen.findByText('快捷键拦截期间应保持在当前会话。')).toBeInTheDocument();

    // 先收起侧栏，便于断言 Ctrl+K 是否误展开
    fireEvent.click(screen.getByTestId('ai-chat-sidebar-toggle'));
    expect(screen.getByTestId('ai-chat-sidebar')).toHaveAttribute('data-open', 'false');

    // 1. 存在可见 AntD 弹窗覆盖层时，Ctrl+K / Ctrl+Shift+N 必须全部被拦截
    const antModalWrap = document.createElement('div');
    antModalWrap.className = 'ant-modal-wrap';
    antModalWrap.innerHTML = '<div class="ant-modal">外部弹窗</div>';
    document.body.appendChild(antModalWrap);

    try {
      await act(async () => {
        fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
        fireEvent.keyDown(window, { key: 'N', ctrlKey: true, shiftKey: true });
      });
      expect(screen.getByTestId('ai-chat-sidebar')).toHaveAttribute('data-open', 'false');
      expect(screen.getByText('快捷键拦截期间应保持在当前会话。')).toBeInTheDocument();
    } finally {
      antModalWrap.remove();
    }

    // 2. 存在可见 Mermaid 放大模态框（role="dialog" aria-modal="true"）时，同样拦截
    const mermaidModal = document.createElement('div');
    mermaidModal.className = 'aiwb-mermaid__modal';
    mermaidModal.setAttribute('role', 'dialog');
    mermaidModal.setAttribute('aria-modal', 'true');
    document.body.appendChild(mermaidModal);

    try {
      await act(async () => {
        fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
        fireEvent.keyDown(window, { key: 'N', ctrlKey: true, shiftKey: true });
      });
      expect(screen.getByTestId('ai-chat-sidebar')).toHaveAttribute('data-open', 'false');
      expect(screen.getByText('快捷键拦截期间应保持在当前会话。')).toBeInTheDocument();
    } finally {
      mermaidModal.remove();
    }

    // 3. 原生 IME 组合态（isComposing: true）、长按重复（repeat: true）、已 defaultPrevented 均不得触发
    const imeKeyEvent = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(imeKeyEvent, 'isComposing', { value: true });
    await act(async () => {
      window.dispatchEvent(imeKeyEvent);
    });
    expect(screen.getByTestId('ai-chat-sidebar')).toHaveAttribute('data-open', 'false');

    await act(async () => {
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true, repeat: true });
      fireEvent.keyDown(window, { key: 'N', ctrlKey: true, shiftKey: true, repeat: true });
    });
    expect(screen.getByTestId('ai-chat-sidebar')).toHaveAttribute('data-open', 'false');
    expect(screen.getByText('快捷键拦截期间应保持在当前会话。')).toBeInTheDocument();

    const preventBefore = (event: KeyboardEvent) => {
      event.preventDefault();
    };
    window.addEventListener('keydown', preventBefore, true);
    try {
      await act(async () => {
        fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
      });
      expect(screen.getByTestId('ai-chat-sidebar')).toHaveAttribute('data-open', 'false');
    } finally {
      window.removeEventListener('keydown', preventBefore, true);
    }

    // 4. 关闭弹窗且无 IME / repeat / defaultPrevented 时，Ctrl+K 与 Ctrl+Shift+N 恢复正常
    await act(async () => {
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    });
    expect(screen.getByTestId('ai-chat-sidebar')).toHaveAttribute('data-open', 'true');

    // Ctrl+K 会将焦点移入侧栏搜索框；从搜索框移回主输入框后再触发 Ctrl+Shift+N
    await act(async () => {
      screen.getByRole('textbox', { name: 'AI 输入' }).focus();
      fireEvent.keyDown(window, { key: 'N', ctrlKey: true, shiftKey: true });
    });
    expect(await screen.findByTestId('ai-chat-startup')).toBeInTheDocument();
  });
});
