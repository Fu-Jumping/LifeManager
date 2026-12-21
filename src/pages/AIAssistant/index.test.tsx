import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
// 本文件是全仓库最重的集成测试（单跑约 86 秒，全量并发下平均每用例 2 秒以上），
// 测试库默认 1 秒异步等待在负载下贴边偶发超时。这里只放宽本文件的等待上限，
// 不改动任何断言；用例内显式给出的超时仍按显式值执行。
configure({ asyncUtilTimeout: 8000 });
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import type { AIConnectionValidationResult } from '../../shared/ai/providerTypes';
import { AI_ASSISTANT_DRAFT_STORAGE_KEY } from '../../services/aiAssistantDraftStorage';
import {
  AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY,
  getAIChatActiveSessionStorageKey,
} from '../../components/AIAssistant/conversationSidebarUtils';
import * as globalToast from '../../services/globalToast';
import AIAssistantPage from './index';

const {
  readSettingsSnapshotMock,
  readStatusMock,
  readAllTasksMock,
  findByIdTaskMock,
  readAllJournalsMock,
  readAllWeeklyReviewsMock,
  parseInputMock,
  runCoachMock,
  updateTaskFieldsMock,
  saveTaskMock,
  softDeleteTaskMock,
  restoreDeletedTaskMock,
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
  confirmCourseExceptionMock,
  saveMemoryDraftAsPendingMock,
  confirmMemoryDraftMock,
  updateMemoryCardMock,
  activateMemoryCardMock,
  archiveMemoryCardMock,
  deleteMemoryCardMock,
  touchMemoryCardUsageMock,
  readAllMemoryCardsMock,
  aiSecretStatusChangedEventName,
  aiModelDiscoveryListModelsMock,
  runFreeformChatMock,
  cancelRunMock,
} = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
  readStatusMock: vi.fn(),
  aiModelDiscoveryListModelsMock: vi.fn(),
  readAllTasksMock: vi.fn(),
  findByIdTaskMock: vi.fn(async () => undefined),
  readAllJournalsMock: vi.fn(async () => ({})),
  readAllWeeklyReviewsMock: vi.fn(async () => []),
  parseInputMock: vi.fn(),
  runCoachMock: vi.fn(),
  runFreeformChatMock: vi.fn(),
  cancelRunMock: vi.fn(async () => true),
  updateTaskFieldsMock: vi.fn(async () => ({ changed: true, task: undefined, tasks: [] })),
  saveTaskMock: vi.fn(async () => ({ task: undefined, tasks: [], created: false })),
  softDeleteTaskMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  restoreDeletedTaskMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  upsertJournalEntryMock: vi.fn(async () => ({ success: true, journals: {} })),
  saveWeeklyReviewMock: vi.fn(async () => ({ review: { id: 'review-1' }, reviews: [], created: false })),
  softDeleteWeeklyReviewMock: vi.fn(async () => ({ changed: true })),
  // H5 审计化后经执行器 task.create 分支：须返回含 task 的命令结果形状。
  confirmTaskCandidateMock: vi.fn(async () => ({ task: { id: 'created-task-1', title: 'Created task' }, tasks: [], created: true })),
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
  confirmCourseExceptionMock: vi.fn(async () => ({})),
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
    runFreeformChat: runFreeformChatMock,
    cancelRun: cancelRunMock,
  },
}));

vi.mock('../../services/aiModelDiscovery', () => ({
  aiModelDiscoveryService: {
    listModels: (...args: unknown[]) => aiModelDiscoveryListModelsMock(...args),
  },
}));

