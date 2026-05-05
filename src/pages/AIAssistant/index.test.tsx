import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIConnectionValidationResult } from '../../shared/ai/providerTypes';
import AIAssistantPage from './index';

const {
  readSettingsSnapshotMock,
  readStatusMock,
  readAllTasksMock,
  parseInputMock,
  runCoachMock,
  confirmTaskCandidateMock,
  confirmTaskUpdateCandidateMock,
  confirmFocusCandidateMock,
  confirmHabitRecordCandidateMock,
  confirmHabitCandidateMock,
  appendDailySummaryDraftMock,
  confirmWeeklyReviewDraftMock,
  confirmSleepCandidateMock,
  confirmDietCandidateMock,
  confirmWaterCandidateMock,
  saveMemoryDraftAsPendingMock,
  confirmMemoryDraftMock,
  updateMemoryCardMock,
  activateMemoryCardMock,
  archiveMemoryCardMock,
  deleteMemoryCardMock,
  touchMemoryCardUsageMock,
  readAllMemoryCardsMock,
  aiSecretStatusChangedEventName,
} = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
  readStatusMock: vi.fn(),
  readAllTasksMock: vi.fn(),
  parseInputMock: vi.fn(),
  runCoachMock: vi.fn(),
  confirmTaskCandidateMock: vi.fn(async () => ({})),
  confirmTaskUpdateCandidateMock: vi.fn(async () => ({})),
  confirmFocusCandidateMock: vi.fn(async () => ({})),
  confirmHabitRecordCandidateMock: vi.fn(async () => ({})),
  confirmHabitCandidateMock: vi.fn(async () => ({})),
  appendDailySummaryDraftMock: vi.fn(async () => ({})),
  confirmWeeklyReviewDraftMock: vi.fn(async () => ({})),
  confirmSleepCandidateMock: vi.fn(async () => ({})),
  confirmDietCandidateMock: vi.fn(async () => ({})),
  confirmWaterCandidateMock: vi.fn(async () => ({})),
  saveMemoryDraftAsPendingMock: vi.fn(async () => ({})),
  confirmMemoryDraftMock: vi.fn(async () => ({})),
  updateMemoryCardMock: vi.fn(async () => ({})),
  activateMemoryCardMock: vi.fn(async () => undefined),
  archiveMemoryCardMock: vi.fn(async () => undefined),
  deleteMemoryCardMock: vi.fn(async () => undefined),
  touchMemoryCardUsageMock: vi.fn(async () => undefined),
  readAllMemoryCardsMock: vi.fn(async () => []),
  aiSecretStatusChangedEventName: 'lifemanager:ai-secret-status-changed',
}));

vi.mock('../../services/settingsSnapshot', () => ({
  readSettingsSnapshot: readSettingsSnapshotMock,
}));

vi.mock('../../services/aiSecretStore', () => ({
  AI_SECRET_STATUS_CHANGED_EVENT: aiSecretStatusChangedEventName,
  aiSecretStore: {
    readStatus: readStatusMock,
  },
}));

vi.mock('../../services/aiClient', () => ({
  aiClientService: {
    parseInput: parseInputMock,
    runCoach: runCoachMock,
  },
}));

vi.mock('../../repositories/taskRepository', () => ({
  taskRepository: {
    readAll: readAllTasksMock,
  },
}));

vi.mock('../../commands/aiAssistant', () => ({
  confirmTaskCandidate: confirmTaskCandidateMock,
  confirmTaskUpdateCandidate: confirmTaskUpdateCandidateMock,
  confirmFocusCandidate: confirmFocusCandidateMock,
  confirmHabitRecordCandidate: confirmHabitRecordCandidateMock,
  confirmHabitCandidate: confirmHabitCandidateMock,
  appendDailySummaryDraft: appendDailySummaryDraftMock,
  confirmWeeklyReviewDraft: confirmWeeklyReviewDraftMock,
  confirmSleepCandidate: confirmSleepCandidateMock,
  confirmDietCandidate: confirmDietCandidateMock,
  confirmWaterCandidate: confirmWaterCandidateMock,
}));

vi.mock('../../commands/aiMemory', () => ({
  saveMemoryDraftAsPending: saveMemoryDraftAsPendingMock,
  confirmMemoryDraft: confirmMemoryDraftMock,
  updateMemoryCard: updateMemoryCardMock,
  activateMemoryCard: activateMemoryCardMock,
  archiveMemoryCard: archiveMemoryCardMock,
  deleteMemoryCard: deleteMemoryCardMock,
  touchMemoryCardUsage: touchMemoryCardUsageMock,
}));

vi.mock('../../repositories/aiMemoryRepository', () => ({
  aiMemoryRepository: {
    readAll: readAllMemoryCardsMock,
  },
}));

const formatDate = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const createDeferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });

  return {
    promise,
    resolve,
    reject,
  };
};

const createValidationResult = (
  overrides: Partial<AIConnectionValidationResult> = {},
): AIConnectionValidationResult => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  endpointTier: 'official',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-4.1-mini',
  surface: 'responses',
  readiness: 'green',
  capabilities: {
    structuredOutputs: true,
    toolCalling: true,
    streaming: true,
    multiTurn: true,
    chineseStable: true,
  },
  capabilityChecks: {
    structuredOutputs: {
      available: true,
      level: 'verified',
      detail: '已通过最小结构化解析探测',
    },
    toolCalling: {
      available: true,
      level: 'verified',
      detail: '已通过最小工具调用探测',
    },
    streaming: {
      available: true,
      level: 'verified',
      detail: '已通过最小流式响应探测',
    },
    multiTurn: {
      available: true,
      level: 'preset',
      detail: '当前按 provider preset 能力展示，不参与运行时 gate。',
    },
    chineseStable: {
      available: true,
      level: 'verified',
      detail: '已通过最小中文输出探测',
    },
  },
  testedAt: '2026-04-17T10:00:00.000Z',
  latencyMs: 120,
  message: 'validated',
  error: null,
  secretVersion: 1,
  ...overrides,
});

const AI_ASSISTANT_DRAFT_STORAGE_KEY = 'lifemanager:ai-assistant-draft';
const AI_ASSISTANT_ROOT_DRAFT_SCOPE = 'source:ai-assistant';

const buildDraftScopeKeyForTest = (entryContext?: Record<string, any> | null) => {
  if (!entryContext) {
    return AI_ASSISTANT_ROOT_DRAFT_SCOPE;
  }

  switch (entryContext.source) {
    case 'daily-summary':
      return `source:daily-summary|activeDate:${entryContext.sourceState?.activeDate ?? entryContext.activeDate ?? ''}`;
    case 'task-manager':
      return `source:task-manager|activeView:${entryContext.sourceState?.activeView ?? ''}|activeDate:${entryContext.sourceState?.activeDate ?? entryContext.activeDate ?? ''}`;
    case 'calendar':
      return `source:calendar|viewedDate:${entryContext.sourceState?.viewedDate ?? ''}`;
    case 'weekly-review':
      return `source:weekly-review|weekStartDate:${entryContext.sourceState?.weekStartDate ?? ''}`;
    case 'diet-record':
      return `source:diet-record|selectedDate:${entryContext.sourceState?.selectedDate ?? entryContext.activeDate ?? ''}`;
    default:
      return AI_ASSISTANT_ROOT_DRAFT_SCOPE;
  }
};

const writeScopedDraftForTest = (
  scopeKey: string,
  snapshot: Record<string, unknown>,
) => {
  const raw = localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY);
  const parsed = raw ? JSON.parse(raw) : null;
  const scopes = parsed && typeof parsed === 'object' && parsed.scopes && typeof parsed.scopes === 'object'
    ? parsed.scopes
    : {};

  localStorage.setItem(
    AI_ASSISTANT_DRAFT_STORAGE_KEY,
    JSON.stringify({
      version: 2,
      scopes: {
        ...scopes,
        [scopeKey]: snapshot,
      },
    }),
  );
};

const createParseSuccessResult = (
  parsedOverrides: Record<string, unknown> = {},
) => ({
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
      tasks: [],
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
      ...parsedOverrides,
  },
  error: null,
});

const createCoachSuccessResult = (
  coachedOverrides: Record<string, unknown> = {},
) => ({
  ok: true as const,
  providerPreset: 'openai' as const,
  providerKind: 'openai-compatible' as const,
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-4.1-mini',
  surface: 'responses' as const,
  readiness: 'green' as const,
  coachedAt: '2026-04-18T09:00:00.000Z',
  latencyMs: 150,
  message: '陪跑建议已生成',
  warnings: [],
  coached: {
    summary: '学业推进重点是先补高数，再把英语阅读拆成两段。',
    suggestions: ['先完成高数第 3 章复习', '把英语阅读拆成今晚和明早两段'],
    clarifications: [],
    taskCandidates: [],
    taskUpdates: [],
    memoryDrafts: [],
    ...coachedOverrides,
  },
  error: null,
});

const createSecretStatus = (
  overrides: Partial<{
    hasKey: boolean;
    storageMode: 'safe-storage' | 'session-only';
    canPersist: boolean;
    secretVersion: number;
  }> = {},
) => ({
  hasKey: true,
  storageMode: 'safe-storage' as const,
  canPersist: true,
  secretVersion: 1,
  ...overrides,
});

const createClarificationQuestion = (
  overrides: Record<string, unknown> = {},
) => ({
  id: 'schedule-day',
  question: '这件事要安排在今天还是明天？',
  selectionMode: 'single' as const,
  options: [
    {
      id: 'today',
      label: '今天',
      contextAppend: '这件事安排在今天处理。',
    },
    {
      id: 'tomorrow',
      label: '明天',
      contextAppend: '这件事安排在明天处理。',
    },
  ],
  ...overrides,
});

const createSettingsSnapshot = (
  aiOverrides: Record<string, unknown> = {},
) => ({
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
  sync: {},
  ai: {
    providerPreset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    enableStreaming: false,
    allowWellnessWrites: true,
    lastValidatedAt: '2026-04-17T10:00:00.000Z',
    lastValidation: createValidationResult(),
    ...aiOverrides,
  },
});

const createMemoryCard = (overrides: Record<string, unknown> = {}) => ({
  id: 'memory-1',
  kind: 'routine',
  status: 'active',
  title: 'Night planning works better',
  summary: 'After 21:00 prefer light review instead of heavy tasks.',
  confidence: 0.9,
  riskLevel: 'low',
  sourceRefs: [
    {
      sourceType: 'journal',
      sourceId: '2026-04-17:lifeLog',
      label: '2026-04-17 life log',
      excerpt: 'Heavy work late at night failed again.',
    },
  ],
  createdAt: '2026-04-17T08:00:00.000Z',
  updatedAt: '2026-04-17T08:00:00.000Z',
  deletedAt: null,
  lastConfirmedAt: '2026-04-17T08:00:00.000Z',
  lastUsedAt: null,
  ...overrides,
});

const MAIN_PARSE_ACTION_LABELS = [
  '开始解析',
  '整理今日内容',
  '整理任务想法',
  '整理本周内容',
  '整理周回顾',
  '整理健康记录',
];

const findMainParseActionButton = async () => {
  for (const label of MAIN_PARSE_ACTION_LABELS) {
    const button = screen.queryByRole('button', { name: label });
    if (button) {
      return button;
    }
  }

  return screen.findByRole('button', {
    name: (_name, element) => element?.tagName === 'BUTTON'
      && MAIN_PARSE_ACTION_LABELS.includes(element.textContent?.trim() ?? ''),
  });
};

