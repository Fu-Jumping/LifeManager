import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import AIAssistantPage from './index';
import { useAgentTurnRunner } from './stores/useAgentTurnRunner';
import { resetSessionBusyRegistryForTests } from './stores/aiSessionBusyRegistry';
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
  getLocalAIAssistantSessionDraftScopeKey,
  readLocalAIAssistantDraft,
  writeLocalAIAssistantDraft,
} from '../../services/aiAssistantDraftStorage';
import {
  createPendingNewConversationPointer,
  readAIChatActiveSessionId,
  readLastWorkbenchAIChatSessionId,
  writeAIChatActiveSessionId,
  writeLastWorkbenchAIChatSessionId,
} from '../../components/AIAssistant/conversationSidebarUtils';
import { AI_SURFACE_SYNC_EVENT, useAIChatSessionStore } from './stores/useAIChatSessionStore';
import type { AIAssistantEntryContext } from '../../types/ai';
import { resetRawDbSnapshotForTests } from '../../services/dbSnapshot';
import type {
  AgentPendingRunSummary,
  AgentRunInput,
  AgentRunResult,
} from '../../types/aiAgent';
import type { AgentMemoryCenterSnapshot } from '../../types/aiMemory';
import type { AIChatSession } from '../../types/ai';
import type { AIChatStreamEvent } from '../../types/aiStream';

const {
  readSettingsSnapshotMock,
  readStatusMock,
  aiModelDiscoveryListModelsMock,
  cancelRunMock,
} = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
  readStatusMock: vi.fn(),
  aiModelDiscoveryListModelsMock: vi.fn(),
  cancelRunMock: vi.fn(async () => true),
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
  listActiveReflectionLetters: vi.fn(async () => []),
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
    model: 'deepseek-chat',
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
  replyText: '已收到请求。',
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

const setupElectronApi = (
  dbSnapshot: ChatCollectionsSnapshot & Record<string, unknown>,
  options: {
    pendingRuns?: AgentPendingRunSummary[];
    aiAgentRun?: (input: AgentRunInput) => Promise<AgentRunResult>;
    aiAgentResume?: (input: { runId: string }) => Promise<AgentRunResult>;
    aiAgentReject?: (input: { runId: string }) => Promise<unknown>;
    aiAgentUndo?: (input: { undoToken: string; force?: boolean }) => Promise<unknown>;
    dbChatMutate?: (mutation: ChatCollectionMutation) => Promise<unknown>;
  } = {},
) => {
  const pendingRuns = [...(options.pendingRuns ?? [])];
  const subscribers = new Map<string, (event: AIChatStreamEvent) => void>();

  (window as unknown as { electronAPI: unknown }).electronAPI = {
    dbRead: vi.fn(async () => dbSnapshot),
    dbUpdate: vi.fn(async (key: string, value: unknown) => {
      dbSnapshot[key] = value;
      return dbSnapshot;
    }),
    dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) => readFromChatCollections(dbSnapshot, req)),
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
    aiAgentRun: vi.fn(async (input: AgentRunInput) => (
      options.aiAgentRun ? options.aiAgentRun(input) : createCompletedResult(input)
    )),
    aiAgentListPending: vi.fn(async () => [...pendingRuns]),
    aiAgentResume: vi.fn(async (input: { runId: string }) => {
      if (options.aiAgentResume) {
        return options.aiAgentResume(input);
      }
      return createCompletedResult({
        runId: input.runId,
        sessionId: 'session-1',
        assistantMessageId: 'ai-chat:resumed',
        providerPreset: 'deepseek',
        input: 'approve',
      });
    }),
    aiAgentReject: vi.fn(async (input: { runId: string }) => (
      options.aiAgentReject ? options.aiAgentReject(input) : { ok: true, runId: input.runId }
    )),
    aiAgentUndo: vi.fn(async (input: { undoToken: string; force?: boolean }) => (
      options.aiAgentUndo
        ? options.aiAgentUndo(input)
        : { ok: true, undone: true, undoToken: input.undoToken, toolName: 'task.create', resultSummary: '已撤销' }
    )),
    aiCancelRun: cancelRunMock,
    aiStreamSubscribe: vi.fn((runId: string, cb: (event: AIChatStreamEvent) => void) => {
      subscribers.set(runId, cb);
      return () => subscribers.delete(runId);
    }),
    aiMemoryList: vi.fn(async () => emptyMemorySnapshot),
  };
};

