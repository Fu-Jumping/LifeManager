import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import AIAssistantPage from './index';
import { CompletedActionsCard } from '../../components/AIAssistant/CompletedActionsCard';
import { MemoryCenterModal } from '../../components/AIAssistant/MemoryCenterModal';
import { getCircadianWelcomeKey } from './utils/aiAssistantPageHelpers';
import {
  applyChatCollectionMutation,
  readFromChatCollections,
  type ChatCollectionMutation,
  type ChatCollectionReadRequest,
  type ChatCollectionsSnapshot,
} from '../../shared/ai/chatCollections';
import {
  AI_ASSISTANT_DRAFT_STORAGE_KEY,
  getLocalAIAssistantDraftScopeKey,
  readLocalAIAssistantDraft,
} from '../../services/aiAssistantDraftStorage';
import { resetRawDbSnapshotForTests } from '../../services/dbSnapshot';
import type {
  AgentPendingRunSummary,
  AgentRunInput,
  AgentRunResult,
} from '../../types/aiAgent';
import type { AgentMemoryCenterSnapshot } from '../../types/aiMemory';
import type {
  AIAssistantEntryContext,
  AIChatMessage,
  AIChatSession,
  AIActionExecution,
} from '../../types/ai';
import type { AIChatStreamEvent } from '../../types/aiStream';
import type { NotesAPI } from '../../types/electronApi';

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