vi.mock('../../repositories/taskRepository', () => ({
  taskRepository: {
    readAll: readAllTasksMock,
    findById: findByIdTaskMock,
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
  saveTask: saveTaskMock,
  softDeleteTask: softDeleteTaskMock,
  restoreDeletedTask: restoreDeletedTaskMock,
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
  confirmCourseException: confirmCourseExceptionMock,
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

const createModelDiscoveryResult = (
  models: Array<{ id: string; label: string }> = [
    { id: 'Qwen/Qwen3-8B', label: 'Qwen/Qwen3-8B' },
    { id: 'THUDM/GLM-4-9B', label: 'THUDM/GLM-4-9B' },
  ],
) => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible' as const,
  endpointTier: 'official' as const,
  normalizedBaseUrl: 'https://api.openai.com/v1',
  secretVersion: 1,
  discoveredAt: '2026-10-12T00:00:00.000Z',
  latencyMs: 120,
  message: `已发现 ${models.length} 个可选模型`,
  warnings: [],
  models,
  error: null,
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

const createFreeformChatSuccessResult = (replyText = '这是助手的自由回复。') => ({
  ok: true as const,
  providerPreset: 'openai' as const,
  providerKind: 'openai-compatible' as const,
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-4.1-mini',
  surface: 'responses' as const,
  readiness: 'green' as const,
  repliedAt: '2026-04-18T08:30:00.000Z',
  latencyMs: 80,
  message: '对话完成',
  replyText,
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

/** 正式版后解析输入统一走对话 composer：输入 + 发送，parse 结果仍同步详情栏候选。 */
const findMainParseActionButton = async () => {
  for (const label of MAIN_PARSE_ACTION_LABELS) {
    const button = screen.queryByRole('button', { name: label });
    if (button) {
      return button as HTMLButtonElement;
    }
  }

  return screen.findByRole('button', { name: '发送' });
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

const createDefaultDbSnapshot = (overrides: Record<string, unknown> = {}) => ({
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
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  settings: createSettingsSnapshot(),
  ...overrides,
});

const createPersistedChatSession = (overrides: Record<string, unknown> = {}) => ({
  id: 'persisted-session-1',
  title: '恢复的 AI 对话',
  source: 'ai-assistant',
  topicKey: 'source:ai-assistant',
  activeDate: '2026-05-24',
  runtimeSettings: {
    mode: 'standard',
    model: 'gpt-4.1-mini',
  },
  toolState: {
    localRecords: true,
    webSearch: false,
    knowledgeBase: false,
    mcp: false,
  },
  createdAt: '2026-05-24T08:00:00.000Z',
  updatedAt: '2026-05-24T09:00:00.000Z',
  archivedAt: null,
  ...overrides,
});

const createPersistedChatMessage = (overrides: Record<string, unknown> = {}) => ({
  id: 'persisted-message-1',
  sessionId: 'persisted-session-1',
  role: 'assistant',
  createdAt: '2026-05-24T09:00:00.000Z',
  status: 'complete',
  text: '已恢复的聊天消息',
  blocks: [{ kind: 'text', text: '已恢复的聊天消息' }],
  ...overrides,
});

const createPersistedActionProposal = (overrides: Record<string, unknown> = {}) => ({
  id: 'persisted-proposal-1',
  sessionId: 'persisted-session-1',
  messageId: 'persisted-message-action',
  toolName: 'task.updateFields',
  title: '调整任务日期',
  summary: '把统计页导出改到明天',
  arguments: {
    taskId: 'task-export-1',
    changes: {
      planDate: '2026-05-25',
    },
  },
  preview: {
    targetLabel: '统计页导出',
    fieldChanges: [
      {
        field: 'planDate',
        label: '计划日期',
        before: '2026-05-24',
        after: '2026-05-25',
      },
    ],
  },
  riskLevel: 'low',
  executionMode: 'confirm',
  confidence: 0.9,
  targetRefs: [],
  createdAt: '2026-05-24T09:02:00.000Z',
  status: 'pending',
  ...overrides,
});

const createPersistedActionExecution = (overrides: Record<string, unknown> = {}) => ({
  id: 'persisted-execution-1',
  proposalId: 'persisted-proposal-1',
  executedAt: '2026-05-24T09:03:00.000Z',
  executor: 'auto',
  commandName: 'task.updateFields',
  resultSummary: '已改到明天',
  undoAvailable: true,
  ...overrides,
});

const parseIntoWorkbench = async (
  parsedOverrides: Record<string, unknown>,
  props: Record<string, unknown> = {},
) => {
  parseInputMock.mockResolvedValue(createParseSuccessResult(parsedOverrides));
  const renderResult = renderPage(props);

  const input = await screen.findByRole('textbox', { name: 'AI 输入' });
  const sendButton = await findMainParseActionButton();

  await submitMainParseInput(input, sendButton as HTMLButtonElement, 'parse this input');

  await waitFor(() => {
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      input: 'parse this input',
    }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
  });

  // 正式版信息架构：候选完整编辑在右侧详情栏，展开并切到候选页签后再断言/编辑。
  await clickWithAct(await screen.findByRole('tab', { name: '候选' }));

  return renderResult;
};

describe('AIAssistantPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot());
    readStatusMock.mockResolvedValue(createSecretStatus());
    runFreeformChatMock.mockResolvedValue(createFreeformChatSuccessResult());
    aiModelDiscoveryListModelsMock.mockResolvedValue(createModelDiscoveryResult());
    readAllTasksMock.mockResolvedValue([]);
    findByIdTaskMock.mockResolvedValue(undefined);
    readAllJournalsMock.mockResolvedValue({});
    readAllWeeklyReviewsMock.mockResolvedValue([]);
    readAllMemoryCardsMock.mockResolvedValue([]);
    cancelRunMock.mockResolvedValue(true);
    let snapshot = createDefaultDbSnapshot();
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = {
          ...snapshot,
          [key]: value,
        };
        return snapshot;
      }),
    };
  });

  it('opens with a chat shell composer, inspector, and compact + tools menu', async () => {
    renderPage({ surfaceMode: 'workbench' });

    expect(await screen.findByRole('textbox', { name: 'AI 输入' })).toBeInTheDocument();
    await clickWithAct(screen.getByTestId('ai-composer-tools-trigger'));
    expect(screen.getByRole('menuitemcheckbox', { name: '联网增强' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('menuitemcheckbox', { name: '本地知识库与日志' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('menuitem', { name: '本周复盘' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '学业陪跑' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '清空上下文' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'MCP' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '清消息' })).not.toBeInTheDocument();

    // 右栏默认关闭，点击顶栏「工作台」按钮后展开
    expect(screen.getByTestId('ai-chat-inspector')).toHaveAttribute('data-open', 'false');
    await clickWithAct(screen.getByTestId('ai-topbar-inspector-toggle'));
    expect(screen.getByTestId('ai-chat-inspector')).toHaveAttribute('data-open', 'true');
    expect(screen.getByRole('tab', { name: '候选' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '动作' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '工具' })).toBeNull();
    expect(screen.getAllByRole('tab')).toHaveLength(4);
  });

  it('sends a chat capture turn and opens candidate details from the summary card', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: 'Chat candidate task',
          isDailyPlan: false,
        },
      ],
    }));

    renderPage({ surfaceMode: 'workbench' });

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '帮我记录一个任务',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
        input: '帮我记录一个任务',
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });
    expect(await screen.findByText('我已把这段内容整理成候选项，你可以继续确认或编辑。')).toBeInTheDocument();

    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));

    expect(screen.getByRole('tab', { name: '候选', selected: true })).toBeInTheDocument();
    expect(await screen.findByText('Chat candidate task')).toBeInTheDocument();
  });

  it('发送消息不再强制先通过连接测试（无验证记录也直接发起请求）', async () => {
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot({
      lastValidatedAt: null,
      lastValidation: null,
    }));
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    renderPage({ surfaceMode: 'workbench' });

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '帮我记录一个任务',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
        input: '帮我记录一个任务',
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });
    expect(await screen.findByText('这是助手的自由回复。')).toBeInTheDocument();
    expect(screen.queryByText('先完成连接测试。')).not.toBeInTheDocument();
  });

  it('空提取时升级为自由对话并携带最近会话历史', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    renderPage({ surfaceMode: 'workbench' });

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '你好',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(runFreeformChatMock).toHaveBeenCalledWith(expect.objectContaining({
        input: '你好',
        history: [],
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });
    expect(await screen.findByText('这是助手的自由回复。')).toBeInTheDocument();

    // 第二轮应带上第一轮的问答，且不含乐观占位的当前输入。
    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '继续聊',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(runFreeformChatMock).toHaveBeenLastCalledWith(expect.objectContaining({
        input: '继续聊',
        history: [
          // 包3 G7：历史条目带 createdAt（供提示词日期标注），内容断言不变。
          expect.objectContaining({ role: 'user', content: '你好' }),
          expect.objectContaining({ role: 'assistant', content: '这是助手的自由回复。' }),
        ],
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });
    const lastHistory = runFreeformChatMock.mock.calls.at(-1)?.[0]?.history ?? [];
    expect(lastHistory[0]?.createdAt).toEqual(expect.any(String));
  });

  it('未验证状态下解析失败会把真实错误作为助手消息自然展示', async () => {
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot({
      lastValidatedAt: null,
      lastValidation: null,
    }));
    parseInputMock.mockResolvedValue({
      ...createParseSuccessResult(),
      ok: false,
      readiness: 'red',
      message: '请先保存 API Key',
      error: {
        code: 'missing-api-key',
        retryable: false,
        message: '请先保存 API Key',
      },
    });

    renderPage({ surfaceMode: 'workbench' });

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '帮我记录一个任务',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    expect(await screen.findByText('请先保存 API Key')).toBeInTheDocument();
    expect(screen.queryByText('先完成连接测试。')).not.toBeInTheDocument();
  });

  it('keeps visible messages when clearing context', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    renderPage({ surfaceMode: 'workbench' });

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '今天记录一个任务',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    // 侧边栏条目标题会与首条用户消息同文，必须在对话流内断言消息可见。
    const stream = await screen.findByTestId('ai-chat-stream');
    expect(await within(stream).findByText('今天记录一个任务')).toBeInTheDocument();
    expect(await screen.findByText('这是助手的自由回复。')).toBeInTheDocument();

    await clickWithAct(screen.getByTestId('ai-composer-tools-trigger'));
    await clickWithAct(screen.getByRole('menuitem', { name: '清空上下文' }));

    expect(within(stream).getByText('今天记录一个任务')).toBeInTheDocument();
  });

  it('清空上下文后被排除的历史不再进入模型上下文，但界面仍保留显示', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    renderPage({ surfaceMode: 'workbench' });

    // 第一轮问答（此轮尚无历史，对照组：未清空时下一轮会带上这组问答）。
    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '你好',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByText('这是助手的自由回复。')).toBeInTheDocument();

    await waitFor(() => {
      expect(runFreeformChatMock).toHaveBeenLastCalledWith(expect.objectContaining({
        input: '你好',
        history: [],
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });

    // 清空上下文：消息仍显示（界面保留），但下一轮不再喂给模型。
    await clickWithAct(screen.getByTestId('ai-composer-tools-trigger'));
    await clickWithAct(screen.getByRole('menuitem', { name: '清空上下文' }));
    const stream = await screen.findByTestId('ai-chat-stream');
    expect(within(stream).getByText('你好')).toBeInTheDocument();
    expect(within(stream).getByText('这是助手的自由回复。')).toBeInTheDocument();

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '继续聊',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(runFreeformChatMock).toHaveBeenLastCalledWith(expect.objectContaining({
        input: '继续聊',
        history: [],
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });
    // 被排除的第一轮消息仍在界面显示（拍板语义：界面保留显示）。
    // 第二轮回合同为固定 mock 文案，用 getAllByText 容纳重复。
    expect(within(stream).getByText('你好')).toBeInTheDocument();
    expect(within(stream).getAllByText('这是助手的自由回复。').length).toBeGreaterThan(0);
  });

  it('落库失败不回滚上屏，出现可重试的保存警告（失败分型合同）', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    renderPage({ surfaceMode: 'workbench' });

    // 仅让 aiChatMessages 写入失败：执行/提案/会话段不受影响（分段容错隔离）。
    let failMessageWrites = true;
    const electronAPI = (window as typeof window & {
      electronAPI: { dbUpdate: (key: string, value: unknown) => Promise<unknown> };
    }).electronAPI;
    const originalDbUpdate = electronAPI.dbUpdate.bind(electronAPI);
    electronAPI.dbUpdate = vi.fn(async (key: string, value: unknown) => {
      if (failMessageWrites && key === 'aiChatMessages') {
        throw new Error('simulated persistence failure');
      }
      return originalDbUpdate(key, value);
    });

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '你好',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    // 本轮内容保留显示（不回滚），出现保存警告条与重试入口。
    expect(await screen.findByText('这是助手的自由回复。')).toBeInTheDocument();
    const warning = await screen.findByTestId('ai-chat-persist-warning');
    expect(within(warning).getByRole('button', { name: '重试保存' })).toBeInTheDocument();

    // 重试成功后警告条消失，消息仍完整显示。
    failMessageWrites = false;
    await clickWithAct(within(warning).getByRole('button', { name: '重试保存' }));
    await waitFor(() => {
      expect(screen.queryByTestId('ai-chat-persist-warning')).not.toBeInTheDocument();
    });
    expect(await screen.findByText('这是助手的自由回复。')).toBeInTheDocument();
  });

  // 2026-11-10 G3 立项①：周期候选确认时，合成提案透传 dateMode/recurringRule/recurringPhrase。
  it('recurring task candidates synthesize audit proposals carrying the recurring rule', async () => {
    confirmTaskCandidateMock.mockResolvedValue({ task: { id: 'created-recurring-1', title: 'Recurring task' }, tasks: [], created: true });
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: '给多肉浇水',
          planDate: '2026-10-13',
          isDailyPlan: false,
          recurringPhrase: '每隔一天',
          recurring: { frequency: 'daily', interval: 2 },
        },
      ],
    }));

    renderPage({ surfaceMode: 'workbench' });

    const dbUpdateCalls: Array<{ key: string; value: unknown }> = [];
    const electronAPI = (window as typeof window & {
      electronAPI: { dbUpdate: (key: string, value: unknown) => Promise<unknown> };
    }).electronAPI;
    const originalDbUpdate = electronAPI.dbUpdate.bind(electronAPI);
    electronAPI.dbUpdate = vi.fn(async (key: string, value: unknown) => {
      dbUpdateCalls.push({ key, value });
      return originalDbUpdate(key, value);
    });

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '帮我记录一个周期任务',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));
    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
    expect(await screen.findByText('给多肉浇水')).toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: '创建任务' }));

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '给多肉浇水',
          recurringPhrase: '每隔一天',
          recurring: { frequency: 'daily', interval: 2 },
        }),
        expect.anything(),
      );
      const proposalsCall = [...dbUpdateCalls]
        .reverse()
        .find((call) => call.key === 'aiActionProposals');
      expect(proposalsCall).toBeDefined();
      const proposals = (proposalsCall!.value as Array<{ toolName: string; arguments: Record<string, unknown> }>)
        .filter((proposal) => proposal.toolName === 'task.create');
      expect(proposals.length).toBeGreaterThan(0);
      expect(proposals[0].arguments).toMatchObject({
        dateMode: 'recurring',
        recurringRule: { frequency: 'daily', interval: 2 },
        recurringPhrase: '每隔一天',
      });
    }, { timeout: 8000 });
  });

  it('任务候选确认落审计凭据：提案与执行记录持久化且可撤销（H5 审计化）', async () => {
    confirmTaskCandidateMock.mockResolvedValue({ task: { id: 'created-task-1', title: 'Created task' }, tasks: [], created: true });
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: 'Audit trail task',
          isDailyPlan: false,
        },
      ],
    }));

    renderPage({ surfaceMode: 'workbench' });

    const dbUpdateCalls: Array<{ key: string; value: unknown }> = [];
    const electronAPI = (window as typeof window & {
      electronAPI: { dbUpdate: (key: string, value: unknown) => Promise<unknown> };
    }).electronAPI;
    const originalDbUpdate = electronAPI.dbUpdate.bind(electronAPI);
    electronAPI.dbUpdate = vi.fn(async (key: string, value: unknown) => {
      dbUpdateCalls.push({ key, value });
      return originalDbUpdate(key, value);
    });

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '帮我记录一个任务',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));
    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
    expect(await screen.findByText('Audit trail task')).toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: '创建任务' }));

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalled();
    }, { timeout: 8000 });

    await waitFor(() => {
      const proposalsCall = [...dbUpdateCalls]
        .reverse()
        .find((call) => call.key === 'aiActionProposals');
      const executionsCall = [...dbUpdateCalls]
        .reverse()
        .find((call) => call.key === 'aiActionExecutions');
      expect(proposalsCall).toBeDefined();
      expect(executionsCall).toBeDefined();
      const proposals = (proposalsCall!.value as Array<{ id: string; toolName: string; status: string }>)
        .filter((proposal) => proposal.toolName === 'task.create');
      expect(proposals.length).toBeGreaterThan(0);
      expect(proposals[0].status).toBe('executed');
      const executions = executionsCall!.value as Array<{
        proposalId: string;
        undoAvailable: boolean;
        commandName: string;
      }>;
      const candidateExecution = executions.find(
        (execution) => execution.proposalId === proposals[0].id,
      ) ?? executions.find((execution) => execution.commandName === 'task.create');
      expect(candidateExecution).toBeDefined();
      expect(candidateExecution!.undoAvailable).toBe(true);
    }, { timeout: 8000 });
  });

  it('候选确认后退出候选池：下轮不再注入 recentCandidates；未确认时持续注入（P4-S5）', async () => {
    confirmTaskCandidateMock.mockResolvedValue({ task: { id: 'created-task-1', title: 'Pool task' }, tasks: [], created: true });
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: 'Pool task',
          isDailyPlan: false,
        },
      ],
    }));

    renderPage({ surfaceMode: 'workbench' });

    // 第一轮：候选入池。
    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '记个 Pool task',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByText('我已把这段内容整理成候选项，你可以继续确认或编辑。')).toBeInTheDocument();
    await waitFor(() => {
      expect(parseInputMock).toHaveBeenLastCalledWith(expect.not.objectContaining({
        recentCandidates: expect.anything(),
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });

    // 第二轮（未确认候选仍在池）：注入 recentCandidates。
    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '看看现在的候选',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => {
      expect(parseInputMock).toHaveBeenLastCalledWith(expect.objectContaining({
        recentCandidates: expect.arrayContaining([
          expect.objectContaining({ kind: 'tasks' }),
        ]),
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });

    // 确认候选 → 池移除。
    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
    expect(await screen.findByText('Pool task')).toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: '创建任务' }));
    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalled();
    }, { timeout: 8000 });

    // 第三轮：池已空，不再注入。
    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '再看看候选',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => {
      expect(parseInputMock).toHaveBeenLastCalledWith(expect.not.objectContaining({
        recentCandidates: expect.anything(),
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });
  });

  it('重复确认已执行的提案不二次写库（T6 幂等键，查重先于一切校验）', async () => {
    findByIdTaskMock.mockResolvedValue({
      id: 'task-export-1',
      title: '统计页导出',
      status: 'todo',
      planDate: '2026-05-24',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-24T08:00:00.000Z',
      updatedAt: '2026-05-24T08:00:00.000Z',
    });
    // 场景：待确认提案（无执行记录）——快速连点两次「确认」，第二次必须被
    // 幂等防线拦下（状态守卫 + T6 执行记录查重），业务写命令只发生一次。
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [createPersistedChatSession()],
      aiChatMessages: [
        createPersistedChatMessage({
          id: 'persisted-message-action',
          role: 'assistant',
          text: '我整理出一个动作。',
          blocks: [
            { kind: 'text', text: '我整理出一个动作。' },
            { kind: 'action-proposal', proposalIds: ['persisted-proposal-1'] },
          ],
        }),
      ],
      aiActionProposals: [createPersistedActionProposal({ status: 'pending' })],
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
    };

    renderPage({ surfaceMode: 'workbench' });

    expect(
      await screen.findByRole('group', { name: '动作摘要 调整任务日期' }),
    ).toBeInTheDocument();

    // 同一 act 批内连点两次（重渲染前两个 handler 都会启动），验证幂等防线。
    const confirmButton = screen.getByRole('button', { name: '确认' });
    await act(async () => {
      fireEvent.click(confirmButton);
      fireEvent.click(confirmButton);
      await Promise.resolve();
    });

    // 全量并发下确认链路完成时间波动大，放宽等待窗口（单跑与全量都须稳定）。
    await waitFor(() => {
      expect(updateTaskFieldsMock).toHaveBeenCalledTimes(1);
    }, { timeout: 8000 });
  });

  it('确认任务候选后持久化消息的 candidate-set 同步移除（H5：刷新不复活）', async () => {
    confirmTaskCandidateMock.mockResolvedValue({ task: { id: 'created-task-1', title: 'Created task' }, tasks: [], created: true });
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: 'H5 candidate task',
          isDailyPlan: false,
        },
      ],
    }));

    renderPage({ surfaceMode: 'workbench' });

    // 捕获 dbUpdate 调用（包一层，不改变行为）。
    const dbUpdateCalls: Array<{ key: string; value: unknown }> = [];
    const electronAPI = (window as typeof window & {
      electronAPI: { dbUpdate: (key: string, value: unknown) => Promise<unknown> };
    }).electronAPI;
    const originalDbUpdate = electronAPI.dbUpdate.bind(electronAPI);
    electronAPI.dbUpdate = vi.fn(async (key: string, value: unknown) => {
      dbUpdateCalls.push({ key, value });
      return originalDbUpdate(key, value);
    });

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '帮我记录一个任务',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByText('我已把这段内容整理成候选项，你可以继续确认或编辑。')).toBeInTheDocument();

    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
    expect(await screen.findByText('H5 candidate task')).toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: '创建任务' }));
    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalled();
    });

    // 持久化补丁断言：aiChatMessages 最后一次写入里，含 candidate-set 的
    // assistant 消息其 tasks 已不含被确认候选（恢复路径不再复活）。
    await waitFor(() => {
      const lastMessagesCall = [...dbUpdateCalls]
        .reverse()
        .find((call) => call.key === 'aiChatMessages');
      expect(lastMessagesCall).toBeDefined();
      const messages = lastMessagesCall!.value as Array<{
        blocks: Array<{ kind: string; payload?: { tasks: Array<{ title: string }> } }>;
      }>;
      const candidateSets = messages
        .flatMap((message) => message.blocks)
        .filter((block) => block.kind === 'candidate-set');
      expect(candidateSets.length).toBeGreaterThan(0);
      for (const block of candidateSets) {
        expect(
          block.payload?.tasks.some((task) => task.title === 'H5 candidate task'),
        ).toBe(false);
      }
    }, { timeout: 8000 });
  });

  it('renders the conversation sidebar with sessions sorted by latest activity', async () => {
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [
        createPersistedChatSession({ id: 'session-a', title: '上周的整理', updatedAt: '2026-05-24T09:00:00.000Z' }),
        createPersistedChatSession({ id: 'session-b', title: '任务拆解', updatedAt: '2026-05-24T11:00:00.000Z' }),
      ],
      aiChatMessages: [
        createPersistedChatMessage({ id: 'message-a', sessionId: 'session-a', text: '会话A的消息', blocks: [{ kind: 'text', text: '会话A的消息' }] }),
        createPersistedChatMessage({ id: 'message-b', sessionId: 'session-b', text: '会话B的消息', blocks: [{ kind: 'text', text: '会话B的消息' }] }),
      ],
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
    };

    renderPage({ surfaceMode: 'workbench' });

    const sidebar = await screen.findByTestId('ai-chat-sidebar');
    expect(screen.getByRole('button', { name: '新对话' })).toBeInTheDocument();
    // 会话列表异步加载，先等条目出现再断言排序。
    expect(await within(sidebar).findByText('任务拆解')).toBeInTheDocument();
    expect(within(sidebar).getByText('上周的整理')).toBeInTheDocument();
    const items = within(sidebar).getAllByTestId('ai-chat-sidebar-item');
    expect(items).toHaveLength(2);
    expect(items[0].getAttribute('data-session-id')).toBe('session-b');
    expect(items[1].getAttribute('data-session-id')).toBe('session-a');
    // 默认选中最近更新的会话。
    expect(items[0].getAttribute('data-active')).toBe('true');
  });

  it('switches the visible conversation when selecting a sidebar item', async () => {
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [
        createPersistedChatSession({ id: 'session-a', title: '上周的整理', updatedAt: '2026-05-24T09:00:00.000Z' }),
        createPersistedChatSession({ id: 'session-b', title: '任务拆解', updatedAt: '2026-05-24T11:00:00.000Z' }),
      ],
      aiChatMessages: [
        createPersistedChatMessage({ id: 'message-a', sessionId: 'session-a', text: '会话A的消息', blocks: [{ kind: 'text', text: '会话A的消息' }] }),
        createPersistedChatMessage({ id: 'message-b', sessionId: 'session-b', text: '会话B的消息', blocks: [{ kind: 'text', text: '会话B的消息' }] }),
      ],
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
    };

    renderPage({ surfaceMode: 'workbench' });

    const stream = await screen.findByTestId('ai-chat-stream');
    expect(await within(stream).findByText('会话B的消息')).toBeInTheDocument();

    const sidebar = screen.getByTestId('ai-chat-sidebar');
    const itemA = within(sidebar)
      .getAllByTestId('ai-chat-sidebar-item')
      .find((item) => item.getAttribute('data-session-id') === 'session-a');
    expect(itemA).toBeDefined();
    await clickWithAct(itemA!);

    const switchedStream = screen.getByTestId('ai-chat-stream');
    expect(await within(switchedStream).findByText('会话A的消息')).toBeInTheDocument();
    expect(within(switchedStream).queryByText('会话B的消息')).not.toBeInTheDocument();
    expect(
      within(sidebar)
        .getAllByTestId('ai-chat-sidebar-item')
        .find((item) => item.getAttribute('data-session-id') === 'session-a')
        ?.getAttribute('data-active'),
    ).toBe('true');
  });

  it('persists clarification states on the chat session when a turn returns clarifications', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult());
    let snapshot = createDefaultDbSnapshot();
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
    };

    renderPage({ surfaceMode: 'workbench' });

    // 外部搜索确认澄清要求 webSearch 已开启（本地摘要外发需先确认）。
    await clickWithAct(await screen.findByTestId('ai-composer-tools-trigger'));
    await clickWithAct(screen.getByRole('menuitemcheckbox', { name: '联网增强' }));

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '帮我搜索一下我的任务记录',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    // 澄清问题同时呈现在流内静态卡与输入框上方 dock，这里断言流内可见即可。
    const persistStream = await screen.findByTestId('ai-chat-stream');
    expect(
      await within(persistStream).findByText('需要把本地记录摘要发给外部搜索前，请先确认。'),
    ).toBeInTheDocument();

    await waitFor(() => {
      const persistedSessions = snapshot.aiChatSessions as Array<{
        id: string;
        clarifications?: Array<{ id: string; status: string }>;
      }>;
      expect(persistedSessions).toHaveLength(1);
      expect(persistedSessions[0]?.clarifications).toEqual([
        expect.objectContaining({
          id: 'clarification-web-search-consent',
          status: 'pending',
        }),
      ]);
    });
  });

  it('marks the clarification answered and repersists it when answering through the dock option', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult());
    let snapshot = createDefaultDbSnapshot();
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
    };

    renderPage({ surfaceMode: 'workbench' });

    // 外部搜索确认澄清要求 webSearch 已开启（本地摘要外发需先确认）。
    await clickWithAct(await screen.findByTestId('ai-composer-tools-trigger'));
    await clickWithAct(screen.getByRole('menuitemcheckbox', { name: '联网增强' }));

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '帮我搜索一下我的任务记录',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    // 回合返回澄清后：dock 出现在输入区上方，流内澄清卡静态化（dock 是唯一回答入口）。
    const composerZone = screen.getByTestId('ai-chat-composer');
    const dock = await within(composerZone).findByTestId('ai-chat-clarification-dock');
    const dockQuestion = within(dock).getByTestId('ai-chat-dock-question');
    expect(dockQuestion).toHaveAttribute('data-question-id', 'web-search-consent');
    const persistStream = screen.getByTestId('ai-chat-stream');
    expect(
      await within(persistStream).findByText('需要把本地记录摘要发给外部搜索前，请先确认。'),
    ).toBeInTheDocument();
    const optionButtons = screen.getAllByRole('button', { name: '只发送问题' });
    expect(optionButtons).toHaveLength(1);
    expect(optionButtons[0].getAttribute('data-testid')).toBe('ai-chat-dock-option');

    await clickWithAct(optionButtons[0]);
    expect(optionButtons[0]).toHaveAttribute('data-selected', 'true');
    await clickWithAct(within(dock).getByTestId('ai-chat-dock-submit'));

    // 回答闭环（2026-11-11）：选项回答后自动重发原始查询（不再发送裸 label）；
    // 重发轮注入会话级授权直接走联网搜索（本测试环境未配置搜索服务，
    // 如实提示不可用，而不是再次弹确认澄清死循环）。
    const persistStream2 = screen.getByTestId('ai-chat-stream');
    expect(
      await within(persistStream2).findByText(/联网搜索还没有就绪/),
    ).toBeInTheDocument();
    expect(
      parseInputMock.mock.calls.some(([req]) => req?.input === '只发送问题'),
    ).toBe(false);
    // 原始查询作为第二条用户消息重发（确认后重试语义）。
    expect(
      within(persistStream2).getAllByText('帮我搜索一下我的任务记录').length,
    ).toBeGreaterThanOrEqual(2);

    await waitFor(() => {
      const persistedSessions = snapshot.aiChatSessions as Array<{
        id: string;
        clarifications?: Array<{
          id: string;
          status: string;
          selectedOptionIds?: string[];
          answeredAt?: string;
        }>;
      }>;
      expect(persistedSessions[0]?.clarifications).toEqual([
        expect.objectContaining({
          id: 'clarification-web-search-consent',
          status: 'answered',
          selectedOptionIds: ['send-query-only'],
          answeredAt: expect.any(String),
        }),
      ]);
    });

    // 回答完成后 dock 消失，流内卡显示答案（不再提供第二次回答入口）。
    await waitFor(() => {
      expect(screen.queryByTestId('ai-chat-clarification-dock')).not.toBeInTheDocument();
    });
    expect(await screen.findByText('已回答：只发送问题')).toBeInTheDocument();
  });

  it('restores answered clarifications from the persisted session when switching conversations', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult());
    const answeredClarification = {
      id: 'clarification-field-missing-sleep-date',
      kind: 'field-missing',
      question: {
        id: 'sleep-date',
        question: '这条睡眠记录要记到哪一天？',
        selectionMode: 'single',
        options: [],
      },
      relatedProposalIds: [],
      relatedCandidatePaths: [],
      status: 'answered',
      allowFreeform: true,
      selectedOptionIds: ['use-active-date'],
      answeredAt: '2026-05-24T10:00:00.000Z',
    };
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [
        createPersistedChatSession({
          id: 'session-a',
          title: '上周的整理',
          updatedAt: '2026-05-24T09:00:00.000Z',
          clarifications: [answeredClarification],
        }),
        createPersistedChatSession({ id: 'session-b', title: '任务拆解', updatedAt: '2026-05-24T11:00:00.000Z' }),
      ],
      aiChatMessages: [
        createPersistedChatMessage({ id: 'message-a', sessionId: 'session-a', text: '会话A的消息', blocks: [{ kind: 'text', text: '会话A的消息' }] }),
        createPersistedChatMessage({ id: 'message-b', sessionId: 'session-b', text: '会话B的消息', blocks: [{ kind: 'text', text: '会话B的消息' }] }),
      ],
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
    };

    renderPage({ surfaceMode: 'workbench' });

    const stream = await screen.findByTestId('ai-chat-stream');
    expect(await within(stream).findByText('会话B的消息')).toBeInTheDocument();

    const sidebar = screen.getByTestId('ai-chat-sidebar');
    const itemA = within(sidebar)
      .getAllByTestId('ai-chat-sidebar-item')
      .find((item) => item.getAttribute('data-session-id') === 'session-a');
    expect(itemA).toBeDefined();
    await clickWithAct(itemA!);
    expect(await within(stream).findByText('会话A的消息')).toBeInTheDocument();

    // 切换后发起一轮新的澄清：恢复的 answered 状态与新 pending 状态一起留存。
    // 外部搜索确认澄清要求 webSearch 已开启（本地摘要外发需先确认）。
    await clickWithAct(await screen.findByTestId('ai-composer-tools-trigger'));
    await clickWithAct(screen.getByRole('menuitemcheckbox', { name: '联网增强' }));
    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '帮我搜索一下我的任务记录',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));
    // 澄清问题同时呈现在流内静态卡与输入框上方 dock，这里断言流内可见即可。
    const restoreStream = screen.getByTestId('ai-chat-stream');
    expect(
      await within(restoreStream).findByText('需要把本地记录摘要发给外部搜索前，请先确认。'),
    ).toBeInTheDocument();

    await waitFor(() => {
      const persistedSessionA = (snapshot.aiChatSessions as Array<{
        id: string;
        clarifications?: Array<{ id: string; status: string }>;
      }>).find((session) => session.id === 'session-a');
      expect(persistedSessionA?.clarifications).toEqual([
        expect.objectContaining({
          id: 'clarification-field-missing-sleep-date',
          status: 'answered',
        }),
        expect.objectContaining({
          id: 'clarification-web-search-consent',
          status: 'pending',
        }),
      ]);
    });
  });

  it('re-shows a same-id clarification in the dock when a new turn asks it again', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult());
    let snapshot = createDefaultDbSnapshot();
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
    };

    // 用「明天才可能是的星期」构造必然矛盾的说法，避免测试日期落在同一天。
    const weekdayLabels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const wrongWeekday = weekdayLabels[(new Date().getDay() + 1) % 7];
    const wrongWeekday2 = weekdayLabels[(new Date().getDay() + 2) % 7];

    renderPage({ surfaceMode: 'workbench' });

    // 第一轮：星期矛盾澄清出现在 dock（空会话为启动态，无消息流，等待输入框即可）。
    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: `今天${wrongWeekday}，我去了趟图书馆`,
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    const composerZone = screen.getByTestId('ai-chat-composer');
    const dock = await within(composerZone).findByTestId('ai-chat-clarification-dock');
    expect(within(dock).getByTestId('ai-chat-dock-question')).toHaveAttribute(
      'data-question-id',
      'capture-today-weekday-conflict',
    );

    // 自由文本回答：标记 answered 并作为新消息发送。
    await changeWithAct(within(dock).getByTestId('ai-chat-dock-freeform'), {
      value: '就按今天',
    });
    await clickWithAct(within(dock).getByTestId('ai-chat-dock-submit'));
    await waitFor(() => {
      expect(screen.queryByTestId('ai-chat-clarification-dock')).not.toBeInTheDocument();
    });

    // 第二轮：再次出现星期矛盾（同一固定 id）——新 pending 覆盖 answered，
    // dock 复现可答（旧合并规则会吞掉新一轮问题造成无法回答）。
    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: `今天${wrongWeekday2}，又去了趟图书馆`,
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    const dockAgain = await within(composerZone).findByTestId('ai-chat-clarification-dock');
    const questionAgain = within(dockAgain).getByTestId('ai-chat-dock-question');
    expect(questionAgain).toHaveAttribute('data-question-id', 'capture-today-weekday-conflict');
    expect(questionAgain).toHaveTextContent(wrongWeekday2);

    await waitFor(() => {
      const sessions = snapshot.aiChatSessions as Array<{
        clarifications?: Array<{ id: string; status: string }>;
      }>;
      const conflict = sessions[0]?.clarifications?.find(
        (state) => state.id === 'clarification-today-weekday-conflict',
      );
      expect(conflict?.status).toBe('pending');
    });
  });

  it('rejects related proposals when answering a risk-confirm clarification with 取消操作', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult());
    const riskConfirmClarification = {
      id: 'clarification-risk-confirm-proposal-risky',
      kind: 'risk-confirm',
      question: {
        id: 'proposal-risky',
        question: '这个操作风险较高，我不会直接执行。你想怎么处理？',
        selectionMode: 'single',
        options: [
          { id: 'reject', label: '取消操作', contextAppend: 'reject' },
          { id: 'explain', label: '解释风险', contextAppend: 'explain' },
        ],
      },
      relatedProposalIds: ['proposal-risky'],
      relatedCandidatePaths: [],
      status: 'pending',
      allowFreeform: true,
    };
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [
        createPersistedChatSession({
          id: 'session-a',
          title: '风险确认会话',
          updatedAt: '2026-05-24T11:00:00.000Z',
          clarifications: [riskConfirmClarification],
        }),
      ],
      aiChatMessages: [
        createPersistedChatMessage({
          id: 'message-a',
          sessionId: 'session-a',
          text: '会话A的消息',
          blocks: [{ kind: 'text', text: '会话A的消息' }],
        }),
      ],
      aiActionProposals: [
        createPersistedActionProposal({
          id: 'proposal-risky',
          sessionId: 'session-a',
          messageId: 'assistant-message-pending',
          title: '删除旧任务',
          riskLevel: 'high',
        }),
      ],
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
    };

    renderPage({ surfaceMode: 'workbench' });

    // 先确认会话恢复完成（消息上屏、非启动态），再找 dock。
    expect(await screen.findByText('会话A的消息')).toBeInTheDocument();

    const composerZone = screen.getByTestId('ai-chat-composer');
    const dock = await within(composerZone).findByTestId('ai-chat-clarification-dock');
    await clickWithAct(within(dock).getByRole('button', { name: '取消操作' }));
    await clickWithAct(within(dock).getByTestId('ai-chat-dock-submit'));

    // 「取消操作」直接拒绝关联提案（不发送新消息），状态落库。
    await waitFor(() => {
      const proposals = snapshot.aiActionProposals as Array<{ id: string; status: string }>;
      expect(proposals.find((proposal) => proposal.id === 'proposal-risky')?.status).toBe('rejected');
    });
    await waitFor(() => {
      expect(screen.queryByTestId('ai-chat-clarification-dock')).not.toBeInTheDocument();
    });
    expect(parseInputMock).not.toHaveBeenCalled();
  });

  it('creates a new conversation and derives its title from the first message', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: '新会话候选任务',
          isDailyPlan: false,
        },
      ],
    }));
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [createPersistedChatSession({ id: 'session-a', title: '上周的整理' })],
      aiChatMessages: [
        createPersistedChatMessage({ id: 'message-a', sessionId: 'session-a', text: '会话A的消息', blocks: [{ kind: 'text', text: '会话A的消息' }] }),
      ],
    });
    const dbUpdateMock = vi.fn(async (key: string, value: unknown) => {
      snapshot = { ...snapshot, [key]: value };
      return snapshot;
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: dbUpdateMock,
    };

    renderPage({ surfaceMode: 'workbench' });

    expect(await screen.findByText('会话A的消息')).toBeInTheDocument();
    await clickWithAct(screen.getByTestId('ai-chat-sidebar-new'));

    // 新对话进入空启动态，且旧会话消息不再可见。
    expect(await screen.findByTestId('ai-chat-startup')).toBeInTheDocument();
    expect(screen.queryByText('会话A的消息')).not.toBeInTheDocument();

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '帮我记录一个侧边栏新会话',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    expect(await screen.findByText('我已把这段内容整理成候选项，你可以继续确认或编辑。')).toBeInTheDocument();
    await waitFor(() => {
      const persistedSession = (snapshot.aiChatSessions as Array<{ id: string; title: string }>)
        .find((session) => session.id !== 'session-a');
      expect(persistedSession?.title).toBe('帮我记录一个侧边栏新会话');
    });

    // 落库后列表刷新，新会话以生成标题出现在侧边栏。
    const sidebar = screen.getByTestId('ai-chat-sidebar');
    expect(await within(sidebar).findByText('帮我记录一个侧边栏新会话')).toBeInTheDocument();
  });

  it('collapses the sidebar and remembers the state across remounts', async () => {
    const view = renderPage({ surfaceMode: 'workbench' });

    const sidebar = await screen.findByTestId('ai-chat-sidebar');
    expect(sidebar.getAttribute('data-open')).toBe('true');

    await clickWithAct(screen.getByRole('button', { name: '收起会话侧边栏' }));

    expect(sidebar.getAttribute('data-open')).toBe('false');
    expect(window.localStorage.getItem(AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('true');

    view.unmount();
    renderPage({ surfaceMode: 'workbench' });

    const restoredSidebar = await screen.findByTestId('ai-chat-sidebar');
    expect(restoredSidebar.getAttribute('data-open')).toBe('false');

    await clickWithAct(screen.getByRole('button', { name: '展开会话侧边栏' }));

    expect(restoredSidebar.getAttribute('data-open')).toBe('true');
    expect(window.localStorage.getItem(AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('false');
  });

  it('does not render the sidebar or its toggle in drawer surface', async () => {
    renderPage({ surfaceMode: 'drawer' });

    await screen.findByRole('textbox', { name: 'AI 输入' });

    expect(screen.queryByTestId('ai-chat-sidebar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-chat-sidebar-toggle')).not.toBeInTheDocument();
  });

  it('locks conversation switching while a turn is in flight', async () => {
    let resolveParse: ((value: ReturnType<typeof createParseSuccessResult>) => void) | null = null;
    parseInputMock.mockImplementation(() => new Promise((resolve) => {
      resolveParse = resolve as typeof resolveParse;
    }));
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [
        createPersistedChatSession({ id: 'session-a', title: '上周的整理', updatedAt: '2026-05-24T09:00:00.000Z' }),
        createPersistedChatSession({ id: 'session-b', title: '任务拆解', updatedAt: '2026-05-24T11:00:00.000Z' }),
      ],
      aiChatMessages: [
        createPersistedChatMessage({ id: 'message-a', sessionId: 'session-a', text: '会话A的消息', blocks: [{ kind: 'text', text: '会话A的消息' }] }),
        createPersistedChatMessage({ id: 'message-b', sessionId: 'session-b', text: '会话B的消息', blocks: [{ kind: 'text', text: '会话B的消息' }] }),
      ],
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
    };

    renderPage({ surfaceMode: 'workbench' });

    const stream = await screen.findByTestId('ai-chat-stream');
    expect(await within(stream).findByText('会话B的消息')).toBeInTheDocument();

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '触发一轮对话',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    // 会话列表异步加载，等条目出现后再断言忙碌锁定。
    const sidebar = await screen.findByTestId('ai-chat-sidebar');
    await within(sidebar).findByText('任务拆解');
    const itemA = within(sidebar)
      .getAllByTestId('ai-chat-sidebar-item')
      .find((item) => item.getAttribute('data-session-id') === 'session-a');
    expect(itemA).toBeDefined();
    expect(itemA!.getAttribute('aria-disabled')).toBe('true');
    await clickWithAct(itemA!);

    expect(within(screen.getByTestId('ai-chat-stream')).getByText('会话B的消息')).toBeInTheDocument();

    await act(async () => {
      resolveParse?.(createParseSuccessResult());
    });
    expect(await screen.findByText('这是助手的自由回复。')).toBeInTheDocument();
  });

  it('restores the last active conversation from the persisted pointer', async () => {
    window.localStorage.setItem(getAIChatActiveSessionStorageKey('source:ai-assistant'), 'session-a');
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [
        createPersistedChatSession({ id: 'session-a', title: '上周的整理', updatedAt: '2026-05-24T09:00:00.000Z' }),
        createPersistedChatSession({ id: 'session-b', title: '任务拆解', updatedAt: '2026-05-24T11:00:00.000Z' }),
      ],
      aiChatMessages: [
        createPersistedChatMessage({ id: 'message-a', sessionId: 'session-a', text: '会话A的消息', blocks: [{ kind: 'text', text: '会话A的消息' }] }),
        createPersistedChatMessage({ id: 'message-b', sessionId: 'session-b', text: '会话B的消息', blocks: [{ kind: 'text', text: '会话B的消息' }] }),
      ],
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = { ...snapshot, [key]: value };
        return snapshot;
      }),
    };

    renderPage({ surfaceMode: 'workbench' });

    const stream = await screen.findByTestId('ai-chat-stream');
    expect(await within(stream).findByText('会话A的消息')).toBeInTheDocument();
  });

  it('restores persisted chat messages, failed turns, pending proposals, and execution history', async () => {
    const session = createPersistedChatSession();
    const snapshot = createDefaultDbSnapshot({
      aiChatSessions: [session],
      aiChatMessages: [
        createPersistedChatMessage({
          id: 'persisted-message-user',
          role: 'user',
          text: '之前的问题',
          blocks: [{ kind: 'text', text: '之前的问题' }],
        }),
        createPersistedChatMessage({
          id: 'persisted-message-failed',
          role: 'assistant',
          status: 'failed',
          text: '模型失败',
          errorMessage: '模型失败',
          blocks: [{ kind: 'warning', warnings: ['模型失败'] }],
        }),
        createPersistedChatMessage({
          id: 'persisted-message-action',
          role: 'assistant',
          text: '我整理出一个动作。',
          blocks: [
            { kind: 'text', text: '我整理出一个动作。' },
            { kind: 'action-proposal', proposalIds: ['persisted-proposal-1'] },
            { kind: 'execution-status', executionIds: ['persisted-execution-1'] },
          ],
        }),
      ],
      aiActionProposals: [createPersistedActionProposal()],
      aiActionExecutions: [createPersistedActionExecution()],
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async () => snapshot),
    };

    renderPage({ surfaceMode: 'workbench' });

    expect(await screen.findByText('之前的问题')).toBeInTheDocument();
    expect(screen.getAllByText('模型失败').length).toBeGreaterThan(0);
    expect(screen.getByRole('group', { name: '动作摘要 调整任务日期' })).toBeInTheDocument();
    expect(screen.getByText('已改到明天')).toBeInTheDocument();
  });

  it('shows an undo badge for undone executions in the history tab (侧边栏#1)', async () => {
    const session = createPersistedChatSession();
    const snapshot = createDefaultDbSnapshot({
      aiChatSessions: [session],
      aiActionExecutions: [
        createPersistedActionExecution({
          id: 'persisted-execution-undone',
          commandName: 'task.updateFields',
          undoneAt: '2026-05-24T10:00:00.000Z',
        }),
        createPersistedActionExecution({
          id: 'persisted-execution-active',
          commandName: 'task.updateFields',
        }),
      ],
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async () => snapshot),
    };

    renderPage({ surfaceMode: 'workbench' });

    // 打开右栏历史页签（默认页签即历史，可点击页签轨确保装配可达）。
    await clickWithAct(await screen.findByRole('tab', { name: '历史' }));

    // 已撤销执行带「已撤销」徽章（与流内 ExecutionCard 口径一致），未撤销执行无徽章。
    expect(await screen.findByTestId('ai-inspector-history-undone-persisted-execution-undone')).toHaveTextContent('已撤销');
    expect(screen.queryByTestId('ai-inspector-history-undone-persisted-execution-active')).toBeNull();
  });

  it('confirms a pending chat proposal, persists the execution, and undoes it', async () => {
    const session = createPersistedChatSession();
    findByIdTaskMock.mockResolvedValue({
      id: 'task-export-1',
      title: '统计页导出',
      status: 'todo',
      planDate: '2026-05-24',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-24T08:00:00.000Z',
      updatedAt: '2026-05-24T08:00:00.000Z',
    });
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [session],
      aiChatMessages: [
        createPersistedChatMessage({
          id: 'persisted-message-action',
          role: 'assistant',
          text: '我整理出一个动作。',
          blocks: [
            { kind: 'text', text: '我整理出一个动作。' },
            { kind: 'action-proposal', proposalIds: ['persisted-proposal-1'] },
          ],
        }),
      ],
      aiActionProposals: [createPersistedActionProposal({ status: 'pending' })],
    });
    const dbUpdateMock = vi.fn(async (key: string, value: unknown) => {
      snapshot = {
        ...snapshot,
        [key]: value,
      };
      return snapshot;
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: dbUpdateMock,
    };

    renderPage({ surfaceMode: 'workbench' });

    expect(
      await screen.findByRole('group', { name: '动作摘要 调整任务日期' }),
    ).toBeInTheDocument();

    await clickWithAct(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => {
      expect(updateTaskFieldsMock).toHaveBeenCalledWith(
        'task-export-1',
        { planDate: '2026-05-25' },
        expect.any(String),
      );
    });
    await waitFor(() => {
      expect(dbUpdateMock).toHaveBeenCalledWith(
        'aiActionProposals',
        expect.arrayContaining([
          expect.objectContaining({
            id: 'persisted-proposal-1',
            status: 'executed',
          }),
        ]),
      );
    });
    expect(dbUpdateMock).toHaveBeenCalledWith(
      'aiActionExecutions',
      expect.arrayContaining([
        expect.objectContaining({
          proposalId: 'persisted-proposal-1',
          executor: 'user-confirmed',
          undoAvailable: true,
        }),
      ]),
    );

    await clickWithAct(await screen.findByRole('button', { name: '撤销' }));

    await waitFor(() => {
      expect(updateTaskFieldsMock).toHaveBeenCalledTimes(2);
    });
    expect(updateTaskFieldsMock).toHaveBeenLastCalledWith(
      'task-export-1',
      { planDate: '2026-05-24' },
      expect.any(String),
    );
    await waitFor(() => {
      expect(dbUpdateMock).toHaveBeenCalledWith(
        'aiActionProposals',
        expect.arrayContaining([
          expect.objectContaining({
            id: 'persisted-proposal-1',
            status: 'undone',
          }),
        ]),
      );
    });
  });

  it('rejects a pending chat proposal without executing any write command', async () => {
    const session = createPersistedChatSession();
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [session],
      aiChatMessages: [
        createPersistedChatMessage({
          id: 'persisted-message-action',
          role: 'assistant',
          text: '我整理出一个动作。',
          blocks: [
            { kind: 'text', text: '我整理出一个动作。' },
            { kind: 'action-proposal', proposalIds: ['persisted-proposal-1'] },
          ],
        }),
      ],
      aiActionProposals: [createPersistedActionProposal({ status: 'pending' })],
    });
    const dbUpdateMock = vi.fn(async (key: string, value: unknown) => {
      snapshot = {
        ...snapshot,
        [key]: value,
      };
      return snapshot;
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: dbUpdateMock,
    };

    renderPage({ surfaceMode: 'workbench' });

    expect(
      await screen.findByRole('group', { name: '动作摘要 调整任务日期' }),
    ).toBeInTheDocument();

    await clickWithAct(screen.getByRole('button', { name: '拒绝' }));

    await waitFor(() => {
      expect(dbUpdateMock).toHaveBeenCalledWith(
        'aiActionProposals',
        expect.arrayContaining([
          expect.objectContaining({
            id: 'persisted-proposal-1',
            status: 'rejected',
          }),
        ]),
      );
    });
    expect(updateTaskFieldsMock).not.toHaveBeenCalled();
  });

  it('persists clear context as a context boundary without hiding visible messages', async () => {
    const session = createPersistedChatSession();
    const message = createPersistedChatMessage({
      id: 'persisted-message-user',
      role: 'user',
      text: '保留但不进上下文',
      blocks: [{ kind: 'text', text: '保留但不进上下文' }],
    });
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [session],
      aiChatMessages: [message],
    });
    const dbUpdateMock = vi.fn(async (key: string, value: unknown) => {
      snapshot = {
        ...snapshot,
        [key]: value,
      };
      return snapshot;
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: dbUpdateMock,
    };

    renderPage({ surfaceMode: 'workbench' });

    expect(await screen.findByText('保留但不进上下文')).toBeInTheDocument();
    await clickWithAct(screen.getByTestId('ai-composer-tools-trigger'));
    await clickWithAct(screen.getByRole('menuitem', { name: '清空上下文' }));

    expect(screen.getByText('保留但不进上下文')).toBeInTheDocument();
    await waitFor(() => {
      expect(dbUpdateMock).toHaveBeenCalledWith(
        'aiChatMessages',
        expect.arrayContaining([
          expect.objectContaining({
            id: 'persisted-message-user',
            contextExcluded: true,
          }),
        ]),
      );
    });
    expect(dbUpdateMock).toHaveBeenCalledWith(
      'aiChatSessions',
      expect.arrayContaining([
        expect.objectContaining({
          id: session.id,
          contextClearedAt: expect.any(String),
        }),
      ]),
    );
  });

  it('persists model and tool state on the active chat topic', async () => {
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [createPersistedChatSession()],
    });
    const dbUpdateMock = vi.fn(async (key: string, value: unknown) => {
      snapshot = {
        ...snapshot,
        [key]: value,
      };
      return snapshot;
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: dbUpdateMock,
    };

    renderPage({ surfaceMode: 'workbench' });

    await screen.findByRole('textbox', { name: 'AI 输入' });
    await clickWithAct(screen.getByTestId('ai-composer-tools-trigger'));
    await clickWithAct(screen.getByRole('menuitemcheckbox', { name: '联网增强' }));

    await waitFor(() => {
      expect(dbUpdateMock).toHaveBeenCalledWith(
        'aiChatSessions',
        expect.arrayContaining([
          expect.objectContaining({
            toolState: expect.objectContaining({
              webSearch: true,
            }),
          }),
        ]),
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
      await Promise.resolve();
    });

    // 发现结果异步到达：等待目标模型选项真正渲染。
    const targetOption = await waitFor(() => {
      const node = screen
        .getAllByTestId('ai-chat-model-option')
        .find((item) => item.dataset.modelId === 'Qwen/Qwen3-8B');
      if (!node) {
        throw new Error('discovered model option not rendered yet');
      }
      return node;
    });

    await act(async () => {
      fireEvent.click(targetOption);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(dbUpdateMock).toHaveBeenCalledWith(
        'aiChatSessions',
        expect.arrayContaining([
          expect.objectContaining({
            runtimeSettings: expect.objectContaining({
              model: 'Qwen/Qwen3-8B',
            }),
          }),
        ]),
      );
    });
  });

  it('persists reasoning effort on the active chat topic', async () => {
    let snapshot = createDefaultDbSnapshot({
      aiChatSessions: [createPersistedChatSession()],
    });
    const dbUpdateMock = vi.fn(async (key: string, value: unknown) => {
      snapshot = {
        ...snapshot,
        [key]: value,
      };
      return snapshot;
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: dbUpdateMock,
    };

    renderPage({ surfaceMode: 'workbench' });

    await screen.findByRole('textbox', { name: 'AI 输入' });

    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
      await Promise.resolve();
    });

    // 合并模型弹层内嵌思考强度四档：默认/低/中/高，选中「高」。
    const highOption = screen
      .getAllByTestId('ai-chat-effort-option')
      .find((item) => item.dataset.effort === 'high') as HTMLElement;
    expect(highOption?.dataset.effort).toBe('high');

    await act(async () => {
      fireEvent.click(highOption);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(dbUpdateMock).toHaveBeenCalledWith(
        'aiChatSessions',
        expect.arrayContaining([
          expect.objectContaining({
            runtimeSettings: expect.objectContaining({
              reasoningEffort: 'high',
            }),
          }),
        ]),
      );
    });
  });

  it('populates the model selector from provider discovery and keeps the active model on top', async () => {
    renderPage({ surfaceMode: 'workbench' });

    await screen.findByRole('textbox', { name: 'AI 输入' });

    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
      await Promise.resolve();
    });

    // 当前模型（设置中的 gpt-4.1-mini，不在发现列表中）置顶补入，其后为发现列表排序。
    const options = await waitFor(() => {
      const nodes = screen.getAllByTestId('ai-chat-model-option');
      const ids = nodes.map((node) => node.dataset.modelId);
      expect(ids).toEqual(['gpt-4.1-mini', 'Qwen/Qwen3-8B', 'THUDM/GLM-4-9B']);
      return nodes;
    });
    expect(options[0].dataset.current).toBe('true');
    expect(options[0]).toHaveTextContent('当前');
  });

  it('uses a global toast instead of an inline success alert after confirming a task candidate', async () => {
    const showGlobalToastSpy = vi.spyOn(globalToast, 'showGlobalToast').mockImplementation(() => {});
    confirmTaskCandidateMock.mockResolvedValue({ task: { id: 'created-task-1', title: 'Created task' }, tasks: [], created: true });

    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: 'Candidate task',
          isDailyPlan: false,
        },
      ],
    }));

    const { container } = renderPage({ surfaceMode: 'workbench' });

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    const sendButton = await findMainParseActionButton();

    await submitMainParseInput(input, sendButton as HTMLButtonElement, 'turn this note into a task');

    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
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

  it('restores unsent chat composer and inspector UI state from the local draft', async () => {
    localStorage.setItem(
      AI_ASSISTANT_DRAFT_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        scopes: {
          'source:ai-assistant': createStoredDraftSnapshot({
            input: '',
            clarificationThread: {
              baseInput: '',
              followUps: [],
            },
            parseResult: null,
            chatComposerText: '还没发送的对话草稿',
            chatInspectorOpen: true,
            chatInspectorSelection: {
              tab: 'history',
            },
          }),
        },
      }),
    );

    renderPage({ surfaceMode: 'workbench' });

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'AI 输入' })).toHaveValue('还没发送的对话草稿');
    });
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: '历史', selected: true })).toBeInTheDocument();
    });
  });

  it('retries the last failed parse from the chat composer', async () => {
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

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    const sendButton = await findMainParseActionButton();

    await submitMainParseInput(input, sendButton as HTMLButtonElement, 'retry this parse');

    await waitFor(() => {
      expect(screen.getAllByText('AI 服务返回的数据格式异常，请稍后重试。').length).toBeGreaterThan(0);
    });

    // 首条消息后壳层从启动态切入对话态，composer 重挂载，重新查询后再发送。
    const retryInput = screen.getByRole('textbox', { name: 'AI 输入' });
    await changeWithAct(retryInput, { value: 'retry this parse' });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          input: 'retry this parse',
        }),
        expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }),
      );
    });
    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
    expect(await screen.findByText('Retried task')).toBeInTheDocument();
  });

  it('shows task date tags as today, tomorrow, or an explicit date based on the active anchor date', async () => {
    const { container } = await parseIntoWorkbench({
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
    }, {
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

    expect(await screen.findByText('Today task')).toBeInTheDocument();

    const tagTexts = Array.from(container.querySelectorAll('.lm-ds-tag, .ant-tag'))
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

    // 正式版工作台不再有「AI 助手」页头大标题，以工作台区域挂载为就绪信号。
    expect(await screen.findByRole('region', { name: 'AI 对话工作台' })).toBeInTheDocument();
    await findMainParseActionButton();

    expect(screen.queryByTestId('ai-entry-context-banner')).not.toBeInTheDocument();
    expect(screen.queryByText('结合课程、任务、周回顾和已确认记忆生成建议。')).not.toBeInTheDocument();
    expect(screen.queryByText('这里会显示已确认和待确认的长期记忆。')).not.toBeInTheDocument();
    expect(screen.queryByText('基于已确认记忆和近期记录做本地回看。')).not.toBeInTheDocument();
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

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    const sendButton = await findMainParseActionButton();

    await submitMainParseInput(input, sendButton as HTMLButtonElement, 'turn this note into a task');

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
        input: 'turn this note into a task',
      }), expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }));
    });
    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
    expect(await screen.findByText('Candidate task')).toBeInTheDocument();
  });

  it('retries the failed clarification through the chat stream with the supplemental context', async () => {
    parseInputMock
      .mockResolvedValueOnce(createParseSuccessResult({
        clarifications: ['请补充这件事的安排时间'],
        clarificationQuestions: [
          {
            id: 'question-1',
            question: '什么时候联系导师？',
            selectionMode: 'single',
            options: [
              {
                id: 'option-1',
                label: '明天下午',
                contextAppend: '明天下午',
              },
            ],
          },
        ],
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

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    const sendButton = await findMainParseActionButton();

    await submitMainParseInput(input, sendButton as HTMLButtonElement, '帮我安排联系导师');

    // 澄清问题静态化呈现在流内，输入框上方 dock 是唯一回答入口：自由补充作为新消息重新解析。
    const clarificationStream = await screen.findByTestId('ai-chat-stream');
    expect(
      await within(clarificationStream).findByText('什么时候联系导师？'),
    ).toBeInTheDocument();
    const clarificationDock = await screen.findByTestId('ai-chat-clarification-dock');
    await changeWithAct(within(clarificationDock).getByLabelText('补充回答 什么时候联系导师？'), {
      value: '明天下午三点',
    });
    await clickWithAct(within(clarificationDock).getByTestId('ai-chat-dock-submit'));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          input: '明天下午三点',
        }),
        expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }),
      );
    });

    await waitFor(() => {
      expect(screen.getAllByText('AI 服务返回的数据格式异常，请稍后重试。').length).toBeGreaterThan(0);
    });

    // 回答后该澄清已标记 answered（dock 与流内卡均不再提供第二次回答入口）；
    // 失败轮的重试等价于把补充回答原样重发（重试按钮走同一 sendMessage 链路）。
    expect(screen.queryByTestId('ai-chat-clarification-dock')).not.toBeInTheDocument();
    await clickWithAct(await screen.findByRole('button', { name: '重试' }));

    await waitFor(() => {
      expect(parseInputMock).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          input: '明天下午三点',
        }),
        expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }),
      );
    });

    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
    expect(await screen.findByText('Clarified task')).toBeInTheDocument();
  });

  it('shows clarification questions read-only in the candidates tab while the dock stays the only answer entry', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        { title: '联系导师', isDailyPlan: false },
      ],
      clarificationQuestions: [
        {
          id: 'question-1',
          question: '什么时候联系导师？',
          selectionMode: 'single',
          options: [
            { id: 'option-1', label: '明天下午', contextAppend: '明天下午' },
          ],
        },
      ],
    }));

    renderPage({ surfaceMode: 'workbench' });

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    await changeWithAct(input, { value: '帮我安排联系导师' });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    // 回答入口唯一：dock 提供交互。
    expect(await screen.findByTestId('ai-chat-clarification-dock')).toBeInTheDocument();

    // 详情栏候选页签：同一问题只读展示，无可点选控件、无追问输入。
    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
    const readonlyQuestions = await screen.findAllByTestId('ai-clarification-readonly-question');
    expect(readonlyQuestions[0]).toHaveAttribute('data-question-id', 'question-1');
    expect(readonlyQuestions[0]).toHaveTextContent('什么时候联系导师？');
    expect(screen.getByText('可选项：明天下午')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: '明天下午' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-follow-up-input')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-follow-up-submit')).not.toBeInTheDocument();
  });

  it('writes low-risk drawer summary drafts through candidate confirmation and shows undo affordance', async () => {
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      dailySummaryDraft: {
        appendText: 'Auto summary line',
      },
    }));

    renderPage({ surfaceMode: 'drawer' });

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    const sendButton = await findMainParseActionButton();

    await submitMainParseInput(input, sendButton as HTMLButtonElement, 'append this to today summary');

    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));

    await clickWithAct(await screen.findByRole('button', { name: '写入今日总结' }));

    await waitFor(() => {
      expect(appendDailySummaryDraftMock).toHaveBeenCalled();
    });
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
      expect(input.value).toBe('');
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
      expect(input.value).toBe('');
    });

    await changeWithAct(input, {
      value: '另外补一句新的总结',
    });
    // ComposerBar 受控输入在失焦时才把草稿提交给页面状态，这里模拟失焦完成编辑提交。
    await act(async () => {
      fireEvent.blur(input);
      await Promise.resolve();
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

  it('renders the chat shell without fixed full-height inline styles', async () => {
    renderPage({ surfaceMode: 'workbench' });

    const shell = await screen.findByRole('region', { name: 'AI 对话工作台' });
    expect(await screen.findByRole('button', { name: '发送' })).toBeInTheDocument();
    expect(screen.queryByText('全局对话')).not.toBeInTheDocument();
    expect(screen.getByTestId('ai-startup-dot-matrix')).toBeInTheDocument();

    // 防回归：壳层节点不得携带固定全高内联样式，布局全部交给样式表。
    expect(shell.getAttribute('style') ?? '').not.toContain('height');
    expect(
      shell.querySelector('.aiwb-stream')?.getAttribute('style') ?? '',
    ).not.toContain('height');
    expect(
      shell.querySelector('.aiwb-composer-zone')?.getAttribute('style') ?? '',
    ).not.toContain('height');
  });

  it('keeps the send button fully clickable with both side panes open in a 960px window', async () => {
    const originalWidth = window.innerWidth;
    window.innerWidth = 960;
    parseInputMock.mockResolvedValue(createParseSuccessResult({}));

    try {
      renderPage({ surfaceMode: 'workbench' });

      const sidebar = await screen.findByTestId('ai-chat-sidebar');
      const inspector = screen.getByTestId('ai-chat-inspector');
      expect(sidebar).toHaveAttribute('data-open', 'true');
      expect(inspector).toHaveAttribute('data-open', 'false');
      await clickWithAct(screen.getByTestId('ai-topbar-inspector-toggle'));
      expect(inspector).toHaveAttribute('data-open', 'true');

      const input = screen.getByRole('textbox', { name: 'AI 输入' });
      const sendButton = screen.getByRole('button', { name: '发送' });
      expect(sendButton).toBeVisible();

      await submitMainParseInput(input, sendButton as HTMLButtonElement, '窄窗里也要能发送');

      await waitFor(() => {
        expect(parseInputMock).toHaveBeenCalledWith(
          expect.objectContaining({ input: '窄窗里也要能发送' }),
          expect.objectContaining({ runId: expect.stringMatching(/^ai-run:/) }),
        );
      });
    } finally {
      window.innerWidth = originalWidth;
    }
  });

  it('passes edited task candidate timing and color fields to task confirmation', async () => {
    confirmTaskCandidateMock.mockResolvedValue({ task: { id: 'created-task-1', title: 'Created task' }, tasks: [], created: true });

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
    confirmTaskCandidateMock.mockResolvedValue({ task: { id: 'created-task-1', title: 'Created task' }, tasks: [], created: true });

    parseInputMock.mockResolvedValue(createParseSuccessResult({
      tasks: [
        {
          title: 'Candidate task',
          isDailyPlan: false,
        },
      ],
    }));

    const { container } = renderPage({ surfaceMode: 'workbench' });

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    const sendButton = await findMainParseActionButton();

    await submitMainParseInput(input, sendButton as HTMLButtonElement, 'turn this note into a task');

    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
    expect(await screen.findByText('Candidate task')).toBeInTheDocument();

    const streamNode = screen.getByTestId('ai-chat-stream');

    expect(container.querySelectorAll('.ant-alert')).toHaveLength(0);

    await clickWithAct(screen.getByRole('button', { name: '创建任务' }));

    await waitFor(() => {
      expect(confirmTaskCandidateMock).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.queryByText('Candidate task')).not.toBeInTheDocument();
    });

    expect(screen.getByTestId('ai-chat-stream')).toBe(streamNode);
    expect(container.querySelectorAll('.ant-alert')).toHaveLength(0);
  });

  it('keeps the parse input interactive while confirming a task candidate', async () => {
    let resolveConfirmation: ((value: { task: { id: string; title: string }; tasks: [] }) => void) | undefined;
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

    resolveConfirmation?.({ task: { id: 'created-task-1', title: 'Candidate task' }, tasks: [] });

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
    confirmTaskCandidateMock.mockResolvedValue({ task: { id: 'created-task-1', title: 'Created task' }, tasks: [], created: true });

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

  it('keeps a focus candidate visible when confirmation fails', async () => {
    confirmFocusCandidateMock.mockRejectedValueOnce(new Error('focus write failed'));

    await parseIntoWorkbench({
      focusCandidates: [
        {
          date: '2026-04-18',
          startTime: '14:00',
          endTime: '14:30',
          duration: 30,
          tag: 'Focus block',
        },
      ],
    });

    expect(await screen.findByText('专注补记候选')).toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: '补记专注' }));

    expect(await screen.findByText('focus write failed')).toBeInTheDocument();
    expect(screen.getByText('Focus block')).toBeInTheDocument();
    expect(screen.getByText('专注补记候选')).toBeInTheDocument();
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

  it('shows a validation reason for sleep candidates and allows confirmation after editing the time fields', async () => {
    await parseIntoWorkbench({
      sleepCandidate: {
        date: '2026-04-18',
      },
    });

    expect(await screen.findByText('睡眠候选')).toBeInTheDocument();
    expect(screen.getByText('缺少入睡和起床时间')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '记录睡眠' })).toBeDisabled();

    await clickWithAct(screen.getByTestId('ai-sleep-toggle-edit'));
    await changeWithAct(getNestedInput(screen.getByTestId('ai-sleep-bedtime-edit')), { value: '23:30' });
    await changeWithAct(getNestedInput(screen.getByTestId('ai-sleep-waketime-edit')), { value: '07:00' });

    expect(screen.getByRole('button', { name: '记录睡眠' })).toBeEnabled();
    await clickWithAct(screen.getByRole('button', { name: '记录睡眠' }));

    await waitFor(() => {
      expect(confirmSleepCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          bedtime: '23:30',
          wakeTime: '07:00',
        }),
        expect.any(Object),
      );
    });
  });

  it('keeps a sleep candidate visible when confirmation fails', async () => {
    confirmSleepCandidateMock.mockRejectedValueOnce(new Error('sleep write failed'));

    await parseIntoWorkbench({
      sleepCandidate: {
        date: '2026-04-18',
        bedtime: '23:30',
        wakeTime: '07:30',
      },
    });

    expect(await screen.findByText('睡眠候选')).toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: '记录睡眠' }));

    expect(await screen.findByText('sleep write failed')).toBeInTheDocument();
    expect(screen.getByText('入睡 23:30')).toBeInTheDocument();
    expect(screen.getByText('睡眠候选')).toBeInTheDocument();
  });

  it('keeps a habit record candidate visible when confirmation fails', async () => {
    confirmHabitRecordCandidateMock.mockRejectedValueOnce(new Error('habit record write failed'));

    await parseIntoWorkbench({
      habitRecordCandidates: [
        {
          habitTargetHint: '睡前复盘',
          selectedHabitId: 'habit-1',
          value: 1,
        },
      ],
    });

    expect(await screen.findByText('习惯打卡候选')).toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: '记录习惯打卡' }));

    expect(await screen.findByText('habit record write failed')).toBeInTheDocument();
    expect(screen.getByText('线索: 睡前复盘')).toBeInTheDocument();
    expect(screen.getByText('习惯打卡候选')).toBeInTheDocument();
  });

  it('keeps a habit candidate visible when confirmation fails', async () => {
    confirmHabitCandidateMock.mockRejectedValueOnce(new Error('habit write failed'));

    await parseIntoWorkbench({
      habitCandidates: [
        {
          title: '晚间拉伸',
          type: 'time',
          goal: 15,
          unit: '分钟',
          frequency: {
            type: 'daily',
          },
        },
      ],
    });

    expect(await screen.findByText('新习惯候选')).toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: '创建习惯' }));

    expect(await screen.findByText('habit write failed')).toBeInTheDocument();
    expect(screen.getByText('晚间拉伸')).toBeInTheDocument();
    expect(screen.getByText('新习惯候选')).toBeInTheDocument();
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

    expect(await screen.findByText('今日总结草稿')).toBeInTheDocument();
    // 2026-11-12 可见性一致性：有内容草稿不再展示「（不展示到日记库）」标题承诺。
    expect(screen.queryByText('今日总结草稿（不展示到日记库）')).toBeNull();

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

  it('keeps a diet candidate visible when confirmation fails', async () => {
    confirmDietCandidateMock.mockRejectedValueOnce(new Error('diet write failed'));

    await parseIntoWorkbench({
      dietCandidates: [
        {
          date: '2026-04-18',
          time: '12:00',
          mealType: 'lunch',
          name: 'Chicken salad',
        },
      ],
    });

    expect(await screen.findByText('饮食候选')).toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: '记录饮食' }));

    expect(await screen.findByText('diet write failed')).toBeInTheDocument();
    expect(screen.getByText('Chicken salad')).toBeInTheDocument();
    expect(screen.getByText('饮食候选')).toBeInTheDocument();
  });

  it('shows a validation reason for diet candidates and allows confirmation after editing the name', async () => {
    await parseIntoWorkbench({
      dietCandidates: [
        {
          date: '2026-04-18',
          time: '12:00',
          mealType: 'lunch',
          name: '   ',
        },
      ],
    });

    expect(await screen.findByText('饮食候选')).toBeInTheDocument();
    expect(screen.getByText('缺少饮食名称')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '记录饮食' })).toBeDisabled();

    await clickWithAct(screen.getByTestId('ai-diet-toggle-edit-0'));
    await changeWithAct(screen.getByTestId('ai-diet-name-0'), { value: 'Chicken salad' });

    expect(screen.getByRole('button', { name: '记录饮食' })).toBeEnabled();
    await clickWithAct(screen.getByRole('button', { name: '记录饮食' }));

    await waitFor(() => {
      expect(confirmDietCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Chicken salad',
        }),
        expect.any(Object),
      );
    });
  });

  it('keeps a water candidate visible when confirmation fails', async () => {
    confirmWaterCandidateMock.mockRejectedValueOnce(new Error('water write failed'));

    await parseIntoWorkbench({
      waterCandidate: {
        date: '2026-04-18',
        intakes: [
          {
            amount: 300,
            time: '09:00',
          },
        ],
      },
    });

    expect(await screen.findByText('饮水候选')).toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: '记录饮水' }));

    expect(await screen.findByText('water write failed')).toBeInTheDocument();
    expect(screen.getByText('300 ml')).toBeInTheDocument();
    expect(screen.getByText('饮水候选')).toBeInTheDocument();
  });

  it('shows a validation reason for water candidates and allows confirmation after adding an intake', async () => {
    await parseIntoWorkbench({
      waterCandidate: {
        date: '2026-04-18',
        intakes: [],
      },
    });

    expect(await screen.findByText('饮水候选')).toBeInTheDocument();
    expect(screen.getByText('缺少可写入的饮水量')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '记录饮水' })).toBeDisabled();

    await clickWithAct(screen.getByTestId('ai-water-toggle-edit'));
    await clickWithAct(screen.getByTestId('ai-water-add-intake'));
    await changeWithAct(getNestedInput(screen.getByTestId('ai-water-intake-amount-0')), { value: '300' });

    expect(screen.getByRole('button', { name: '记录饮水' })).toBeEnabled();
    await clickWithAct(screen.getByRole('button', { name: '记录饮水' }));

    await waitFor(() => {
      expect(confirmWaterCandidateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          intakes: [
            expect.objectContaining({
              amount: 300,
            }),
          ],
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
      .querySelector('.aiwb-candidate-section--compact')
      ?.querySelector('button.lm-ds-btn--primary') as HTMLButtonElement | null;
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

  it('keeps a daily summary draft visible when the journal write fails', async () => {
    // 2026-11-12 写入失败防线：命令层把 success:false 转成异常后，
    // 页面必须展示失败反馈且草稿卡保留（不得移卡假成功）。
    appendDailySummaryDraftMock.mockRejectedValueOnce(new Error('日记写入失败'));

    await parseIntoWorkbench({
      dailySummaryDraft: {
        appendText: '下午开始搭 AI 助手页面。',
      },
    });

    expect(await screen.findByText('今日总结草稿')).toBeInTheDocument();
    await clickWithAct(screen.getByRole('button', { name: '写入今日总结' }));

    expect(await screen.findByText('日记写入失败')).toBeInTheDocument();
    expect(screen.getByText('今日总结草稿')).toBeInTheDocument();
    expect(screen.getByText('下午开始搭 AI 助手页面。')).toBeInTheDocument();
  });

  it('shows a cross-day notice when confirming a draft parsed on an earlier day', async () => {
    // 2026-11-12 跨日草稿提示：草稿候选没有日期字段，确认恒写入「今天」；
    // 跨零点后确认昨轮草稿必须提示写入日期，避免「昨晚的内容写进今天」错位。
    // 用 visibility-only 草稿构造（有文本草稿在抽屉面会被低风险自动执行掉）。
    vi.useFakeTimers({ now: new Date('2026-11-09T22:00:00'), shouldAdvanceTime: true });
    try {
      parseInputMock.mockResolvedValue({
        ...createParseSuccessResult({
          dailySummaryDraft: { appendText: '', showInLibrary: false },
        }),
        parsedAt: '2026-11-09T22:00:00.000Z',
      });
      renderPage({ surfaceMode: 'drawer' });

      const input = await screen.findByRole('textbox', { name: 'AI 输入' });
      const sendButton = await findMainParseActionButton();
      await submitMainParseInput(input, sendButton as HTMLButtonElement, '把这条隐藏');

      await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
      // 解析当天：解析时间与生效日期同日，不提示。
      expect(screen.queryByTestId('ai-restored-draft-date-notice')).toBeNull();

      // 跨零点 + 窗口重新可见 → 生效日期翻到今天 → 主动提示写入日期。
      vi.setSystemTime(new Date('2026-11-10T09:00:00'));
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });

      expect(await screen.findByTestId('ai-restored-draft-date-notice')).toBeInTheDocument();

      await clickWithAct(screen.getByRole('button', { name: '写入今日总结' }));
      expect(appendDailySummaryDraftMock).toHaveBeenCalledWith(
        expect.objectContaining({ appendText: '' }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not show the cross-day notice for a draft parsed today', async () => {
    parseInputMock.mockResolvedValue({
      ...createParseSuccessResult({
        dailySummaryDraft: { appendText: '', showInLibrary: false },
      }),
      parsedAt: new Date().toISOString(),
    });
    renderPage({ surfaceMode: 'drawer' });

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    const sendButton = await findMainParseActionButton();
    await submitMainParseInput(input, sendButton as HTMLButtonElement, '把这条隐藏');

    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));
    expect(screen.queryByTestId('ai-restored-draft-date-notice')).toBeNull();
  });

  it('passes non-empty daily summary drafts with inherited visibility during confirmation', async () => {
    // 2026-11-12 可见性一致性：有内容草稿不再写 showInLibrary=false（该标记
    // 只对空日记生效），确认时传 undefined 沿用目标日记现状。
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      dailySummaryDraft: {
        appendText: 'Auto summary line',
        showInLibrary: false,
      },
    }));

    renderPage({ surfaceMode: 'drawer' });

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    const sendButton = await findMainParseActionButton();

    await submitMainParseInput(
      input,
      sendButton as HTMLButtonElement,
      'append this to today summary but keep it hidden',
    );

    await clickWithAct(await screen.findByRole('tab', { name: '候选' }));

    await clickWithAct(await screen.findByRole('button', { name: '写入今日总结' }));

    await waitFor(() => {
      expect(appendDailySummaryDraftMock).toHaveBeenCalledWith({
        date: expect.any(String),
        appendText: 'Auto summary line',
        showInLibrary: undefined,
      });
    });
  });
});

