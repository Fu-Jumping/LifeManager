import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import type { AIConnectionValidationResult } from '../../shared/ai/providerTypes';
import type { AIReflectionLetterResponse, WeeklyReflectionPack } from '../../types/ai';
import type { ReflectionLetter } from '../../types';
import AIAssistantPage from './index';

const {
  readSettingsSnapshotMock,
  readStatusMock,
  readAllTasksMock,
  readAllJournalsMock,
  readAllWeeklyReviewsMock,
  readAllMemoryCardsMock,
  getDBMock,
  runReflectionMock,
  parseInputMock,
  runCoachMock,
  saveReflectionLetterMock,
  listActiveReflectionLettersMock,
  savedLettersHolder,
  updateReflectionLetterActionMock,
  executeAIActionProposalMock,
  undoAIActionExecutionMock,
  saveProposalsMock,
  saveExecutionMock,
  readAllExecutionsMock,
  updateProposalStatusMock,
  readActiveSessionsMock,
  readMessagesMock,
  readProposalsMock,
  readExecutionsMock,
  saveSessionMock,
  appendMessageMock,
} = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
  readStatusMock: vi.fn(),
  readAllTasksMock: vi.fn(async () => []),
  readAllJournalsMock: vi.fn(async () => ({})),
  readAllWeeklyReviewsMock: vi.fn(async () => []),
  readAllMemoryCardsMock: vi.fn(async () => []),
  getDBMock: vi.fn(),
  runReflectionMock: vi.fn(),
  parseInputMock: vi.fn(),
  runCoachMock: vi.fn(),
  saveReflectionLetterMock: vi.fn(),
  listActiveReflectionLettersMock: vi.fn(async () => []),
  savedLettersHolder: { items: [] as ReflectionLetter[] },
  updateReflectionLetterActionMock: vi.fn(),
  executeAIActionProposalMock: vi.fn(),
  undoAIActionExecutionMock: vi.fn(),
  saveProposalsMock: vi.fn(async () => []),
  saveExecutionMock: vi.fn(async () => []),
  readAllExecutionsMock: vi.fn(async () => []),
  updateProposalStatusMock: vi.fn(async () => []),
  readActiveSessionsMock: vi.fn(async () => []),
  readMessagesMock: vi.fn(async () => []),
  readProposalsMock: vi.fn(async () => []),
  readExecutionsMock: vi.fn(async () => []),
  saveSessionMock: vi.fn(async (session: unknown) => [session]),
  appendMessageMock: vi.fn(async (message: unknown) => [message]),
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

vi.mock('../../services/aiClient', () => ({
  aiClientService: {
    parseInput: parseInputMock,
    runCoach: runCoachMock,
    runReflection: runReflectionMock,
  },
}));

vi.mock('../../services/db', () => ({
  getDB: getDBMock,
}));

vi.mock('../../repositories/taskRepository', () => ({
  taskRepository: {
    readAll: readAllTasksMock,
    findById: vi.fn(async () => undefined),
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

vi.mock('../../repositories/aiMemoryRepository', () => ({
  aiMemoryRepository: {
    readAll: readAllMemoryCardsMock,
  },
}));

vi.mock('../../commands/reflectionLetters', () => ({
  saveReflectionLetter: saveReflectionLetterMock,
  listActiveReflectionLetters: listActiveReflectionLettersMock,
  updateReflectionLetterAction: updateReflectionLetterActionMock,
  getReflectionLetterByWeek: vi.fn(async () => undefined),
}));

vi.mock('../../services/aiActionExecutor', () => ({
  executeAIActionProposal: executeAIActionProposalMock,
  undoAIActionExecution: undoAIActionExecutionMock,
  // M7（2026-10-28）：风险裁决调用点改消费真实撤销信号；测试按「工具可撤销」放行。
  isAIActionToolUndoable: vi.fn(() => true),
}));

vi.mock('../../repositories/aiChatRepository', () => ({
  aiChatRepository: {
    readSessions: vi.fn(async () => []),
    readActiveSessions: readActiveSessionsMock,
    readMessages: readMessagesMock,
    readProposals: readProposalsMock,
    readExecutions: readExecutionsMock,
    readAllExecutions: readAllExecutionsMock,
    saveSession: saveSessionMock,
    archiveSession: vi.fn(async () => []),
    markContextCleared: vi.fn(async () => ({ sessions: [], messages: [] })),
    clearSessionMessages: vi.fn(async () => ({ messages: [], proposals: [], executions: [] })),
    appendMessage: appendMessageMock,
    saveProposals: saveProposalsMock,
    saveExecution: saveExecutionMock,
    updateProposalStatus: updateProposalStatusMock,
  },
}));

vi.mock('../../commands/tasks', () => ({
  updateTaskFields: vi.fn(),
  saveTask: vi.fn(),
  softDeleteTask: vi.fn(),
  restoreDeletedTask: vi.fn(),
}));

vi.mock('../../commands/aiAssistant', () => ({
  confirmTaskCandidate: vi.fn(),
  confirmTaskUpdateCandidate: vi.fn(),
  confirmProjectProgressCandidate: vi.fn(),
  confirmFocusCandidate: vi.fn(),
  confirmHabitRecordCandidate: vi.fn(),
  confirmHabitCandidate: vi.fn(),
  appendDailySummaryDraft: vi.fn(),
  confirmWeeklyReviewDraft: vi.fn(),
  confirmSleepCandidate: vi.fn(),
  confirmDietCandidate: vi.fn(),
  confirmWaterCandidate: vi.fn(),
}));

vi.mock('../../commands/aiMemory', () => ({
  saveMemoryDraftAsPending: vi.fn(),
  confirmMemoryDraft: vi.fn(),
  updateMemoryCard: vi.fn(),
  activateMemoryCard: vi.fn(),
  archiveMemoryCard: vi.fn(),
  deleteMemoryCard: vi.fn(),
  touchMemoryCardUsage: vi.fn(),
}));

const createValidationResult = (): AIConnectionValidationResult => ({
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
    structuredOutputs: { available: true, level: 'verified', detail: 'ok' },
    toolCalling: { available: true, level: 'verified', detail: 'ok' },
    streaming: { available: true, level: 'verified', detail: 'ok' },
    multiTurn: { available: true, level: 'preset', detail: 'ok' },
    chineseStable: { available: true, level: 'verified', detail: 'ok' },
  },
  testedAt: '2026-04-17T10:00:00.000Z',
  latencyMs: 120,
  message: 'validated',
  error: null,
  secretVersion: 1,
});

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
    lastValidatedAt: '2026-04-17T10:00:00.000Z',
    lastValidation: createValidationResult(),
  },
});