const getMainParseActionButton = () => {
  for (const label of MAIN_PARSE_ACTION_LABELS) {
    const button = screen.queryByRole('button', { name: label });
    if (button) {
      return button;
    }
  }

  const button = screen.getAllByRole('button').find((element) => (
    MAIN_PARSE_ACTION_LABELS.includes(element.textContent?.trim() ?? '')
  ));
  if (button) {
    return button;
  }

  throw new Error('Main parse action button not found');
};

const waitForMainInputReady = async (
  placeholder: string | RegExp = /例如：今天把统计页导出问题处理掉/,
) => {
  const input = await screen.findByPlaceholderText(placeholder);
  await waitFor(() => {
    expect(input).toBeEnabled();
  });

  return input;
};

const waitForCoachInputReady = async () => {
  const input = await screen.findByLabelText('学业陪跑输入');
  await waitFor(() => {
    expect(input).toBeEnabled();
  });

  return input;
};

describe('AIAssistantPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot());
    readAllTasksMock.mockResolvedValue([]);
    readAllMemoryCardsMock.mockResolvedValue([]);
    activateMemoryCardMock.mockReset();
    archiveMemoryCardMock.mockReset();
    deleteMemoryCardMock.mockReset();
    touchMemoryCardUsageMock.mockReset();
    activateMemoryCardMock.mockResolvedValue(undefined);
    archiveMemoryCardMock.mockResolvedValue(undefined);
    deleteMemoryCardMock.mockResolvedValue(undefined);
    touchMemoryCardUsageMock.mockResolvedValue(undefined);
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => ({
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
      })),
    };
  });

  it('shows the compact parse gate hint and disables parse actions when the device is not configured', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: false,
      storageMode: 'safe-storage',
      canPersist: true,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    expect(await screen.findByText('先配置 provider、Base URL、模型和 API Key。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开 AI 设置' })).not.toBeInTheDocument();
    expect(getMainParseActionButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: '生成学业建议' })).toBeDisabled();
  });

  it('renders compact helper copy across the main assistant sections', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());

    render(
      <AIAssistantPage
        onOpenSettings={() => {}}
        entryContext={{
          requestId: 'entry-compact-copy-1',
          source: 'calendar',
          currentPage: 'calendar',
          sourceLabel: '周历面板',
          description: '围绕本周安排、课程和周回顾整理内容',
          initialIntent: 'coach',
          suggestedInput: '请帮我整理这周课程和下周安排',
          contextSummary: '当前入口：学业陪跑',
        }}
      />,
    );

    await waitForCoachInputReady();

    expect(screen.getByText('先整理成候选，再确认写入。')).toBeInTheDocument();
    expect(screen.getByText('已带入当前场景，可直接改写输入。')).toBeInTheDocument();
    expect(screen.getByText('结合课程、任务、周回顾和已确认记忆生成建议。')).toBeInTheDocument();
    expect(screen.getByText('基于已确认记忆和近期记录做本地回看。')).toBeInTheDocument();
  });

  it('runs the academic coach with course context and can import coach candidates into the candidate area', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllTasksMock.mockResolvedValue([
      {
        id: 'task-study-1',
        title: '整理高数错题',
        status: 'todo',
        scene: 'study',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-18T08:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
        planDate: '2026-04-19',
      },
    ]);
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => ({
        tasks: [
          {
            id: 'task-study-1',
            title: '整理高数错题',
            status: 'todo',
            scene: 'study',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-04-18T08:00:00.000Z',
            updatedAt: '2026-04-18T08:00:00.000Z',
            planDate: '2026-04-19',
          },
        ],
        habits: [],
        habitRecords: [],
        focusLogs: [],
        progressRecords: [],
        countdowns: [],
        journals: {},
        dailyStats: [],
        courses: [
          {
            id: 'course-1',
            name: '高等数学',
            teacher: '王老师',
            color: '#1677ff',
            defaultLocation: 'A-301',
            semesterId: 'semester-1',
            createdAt: '2026-02-20T08:00:00.000Z',
            updatedAt: '2026-04-18T08:00:00.000Z',
            deletedAt: null,
            schedule: [
              {
                id: 'schedule-1',
                dayOfWeek: 1,
                startTime: '08:00',
                endTime: '09:40',
                location: 'A-301',
                weekType: 'all',
                startWeek: 1,
                endWeek: 18,
              },
            ],
          },
        ],
        courseExceptions: [],
        semesters: [
          {
            id: 'semester-1',
            name: '2026 春季学期',
            startDate: '2026-02-23',
            totalWeeks: 18,
            isCurrent: true,
            createdAt: '2026-02-20T08:00:00.000Z',
            updatedAt: '2026-04-18T08:00:00.000Z',
            deletedAt: null,
          },
        ],
        weeklyReviews: [
          {
            id: 'review-1',
            startDate: '2026-04-13',
            endDate: '2026-04-19',
            content: '这周高数推进偏慢。',
            nextWeekPlan: '下周先补高数。',
            createdAt: '2026-04-18T08:00:00.000Z',
            updatedAt: '2026-04-18T08:00:00.000Z',
            deletedAt: null,
          },
        ],
        sleepRecords: [],
        dietRecords: [],
        waterRecords: [],
        aiMemoryCards: [],
        settings: createSettingsSnapshot(),
      })),
    };
    runCoachMock.mockResolvedValue(
      createCoachSuccessResult({
        taskCandidates: [
          {
            title: '复习高等数学第 3 章',
            description: '先过例题，再整理错题。',
            scene: 'study',
            isDailyPlan: false,
            estimatedMinutes: 90,
          },
        ],
      }),
    );

    render(
      <AIAssistantPage
        entryContext={{
          requestId: 'entry-1',
          source: 'calendar',
          currentPage: 'calendar',
          sourceLabel: '周历面板',
          description: '围绕课程和这周安排整理内容',
          contextSummary: '当前周课程较多，高数推进偏慢。',
        }}
      />,
    );

    expect(await findMainParseActionButton()).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('学业陪跑输入'), {
      target: { value: '请围绕这周课程、学习任务和周回顾，给我一个下周学习推进顺序。' },
    });
    const coachSubmitButton = screen.getByRole('button', { name: '生成学业建议' });
    await waitFor(() => {
      expect(coachSubmitButton).not.toBeDisabled();
    });
    fireEvent.click(coachSubmitButton);

    await waitFor(() => {
      expect(runCoachMock).toHaveBeenCalledWith(expect.objectContaining({
        input: '请围绕这周课程、学习任务和周回顾，给我一个下周学习推进顺序。',
        contextPack: expect.objectContaining({
          evidence: expect.arrayContaining([
            expect.objectContaining({
              sourceType: 'course',
              title: '高等数学',
            }),
          ]),
        }),
      }));
    });

    expect(await screen.findByText('学业推进重点是先补高数，再把英语阅读拆成两段。')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-coach-import'));

    expect(await screen.findByText('复习高等数学第 3 章')).toBeInTheDocument();
  });

  it('warns when the configured AI connection has not been validated yet', async () => {
    readSettingsSnapshotMock.mockResolvedValue(
      createSettingsSnapshot({
        lastValidatedAt: null,
        lastValidation: null,
      }),
    );
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    expect(await screen.findByText('先完成连接测试。')).toBeInTheDocument();
  });

  it('blocks parsing until the configured AI connection has been validated', async () => {
    readSettingsSnapshotMock.mockResolvedValue(
      createSettingsSnapshot({
        lastValidatedAt: null,
        lastValidation: null,
      }),
    );
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await screen.findByText('先完成连接测试。');

    const input = screen.getByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '把今天的内容拆成任务和总结',
      },
    });

    const parseButton = getMainParseActionButton();
    expect(parseButton).toBeDisabled();

    fireEvent.click(parseButton);
    expect(parseInputMock).not.toHaveBeenCalled();
  });

  it('warns when the current AI config no longer matches the last validation snapshot', async () => {
    readSettingsSnapshotMock.mockResolvedValue(
      createSettingsSnapshot({
        model: 'gpt-4.1',
        lastValidation: createValidationResult({
          normalizedModel: 'gpt-4.1-mini',
        }),
      }),
    );
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    expect(await screen.findByText('配置已变更，请重新测试连接。')).toBeInTheDocument();
  });

  it('blocks parsing when the saved validation snapshot no longer matches the current config', async () => {
    readSettingsSnapshotMock.mockResolvedValue(
      createSettingsSnapshot({
        model: 'gpt-4.1',
        lastValidation: createValidationResult({
          normalizedModel: 'gpt-4.1-mini',
        }),
      }),
    );
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await screen.findByText('配置已变更，请重新测试连接。');

    const input = screen.getByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '把今天的内容拆成任务和总结',
      },
    });

    const parseButton = getMainParseActionButton();
    expect(parseButton).toBeDisabled();

    fireEvent.click(parseButton);
    expect(parseInputMock).not.toHaveBeenCalled();
  });

  it('shows the incoming scene context and uses it in the parse request', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    render(
      <AIAssistantPage
        onOpenSettings={() => {}}
        entryContext={{
          requestId: 'entry-1',
          source: 'daily-summary',
          currentPage: 'daily-summary',
          sourceLabel: '每日总结',
          description: '把今天的记录整理成任务、今日总结和明日计划',
          initialIntent: 'parse',
          suggestedInput: '今天处理完统计问题，顺便整理成总结。',
          contextSummary: '当前日期：2026-04-18',
        }}
      />,
    );

    expect(await screen.findByTestId('ai-entry-context-banner')).toBeInTheDocument();
    expect(screen.getByText(/当前从「每日总结」进入/)).toBeInTheDocument();
    expect(screen.getByText(/把今天的记录整理成任务、今日总结和明日计划/)).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/例如：今天把统计页导出问题处理掉/);

    await waitFor(() => {
      expect(input).toHaveValue('今天处理完统计问题，顺便整理成总结。');
    });

    fireEvent.click(screen.getByRole('button', { name: '整理今日内容' }));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(
        expect.objectContaining({
          input: '今天处理完统计问题，顺便整理成总结。',
          context: expect.objectContaining({
            currentPage: 'daily-summary',
            sourceLabel: '每日总结',
            sourceIntent: '把今天的记录整理成任务、今日总结和明日计划',
            contextSummary: '当前日期：2026-04-18',
          }),
        }),
      );
    });
    expect(parseInputMock.mock.calls[0]?.[0]?.context.recentWellnessDigest).toBeUndefined();
  });

  it('prefills recall input when launched with a recall intent', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());

    render(
      <AIAssistantPage
        onOpenSettings={() => {}}
        entryContext={{
          requestId: 'entry-recall-1',
          source: 'diet-record',
          currentPage: 'diet-record',
          sourceLabel: '饮食记录',
          description: '围绕近期饮食、饮水和健康线索做本地回看',
          initialIntent: 'recall',
          suggestedInput: '我最近这周饮水怎么样？',
          contextSummary: '当前入口：健康回看',
        }}
      />,
    );

    expect(await findMainParseActionButton()).toBeInTheDocument();
    expect(screen.getByLabelText('本地回看输入')).toHaveValue('我最近这周饮水怎么样？');
    expect(
      screen.getByPlaceholderText('例如：请帮我补记今天的午餐、下午加餐和饮水情况。'),
    ).toHaveValue('');
  });

  it('passes diet-record activeDate and recent wellness digest into parse context', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    ((window as any).electronAPI.dbRead as ReturnType<typeof vi.fn>).mockResolvedValue({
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
      sleepRecords: [
        {
          id: 'sleep-1',
          date: '2026-04-19',
          bedTime: '01:30',
          wakeTime: '07:20',
          duration: 350,
          quality: 2,
          tags: [],
          createdAt: '2026-04-19T07:20:00.000Z',
          updatedAt: '2026-04-19T07:20:00.000Z',
          deletedAt: null,
        },
      ],
      dietRecords: [
        {
          id: 'diet-1',
          date: '2026-04-19',
          time: '12:30',
          type: 'lunch',
          name: '鸡胸肉和米饭',
          tags: [],
          createdAt: '2026-04-19T12:30:00.000Z',
          updatedAt: '2026-04-19T12:30:00.000Z',
          deletedAt: null,
        },
      ],
      waterRecords: [
        {
          id: 'water-1',
          date: '2026-04-19',
          amount: 1300,
          goal: 2000,
          goalUpdatedAt: '2026-04-19T08:00:00.000Z',
          createdAt: '2026-04-19T08:00:00.000Z',
          updatedAt: '2026-04-19T20:00:00.000Z',
          deletedAt: null,
          intakes: [],
        },
      ],
      aiMemoryCards: [],
      settings: createSettingsSnapshot(),
    });
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    render(
      <AIAssistantPage
        onOpenSettings={() => {}}
        entryContext={{
          requestId: 'entry-diet-parse-1',
          source: 'diet-record',
          currentPage: 'diet-record',
          sourceLabel: '饮食记录',
          description: '围绕饮食、饮水和近期健康线索补记或回看',
          initialIntent: 'parse',
          suggestedInput: '今天午饭吃了鸡胸肉和米饭，下午喝了两次水。',
          contextSummary: '所选日期：2026-04-19；未明确日期时默认记到这一天',
          activeDate: '2026-04-19',
        }}
      />,
    );

    await findMainParseActionButton();
    await waitFor(() => {
      expect(
        screen.getByPlaceholderText('例如：请帮我补记今天的午餐、下午加餐和饮水情况。'),
      ).toHaveValue('今天午饭吃了鸡胸肉和米饭，下午喝了两次水。');
    });

    fireEvent.click(screen.getByRole('button', { name: '整理健康记录' }));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
        context: expect.objectContaining({
          currentDate: '2026-04-19',
          activeDate: '2026-04-19',
          currentPage: 'diet-record',
          sourceLabel: '饮食记录',
          contextSummary: '所选日期：2026-04-19；未明确日期时默认记到这一天',
          recentWellnessDigest: expect.stringContaining('近期睡眠趋势'),
        }),
      }));
    });
  });

  it('prefills coach input when launched with a coach intent', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());

    render(
      <AIAssistantPage
        onOpenSettings={() => {}}
        entryContext={{
          requestId: 'entry-coach-1',
          source: 'calendar',
          currentPage: 'calendar',
          sourceLabel: '周历面板',
          description: '围绕课程和这周安排整理内容',
          initialIntent: 'coach',
          suggestedInput: '请围绕这周课程、学习任务和周回顾，给我一个下周学习推进顺序。',
          contextSummary: '当前入口：学业陪跑',
        }}
      />,
    );

    expect(await waitForCoachInputReady()).toHaveValue('请围绕这周课程、学习任务和周回顾，给我一个下周学习推进顺序。');
    expect(
      screen.getByPlaceholderText('例如：这周课程安排有点乱，周末想补复习并整理下周计划，帮我先梳理成周回顾和任务。'),
    ).toHaveValue('');
  });

  it('adapts the input panel to the source scene and lets the user return to the source page', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    const onReturnToSource = vi.fn();
    const entryContext = {
      requestId: 'entry-daily-2',
      source: 'daily-summary' as const,
      currentPage: 'daily-summary' as const,
      sourceLabel: '每日总结',
      description: '把今天的记录整理成任务、今日总结和明日计划',
      suggestedInput: '今天把日报和明天计划一起补上。',
      contextSummary: '当前日期：2026-04-18',
    };

    render(
      <AIAssistantPage
        onOpenSettings={() => {}}
        onReturnToSource={onReturnToSource}
        entryContext={entryContext}
      />,
    );

    await screen.findByTestId('ai-entry-context-banner');

    expect(screen.getAllByText('整理今日内容').length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText('直接输入今天的记录和计划想法，AI 会生成候选。'),
    ).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText('例如：今天把统计页导出问题处理掉，再补几句今日总结，并把明天找导师写进计划。'),
    ).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText('例如：今天把统计页导出问题处理掉，再补几句今日总结，并把明天找导师写进计划。'),
    ).toHaveValue('今天把日报和明天计划一起补上。');

    fireEvent.click(screen.getByRole('button', { name: '返回每日总结' }));
    expect(onReturnToSource).toHaveBeenCalledWith(entryContext);
  });

  it('parses input and renders candidate sections', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:01:00.000Z',
      latencyMs: 120,
      message: '解析完成',
      warnings: [],
      parsed: {
        clarifications: ['请确认明天是否也要安排导师沟通'],
        tasks: [
          {
            title: '处理统计页导出问题',
            scene: 'study',
            isDailyPlan: false,
          },
          {
            title: '明天联系导师',
            isDailyPlan: true,
          },
        ],
        dailySummaryDraft: {
          appendText: '今天完成了统计页导出问题处理。',
        },
        weeklyReviewDraft: {
          contentAppend: '本周推进明显加快。',
        },
        sleepCandidate: {
          date: '2026-04-17',
          bedtime: '01:00',
          wakeTime: '08:30',
        },
        focusCandidates: [],
        dietCandidates: [
          {
            itemsText: '面和鸡蛋',
            mealType: 'lunch',
          },
        ],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: {
          goal: 2000,
          intakes: [
            {
              amount: 300,
              time: '14:00',
            },
          ],
        },
        unclassifiedText: '回头补课程笔记',
      },
      error: null,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await waitForMainInputReady();

    fireEvent.change(screen.getByPlaceholderText(/今天把统计页导出问题处理掉/), {
      target: {
        value: '今天把统计页导出问题处理掉，顺便写进今日总结，再给明天加一个找导师的任务。',
      },
    });
    fireEvent.click(getMainParseActionButton());

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledTimes(1);
    });

    expect(parseInputMock).toHaveBeenCalledWith(
      expect.objectContaining({
        enableStreaming: false,
      }),
    );

    expect(await screen.findByText('处理统计页导出问题')).toBeInTheDocument();
    expect(screen.getByText('今天完成了统计页导出问题处理。')).toBeInTheDocument();
    expect(screen.getByText('明天联系导师')).toBeInTheDocument();
    expect(screen.getByText('本周推进明显加快。')).toBeInTheDocument();
    expect(screen.getByText('面和鸡蛋')).toBeInTheDocument();
    expect(screen.getByText('回头补课程笔记')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: '创建任务' })[0]!);

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '处理统计页导出问题',
        }),
        expect.objectContaining({
          defaultPlanDate: formatDate(new Date()),
        }),
      );
    });

    expect(await screen.findByText('任务候选已写入任务管理。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '写入今日总结' }));

    await waitFor(() => {
      expect(appendDailySummaryDraftMock).toHaveBeenCalledWith({
        date: expect.any(String),
        appendText: '今天完成了统计页导出问题处理。',
      });
    });

    fireEvent.click(screen.getByRole('button', { name: '写入本周周回顾' }));

    await waitFor(() => {
      expect(confirmWeeklyReviewDraftMock).toHaveBeenCalledWith(
        expect.objectContaining({
          startDate: expect.any(String),
          endDate: expect.any(String),
          draft: expect.objectContaining({
            contentAppend: '本周推进明显加快。',
          }),
        }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: '记录睡眠' }));

    await waitFor(() => {
      expect(confirmSleepCandidateMock).toHaveBeenCalledWith(
        {
          date: '2026-04-17',
          bedtime: '01:00',
          wakeTime: '08:30',
        },
        expect.objectContaining({
          defaultDate: expect.any(String),
        }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: '记录饮食' }));

    await waitFor(() => {
      expect(confirmDietCandidateMock).toHaveBeenCalledWith(
        {
          itemsText: '面和鸡蛋',
          mealType: 'lunch',
        },
        expect.objectContaining({
          defaultDate: expect.any(String),
        }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: '记录饮水' }));

    await waitFor(() => {
      expect(confirmWaterCandidateMock).toHaveBeenCalledWith(
        {
          goal: 2000,
          intakes: [
            {
              amount: 300,
              time: '14:00',
            },
          ],
        },
        expect.objectContaining({
          defaultDate: expect.any(String),
          defaultGoal: 2000,
        }),
      );
    });
  });

  it('uses the entry activeDate as the confirm-write anchor instead of the system date', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: '补导师邮件',
          isDailyPlan: true,
        },
      ],
      dailySummaryDraft: {
        appendText: '补一段旧日期的总结。',
      },
      weeklyReviewDraft: {
        contentAppend: '补一段旧日期所在周的回顾。',
      },
      sleepCandidate: {
        bedtime: '00:30',
        wakeTime: '07:30',
      },
      dietCandidates: [
        {
          itemsText: '鸡蛋面',
        },
      ],
      waterCandidate: {
        goal: 1800,
        intakes: [
          {
            amount: 300,
          },
        ],
      },
    }));

    render(
      <AIAssistantPage
        onOpenSettings={() => {}}
        entryContext={{
          requestId: 'entry-active-date-1',
          source: 'daily-summary',
          currentPage: 'daily-summary',
          sourceLabel: '每日总结',
          description: '把旧日期内容整理成候选',
          suggestedInput: '补一下 4 月 10 日的内容。',
          contextSummary: '当前日期：2026-04-10',
          activeDate: '2026-04-10',
          sourceState: {
            activeDate: '2026-04-10',
          },
        }}
      />,
    );

    await waitForMainInputReady();
    fireEvent.click(screen.getByRole('button', { name: '整理今日内容' }));

    expect(await screen.findByText('补导师邮件')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: '创建任务' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: '写入今日总结' }));
    fireEvent.click(screen.getByRole('button', { name: '写入本周周回顾' }));
    fireEvent.click(screen.getByRole('button', { name: '记录睡眠' }));
    fireEvent.click(screen.getByRole('button', { name: '记录饮食' }));
    fireEvent.click(screen.getByRole('button', { name: '记录饮水' }));

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '补导师邮件',
        }),
        expect.objectContaining({
          defaultPlanDate: '2026-04-10',
        }),
      );
    });
    expect(appendDailySummaryDraftMock).toHaveBeenCalledWith({
      date: '2026-04-10',
      appendText: '补一段旧日期的总结。',
    });
    expect(confirmWeeklyReviewDraftMock).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: '2026-04-06',
        endDate: '2026-04-12',
      }),
    );
    expect(confirmSleepCandidateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        bedtime: '00:30',
        wakeTime: '07:30',
      }),
      expect.objectContaining({
        defaultDate: '2026-04-10',
      }),
    );
    expect(confirmDietCandidateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        itemsText: '鸡蛋面',
      }),
      expect.objectContaining({
        defaultDate: '2026-04-10',
      }),
    );
    expect(confirmWaterCandidateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        goal: 1800,
      }),
      expect.objectContaining({
        defaultDate: '2026-04-10',
      }),
    );
  });

  it('keeps confirmed task candidates hidden after clarification reparse returns the same task again', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    parseInputMock
      .mockResolvedValueOnce(createParseSuccessResult({
        clarifications: ['Please confirm whether this is for today or tomorrow.'],
        clarificationQuestions: [createClarificationQuestion()],
        tasks: [
          {
            title: 'Fix statistics export bug',
            description: 'Handle the statistics export failure today',
            scene: 'study',
            isDailyPlan: false,
          },
        ],
      }))
      .mockResolvedValueOnce(createParseSuccessResult({
        tasks: [
          {
            title: 'Fix statistics export bug',
            description: 'Handle the statistics export failure today',
            scene: 'study',
            isDailyPlan: false,
          },
          {
            title: 'Contact advisor about export requirements',
            isDailyPlan: true,
          },
        ],
      }));

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/统计页导出问题/);
    fireEvent.change(input, {
      target: {
        value: 'Fix statistics export bug, then add advisor follow-up',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('Fix statistics export bug')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: '创建任务' })[0]!);

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Fix statistics export bug',
        }),
        expect.objectContaining({
          defaultPlanDate: expect.any(String),
        }),
      );
    });

    expect(await screen.findByText('任务候选已写入任务管理。')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('Fix statistics export bug')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('radio', { name: '今天' }));
    fireEvent.click(screen.getByTestId('ai-follow-up-submit'));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledTimes(2);
    });

    expect(screen.queryByText('Fix statistics export bug')).not.toBeInTheDocument();
    expect(await screen.findByText('Contact advisor about export requirements')).toBeInTheDocument();
  });

  it('renders focus and habit candidates and lets the user confirm them', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllTasksMock.mockResolvedValue([
      {
        id: 'task-existing-1',
        title: '高数复习',
        status: 'todo',
        scene: 'study',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-17T08:00:00.000Z',
        updatedAt: '2026-04-17T08:00:00.000Z',
      },
    ]);
    (window as any).electronAPI.dbRead.mockResolvedValue({
      tasks: [
        {
          id: 'task-existing-1',
          title: '高数复习',
          status: 'todo',
          scene: 'study',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-04-17T08:00:00.000Z',
          updatedAt: '2026-04-17T08:00:00.000Z',
        },
      ],
      habits: [
        {
          id: 'habit-existing-1',
          title: '睡前复盘',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'daily' },
          timeOfDay: 'evening',
          archived: false,
          createdAt: '2026-04-17T08:00:00.000Z',
          updatedAt: '2026-04-17T08:00:00.000Z',
          deletedAt: null,
        },
      ],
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
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      focusCandidates: [
        {
          date: '2026-04-17',
          startTime: '14:00',
          endTime: '14:45',
          duration: 45,
          tag: '高数复习',
          selectedTaskId: 'task-existing-1',
          selectedHabitId: 'habit-existing-1',
        },
      ],
      habitRecordCandidates: [
        {
          habitTargetHint: '睡前复盘',
          selectedHabitId: 'habit-existing-1',
          value: 1,
          note: '已完成',
        },
      ],
      habitCandidates: [
        {
          title: '晚间拉伸',
          type: 'time',
          goal: 15,
          unit: '分钟',
          frequency: { type: 'daily' },
          timeOfDay: 'evening',
          initialRecord: {
            value: 15,
            note: '首次补记',
          },
        },
      ],
    }));

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await waitForMainInputReady();

    fireEvent.change(screen.getByPlaceholderText(/今天把统计页导出问题处理掉/), {
      target: {
        value: '补一条专注、一个习惯打卡，再建一个新习惯。',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('专注补记候选')).toBeInTheDocument();
    expect(screen.getByText('习惯打卡候选')).toBeInTheDocument();
    expect(screen.getByText('新习惯候选')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '补记专注' }));
    fireEvent.click(screen.getByRole('button', { name: '记录习惯打卡' }));
    fireEvent.click(screen.getByRole('button', { name: '创建并打卡' }));

    await waitFor(() => {
      expect(confirmFocusCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          selectedTaskId: 'task-existing-1',
          selectedHabitId: 'habit-existing-1',
        }),
        expect.objectContaining({
          defaultDate: expect.any(String),
        }),
      );
    });
    expect(confirmHabitRecordCandidateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedHabitId: 'habit-existing-1',
        value: 1,
      }),
      expect.objectContaining({
        defaultDate: expect.any(String),
      }),
    );
    expect(confirmHabitCandidateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '晚间拉伸',
      }),
      expect.objectContaining({
        defaultDate: expect.any(String),
      }),
    );
  });

  it('keeps invalid focus and habit candidates editable instead of submitting known-invalid writes', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      focusCandidates: [
        {
          tag: '只有标签，没有时长',
          selectedTaskId: 'task-existing-1',
        },
      ],
      habitRecordCandidates: [
        {
          habitTargetHint: '睡前复盘',
          selectedHabitId: 'habit-existing-1',
          note: '漏了数值',
        },
      ],
      habitCandidates: [
        {
          title: '周回顾',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'weekly' },
          initialRecord: {
            note: '漏了打卡值',
          },
        },
      ],
    }));

    readAllTasksMock.mockResolvedValue([
      {
        id: 'task-existing-1',
        title: '高数复习',
        status: 'todo',
        scene: 'study',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-17T08:00:00.000Z',
        updatedAt: '2026-04-17T08:00:00.000Z',
      },
    ]);
    (window as any).electronAPI.dbRead.mockResolvedValue({
      tasks: [],
      habits: [
        {
          id: 'habit-existing-1',
          title: '睡前复盘',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'daily' },
          timeOfDay: 'evening',
          archived: false,
          createdAt: '2026-04-17T08:00:00.000Z',
          updatedAt: '2026-04-17T08:00:00.000Z',
          deletedAt: null,
        },
      ],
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

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await waitForMainInputReady();

    fireEvent.change(screen.getByPlaceholderText(/今天把统计页导出问题处理掉/), {
      target: {
        value: '给我补几个还不完整的候选',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('专注补记候选')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '补记专注' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '记录习惯打卡' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '创建并打卡' })).toBeDisabled();

    expect(confirmFocusCandidateMock).not.toHaveBeenCalled();
    expect(confirmHabitRecordCandidateMock).not.toHaveBeenCalled();
    expect(confirmHabitCandidateMock).not.toHaveBeenCalled();
  });

  it('lets the user pick an existing task and apply an AI task update candidate', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllTasksMock.mockResolvedValue([
      {
        id: 'task-existing-1',
        title: '找导师',
        status: 'todo',
        scene: 'study',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-17T08:00:00.000Z',
        updatedAt: '2026-04-17T08:00:00.000Z',
      },
    ]);
    parseInputMock.mockResolvedValue(
      createParseSuccessResult({
        taskUpdates: [
          {
            targetHint: '找导师',
            planDate: '2026-04-20',
            description: '改到周三下午并补充要问的问题',
          },
        ],
      }),
    );

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await waitForMainInputReady();
    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '把找导师那个任务改到周三下午，还要补一下要问的问题',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('线索: 找导师')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-task-update-toggle-edit-0'));

    const selectContainer = screen.getByTestId('ai-task-update-target-select-0');
    const selectTrigger =
      (selectContainer.querySelector('.ant-select-selector') as HTMLElement | null)
      || (selectContainer.querySelector('.ant-select') as HTMLElement | null);
    if (!selectTrigger) {
      throw new Error('Task update select trigger not found');
    }
    fireEvent.mouseDown(selectTrigger);
    fireEvent.click(await screen.findByText('找导师'));

    fireEvent.click(screen.getByRole('button', { name: '应用到已有任务' }));

    await waitFor(() => {
      expect(confirmTaskUpdateCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          targetHint: '找导师',
          selectedTaskId: 'task-existing-1',
          planDate: '2026-04-20',
          description: '改到周三下午并补充要问的问题',
        }),
        expect.objectContaining({
          taskId: 'task-existing-1',
        }),
      );
    });

    expect(await screen.findByText('已把调整候选应用到已有任务。')).toBeInTheDocument();
  });

  it('keeps task updates manual while surfacing recommended existing tasks', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllTasksMock.mockResolvedValue([
      {
        id: 'task-existing-1',
        title: '找导师',
        status: 'todo',
        scene: 'study',
        planDate: '2026-04-20',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-17T08:00:00.000Z',
        updatedAt: '2026-04-18T09:00:00.000Z',
      },
      {
        id: 'task-existing-2',
        title: '联系导师确认答辩时间',
        status: 'todo',
        scene: 'study',
        planDate: '2026-04-20',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-17T08:00:00.000Z',
        updatedAt: '2026-04-18T08:30:00.000Z',
      },
      {
        id: 'task-existing-3',
        title: '买牛奶',
        status: 'todo',
        scene: 'life',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-17T08:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
      },
    ]);
    parseInputMock.mockResolvedValue(
      createParseSuccessResult({
        taskUpdates: [
          {
            targetHint: '找导师',
            scene: 'study',
            planDate: '2026-04-20',
            description: '改到周三下午并补充要问的问题',
          },
        ],
      }),
    );

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '把找导师那个任务改到周三下午，还要补一下要问的问题',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('线索: 找导师')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-task-update-toggle-edit-0'));

    expect(await screen.findByText('推荐目标')).toBeInTheDocument();
    const applyButton = screen.getByRole('button', { name: '应用到已有任务' });
    expect(applyButton).toBeDisabled();

    const recommendationButtons = screen.getAllByRole('button', { name: /直接选这个任务：/ });
    expect(recommendationButtons[0]).toHaveTextContent('找导师');
    expect(recommendationButtons[1]).toHaveTextContent('联系导师确认答辩时间');

    fireEvent.click(screen.getByRole('button', { name: '直接选这个任务：找导师' }));

    await waitFor(() => {
      expect(screen.getByTestId('ai-task-update-selected-hint-0')).toHaveTextContent('找导师');
    });
    expect(applyButton).toBeEnabled();

    fireEvent.click(applyButton);

    await waitFor(() => {
      expect(confirmTaskUpdateCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          targetHint: '找导师',
          selectedTaskId: 'task-existing-1',
        }),
        expect.objectContaining({
          taskId: 'task-existing-1',
        }),
      );
    });
  });

  it('passes the device-local streaming preference into the AI parse request', async () => {
    readSettingsSnapshotMock.mockResolvedValue(
      createSettingsSnapshot({
        enableStreaming: true,
      }),
    );
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:01:00.000Z',
      latencyMs: 120,
      message: '解析完成',
      warnings: [],
      parsed: {
        clarifications: [],
        tasks: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        unclassifiedText: '',
      },
      error: null,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '把今天的内容拆成任务和总结',
      },
    });
    fireEvent.click(getMainParseActionButton());

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(
        expect.objectContaining({
          enableStreaming: true,
        }),
      );
    });
  });

  it('falls back to standard requests when the validated provider capability disables streaming', async () => {
    readSettingsSnapshotMock.mockResolvedValue(
      createSettingsSnapshot({
        enableStreaming: true,
        lastValidation: createValidationResult({
          capabilities: {
            structuredOutputs: true,
            toolCalling: true,
            streaming: false,
            multiTurn: true,
            chineseStable: true,
          },
          capabilityChecks: {
            structuredOutputs: {
              available: true,
              level: 'verified',
              detail: '已通过最小结构化解析探测',
            },
            toolCalling: {
              available: true,
              level: 'verified',
              detail: '已通过最小工具调用探测',
            },
            streaming: {
              available: false,
              level: 'unsupported',
              detail: '当前这次连接测试没有证明流式输出可用。',
            },
            multiTurn: {
              available: true,
              level: 'preset',
              detail: '当前按 provider preset 能力展示，不参与运行时 gate。',
            },
            chineseStable: {
              available: true,
              level: 'verified',
              detail: '已通过最小中文输出探测',
            },
          },
        }),
      }),
    );
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:01:00.000Z',
      latencyMs: 120,
      message: '解析完成',
      warnings: [],
      parsed: {
        clarifications: [],
        tasks: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        unclassifiedText: '',
      },
      error: null,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await waitForMainInputReady();

    const input = screen.getByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '把今天的内容拆成任务和总结',
      },
    });
    fireEvent.click(getMainParseActionButton());

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(
        expect.objectContaining({
          enableStreaming: false,
        }),
      );
    });
  });

  it('falls back to standard requests when streaming has not been verified for the current validation snapshot', async () => {
    readSettingsSnapshotMock.mockResolvedValue(
      createSettingsSnapshot({
        enableStreaming: true,
        lastValidation: createValidationResult({
          capabilities: {
            structuredOutputs: true,
            toolCalling: true,
            streaming: true,
            multiTurn: true,
            chineseStable: true,
          },
          capabilityChecks: {
            structuredOutputs: {
              available: true,
              level: 'verified',
              detail: '已通过最小结构化解析探测',
            },
            toolCalling: {
              available: true,
              level: 'verified',
              detail: '已通过最小工具调用探测',
            },
            streaming: {
              available: true,
              level: 'preset',
              detail: '当前只来自 provider 预设声明，尚未单独验证流式能力。',
            },
            multiTurn: {
              available: true,
              level: 'preset',
              detail: '当前按 provider preset 能力展示，不参与运行时 gate。',
            },
            chineseStable: {
              available: true,
              level: 'verified',
              detail: '已通过最小中文输出探测',
            },
          },
        }),
      }),
    );
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await waitForMainInputReady();

    const input = screen.getByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '把今天的内容拆成任务和总结',
      },
    });
    fireEvent.click(getMainParseActionButton());

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(
        expect.objectContaining({
          enableStreaming: false,
        }),
      );
    });
  });

  it('prevents duplicate parse requests when the parse action is triggered repeatedly', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:01:00.000Z',
      latencyMs: 120,
      message: '解析完成',
      warnings: [],
      parsed: {
        clarifications: [],
        tasks: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        dietCandidates: [],
        waterCandidate: null,
        unclassifiedText: '',
      },
      error: null,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '今天把统计页导出问题处理掉，顺便写进今日总结。',
      },
    });

    const parseButton = getMainParseActionButton();
    fireEvent.click(parseButton);
    fireEvent.click(parseButton);

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledTimes(1);
    });
  });

  it('locks parsing and other confirm actions while a confirm-write action is running', async () => {
    const pendingConfirm = createDeferred<Record<string, never>>();

    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:01:00.000Z',
      latencyMs: 120,
      message: '解析完成',
      warnings: [],
      parsed: {
        clarifications: [],
        tasks: [
          {
            title: '处理统计页导出问题',
            scene: 'study',
            isDailyPlan: false,
          },
        ],
        dailySummaryDraft: {
          appendText: '今天完成了统计页导出问题处理。',
        },
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        unclassifiedText: '',
      },
      error: null,
    });
    confirmTaskCandidateMock.mockReturnValueOnce(pendingConfirm.promise);

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '今天把统计页导出问题处理掉，顺便写进今日总结。',
      },
    });
    fireEvent.click(getMainParseActionButton());

    await screen.findByText('处理统计页导出问题');
    const parseButton = getMainParseActionButton();
    const dailySummaryButton = screen.getByRole('button', { name: '写入今日总结' });

    fireEvent.click(screen.getAllByRole('button', { name: '创建任务' })[0]!);

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalledTimes(1);
    });

    const busyParseButton = getMainParseActionButton();
    const busyDailySummaryButton = screen.getByRole('button', { name: '写入今日总结' });

    expect(busyParseButton).toBeDisabled();
    expect(busyDailySummaryButton).toBeDisabled();

    fireEvent.click(busyParseButton);
    fireEvent.click(busyDailySummaryButton);

    expect(parseInputMock).toHaveBeenCalledTimes(1);
    expect(appendDailySummaryDraftMock).not.toHaveBeenCalled();

    pendingConfirm.resolve({});

    await screen.findByText('任务候选已写入任务管理。');
  });

  it('allows dismissing individual AI candidates without reparsing the whole result', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:01:00.000Z',
      latencyMs: 120,
      message: '解析完成',
      warnings: [],
      parsed: {
        clarifications: [],
        tasks: [
          {
            title: '处理统计页导出问题',
            scene: 'study',
            isDailyPlan: false,
          },
        ],
        dailySummaryDraft: {
          appendText: '今天完成了统计页导出问题处理。',
        },
        weeklyReviewDraft: null,
        sleepCandidate: null,
        dietCandidates: [],
        waterCandidate: null,
        unclassifiedText: '',
      },
      error: null,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '今天把统计页导出问题处理掉，顺便写进今日总结。',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('处理统计页导出问题')).toBeInTheDocument();
    expect(screen.getByText('今天完成了统计页导出问题处理。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '忽略任务' }));

    await waitFor(() => {
      expect(screen.queryByText('处理统计页导出问题')).not.toBeInTheDocument();
    });
    expect(screen.getByText('今天完成了统计页导出问题处理。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '忽略今日总结' }));

    await waitFor(() => {
      expect(screen.queryByText('今天完成了统计页导出问题处理。')).not.toBeInTheDocument();
    });
  });

  it('supports clarification follow-up reparsing with the previous input context', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock
      .mockResolvedValueOnce({
        ok: true,
        providerPreset: 'openai',
        providerKind: 'openai-compatible',
        normalizedBaseUrl: 'https://api.openai.com/v1',
        normalizedModel: 'gpt-4.1-mini',
        surface: 'responses',
        readiness: 'green',
        parsedAt: '2026-04-17T10:01:00.000Z',
        latencyMs: 120,
        message: '解析完成',
        warnings: [],
        parsed: {
          clarifications: ['请再补充明天联系导师的时间'],
          tasks: [
            {
              title: '明天联系导师',
              isDailyPlan: true,
            },
          ],
          dailySummaryDraft: null,
          weeklyReviewDraft: null,
          sleepCandidate: null,
          focusCandidates: [],
          dietCandidates: [],
          habitRecordCandidates: [],
          habitCandidates: [],
          waterCandidate: null,
          unclassifiedText: '',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        ok: true,
        providerPreset: 'openai',
        providerKind: 'openai-compatible',
        normalizedBaseUrl: 'https://api.openai.com/v1',
        normalizedModel: 'gpt-4.1-mini',
        surface: 'responses',
        readiness: 'green',
        parsedAt: '2026-04-17T10:02:00.000Z',
        latencyMs: 100,
        message: '解析完成',
        warnings: [],
        parsed: {
          clarifications: [],
          tasks: [
            {
              title: '明天下午 15:00 联系导师',
              isDailyPlan: true,
            },
          ],
          dailySummaryDraft: null,
          weeklyReviewDraft: null,
          sleepCandidate: null,
          focusCandidates: [],
          dietCandidates: [],
          habitRecordCandidates: [],
          habitCandidates: [],
          waterCandidate: null,
          unclassifiedText: '',
        },
        error: null,
      });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '明天联系导师，帮我整理到明日计划',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('AI 还需要你补充的信息')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('ai-follow-up-input'), {
      target: {
        value: '明天下午 15:00 打电话给导师',
      },
    });
    fireEvent.click(screen.getByTestId('ai-follow-up-submit'));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledTimes(2);
    });

    expect(parseInputMock.mock.calls[1][0]).toEqual(expect.objectContaining({
      input: expect.stringContaining('明天联系导师，帮我整理到明日计划'),
    }));
    expect(parseInputMock.mock.calls[1][0]).toEqual(expect.objectContaining({
      input: expect.stringContaining('补充信息（回答上一轮追问）：'),
    }));
    expect(parseInputMock.mock.calls[1][0]).toEqual(expect.objectContaining({
      input: expect.stringContaining('明天下午 15:00 打电话给导师'),
    }));

    expect(await screen.findByText('明天下午 15:00 联系导师')).toBeInTheDocument();
  });

  it('renders structured clarification questions and reparses with selected options plus optional text', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    parseInputMock
      .mockResolvedValueOnce(createParseSuccessResult({
        clarifications: ['请先判断这件事要安排在哪一天'],
        clarificationQuestions: [
          createClarificationQuestion(),
          createClarificationQuestion({
            id: 'task-type',
            question: '这更像新任务还是已有安排调整？',
            selectionMode: 'multiple',
            options: [
              {
                id: 'new-task',
                label: '新任务',
                contextAppend: '按新任务候选处理。',
              },
              {
                id: 'task-update',
                label: '已有安排调整',
                contextAppend: '优先按任务更新候选处理。',
              },
            ],
          }),
        ],
      }))
      .mockResolvedValueOnce(createParseSuccessResult({
        tasks: [
          {
            title: '明天 15:00 联系导师',
            isDailyPlan: true,
          },
        ],
      }));

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '联系导师，帮我整理一下',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('这件事要安排在今天还是明天？')).toBeInTheDocument();
    expect(screen.getByText('这更像新任务还是已有安排调整？')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: '明天' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '新任务' }));
    fireEvent.change(screen.getByTestId('ai-follow-up-input'), {
      target: {
        value: '时间是下午 15:00',
      },
    });
    fireEvent.click(screen.getByTestId('ai-follow-up-submit'));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledTimes(2);
    });

    expect(parseInputMock.mock.calls[1][0]).toEqual(expect.objectContaining({
      input: expect.stringContaining('补充信息（结构化澄清）：'),
    }));
    expect(parseInputMock.mock.calls[1][0]).toEqual(expect.objectContaining({
      input: expect.stringContaining('问题：这件事要安排在今天还是明天？'),
    }));
    expect(parseInputMock.mock.calls[1][0]).toEqual(expect.objectContaining({
      input: expect.stringContaining('已选：明天'),
    }));
    expect(parseInputMock.mock.calls[1][0]).toEqual(expect.objectContaining({
      input: expect.stringContaining('解析提示：这件事安排在明天处理。'),
    }));
    expect(parseInputMock.mock.calls[1][0]).toEqual(expect.objectContaining({
      input: expect.stringContaining('解析提示：按新任务候选处理。'),
    }));
    expect(parseInputMock.mock.calls[1][0]).toEqual(expect.objectContaining({
      input: expect.stringContaining('补充说明：时间是下午 15:00'),
    }));

    expect(await screen.findByText('明天 15:00 联系导师')).toBeInTheDocument();
  });

  it('allows clarification reparse with only structured options and disables submit when nothing is answered', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    parseInputMock
      .mockResolvedValueOnce(createParseSuccessResult({
        clarifications: ['请先确认这是今天还是明天的安排'],
        clarificationQuestions: [createClarificationQuestion()],
      }))
      .mockResolvedValueOnce(createParseSuccessResult({
        tasks: [
          {
            title: '明天联系导师',
            isDailyPlan: true,
          },
        ],
      }));

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '联系导师',
      },
    });
    fireEvent.click(getMainParseActionButton());

    const submit = await screen.findByTestId('ai-follow-up-submit');
    expect(submit).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: '明天' }));
    expect(submit).not.toBeDisabled();

    fireEvent.click(submit);

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledTimes(2);
    });

    expect(parseInputMock.mock.calls[1][0]).toEqual(expect.objectContaining({
      input: expect.stringContaining('已选：明天'),
    }));
    expect(parseInputMock.mock.calls[1][0]).not.toEqual(expect.objectContaining({
      input: expect.stringContaining('补充说明：'),
    }));
  });

  it('keeps the same task candidate in edit mode after another task is dismissed', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:03:00.000Z',
      latencyMs: 120,
      message: '瑙ｆ瀽瀹屾垚',
      warnings: [],
      parsed: {
        clarifications: [],
        tasks: [
          {
            title: '先做日总结图导出',
            isDailyPlan: false,
          },
          {
            title: '联系导师',
            isDailyPlan: true,
          },
        ],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        unclassifiedText: '',
      },
      error: null,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '帮我拆出两个任务',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('先做日总结图导出')).toBeInTheDocument();
    expect(screen.getByText('联系导师')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-task-toggle-edit-1'));
    fireEvent.change(screen.getByTestId('ai-task-title-1'), {
      target: {
        value: '明天 15:00 联系导师',
      },
    });

    expect(screen.getByTestId('ai-task-title-1')).toHaveValue('明天 15:00 联系导师');

    fireEvent.click(screen.getAllByRole('button', { name: '忽略任务' })[0]);

    await waitFor(() => {
      expect(screen.queryByText('先做日总结图导出')).not.toBeInTheDocument();
    });

    expect(screen.getByTestId('ai-task-title-0')).toHaveValue('明天 15:00 联系导师');
  });

  it('allows editing task and daily summary candidates before confirming them', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:01:00.000Z',
      latencyMs: 120,
      message: '解析完成',
      warnings: [],
      parsed: {
        clarifications: [],
        tasks: [
          {
            title: '联系导师',
            isDailyPlan: false,
          },
        ],
        dailySummaryDraft: {
          appendText: '今天推进了 AI 助手。',
        },
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        unclassifiedText: '',
      },
      error: null,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '帮我创建任务，再顺便写入今日总结',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('联系导师')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-task-toggle-edit-0'));
    fireEvent.change(screen.getByTestId('ai-task-title-0'), {
      target: {
        value: '明天 15:00 联系导师',
      },
    });

    fireEvent.click(screen.getAllByRole('button', { name: '创建任务' })[0]!);

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '明天 15:00 联系导师',
        }),
        expect.any(Object),
      );
    });
    expect(await screen.findByText('任务候选已写入任务管理。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '调整后再写入' }));
    fireEvent.change(await screen.findByTestId('ai-daily-summary-edit'), {
      target: {
        value: '今天推进了 AI 助手，并完成了一轮体验收口。',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '写入今日总结' }));

    await waitFor(() => {
      expect(appendDailySummaryDraftMock).toHaveBeenCalledWith({
        date: expect.any(String),
        appendText: '今天推进了 AI 助手，并完成了一轮体验收口。',
      });
    });
  });

  it('allows editing a diet candidate before confirming the write', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:01:00.000Z',
      latencyMs: 120,
      message: '解析完成',
      warnings: [],
      parsed: {
        clarifications: [],
        tasks: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [
          {
            itemsText: '鸡蛋面',
            mealType: 'lunch',
          },
        ],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        unclassifiedText: '',
      },
      error: null,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '今天午饭吃了鸡蛋面',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('鸡蛋面')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-diet-toggle-edit-0'));
    fireEvent.change(screen.getByTestId('ai-diet-items-0'), {
      target: {
        value: '鸡蛋面 + 喝了一杯牛奶',
      },
    });
    fireEvent.change(screen.getByTestId('ai-diet-time-0'), {
      target: {
        value: '12:30',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '记录饮食' }));

    await waitFor(() => {
      expect(confirmDietCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          itemsText: '鸡蛋面 + 喝了一杯牛奶',
          time: '12:30',
          mealType: 'lunch',
        }),
        expect.any(Object),
      );
    });
  });

  it('keeps the water intake input stable while editing', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:04:00.000Z',
      latencyMs: 120,
      message: '瑙ｆ瀽瀹屾垚',
      warnings: [],
      parsed: {
        clarifications: [],
        tasks: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: {
          goal: 1800,
          intakes: [
            {
              amount: 300,
              time: '09:00',
            },
          ],
        },
        unclassifiedText: '',
      },
      error: null,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '今天上午 9 点喝了 300 ml 水',
      },
    });
    fireEvent.click(getMainParseActionButton());

    fireEvent.click(await screen.findByTestId('ai-water-toggle-edit'));

    const timeInput = screen.getByTestId('ai-water-intake-time-0');
    fireEvent.change(timeInput, {
      target: {
        value: '09:30',
      },
    });

    expect(screen.getByTestId('ai-water-intake-time-0')).toHaveValue('09:30');
    expect(screen.getByTestId('ai-water-intake-time-0')).toBe(timeInput);
  });

  it('allows editing weekly review, sleep, and water candidates before confirming them', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:05:00.000Z',
      latencyMs: 120,
      message: '瑙ｆ瀽瀹屾垚',
      warnings: [],
      parsed: {
        clarifications: [],
        tasks: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: {
          contentAppend: '本周把同步和 AI 助手的基线合在一起了',
          nextWeekPlanAppend: '下周继续扩展 AI 手动闭环',
        },
        sleepCandidate: {
          date: '2026-04-17',
          bedtime: '01:00',
          wakeTime: '08:30',
        },
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: {
          goal: 2000,
          intakes: [
            {
              amount: 300,
              time: '09:00',
            },
          ],
        },
        unclassifiedText: '',
      },
      error: null,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '帮我整理周回顾、睡眠和饮水',
      },
    });
    fireEvent.click(getMainParseActionButton());

    fireEvent.click(await screen.findByTestId('ai-weekly-review-toggle-edit'));
    fireEvent.change(screen.getByTestId('ai-weekly-review-content-edit'), {
      target: {
        value: '本周把同步基线和 AI 助手入口都向前推进了',
      },
    });
    fireEvent.change(screen.getByTestId('ai-weekly-review-next-plan-edit'), {
      target: {
        value: '下周继续做手动闭环和 AI 写入优化',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '写入本周周回顾' }));

    await waitFor(() => {
      expect(confirmWeeklyReviewDraftMock).toHaveBeenCalledWith(
        expect.objectContaining({
          draft: {
            contentAppend: '本周把同步基线和 AI 助手入口都向前推进了',
            nextWeekPlanAppend: '下周继续做手动闭环和 AI 写入优化',
          },
        }),
      );
    });

    fireEvent.click(screen.getByTestId('ai-sleep-toggle-edit'));
    fireEvent.change(screen.getByTestId('ai-sleep-bedtime-edit'), {
      target: {
        value: '00:30',
      },
    });
    fireEvent.change(screen.getByTestId('ai-sleep-waketime-edit'), {
      target: {
        value: '08:10',
      },
    });
    fireEvent.change(screen.getByTestId('ai-sleep-note-edit'), {
      target: {
        value: '比昨晚前提了一点',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '记录睡眠' }));

    await waitFor(() => {
      expect(confirmSleepCandidateMock).toHaveBeenCalledWith(
        {
          date: '2026-04-17',
          bedtime: '00:30',
          wakeTime: '08:10',
          note: '比昨晚前提了一点',
        },
        expect.any(Object),
      );
    });

    fireEvent.click(screen.getByTestId('ai-water-toggle-edit'));
    fireEvent.change(screen.getByTestId('ai-water-intake-time-0'), {
      target: {
        value: '10:00',
      },
    });
    fireEvent.click(screen.getByTestId('ai-water-add-intake'));
    fireEvent.change(screen.getByTestId('ai-water-intake-time-1'), {
      target: {
        value: '14:30',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '记录饮水' }));

    await waitFor(() => {
      expect(confirmWaterCandidateMock).toHaveBeenCalledWith(
        {
          goal: 2000,
          intakes: [
            {
              amount: 300,
              time: '10:00',
            },
            {
              amount: 0,
              time: '14:30',
            },
          ],
        },
        expect.objectContaining({
          defaultGoal: 2000,
        }),
      );
    });
  });

  it('keeps wellness candidates in preview mode when AI wellness writes are disabled', async () => {
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });
    readSettingsSnapshotMock.mockResolvedValue(
      createSettingsSnapshot({
        allowWellnessWrites: false,
      }),
    );
    parseInputMock.mockResolvedValue({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      readiness: 'green',
      parsedAt: '2026-04-17T10:06:00.000Z',
      latencyMs: 140,
      message: '解析完成',
      warnings: [],
      parsed: {
        clarifications: [],
        tasks: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: {
          date: '2026-04-17',
          bedtime: '00:30',
          wakeTime: '08:30',
          note: '昨晚睡得还行',
        },
        focusCandidates: [],
        dietCandidates: [
          {
            date: '2026-04-17',
            time: '12:30',
            mealType: 'lunch',
            itemsText: '鸡胸肉沙拉',
          },
        ],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: {
          date: '2026-04-17',
          goal: 2500,
          intakes: [
            {
              amount: 500,
              time: '09:00',
            },
          ],
        },
        unclassifiedText: '',
      },
      error: null,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    const input = await screen.findByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '昨晚 00:30 睡，08:30 起，中午吃鸡胸肉沙拉，今天目标喝水 2500ml，早上喝了 500ml。',
      },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('当前只开放健康候选预览')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '记录睡眠' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '记录饮食' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '记录饮水' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '记录睡眠' }));
    fireEvent.click(screen.getByRole('button', { name: '记录饮食' }));
    fireEvent.click(screen.getByRole('button', { name: '记录饮水' }));

    expect(confirmSleepCandidateMock).not.toHaveBeenCalled();
    expect(confirmDietCandidateMock).not.toHaveBeenCalled();
    expect(confirmWaterCandidateMock).not.toHaveBeenCalled();
  });

  it('warns when the saved AI config has not been validated yet', async () => {
    readSettingsSnapshotMock.mockResolvedValue({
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
      sync: {},
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        enableStreaming: false,
        lastValidatedAt: null,
        lastValidation: null,
      },
    });
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    expect(await screen.findByText('先完成连接测试。')).toBeInTheDocument();
  });

  it('surfaces the last validation failure in the compact parse hint', async () => {
    readSettingsSnapshotMock.mockResolvedValue({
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
      sync: {},
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        enableStreaming: false,
        lastValidatedAt: '2026-04-17T10:00:00.000Z',
        lastValidation: createValidationResult({
          ok: false,
          readiness: 'red',
          message: 'validation failed',
          error: {
            code: 'unauthorized',
            retryable: false,
            message: '401 unauthorized',
          },
        }),
      },
    });
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    expect(await screen.findByText('最近一次连接测试失败，请修正后重试。')).toBeInTheDocument();
  });

  it('blocks parsing after the latest validation failure until the user revalidates', async () => {
    readSettingsSnapshotMock.mockResolvedValue({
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
      sync: {},
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        enableStreaming: false,
        lastValidatedAt: '2026-04-17T10:00:00.000Z',
        lastValidation: createValidationResult({
          ok: false,
          readiness: 'red',
          message: 'validation failed',
          error: {
            code: 'unauthorized',
            retryable: false,
            message: '401 unauthorized',
          },
        }),
      },
    });
    readStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await screen.findByText('最近一次连接测试失败，请修正后重试。');

    const input = screen.getByPlaceholderText(/例如：今天把统计页导出问题处理掉/);
    fireEvent.change(input, {
      target: {
        value: '把今天的内容拆成任务和总结',
      },
    });

    const parseButton = getMainParseActionButton();
    expect(parseButton).toBeDisabled();

    fireEvent.click(parseButton);
    expect(parseInputMock).not.toHaveBeenCalled();
  });

  it('refreshes the compact parse hint when the local API key version changes', async () => {
    readSettingsSnapshotMock.mockResolvedValue(
      createSettingsSnapshot({
        lastValidatedAt: '2026-04-17T10:00:00.000Z',
        lastValidation: createValidationResult({
          secretVersion: 1,
        }),
      }),
    );
    readStatusMock
      .mockResolvedValueOnce(createSecretStatus({
        secretVersion: 1,
      }))
      .mockResolvedValueOnce(createSecretStatus({
        secretVersion: 2,
      }));

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await waitForMainInputReady();

    window.dispatchEvent(new CustomEvent(aiSecretStatusChangedEventName));

    await waitFor(() => {
      expect(readStatusMock).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText('配置已变更，请重新测试连接。')).toBeInTheDocument();
  });

  it('persists the latest AI draft locally after a successful parse', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    parseInputMock.mockResolvedValue(
      createParseSuccessResult({
        tasks: [
          {
            title: '整理本周会议纪要',
            scene: 'study',
            isDailyPlan: false,
          },
        ],
      }),
    );

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await waitForMainInputReady();

    fireEvent.change(screen.getByPlaceholderText(/例如：今天把统计页导出问题处理掉/), {
      target: {
        value: '帮我整理本周会议纪要，并记得明天跟导师确认时间',
      },
    });
    fireEvent.click(getMainParseActionButton());

    await screen.findByText('整理本周会议纪要');

    await waitFor(() => {
      const savedDraftEnvelope = JSON.parse(
        localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY) ?? 'null',
      ) as Record<string, unknown> | null;
      const savedDraft = (
        savedDraftEnvelope?.scopes as Record<string, unknown> | undefined
      )?.[AI_ASSISTANT_ROOT_DRAFT_SCOPE] as Record<string, unknown> | null;

      expect(savedDraft).not.toBeNull();
      expect(savedDraftEnvelope).toMatchObject({
        version: 2,
        scopes: {
          [AI_ASSISTANT_ROOT_DRAFT_SCOPE]: expect.any(Object),
        },
      });
      expect(savedDraft).toMatchObject({
        input: '帮我整理本周会议纪要，并记得明天跟导师确认时间',
        parseResult: {
          parsed: {
            tasks: [
              expect.objectContaining({
                title: '整理本周会议纪要',
              }),
            ],
          },
        },
      });
    });
  });

  it('lets the user add a memory draft into the memory center as pending', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    parseInputMock.mockResolvedValue(
      createParseSuccessResult({
        memoryDrafts: [
          {
            kind: 'stable_constraint',
            title: 'No heavy work after 11pm',
            summary: 'Energy drops quickly after 23:00.',
            confidence: 0.82,
            riskLevel: 'low',
            sourceRefs: [
              {
                sourceType: 'journal',
                sourceId: '2026-04-18:lifeLog',
                label: '2026-04-18 life log',
              },
            ],
          },
        ],
      }),
    );

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await waitForMainInputReady();

    fireEvent.change(screen.getByPlaceholderText(/例如：今天把统计页导出问题处理掉/), {
      target: { value: 'Remember that I should not arrange heavy work after 11pm.' },
    });
    fireEvent.click(getMainParseActionButton());

    expect(await screen.findByText('No heavy work after 11pm')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '加入记忆中心' }));

    await waitFor(() => {
      expect(saveMemoryDraftAsPendingMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'No heavy work after 11pm',
          kind: 'stable_constraint',
        }),
      );
    });
    expect(await screen.findByText('记忆草稿已加入记忆中心。')).toBeInTheDocument();
  });

  it('shows existing memory cards in the memory center', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllMemoryCardsMock.mockResolvedValue([
      createMemoryCard(),
      createMemoryCard({
        id: 'memory-2',
        status: 'pending',
        title: 'Morning classes need buffer time',
        summary: 'Need at least 20 minutes before the first class.',
      }),
    ]);

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await screen.findByText('Morning classes need buffer time');

    expect(await screen.findByText('记忆中心')).toBeInTheDocument();
    expect(screen.getByText('Night planning works better')).toBeInTheDocument();
    expect(screen.getByText('Morning classes need buffer time')).toBeInTheDocument();
    expect(screen.getAllByText('已确认').length).toBeGreaterThan(0);
    expect(screen.getAllByText('待确认').length).toBeGreaterThan(0);
  });

  it('surfaces pending-memory reminders and rich metadata in the memory center', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllMemoryCardsMock.mockResolvedValue([
      createMemoryCard({
        id: 'memory-pending-1',
        status: 'pending',
        title: 'Morning classes need buffer time',
        summary: 'Need at least 20 minutes before the first class.',
        confidence: 0.73,
        riskLevel: 'medium',
        lastConfirmedAt: null,
        lastUsedAt: '2026-04-18T06:45:00.000Z',
        sourceRefs: [
          {
            sourceType: 'journal',
            sourceId: '2026-04-17:lifeLog',
            label: '2026-04-17 life log',
            date: '2026-04-17',
            excerpt: 'I almost missed the first class because there was no buffer time.',
          },
        ],
      }),
    ]);

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await screen.findByText('Morning classes need buffer time');

    expect(await screen.findByText('待确认记忆不会直接作为已确认事实使用')).toBeInTheDocument();
    expect(screen.getByText('中风险')).toBeInTheDocument();
    expect(screen.getByText('来源 1 条')).toBeInTheDocument();
    expect(screen.getByText('2026-04-17 life log')).toBeInTheDocument();
    expect(screen.getByText('最近用于回看 2026-04-18 06:45')).toBeInTheDocument();
    expect(screen.getByText('只看待确认')).toBeInTheDocument();
  });

  it('supports local recall using confirmed memories', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllMemoryCardsMock.mockResolvedValue([
      createMemoryCard(),
    ]);
    ((window as any).electronAPI.dbRead as ReturnType<typeof vi.fn>).mockResolvedValue({
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {
        '2026-04-17': {
          date: '2026-04-17',
          lifeLog: 'Night planning makes it easier to start light review tasks.',
          updatedAt: '2026-04-17T08:00:00.000Z',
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
      aiMemoryCards: [],
      settings: createSettingsSnapshot(),
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await screen.findByText('Night planning works better');
    expect(await screen.findByText('Night planning works better')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/例如：我上周是怎么安排课程复习的/), {
      target: { value: 'night planning' },
    });
    fireEvent.click(screen.getByRole('button', { name: '开始回看' }));

    expect(await screen.findByText('回看可信度')).toBeInTheDocument();
    expect(screen.getByText('高可信')).toBeInTheDocument();
    expect(screen.getByText('已确认记忆 + 历史记录')).toBeInTheDocument();
    expect(screen.getByText('已确认记忆 1 条')).toBeInTheDocument();
    expect(screen.getByText('历史记录 1 条')).toBeInTheDocument();
    expect(screen.getByText(/以下回答同时参考了已确认记忆与历史记录/)).toBeInTheDocument();
    expect(await screen.findByText('回看中的已确认记忆')).toBeInTheDocument();
    expect(screen.getAllByText(/历史记录摘要/).length).toBeGreaterThan(0);
    expect(screen.getByText('来源引用')).toBeInTheDocument();
    expect(screen.getAllByText('Night planning works better').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/After 21:00 prefer light review/).length).toBeGreaterThan(0);
  });

  it('lets the user edit a memory card from the memory center', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllMemoryCardsMock.mockResolvedValue([
      createMemoryCard(),
    ]);
    updateMemoryCardMock.mockResolvedValue(
      createMemoryCard({
        title: 'Heavy work should stop before 23:00',
        summary: 'Late heavy work consistently causes energy collapse.',
        updatedAt: '2026-04-18T10:00:00.000Z',
      }),
    );

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await screen.findByText('Night planning works better');
    expect(await screen.findByText('记忆中心')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '编辑记忆' }));
    fireEvent.change(screen.getByTestId('ai-memory-title-memory-1'), {
      target: { value: 'Heavy work should stop before 23:00' },
    });
    fireEvent.change(screen.getByTestId('ai-memory-summary-memory-1'), {
      target: { value: 'Late heavy work consistently causes energy collapse.' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存记忆' }));

    await waitFor(() => {
      expect(updateMemoryCardMock).toHaveBeenCalledWith(
        'memory-1',
        expect.objectContaining({
          title: 'Heavy work should stop before 23:00',
          summary: 'Late heavy work consistently causes energy collapse.',
        }),
      );
    });
    expect(await screen.findByText('记忆已更新。')).toBeInTheDocument();
    expect(screen.getByText('Heavy work should stop before 23:00')).toBeInTheDocument();
  });

  it('lets the user activate a pending memory card from the memory center', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllMemoryCardsMock.mockResolvedValue([
      createMemoryCard({
        id: 'memory-pending-1',
        status: 'pending',
        title: 'Morning classes need buffer time',
        summary: 'Need at least 20 minutes before the first class.',
        lastConfirmedAt: null,
      }),
    ]);
    activateMemoryCardMock.mockResolvedValue(
      createMemoryCard({
        id: 'memory-pending-1',
        status: 'active',
        title: 'Morning classes need buffer time',
        summary: 'Need at least 20 minutes before the first class.',
        lastConfirmedAt: '2026-04-18T11:00:00.000Z',
        updatedAt: '2026-04-18T11:00:00.000Z',
      }),
    );

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await screen.findByText('Morning classes need buffer time');

    fireEvent.click(screen.getByRole('button', { name: '确认为已记住' }));

    await waitFor(() => {
      expect(activateMemoryCardMock).toHaveBeenCalledWith('memory-pending-1');
    });
    expect(await screen.findByText('记忆已标记为已确认。')).toBeInTheDocument();
    expect(screen.getByText('确认于 2026-04-18 11:00')).toBeInTheDocument();
  });

  it('lets the user archive a memory card from the memory center', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllMemoryCardsMock.mockResolvedValue([
      createMemoryCard(),
    ]);
    archiveMemoryCardMock.mockResolvedValue(
      createMemoryCard({
        status: 'archived',
        updatedAt: '2026-04-18T12:00:00.000Z',
      }),
    );

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await screen.findByText('Night planning works better');

    fireEvent.click(screen.getByRole('button', { name: '归档' }));

    await waitFor(() => {
      expect(archiveMemoryCardMock).toHaveBeenCalledWith('memory-1');
    });
    expect(await screen.findByText('记忆已归档。')).toBeInTheDocument();
  });

  it('lets the user delete a memory card from the memory center', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllMemoryCardsMock.mockResolvedValue([
      createMemoryCard(),
    ]);
    deleteMemoryCardMock.mockResolvedValue(
      createMemoryCard({
        deletedAt: '2026-04-18T12:30:00.000Z',
        updatedAt: '2026-04-18T12:30:00.000Z',
      }),
    );

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await screen.findByText('Night planning works better');

    fireEvent.click(screen.getByRole('button', { name: '删除' }));

    await waitFor(() => {
      expect(deleteMemoryCardMock).toHaveBeenCalledWith('memory-1');
    });
    expect(await screen.findByText('记忆已删除。')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('Night planning works better')).not.toBeInTheDocument();
    });
  });

  it('marks matched memories as recently used after local recall', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllMemoryCardsMock.mockResolvedValue([
      createMemoryCard(),
    ]);
    touchMemoryCardUsageMock.mockResolvedValue(
      createMemoryCard({
        lastUsedAt: '2026-04-18T12:15:00.000Z',
        updatedAt: '2026-04-18T12:15:00.000Z',
      }),
    );
    ((window as any).electronAPI.dbRead as ReturnType<typeof vi.fn>).mockResolvedValue({
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {
        '2026-04-17': {
          date: '2026-04-17',
          lifeLog: 'Night planning makes it easier to start light review tasks.',
          updatedAt: '2026-04-17T08:00:00.000Z',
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
      aiMemoryCards: [],
      settings: createSettingsSnapshot(),
    });

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await screen.findByText('Night planning works better');
    expect(await screen.findByText('Night planning works better')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/例如：我上周是怎么安排课程复习的/), {
      target: { value: 'night planning' },
    });
    fireEvent.click(screen.getByRole('button', { name: '开始回看' }));

    expect(await screen.findByText('回看可信度')).toBeInTheDocument();
    await waitFor(() => {
      expect(touchMemoryCardUsageMock).toHaveBeenCalledWith('memory-1');
    });
    expect(screen.getByText('最近用于回看 2026-04-18 12:15')).toBeInTheDocument();
  });

  it('uses the diet-record entry activeDate for local recall instead of only using the newest health records', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    ((window as any).electronAPI.dbRead as ReturnType<typeof vi.fn>).mockResolvedValue({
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
      dietRecords: [
        {
          id: 'diet-target',
          date: '2026-04-10',
          time: '19:00',
          type: 'dinner',
          name: '番茄面',
          tags: [],
          createdAt: '2026-04-10T19:00:00.000Z',
          updatedAt: '2026-04-10T19:00:00.000Z',
          deletedAt: null,
        },
        ...Array.from({ length: 12 }, (_, index) => ({
          id: `diet-new-${index}`,
          date: `2026-04-${String(11 + index).padStart(2, '0')}`,
          time: '12:00',
          type: 'lunch' as const,
          name: `无关午餐 ${index}`,
          tags: [],
          createdAt: `2026-04-${String(11 + index).padStart(2, '0')}T12:00:00.000Z`,
          updatedAt: `2026-04-${String(11 + index).padStart(2, '0')}T12:00:00.000Z`,
          deletedAt: null,
        })),
      ],
      waterRecords: [],
      aiMemoryCards: [],
      settings: createSettingsSnapshot(),
    });

    render(
      <AIAssistantPage
        onOpenSettings={() => {}}
        entryContext={{
          requestId: 'entry-diet-recall-anchor-1',
          source: 'diet-record',
          currentPage: 'diet-record',
          sourceLabel: '饮食记录',
          description: '围绕饮食、饮水和近期健康线索补记或回看',
          initialIntent: 'recall',
          suggestedInput: '番茄面',
          contextSummary: '所选日期：2026-04-10；本次健康回看默认围绕这一天往前 7 天',
          activeDate: '2026-04-10',
        }}
      />,
    );

    await findMainParseActionButton();

    fireEvent.click(screen.getByRole('button', { name: '开始回看' }));

    expect(await screen.findByText('回看可信度')).toBeInTheDocument();
    expect(screen.getAllByText(/番茄面/).length).toBeGreaterThan(0);
    expect(screen.getByText('来源引用')).toBeInTheDocument();
  });

  it('offers to restore the last local AI draft and can bring it back into the page', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    localStorage.setItem(
      AI_ASSISTANT_DRAFT_STORAGE_KEY,
      JSON.stringify({
        savedAt: '2026-04-18T08:30:00.000Z',
        input: '昨天那段周回顾顺手也帮我整理一下',
        followUpInput: '',
        clarificationThread: {
          baseInput: '昨天那段周回顾顺手也帮我整理一下',
          followUps: [],
        },
        clarificationSelections: {
          'schedule-day': ['tomorrow'],
        },
        parseResult: createParseSuccessResult({
          clarifications: ['请先确认要安排在今天还是明天'],
          clarificationQuestions: [createClarificationQuestion()],
          weeklyReviewDraft: {
            contentAppend: '这周整体推进比较稳定。',
          },
        }),
      }),
    );

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await findMainParseActionButton();
    expect(
      screen.getByText('检测到最近一次未处理的 AI 解析草稿'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '恢复草稿' }));

    expect(
      screen.getByDisplayValue('昨天那段周回顾顺手也帮我整理一下'),
    ).toBeInTheDocument();
    expect(screen.getByText('这周整体推进比较稳定。')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '明天' })).toBeChecked();
  });

  it('lets the user discard the last local AI draft without restoring it', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    localStorage.setItem(
      AI_ASSISTANT_DRAFT_STORAGE_KEY,
      JSON.stringify({
        savedAt: '2026-04-18T08:30:00.000Z',
        input: '这条草稿不想要了',
        followUpInput: '',
        clarificationThread: {
          baseInput: '这条草稿不想要了',
          followUps: [],
        },
        clarificationSelections: {},
        parseResult: createParseSuccessResult({
          tasks: [
            {
              title: '旧草稿任务',
              scene: 'study',
              isDailyPlan: false,
            },
          ],
        }),
      }),
    );

    render(<AIAssistantPage onOpenSettings={() => {}} />);

    await findMainParseActionButton();
    expect(screen.getByText('检测到最近一次未处理的 AI 解析草稿')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '丢弃草稿' }));

    await waitFor(() => {
      expect(
        screen.queryByText('检测到最近一次未处理的 AI 解析草稿'),
      ).not.toBeInTheDocument();
    });
    expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();
    expect(screen.queryByText('旧草稿任务')).not.toBeInTheDocument();
  });

  it('does not offer recoverable drafts from a different scope', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    const otherScopeInput = 'other scope draft';

    writeScopedDraftForTest(
      buildDraftScopeKeyForTest({
        source: 'daily-summary',
        activeDate: '2026-04-18',
        sourceState: {
          activeDate: '2026-04-18',
        },
      }),
      {
        savedAt: '2026-04-18T08:30:00.000Z',
        input: otherScopeInput,
        followUpInput: '',
        clarificationThread: {
          baseInput: otherScopeInput,
          followUps: [],
        },
        clarificationSelections: {},
        parseResult: null,
      },
    );

    render(
      <AIAssistantPage
        onOpenSettings={() => {}}
        entryContext={{
          requestId: 'entry-other-scope-1',
          source: 'daily-summary',
          currentPage: 'daily-summary',
          sourceLabel: 'daily summary',
          description: 'scope isolation test',
          activeDate: '2026-04-19',
          sourceState: {
            activeDate: '2026-04-19',
          },
        }}
      />,
    );

    await findMainParseActionButton();

    expect(screen.queryByRole('button', { name: '恢复草稿' })).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(otherScopeInput)).not.toBeInTheDocument();
  });

  it('restores recall and coach state from the current scoped draft', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    writeScopedDraftForTest(
      buildDraftScopeKeyForTest({
        source: 'diet-record',
        activeDate: '2026-04-19',
        sourceState: {
          selectedDate: '2026-04-19',
        },
      }),
      {
        savedAt: '2026-04-19T08:30:00.000Z',
        input: '',
        followUpInput: '',
        clarificationThread: {
          baseInput: '',
          followUps: [],
        },
        clarificationSelections: {},
        parseResult: null,
        recallQuery: 'recall question',
        recallResult: {
          query: 'recall question',
          answer: 'recall answer',
          summary: {
            confidence: 'medium',
            confidenceLabel: 'medium',
            dominantSource: 'history-only',
            dominantSourceLabel: 'history',
            confirmedMemoryCount: 0,
            historyEvidenceCount: 1,
            citationCount: 1,
            rationale: 'history based',
            boundaryHint: 'boundary hint',
          },
          citations: [],
          matchedEvidence: [],
        },
        coachInput: 'coach question',
        coachResult: createCoachSuccessResult({
          summary: 'coach answer',
        }),
      },
    );

    render(
      <AIAssistantPage
        onOpenSettings={() => {}}
        entryContext={{
          requestId: 'entry-restore-extra-tabs-1',
          source: 'diet-record',
          currentPage: 'diet-record',
          sourceLabel: 'diet record',
          description: 'restore scoped draft',
          activeDate: '2026-04-19',
          sourceState: {
            selectedDate: '2026-04-19',
          },
        }}
      />,
    );

    await findMainParseActionButton();
    fireEvent.click(screen.getByRole('button', { name: '恢复草稿' }));

    expect(screen.getByDisplayValue('recall question')).toBeInTheDocument();
    expect(screen.getByText('recall answer')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText('学业陪跑输入')).toHaveValue('coach question');
    });
    expect(await screen.findByText('coach answer')).toBeInTheDocument();
  });

  it('keeps the in-progress draft in its original scope when entry context changes', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    const originalContext = {
      requestId: 'entry-scope-switch-1',
      source: 'daily-summary' as const,
      currentPage: 'daily-summary' as const,
      sourceLabel: 'daily summary',
      description: 'original scope',
      activeDate: '2026-04-18',
      sourceState: {
        activeDate: '2026-04-18',
      },
    };
    const nextContext = {
      requestId: 'entry-scope-switch-2',
      source: 'daily-summary' as const,
      currentPage: 'daily-summary' as const,
      sourceLabel: 'daily summary',
      description: 'next scope',
      activeDate: '2026-04-19',
      sourceState: {
        activeDate: '2026-04-19',
      },
    };
    const { rerender } = render(
      <AIAssistantPage onOpenSettings={() => {}} entryContext={originalContext} />,
    );

    await findMainParseActionButton();
    fireEvent.change(screen.getByPlaceholderText(/今天把统计页导出问题处理掉/), {
      target: {
        value: 'draft owned by original scope',
      },
    });

    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY) ?? 'null');
      expect(saved.scopes[buildDraftScopeKeyForTest(originalContext)].input).toBe('draft owned by original scope');
    });

    rerender(<AIAssistantPage onOpenSettings={() => {}} entryContext={nextContext} />);

    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY) ?? 'null');
      expect(saved.scopes[buildDraftScopeKeyForTest(originalContext)].input).toBe('draft owned by original scope');
      expect(saved.scopes[buildDraftScopeKeyForTest(nextContext)]).toBeUndefined();
    });
  });

  it('keeps parse actions bound to the original working context after a new entry arrives mid-draft', async () => {
    readStatusMock.mockResolvedValue(createSecretStatus());
    parseInputMock.mockResolvedValue(createParseSuccessResult());
    const originalContext = {
      requestId: 'entry-working-context-1',
      source: 'daily-summary' as const,
      currentPage: 'daily-summary' as const,
      sourceLabel: 'original source',
      description: 'original scope',
      contextSummary: 'original summary',
      activeDate: '2026-04-18',
      sourceState: {
        activeDate: '2026-04-18',
      },
    };
    const nextContext = {
      requestId: 'entry-working-context-2',
      source: 'daily-summary' as const,
      currentPage: 'daily-summary' as const,
      sourceLabel: 'next source',
      description: 'next scope',
      contextSummary: 'next summary',
      activeDate: '2026-04-19',
      sourceState: {
        activeDate: '2026-04-19',
      },
    };
    const { rerender } = render(
      <AIAssistantPage onOpenSettings={() => {}} entryContext={originalContext} />,
    );

    await findMainParseActionButton();

    fireEvent.change(screen.getByPlaceholderText(/今天把统计页导出问题处理掉/), {
      target: {
        value: 'keep the original working context',
      },
    });
    await waitFor(() => {
      expect(
        screen.getByPlaceholderText(/今天把统计页导出问题处理掉/),
      ).toHaveValue('keep the original working context');
    });

    rerender(<AIAssistantPage onOpenSettings={() => {}} entryContext={nextContext} />);

    expect(screen.getByText('original summary')).toBeInTheDocument();
    expect(screen.queryByText('next summary')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.getByPlaceholderText(/今天把统计页导出问题处理掉/),
      ).toHaveValue('keep the original working context');
      expect(getMainParseActionButton()).not.toBeDisabled();
    });

    fireEvent.click(getMainParseActionButton());

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
        input: 'keep the original working context',
        context: expect.objectContaining({
          currentDate: '2026-04-18',
          activeDate: '2026-04-18',
          currentPage: 'daily-summary',
          sourceLabel: 'original source',
          sourceIntent: 'original scope',
          contextSummary: 'original summary',
        }),
      }));
    });
  });

});
