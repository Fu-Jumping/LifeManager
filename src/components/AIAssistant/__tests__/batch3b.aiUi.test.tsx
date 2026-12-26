import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import katex from 'katex';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIChatMessage, AIChatSession } from '../../../types/ai';
import type { AgentPendingRunSummary } from '../../../types/aiAgent';
import { DB_UPDATED_EVENT } from '../../../services/dbEvents';
import { AgentPendingApprovalCard } from '../AgentPendingApprovalCard';
import { ConversationSidebar } from '../ConversationSidebar';
import * as chatMarkdown from '../chatMarkdown';

const mockSessionsState = vi.hoisted(() => ({
  sessions: [] as AIChatSession[],
  activeSession: null as AIChatSession | null,
  messages: [] as AIChatMessage[],
  handleDeleteConversation: vi.fn(),
  sidebarOpen: true,
}));

const mockTurnRunner = vi.hoisted(() => ({
  chatBusy: false,
  externalSessionBusy: false,
  clarificationBusy: false,
  chatPersistWarning: false,
  retryingPersist: false,
  isBusy: () => false,
  isAnySurfaceBusyForSession: () => false,
  handleSendComposerMessage: vi.fn(),
  handleAnswerClarification: vi.fn(),
  handleRetryChatMessage: vi.fn(),
  handleApproveAgentRun: vi.fn(),
  handleClearContext: vi.fn(),
  cancelActiveRun: vi.fn(),
  retryChatPersist: vi.fn(),
}));

const mockNotesApi = vi.hoisted(() => ({
  create: vi.fn(),
  writeFile: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../../../services/aiAgentBridge', () => ({
  isAgentRuntimeAvailable: () => false,
}));

vi.mock('../../../services/aiSecretStore', () => ({
  AI_SECRET_STATUS_CHANGED_EVENT: 'lifemanager:ai-secret-status-changed',
  aiSecretStore: {
    readStatus: vi.fn().mockResolvedValue({
      hasKey: true,
      storage: 'safeStorage',
      secretVersion: 1,
      updatedAt: '2026-12-26T00:00:00.000Z',
    }),
  },
}));

vi.mock('../../../services/settingsSnapshot', () => ({
  readSettingsSnapshot: vi.fn().mockResolvedValue({
    schedule: { dayStartHour: 0 },
    ai: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      enableStreaming: true,
      replyLength: 'detailed',
    },
  }),
}));

vi.mock('../../../services/globalToast', () => ({
  showGlobalToast: vi.fn(),
}));

vi.mock('../useAIChatModelOptions', () => ({
  clearAIModelOptionsCache: vi.fn(),
  useAIChatModelOptions: () => ({
    models: [],
    loading: false,
    error: null,
    notConfigured: false,
    refresh: vi.fn(),
  }),
}));

vi.mock('../../../pages/AIAssistant/hooks/useAIMemoryCenter', () => ({
  useAIMemoryCenter: () => ({
    available: false,
    memorySnapshot: null,
    memoryLoading: false,
    pendingProposalCount: 0,
    consolidatingMemory: false,
    refreshMemory: vi.fn(),
    consolidateMemory: vi.fn(),
    resolveProfileProposal: vi.fn(),
    upsertProfileField: vi.fn(),
    setProfileLock: vi.fn(),
    updateMemoryItem: vi.fn(),
    forgetMemoryItem: vi.fn(),
  }),
}));

vi.mock('../../../pages/AIAssistant/hooks/useAIAssistantInspectorContent', () => ({
  useAIAssistantInspectorContent: () => ({
    inspectorCitations: [],
    evidenceInspectorContent: null,
    historyInspectorContent: null,
  }),
}));