describe('AI 助手工作过程：思考过程与工具页签', () => {
  // 与 AIAssistantPage describe 同款环境：设置快照、密钥状态与 electronAPI 持久化 mock。
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot());
    readStatusMock.mockResolvedValue(createSecretStatus());
    runFreeformChatMock.mockResolvedValue(createFreeformChatSuccessResult());
    aiModelDiscoveryListModelsMock.mockResolvedValue(createModelDiscoveryResult());
    readAllTasksMock.mockResolvedValue([]);
    findByIdTaskMock.mockResolvedValue(undefined);
    readAllJournalsMock.mockResolvedValue({});
    readAllWeeklyReviewsMock.mockResolvedValue([]);
    readAllMemoryCardsMock.mockResolvedValue([]);
    cancelRunMock.mockResolvedValue(true);
    let snapshot = createDefaultDbSnapshot();
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        snapshot = {
          ...snapshot,
          [key]: value,
        };
        return snapshot;
      }),
    };
  });

  it('自由对话回复带思考内容时消息流出现可展开的思考过程步骤', async () => {
    runFreeformChatMock.mockResolvedValue({
      ...createFreeformChatSuccessResult('这是助手的自由回复。'),
      reasoning: '对话前的思考',
    });
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    renderPage({ surfaceMode: 'workbench' });

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '你好',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    expect(await screen.findByText('这是助手的自由回复。')).toBeInTheDocument();
    expect(screen.getByText('工作过程 · 1 步')).toBeInTheDocument();

    // 已完成回复默认收起工作过程，点击展开后思考步骤可见。
    expect(screen.getByRole('button', { name: '展开工作过程' })).toHaveAttribute('aria-expanded', 'false');
    await clickWithAct(screen.getByRole('button', { name: '展开工作过程' }));
    await clickWithAct(screen.getByRole('button', { name: '展开思考过程' }));

    expect(screen.getByText('思考过程')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '思考过程内容' })).toHaveTextContent('对话前的思考');
  });

  it('流式轮次占位与正式消息共用同一 id：收口原地替换不重挂载（assistantMessageId 透传编排器）', async () => {
    // 开启流式开关：控制器生成占位消息与预指定的正式 assistant 消息 id。
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot({ enableStreaming: true }));
    let releaseFreeform: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseFreeform = resolve;
    });
    runFreeformChatMock.mockImplementation(async () => {
      await gate;
      return createFreeformChatSuccessResult();
    });
    parseInputMock.mockResolvedValue(createParseSuccessResult());

    renderPage({ surfaceMode: 'workbench' });

    await changeWithAct(await screen.findByRole('textbox', { name: 'AI 输入' }), {
      value: '你好',
    });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    // in-flight：流式占位消息出现，data-message-id 为控制器预指定的 ai-chat: 前缀 id。
    const pending = await screen.findByTestId('ai-chat-streaming-empty');
    const placeholderArticle = pending.closest('article');
    const placeholderId = placeholderArticle?.getAttribute('data-message-id') ?? '';
    expect(placeholderId).toMatch(/^ai-chat:/);

    // 正式回复消息的 id 与占位一致，当且仅当页面把 streamHandle.assistantMessageId
    // 透传给了编排器（否则编排器自生成的 id 后缀必不相同）——同 id 即透传证明。
    await act(async () => {
      releaseFreeform?.();
    });
    expect(await screen.findByText('这是助手的自由回复。')).toBeInTheDocument();

    const finalArticle = screen.getByText('这是助手的自由回复。').closest('article');
    expect(finalArticle?.getAttribute('data-message-id')).toBe(placeholderId);
    // 同一 DOM 节点保留：收口原地替换，未发生重挂载。
    expect(finalArticle).toBe(placeholderArticle);
  });

  it('工具 chip 点击后在详情栏工具页签展示该次调用详情', async () => {
    const session = createPersistedChatSession();
    const snapshot = createDefaultDbSnapshot({
      aiChatSessions: [session],
      aiChatMessages: [
        createPersistedChatMessage({
          id: 'persisted-message-search',
          role: 'assistant',
          text: '最新建议仍然强调固定作息。',
          blocks: [
            {
              kind: 'tool-call',
              toolCalls: [{
                id: 'persisted-tool-1',
                toolName: '联网搜索',
                status: 'succeeded',
                startedAt: '2026-05-24T09:00:00.000Z',
                finishedAt: '2026-05-24T09:00:05.000Z',
                argumentSummary: '番茄工作法 最新实践',
                resultSummary: '3 条来源',
                externalDataUsed: true,
              }],
            },
            { kind: 'text', text: '最新建议仍然强调固定作息。' },
          ],
        }),
      ],
    });
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => snapshot),
      dbUpdate: vi.fn(async () => snapshot),
    };

    renderPage({ surfaceMode: 'workbench' });

    expect(await screen.findByText('最新建议仍然强调固定作息。')).toBeInTheDocument();
    // 已完成回复默认收起工作过程，点击展开后再展开处理步骤。
    expect(screen.getByRole('button', { name: '展开工作过程' })).toHaveAttribute('aria-expanded', 'false');
    await clickWithAct(screen.getByRole('button', { name: '展开工作过程' }));
    await clickWithAct(screen.getByRole('button', { name: '展开处理步骤' }));

    // 处理步骤只在上方工作过程内静态展示，右栏不再提供工具页签。
    expect(screen.getByText('3 条来源')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '工具' })).toBeNull();
    expect(screen.queryByTestId('ai-inspector-tab-tools')).toBeNull();
  });
});