describe('AIAssistant Batch 1C black-box regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetRawDbSnapshotForTests();
    resetSessionBusyRegistryForTests();
    readSettingsSnapshotMock.mockResolvedValue({
      general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
      schedule: { dayStartHour: 0, startOfWeek: 1 },
      interface: {},
      diet: { dailyWaterGoal: 2000 },
      ai: {
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        enableStreaming: false,
        allowWellnessWrites: true,
      },
    });
    readStatusMock.mockResolvedValue({ hasKey: true, secretVersion: 1, available: true });
    aiModelDiscoveryListModelsMock.mockResolvedValue({
      ok: true,
      models: [{ id: 'deepseek-chat', label: 'DeepSeek Chat' }],
      source: 'preset',
    });
  });

  afterEach(() => {
    resetSessionBusyRegistryForTests();
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('AUD-001: cross-instance busy lock blocks S1 mutations in workbench while allowing S2 switch, and prevents draft resurrection on reactivation', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const s1 = createSession({ id: 'session-s1', title: '会话 S1', updatedAt: '2026-12-17T10:00:00.000Z' });
    const s2 = createSession({ id: 'session-s2', title: '会话 S2', updatedAt: '2026-12-17T09:00:00.000Z' });
    dbSnapshot.aiChatSessions = [s1, s2];
    dbSnapshot.aiChatMessages = [
      {
        id: 'm-s1-seed',
        sessionId: 'session-s1',
        role: 'assistant',
        createdAt: '2026-12-17T10:00:00.000Z',
        text: 'S1 历史消息',
        status: 'complete',
        blocks: [{ kind: 'text', text: 'S1 历史消息' }],
      },
    ];

    let releaseDrawerRun: (() => void) | null = null;
    const aiAgentRun = vi.fn(async (input: AgentRunInput) => {
      if (input.input === '抽屉后台运行') {
        await new Promise<void>((resolve) => {
          releaseDrawerRun = resolve;
        });
      }
      return createCompletedResult(input, { replyText: `完成:${input.input}` });
    });
    setupElectronApi(dbSnapshot, { aiAgentRun });

    const { rerender } = render(
      <AntdApp>
        <div data-testid="drawer-host">
          <AIAssistantPage surfaceMode="drawer" isSurfaceActive />
        </div>
        <div data-testid="workbench-host">
          <AIAssistantPage surfaceMode="workbench" isSurfaceActive />
        </div>
      </AntdApp>,
    );

    const drawerHost = screen.getByTestId('drawer-host');
    const workbenchHost = screen.getByTestId('workbench-host');

    const workbenchSidebarItems = await within(workbenchHost).findAllByTestId('ai-chat-sidebar-item');
    expect(workbenchSidebarItems).toHaveLength(2);
    await within(drawerHost).findByText('S1 历史消息');
    await within(workbenchHost).findByText('S1 历史消息');

    // 1. Workbench 输入草稿后切到后台 (isSurfaceActive = false)
    const wbInput = within(workbenchHost).getByRole('textbox', { name: 'AI 输入' });
    fireEvent.change(wbInput, { target: { value: '即将被抽屉发出的草稿' } });
    fireEvent.blur(wbInput);

    const activeDraftKey = getLocalAIAssistantDraftScopeKey(null);
    await waitFor(() => {
      expect(readLocalAIAssistantDraft(activeDraftKey)?.chatComposerText).toBe('即将被抽屉发出的草稿');
    });

    rerender(
      <AntdApp>
        <div data-testid="drawer-host">
          <AIAssistantPage surfaceMode="drawer" isSurfaceActive />
        </div>
        <div data-testid="workbench-host">
          <AIAssistantPage surfaceMode="workbench" isSurfaceActive={false} />
        </div>
      </AntdApp>,
    );

    // 2. Drawer 发送消息，清空 S1 草稿并在 S1 上持锁
    const drawerInput = within(drawerHost).getByRole('textbox', { name: 'AI 输入' });
    fireEvent.change(drawerInput, { target: { value: '抽屉后台运行' } });
    await act(async () => {
      fireEvent.click(within(drawerHost).getByRole('button', { name: '发送' }));
    });
    await waitFor(() => {
      expect(aiAgentRun).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'session-s1' }));
    });
    expect(readLocalAIAssistantDraft(activeDraftKey)).toBeNull();

    // 3. Workbench 重新激活：不得复活旧草稿，且在 S1 忙时禁用 S1 发送但允许切往 S2
    rerender(
      <AntdApp>
        <div data-testid="drawer-host">
          <AIAssistantPage surfaceMode="drawer" isSurfaceActive={false} />
        </div>
        <div data-testid="workbench-host">
          <AIAssistantPage surfaceMode="workbench" isSurfaceActive />
        </div>
      </AntdApp>,
    );

    await waitFor(() => {
      expect((within(workbenchHost).getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement).value).toBe('');
    });
    expect(readLocalAIAssistantDraft(activeDraftKey)).toBeNull();

    // Workbench 对 S1 锁定发送按钮，但可以点击侧边栏切换到空闲的 S2
    await waitFor(() => {
      expect(within(workbenchHost).getByRole('button', { name: '发送' })).toBeDisabled();
    });
    const wbItemsAfter = within(workbenchHost).getAllByTestId('ai-chat-sidebar-item');
    fireEvent.click(wbItemsAfter[1]!);
    await waitFor(() => {
      expect(wbItemsAfter[1]).toHaveAttribute('aria-current', 'true');
    });
    expect(within(workbenchHost).getByRole('button', { name: '发送' })).not.toBeDisabled();

    // 切回 S1 后仍保持锁态直到抽屉完成
    fireEvent.click(wbItemsAfter[0]!);
    await waitFor(() => {
      expect(wbItemsAfter[0]).toHaveAttribute('aria-current', 'true');
      expect(within(workbenchHost).getByRole('button', { name: '发送' })).toBeDisabled();
    });

    await act(async () => {
      releaseDrawerRun?.();
    });
    await waitFor(() => {
      expect(within(workbenchHost).getByRole('button', { name: '发送' })).not.toBeDisabled();
    });
  });

  it('AUD-010: token-gated runId lock prevents cancelled approve finally from unlocking subsequent reject on same runId', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const session = createSession({ id: 'session-lock' });
    dbSnapshot.aiChatSessions = [session];
    dbSnapshot.aiChatMessages = [
      {
        id: 'msg-pending-1',
        sessionId: 'session-lock',
        role: 'assistant',
        createdAt: '2026-12-17T08:01:00.000Z',
        text: '请确认以下操作',
        status: 'complete',
        blocks: [{ kind: 'text', text: '请确认以下操作' }],
      },
    ];

    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-aud010',
      sessionId: 'session-lock',
      assistantMessageId: 'msg-pending-1',
      status: 'awaiting_approval',
      pendingActions: [
        {
          toolCallId: 'tc-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建任务',
          summary: '创建「锁测试任务」',
          args: { title: '锁测试任务' },
          expectedVersions: [],
          idempotencyKey: 'idem-aud010',
        },
      ],
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2026-12-17T08:01:00.000Z',
      updatedAt: '2026-12-17T08:01:00.000Z',
    };

    let rejectOldResume!: (err: Error) => void;
    let resolveReject!: (val: unknown) => void;

    setupElectronApi(dbSnapshot, {
      pendingRuns: [pendingRun],
      aiAgentResume: vi.fn(
        () => new Promise<AgentRunResult>((_resolve, reject) => {
          rejectOldResume = reject;
        }),
      ),
      aiAgentReject: vi.fn(
        () => new Promise<unknown>((resolve) => {
          resolveReject = resolve;
        }),
      ),
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" isSurfaceActive />
      </AntdApp>,
    );

    const approveBtn = await screen.findByRole('button', { name: '确认执行' });
    fireEvent.click(approveBtn);

    const stopBtn = await screen.findByTestId('ai-chat-stop');
    fireEvent.click(stopBtn);

    // AI-034: 取消后旧 resume 仍在途时，runLockToken 保持锁定直到旧 resume finally 才释放，防止并发二次操作同一 runId。
    const rejectBtnWhileOldInFlight = await screen.findByRole('button', { name: '取消操作' });
    expect(rejectBtnWhileOldInFlight).toBeDisabled();
    fireEvent.click(rejectBtnWhileOldInFlight);

    // 旧 approve 请求迟到 reject 并进入 finally 后才释放 runLockToken
    await act(async () => {
      rejectOldResume(new Error('cancelled late'));
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '取消操作' })).not.toBeDisabled();
    });

    // 解锁后点击拒绝同一 runId，新锁建立
    const rejectBtn = screen.getByRole('button', { name: '取消操作' });
    fireEvent.click(rejectBtn);
    await waitFor(() => {
      expect(rejectBtn).toBeDisabled();
    });

    // 新 reject 完成后卡片移除
    await act(async () => {
      resolveReject({ ok: true, runId: 'run-aud010' });
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '取消操作' })).not.toBeInTheDocument();
    });
  });

  it('AUD-043: flushes unblurred ComposerBar draft to S1 scope and resets input on Ctrl+Shift+N', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const s1 = createSession({ id: 'session-draft-1', title: '有草稿的会话' });
    dbSnapshot.aiChatSessions = [s1];
    dbSnapshot.aiChatMessages = [
      {
        id: 'm-draft-1',
        sessionId: 'session-draft-1',
        role: 'user',
        createdAt: '2026-12-17T08:01:00.000Z',
        text: '上一句',
        status: 'complete',
        blocks: [{ kind: 'text', text: '上一句' }],
      },
    ];
    setupElectronApi(dbSnapshot);

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" isSurfaceActive />
      </AntdApp>,
    );

    await screen.findAllByTestId('ai-chat-sidebar-item');
    await screen.findByText('上一句');
    const textbox = screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement;
    textbox.focus();
    fireEvent.change(textbox, { target: { value: '未失焦输入的草稿' } });
    // 不触发 blur，直接按 Ctrl+Shift+N
    await act(async () => {
      fireEvent.keyDown(window, { key: 'n', ctrlKey: true, shiftKey: true });
    });

    await waitFor(() => {
      expect((screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement).value).toBe('');
    });
    const s1DraftKey = getLocalAIAssistantSessionDraftScopeKey(null, 'session-draft-1');
    expect(readLocalAIAssistantDraft(s1DraftKey)?.chatComposerText).toBe('未失焦输入的草稿');
  });

  it('AUD-044: switching sessions mid-flight during handleClearContext or clarification submit does not mutate or send into the new session', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const s1 = createSession({ id: 'session-origin', title: '源会话', updatedAt: '2026-12-17T10:00:00.000Z' });
    const s2 = createSession({ id: 'session-target', title: '目标会话', updatedAt: '2026-12-17T09:00:00.000Z' });
    const pendingClarify = {
      id: 'clarify-state-1',
      kind: 'target-choice' as const,
      question: {
        id: 'clarify-q-1',
        question: '请问你想记录在今天还是明天？',
        selectionMode: 'single' as const,
        options: [
          { id: 'opt-today', label: '今天', contextAppend: '今天' },
          { id: 'opt-tomorrow', label: '明天', contextAppend: '明天' },
        ],
      },
      relatedProposalIds: [],
      relatedCandidatePaths: [],
      status: 'pending' as const,
      allowFreeform: true,
    };
    s1.clarifications = [pendingClarify];
    dbSnapshot.aiChatSessions = [s1, s2];
    setupElectronApi(dbSnapshot);

    // 通过可控 sessionStore 验证：在 handleClearContext / handleAnswerClarification 挂起期间切到 S2，绝不污染 S2 或错发消息
    let activeSession = s1;
    let releaseClear!: () => void;
    let releasePatch!: () => void;
    const markContextExcluded = vi.fn();
    const applyClarifications = vi.fn();
    const persistSessionPatch = vi.fn(
      () => new Promise<AIChatSession>((resolve) => {
        releasePatch = () => resolve(s1);
      }),
    );
    const runSerializedSessionWrite = vi.fn(
      async (_sessionId: string, fn: () => Promise<unknown>) => {
        await new Promise<void>((resolve) => {
          releaseClear = resolve;
        });
        return fn();
      },
    );

    const mockSessionStore = {
      chatSession: s1,
      incognito: false,
      getSnapshot: () => ({
        chatSession: activeSession,
        chatTopicKey: 'source:ai-assistant',
        effectiveActiveDate: '2026-12-17',
        chatRuntimeSettings: s1.runtimeSettings!,
        state: {
          activeSession,
          incognito: false,
          composerText: '',
          chatToolState: s1.toolState!,
          clarifications: activeSession.id === s1.id ? [pendingClarify] : [],
          messages: [],
          executions: [],
          persistedExecutions: [],
          activeQuickMode: null,
        },
      }),
      runSerializedSessionWrite,
      isSessionDeletingOrDeleted: () => false,
      emitSurfaceSync: vi.fn(),
      markContextExcluded,
      persistSessionPatch,
      applyClarifications,
      setComposerText: vi.fn(),
      clearSentComposerDraft: vi.fn(),
      updateMessages: vi.fn(),
      patchMessage: vi.fn(),
      prependExecutions: vi.fn(),
      setActiveQuickMode: vi.fn(),
      refreshSessionsAndExecutions: vi.fn(async () => undefined),
      onTurnSettled: vi.fn(),
    };
    const mockApprovalStore = {
      acquireRunLock: vi.fn(() => Symbol('run')),
      releaseRunLock: vi.fn(),
      getPendingRunById: vi.fn(),
      isIncognitoPendingRun: vi.fn(() => false),
      clearRunConflict: vi.fn(),
      clearRunDraft: vi.fn(),
      upsertPendingRun: vi.fn(),
      removePendingRun: vi.fn(),
      enqueueUndoableActions: vi.fn(),
    };

    const { result } = renderHook(() =>
      useAgentTurnRunner({
        sessionStore: mockSessionStore as never,
        approvalStore: mockApprovalStore as never,
        settings: null,
        secretStatus: null,
        providerPresetId: 'deepseek',
        normalizedBaseUrl: '',
        streamingEnabled: false,
        onWriteFeedback: vi.fn(),
      }),
    );

    // 1) handleClearContext 挂起期间切往 S2，并且并发 sendMessage 被锁拒绝
    const clearPromise = result.current.handleClearContext();
    await act(async () => {
      await result.current.sendMessage('并发消息应被锁拦截');
    });
    expect((window as unknown as { electronAPI: { aiAgentRun: ReturnType<typeof vi.fn> } }).electronAPI.aiAgentRun).not.toHaveBeenCalled();

    activeSession = s2;
    await act(async () => {
      releaseClear();
      await clearPromise;
    });
    expect(markContextExcluded).not.toHaveBeenCalled();

    // 2) handleAnswerClarification 挂起期间切往 S2，S2 的澄清不被写入，且不触发错会话的 aiAgentRun
    activeSession = s1;
    const clarifyPromise = result.current.handleAnswerClarification({
      questionId: 'clarify-q-1',
      optionId: 'opt-today',
    });
    activeSession = s2;
    await act(async () => {
      releasePatch();
      await clarifyPromise;
    });
    expect(applyClarifications).not.toHaveBeenCalled();
    expect((window as unknown as { electronAPI: { aiAgentRun: ReturnType<typeof vi.fn> } }).electronAPI.aiAgentRun).not.toHaveBeenCalled();
  });

  it('AUD-054: retryChatPersist after undoing an execution keeps undoAvailable: false and undoneAt intact', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const session = createSession({ id: 'session-retry' });
    dbSnapshot.aiChatSessions = [session];

    let failTurnPersist = true;
    setupElectronApi(dbSnapshot, {
      aiAgentRun: vi.fn(async (input) => createCompletedResult(input, {
        replyText: '已帮你创建任务',
        toolTrace: [
          {
            toolCallId: 'tc-auto-1',
            toolName: 'task.create',
            step: 1,
            riskTier: 'tier_a',
            status: 'succeeded',
            argumentSummary: '{"title":"喝水提醒"}',
            resultSummary: '创建任务「喝水提醒」',
            undoToken: 'undo-tok-1',
            durationMs: 10,
          },
        ],
      })),
      dbChatMutate: vi.fn(async (mutation) => {
        if (failTurnPersist && mutation.type === 'appendMessage') {
          throw new Error('SQLITE_BUSY');
        }
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return { changedKeys: applied.changedKeys, collections: applied.collections };
      }),
    });

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" isSurfaceActive />
      </AntdApp>,
    );

    await screen.findAllByTestId('ai-chat-sidebar-item');
    const textbox = screen.getByRole('textbox', { name: 'AI 输入' });
    fireEvent.change(textbox, { target: { value: '帮我加个喝水提醒' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    // Turn 持久化失败，出现重试保存警告
    const retryBtn = await screen.findByTestId('ai-chat-persist-retry');
    expect(screen.getByTestId('ai-chat-persist-warning')).toBeInTheDocument();

    // 用户先撤销已自动执行的动作
    const undoBtn = await screen.findByRole('button', { name: /^撤销/ });
    fireEvent.click(undoBtn);
    await screen.findByTestId('ai-completed-action-undone-agent-exec:tc-auto-1');

    // 恢复写盘并点击「重试保存」
    failTurnPersist = false;
    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(screen.queryByTestId('ai-chat-persist-warning')).not.toBeInTheDocument();
    });

    // 最终落库的 execution 必须保持 undoAvailable: false 且有 undoneAt
    expect(dbSnapshot.aiActionExecutions.length).toBeGreaterThanOrEqual(1);
    const persistedExec = dbSnapshot.aiActionExecutions.find((item) => item.proposalId.endsWith(':tc-auto-1'));
    expect(persistedExec).toBeDefined();
    expect(persistedExec?.undoAvailable).toBe(false);
    expect(persistedExec?.undoneAt).toBeTruthy();
  });

  it('New conversation persistence: stays on blank new conversation with its draft after workbench same-source and cross-source remount', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const dailyEntry: AIAssistantEntryContext = {
      requestId: 'req-ds-1',
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '从每日总结进入',
      activeDate: '2026-12-27',
      sourceState: { activeDate: '2026-12-27' },
    };
    const taskEntry: AIAssistantEntryContext = {
      requestId: 'req-task-1',
      source: 'task-manager',
      currentPage: 'task-manager',
      sourceLabel: '任务管理',
      description: '从任务管理进入',
      activeDate: '2026-12-27',
      suggestedInput: '请结合当前任务视图，帮我整理任务：',
      sourceState: { activeView: 'table', activeDate: '2026-12-27' },
    };
    const s1 = createSession({
      id: 'ai-chat-session:source-ai-assistant:100',
      topicKey: getLocalAIAssistantDraftScopeKey(dailyEntry),
      title: '最新已有对话',
      updatedAt: '2026-12-27T09:00:00.000Z',
    });
    dbSnapshot.aiChatSessions = [s1];
    dbSnapshot.aiChatMessages = [
      {
        id: 'm-existing-1',
        sessionId: s1.id,
        role: 'assistant',
        createdAt: '2026-12-27T09:00:00.000Z',
        text: '这是最新已有对话里的旧回复',
        status: 'complete',
        blocks: [{ kind: 'text', text: '这是最新已有对话里的旧回复' }],
      },
    ];
    setupElectronApi(dbSnapshot);

    const first = render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" isSurfaceActive entryContext={dailyEntry} />
      </AntdApp>,
    );

    await screen.findByText('这是最新已有对话里的旧回复');
    fireEvent.click(screen.getByRole('button', { name: '新对话' }));

    const textbox = screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement;
    expect(textbox.value).toBe('');
    fireEvent.change(textbox, { target: { value: '新对话输入一半的草稿' } });
    fireEvent.blur(textbox);

    const pendingPointer = readLastWorkbenchAIChatSessionId();
    expect(pendingPointer).toMatch(/^__new__:/);
    first.unmount();

    // 1) 同来源切回工作台：仍停留在空白新对话且保留草稿
    const second = render(
      <AntdApp>
        <AIAssistantPage
          surfaceMode="workbench"
          isSurfaceActive
          entryContext={{ ...dailyEntry, requestId: 'req-ds-2' }}
        />
      </AntdApp>,
    );
    await waitFor(() => {
      expect((screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement).value).toBe('新对话输入一半的草稿');
    });
    expect(screen.queryByText('这是最新已有对话里的旧回复')).not.toBeInTheDocument();
    second.unmount();

    // 2) 跨页面切回工作台（任务管理自带默认引导语）：仍停留在原新对话且找回半截草稿
    const third = render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" isSurfaceActive entryContext={taskEntry} />
      </AntdApp>,
    );
    await waitFor(() => {
      expect((screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement).value).toBe('新对话输入一半的草稿');
    });
    expect(screen.queryByText('这是最新已有对话里的旧回复')).not.toBeInTheDocument();

    // 3) 发送首条消息后，指针升级为正式会话 ID 且所有关联草稿均被清空
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => {
      expect(readLastWorkbenchAIChatSessionId()).toBeTruthy();
      expect(readLastWorkbenchAIChatSessionId()?.startsWith('__new__:')).toBe(false);
    });
    await screen.findByText('已收到请求。');
    expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();
    third.unmount();

    // 4) 再次切走并切回：正确回到刚发过消息的正式会话且输入框为空
    const fourth = render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" isSurfaceActive entryContext={{ ...dailyEntry, requestId: 'req-ds-3' }} />
      </AntdApp>,
    );
    await screen.findByText('已收到请求。');
    expect((screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement).value).toBe('');
    fourth.unmount();
  });

  it('New conversation persistence: drawer hide/reopen and surface sync keep unsent new conversation and unblurred draft', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const s1 = createSession({
      id: 'ai-chat-session:source-ai-assistant:200',
      title: '抽屉旧对话',
      updatedAt: '2026-12-27T09:00:00.000Z',
    });
    dbSnapshot.aiChatSessions = [s1];
    dbSnapshot.aiChatMessages = [
      {
        id: 'm-drawer-old-1',
        sessionId: s1.id,
        role: 'assistant',
        createdAt: '2026-12-27T09:00:00.000Z',
        text: '抽屉旧对话消息',
        status: 'complete',
        blocks: [{ kind: 'text', text: '抽屉旧对话消息' }],
      },
    ];
    setupElectronApi(dbSnapshot);

    const { result, rerender } = renderHook(
      ({ active }: { active: boolean }) => useAIChatSessionStore({
        settingsLoaded: true,
        surfaceMode: 'drawer',
        isSurfaceActive: active,
        entryContext: null,
        providerPreset: 'deepseek',
        normalizedModel: 'deepseek-chat',
        streamingEnabled: false,
        defaultReplyLength: 'detailed',
        dayStartHour: 0,
        logicalToday: '2026-12-27',
      }),
      { initialProps: { active: true } },
    );

    await waitFor(() => {
      expect(result.current.activeSession?.id).toBe(s1.id);
    });

    act(() => {
      result.current.handleNewConversation();
    });
    const newId = result.current.activeSession?.id;
    expect(newId).toBeTruthy();
    expect(newId).not.toBe(s1.id);

    act(() => {
      result.current.setComposerText('抽屉新对话未发送草稿');
    });

    rerender({ active: false });
    rerender({ active: true });
    await act(async () => {
      window.dispatchEvent(new CustomEvent(AI_SURFACE_SYNC_EVENT));
    });

    await waitFor(() => {
      expect(result.current.activeSession?.id).toBe(newId);
    });
    expect(result.current.messages).toHaveLength(0);
    expect(result.current.composerText).toBe('抽屉新对话未发送草稿');
  });

  it('Draft isolation: real ai-chat-session:* conversations never share drafts, and foreign chatComposerSessionId never leaks into an existing session', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const s1 = createSession({
      id: 'ai-chat-session:source-ai-assistant:301',
      title: '会话一',
      updatedAt: '2026-12-27T10:00:00.000Z',
    });
    const s2 = createSession({
      id: 'ai-chat-session:source-ai-assistant:302',
      title: '会话二',
      updatedAt: '2026-12-27T09:00:00.000Z',
    });
    dbSnapshot.aiChatSessions = [s1, s2];
    dbSnapshot.aiChatMessages = [
      {
        id: 'm-301',
        sessionId: s1.id,
        role: 'assistant',
        createdAt: '2026-12-27T10:00:00.000Z',
        text: '会话一内容',
        status: 'complete',
        blocks: [{ kind: 'text', text: '会话一内容' }],
      },
      {
        id: 'm-302',
        sessionId: s2.id,
        role: 'assistant',
        createdAt: '2026-12-27T09:00:00.000Z',
        text: '会话二内容',
        status: 'complete',
        blocks: [{ kind: 'text', text: '会话二内容' }],
      },
    ];
    setupElectronApi(dbSnapshot);

    const view = render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" isSurfaceActive />
      </AntdApp>,
    );

    await screen.findByText('会话一内容');
    const textbox = screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement;
    fireEvent.change(textbox, { target: { value: '会话一草稿A' } });
    fireEvent.blur(textbox);

    fireEvent.click(screen.getByRole('button', { name: '新对话' }));
    await waitFor(() => {
      expect((screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement).value).toBe('');
    });
    const newTextbox = screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement;
    fireEvent.change(newTextbox, { target: { value: '新对话草稿B' } });
    fireEvent.blur(newTextbox);

    const items = screen.getAllByTestId('ai-chat-sidebar-item');
    fireEvent.click(items[0]!);
    await waitFor(() => {
      expect(screen.getByText('会话一内容')).toBeInTheDocument();
      expect((screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement).value).toBe('会话一草稿A');
    });

    fireEvent.click(items[1]!);
    await waitFor(() => {
      expect(screen.getByText('会话二内容')).toBeInTheDocument();
      expect((screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement).value).toBe('');
    });
    view.unmount();

    // 模拟通用格存有归属新对话的草稿，但指针已指向已有对话 S1 -> 打开 S1 不得串入新对话草稿
    localStorage.clear();
    writeAIChatActiveSessionId('source:ai-assistant', s1.id);
    writeLastWorkbenchAIChatSessionId(s1.id);
    writeLocalAIAssistantDraft(
      {
        savedAt: '2026-12-27T10:10:00.000Z',
        input: '属于新对话的串台草稿',
        followUpInput: '',
        clarificationThread: { baseInput: '', followUps: [] },
        clarificationSelections: {},
        parseResult: null,
        chatComposerText: '属于新对话的串台草稿',
        chatComposerSessionId: 'ai-chat-session:source-ai-assistant:new-other',
      },
      getLocalAIAssistantDraftScopeKey(null),
    );
    expect(readAIChatActiveSessionId('source:ai-assistant')).toBe(s1.id);
    expect(createPendingNewConversationPointer('x')).toBe('__new__:x');

    const isolatedView = render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" isSurfaceActive />
      </AntdApp>,
    );
    await screen.findByText('会话一内容');
    await waitFor(() => {
      expect((screen.getByRole('textbox', { name: 'AI 输入' }) as HTMLTextAreaElement).value).toBe('');
    });
    isolatedView.unmount();
  });

  it('Draft flush: deactivating AIAssistantPage without blurring textarea persists the draft before hiding', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const s1 = createSession({
      id: 'ai-chat-session:source-ai-assistant:401',
      title: '未失焦抽屉测试',
      updatedAt: '2026-12-27T10:00:00.000Z',
    });
    dbSnapshot.aiChatSessions = [s1];
    dbSnapshot.aiChatMessages = [
      {
        id: 'm-401',
        sessionId: s1.id,
        role: 'assistant',
        createdAt: '2026-12-27T10:00:00.000Z',
        text: '抽屉已水合标记',
        status: 'complete',
        blocks: [{ kind: 'text', text: '抽屉已水合标记' }],
      },
    ];
    setupElectronApi(dbSnapshot);

    const { rerender } = render(
      <AntdApp>
        <AIAssistantPage surfaceMode="drawer" isSurfaceActive />
      </AntdApp>,
    );

    await screen.findByText('抽屉已水合标记');
    const textbox = screen.getByRole('textbox', { name: 'AI 输入' });
    textbox.focus();
    fireEvent.change(textbox, { target: { value: '未失焦关闭抽屉草稿' } });
    // 不触发 blur，直接隐藏表面
    rerender(
      <AntdApp>
        <AIAssistantPage surfaceMode="drawer" isSurfaceActive={false} />
      </AntdApp>,
    );

    const sessionDraftKey = getLocalAIAssistantSessionDraftScopeKey(null, s1.id);
    await waitFor(() => {
      expect(readLocalAIAssistantDraft(sessionDraftKey)?.chatComposerText).toBe('未失焦关闭抽屉草稿');
    });
  });
});