vi.mock('../../../pages/AIAssistant/stores/useAIChatSessionStore', () => ({
  useAIChatSessionStore: () => ({
    sessions: mockSessionsState.sessions,
    activeSession: mockSessionsState.activeSession,
    chatSession: mockSessionsState.activeSession ?? {
      id: 'session-1',
      title: '测试会话',
      source: 'ai-assistant',
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
      archivedAt: null,
    },
    messages: mockSessionsState.messages,
    executions: [],
    reflectionLetters: [],
    pendingClarifications: [],
    clarificationStatusByQuestionId: {},
    composerText: '',
    activeQuickMode: null,
    activeEntryContext: null,
    activeChatModel: 'gpt-4o-mini',
    chatReasoningEffort: 'medium',
    chatReplyLength: 'detailed',
    chatToolState: { webSearchEnabled: false },
    chatRuntimeSettings: { mode: 'agent' },
    incognito: false,
    incognitoPinStreamLayout: false,
    sidebarOpen: mockSessionsState.sidebarOpen,
    inspectorOpen: false,
    inspectorSelection: { tab: 'actions' },
    composerFocusSignal: 0,
    streamVersion: 0,
    setComposerText: vi.fn(),
    flushComposerDraft: vi.fn(),
    handleToggleSidebar: vi.fn(),
    openSidebar: vi.fn(),
    openInspector: vi.fn(),
    closeInspector: vi.fn(),
    selectInspectorTab: vi.fn(),
    handleSelectConversation: vi.fn(),
    handleNewConversation: vi.fn(),
    handleRenameConversation: vi.fn(),
    handleTogglePinConversation: vi.fn(),
    handleDeleteConversation: mockSessionsState.handleDeleteConversation,
    handleChatModelChange: vi.fn(),
    handleChatReasoningEffortChange: vi.fn(),
    handleChatReplyLengthChange: vi.fn(),
    handleChatToolStateChange: vi.fn(),
    handleQuickPhrase: vi.fn(),
    handleSelectQuickMode: vi.fn(),
    handleClearQuickMode: vi.fn(),
    handleToggleIncognito: vi.fn(),
    handleEditUserMessage: vi.fn(),
  }),
}));

vi.mock('../../../pages/AIAssistant/stores/useAgentApprovalAndUndo', () => ({
  useAgentApprovalAndUndo: () => ({
    pendingRuns: [],
    pendingApprovalDraftsByRunId: {},
    busyRunIds: new Set<string>(),
    busyExecutionIds: new Set<string>(),
    conflictByRunId: {},
    pendingUndoConflict: null,
    handlePendingApprovalSelectionChange: vi.fn(),
    handlePendingApprovalEditsChange: vi.fn(),
    handleRejectAgentRun: vi.fn(),
    handleRefreshAgentConflict: vi.fn(),
    handleUndoExecution: vi.fn(),
    handleUndoMultipleExecutions: vi.fn(),
    confirmForceUndo: vi.fn(),
    cancelForceUndo: vi.fn(),
    skipConflictAndContinueBatch: vi.fn(),
  }),
}));

vi.mock('../../../pages/AIAssistant/stores/useAgentTurnRunner', () => ({
  useAgentTurnRunner: () => mockTurnRunner,
}));

import AIAssistantPage from '../../../pages/AIAssistant';

const buildSampleSession = (id = 'session-1', title = '测试会话'): AIChatSession => ({
  id,
  title,
  source: 'ai-assistant',
  createdAt: '2026-12-26T08:00:00.000Z',
  updatedAt: '2026-12-26T09:00:00.000Z',
  archivedAt: null,
});

const buildSampleAssistantMessage = (sessionId = 'session-1'): AIChatMessage => ({
  id: 'msg-assistant-1',
  sessionId,
  role: 'assistant',
  status: 'complete',
  text: '这是一条可以保存为笔记的 AI 回复内容。',
  blocks: [{ kind: 'text', text: '这是一条可以保存为笔记的 AI 回复内容。' }],
  createdAt: '2026-12-26T09:01:00.000Z',
});

const buildPendingRun = (): AgentPendingRunSummary => ({
  runId: 'run-1',
  sessionId: 'session-1',
  assistantMessageId: 'msg-1',
  status: 'awaiting_approval',
  expiresAt: '2099-01-01T00:00:00.000Z',
  createdAt: '2026-12-26T09:00:00.000Z',
  updatedAt: '2026-12-26T09:00:00.000Z',
  pendingActions: [
    {
      toolCallId: 'tc-1',
      toolName: 'task.create',
      riskTier: 'tier_b',
      label: '创建任务',
      summary: '创建任务：复盘周报',
      args: { title: '复盘周报' },
      expectedVersions: [],
      idempotencyKey: 'idem-1',
    },
  ],
});

