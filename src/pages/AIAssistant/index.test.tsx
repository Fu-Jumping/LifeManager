import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import type { AIConnectionValidationResult } from '../../shared/ai/providerTypes';
import { AI_ASSISTANT_DRAFT_STORAGE_KEY } from '../../services/aiAssistantDraftStorage';
import * as globalToast from '../../services/globalToast';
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
  confirmProjectProgressCandidateMock,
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
  confirmProjectProgressCandidateMock: vi.fn(async () => ({ changed: true, tasks: [], reopened: false })),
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
  confirmProjectProgressCandidate: confirmProjectProgressCandidateMock,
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
      return button as HTMLButtonElement;
    }
  }

  return screen.findByRole('button', {
    name: (_name, element) => element?.tagName === 'BUTTON'
      && MAIN_PARSE_ACTION_LABELS.includes(element.textContent?.trim() ?? ''),
  });
};

const flushReactWork = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

const clickWithAct = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });
};

const changeWithAct = async (element: HTMLElement, value: unknown) => {
  await act(async () => {
    fireEvent.change(element, {
      target: value,
    });
    await Promise.resolve();
  });
};

const submitMainParseInput = async (
  input: HTMLElement,
  parseButton: HTMLButtonElement,
  value: string,
) => {
  await changeWithAct(input, { value });

  await waitFor(() => {
    expect(parseButton).not.toBeDisabled();
  });

  await clickWithAct(parseButton);
  await waitFor(() => {
    expect(parseButton).not.toBeDisabled();
  });
  await flushReactWork();
};

const renderPage = (props: Record<string, unknown> = {}) => render(
  <AntdApp>
    <AIAssistantPage
      onOpenSettings={() => {}}
      {...props}
    />
  </AntdApp>,
);

const getNestedInput = (container: HTMLElement): HTMLInputElement => {
  if (container.tagName === 'INPUT') {
    return container as HTMLInputElement;
  }

  const input = container.querySelector('input');
  if (!input) {
    throw new Error('Expected nested input element');
  }
  return input as HTMLInputElement;
};

const getSelectTrigger = (container: HTMLElement): HTMLElement =>
  (container.querySelector('.ant-select-selector') as HTMLElement | null) ?? container;

const createStoredDraftSnapshot = (overrides: Record<string, unknown> = {}) => ({
  savedAt: '2026-05-08T09:00:00.000Z',
  input: 'saved draft input',
  followUpInput: '',
  clarificationThread: {
    baseInput: 'saved draft input',
    followUps: [],
  },
  clarificationSelections: {},
  parseResult: createParseSuccessResult({
    tasks: [
      {
        title: 'Saved candidate',
        isDailyPlan: false,
      },
    ],
  }),
  recallQuery: '',
  recallResult: null,
  coachInput: '',
  coachResult: null,
  ...overrides,
});

