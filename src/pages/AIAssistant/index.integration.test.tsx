import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import AIAssistantPage from './index';
import { DB_UPDATED_EVENT } from '../../services/dbEvents';

const { parseInputMock, readStatusMock } = vi.hoisted(() => ({
  parseInputMock: vi.fn(),
  readStatusMock: vi.fn(),
}));

vi.mock('../../services/aiClient', () => ({
  aiClientService: {
    parseInput: parseInputMock,
    runCoach: vi.fn(),
  },
}));

vi.mock('../../services/aiSecretStore', () => ({
  AI_SECRET_STATUS_CHANGED_EVENT: 'lifemanager:ai-secret-status-changed',
  aiSecretStore: {
    readStatus: readStatusMock,
  },
}));

const createValidationResult = () => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible' as const,
  endpointTier: 'official' as const,
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-4.1-mini',
  surface: 'responses' as const,
  readiness: 'green' as const,
  capabilities: {
    structuredOutputs: true,
    toolCalling: true,
    streaming: true,
    multiTurn: true,
    chineseStable: true,
  },
  capabilityChecks: {
    structuredOutputs: { available: true, level: 'verified' as const, detail: 'ok' },
    toolCalling: { available: true, level: 'verified' as const, detail: 'ok' },
    streaming: { available: true, level: 'verified' as const, detail: 'ok' },
    multiTurn: { available: true, level: 'preset' as const, detail: 'ok' },
    chineseStable: { available: true, level: 'verified' as const, detail: 'ok' },
  },
  testedAt: '2026-04-17T10:00:00.000Z',
  latencyMs: 100,
  message: 'validated',
  error: null,
  secretVersion: 1,
});

const createSettingsSnapshot = () => ({
  general: {
    username: 'User',
    theme: 'sunset',
  },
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
  focus: {
    defaultDuration: 25,
    allowManualEntry: true,
    sounds: {
      volume: 50,
    },
  },
  notifications: {
    dailySummary: {
      enabled: true,
      time: '21:00',
    },
    focusReminder: {
      enabled: true,
      interval: 120,
    },
  },
  interface: {
    showSplashScreen: false,
    closeAction: 'ask',
    buttonSfxEnabled: true,
  },
  diet: {
    dailyWaterGoal: 2000,
  },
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
    lastValidatedAt: '2026-04-17T10:00:00.000Z',
    lastValidation: createValidationResult(),
  },
});

const createDbSnapshot = () => ({
  tasks: [],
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
  waterRecords: [],
  aiMemoryCards: [],
  settings: createSettingsSnapshot(),
});

const createParseSuccessResult = () => ({
  ok: true as const,
  providerPreset: 'openai' as const,
  providerKind: 'openai-compatible' as const,
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-4.1-mini',
  surface: 'responses' as const,
  readiness: 'green' as const,
  parsedAt: '2026-04-18T08:30:00.000Z',
  latencyMs: 120,
  message: '解析完成',
  warnings: [],
  parsed: {
    clarifications: [],
    clarificationQuestions: [],
    tasks: [
      {
        title: '处理统计页导出问题',
        scene: 'study',
        isDailyPlan: false,
      },
    ],
    taskUpdates: [],
    dailySummaryDraft: null,
    weeklyReviewDraft: null,
    sleepCandidate: null,
    focusCandidates: [],
    dietCandidates: [],
    habitRecordCandidates: [],
    habitCandidates: [],
    waterCandidate: null,
    memoryDrafts: [],
    unclassifiedText: '',
  },
  error: null,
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
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
    });
  });

  it('persists task candidates through the real command and repository chain and emits DB_UPDATED_EVENT', async () => {
    let snapshot = createDbSnapshot();
    const dbUpdateMock = vi.fn(async (key: string, value: unknown) => {
      snapshot = {
        ...snapshot,
        [key]: value,
      };
      return snapshot;
    });
    const eventDetails: Array<{ key?: string }> = [];
    const handleDbUpdated = (event: Event) => {
      eventDetails.push(((event as CustomEvent).detail ?? {}) as { key?: string });
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: dbUpdateMock,
    };
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    renderPage();

    // 正式版：解析输入走对话 composer，候选完整编辑在详情栏候选页签。
    fireEvent.change(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      target: {
        value: '今天把统计页导出问题处理掉。',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
        input: '今天把统计页导出问题处理掉。',
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });
    fireEvent.click(await screen.findByRole('tab', { name: '候选' }));
    expect(await screen.findByText('处理统计页导出问题')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '创建任务' }));

    await waitFor(() => {
      expect(dbUpdateMock).toHaveBeenCalledWith(
        'tasks',
        expect.arrayContaining([
          expect.objectContaining({
            title: '处理统计页导出问题',
            scene: 'study',
          }),
        ]),
      );
    });
    await waitFor(() => {
      expect(snapshot.tasks).toHaveLength(1);
    });
    await waitFor(() => {
      expect(eventDetails.some((detail) => detail.key === 'tasks')).toBe(true);
    });
    await waitFor(() => {
      expect(screen.queryByText('处理统计页导出问题')).not.toBeInTheDocument();
    });

    window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
  });

  it('keeps the task candidate visible when the real task write fails', async () => {
    const snapshot = createDbSnapshot();
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string) => {
        if (key === 'tasks') {
          throw new Error('tasks write failed');
        }
        return snapshot;
      }),
    };
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    renderPage();

    // 正式版：解析输入走对话 composer，候选完整编辑在详情栏候选页签。
    fireEvent.change(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      target: {
        value: '今天把统计页导出问题处理掉。',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
        input: '今天把统计页导出问题处理掉。',
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });
    fireEvent.click(await screen.findByRole('tab', { name: '候选' }));
    expect(await screen.findByText('处理统计页导出问题')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '创建任务' }));

    expect(await screen.findByText('任务保存失败')).toBeInTheDocument();
    expect(screen.queryByText('tasks write failed')).toBeNull();
    expect(screen.getByText('处理统计页导出问题')).toBeInTheDocument();
  });
});