describe('包3 G6：AI 页无入口日期跨天自动翻日', () => {
  it('无入口日期时隐藏无交互日期胶囊，且发送锚点随真实今天跨天更新', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-09T10:00:00'), shouldAdvanceTime: true });
    parseInputMock.mockResolvedValue(createParseSuccessResult({}));
    try {
      renderPage();

      await waitFor(() => {
        expect(screen.getByRole('textbox', { name: 'AI 输入' })).toBeInTheDocument();
      });
      expect(document.querySelector('.aiwb-header-bar')).toBeNull();

      // 系统时间跨天 + 窗口重新可见 → 实际请求锚点日期更新为当天。
      vi.setSystemTime(new Date('2026-11-10T10:00:00'));
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await submitMainParseInput(
        screen.getByRole('textbox', { name: 'AI 输入' }),
        screen.getByRole('button', { name: '发送' }) as HTMLButtonElement,
        '今天记录一下',
      );
      await waitFor(() => {
        expect(parseInputMock).toHaveBeenCalledWith(
          expect.objectContaining({
            context: expect.objectContaining({ activeDate: '2026-11-10' }),
          }),
          expect.anything(),
        );
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('带入口日期时锚点冻结在入口日期，不随真实今天翻日', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-09T10:00:00'), shouldAdvanceTime: true });
    parseInputMock.mockResolvedValue(createParseSuccessResult({}));
    try {
      renderPage({
        entryContext: {
          source: 'daily-summary',
          currentPage: 'daily-summary',
          description: '每日总结陪跑',
          activeDate: '2026-11-05',
        },
      });

      await waitFor(() => {
        expect(screen.getByRole('textbox', { name: 'AI 输入' })).toBeInTheDocument();
      });
      expect(document.querySelector('.aiwb-header-bar')).toBeNull();

      vi.setSystemTime(new Date('2026-11-10T10:00:00'));
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await submitMainParseInput(
        screen.getByRole('textbox', { name: 'AI 输入' }),
        screen.getByRole('button', { name: '发送' }) as HTMLButtonElement,
        '帮我看看那天',
      );
      await waitFor(() => {
        expect(parseInputMock).toHaveBeenCalledWith(
          expect.objectContaining({
            context: expect.objectContaining({ activeDate: '2026-11-05' }),
          }),
          expect.anything(),
        );
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('阶段 3：AI 顶栏记忆中心与工作台切换入口', () => {
  it('顶栏记忆中心读取真实记忆数量并联动依据页签，工作台按钮可收起/展开右栏，且发送钮不设 disabled', async () => {
    readAllMemoryCardsMock.mockResolvedValueOnce([
      {
        id: 'mem-1',
        title: '晚间复盘习惯',
        summary: '习惯晚上 9 点复盘',
        kind: 'routine',
        status: 'active',
        riskLevel: 'low',
        confidence: 0.9,
        sourceRefs: [],
        createdAt: '2026-11-01T10:00:00.000Z',
        updatedAt: '2026-11-01T10:00:00.000Z',
      },
    ]);

    renderPage({ surfaceMode: 'workbench' });

    const memoryBtn = await screen.findByTestId('ai-topbar-memory-btn');
    const workbenchToggle = screen.getByTestId('ai-topbar-inspector-toggle');
    const inspectorAside = screen.getByTestId('ai-chat-inspector');
    expect(memoryBtn).toHaveAttribute('aria-label', '记忆与画像');
    expect(screen.queryByTestId('ai-topbar-settings-btn')).toBeNull();
    await waitFor(() => {
      expect(memoryBtn).toHaveTextContent('1');
    });

    const sidebarToggle = screen.getByTestId('ai-chat-sidebar-toggle');
    expect(sidebarToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');
    expect(memoryBtn.querySelector('svg')).toHaveAttribute('data-figma-icon', 'memory-stack');
    expect(workbenchToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'appstore');

    await clickWithAct(sidebarToggle);
    expect(sidebarToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left');
    await clickWithAct(sidebarToggle);
    expect(sidebarToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');

    // 打开独立「记忆与画像」弹窗时，右侧工作台保持关闭、两颗按钮互不干扰，且以图标中空/实心切换体现状态。
    await clickWithAct(memoryBtn);
    const memoryModal = await screen.findByTestId('ai-memory-center-modal');
    expect(within(memoryModal).getByText('晚间复盘习惯')).toBeInTheDocument();
    expect(inspectorAside).toHaveAttribute('data-open', 'false');
    expect(memoryBtn).toHaveAttribute('aria-expanded', 'true');
    expect(memoryBtn.querySelector('svg')).toHaveAttribute('data-figma-icon', 'memory-stack-filled');
    expect(workbenchToggle).toHaveAttribute('aria-expanded', 'false');
    expect(workbenchToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'appstore');

    await clickWithAct(within(memoryModal).getByRole('button', { name: '关闭弹窗' }));
    await waitFor(() => {
      expect(screen.queryByTestId('ai-memory-center-modal')).toBeNull();
    });
    expect(memoryBtn.querySelector('svg')).toHaveAttribute('data-figma-icon', 'memory-stack');

    await clickWithAct(workbenchToggle);
    expect(inspectorAside).toHaveAttribute('data-open', 'true');
    expect(workbenchToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'appstore-filled');

    // 4 个页签位于右栏头部，展开与收起仅保留顶栏工作台图标按钮这一处入口。
    const inspectorHeader = document.querySelector('.aiwb-panel__head') as HTMLElement;
    expect(inspectorHeader).not.toBeNull();
    expect(within(inspectorHeader).getAllByRole('tab')).toHaveLength(4);
    expect(screen.queryByTestId('ai-inspector-collapse-toggle')).toBeNull();
    expect(screen.queryByTestId('ai-inspector-expand-toggle')).toBeNull();

    await clickWithAct(workbenchToggle);
    expect(inspectorAside).toHaveAttribute('data-open', 'false');
    expect(workbenchToggle).toHaveAttribute('aria-expanded', 'false');
    expect(workbenchToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'appstore');

    await clickWithAct(workbenchToggle);
    expect(inspectorAside).toHaveAttribute('data-open', 'true');
    expect(workbenchToggle).toHaveAttribute('aria-expanded', 'true');
    expect(workbenchToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'appstore-filled');

    expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled();
  });
});

describe('AI 助手 M1/M2：停止生成与忙碌期保草稿', () => {
  let dbSnapshotRef: { current: ReturnType<typeof createDefaultDbSnapshot> };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot());
    readStatusMock.mockResolvedValue(createSecretStatus());
    runFreeformChatMock.mockResolvedValue(createFreeformChatSuccessResult());
    parseInputMock.mockResolvedValue(createParseSuccessResult());
    aiModelDiscoveryListModelsMock.mockResolvedValue(createModelDiscoveryResult());
    readAllTasksMock.mockResolvedValue([]);
    findByIdTaskMock.mockResolvedValue(undefined);
    readAllJournalsMock.mockResolvedValue({});
    readAllWeeklyReviewsMock.mockResolvedValue([]);
    readAllMemoryCardsMock.mockResolvedValue([]);
    cancelRunMock.mockResolvedValue(true);
    dbSnapshotRef = { current: createDefaultDbSnapshot() };
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshotRef.current),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        dbSnapshotRef.current = {
          ...dbSnapshotRef.current,
          [key]: value,
        };
        return dbSnapshotRef.current;
      }),
    };
  });

  it('M2：AI 忙碌期间按回车键不触发发送，完整保留预输入草稿', async () => {
    let releaseFreeform: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseFreeform = resolve;
    });
    runFreeformChatMock.mockImplementation(async () => {
      await gate;
      return createFreeformChatSuccessResult('这是首轮完整答复。');
    });

    renderPage({ surfaceMode: 'workbench' });

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    await changeWithAct(input, { value: '你好' });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    const stopBtn = await screen.findByTestId('ai-chat-stop');
    expect(stopBtn).toHaveAttribute('aria-label', '停止生成');
    expect(stopBtn).not.toBeDisabled();

    // 生成期间提前输入下一句并按回车，不触发新发送、不清空草稿。
    await changeWithAct(input, { value: '提前准备的下一句' });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      await Promise.resolve();
    });

    expect(runFreeformChatMock).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue('提前准备的下一句');

    await act(async () => {
      releaseFreeform?.();
    });

    expect(await screen.findByText('这是首轮完整答复。')).toBeInTheDocument();
    expect(runFreeformChatMock).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue('提前准备的下一句');
  });

  it('M1 流式有正文停止：通知 cancelRun、保留已输出正文与提醒并解锁且忽略晚到结果', async () => {
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot({ enableStreaming: true }));
    let releaseFreeform: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseFreeform = resolve;
    });
    let capturedRunId = '';
    runFreeformChatMock.mockImplementation(async (_req, stream) => {
      capturedRunId = stream?.runId ?? '';
      stream?.onDelta?.({
        runId: capturedRunId,
        kind: 'text-delta',
        payload: '已经写出的前半段回复',
      });
      await gate;
      return createFreeformChatSuccessResult('晚到的完整答复');
    });

    renderPage({ surfaceMode: 'workbench' });

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    await changeWithAct(input, { value: '你好' });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    expect(await screen.findByText(/已经写出的前半段回复/)).toBeInTheDocument();
    const stopBtn = await screen.findByTestId('ai-chat-stop');
    await clickWithAct(stopBtn);

    expect(cancelRunMock).toHaveBeenCalledWith(capturedRunId);
    expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled();
    expect(screen.queryByTestId('ai-chat-stop')).not.toBeInTheDocument();
    const chatStream = screen.getByTestId('ai-chat-stream');
    expect(within(chatStream).getByText('你好')).toBeInTheDocument();
    expect(within(chatStream).getByText(/已经写出的前半段回复/)).toBeInTheDocument();
    expect(within(chatStream).getByText(/已手动停止生成/)).toBeInTheDocument();

    await waitFor(() => {
      const persisted = dbSnapshotRef.current.aiChatMessages as Array<{ text?: string }>;
      expect(persisted.some((msg) => msg.text?.includes('已经写出的前半段回复'))).toBe(true);
    });

    await act(async () => {
      releaseFreeform?.();
      await Promise.resolve();
    });

    expect(screen.queryByText('晚到的完整答复')).not.toBeInTheDocument();
    const persisted = dbSnapshotRef.current.aiChatMessages as Array<{ text?: string }>;
    expect(persisted.some((msg) => msg.text === '晚到的完整答复')).toBe(false);
  });

  it('M1 无正文停止：保留用户消息与停止提示，晚到 parseInput 结果绝不落库或生成提案', async () => {
    let releaseParse: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseParse = resolve;
    });
    let capturedRunId = '';
    parseInputMock.mockImplementation(async (_req, stream) => {
      capturedRunId = stream?.runId ?? '';
      await gate;
      return createParseSuccessResult({
        tasks: [{ title: '不该被写入的任务', priority: 'low', isDailyPlan: false }],
      });
    });

    renderPage({ surfaceMode: 'workbench' });

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    await changeWithAct(input, { value: '帮我记录一个任务' });
    await clickWithAct(screen.getByRole('button', { name: '发送' }));

    const stopBtn = await screen.findByTestId('ai-chat-stop');
    await clickWithAct(stopBtn);

    expect(cancelRunMock).toHaveBeenCalledWith(capturedRunId);
    const chatStream = screen.getByTestId('ai-chat-stream');
    expect(await within(chatStream).findByText('已手动停止本次生成。')).toBeInTheDocument();
    expect(within(chatStream).getByText('帮我记录一个任务')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled();

    await act(async () => {
      releaseParse?.();
      await Promise.resolve();
    });

    expect(confirmTaskCandidateMock).not.toHaveBeenCalled();
    expect(screen.queryByText('不该被写入的任务')).not.toBeInTheDocument();
    expect(screen.getByText('已手动停止本次生成。')).toBeInTheDocument();
    const proposals = dbSnapshotRef.current.aiActionProposals as unknown[];
    expect(proposals).toEqual([]);
  });
});