describe('Batch 3B AUD-242, AUD-264, AUD-271, AUD-284: AI Assistant frontend UI & resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const session = buildSampleSession();
    mockSessionsState.sessions = [session];
    mockSessionsState.activeSession = session;
    mockSessionsState.messages = [buildSampleAssistantMessage(session.id)];
    mockSessionsState.sidebarOpen = true;
    Reflect.set(window, 'notesAPI', mockNotesApi);
    chatMarkdown.resetChatMarkdownCacheForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AUD-242: renderSafeKatexHtml passes maxSize: 20 and exposes clearChatMarkdownCaches', () => {
    expect(typeof (chatMarkdown as { clearChatMarkdownCaches?: unknown }).clearChatMarkdownCaches).toBe('function');
    expect(typeof chatMarkdown.resetChatMarkdownCacheForTests).toBe('function');

    const katexSpy = vi.spyOn(katex, 'renderToString');
    chatMarkdown.renderChatMarkdown('$x^2 + y^2$');
    expect(katexSpy).toHaveBeenCalledWith(
      'x^2 + y^2',
      expect.objectContaining({ maxSize: 20, trust: false }),
    );
  });

  it('AUD-242: mounted AIAssistantPage clears markdown caches on DB_UPDATED_EVENT even when isSurfaceActive is false', () => {
    render(React.createElement(AIAssistantPage, { isSurfaceActive: false }));

    const cachedFirst = chatMarkdown.renderChatMarkdown('缓存验证文本 **bold**');
    const cachedHit = chatMarkdown.renderChatMarkdown('缓存验证文本 **bold**');
    expect(cachedHit).toBe(cachedFirst);

    window.dispatchEvent(
      new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'aiChatSessions', value: [] } }),
    );

    const afterClear = chatMarkdown.renderChatMarkdown('缓存验证文本 **bold**');
    expect(afterClear).not.toBe(cachedFirst);
  });

  it('AUD-264: AgentPendingApprovalCard swallows async rejections from onApprove and onReject without unhandledrejection', async () => {
    const unhandledListener = vi.fn();
    window.addEventListener('unhandledrejection', unhandledListener);

    try {
      const onApprove = vi.fn().mockRejectedValue(new Error('approve boom'));
      const onReject = vi.fn().mockRejectedValue(new Error('reject boom'));

      render(
        React.createElement(AgentPendingApprovalCard, {
          pendingRun: buildPendingRun(),
          onApprove,
          onReject,
        }),
      );

      fireEvent.click(screen.getByRole('button', { name: /确认执行|确认/ }));
      await waitFor(() => {
        expect(onApprove).toHaveBeenCalledTimes(1);
      });

      fireEvent.click(screen.getByRole('button', { name: /取消操作/ }));
      await waitFor(() => {
        expect(onReject).toHaveBeenCalledTimes(1);
      });

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandledListener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('unhandledrejection', unhandledListener);
    }
  });

  it('AUD-271: cleans up orphan note file when notesAPI.writeFile fails after notesAPI.create', async () => {
    mockNotesApi.create.mockResolvedValue({ success: true });
    mockNotesApi.writeFile.mockResolvedValue({ success: false, error: 'disk full' });
    mockNotesApi.delete.mockResolvedValue({ success: true });

    render(React.createElement(AIAssistantPage, { isSurfaceActive: true }));

    const saveBtn = screen.getByTestId('ai-msg-save-to-note');
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(mockNotesApi.create).toHaveBeenCalledTimes(1);
      expect(mockNotesApi.writeFile).toHaveBeenCalledTimes(1);
      expect(mockNotesApi.delete).toHaveBeenCalledTimes(1);
    });

    const createdPath = mockNotesApi.create.mock.calls[0]?.[0];
    expect(mockNotesApi.delete).toHaveBeenCalledWith(createdPath);
  });

  it('AUD-271: shows inline role=alert error inside ai-delete-session-modal when deleting session fails', async () => {
    mockSessionsState.handleDeleteConversation.mockRejectedValue(new Error('delete failed'));

    render(React.createElement(AIAssistantPage, { isSurfaceActive: true }));

    fireEvent.click(screen.getByTestId('ai-chat-sidebar-delete'));

    const modal = await screen.findByTestId('ai-delete-session-modal');
    const confirmBtn = within(modal).getByRole('button', { name: /确认删除/ });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      const alertInsideModal = within(modal).getByRole('alert');
      expect(alertInsideModal.textContent).toBeTruthy();
    });

    fireEvent.click(within(modal).getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByTestId('ai-delete-session-modal')).toBeNull();
    });
  });

  it('AUD-284: ConversationSidebar sets inert when closed and removes inert when open', () => {
    const session = buildSampleSession();
    const { rerender } = render(
      React.createElement(ConversationSidebar, {
        open: false,
        sessions: [session],
        activeSessionId: session.id,
        onSelectSession: vi.fn(),
        onNewConversation: vi.fn(),
      }),
    );

    const closedSidebar = screen.getByTestId('ai-chat-sidebar');
    expect(closedSidebar.hasAttribute('inert')).toBe(true);

    rerender(
      React.createElement(ConversationSidebar, {
        open: true,
        sessions: [session],
        activeSessionId: session.id,
        onSelectSession: vi.fn(),
        onNewConversation: vi.fn(),
      }),
    );

    const openSidebar = screen.getByTestId('ai-chat-sidebar');
    expect(openSidebar.hasAttribute('inert')).toBe(false);
  });
});
