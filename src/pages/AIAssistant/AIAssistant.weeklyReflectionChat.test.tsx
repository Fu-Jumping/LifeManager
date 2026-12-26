import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import type { ReflectionLetter } from '../../types';
import type { AIActionExecution, AIChatMessage, AIChatSession } from '../../types/ai';
import type { AgentPendingRunSummary, AgentRunInput, AgentRunResult } from '../../types/aiAgent';
import AIAssistantPage from './index';

const {
  readSettingsSnapshotMock,
  readStatusMock,
  listActiveReflectionLettersMock,
  readActiveSessionsMock,
  readMessagesMock,
  readExecutionsMock,
  readAllExecutionsMock,
  saveSessionMock,
  appendMessageMock,
  saveExecutionMock,
  patchMessageMock,
} = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
  readStatusMock: vi.fn(),
  listActiveReflectionLettersMock: vi.fn(async () => [] as ReflectionLetter[]),
  readActiveSessionsMock: vi.fn<() => Promise<AIChatSession[]>>(async () => []),
  readMessagesMock: vi.fn<() => Promise<AIChatMessage[]>>(async () => []),
  readExecutionsMock: vi.fn<() => Promise<AIActionExecution[]>>(async () => []),
  readAllExecutionsMock: vi.fn<() => Promise<AIActionExecution[]>>(async () => []),
  saveSessionMock: vi.fn(async (session: unknown) => [session]),
  appendMessageMock: vi.fn(async (message: unknown) => [message]),
  saveExecutionMock: vi.fn(async () => []),
  patchMessageMock: vi.fn(async () => []),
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
    listModels: vi.fn(async () => ({ ok: true, models: [{ id: 'gpt-4.1-mini' }], source: 'preset' })),
  },
}));

vi.mock('../../commands/reflectionLetters', () => ({
  listActiveReflectionLetters: listActiveReflectionLettersMock,
}));

vi.mock('../../repositories/aiChatRepository', () => ({
  aiChatRepository: {
    readSessions: vi.fn(async () => []),
    readActiveSessions: readActiveSessionsMock,
    readMessages: readMessagesMock,
    readProposals: vi.fn(async () => []),
    readExecutions: readExecutionsMock,
    readAllExecutions: readAllExecutionsMock,
    saveSession: saveSessionMock,
    archiveSession: vi.fn(async () => []),
    markContextCleared: vi.fn(async () => ({ sessions: [], messages: [] })),
    clearSessionMessages: vi.fn(async () => ({ messages: [], proposals: [], executions: [] })),
    appendMessage: appendMessageMock,
    saveProposals: vi.fn(async () => []),
    saveExecution: saveExecutionMock,
    updateProposalStatus: vi.fn(async () => []),
    patchMessage: patchMessageMock,
  },
}));

const createSettingsSnapshot = () => ({
  general: { username: 'User', theme: 'sunset' },
  schedule: { dayStartHour: 0, startOfWeek: 1 },
  ai: {
    providerPreset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    enableStreaming: false,
    allowWellnessWrites: true,
  },
});

const createLetter = (id: string): ReflectionLetter => ({
  id,
  weekStart: '2026-04-13',
  weekEnd: '2026-04-19',
  generatedAt: '2026-04-18T08:30:00.000Z',
  observations: [
    {
      dimension: 'task',
      text: '本周任务推进整体稳定。',
      dataStatus: 'sufficient',
      evidence: ['任务记录：完成 2/3 项'],
    },
  ],
  suggestedAction: { title: '下周尝试 23:30 前入睡', status: 'suggested' },
  encouragement: '继续保持记录的习惯。',
  privacyLevel: 'S1-local',
  derivedFrom: ['tasks'],
  createdAt: '2026-04-18T08:30:00.000Z',
  updatedAt: '2026-04-18T08:30:00.000Z',
  deletedAt: null,
});

const renderPage = (props: Record<string, unknown> = {}) => render(
  <AntdApp>
    <AIAssistantPage onOpenSettings={() => {}} {...props} />
  </AntdApp>,
);

