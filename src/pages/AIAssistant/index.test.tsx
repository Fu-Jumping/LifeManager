import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIConnectionValidationResult } from '../../shared/ai/providerTypes';
import AIAssistantPage from './index';

const {
  readSettingsSnapshotMock,
  readStatusMock,
  readAllTasksMock,
  readAllJournalsMock,
  readAllWeeklyReviewsMock,
  parseInputMock,
  runCoachMock,
  updateTaskFieldsMock,
  upsertJournalEntryMock,
  saveWeeklyReviewMock,
  softDeleteWeeklyReviewMock,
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
  readAllJournalsMock: vi.fn(async () => ({})),
  readAllWeeklyReviewsMock: vi.fn(async () => []),
  parseInputMock: vi.fn(),
  runCoachMock: vi.fn(),
  updateTaskFieldsMock: vi.fn(async () => ({ changed: true, task: undefined, tasks: [] })),
  upsertJournalEntryMock: vi.fn(async () => ({ success: true, journals: {} })),
  saveWeeklyReviewMock: vi.fn(async () => ({ review: { id: 'review-1' }, reviews: [], created: false })),
  softDeleteWeeklyReviewMock: vi.fn(async () => ({ changed: true })),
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

vi.mock('../../commands/tasks', () => ({
  updateTaskFields: updateTaskFieldsMock,
}));

vi.mock('../../commands/journals', () => ({
  upsertJournalEntry: upsertJournalEntryMock,
}));

vi.mock('../../commands/weeklyReviews', () => ({
  saveWeeklyReview: saveWeeklyReviewMock,
  softDeleteWeeklyReview: softDeleteWeeklyReviewMock,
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
      detail: 'verified structured output probe',
    },
    toolCalling: {
      available: true,
      level: 'verified',
      detail: 'verified tool-calling probe',
    },
    streaming: {
      available: true,
      level: 'verified',
      detail: 'verified streaming probe',
    },
    multiTurn: {
      available: true,
      level: 'preset',
      detail: 'preset capability display only',
    },
    chineseStable: {
      available: true,
      level: 'verified',
      detail: 'verified chinese output probe',
    },
  },
  testedAt: '2026-04-17T10:00:00.000Z',
  latencyMs: 120,
  message: 'validated',
  error: null,
  secretVersion: 1,
  ...overrides,
});

const createSettingsSnapshot = (aiOverrides: Record<string, unknown> = {}) => ({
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

const createSecretStatus = () => ({
  hasKey: true,
  storageMode: 'safe-storage' as const,
  canPersist: true,
  secretVersion: 1,
});

const createParseSuccessResult = (parsedOverrides: Record<string, unknown> = {}) => ({
  ok: true as const,
  providerPreset: 'openai' as const,
  providerKind: 'openai-compatible' as const,
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-4.1-mini',
  surface: 'responses' as const,
  readiness: 'green' as const,
  parsedAt: '2026-04-18T08:30:00.000Z',
  latencyMs: 120,
  message: 'parse-complete',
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

const renderPage = (props: Record<string, unknown> = {}) => render(
  <AIAssistantPage
    onOpenSettings={() => {}}
    {...props}
  />,
);

describe('AIAssistantPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot());
    readStatusMock.mockResolvedValue(createSecretStatus());
    readAllTasksMock.mockResolvedValue([]);
    readAllJournalsMock.mockResolvedValue({});
    readAllWeeklyReviewsMock.mockResolvedValue([]);
    readAllMemoryCardsMock.mockResolvedValue([]);
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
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

  it('hides the entry banner and legacy workbench panels', async () => {
    renderPage({
      surfaceMode: 'workbench',
      entryContext: {
        requestId: 'entry-1',
        source: 'calendar',
        currentPage: 'calendar',
        sourceLabel: '周历面板',
        description: 'workbench context',
      },
    });

    expect(await screen.findByRole('heading', { name: 'AI 助手' })).toBeInTheDocument();
    await findMainParseActionButton();

    expect(screen.queryByTestId('ai-entry-context-banner')).not.toBeInTheDocument();
    expect(screen.queryByText('学业陪跑')).not.toBeInTheDocument();
    expect(screen.queryByText('记忆中心')).not.toBeInTheDocument();
    expect(screen.queryByText('回看')).not.toBeInTheDocument();
  });

  it('keeps the parse-to-candidate main flow working in the workbench', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: 'Candidate task',
          scene: 'study',
          isDailyPlan: false,
        },
      ],
    }));

    renderPage({ surfaceMode: 'workbench' });

    const input = (await screen.findAllByRole('textbox'))[0];
    const parseButton = await findMainParseActionButton();

    fireEvent.change(input, {
      target: {
        value: 'turn this note into a task',
      },
    });
    fireEvent.click(parseButton);

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
        input: 'turn this note into a task',
      }));
    });
    expect(await screen.findByText('Candidate task')).toBeInTheDocument();
  });

  it('auto-executes low-risk drawer actions and shows undo affordance', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      dailySummaryDraft: {
        appendText: 'Auto summary line',
      },
    }));

    renderPage({ surfaceMode: 'drawer' });

    const input = (await screen.findAllByRole('textbox'))[0];
    const parseButton = await findMainParseActionButton();

    fireEvent.change(input, {
      target: {
        value: 'append this to today summary',
      },
    });
    fireEvent.click(parseButton);

    await waitFor(() => {
      expect(appendDailySummaryDraftMock).toHaveBeenCalled();
    });
    expect(await screen.findByRole('button', { name: '立即撤销' })).toBeInTheDocument();
  });
});