const createEmptySnapshot = () => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  countdowns: [],
  journals: {},
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  aiMemoryCards: [],
  aiActionExecutions: [],
  reflectionLetters: [],
});

const createReflectionSuccess = (letterId: string): AIReflectionLetterResponse => ({
  ok: true,
  error: null,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-4.1-mini',
  surface: 'responses',
  readiness: 'green',
  generatedAt: '2026-04-18T08:30:00.000Z',
  latencyMs: 100,
  message: 'ok',
  warnings: [],
  letter: {
    observations: [
      {
        dimension: 'task',
        text: '本周任务推进整体稳定。',
        dataStatus: 'sufficient',
        evidence: ['任务记录：完成 2/3 项'],
      },
    ],
    suggestedAction: { title: '下周尝试 23:30 前入睡' },
    lastWeekReviewComment: '',
    encouragement: '继续保持记录的习惯。',
  },
  // letterId 通过闭包注入到结果校验中（仅用于断言辅助）
  ...(letterId ? {} : {}),
} as AIReflectionLetterResponse);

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
    <AIAssistantPage
      onOpenSettings={() => {}}
      {...props}
    />
  </AntdApp>,
);

describe('AIAssistantPage weekly reflection conversation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    readSettingsSnapshotMock.mockResolvedValue(createSettingsSnapshot());
    readStatusMock.mockResolvedValue({ hasKey: true, storageMode: 'safe-storage', canPersist: true, secretVersion: 1 });
    getDBMock.mockResolvedValue(createEmptySnapshot());
    savedLettersHolder.items = [];
    listActiveReflectionLettersMock.mockImplementation(async () => savedLettersHolder.items);
    saveReflectionLetterMock.mockImplementation(async (input: { id: string }) => {
      const letter = createLetter(input.id);
      savedLettersHolder.items = [letter, ...savedLettersHolder.items];
      return { letter, letters: savedLettersHolder.items, created: true };
    });
    updateReflectionLetterActionMock.mockResolvedValue({ changed: true });
    readActiveSessionsMock.mockResolvedValue([]);
    readMessagesMock.mockResolvedValue([]);
    readProposalsMock.mockResolvedValue([]);
    readExecutionsMock.mockResolvedValue([]);
    runReflectionMock.mockImplementation(async () => createReflectionSuccess('letter-x'));
    executeAIActionProposalMock.mockImplementation(async ({ proposal }: {
      proposal: { id: string };
    }) => ({
      proposal: { ...proposal, status: 'executed' },
      execution: {
        id: 'execution-1',
        proposalId: proposal.id,
        executedAt: '2026-04-18T09:00:00.000Z',
        executor: 'user-confirmed',
        commandName: 'task.create',
        resultSummary: '已创建任务「下周尝试 23:30 前入睡」',
        undoAvailable: true,
        undoPayload: { kind: 'create-rollback', domain: 'task', recordId: 'task-1' },
      },
    }));
  });

  it('attaches weekly-reflection mode chip without modal or auto-send, sends directly on blank or supplemented submit, and clears chip after send', async () => {
    const { container } = renderPage();

    fireEvent.click(await screen.findByTestId('ai-composer-tools-trigger'));
    const quickButton = await screen.findByRole('menuitem', { name: '本周复盘' });
    fireEvent.click(quickButton);

    // 统一走新模式标签：不弹隐私确认窗，不自动发送。
    expect(screen.queryByTestId('reflection-consent-modal')).not.toBeInTheDocument();
    expect(await screen.findByTestId('ai-composer-active-mode')).toHaveTextContent('本周复盘');
    expect(runReflectionMock).not.toHaveBeenCalled();

    // 空输入直接发送：采用默认提示文案并在已发消息上保留轻巧模式标记，输入框标签自动卸下。
    const sendBtn = screen.getByRole('button', { name: '发送' });
    expect(sendBtn).not.toHaveAttribute('data-empty');
    fireEvent.click(sendBtn);

    await waitFor(() => {
      expect(runReflectionMock).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.getByTestId('ai-msg-mode-badge')).toHaveTextContent('本周复盘');
    });
    expect(screen.queryByTestId('ai-composer-active-mode')).not.toBeInTheDocument();
    expect(saveReflectionLetterMock).toHaveBeenCalledTimes(1);
    const saveInput = saveReflectionLetterMock.mock.calls[0][0];
    expect(saveInput.weekStart).toBeDefined();
    expect(saveInput.weekEnd).toBeDefined();
    expect(saveInput.aiOperationDigest).toBeDefined();
    expect(saveInput.suggestedAction).toMatchObject({ title: '下周尝试 23:30 前入睡' });

    await waitFor(() => {
      expect(container.querySelectorAll('[data-testid^="ai-chat-reflection-letter-"]').length).toBe(1);
    });
    await fireEvent.click(screen.getByRole('button', { name: '在详情栏查看全文' }));
    expect(await screen.findByText('本周任务推进整体稳定。')).toBeInTheDocument();
    expect(container.textContent).toContain('确认后才会写入任务');

    // 二次触发并补充要求：依然不弹隐私确认窗，原样发送补充文字（旧版非 Agent 回退对无「复盘」字样的自由补充走 parseInput，因此显式加上「复盘」以验证同一周复盘回退路径）。
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: '本周复盘' }));
    expect(await screen.findByTestId('ai-composer-active-mode')).toHaveTextContent('本周复盘');
    const textbox = screen.getByRole('textbox', { name: 'AI 输入' });
    fireEvent.change(textbox, { target: { value: '本周复盘重点看睡眠，别提饮食' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => {
      expect(runReflectionMock).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByTestId('reflection-consent-modal')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-composer-active-mode')).not.toBeInTheDocument();
    expect(screen.getByText('本周复盘重点看睡眠，别提饮食')).toBeInTheDocument();
  });

  it('surfaces real error directly when AI is not ready without opening consent modal', async () => {
    readStatusMock.mockResolvedValue({ hasKey: false, storageMode: 'safe-storage', canPersist: false, secretVersion: 0 });
    runReflectionMock.mockImplementation(async () => ({
      ...createReflectionSuccess('letter-x'),
      ok: false,
      readiness: 'red',
      message: '请先保存 API Key',
      error: {
        code: 'missing-api-key',
        retryable: false,
        message: '请先保存 API Key',
      },
    }));

    renderPage();

    fireEvent.click(await screen.findByTestId('ai-composer-tools-trigger'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '本周复盘' }));

    expect(screen.queryByTestId('reflection-consent-modal')).not.toBeInTheDocument();
    expect(await screen.findByTestId('ai-composer-active-mode')).toHaveTextContent('本周复盘');

    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(runReflectionMock).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('请先保存 API Key')).toBeInTheDocument();
  });

  it('writes the confirmed action proposal back to the reflection letter', async () => {
    renderPage();

    fireEvent.click(await screen.findByTestId('ai-composer-tools-trigger'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '本周复盘' }));
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    const confirmButton = await waitFor(() => {
      const button = screen.getByRole('button', { name: '确认行动' });
      expect(button).toBeInTheDocument();
      return button;
    });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(executeAIActionProposalMock).toHaveBeenCalledTimes(1);
    });
    const executeInput = executeAIActionProposalMock.mock.calls[0][0];
    expect(executeInput.proposal.toolName).toBe('task.create');
    expect(executeInput.executor).toBe('user-confirmed');

    await waitFor(() => {
      expect(updateReflectionLetterActionMock).toHaveBeenCalledTimes(1);
    });
    expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        status: 'confirmed',
        actionExecutionId: 'execution-1',
      }),
      expect.any(String),
    );
  });
});