describe('AI 助手第 4 批 M5：多轮意图上下文、coach 历史与取消竞态保护', () => {
  let dbSnapshotRef: { current: ReturnType<typeof createDefaultDbSnapshot> };

  const createCoachSuccessResult = (summary = '建议先把高数复习拆成 45 分钟一块。') => ({
    ok: true as const,
    providerPreset: 'openai' as const,
    providerKind: 'openai-compatible' as const,
    normalizedBaseUrl: 'https://api.openai.com/v1',
    normalizedModel: 'gpt-4.1-mini',
    surface: 'responses' as const,
    readiness: 'green' as const,
    coachedAt: '2026-04-18T08:30:00.000Z',
    latencyMs: 90,
    message: 'coach-complete',
    warnings: [],
    coached: {
      summary,
      suggestions: ['每天固定晚上复习 45 分钟'],
      clarifications: [],
      taskCandidates: [],
      taskUpdates: [],
      memoryDrafts: [],
    },
    error: null,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot());
    readStatusMock.mockResolvedValue(createSecretStatus());
    runCoachMock.mockResolvedValue(createCoachSuccessResult());
    runFreeformChatMock.mockResolvedValue(createFreeformChatSuccessResult());
    parseInputMock.mockResolvedValue(createParseSuccessResult());
    aiModelDiscoveryListModelsMock.mockResolvedValue(createModelDiscoveryResult());
    readAllTasksMock.mockResolvedValue([]);
    findByIdTaskMock.mockResolvedValue(undefined);
    readAllJournalsMock.mockResolvedValue({});
    readAllWeeklyReviewsMock.mockResolvedValue([]);
    readAllMemoryCardsMock.mockResolvedValue([]);
    cancelRunMock.mockResolvedValue(true);
    dbSnapshotRef = { current: createDefaultDbSnapshot() };
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshotRef.current),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        dbSnapshotRef.current = {
          ...dbSnapshotRef.current,
          [key]: value,
        };
        return dbSnapshotRef.current;
      }),
    };
  });

  const sendChatMessage = async (value: string) => {
    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    await changeWithAct(input, { value });
    const sendButton = await screen.findByRole('button', { name: '发送' });
    await clickWithAct(sendButton);
    await screen.findByRole('button', { name: '发送' });
    await flushReactWork();
  };

  it('advice 首轮持久化 lastRouteId 并带入次轮追问，coach 收到上轮对话 history', async () => {
    runCoachMock
      .mockResolvedValueOnce(createCoachSuccessResult('先把高数第 3 章拆成两步推进。'))
      .mockResolvedValueOnce(createCoachSuccessResult('具体可以先过例题 30 分钟，再做 15 分钟错题。'));

    renderPage({ surfaceMode: 'workbench' });

    await sendChatMessage('怎么调整学习计划？');
    expect(await screen.findByText('先把高数第 3 章拆成两步推进。')).toBeInTheDocument();
    expect(runCoachMock).toHaveBeenCalledTimes(1);

    const sessionsAfterTurn1 = dbSnapshotRef.current.aiChatSessions as Array<{ lastRouteId?: string | null }>;
    expect(sessionsAfterTurn1[0]?.lastRouteId).toBe('advice');

    await sendChatMessage('展开说说');
    expect(await screen.findByText('具体可以先过例题 30 分钟，再做 15 分钟错题。')).toBeInTheDocument();
    expect(runCoachMock).toHaveBeenCalledTimes(2);
    expect(parseInputMock).not.toHaveBeenCalled();
    expect(runCoachMock.mock.calls[1]?.[0]?.history).toEqual([
      { role: 'user', content: '怎么调整学习计划？' },
      { role: 'assistant', content: '先把高数第 3 章拆成两步推进。' },
    ]);
  });

  it('writing 续接「再短一点，30 字以内」，遇明确饮食记录「今天中午吃了鸡胸肉沙拉」立即退回 capture', async () => {
    runFreeformChatMock
      .mockResolvedValueOnce(createFreeformChatSuccessResult('这周作为大三学生，我在图书馆稳步推进课程与科研。'))
      .mockResolvedValueOnce(createFreeformChatSuccessResult('大三这周专注复习，稳步推进。'));
    parseInputMock.mockResolvedValue(createParseSuccessResult({
      dietCandidates: [{ mealType: 'lunch', name: '鸡胸肉沙拉' }],
    }));

    renderPage({ surfaceMode: 'workbench' });

    await sendChatMessage('帮我写一段 50 字以内的周记开头，我是大三学生');
    expect(await screen.findByText('这周作为大三学生，我在图书馆稳步推进课程与科研。')).toBeInTheDocument();
    expect(screen.queryByText('大三这周专注复习，稳步推进。')).toBeNull();

    await sendChatMessage('再短一点，30 字以内');
    expect(await screen.findByText('大三这周专注复习，稳步推进。')).toBeInTheDocument();
    expect(runFreeformChatMock).toHaveBeenCalledTimes(2);
    expect(runFreeformChatMock.mock.calls[1]?.[0]?.context?.contextSummary).toContain('写作类文本');
    expect(parseInputMock).not.toHaveBeenCalled();

    await sendChatMessage('今天中午吃了鸡胸肉沙拉');
    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledTimes(1);
      const sessions = dbSnapshotRef.current.aiChatSessions as Array<{ lastRouteId?: string | null }>;
      expect(sessions[0]?.lastRouteId).toBe('capture');
    });
  });

  it('清空上下文与新建会话均归零 lastRouteId，不再延展上一轮话题', async () => {
    renderPage({ surfaceMode: 'workbench' });

    await sendChatMessage('怎么调整学习计划？');
    expect(runCoachMock).toHaveBeenCalledTimes(1);

    await clickWithAct(screen.getByTestId('ai-composer-tools-trigger'));
    await clickWithAct(screen.getByRole('menuitem', { name: '清空上下文' }));

    await waitFor(() => {
      const sessions = dbSnapshotRef.current.aiChatSessions as Array<{ lastRouteId?: string | null }>;
      expect(sessions[0]?.lastRouteId).toBeNull();
    });

    await sendChatMessage('展开说说');
    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledTimes(1);
    });
    expect(runCoachMock).toHaveBeenCalledTimes(1);

    // 新建会话后再发短句，同样不延展之前会话的 advice。
    await sendChatMessage('怎么调整学习计划？');
    expect(runCoachMock).toHaveBeenCalledTimes(2);

    await clickWithAct(screen.getByTestId('ai-chat-sidebar-new'));
    await sendChatMessage('展开说说');
    await waitFor(() => {
      expect(parseInputMock).toHaveBeenCalledTimes(2);
    });
    expect(runCoachMock).toHaveBeenCalledTimes(2);
  });

  it('切换已有会话按 session.lastRouteId 恢复续接能力，取消在途回合不污染会话 lastRouteId', async () => {
    const writingSession = createPersistedChatSession({
      id: 'session-writing-history',
      title: '请假条草稿',
      lastRouteId: 'writing',
      updatedAt: '2026-05-24T08:00:00.000Z',
    });
    const adviceSession = createPersistedChatSession({
      id: 'session-advice-history',
      title: '学业规划',
      lastRouteId: 'advice',
      updatedAt: '2026-05-24T09:00:00.000Z',
    });
    dbSnapshotRef.current = createDefaultDbSnapshot({
      aiChatSessions: [adviceSession, writingSession],
      aiChatMessages: [
        createPersistedChatMessage({
          id: 'msg-advice-1',
          sessionId: adviceSession.id,
          text: '建议先完成高数作业',
          blocks: [{ kind: 'text', text: '建议先完成高数作业' }],
        }),
        createPersistedChatMessage({
          id: 'msg-writing-1',
          sessionId: writingSession.id,
          text: '请假条第一版正文',
          blocks: [{ kind: 'text', text: '请假条第一版正文' }],
        }),
      ],
    });

    renderPage({ surfaceMode: 'workbench' });
    expect(await screen.findByText('建议先完成高数作业')).toBeInTheDocument();

    // 切到带 lastRouteId='writing' 的会话，短句「太长了」直接续接 writing。
    const items = await screen.findAllByTestId('ai-chat-sidebar-item');
    const writingItem = items.find((item) => item.dataset.sessionId === writingSession.id);
    expect(writingItem).toBeDefined();
    await clickWithAct(writingItem!);
    expect(await screen.findByText('请假条第一版正文')).toBeInTheDocument();

    runFreeformChatMock.mockResolvedValueOnce(createFreeformChatSuccessResult('精简版请假条。'));
    await sendChatMessage('太长了');
    expect(await screen.findByText('精简版请假条。')).toBeInTheDocument();
    expect(runFreeformChatMock).toHaveBeenCalledTimes(1);
    expect(runFreeformChatMock.mock.calls[0]?.[0]?.context?.contextSummary).toContain('写作类文本');

    // 发起一条待解析录入并在途中点击停止：晚到结果不落库覆盖 session.lastRouteId。
    let releaseParse: (() => void) | null = null;
    parseInputMock.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        releaseParse = resolve;
      });
      return createParseSuccessResult({
        tasks: [{ title: '取消后的任务', isDailyPlan: false }],
      });
    });

    const input = await screen.findByRole('textbox', { name: 'AI 输入' });
    await changeWithAct(input, { value: '帮我记录明天去图书馆' });
    const sendButton = await screen.findByRole('button', { name: '发送' });
    await clickWithAct(sendButton);
    const stopBtn = await screen.findByTestId('ai-chat-stop');
    await clickWithAct(stopBtn);
    expect(await screen.findByText('已手动停止本次生成。')).toBeInTheDocument();

    await act(async () => {
      releaseParse?.();
      await Promise.resolve();
    });

    const persistedSessions = dbSnapshotRef.current.aiChatSessions as Array<{
      id: string;
      lastRouteId?: string | null;
    }>;
    const savedWriting = persistedSessions.find((item) => item.id === writingSession.id);
    expect(savedWriting?.lastRouteId).toBe('writing');
  });
});