describe('AIAssistantPage weekly reflection conversation (Agent Runtime)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot());
    readStatusMock.mockResolvedValue({ hasKey: true, storageMode: 'safe-storage', canPersist: true, secretVersion: 1 });
    listActiveReflectionLettersMock.mockResolvedValue([]);
    readActiveSessionsMock.mockResolvedValue([]);
    readMessagesMock.mockResolvedValue([]);
    readExecutionsMock.mockResolvedValue([]);
    readAllExecutionsMock.mockResolvedValue([]);
  });

  it('attaches weekly-reflection mode chip without modal or auto-send, sends directly to aiAgentRun with reflection-and-insights skill, and clears chip after send', async () => {
    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => ({
      ok: true,
      status: 'completed',
      runId: input.runId ?? 'run-refl-1',
      sessionId: input.sessionId,
      assistantMessageId: input.assistantMessageId,
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '本周任务推进整体稳定，下周可以尝试 23:30 前入睡。',
      toolTrace: [],
      usageSummary: { promptTokens: 40, completionTokens: 20, cachedInputTokens: 0, steps: 1, durationMs: 35 },
      error: null,
    }));

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      aiAgentRun: aiAgentRunMock,
      aiAgentListPending: vi.fn(async () => []),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    renderPage();

    fireEvent.click(await screen.findByTestId('ai-composer-slash-trigger'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '本周复盘' }));

    expect(screen.queryByTestId('reflection-consent-modal')).not.toBeInTheDocument();
    expect(await screen.findByTestId('ai-composer-active-mode')).toHaveTextContent('本周复盘');
    expect(aiAgentRunMock).not.toHaveBeenCalled();

    const sendBtn = screen.getByRole('button', { name: '发送' });
    expect(sendBtn).not.toHaveAttribute('data-empty');
    await act(async () => {
      fireEvent.click(sendBtn);
    });

    await waitFor(() => {
      expect(aiAgentRunMock).toHaveBeenCalledTimes(1);
    });
    expect(aiAgentRunMock.mock.calls[0]?.[0]).toMatchObject({
      complexMode: true,
      explicitSkill: 'reflection-and-insights',
      explicitSkillMeta: {
        modeId: 'weekly-reflection',
        modeLabel: '本周复盘',
        hasUserSupplement: false,
      },
    });
    expect(await screen.findByTestId('ai-msg-mode-badge')).toHaveTextContent('本周复盘');
    expect(screen.queryByTestId('ai-composer-active-mode')).not.toBeInTheDocument();

    // 二次触发并补充要求：带 hasUserSupplement=true 原样送入 Agent 运行时
    fireEvent.click(screen.getByTestId('ai-composer-slash-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: '本周复盘' }));
    const textbox = screen.getByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '重点看睡眠，别提饮食' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    await waitFor(() => {
      expect(aiAgentRunMock).toHaveBeenCalledTimes(2);
    });
    expect(aiAgentRunMock.mock.calls[1]?.[0]).toMatchObject({
      input: '重点看睡眠，别提饮食',
      complexMode: true,
      explicitSkill: 'reflection-and-insights',
      explicitSkillMeta: {
        modeId: 'weekly-reflection',
        modeLabel: '本周复盘',
        hasUserSupplement: true,
      },
    });
    expect(screen.queryByTestId('ai-composer-active-mode')).not.toBeInTheDocument();
  });

  it('surfaces real agent error directly when API key is missing without opening consent modal', async () => {
    readStatusMock.mockResolvedValue({ hasKey: false, storageMode: 'safe-storage', canPersist: false, secretVersion: 0 });
    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => ({
      ok: false,
      status: 'error',
      runId: input.runId ?? 'run-refl-err',
      sessionId: input.sessionId,
      assistantMessageId: input.assistantMessageId,
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '',
      toolTrace: [],
      usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 5 },
      error: {
        code: 'missing-api-key',
        retryable: false,
        message: '请先保存 API Key',
      },
    }));

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      aiAgentRun: aiAgentRunMock,
      aiAgentListPending: vi.fn(async () => []),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    renderPage();

    fireEvent.click(await screen.findByTestId('ai-composer-slash-trigger'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '本周复盘' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect(await screen.findByText('请先保存 访问密钥')).toBeInTheDocument();
  });

  it('opens persisted historical reflection-letter full view in Inspector and confirms Tier B follow-up action via aiAgentResume', async () => {
    const historicalLetter = createLetter('letter-hist-1');
    listActiveReflectionLettersMock.mockResolvedValue([historicalLetter]);
    readActiveSessionsMock.mockResolvedValue([
      {
        id: 'session-hist-refl',
        title: '历史周复盘',
        source: 'ai-assistant',
        topicKey: 'source:ai-assistant',
        activeDate: '2026-04-18',
        createdAt: '2026-04-18T08:00:00.000Z',
        updatedAt: '2026-04-18T08:30:00.000Z',
        archivedAt: null,
      },
    ]);
    readMessagesMock.mockResolvedValue([
      {
        id: 'msg-hist-letter',
        sessionId: 'session-hist-refl',
        role: 'assistant',
        createdAt: '2026-04-18T08:30:00.000Z',
        text: '本周复盘已整理完毕。',
        status: 'complete',
        blocks: [
          { kind: 'text', text: '本周复盘已整理完毕。' },
          { kind: 'reflection-letter', letterId: 'letter-hist-1' },
        ],
      },
    ]);

    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-refl-action',
      sessionId: 'session-hist-refl',
      assistantMessageId: 'msg-hist-letter',
      status: 'awaiting_approval',
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2026-04-18T08:30:00.000Z',
      updatedAt: '2026-04-18T08:30:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-refl-task-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '采纳行动：下周尝试 23:30 前入睡',
          summary: '创建任务「下周尝试 23:30 前入睡」',
          args: { title: '下周尝试 23:30 前入睡' },
          expectedVersions: [],
          idempotencyKey: 'idem-refl-1',
        },
      ],
    };
    const aiAgentResumeMock = vi.fn(async (): Promise<AgentRunResult> => ({
      ok: true,
      status: 'completed',
      runId: 'run-refl-action',
      sessionId: 'session-hist-refl',
      assistantMessageId: 'msg-hist-letter',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '已将行动建议加入待办任务。',
      toolTrace: [],
      usageSummary: { promptTokens: 10, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 12 },
      error: null,
    }));

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      aiAgentRun: vi.fn(),
      aiAgentResume: aiAgentResumeMock,
      aiAgentReject: vi.fn(async () => ({ ok: true, runId: 'run-refl-action', status: 'rejected' as const, message: 'ok' })),
      aiAgentListPending: vi.fn(async () => [pendingRun]),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    renderPage();

    const inspectBtn = await screen.findByRole('button', { name: '在详情栏查看全文' });
    await act(async () => {
      fireEvent.click(inspectBtn);
    });
    expect(await screen.findByText('本周任务推进整体稳定。')).toBeInTheDocument();

    const confirmButtons = await screen.findAllByRole('button', { name: '确认执行' });
    await act(async () => {
      fireEvent.click(confirmButtons[0]!);
    });
    await waitFor(() => {
      expect(aiAgentResumeMock).toHaveBeenCalledWith(
        expect.objectContaining({
          runId: 'run-refl-action',
          approvedToolCallIds: ['tc-refl-task-1'],
        }),
      );
    });
  });
});
