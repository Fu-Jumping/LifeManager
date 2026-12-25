import { act, fireEvent, render, screen } from '@testing-library/react';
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
import { resetRawDbSnapshotForTests } from '../../services/dbSnapshot';
import type { AgentPendingRunSummary, AgentRunInput, AgentRunResult } from '../../types/aiAgent';

const { readStatusMock } = vi.hoisted(() => ({
  readStatusMock: vi.fn(),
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

const createSettingsSnapshot = () => ({
  general: { username: 'User', theme: 'sunset' },
  companion: {
    useCustomName: false,
    tone: 'gentle',
    nameUsage: 'balanced',
    lateNightCare: true,
    focusCare: true,
  },
  schedule: {
    startHour: 7,
    endHour: 23,
    startOfWeek: 1,
    dayStartHour: 0,
    timeFormat: '24h',
    dateFormat: 'YYYY-MM-DD',
    dateSeparator: '-',
  },
  focus: { defaultDuration: 25, allowManualEntry: true, sounds: { volume: 50 } },
  notifications: {
    dailySummary: { enabled: true, time: '21:00' },
    focusReminder: { enabled: true, interval: 120 },
  },
  interface: { showSplashScreen: false, closeAction: 'ask', buttonSfxEnabled: true },
  diet: { dailyWaterGoal: 2000 },
  dailySummary: {
    sections: {
      sleep: true,
      focus: true,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: true,
      habits: true,
      tomorrowTasks: true,
    },
  },
  ai: {
    providerPreset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    enableStreaming: false,
    allowWellnessWrites: true,
  },
});

const createDbSnapshot = (): ChatCollectionsSnapshot & Record<string, unknown> => ({
  tasks: [
    {
      id: 'task-export-1',
      title: '处理统计页导出问题',
      description: '排查统计导出空白区域',
      planDate: '2026-04-18',
      status: 'todo',
      createdAt: '2026-04-18T08:00:00.000Z',
      updatedAt: '2026-04-18T08:00:00.000Z',
    },
  ],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-04-18': {
      date: '2026-04-18',
      lifeLog: '今天重点解决了统计页导出清晰度问题。',
      mood: '专注',
      updatedAt: '2026-04-18T20:00:00.000Z',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  reflectionLetters: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiMemoryCards: [],
  settings: createSettingsSnapshot(),
});

const renderPage = () => render(
  <AntdApp>
    <AIAssistantPage onOpenSettings={() => {}} />
  </AntdApp>,
);

describe('AIAssistantPage integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetRawDbSnapshotForTests();
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
    });
  });

  it('persists chat turns and Tier B approval executions through real aiChatRepository and supports local Inspector evidence search', async () => {
    let snapshot = createDbSnapshot();
    const pendingRunsStore: AgentPendingRunSummary[] = [];

    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
      const pendingActions: AgentPendingRunSummary['pendingActions'] = [
        {
          toolCallId: 'tc-export-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建待办：处理统计页导出问题',
          summary: '创建任务「处理统计页导出问题」（2026-04-18）',
          args: { title: '处理统计页导出问题', planDate: '2026-04-18' },
          expectedVersions: [],
          idempotencyKey: 'idem-export-1',
        },
      ];
      pendingRunsStore.push({
        runId: input.runId ?? 'run-int-1',
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        status: 'awaiting_approval',
        pendingActions,
        expiresAt: '2026-04-19T08:00:00.000Z',
        createdAt: '2026-04-18T08:30:00.000Z',
        updatedAt: '2026-04-18T08:30:00.000Z',
      });
      return {
        ok: true,
        status: 'awaiting_approval',
        runId: input.runId ?? 'run-int-1',
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '已整理好任务待办，确认后写入。',
        toolTrace: [],
        pendingActions,
        usageSummary: { promptTokens: 20, completionTokens: 15, cachedInputTokens: 0, steps: 1, durationMs: 30 },
        error: null,
      };
    });

    const aiAgentResumeMock = vi.fn(async (): Promise<AgentRunResult> => {
      pendingRunsStore.length = 0;
      return {
        ok: true,
        status: 'completed',
        runId: 'run-int-1',
        sessionId: (snapshot.aiChatSessions[0] as { id: string } | undefined)?.id ?? 's-1',
        assistantMessageId: (snapshot.aiChatMessages[1] as { id: string } | undefined)?.id ?? 'a-1',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '任务已成功保存。',
        toolTrace: [
          {
            toolCallId: 'tc-export-1',
            toolName: 'task.create',
            step: 1,
            riskTier: 'tier_b',
            status: 'succeeded',
            argumentSummary: '处理统计页导出问题',
            resultSummary: '已创建任务「处理统计页导出问题」',
            undoToken: 'undo-export-1',
            durationMs: 12,
          },
        ],
        usageSummary: { promptTokens: 10, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 15 },
        error: null,
      };
    });

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
      dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) =>
        readFromChatCollections(snapshot, req)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(snapshot, mutation);
        snapshot = { ...snapshot, ...applied.collections };
        return { changedKeys: applied.changedKeys, collections: applied.collections };
      }),
      aiAgentRun: aiAgentRunMock,
      aiAgentResume: aiAgentResumeMock,
      aiAgentReject: vi.fn(async () => ({ ok: true, runId: 'r', status: 'rejected' as const, message: 'ok' })),
      aiAgentListPending: vi.fn(async () => [...pendingRunsStore]),
      aiAgentUndo: vi.fn(async () => ({ ok: true, message: '已撤销' })),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    renderPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '今天把统计页导出问题处理掉。' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect(await screen.findByText('已整理好任务待办，确认后写入。')).toBeInTheDocument();
    expect(snapshot.aiChatMessages).toHaveLength(2);

    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: '确认执行' }))[0]!);
    });
    expect(await screen.findByText('任务已成功保存。')).toBeInTheDocument();
    expect(snapshot.aiActionExecutions).toHaveLength(1);

    // 审批流已自动展开右侧工作台，直接切换到「依据」页签，使用轻量本地检索搜索“统计页导出”
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: '依据' }));
    });
    const recallInput = screen.getByRole('textbox', { name: '本地回看输入' });
    await act(async () => {
      fireEvent.change(recallInput, { target: { value: '统计页导出' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '检索' }));
    });

    expect(await screen.findByTestId('ai-inspector-evidence-item-task:task-export-1')).toBeInTheDocument();
    expect(screen.getByTestId('ai-inspector-evidence-item-journal:2026-04-18')).toBeInTheDocument();
  });

  it('shows a clean desktop-required notice when running outside Electron without aiAgentRun', async () => {
    const snapshot = createDbSnapshot();
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async () => snapshot),
    } as unknown as Window['electronAPI'];

    renderPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我安排今天任务' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect(
      (await screen.findAllByText('AI 助手需要在 LifeManager 桌面客户端中运行')).length,
    ).toBeGreaterThanOrEqual(1);
  });
});