const parseIntoWorkbench = async (
  parsedOverrides: Record<string, unknown>,
  props: Record<string, unknown> = {},
) => {
  parseInputMock.mockResolvedValue(createParseSuccessResult(parsedOverrides));
  renderPage(props);

  const input = (await screen.findAllByRole('textbox'))[0];
  const parseButton = await findMainParseActionButton();

  await submitMainParseInput(input, parseButton as HTMLButtonElement, 'parse this input');

  await waitFor(() => {
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      input: 'parse this input',
    }));
  });
};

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

  it('uses a global toast instead of an inline success alert after confirming a task candidate', async () => {
    const showGlobalToastSpy = vi.spyOn(globalToast, 'showGlobalToast').mockImplementation(() => {});
    confirmTaskCandidateMock.mockResolvedValue({ tasks: [] });

    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: 'Candidate task',
          isDailyPlan: false,
        },
      ],
    }));

    const { container } = renderPage({ surfaceMode: 'workbench' });

    const input = (await screen.findAllByRole('textbox'))[0];
    const parseButton = await findMainParseActionButton();

    await submitMainParseInput(input, parseButton as HTMLButtonElement, 'turn this note into a task');

    expect(await screen.findByText('Candidate task')).toBeInTheDocument();

    await clickWithAct(screen.getByRole('button', { name: '创建任务' }));

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(showGlobalToastSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'success',
          content: '任务候选已写入任务管理',
          duration: 1.5,
        }),
      );
    });

    expect(container.querySelectorAll('.ant-alert')).toHaveLength(0);
  });

  it('restores a saved draft through the explicit button without showing the legacy draft alert card', async () => {
    localStorage.setItem(
      AI_ASSISTANT_DRAFT_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        scopes: {
          'source:ai-assistant': createStoredDraftSnapshot(),
        },
      }),
    );

    renderPage({ surfaceMode: 'workbench' });

    expect(screen.queryByText('检测到最近一次未处理的 AI 解析草稿')).not.toBeInTheDocument();

    const restoreButton = await screen.findByRole('button', { name: '恢复上次草稿' });
    await clickWithAct(restoreButton);

    const input = (await screen.findAllByRole('textbox'))[0] as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('saved draft input');
    });
    expect(await screen.findByText('Saved candidate')).toBeInTheDocument();
  });

  it('clears the current parse workspace and still allows restoring the last saved draft', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: 'Candidate task',
          isDailyPlan: false,
        },
      ],
    }));

    renderPage({ surfaceMode: 'workbench' });

    const input = (await screen.findAllByRole('textbox'))[0] as HTMLTextAreaElement;
    const parseButton = await findMainParseActionButton();

    await submitMainParseInput(input, parseButton as HTMLButtonElement, 'turn this note into a task');

    expect(await screen.findByText('Candidate task')).toBeInTheDocument();
    await waitFor(() => {
      expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).not.toBeNull();
    });

    await clickWithAct(screen.getByRole('button', { name: '删除' }));

    await waitFor(() => {
      expect(input.value).toBe('');
      expect(screen.queryByText('Candidate task')).not.toBeInTheDocument();
    });
    expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).not.toBeNull();

    await clickWithAct(screen.getByRole('button', { name: '恢复上次草稿' }));

    await waitFor(() => {
      expect(input.value).toBe('turn this note into a task');
    });
    expect(await screen.findByText('Candidate task')).toBeInTheDocument();
  });

  it('retries the last failed parse from the main input area', async () => {
    parseInputMock
      .mockRejectedValueOnce(new Error('Provider returned invalid JSON content'))
      .mockResolvedValueOnce(createParseSuccessResult({
        tasks: [
          {
            title: 'Retried task',
            isDailyPlan: false,
          },
        ],
      }));

    renderPage({ surfaceMode: 'workbench' });

    const input = (await screen.findAllByRole('textbox'))[0];
    const parseButton = await findMainParseActionButton();

    await submitMainParseInput(input, parseButton as HTMLButtonElement, 'retry this parse');

    expect(await screen.findByText('Provider returned invalid JSON content')).toBeInTheDocument();

    await clickWithAct(screen.getByRole('button', { name: '重试' }));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          input: 'retry this parse',
        }),
      );
    });
    expect(await screen.findByText('Retried task')).toBeInTheDocument();
  });

  it('retries the last failed clarification parse with the previous follow-up context', async () => {
    parseInputMock
      .mockResolvedValueOnce(createParseSuccessResult({
        clarifications: ['请补充这件事的安排时间'],
      }))
      .mockRejectedValueOnce(new Error('Provider returned invalid JSON content'))
      .mockResolvedValueOnce(createParseSuccessResult({
        tasks: [
          {
            title: 'Clarified task',
            isDailyPlan: true,
          },
        ],
      }));

    renderPage({ surfaceMode: 'workbench' });

    const input = (await screen.findAllByRole('textbox'))[0];
    const parseButton = await findMainParseActionButton();

    await submitMainParseInput(input, parseButton as HTMLButtonElement, '帮我安排联系导师');

    expect(await screen.findByText('AI 还需要你补充的信息')).toBeInTheDocument();

    await changeWithAct(screen.getByTestId('ai-follow-up-input'), { value: '明天下午三点' });
    await clickWithAct(screen.getByRole('button', { name: '带着补充重新解析' }));

    expect(await screen.findByText('Provider returned invalid JSON content')).toBeInTheDocument();

    await clickWithAct(screen.getByRole('button', { name: '重试' }));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          input: expect.stringContaining('帮我安排联系导师'),
        }),
      );
    });
    expect(parseInputMock).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        input: expect.stringContaining('补充信息（回答上一轮追问）'),
      }),
    );
    expect(parseInputMock).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        input: expect.stringContaining('明天下午三点'),
      }),
    );
    expect(await screen.findByText('Clarified task')).toBeInTheDocument();
  });

  it('shows task date tags as today, tomorrow, or an explicit date based on the active anchor date', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: 'Today task',
          isDailyPlan: false,
        },
        {
          title: 'Tomorrow task',
          isDailyPlan: true,
        },
        {
          title: 'Future task',
          isDailyPlan: false,
          planDate: '2026-05-12',
        },
      ],
    }));

    const { container } = renderPage({
      surfaceMode: 'workbench',
      entryContext: {
        requestId: 'date-label-1',
        source: 'daily-summary',
        currentPage: 'daily-summary',
        sourceLabel: '每日总结',
        description: 'date label context',
        activeDate: '2026-05-10',
        sourceState: {
          activeDate: '2026-05-10',
        },
      },
    });

    const input = (await screen.findAllByRole('textbox'))[0];
    const parseButton = await findMainParseActionButton();

    await submitMainParseInput(input, parseButton as HTMLButtonElement, 'show date labels');

    expect(await screen.findByText('Today task')).toBeInTheDocument();

    const tagTexts = Array.from(container.querySelectorAll('.ant-tag'))
      .map((tag) => tag.textContent?.trim())
      .filter((text): text is string => Boolean(text));

    expect(tagTexts).toContain('今天');
    expect(tagTexts).toContain('明天');
    expect(tagTexts).toContain('2026-05-12');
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

    await submitMainParseInput(input, parseButton as HTMLButtonElement, 'turn this note into a task');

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

    await submitMainParseInput(input, parseButton as HTMLButtonElement, 'append this to today summary');

    await waitFor(() => {
      expect(appendDailySummaryDraftMock).toHaveBeenCalled();
    });
    expect(await screen.findByRole('button', { name: '立即撤销' })).toBeInTheDocument();
  });

  it('does not persist a recoverable draft when the page only contains the entry seed input', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    renderPage({
      surfaceMode: 'workbench',
      entryContext: {
        requestId: 'entry-seed-1',
        source: 'daily-summary',
        currentPage: 'daily-summary',
        sourceLabel: '每日总结',
        description: 'seeded parse entry',
        initialIntent: 'parse',
        suggestedInput: '请帮我整理今天的内容\n\n',
        activeDate: '2026-05-07',
        sourceState: {
          activeDate: '2026-05-07',
        },
      },
    });

    const input = (await screen.findAllByRole('textbox'))[0] as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('请帮我整理今天的内容\n\n');
    });

    expect(setItemSpy).not.toHaveBeenCalledWith(
      AI_ASSISTANT_DRAFT_STORAGE_KEY,
      expect.any(String),
    );
    expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();
  });

  it('still persists a recoverable draft after the user edits the seeded input', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    renderPage({
      surfaceMode: 'workbench',
      entryContext: {
        requestId: 'entry-seed-2',
        source: 'daily-summary',
        currentPage: 'daily-summary',
        sourceLabel: '每日总结',
        description: 'seeded parse entry',
        initialIntent: 'parse',
        suggestedInput: '请帮我整理今天的内容\n\n',
        activeDate: '2026-05-07',
        sourceState: {
          activeDate: '2026-05-07',
        },
      },
    });

    const input = (await screen.findAllByRole('textbox'))[0] as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('请帮我整理今天的内容\n\n');
    });

    await changeWithAct(input, {
      value: '请帮我整理今天的内容\n\n另外补一句新的总结',
    });

    await waitFor(() => {
      expect(setItemSpy).toHaveBeenCalledWith(
        AI_ASSISTANT_DRAFT_STORAGE_KEY,
        expect.any(String),
      );
    });
  });

  it('does not persist a recoverable draft when recall entry only contains the entry seed query', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    renderPage({
      surfaceMode: 'workbench',
      entryContext: {
        requestId: 'entry-seed-recall-1',
        source: 'calendar',
        currentPage: 'calendar',
        sourceLabel: '周历面板',
        description: 'seeded recall entry',
        initialIntent: 'recall',
        suggestedInput: '我上周是怎么安排复习的？\n\n',
        activeDate: '2026-05-07',
        sourceState: {
          viewedDate: '2026-05-07',
        },
      },
    });

    await waitFor(() => {
      expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();
    });

    expect(setItemSpy).not.toHaveBeenCalledWith(
      AI_ASSISTANT_DRAFT_STORAGE_KEY,
      expect.any(String),
    );
    expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();
  });

  it('does not persist a recoverable draft when coach entry only contains the entry seed input', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    renderPage({
      surfaceMode: 'workbench',
      entryContext: {
        requestId: 'entry-seed-coach-1',
        source: 'weekly-review',
        currentPage: 'weekly-review',
        sourceLabel: '周回顾',
        description: 'seeded coach entry',
        initialIntent: 'coach',
        suggestedInput: '请围绕下周课程和任务，帮我排一下推进顺序。\n\n',
        activeDate: '2026-05-07',
        sourceState: {
          weekStartDate: '2026-05-04',
        },
      },
    });

    await waitFor(() => {
      expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();
    });

    expect(setItemSpy).not.toHaveBeenCalledWith(
      AI_ASSISTANT_DRAFT_STORAGE_KEY,
      expect.any(String),
    );
    expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();
  });

  it('renders the two main workbench cards without fixed full-height inline styles', async () => {
    renderPage({ surfaceMode: 'workbench' });

    const input = (await screen.findAllByRole('textbox'))[0];
    const parseButton = await findMainParseActionButton();
    const cards = Array.from(document.querySelectorAll('.ant-card'));
    const inputCard = input.closest('.ant-card');
    const candidateCard = cards.find((card) => card !== inputCard);
    const inputCol = inputCard?.closest('.ant-col');
    const candidateCol = candidateCard?.closest('.ant-col');

    expect(inputCard).not.toBeNull();
    expect(candidateCard).toBeTruthy();
    expect(inputCard).toContainElement(parseButton);
    expect(inputCol?.getAttribute('style') ?? '').not.toContain('display: flex');
    expect(candidateCol?.getAttribute('style') ?? '').not.toContain('display: flex');
    expect(inputCard?.getAttribute('style') ?? '').not.toContain('height: 100%');
    expect(
      inputCard?.querySelector('.ant-card-body')?.getAttribute('style') ?? '',
    ).not.toContain('height: 100%');
    expect(candidateCard?.getAttribute('style') ?? '').not.toContain('height: 100%');
    expect(
      candidateCard?.querySelector('.ant-card-body')?.getAttribute('style') ?? '',
    ).not.toContain('height: 100%');
  });

  it('passes edited task candidate timing and color fields to task confirmation', async () => {
    confirmTaskCandidateMock.mockResolvedValue({ tasks: [] });

    await parseIntoWorkbench({
      tasks: [
        {
          title: 'Candidate task',
          isDailyPlan: false,
        },
      ],
    });

    expect(await screen.findByText('Candidate task')).toBeInTheDocument();

    await clickWithAct(screen.getByTestId('ai-task-toggle-edit-0'));
    await changeWithAct(screen.getByTestId('ai-task-start-time-0'), { value: '09:30' });
    await changeWithAct(screen.getByTestId('ai-task-end-time-0'), { value: '11:00' });
    await changeWithAct(screen.getByTestId('ai-task-color-0'), { value: '#52c41a' });
    await clickWithAct(screen.getByRole('button', { name: '创建任务' }));

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Candidate task',
          startTime: '09:30',
          endTime: '11:00',
          color: '#52c41a',
        }),
        expect.any(Object),
      );
    });
  });

  it('keeps the workbench layout stable after confirming a task candidate', async () => {
    confirmTaskCandidateMock.mockResolvedValue({ tasks: [] });

    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: 'Candidate task',
          isDailyPlan: false,
        },
      ],
    }));

    const { container } = renderPage({ surfaceMode: 'workbench' });

    const input = (await screen.findAllByRole('textbox'))[0];
    const parseButton = await findMainParseActionButton();

    await submitMainParseInput(input, parseButton as HTMLButtonElement, 'turn this note into a task');

    expect(await screen.findByText('Candidate task')).toBeInTheDocument();
    const mainRow = container.querySelector('.ant-row');

    expect(mainRow).not.toBeNull();
    expect(container.querySelectorAll('.ant-alert')).toHaveLength(0);

    await clickWithAct(screen.getByRole('button', { name: '创建任务' }));

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.queryByText('Candidate task')).not.toBeInTheDocument();
    });

    expect(container.querySelector('.ant-row')).toBe(mainRow);
    expect(container.querySelectorAll('.ant-alert')).toHaveLength(0);
  });

  it('keeps the parse input interactive while confirming a task candidate', async () => {
    let resolveConfirmation: ((value: { tasks: [] }) => void) | undefined;
    confirmTaskCandidateMock.mockImplementation(
      () => new Promise((resolve) => {
        resolveConfirmation = resolve as typeof resolveConfirmation;
      }),
    );

    await parseIntoWorkbench({
      tasks: [
        {
          title: 'Candidate task',
          isDailyPlan: false,
        },
      ],
    });

    expect(await screen.findByText('Candidate task')).toBeInTheDocument();

    const input = (await screen.findAllByRole('textbox'))[0] as HTMLTextAreaElement;
    const parseButton = await findMainParseActionButton();
    const createButton = screen.getByRole('button', { name: '创建任务' });

    expect(input).not.toBeDisabled();
    expect(parseButton).not.toBeDisabled();

    await clickWithAct(createButton);

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalled();
      expect(createButton).toBeDisabled();
    });

    expect(input).not.toBeDisabled();
    expect(parseButton).not.toBeDisabled();

    resolveConfirmation?.({ tasks: [] });

    await waitFor(() => {
      expect(screen.queryByText('Candidate task')).not.toBeInTheDocument();
    });
  });

  it('passes edited task update timing and color fields to task update confirmation', async () => {
    readAllTasksMock.mockResolvedValue([
      {
        id: 'task-1',
        title: 'Existing task',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-18T08:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
      },
    ]);
    confirmTaskUpdateCandidateMock.mockResolvedValue({ tasks: [] });

    await parseIntoWorkbench({
      taskUpdates: [
        {
          targetHint: 'existing task',
          selectedTaskId: 'task-1',
        },
      ],
    });

    expect(await screen.findByText(/线索: existing task/)).toBeInTheDocument();

    await clickWithAct(screen.getByTestId('ai-task-update-toggle-edit-0'));
    await changeWithAct(screen.getByTestId('ai-task-update-start-time-0'), { value: '14:00' });
    await changeWithAct(screen.getByTestId('ai-task-update-end-time-0'), { value: '15:15' });
    await changeWithAct(screen.getByTestId('ai-task-update-color-0'), { value: '#1677ff' });
    await clickWithAct(screen.getByRole('button', { name: '应用到已有任务' }));

    await waitFor(() => {
      expect(confirmTaskUpdateCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          targetHint: 'existing task',
          selectedTaskId: 'task-1',
          startTime: '14:00',
          endTime: '15:15',
          color: '#1677ff',
        }),
        expect.any(Object),
      );
    });
  });

  it('shows non-empty default task metadata and passes it when confirming an unedited AI task candidate', async () => {
    confirmTaskCandidateMock.mockResolvedValue({ tasks: [] });

    await parseIntoWorkbench({
      tasks: [
        {
          title: '把百合和几盆花种过去',
          isDailyPlan: false,
        },
      ],
    });

    expect(await screen.findByText('把百合和几盆花种过去')).toBeInTheDocument();
    expect(screen.getByText('待办')).toBeInTheDocument();
    expect(screen.getByText('重要不紧急')).toBeInTheDocument();
    expect(screen.queryByText(/颜色\s+#/)).not.toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: /创建任务/ }));

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '把百合和几盆花种过去',
          scene: expect.any(String),
          color: expect.any(String),
          status: 'todo',
          quadrant: 'q2',
        }),
        expect.any(Object),
      );
    });
  });

  it('passes edited numeric project progress candidates through the confirmation boundary', async () => {
    await parseIntoWorkbench({
      projectProgressCandidates: [
        {
          targetHint: 'graduation project',
          selectedTaskId: 'task-progress-1',
          mode: 'delta',
          value: 2,
          note: 'wrapped another chapter',
        },
      ],
    });

    expect(await screen.findByText('项目进度候选')).toBeInTheDocument();

    await clickWithAct(screen.getByTestId('ai-project-progress-toggle-edit-0'));
    await changeWithAct(getNestedInput(screen.getByTestId('ai-project-progress-value-0')), { value: '3' });
    await changeWithAct(screen.getByTestId('ai-project-progress-note-0'), {
      value: 'wrapped another chapter and fixed tests',
    });
    await clickWithAct(screen.getByRole('button', { name: '确认项目进度' }));

    await waitFor(() => {
      expect(confirmProjectProgressCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          targetHint: 'graduation project',
          selectedTaskId: 'task-progress-1',
          mode: 'delta',
          value: 3,
          note: 'wrapped another chapter and fixed tests',
        }),
        expect.any(Object),
      );
    });
  });

  it('passes project pause candidates through the confirmation boundary', async () => {
    await parseIntoWorkbench({
      projectProgressCandidates: [
        {
          targetHint: 'sync beta',
          selectedTaskId: 'task-progress-2',
          mode: 'pause',
        },
      ],
    });

    expect(await screen.findByText('项目进度候选')).toBeInTheDocument();

    await clickWithAct(screen.getByRole('button', { name: '确认项目进度' }));

    await waitFor(() => {
      expect(confirmProjectProgressCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          targetHint: 'sync beta',
          selectedTaskId: 'task-progress-2',
          mode: 'pause',
        }),
        expect.any(Object),
      );
    });
  });

  it('passes edited sleep quality and tags to sleep confirmation', async () => {
    await parseIntoWorkbench({
      sleepCandidate: {
        date: '2026-04-18',
        bedtime: '23:30',
        wakeTime: '07:30',
      },
    });

    expect(await screen.findByText('睡眠候选')).toBeInTheDocument();

    await clickWithAct(screen.getByTestId('ai-sleep-toggle-edit'));
    await changeWithAct(getNestedInput(screen.getByTestId('ai-sleep-quality-edit')), { value: '5' });
    await changeWithAct(screen.getByTestId('ai-sleep-tags-edit'), { value: 'reading, meditation' });
    await clickWithAct(screen.getByRole('button', { name: '记录睡眠' }));

    await waitFor(() => {
      expect(confirmSleepCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          date: '2026-04-18',
          bedtime: '23:30',
          wakeTime: '07:30',
          quality: 5,
          tags: ['reading', 'meditation'],
        }),
        expect.any(Object),
      );
    });
  });

  it('shows daily summary library visibility and passes edited diet metadata fields to confirmation', async () => {
    await parseIntoWorkbench({
      dailySummaryDraft: {
        appendText: 'Summary line',
        showInLibrary: false,
      },
      dietCandidates: [
        {
          date: '2026-04-18',
          time: '12:00',
          mealType: 'lunch',
          name: 'Chicken salad',
        },
      ],
    });

    expect(await screen.findByText('今日总结草稿（不展示到日记库）')).toBeInTheDocument();

    await clickWithAct(screen.getByTestId('ai-diet-toggle-edit-0'));
    fireEvent.mouseDown(getSelectTrigger(screen.getByTestId('ai-diet-tags-0')));
    fireEvent.click(await screen.findByText('健康'));
    await changeWithAct(getNestedInput(screen.getByTestId('ai-diet-cost-0')), { value: '25.5' });
    fireEvent.mouseDown(getSelectTrigger(screen.getByTestId('ai-diet-feeling-0')));
    fireEvent.click(await screen.findByText('正好'));
    fireEvent.mouseDown(getSelectTrigger(screen.getByTestId('ai-diet-icons-0')));
    fireEvent.click(await screen.findByText('蔬菜/根茎'));
    await clickWithAct(screen.getByRole('button', { name: '记录饮食' }));

    expect(screen.queryByTestId('ai-diet-health-score-0')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(confirmDietCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          date: '2026-04-18',
          time: '12:00',
          mealType: 'lunch',
          name: 'Chicken salad',
          icons: ['FaLeaf'],
          tags: ['healthy'],
          feeling: 'perfect',
          cost: 25.5,
        }),
        expect.any(Object),
      );
    });
  });

  it('passes visibility-only daily summary confirmation through the command boundary', async () => {
    await parseIntoWorkbench({
      dailySummaryDraft: {
        appendText: '',
        showInLibrary: false,
      },
    });

    await screen.findByText('今日总结草稿（不展示到日记库）');

    const confirmButton = document
      .querySelector('.ant-card-bordered.ant-card-small')
      ?.querySelector('button.ant-btn-primary') as HTMLButtonElement | null;
    expect(confirmButton).not.toBeNull();
    expect(confirmButton).toBeEnabled();

    await clickWithAct(confirmButton!);

    await waitFor(() => {
      expect(appendDailySummaryDraftMock).toHaveBeenCalledWith({
        date: expect.any(String),
        appendText: '',
        showInLibrary: false,
      });
    });
  });

  it('preserves daily summary visibility metadata during drawer auto-execution', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      dailySummaryDraft: {
        appendText: 'Auto summary line',
        showInLibrary: false,
      },
    }));

    renderPage({ surfaceMode: 'drawer' });

    const input = (await screen.findAllByRole('textbox'))[0];
    const parseButton = await findMainParseActionButton();

    await submitMainParseInput(
      input,
      parseButton as HTMLButtonElement,
      'append this to today summary but keep it hidden',
    );

    await waitFor(() => {
      expect(appendDailySummaryDraftMock).toHaveBeenCalledWith({
        date: expect.any(String),
        appendText: 'Auto summary line',
        showInLibrary: false,
      });
    });
  });
});