const createSession = (overrides: Partial<AIChatSession> = {}): AIChatSession => ({
  id: 'session-1',
  title: '默认对话',
  source: 'ai-assistant',
  topicKey: 'source:ai-assistant',
  activeDate: '2026-12-17',
  runtimeSettings: {
    mode: 'standard',
    model: 'gpt-4.1-mini',
    temperature: 0.7,
    topP: 1,
    streaming: false,
    reasoningEffort: 'default',
    replyLength: 'detailed',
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
  ...overrides,
});

const emptyMemorySnapshot: AgentMemoryCenterSnapshot = {
  generatedAt: '2026-12-17T08:00:00.000Z',
  profileFields: [],
  pendingProposals: [],
  memories: [],
  softCommitments: [],
};

const createCompletedResult = (
  input: AgentRunInput,
  overrides: Partial<AgentRunResult> = {},
): AgentRunResult => ({
  ok: true,
  status: 'completed',
  runId: input.runId ?? 'run-default',
  sessionId: input.sessionId,
  assistantMessageId: input.assistantMessageId,
  route: 'agent_loop',
  emotionLevel: 'neutral',
  circadianWindow: 'morning',
  replyText: '已收到你的请求。',
  toolTrace: [],
  usageSummary: {
    promptTokens: 10,
    completionTokens: 20,
    cachedInputTokens: 0,
    steps: 1,
    durationMs: 12,
  },
  error: null,
  ...overrides,
});

interface MockElectronOptions {
  withAgentRuntime?: boolean;
  pendingRuns?: AgentPendingRunSummary[];
  memorySnapshot?: AgentMemoryCenterSnapshot;
  aiAgentRun?: (input: AgentRunInput) => Promise<AgentRunResult>;
  aiAgentResume?: (input: { runId: string }) => Promise<AgentRunResult>;
  aiAgentReject?: (input: { runId: string }) => Promise<unknown>;
  aiAgentUndo?: (input: { undoToken: string; force?: boolean }) => Promise<unknown>;
  dbChatMutate?: (mutation: ChatCollectionMutation) => Promise<unknown>;
  subscribers?: Map<string, (event: AIChatStreamEvent) => void>;
}

const setupElectronApi = (
  dbSnapshot: ChatCollectionsSnapshot & Record<string, unknown>,
  options: MockElectronOptions = {},
) => {
  const pendingRuns = options.pendingRuns ?? [];
  const withAgentRuntime = options.withAgentRuntime ?? true;
  const api: Record<string, unknown> = {
    dbRead: vi.fn(async () => dbSnapshot),
    dbUpdate: vi.fn(async (key: string, value: unknown) => {
      dbSnapshot[key] = value;
      return dbSnapshot;
    }),
    dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) =>
      readFromChatCollections(dbSnapshot, req)),
    dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
      if (options.dbChatMutate) {
        return options.dbChatMutate(mutation);
      }
      const applied = applyChatCollectionMutation(dbSnapshot, mutation);
      Object.assign(dbSnapshot, applied.collections);
      return {
        changedKeys: applied.changedKeys,
        collections: applied.collections,
      };
    }),
  };

  if (withAgentRuntime) {
    api.aiAgentRun = vi.fn(async (input: AgentRunInput) => {
      if (options.aiAgentRun) {
        return options.aiAgentRun(input);
      }
      return createCompletedResult(input);
    });
    api.aiAgentResume = vi.fn(async (input: { runId: string }) => {
      if (options.aiAgentResume) {
        return options.aiAgentResume(input);
      }
      return createCompletedResult(
        {
          sessionId: 'session-1',
          assistantMessageId: 'msg-1',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          input: '',
        },
        { runId: input.runId, replyText: '操作已确认完成。' },
      );
    });
    api.aiAgentReject = vi.fn(async (input: { runId: string }) => {
      if (options.aiAgentReject) {
        return options.aiAgentReject(input);
      }
      return { ok: true, runId: input.runId, status: 'rejected', message: '已取消' };
    });
    api.aiAgentListPending = vi.fn(async (sessionId?: string) =>
      sessionId ? pendingRuns.filter((run) => run.sessionId === sessionId) : [...pendingRuns]);
    api.aiAgentUndo = vi.fn(async (input: { undoToken: string; force?: boolean }) => {
      if (options.aiAgentUndo) {
        return options.aiAgentUndo(input);
      }
      return { ok: true, message: '已撤销' };
    });
    api.aiStreamSubscribe = vi.fn((runId: string, cb: (event: AIChatStreamEvent) => void) => {
      options.subscribers?.set(runId, cb);
      return () => options.subscribers?.delete(runId);
    });
    api.aiMemoryGetSnapshot = vi.fn(async () => options.memorySnapshot ?? emptyMemorySnapshot);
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

const renderPage = (props: Parameters<typeof AIAssistantPage>[0] = {}) =>
  render(
    <AntdApp>
      <AIAssistantPage surfaceMode="workbench" {...props} />
    </AntdApp>,
  );

describe('AIAssistantPage (Agent Runtime)', () => {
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
      models: [{ id: 'gpt-4.1-mini' }, { id: 'gpt-4.1' }],
      source: 'preset',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('opens with a chat shell composer, 3 streamlined inspector tabs, and compact + tools menu without dead knowledgeBase toggle', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    setupElectronApi(dbSnapshot);

    const { container } = renderPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    expect(textbox).toBeInTheDocument();

    // 不包含固定全高 inline style（确保嵌入主框架时不溢出）
    const root = container.querySelector('.aiwb-root') as HTMLElement;
    expect(root.style.height).toBe('');

    // 打开 + 工具菜单：包含联网增强、无痕模式、清空上下文；不再出现废弃的「本地知识库与日志」
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    expect(screen.getByRole('menuitemcheckbox', { name: '联网增强' })).toBeInTheDocument();
    expect(screen.getByTestId('ai-composer-incognito-toggle')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '清空上下文' })).toBeInTheDocument();
    expect(screen.queryByText(/本地知识库与日志/)).not.toBeInTheDocument();

    // 展开右侧工作台：精简为 3 个页签（待确认 / 依据 / 历史），不再展示废弃的候选与工具页签
    fireEvent.click(screen.getByTestId('ai-topbar-inspector-toggle'));
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.queryByRole('tab', { name: '候选' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '待确认' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '依据' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '历史' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '工具' })).not.toBeInTheDocument();
  });

  it('shows a clean desktop-client notice when Electron Agent Runtime is unavailable', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    setupElectronApi(dbSnapshot, { withAgentRuntime: false });

    renderPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我安排今天的复习计划' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect(await screen.findByText('帮我安排今天的复习计划')).toBeInTheDocument();
    expect((await screen.findAllByText('AI 助手需要在 青竹 桌面客户端中运行')).length).toBeGreaterThanOrEqual(1);
  });

  it('sends turns directly to aiAgentRun without prior connection test and passes recent conversation history', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    let turnIndex = 0;
    const api = setupElectronApi(dbSnapshot, {
      aiAgentRun: vi.fn(async (input) => {
        turnIndex += 1;
        return createCompletedResult(input, {
          replyText: turnIndex === 1 ? '第一轮分析完成。' : '第二轮已结合上文回答。',
        });
      }),
    });

    renderPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我看下这周任务进度' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('第一轮分析完成。')).toBeInTheDocument();

    const followUpTextbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(followUpTextbox, { target: { value: '那明天优先做哪一件？' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('第二轮已结合上文回答。')).toBeInTheDocument();

    const secondCallInput = (api.aiAgentRun as ReturnType<typeof vi.fn>).mock.calls[1]?.[0] as AgentRunInput;
    expect(secondCallInput.history).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'user', content: '帮我看下这周任务进度' }),
      expect.objectContaining({ role: 'assistant', content: '第一轮分析完成。' }),
    ]));
  });

  it('displays natural error message when aiAgentRun fails and allows retrying', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const aiAgentRun = vi.fn()
      .mockRejectedValueOnce(new Error('模型服务暂时不可用'))
      .mockImplementationOnce(async (input: AgentRunInput) =>
        createCompletedResult(input, { replyText: '重试后成功回答。' }));
    setupElectronApi(dbSnapshot, { aiAgentRun });

    renderPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我整理错题' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect((await screen.findAllByText('模型服务暂时不可用')).length).toBeGreaterThanOrEqual(1);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '重试' }));
    });
    expect(await screen.findByText('重试后成功回答。')).toBeInTheDocument();
    expect(aiAgentRun).toHaveBeenCalledTimes(2);
  });

  it('keeps visible messages when clearing context and excludes prior history from subsequent turns', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const api = setupElectronApi(dbSnapshot, {
      aiAgentRun: vi.fn(async (input) => createCompletedResult(input, {
        replyText: `回复：${input.input}`,
      })),
    });

    renderPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '上一轮旧话题' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('回复：上一轮旧话题')).toBeInTheDocument();

    // 清空上下文
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: '清空上下文' }));
    });

    // 历史消息依然可见，同时展示上下文分割线
    expect(screen.getByText('回复：上一轮旧话题')).toBeInTheDocument();
    expect(screen.getByTestId('ai-chat-context-divider')).toBeInTheDocument();

    // 继续发送新问题：上一轮消息不再进入 history
    const nextTextbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(nextTextbox, { target: { value: '全新话题提问' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('回复：全新话题提问')).toBeInTheDocument();

    const secondCallInput = (api.aiAgentRun as ReturnType<typeof vi.fn>).mock.calls[1]?.[0] as AgentRunInput;
    expect(secondCallInput.history).toEqual([]);
  });

  it('does not roll back visible messages when persistence fails and shows retryable save warning', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    let failMessagesPersist = true;
    setupElectronApi(dbSnapshot, {
      aiAgentRun: vi.fn(async (input) => createCompletedResult(input, {
        replyText: '已生成内容但落库先失败。',
      })),
      dbChatMutate: async (mutation) => {
        if (failMessagesPersist && mutation.type === 'appendMessage') {
          throw new Error('SQLite busy');
        }
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return {
          changedKeys: applied.changedKeys,
          collections: applied.collections,
        };
      },
    });

    renderPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '测试落库失败容错' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect(await screen.findByText('已生成内容但落库先失败。')).toBeInTheDocument();
    expect(await screen.findByTestId('ai-chat-persist-warning')).toBeInTheDocument();

    // 解除落库故障后点击「重试保存」
    failMessagesPersist = false;
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-persist-retry'));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('ai-chat-persist-warning')).not.toBeInTheDocument();
    });
    expect((dbSnapshot.aiChatMessages as AIChatMessage[]).length).toBeGreaterThanOrEqual(2);
  });

  it('renders conversation sidebar sorted by latest activity, switches conversations, creates new conversation, and remembers collapse state', async () => {
    const olderSession = createSession({
      id: 'session-older',
      title: '较早对话',
      updatedAt: '2026-12-17T08:00:00.000Z',
    });
    const newerSession = createSession({
      id: 'session-newer',
      title: '最新对话',
      updatedAt: '2026-12-17T10:00:00.000Z',
    });
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [olderSession, newerSession];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-older',
        sessionId: olderSession.id,
        role: 'assistant',
        createdAt: '2026-12-17T08:01:00.000Z',
        text: '较早会话内容',
        blocks: [{ kind: 'text', text: '较早会话内容' }],
        status: 'complete',
      },
      {
        id: 'msg-newer',
        sessionId: newerSession.id,
        role: 'assistant',
        createdAt: '2026-12-17T10:01:00.000Z',
        text: '最新会话内容',
        blocks: [{ kind: 'text', text: '最新会话内容' }],
        status: 'complete',
      },
    ];
    setupElectronApi(dbSnapshot, {
      aiAgentRun: vi.fn(async (input) => createCompletedResult(input, {
        replyText: '新会话首轮回复',
      })),
    });

    const { unmount } = renderPage();

    expect(await screen.findByText('最新会话内容')).toBeInTheDocument();
    const sidebarItems = await screen.findAllByTestId('ai-chat-sidebar-item');
    expect(sidebarItems.map((node) => node.dataset.sessionId)).toEqual([
      'session-newer',
      'session-older',
    ]);

    // 切换到较早会话
    await act(async () => {
      fireEvent.click(sidebarItems[1]!);
    });
    expect(await screen.findByText('较早会话内容')).toBeInTheDocument();

    // 新建对话并由首条消息生成标题
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-sidebar-new'));
    });
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '梳理下周复习节奏' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('新会话首轮回复')).toBeInTheDocument();
    expect((await screen.findAllByText('梳理下周复习节奏')).length).toBeGreaterThanOrEqual(1);

    // 折叠侧边栏并跨重挂记住折叠态
    const toggleBtn = screen.getByTestId('ai-chat-sidebar-toggle');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');

    unmount();
    renderPage();
    expect(await screen.findByTestId('ai-chat-sidebar-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  it('does not render sidebar or toggle in drawer surface and locks switching while busy', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const sessionA = createSession({ id: 'session-a', title: '会话A', updatedAt: '2026-12-17T10:00:00.000Z' });
    const sessionB = createSession({ id: 'session-b', title: '会话B', updatedAt: '2026-12-17T09:00:00.000Z' });
    dbSnapshot.aiChatSessions = [sessionA, sessionB];
    let releaseRun: (() => void) | null = null;
    setupElectronApi(dbSnapshot, {
      aiAgentRun: vi.fn(async (input) => {
        await new Promise<void>((resolve) => {
          releaseRun = resolve;
        });
        return createCompletedResult(input, { replyText: '生成完成' });
      }),
    });

    const { unmount } = renderPage({ surfaceMode: 'drawer' });
    await screen.findByRole('textbox', { name: 'AI 输入' });
    expect(screen.queryByTestId('ai-chat-sidebar-toggle')).not.toBeInTheDocument();
    unmount();

    renderPage({ surfaceMode: 'workbench' });
    await screen.findAllByTestId('ai-chat-sidebar-item');
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '忙碌时锁定切换' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    const items = await screen.findAllByTestId('ai-chat-sidebar-item');
    expect(items[1]).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(items[1]!);
    expect(items[0]).toHaveAttribute('aria-current', 'true');

    await act(async () => {
      releaseRun?.();
    });
    expect(await screen.findByText('生成完成')).toBeInTheDocument();
  });

  it('restores execution history with undone badge in inspector history tab', async () => {
    const session = createSession({ id: 'session-hist', title: '历史执行会话' });
    const undoneExecution: AIActionExecution = {
      id: 'exec-undone-1',
      proposalId: 'run-hist:tc-1',
      executedAt: '2026-12-17T08:10:00.000Z',
      executor: 'auto',
      commandName: 'water.setAmount',
      resultSummary: '已记录饮水 500ml',
      undoAvailable: false,
      undoneAt: '2026-12-17T08:11:00.000Z',
    };
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiActionExecutions = [undoneExecution];
    setupElectronApi(dbSnapshot);

    renderPage();
    await screen.findByRole('textbox', { name: 'AI 输入' });

    fireEvent.click(screen.getByTestId('ai-topbar-inspector-toggle'));
    fireEvent.click(screen.getByRole('tab', { name: '历史' }));

    expect(await screen.findByText('已记录饮水 500ml')).toBeInTheDocument();
    expect(screen.getByText('已撤销')).toBeInTheDocument();
  });

  it('persists clarifications returned by Agent Runtime and marks them answered through ClarificationDock', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    let callCount = 0;
    const api = setupElectronApi(dbSnapshot, {
      aiAgentRun: vi.fn(async (input) => {
        callCount += 1;
        if (callCount === 1) {
          return createCompletedResult(input, {
            status: 'clarify_required',
            replyText: '请确认你指的是哪一门课？',
            clarificationPrompt: {
              question: '你要安排哪一门课的复习？',
              options: ['高等数学', '大学英语'],
            },
          });
        }
        return createCompletedResult(input, {
          replyText: '已为你安排高等数学复习计划。',
        });
      }),
    });

    renderPage();
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我排一下明天复习' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    const dock = await screen.findByTestId('ai-chat-clarification-dock');
    expect(within(dock).getByText('你要安排哪一门课的复习？')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(dock).getByRole('button', { name: '高等数学' }));
    });

    expect(await screen.findByText('已为你安排高等数学复习计划。')).toBeInTheDocument();
    expect(api.aiAgentRun).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('ai-chat-clarification-dock')).not.toBeInTheDocument();
  });

  it('populates model selector from provider discovery and persists model, reasoningEffort, and webSearch state', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const api = setupElectronApi(dbSnapshot);

    renderPage();
    await screen.findByRole('textbox', { name: 'AI 输入' });

    // 选择模型 gpt-4.1
    fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
    const modelOptions = await screen.findAllByTestId('ai-chat-model-option');
    const gpt41Option = modelOptions.find((node) => node.dataset.modelId === 'gpt-4.1');
    expect(gpt41Option).toBeDefined();
    await act(async () => {
      fireEvent.click(gpt41Option!);
    });

    // 切换思考强度为 high（位于模型弹层内）
    fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
    const effortOptions = await screen.findAllByTestId('ai-chat-effort-option');
    const highEffortOption = effortOptions.find((node) => node.dataset.effort === 'high');
    expect(highEffortOption).toBeDefined();
    await act(async () => {
      fireEvent.click(highEffortOption!);
    });

    // 开启联网增强
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitemcheckbox', { name: '联网增强' }));
    });

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '查一下最新进展' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    await waitFor(() => {
      expect(api.aiAgentRun).toHaveBeenCalledTimes(1);
    });
    expect((api.aiAgentRun as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatchObject({
      model: 'gpt-4.1',
      webSearchEnabled: true,
      reasoningEffort: 'high',
    });
  });

  it('restores unsent chat composer and inspector state from local draft and skips persisting empty entry seed', async () => {
    localStorage.setItem(AI_ASSISTANT_DRAFT_STORAGE_KEY, JSON.stringify({
      version: 2,
      scopes: {
        'source:ai-assistant': {
          savedAt: '2026-12-17T07:00:00.000Z',
          input: '未发送的草稿内容',
          followUpInput: '',
          clarificationThread: { baseInput: '', followUps: [] },
          clarificationSelections: {},
          parseResult: null,
          chatComposerText: '未发送的草稿内容',
          chatInspectorOpen: true,
          chatInspectorSelection: { tab: 'evidence' },
        },
      },
    }));

    const dbSnapshot = createEmptyDbSnapshot();
    setupElectronApi(dbSnapshot);

    const { unmount } = renderPage();
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    expect(textbox).toHaveValue('未发送的草稿内容');
    expect(screen.getByRole('tab', { name: '依据' })).toHaveAttribute('aria-selected', 'true');
    unmount();

    // 带入口种子但用户未编辑时不落可恢复草稿；编辑后落草稿
    localStorage.clear();
    const entryContext: AIAssistantEntryContext = {
      requestId: 'req-seed-1',
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '从每日总结进入',
      suggestedInput: '帮我回顾今天',
      sourceState: {
        activeDate: '2026-12-17',
      },
    };
    const entryScopeKey = getLocalAIAssistantDraftScopeKey(entryContext);
    renderPage({ entryContext });
    const seedTextbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    expect(readLocalAIAssistantDraft(entryScopeKey)).toBeNull();

    await act(async () => {
      fireEvent.change(seedTextbox, { target: { value: '用户主动补充的草稿' } });
      fireEvent.blur(seedTextbox);
    });
    expect(readLocalAIAssistantDraft(entryScopeKey)?.chatComposerText).toBe('用户主动补充的草稿');
  });

  it('streams thinking + reply deltas and settles placeholder in-place with the exact same assistantMessageId', async () => {
    readSettingsSnapshotMock.mockResolvedValue({
      general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
      interface: {},
      diet: { dailyWaterGoal: 2000 },
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        enableStreaming: true,
        allowWellnessWrites: true,
      },
    });
    const dbSnapshot = createEmptyDbSnapshot();
    const subscribers = new Map<string, (event: AIChatStreamEvent) => void>();
    let releaseRun: (() => void) | null = null;
    let observedAssistantId = '';

    setupElectronApi(dbSnapshot, {
      subscribers,
      aiAgentRun: vi.fn(async (input) => {
        observedAssistantId = input.assistantMessageId;
        const emit = subscribers.get(input.runId ?? '');
        emit?.({
          runId: input.runId!,
          kind: 'reasoning-delta',
          payload: '先分析最近一周的专注分布',
          at: '2026-12-17T08:00:01.000Z',
        });
        emit?.({
          runId: input.runId!,
          kind: 'text-delta',
          payload: '流式分段正文',
          at: '2026-12-17T08:00:02.000Z',
        });
        await new Promise<void>((resolve) => {
          releaseRun = resolve;
        });
        return createCompletedResult(input, {
          replyText: '最终完整分析回复。',
          reasoning: '先分析最近一周的专注分布',
        });
      }),
    });

    const { container } = renderPage();
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '分析我的专注趋势' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect(await screen.findByText('流式分段正文')).toBeInTheDocument();
    expect(observedAssistantId).toMatch(/^ai-chat:/);
    expect(container.querySelectorAll(`article[data-message-id="${observedAssistantId}"]`)).toHaveLength(1);

    await act(async () => {
      releaseRun?.();
    });
    expect(await screen.findByText('最终完整分析回复。')).toBeInTheDocument();
    expect(container.querySelectorAll(`article[data-message-id="${observedAssistantId}"]`)).toHaveLength(1);
    expect(screen.getByText('工作过程 · 1 步')).toBeInTheDocument();
  });

  it('freezes selectedDate when entryContext.activeDate is set and omits it when no entry date is provided', async () => {
    const dbSnapshot1 = createEmptyDbSnapshot();
    const api1 = setupElectronApi(dbSnapshot1);

    const { unmount } = renderPage({
      entryContext: {
        requestId: 'req-date-1',
        source: 'daily-summary',
        currentPage: 'daily-summary',
        sourceLabel: '每日总结',
        description: '回顾指定日期',
        activeDate: '2026-12-10',
        sourceState: {
          activeDate: '2026-12-10',
        },
      },
    });
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '总结这一天' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    await waitFor(() => {
      expect(api1.aiAgentRun).toHaveBeenCalledTimes(1);
    });
    expect((api1.aiAgentRun as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatchObject({
      activeViewContext: {
        route: 'daily-summary',
        selectedDate: '2026-12-10',
      },
    });
    unmount();

    // 无入口日期时，activeViewContext 不锁定历史日期
    localStorage.clear();
    resetRawDbSnapshotForTests();
    const dbSnapshot2 = createEmptyDbSnapshot();
    const api2 = setupElectronApi(dbSnapshot2);
    renderPage();
    const plainTextbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(plainTextbox, { target: { value: '今天有什么安排' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    await waitFor(() => {
      expect(api2.aiAgentRun).toHaveBeenCalledTimes(1);
    });
    const secondCall = (api2.aiAgentRun as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as AgentRunInput;
    expect(secondCall.activeViewContext?.selectedDate).toBeUndefined();
  });

  it('shows real memory count badge in topbar and opens MemoryCenterModal', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    setupElectronApi(dbSnapshot, {
      memorySnapshot: {
        ...emptyMemorySnapshot,
        memories: [
          {
            id: 'mem-1',
            memoryType: 'semantic',
            domain: 'study',
            title: '上午高数偏好',
            content: '偏好上午做高难度数学题',
            segmentedText: '偏好 上午 做 高难度 数学题',
            tags: ['高数'],
            validFrom: '2026-12-10T08:00:00.000Z',
            validTo: null,
            createdAt: '2026-12-10T08:00:00.000Z',
            invalidAt: null,
            supersededBy: null,
            status: 'active',
            importance: 8,
            confidence: 0.9,
            evidenceCount: 1,
            lastAccessedAt: '2026-12-15T08:00:00.000Z',
            lastConfirmedAt: '2026-12-10T08:00:00.000Z',
            pinned: false,
            authority: 'user_explicit',
            privacyLevel: 'standard',
            provenance: [],
          },
          {
            id: 'mem-2',
            memoryType: 'episodic',
            domain: 'wellness',
            title: '周三夜跑',
            content: '周三晚跑步 5 公里',
            segmentedText: '周三 晚 跑步',
            tags: ['运动'],
            validFrom: '2026-12-11T08:00:00.000Z',
            validTo: null,
            createdAt: '2026-12-11T08:00:00.000Z',
            invalidAt: null,
            supersededBy: null,
            status: 'active',
            importance: 6,
            confidence: 0.85,
            evidenceCount: 1,
            lastAccessedAt: '2026-12-15T08:00:00.000Z',
            lastConfirmedAt: '2026-12-11T08:00:00.000Z',
            pinned: false,
            authority: 'user_explicit',
            privacyLevel: 'standard',
            provenance: [],
          },
        ],
      },
    });

    renderPage();
    const memoryBtn = await screen.findByTestId('ai-topbar-memory-btn');
    await waitFor(() => {
      expect(memoryBtn).toHaveTextContent('2');
    });

    fireEvent.click(memoryBtn);
    expect(await screen.findByTestId('ai-memory-center-modal')).toBeInTheDocument();
  });

  it('M1/M2: preserves pre-typed draft while busy on Enter and cancels active stream cleanly', async () => {
    readSettingsSnapshotMock.mockResolvedValue({
      general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
      interface: {},
      diet: { dailyWaterGoal: 2000 },
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        enableStreaming: true,
        allowWellnessWrites: true,
      },
    });
    const dbSnapshot = createEmptyDbSnapshot();
    const subscribers = new Map<string, (event: AIChatStreamEvent) => void>();
    let releaseRun: (() => void) | null = null;
    const api = setupElectronApi(dbSnapshot, {
      subscribers,
      aiAgentRun: vi.fn(async (input) => {
        const emit = subscribers.get(input.runId ?? '');
        emit?.({
          runId: input.runId!,
          kind: 'text-delta',
          payload: '已输出的一半内容',
          at: '2026-12-17T08:00:01.000Z',
        });
        await new Promise<void>((resolve) => {
          releaseRun = resolve;
        });
        return createCompletedResult(input, { replyText: '不应覆盖已停止内容' });
      }),
    });

    renderPage();
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '请写一段长复盘' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('已输出的一半内容')).toBeInTheDocument();

    // M2：忙碌期间在输入框预输入草稿并按回车，不触发第二次发送、不丢失草稿
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '下一轮预输入草稿' } });
      fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' });
    });
    expect(api.aiAgentRun).toHaveBeenCalledTimes(1);
    expect(textbox).toHaveValue('下一轮预输入草稿');

    // M1：点击停止按钮，调用 cancelRun、定格部分正文、保留预输入草稿，并忽略晚到完成
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-stop'));
    });
    expect(cancelRunMock).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('已手动停止生成')).toBeInTheDocument();
    expect(textbox).toHaveValue('下一轮预输入草稿');

    await act(async () => {
      releaseRun?.();
    });
    expect(screen.queryByText('不应覆盖已停止内容')).not.toBeInTheDocument();
    expect(screen.getByText('已输出的一半内容')).toBeInTheDocument();
  });

  it('pins/unpins conversations into the top pinned group without mutating updatedAt and deletes via PaperModal confirmation with fallback switch', async () => {
    const olderSession = {
      id: 'sess-pin-old',
      title: '上周复习总结',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-10',
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T09:00:00.000Z',
      archivedAt: null,
    };
    const newerSession = {
      id: 'sess-pin-new',
      title: '今天的任务整理',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-24',
      createdAt: '2026-12-24T08:00:00.000Z',
      updatedAt: '2026-12-24T09:00:00.000Z',
      archivedAt: null,
    };
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [olderSession, newerSession];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-pin-old',
        sessionId: olderSession.id,
        role: 'assistant',
        createdAt: '2026-12-10T08:05:00.000Z',
        text: '这是上周复习历史消息',
        blocks: [{ kind: 'text', text: '这是上周复习历史消息' }],
        status: 'complete',
      },
      {
        id: 'msg-pin-new',
        sessionId: newerSession.id,
        role: 'assistant',
        createdAt: '2026-12-24T08:05:00.000Z',
        text: '这是今天任务历史消息',
        blocks: [{ kind: 'text', text: '这是今天任务历史消息' }],
        status: 'complete',
      },
    ];

    setupElectronApi(dbSnapshot);
    renderPage();

    // 默认选中更新的会话，侧栏按时间排在首位
    expect(await screen.findByText('这是今天任务历史消息')).toBeInTheDocument();
    const initialItems = screen.getAllByTestId('ai-chat-sidebar-item');
    expect(initialItems.map((el) => el.getAttribute('data-session-id'))).toEqual([
      newerSession.id,
      olderSession.id,
    ]);

    // 点击旧会话的置顶按钮 -> 进入「置顶」分组并排到第一，同时保留原始 updatedAt
    const pinButtons = screen.getAllByTestId('ai-chat-sidebar-pin');
    const olderPinBtn = pinButtons.find((btn) => btn.getAttribute('data-session-id') === olderSession.id);
    expect(olderPinBtn).toBeDefined();
    await act(async () => {
      fireEvent.click(olderPinBtn!);
    });

    await waitFor(() => {
      expect(screen.getByText('置顶')).toBeInTheDocument();
      const orderedIds = screen
        .getAllByTestId('ai-chat-sidebar-item')
        .map((el) => el.getAttribute('data-session-id'));
      expect(orderedIds).toEqual([olderSession.id, newerSession.id]);
    });
    const persistedOld = dbSnapshot.aiChatSessions.find((s) => s.id === olderSession.id);
    expect(persistedOld?.pinned).toBe(true);
    expect(persistedOld?.updatedAt).toBe('2026-12-10T09:00:00.000Z');

    // 点击当前活跃会话（newerSession）的删除按钮 -> 弹出 PaperModal 确认弹窗
    const deleteButtons = screen.getAllByTestId('ai-chat-sidebar-delete');
    const newerDeleteBtn = deleteButtons.find((btn) => btn.getAttribute('data-session-id') === newerSession.id);
    expect(newerDeleteBtn).toBeDefined();
    await act(async () => {
      fireEvent.click(newerDeleteBtn!);
    });

    const deleteModal = await screen.findByTestId('ai-delete-session-modal');
    expect(within(deleteModal).getByText(/今天的任务整理/)).toBeInTheDocument();

    // 确认删除 -> 归档该会话并自动切到剩余的置顶会话
    await act(async () => {
      fireEvent.click(within(deleteModal).getByRole('button', { name: '确认删除' }));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('ai-delete-session-modal')).not.toBeInTheDocument();
      expect(screen.getByText('这是上周复习历史消息')).toBeInTheDocument();
      expect(screen.getAllByTestId('ai-chat-sidebar-item')).toHaveLength(1);
    });
    expect(dbSnapshot.aiChatSessions.find((s) => s.id === newerSession.id)?.archivedAt).toBeTruthy();
  });

  it('supports inline sidebar rename persistence, Ctrl+K/Ctrl+Shift+N shortcuts, and CompletedActionsCard page navigation', async () => {
    const session = {
      id: 'sess-ux-r2',
      title: '初始学习计划',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-24',
      createdAt: '2026-12-24T08:00:00.000Z',
      updatedAt: '2026-12-24T09:00:00.000Z',
      archivedAt: null,
    };
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-ux-r2-u',
        sessionId: session.id,
        role: 'user',
        createdAt: '2026-12-24T09:00:00.000Z',
        text: '帮我新建背单词待办',
        blocks: [{ kind: 'text', text: '帮我新建背单词待办' }],
        status: 'complete',
      },
      {
        id: 'msg-ux-r2-a',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T09:00:02.000Z',
        text: '已经为你创建了背单词待办。',
        blocks: [{ kind: 'text', text: '已经为你创建了背单词待办。' }],
        status: 'complete',
      },
    ];
    dbSnapshot.aiActionExecutions = [
      {
        id: 'exec-ux-r2-1',
        proposalId: 'agent-call:ux-r2-1',
        sessionId: session.id,
        messageId: 'msg-ux-r2-a',
        executedAt: '2026-12-24T09:00:02.000Z',
        executor: 'auto',
        commandName: 'task.create',
        resultSummary: '已创建待办「背单词」',
        undoAvailable: true,
      },
    ];

    setupElectronApi(dbSnapshot);
    const onNavigateToPage = vi.fn();
    renderPage({ onNavigateToPage });

    expect(await screen.findByText('已经为你创建了背单词待办。')).toBeInTheDocument();

    // 1. 点击工作成果卡片上的「去查看」直达任务管理页 ('2')
    fireEvent.click(screen.getByTestId('ai-completed-action-open-exec-ux-r2-1'));
    expect(onNavigateToPage).toHaveBeenCalledWith('2');

    // 2. 侧边栏原位重命名并持久化（保留原 updatedAt）
    fireEvent.click(screen.getByTestId('ai-chat-sidebar-rename'));
    const renameInput = screen.getByTestId('ai-chat-sidebar-rename-input');
    await act(async () => {
      fireEvent.change(renameInput, { target: { value: '英语背词专项' } });
      fireEvent.keyDown(renameInput, { key: 'Enter' });
    });

    await waitFor(() => {
      expect(dbSnapshot.aiChatSessions.find((s) => s.id === session.id)?.title).toBe('英语背词专项');
    });
    expect(dbSnapshot.aiChatSessions.find((s) => s.id === session.id)?.updatedAt).toBe('2026-12-24T09:00:00.000Z');

    // 3. Ctrl+K 自动展开侧边栏并聚焦搜索框
    fireEvent.click(screen.getByTestId('ai-chat-sidebar-toggle'));
    expect(screen.getByTestId('ai-chat-sidebar')).toHaveAttribute('data-open', 'false');
    await act(async () => {
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    });
    expect(screen.getByTestId('ai-chat-sidebar')).toHaveAttribute('data-open', 'true');
    expect(document.activeElement).toBe(screen.getByTestId('ai-chat-sidebar-search'));

    // 4. 将焦点移回主输入框后，Ctrl+Shift+N 快速新建空白会话并切入动态启动页
    screen.getByRole('textbox', { name: 'AI 输入' }).focus();
    await act(async () => {
      fireEvent.keyDown(window, { key: 'N', ctrlKey: true, shiftKey: true });
    });
    expect(await screen.findByTestId('ai-chat-startup')).toBeInTheDocument();
  });

  it('AIFE-5: serializes LIFO batch undo strictly across rapid double-click and blocks mid-batch single-item undo', async () => {
    const session = createSession({ id: 'session-lifo-lock', title: '批量撤销串行锁测试' });
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-lifo-1',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T09:00:00.000Z',
        text: '已连续执行三项写入操作。',
        blocks: [{ kind: 'text', text: '已连续执行三项写入操作。' }],
        status: 'complete',
      },
    ];
    dbSnapshot.aiActionExecutions = [
      {
        id: 'exec-lifo-1',
        proposalId: 'agent-call:lifo-1',
        sessionId: session.id,
        messageId: 'msg-lifo-1',
        runId: 'run-lifo-1',
        executedAt: '2026-12-24T09:00:01.000Z',
        executor: 'auto',
        commandName: 'task.create',
        resultSummary: '第一步：新建待办',
        undoAvailable: true,
        undoPayload: { kind: 'agent.undoToken', undoToken: 'tok-1', toolName: 'task.create' },
      },
      {
        id: 'exec-lifo-2',
        proposalId: 'agent-call:lifo-2',
        sessionId: session.id,
        messageId: 'msg-lifo-1',
        runId: 'run-lifo-1',
        executedAt: '2026-12-24T09:00:02.000Z',
        executor: 'auto',
        commandName: 'task.updateFields',
        resultSummary: '第二步：修改标题',
        undoAvailable: true,
        undoPayload: { kind: 'agent.undoToken', undoToken: 'tok-2', toolName: 'task.updateFields' },
      },
      {
        id: 'exec-lifo-3',
        proposalId: 'agent-call:lifo-3',
        sessionId: session.id,
        messageId: 'msg-lifo-1',
        runId: 'run-lifo-1',
        executedAt: '2026-12-24T09:00:03.000Z',
        executor: 'auto',
        commandName: 'task.markStatus',
        resultSummary: '第三步：标记完成',
        undoAvailable: true,
        undoPayload: { kind: 'agent.undoToken', undoToken: 'tok-3', toolName: 'task.markStatus' },
      },
    ];

    const callOrder: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const resolvers = new Map<string, () => void>();

    setupElectronApi(dbSnapshot, {
      aiAgentUndo: vi.fn(async (input: { undoToken: string }) => {
        callOrder.push(input.undoToken);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise<void>((resolve) => {
          resolvers.set(input.undoToken, resolve);
        });
        inFlight -= 1;
        return { ok: true, message: `已撤销 ${input.undoToken}` };
      }),
    });

    renderPage();
    expect(await screen.findByText('已连续执行三项写入操作。')).toBeInTheDocument();

    const undoAllBtn = screen.getByTestId('ai-completed-actions-undo-all');
    const singleUndo1 = screen.getByTestId('ai-completed-action-undo-exec-lifo-1');
    const singleUndo2 = screen.getByTestId('ai-completed-action-undo-exec-lifo-2');
    const singleUndo3 = screen.getByTestId('ai-completed-action-undo-exec-lifo-3');

    // 同一帧连续双击「全部撤销」+ 企图穿插点击单条撤销：只能启动最末项 tok-3
    await act(async () => {
      fireEvent.click(undoAllBtn);
      fireEvent.click(undoAllBtn);
      fireEvent.click(singleUndo1);
    });

    expect(callOrder).toEqual(['tok-3']);
    expect(maxInFlight).toBe(1);
    expect(undoAllBtn).toBeDisabled();
    expect(singleUndo1).toBeDisabled();
    expect(singleUndo2).toBeDisabled();
    expect(singleUndo3).toBeDisabled();

    // 放行 tok-3 -> 严格按 LIFO 进入 tok-2
    await act(async () => {
      resolvers.get('tok-3')?.();
    });
    await waitFor(() => {
      expect(callOrder).toEqual(['tok-3', 'tok-2']);
    });
    expect(maxInFlight).toBe(1);
    expect(screen.getByTestId('ai-completed-action-undo-exec-lifo-1')).toBeDisabled();

    // 放行 tok-2 -> 严格按 LIFO 进入 tok-1
    await act(async () => {
      resolvers.get('tok-2')?.();
    });
    await waitFor(() => {
      expect(callOrder).toEqual(['tok-3', 'tok-2', 'tok-1']);
    });

    await act(async () => {
      resolvers.get('tok-1')?.();
    });
    await waitFor(() => {
      expect(screen.getByTestId('ai-completed-actions-card')).toHaveAttribute('data-all-undone', 'true');
    });
    expect(maxInFlight).toBe(1);
    expect(callOrder).toEqual(['tok-3', 'tok-2', 'tok-1']);
  });

  it('AIFE-6: retries resume and turn persistence strictly into original targetSessionId without blank resumed-user ghosts, cross-session deadlock, or incognito writes', async () => {
    const session1 = createSession({
      id: 'session-retry-1',
      title: '会话一',
      updatedAt: '2026-12-24T10:00:00.000Z',
    });
    const session2 = createSession({
      id: 'session-retry-2',
      title: '会话二',
      updatedAt: '2026-12-24T09:00:00.000Z',
    });
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [session1, session2];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-r1-assist',
        sessionId: session1.id,
        role: 'assistant',
        createdAt: '2026-12-24T10:00:00.000Z',
        text: '会话一待审批初始回复',
        blocks: [{ kind: 'text', text: '会话一待审批初始回复' }],
        status: 'complete',
      },
      {
        id: 'msg-r2-assist',
        sessionId: session2.id,
        role: 'assistant',
        createdAt: '2026-12-24T09:00:00.000Z',
        text: '会话二待审批初始回复',
        blocks: [{ kind: 'text', text: '会话二待审批初始回复' }],
        status: 'complete',
      },
    ];

    const pendingRunsStore: AgentPendingRunSummary[] = [
      {
        runId: 'run-retry-s1',
        sessionId: session1.id,
        assistantMessageId: 'msg-r1-assist',
        status: 'awaiting_approval',
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: '2026-12-24T10:00:00.000Z',
        updatedAt: '2026-12-24T10:00:00.000Z',
        pendingActions: [
          {
            toolCallId: 'tc-r1',
            toolName: 'task.create',
            riskTier: 'tier_b',
            label: '会话一待办',
            summary: '会话一待办',
            args: { title: '会话一待办' },
            expectedVersions: [],
            idempotencyKey: 'idem-r1',
          },
        ],
      },
      {
        runId: 'run-retry-s2',
        sessionId: session2.id,
        assistantMessageId: 'msg-r2-assist',
        status: 'awaiting_approval',
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: '2026-12-24T09:00:00.000Z',
        updatedAt: '2026-12-24T09:00:00.000Z',
        pendingActions: [
          {
            toolCallId: 'tc-r2',
            toolName: 'task.create',
            riskTier: 'tier_b',
            label: '会话二待办',
            summary: '会话二待办',
            args: { title: '会话二待办' },
            expectedVersions: [],
            idempotencyKey: 'idem-r2',
          },
        ],
      },
    ];

    let failDbWrite = true;
    setupElectronApi(dbSnapshot, {
      pendingRuns: pendingRunsStore,
      aiAgentRun: vi.fn(async (input) => createCompletedResult(input, {
        replyText: '会话一普通发送但初次落库失败',
      })),
      aiAgentResume: vi.fn(async (input: { runId: string }) => {
        const idx = pendingRunsStore.findIndex((r) => r.runId === input.runId);
        const matched = idx >= 0 ? pendingRunsStore.splice(idx, 1)[0] : undefined;
        return createCompletedResult(
          {
            sessionId: matched?.sessionId ?? session1.id,
            assistantMessageId: matched?.assistantMessageId ?? 'msg-r1-assist',
            providerPreset: 'openai',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-4.1-mini',
            input: '',
          },
          {
            runId: input.runId,
            replyText: matched?.sessionId === session2.id ? '会话二审批已完成' : '会话一审批已完成',
            toolTrace: [
              {
                toolCallId: matched?.sessionId === session2.id ? 'tc-r2' : 'tc-r1',
                toolName: 'task.create',
                step: 1,
                riskTier: 'tier_b',
                status: 'succeeded',
                argumentSummary: 'ok',
                resultSummary: matched?.sessionId === session2.id ? '已建会话二待办' : '已建会话一待办',
                undoToken: matched?.sessionId === session2.id ? 'tok-r2' : 'tok-r1',
                durationMs: 5,
              },
            ],
          },
        );
      }),
      dbChatMutate: async (mutation) => {
        if (
          failDbWrite
          && (mutation.type === 'patchMessage' || mutation.type === 'appendMessage')
        ) {
          throw new Error('SQLite busy');
        }
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return {
          changedKeys: applied.changedKeys,
          collections: applied.collections,
        };
      },
    });

    renderPage();
    expect(await screen.findByText('会话一待审批初始回复')).toBeInTheDocument();

    // 1. 会话一审批恢复遇落库失败 + 会话一新发送遇落库失败
    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: '确认执行' }))[0]!);
    });
    expect(await screen.findByTestId('ai-chat-persist-warning')).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByRole('textbox', { name: 'AI 输入' }), {
        target: { value: '会话一待重试发送消息' },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('会话一普通发送但初次落库失败')).toBeInTheDocument();

    // 2. 切到会话二并让会话二审批恢复同样遇落库失败（两会话均有 resume-patch 挂起）
    const sidebarItems = await screen.findAllByTestId('ai-chat-sidebar-item');
    const session2Btn = sidebarItems.find((item) => item.dataset.sessionId === session2.id);
    await act(async () => {
      fireEvent.click(session2Btn!);
    });
    expect(await screen.findByText('会话二待审批初始回复')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: '确认执行' }))[0]!);
    });
    expect(await screen.findByText('会话二审批已完成')).toBeInTheDocument();

    // 3. 切入无痕模式：重试保存横幅必须隐藏，杜绝在无痕态触发任何落库
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-composer-incognito-toggle'));
    });
    expect(screen.queryByTestId('ai-chat-persist-warning')).not.toBeInTheDocument();

    // 4. 退出无痕回到会话二，解除 DB 故障后点击「重试保存」：
    //    - 两个会话各自写回原始 targetSessionId，无跨会话串写与死锁
    //    - 绝不注入空白 id='resumed-user' 幽灵用户气泡
    //    - 绝不产生 incognito:* 持久化记录
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-composer-flag-incognito'));
    });
    expect(await screen.findByTestId('ai-chat-persist-warning')).toBeInTheDocument();

    failDbWrite = false;
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-persist-retry'));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('ai-chat-persist-warning')).not.toBeInTheDocument();
    });

    const allMessages = dbSnapshot.aiChatMessages as AIChatMessage[];
    expect(allMessages.some((m) => m.id === 'resumed-user')).toBe(false);
    expect(allMessages.some((m) => m.role === 'user' && !(m.text ?? '').trim())).toBe(false);
    expect(allMessages.some((m) => m.sessionId.startsWith('incognito:'))).toBe(false);

    // 会话一的审批回复与普通发送都严格落在了 session1，绝未污染 session2
    expect(allMessages.find((m) => m.id === 'msg-r1-assist')).toMatchObject({
      sessionId: session1.id,
      text: '会话一审批已完成',
    });
    expect(
      allMessages.find((m) => m.text === '会话一待重试发送消息')?.sessionId,
    ).toBe(session1.id);
    expect(
      allMessages.find((m) => m.text === '会话一普通发送但初次落库失败')?.sessionId,
    ).toBe(session1.id);

    // 会话二只有会话二自己的消息，无任何来自会话一的消息
    expect(allMessages.find((m) => m.id === 'msg-r2-assist')).toMatchObject({
      sessionId: session2.id,
      text: '会话二审批已完成',
    });
    const s2Messages = allMessages.filter((m) => m.sessionId === session2.id);
    expect(s2Messages.map((m) => m.id)).toEqual(['msg-r2-assist']);
  });

  it('guards Ctrl+K and Ctrl+Shift+N against IME, external modals, inline rename, and non-composer inputs, while collapsing popovers (#68 #3)', async () => {
    const session = createSession({
      id: 'sess-shortcut-guard',
      title: '快捷键边界会话',
      updatedAt: '2026-12-24T09:00:00.000Z',
    });
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-sc-a',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T09:00:01.000Z',
        text: '快捷键测试消息正文',
        blocks: [{ kind: 'text', text: '快捷键测试消息正文' }],
        status: 'complete',
      },
    ];
    setupElectronApi(dbSnapshot);

    renderPage();
    expect(await screen.findByText('快捷键测试消息正文')).toBeInTheDocument();

    const composer = screen.getByRole('textbox', { name: 'AI 输入' });

    // 1. IME 组合态下不触发快捷键
    await act(async () => {
      fireEvent.keyDown(window, { key: 'N', ctrlKey: true, shiftKey: true, isComposing: true });
      fireEvent.keyDown(window, { key: 'N', ctrlKey: true, shiftKey: true, keyCode: 229 });
    });
    expect(screen.queryByTestId('ai-chat-startup')).not.toBeInTheDocument();

    // 2. 外部 [role="dialog"] 弹窗打开时不触发快捷键
    const externalDialog = document.createElement('div');
    externalDialog.setAttribute('role', 'dialog');
    externalDialog.textContent = '外部设置弹窗';
    document.body.appendChild(externalDialog);
    try {
      await act(async () => {
        fireEvent.keyDown(window, { key: 'N', ctrlKey: true, shiftKey: true });
      });
      expect(screen.queryByTestId('ai-chat-startup')).not.toBeInTheDocument();
    } finally {
      externalDialog.remove();
    }

    // 3. 侧栏原位重命名进行中，Ctrl+K / Ctrl+Shift+N 均不抢焦点或提前提交重命名
    fireEvent.click(screen.getByTestId('ai-chat-sidebar-rename'));
    const renameInput = screen.getByTestId('ai-chat-sidebar-rename-input');
    fireEvent.change(renameInput, { target: { value: '编辑中未完成标题' } });
    await act(async () => {
      fireEvent.keyDown(renameInput, { key: 'k', ctrlKey: true });
      fireEvent.keyDown(renameInput, { key: 'N', ctrlKey: true, shiftKey: true });
    });
    expect(screen.getByTestId('ai-chat-sidebar-rename-input')).toHaveValue('编辑中未完成标题');
    expect(screen.queryByTestId('ai-chat-startup')).not.toBeInTheDocument();
    fireEvent.keyDown(renameInput, { key: 'Escape' });

    // 4. 在非主输入框（如侧栏搜索框）中按 Ctrl+Shift+N 不误清空当前会话
    const searchInput = screen.getByTestId('ai-chat-sidebar-search');
    searchInput.focus();
    await act(async () => {
      fireEvent.keyDown(searchInput, { key: 'N', ctrlKey: true, shiftKey: true });
    });
    expect(screen.queryByTestId('ai-chat-startup')).not.toBeInTheDocument();

    // 5. 在主输入框中打开 `+` 菜单后按 Ctrl+K：先收起输入区弹层，再展开侧栏并聚焦搜索框
    composer.focus();
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    expect(screen.getByTestId('ai-composer-tools-menu')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ai-chat-sidebar-toggle'));
    composer.focus();
    await act(async () => {
      fireEvent.keyDown(composer, { key: 'k', ctrlKey: true });
    });
    expect(screen.queryByTestId('ai-composer-tools-menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('ai-chat-sidebar')).toHaveAttribute('data-open', 'true');
    expect(document.activeElement).toBe(screen.getByTestId('ai-chat-sidebar-search'));
  });

  it('always wires memory execution targets without page/settings callbacks and enforces capability + busy guards (#68 #10)', async () => {
    const session = createSession({
      id: 'sess-mem-nav',
      title: '记忆跳转会话',
      updatedAt: '2026-12-24T09:00:00.000Z',
    });
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-mem-a',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T09:00:01.000Z',
        text: '已记住你的学习偏好。',
        blocks: [{ kind: 'text', text: '已记住你的学习偏好。' }],
        status: 'complete',
      },
    ];
    dbSnapshot.aiActionExecutions = [
      {
        id: 'exec-mem-1',
        proposalId: 'agent-call:mem-1',
        sessionId: session.id,
        messageId: 'msg-mem-a',
        executedAt: '2026-12-24T09:00:01.000Z',
        executor: 'auto',
        commandName: 'memory.save_fact',
        resultSummary: '已保存长期记忆',
        undoAvailable: true,
      },
    ];
    setupElectronApi(dbSnapshot);

    // 不传入 onNavigateToPage / onOpenSettings 时，memory.* 依然展示「去查看」并打开记忆中心弹窗
    renderPage();
    const openMemoryBtn = await screen.findByTestId('ai-completed-action-open-exec-mem-1');
    fireEvent.click(openMemoryBtn);
    expect(await screen.findByTestId('ai-memory-center-modal')).toBeInTheDocument();
  });

  it('CompletedActionsCard hides unsupported targets via canNavigateToTarget and disables page targets while busy (#68 #10)', () => {
    const onNavigateToTarget = vi.fn();
    const executions: AIActionExecution[] = [
      {
        id: 'exec-page-1',
        proposalId: 'p-1',
        executedAt: '2026-12-24T09:00:00.000Z',
        executor: 'auto',
        commandName: 'task.create',
        resultSummary: '已创建待办',
        undoAvailable: true,
      },
      {
        id: 'exec-mem-2',
        proposalId: 'p-2',
        executedAt: '2026-12-24T09:00:01.000Z',
        executor: 'auto',
        commandName: 'memory.save_fact',
        resultSummary: '已保存记忆',
        undoAvailable: true,
      },
      {
        id: 'exec-set-3',
        proposalId: 'p-3',
        executedAt: '2026-12-24T09:00:02.000Z',
        executor: 'auto',
        commandName: 'settings.update_public',
        resultSummary: '已更新设置',
        undoAvailable: true,
      },
    ];

    render(
      <CompletedActionsCard
        messageId="m-1"
        executions={executions}
        busy
        onUndoExecution={vi.fn()}
        onNavigateToTarget={onNavigateToTarget}
        canNavigateToTarget={(target) => target.kind !== 'settings'}
      />,
    );

    // settings 不受支持 -> 隐藏「去查看」
    expect(screen.queryByTestId('ai-completed-action-open-exec-set-3')).not.toBeInTheDocument();
    // page 在 busy 期间禁用
    const pageOpenBtn = screen.getByTestId('ai-completed-action-open-exec-page-1');
    expect(pageOpenBtn).toBeDisabled();
    fireEvent.click(pageOpenBtn);
    expect(onNavigateToTarget).not.toHaveBeenCalled();

    // memory 弹窗不卸载页面，busy 期间仍可点击
    const memOpenBtn = screen.getByTestId('ai-completed-action-open-exec-mem-2');
    expect(memOpenBtn).toBeEnabled();
    fireEvent.click(memOpenBtn);
    expect(onNavigateToTarget).toHaveBeenCalledTimes(1);
  });

  it('updates circadian welcome greeting live across time bands via 60s timer and visibilitychange (#68 #12)', async () => {
    vi.useFakeTimers();
    // 2026-12-23 周三 11:59:30（早上好）
    vi.setSystemTime(new Date(2026, 11, 23, 11, 59, 30));

    expect(getCircadianWelcomeKey(new Date(2026, 11, 23, 9, 0, 0))).toBe('2026-12-23-0-morning');
    expect(getCircadianWelcomeKey(new Date(2026, 11, 23, 12, 0, 0))).toBe('2026-12-23-0-midday');
    expect(getCircadianWelcomeKey(new Date(2026, 11, 23, 15, 0, 0))).toBe('2026-12-23-0-afternoon');
    expect(getCircadianWelcomeKey(new Date(2026, 11, 23, 19, 0, 0))).toBe('2026-12-23-0-evening');
    expect(getCircadianWelcomeKey(new Date(2026, 11, 26, 23, 0, 0))).toBe('2026-12-26-1-night');

    const dbSnapshot = createEmptyDbSnapshot();
    setupElectronApi(dbSnapshot);

    renderPage();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('早上好，今天想先推进哪件事？')).toBeInTheDocument();

    // 推进 60s 跨过 12:00 边界 -> 问候实时刷新为「中午好」
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('中午好，需要记录或整理一下吗？')).toBeInTheDocument();

    // 直接跨入晚间并触发 visibilitychange -> 立即刷新为「晚上好」
    vi.setSystemTime(new Date(2026, 11, 23, 19, 30, 0));
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByText('晚上好，来收尾今天还是聊聊想法？')).toBeInTheDocument();
  });

  it('renders ProfileAndMemoryPanel empty UI in MemoryCenterModal even when memorySnapshot is undefined and elevates stackLevel in drawer surface (#68 #18, #69 #15)', async () => {
    const { unmount } = render(
      <AntdApp>
        <MemoryCenterModal
          open
          onClose={vi.fn()}
          stackLevel={2}
          memorySnapshot={undefined}
          memoryLoading={false}
        />
      </AntdApp>,
    );

    const modal = await screen.findByTestId('ai-memory-center-modal');
    expect(within(modal).getByTestId('ai-profile-memory-panel')).toBeInTheDocument();
    expect(within(modal).getByTestId('ai-memory-empty')).toBeInTheDocument();
    expect(modal.closest('.paper-modal')).toHaveClass('paper-modal--stack-top');
    unmount();

    // 抽屉模式下点开「记忆与画像」同样采用 stackLevel=2（paper-modal--stack-top）
    const dbSnapshot = createEmptyDbSnapshot();
    setupElectronApi(dbSnapshot, { withAgentRuntime: false });
    renderPage({ surfaceMode: 'drawer' });
    const memoryBtn = await screen.findByTestId('ai-topbar-memory-btn');
    fireEvent.click(memoryBtn);

    const drawerModal = await screen.findByTestId('ai-memory-center-modal');
    expect(within(drawerModal).getByTestId('ai-profile-memory-panel')).toBeInTheDocument();
    expect(drawerModal.closest('.paper-modal')).toHaveClass('paper-modal--stack-top');
  });

  it('preserves unsent composer draft on save-to-note and gates CompletedActionsCard navigation per target capability when onNavigateToPage is absent', async () => {
    const session = createSession({
      id: 'sess-glue-regression',
      title: '联调回归会话',
      updatedAt: '2026-12-24T09:30:00.000Z',
    });
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-glue-u',
        sessionId: session.id,
        role: 'user',
        createdAt: '2026-12-24T09:30:00.000Z',
        text: '帮我记一下偏好并建个待办',
        blocks: [{ kind: 'text', text: '帮我记一下偏好并建个待办' }],
        status: 'complete',
      },
      {
        id: 'msg-glue-a',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T09:30:02.000Z',
        text: '这是值得整理存入笔记的总结正文。',
        blocks: [{ kind: 'text', text: '这是值得整理存入笔记的总结正文。' }],
        status: 'complete',
      },
    ];
    dbSnapshot.aiActionExecutions = [
      {
        id: 'exec-glue-mem',
        proposalId: 'agent-call:glue-mem',
        sessionId: session.id,
        messageId: 'msg-glue-a',
        executedAt: '2026-12-24T09:30:02.000Z',
        executor: 'auto',
        commandName: 'memory.save_fact',
        resultSummary: '已保存偏好记忆',
        undoAvailable: true,
      },
      {
        id: 'exec-glue-task',
        proposalId: 'agent-call:glue-task',
        sessionId: session.id,
        messageId: 'msg-glue-a',
        executedAt: '2026-12-24T09:30:02.000Z',
        executor: 'auto',
        commandName: 'task.create',
        resultSummary: '已创建待办「整理笔记」',
        undoAvailable: true,
      },
    ];

    const api = setupElectronApi(dbSnapshot, {
      aiAgentRun: vi.fn(async (input) => createCompletedResult(input, {
        replyText: '已为你准备笔记保存确认卡。',
      })),
    });

    // 不传 onNavigateToPage：memory.* 保留「去查看」，task.create 隐藏「去查看」
    renderPage();
    expect(await screen.findByText('这是值得整理存入笔记的总结正文。')).toBeInTheDocument();

    expect(screen.getByTestId('ai-completed-action-open-exec-glue-mem')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-completed-action-open-exec-glue-task')).not.toBeInTheDocument();

    // 在输入框写一段未发送草稿，点击「存入笔记」后草稿完整保留
    const textbox = screen.getByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '还没写完的下一条草稿' } });
    });
    expect(textbox).toHaveValue('还没写完的下一条草稿');

    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-msg-save-to-note'));
    });
    expect(await screen.findByTestId('ai-save-to-note-modal')).toBeInTheDocument();
    expect(api.aiAgentRun).toHaveBeenCalledTimes(0);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-save-to-note-ai'));
    });

    expect(await screen.findByText('已为你准备笔记保存确认卡。')).toBeInTheDocument();
    expect(api.aiAgentRun).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('textbox', { name: 'AI 输入' })).toHaveValue('还没写完的下一条草稿');
  });

  it('LM-028 (Q2=2) & LM-031: restores attachedRefs on quote and strips them with notice when sending under local-only', async () => {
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
        allowLocalRecordsRead: true,
        outboundPolicy: 'local-only',
      },
    });
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.settings = {
      ...(dbSnapshot.settings as Record<string, unknown>),
      ai: {
        allowLocalRecordsRead: true,
        outboundPolicy: 'local-only',
      },
    };
    const session = createSession({
      id: 'sess-lm-028-ui',
      title: '引用测试会话',
      updatedAt: '2026-12-28T09:01:00.000Z',
    });
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-lm-028-u',
        sessionId: session.id,
        role: 'user',
        createdAt: '2026-12-28T09:00:00.000Z',
        text: '请总结这段资料',
        attachedRefs: [
          {
            id: 'note-ref-ui-1',
            kind: 'note',
            title: '隐私备忘录',
            date: '2026-12-28',
            excerpt: '不能外发的摘录',
          },
        ],
        blocks: [{ kind: 'text', text: '请总结这段资料' }],
        status: 'complete',
      },
      {
        id: 'msg-lm-028-a',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-28T09:00:05.000Z',
        text: '已收到。',
        blocks: [{ kind: 'text', text: '已收到。' }],
        status: 'complete',
      },
    ];

    const api = setupElectronApi(dbSnapshot, {
      aiAgentRun: vi.fn(async (input) => createCompletedResult(input, { replyText: '纯文字回复。' })),
    });

    renderPage();
    expect(await screen.findByText('请总结这段资料')).toBeInTheDocument();

    // LM-031: 点击「引用到输入框」应一并恢复 @引用 筹码
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '引用到输入框' }));
    });
    expect(screen.getByTestId('ai-attached-refs')).toHaveTextContent('隐私备忘录');

    // LM-028 (Q2=2): local-only 模式下点击发送 -> 照常发送文字，剥离 attachedRefs
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect(await screen.findByText('纯文字回复。')).toBeInTheDocument();
    const aiAgentRunSpy = api.aiAgentRun as ReturnType<typeof vi.fn>;
    expect(aiAgentRunSpy).toHaveBeenCalledTimes(1);
    const sentInput = aiAgentRunSpy.mock.calls[0]?.[0] as { input?: string; attachedRefs?: unknown } | undefined;
    expect(sentInput?.input).toBe('请总结这段资料');
    expect(sentInput?.attachedRefs).toBeUndefined();
    expect(screen.queryByTestId('ai-attached-refs')).not.toBeInTheDocument();
  });

  it('shows built-in AI config and one-click external AI entry on startup when built-in AI is unconfigured', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    readSettingsSnapshotMock.mockResolvedValue({ general: {}, interface: {}, ai: {} });
    readStatusMock.mockResolvedValue({ hasKey: false, storageMode: 'safe-storage' });
    setupElectronApi(dbSnapshot);

    const onOpenAISettings = vi.fn();
    const onOpenExternalAgentHub = vi.fn();

    render(
      <AntdApp>
        <AIAssistantPage
          surfaceMode="workbench"
          onOpenAISettings={onOpenAISettings}
          onOpenExternalAgentHub={onOpenExternalAgentHub}
        />
      </AntdApp>,
    );

    const actions = await screen.findByTestId('ai-startup-unconfigured-actions');
    fireEvent.click(within(actions).getByRole('button', { name: '配置内置 AI' }));
    expect(onOpenAISettings).toHaveBeenCalledTimes(1);

    fireEvent.click(within(actions).getByRole('button', { name: /一键连接外部 AI/ }));
    expect(onOpenExternalAgentHub).toHaveBeenCalledTimes(1);
  });

  it('AI-UX-004: saves directly to local note without calling aiAgentRun when choosing local save in modal', async () => {
    const session = createSession({
      id: 'sess-save-local',
      title: '本地直存会话',
      updatedAt: '2026-12-24T09:30:00.000Z',
    });
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-local-a',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T09:30:02.000Z',
        text: '这是一段直接写入本地的回复正文。',
        blocks: [{ kind: 'text', text: '这是一段直接写入本地的回复正文。' }],
        status: 'complete',
      },
    ];
    const api = setupElectronApi(dbSnapshot);
    const createMock = vi.fn(async () => ({ success: true }));
    const writeFileMock = vi.fn(async () => ({ success: true }));
    const prevNotesApiDescriptor = Object.getOwnPropertyDescriptor(window, 'notesAPI');
    Object.defineProperty(window, 'notesAPI', {
      configurable: true,
      writable: true,
      value: {
        create: createMock,
        writeFile: writeFileMock,
        delete: vi.fn(async () => ({ success: true })),
      } as unknown as NotesAPI,
    });

    try {
      renderPage();
      expect(await screen.findByText('这是一段直接写入本地的回复正文。')).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByTestId('ai-msg-save-to-note'));
      });
      expect(await screen.findByTestId('ai-save-to-note-modal')).toBeInTheDocument();
      expect(api.aiAgentRun).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.click(screen.getByTestId('ai-save-to-note-local'));
      });
      await waitFor(() => {
        expect(writeFileMock).toHaveBeenCalledTimes(1);
      });
      expect(createMock).toHaveBeenCalledTimes(1);
      expect(api.aiAgentRun).not.toHaveBeenCalled();
    } finally {
      if (prevNotesApiDescriptor) {
        Object.defineProperty(window, 'notesAPI', prevNotesApiDescriptor);
      } else {
        Reflect.deleteProperty(window, 'notesAPI');
      }
    }
  });

  it('STR-21: counts only awaiting_approval in topbar badge and prompts before sending a new message', async () => {
    const session = createSession({
      id: 'sess-pending-confirm',
      title: '挂起审批会话',
      updatedAt: '2026-12-24T09:30:00.000Z',
    });
    const dbSnapshot = createEmptyDbSnapshot();
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-p-u',
        sessionId: session.id,
        role: 'user',
        createdAt: '2026-12-24T09:30:00.000Z',
        text: '帮我删除旧任务',
        blocks: [{ kind: 'text', text: '帮我删除旧任务' }],
        status: 'complete',
      },
      {
        id: 'msg-p-a',
        sessionId: session.id,
        role: 'assistant',
        createdAt: '2026-12-24T09:30:02.000Z',
        text: '请确认以下操作。',
        blocks: [{ kind: 'text', text: '请确认以下操作。' }],
        status: 'complete',
      },
    ];
    const pendingRuns: AgentPendingRunSummary[] = [
      {
        runId: 'run-awaiting-1',
        sessionId: session.id,
        assistantMessageId: 'msg-p-a',
        status: 'awaiting_approval',
        createdAt: '2026-12-24T09:30:02.000Z',
        updatedAt: '2026-12-24T09:30:02.000Z',
        expiresAt: '2099-01-01T09:30:02.000Z',
        pendingActions: [
          {
            toolCallId: 'tc-del-1',
            toolName: 'task.delete',
            riskTier: 'tier_b',
            label: '删除旧任务',
            summary: '删除旧任务',
            args: { id: 'task-1' },
            expectedVersions: [],
            idempotencyKey: 'idem-del-1',
          },
        ],
      },
      {
        runId: 'run-superseded-old',
        sessionId: session.id,
        assistantMessageId: 'msg-p-a',
        status: 'superseded',
        createdAt: '2026-12-24T09:20:02.000Z',
        updatedAt: '2026-12-24T09:25:00.000Z',
        expiresAt: '2099-01-01T09:20:02.000Z',
        pendingActions: [],
      },
    ];
    const api = setupElectronApi(dbSnapshot, {
      pendingRuns,
      aiAgentRun: vi.fn(async (input) => createCompletedResult(input, { replyText: '新问题已处理。' })),
    });

    renderPage();
    expect(await screen.findByText('请确认以下操作。')).toBeInTheDocument();

    const inspectorToggle = screen.getByTestId('ai-topbar-inspector-toggle');
    await waitFor(() => {
      expect(inspectorToggle).toHaveTextContent('1');
    });

    const textbox = screen.getByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '换一个新问题' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect(await screen.findByTestId('ai-pending-approval-confirm-bar')).toBeInTheDocument();
    expect(api.aiAgentRun).not.toHaveBeenCalled();

    // 选择先处理上方待确认：关闭提示条并打开待确认工作台
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-pending-approval-focus-btn'));
    });
    expect(screen.queryByTestId('ai-pending-approval-confirm-bar')).not.toBeInTheDocument();
    expect(screen.getByTestId('ai-inspector-tab-actions')).toBeInTheDocument();

    // 再次发送并选择放弃旧待确认
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByTestId('ai-pending-approval-confirm-bar')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-pending-approval-supersede-btn'));
    });

    expect(await screen.findByText('新问题已处理。')).toBeInTheDocument();
    expect(api.aiAgentRun).toHaveBeenCalledTimes(1);
    const runArg = (api.aiAgentRun as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as AgentRunInput;
    expect(runArg.supersedePendingApprovals).toBe(true);
  });

  it('AI-UX-008: renders single drawer header with source label, compact hint, and inline close button', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    setupElectronApi(dbSnapshot);
    const onCloseDrawer = vi.fn();
    const onOpenFullWorkbench = vi.fn();

    render(
      <AntdApp>
        <AIAssistantPage
          surfaceMode="drawer"
          drawerSourceLabel="每日总结"
          isCompactDrawer
          onCloseDrawer={onCloseDrawer}
          onOpenFullWorkbench={onOpenFullWorkbench}
        />
      </AntdApp>,
    );

    expect(await screen.findByText('每日总结')).toBeInTheDocument();
    const compactHint = screen.getByTestId('ai-drawer-compact-hint');
    fireEvent.click(compactHint);
    expect(onOpenFullWorkbench).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('ai-drawer-close-button'));
    expect(onCloseDrawer).toHaveBeenCalledTimes(1);
  });
});
