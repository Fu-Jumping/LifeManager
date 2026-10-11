import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings, ReflectionLetter } from '../../types';
import type { AIActionExecution, AIActionProposal, AIReflectionLetterResponse } from '../../types/ai';

dayjs.extend(isoWeek);

const CURRENT_WEEK_START = dayjs().startOf('isoWeek').format('YYYY-MM-DD');
const CURRENT_WEEK_END = dayjs().endOf('isoWeek').format('YYYY-MM-DD');
const CURRENT_WEEK_MONDAY_PLUS_ONE = dayjs().startOf('isoWeek').add(1, 'day').format('YYYY-MM-DD');
const NEXT_WEEK_MONDAY = dayjs().endOf('isoWeek').add(1, 'day').format('YYYY-MM-DD');

const runReflectionMock = vi.hoisted(() => vi.fn());
const saveReflectionLetterMock = vi.hoisted(() => vi.fn());
const listActiveReflectionLettersMock = vi.hoisted(() => vi.fn());
const updateReflectionLetterActionMock = vi.hoisted(() => vi.fn());
const executeAIActionProposalMock = vi.hoisted(() => vi.fn());
const undoAIActionExecutionMock = vi.hoisted(() => vi.fn());
const saveProposalsMock = vi.hoisted(() => vi.fn());
const saveExecutionMock = vi.hoisted(() => vi.fn());
const readAllExecutionsMock = vi.hoisted(() => vi.fn());
const updateProposalStatusMock = vi.hoisted(() => vi.fn());
const dbExtraState = vi.hoisted(() => ({ extra: {} as Record<string, unknown> }));

vi.mock('../../services/aiClient', () => ({
  aiClientService: {
    runReflection: runReflectionMock,
  },
}));

vi.mock('../../services/settingsSnapshot', () => ({
  readSettingsSnapshot: async () =>
    ({
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
      },
    }) as unknown as AppSettings,
}));

vi.mock('../../services/db', () => ({
  getDB: async () => ({
    tasks: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    countdowns: [],
    journals: {
      [CURRENT_WEEK_MONDAY_PLUS_ONE]: {
        date: CURRENT_WEEK_MONDAY_PLUS_ONE,
        lifeLog: '今天完成了大部分计划，状态不错。',
      },
    },
    courses: [],
    courseExceptions: [],
    semesters: [],
    weeklyReviews: [],
    sleepRecords: [],
    dietRecords: [],
    waterRecords: [],
    reflectionLetters: [],
    ...dbExtraState.extra,
  }),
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
}));

vi.mock('../../repositories/aiChatRepository', () => ({
  aiChatRepository: {
    saveProposals: saveProposalsMock,
    saveExecution: saveExecutionMock,
    readAllExecutions: readAllExecutionsMock,
    updateProposalStatus: updateProposalStatusMock,
  },
}));

import WeeklyReflectionPage from './index';

const createLetter = (
  overrides: Partial<ReflectionLetter> = {},
): ReflectionLetter => ({
  id: 'letter-1',
  weekStart: CURRENT_WEEK_START,
  weekEnd: CURRENT_WEEK_END,
  generatedAt: '2026-03-15T20:00:00.000Z',
  providerModel: 'gpt-4.1-mini',
  observations: [
    {
      dimension: 'sleep',
      text: '本周入睡时间整体提前，睡眠记录比较完整。',
      dataStatus: 'sufficient',
      evidence: ['睡眠：记录 6 天，平均 7 小时 15 分钟'],
    },
  ],
  suggestedAction: {
    title: '下周尝试 23:30 前入睡',
    note: '只比本周提前 15 分钟',
    status: 'suggested',
  },
  encouragement: '你本周记了 6 天睡眠，坚持记录本身就值得肯定。',
  privacyLevel: 'S1-local',
  derivedFrom: ['tasks', 'sleepRecords'],
  createdAt: '2026-03-15T20:00:00.000Z',
  updatedAt: '2026-03-15T20:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createExecution = (
  proposal: AIActionProposal,
): AIActionExecution => ({
  id: 'execution-1',
  proposalId: proposal.id,
  executedAt: '2026-03-15T20:30:00.000Z',
  executor: 'user-confirmed',
  commandName: 'task.create',
  resultSummary: '已创建任务「下周固定 23:30 放下手机」',
  undoAvailable: true,
  undoPayload: { kind: 'create-rollback', domain: 'task', recordId: 'task-ai-1' },
});

const createSuccessResponse = (): AIReflectionLetterResponse => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-4.1-mini',
  surface: 'responses',
  readiness: 'green',
  generatedAt: '2026-03-15T20:00:00.000Z',
  latencyMs: 1200,
  message: 'ok',
  warnings: [],
  letter: {
    observations: [
      {
        dimension: 'sleep',
        text: '本周入睡时间整体提前。',
        dataStatus: 'sufficient',
        evidence: ['睡眠：记录 6 天'],
      },
    ],
    suggestedAction: { title: '下周尝试 23:30 前入睡' },
    lastWeekReviewComment: '',
    encouragement: '坚持记录本身就很了不起。',
  },
  error: null,
});

const renderPage = (props: { onOpenSettings?: () => void } = {}) =>
  render(<WeeklyReflectionPage {...props} />);

describe('weekly reflection page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbExtraState.extra = {};
    (window as unknown as { electronAPI: unknown }).electronAPI = {
      aiSecretReadStatus: async () => ({ hasKey: true }),
    };
    listActiveReflectionLettersMock.mockResolvedValue([]);
    saveProposalsMock.mockResolvedValue([]);
    saveExecutionMock.mockResolvedValue([]);
    readAllExecutionsMock.mockResolvedValue([]);
    updateProposalStatusMock.mockResolvedValue([]);
  });

  it('shows the unconfigured guide when no API key is saved', async () => {
    (window as unknown as { electronAPI: unknown }).electronAPI = {
      aiSecretReadStatus: async () => ({ hasKey: false }),
    };

    const onOpenSettings = vi.fn();
    renderPage({ onOpenSettings });

    expect(await screen.findByTestId('weekly-reflection-not-configured')).toBeInTheDocument();
    expect(screen.queryByTestId('weekly-reflection-generate-button')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('weekly-reflection-open-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('keeps journal excerpts out of the AI request unless explicitly enabled', async () => {
    runReflectionMock.mockResolvedValue(createSuccessResponse());
    saveReflectionLetterMock.mockImplementation(async (input: { weekStart: string }) => ({
      letter: createLetter({ weekStart: input.weekStart }),
      letters: [],
      created: true,
    }));

    renderPage();

    const generateButton = await screen.findByTestId('weekly-reflection-generate-button');
    fireEvent.click(generateButton);

    const excerptToggle = await screen.findByTestId('weekly-reflection-journal-excerpt-toggle');
    expect((excerptToggle as HTMLInputElement).checked).toBe(false);

    fireEvent.click(screen.getByTestId('weekly-reflection-confirm-generate'));

    await waitFor(() => {
      expect(runReflectionMock).toHaveBeenCalledTimes(1);
    });

    const request = runReflectionMock.mock.calls[0][0] as {
      weekPack: { journalMeta: { entries: { excerpt?: string }[] } };
    };
    expect(request.weekPack.journalMeta.entries[0].excerpt).toBeUndefined();

    await waitFor(() => {
      expect(saveReflectionLetterMock).toHaveBeenCalledTimes(1);
    });
    const savedInput = saveReflectionLetterMock.mock.calls[0][0] as {
      derivedFrom: string[];
      aiOperationDigest: { summary: string; items: unknown[] };
    };
    expect(savedInput.derivedFrom).toContain('journals');
    expect(savedInput.aiOperationDigest.summary).toBe('本周 AI 没有执行过任何操作');
    expect(savedInput.derivedFrom).not.toContain('aiActionExecutions');
  });

  it('snapshots the AI operation digest into the saved letter and derives from executions', async () => {
    dbExtraState.extra = {
      aiActionExecutions: [
        {
          id: 'execution-1',
          proposalId: 'proposal-1',
          executedAt: `${CURRENT_WEEK_START}T09:00:00.000Z`,
          executor: 'user-confirmed',
          commandName: 'task.create',
          resultSummary: '已创建任务「早睡」',
          undoAvailable: true,
          undoPayload: { kind: 'create-rollback', domain: 'task', recordId: 'task-ai-1' },
        },
        {
          id: 'execution-2',
          proposalId: 'proposal-2',
          executedAt: `${CURRENT_WEEK_START}T15:00:00.000Z`,
          executor: 'auto',
          commandName: 'water.setAmount',
          resultSummary: '已记录饮水 300ml',
          undoAvailable: true,
          undoPayload: { kind: 'create-rollback', domain: 'water', recordId: 'intake-1' },
          undoneAt: `${CURRENT_WEEK_START}T16:00:00.000Z`,
        },
      ],
    };
    runReflectionMock.mockResolvedValue(createSuccessResponse());
    saveReflectionLetterMock.mockImplementation(async (input: { weekStart: string }) => ({
      letter: createLetter({ weekStart: input.weekStart }),
      letters: [],
      created: true,
    }));

    renderPage();

    fireEvent.click(await screen.findByTestId('weekly-reflection-generate-button'));
    fireEvent.click(await screen.findByTestId('weekly-reflection-confirm-generate'));

    await waitFor(() => {
      expect(saveReflectionLetterMock).toHaveBeenCalledTimes(1);
    });
    const savedInput = saveReflectionLetterMock.mock.calls[0][0] as {
      derivedFrom: string[];
      aiOperationDigest: { summary: string; items: { commandLabel: string; undone: boolean }[] };
    };
    expect(savedInput.aiOperationDigest.summary).toBe(
      '本周 AI 共执行 2 项操作（自动 1 项 / 需确认 1 项），其中 1 项已撤销',
    );
    expect(savedInput.aiOperationDigest.items.map((item) => item.commandLabel)).toEqual([
      '新建任务',
      '记录饮水',
    ]);
    expect(savedInput.derivedFrom).toContain('aiActionExecutions');
  });

  it('renders the AI operation digest section with undo flags and the local-only note', async () => {
    listActiveReflectionLettersMock.mockResolvedValue([
      createLetter({
        aiOperationDigest: {
          weekStart: CURRENT_WEEK_START,
          weekEnd: CURRENT_WEEK_END,
          summary: '本周 AI 共执行 2 项操作（自动 0 项 / 需确认 2 项），其中 1 项已撤销',
          items: [
            {
              commandLabel: '新建任务',
              resultSummary: '已创建任务「早睡」',
              executedAt: `${CURRENT_WEEK_START}T09:00:00.000Z`,
              executor: 'user-confirmed',
              undone: false,
            },
            {
              commandLabel: '记录饮水',
              resultSummary: '已记录饮水 300ml',
              executedAt: `${CURRENT_WEEK_START}T15:00:00.000Z`,
              executor: 'auto',
              undone: true,
            },
          ],
        },
      }),
    ]);

    renderPage();

    const digest = await screen.findByTestId('weekly-reflection-operation-digest');
    expect(digest).toHaveTextContent('AI 操作周记');
    expect(digest).toHaveTextContent('本周 AI 共执行 2 项操作');
    expect(digest).toHaveTextContent('新建任务：已创建任务「早睡」');
    expect(screen.getByTestId('weekly-reflection-digest-item-1-undone')).toHaveTextContent('已撤销');
    expect(digest).toHaveTextContent('不会上传或同步');
  });

  it('renders the empty digest note when AI performed no operation this week', async () => {
    listActiveReflectionLettersMock.mockResolvedValue([
      createLetter({
        aiOperationDigest: {
          weekStart: CURRENT_WEEK_START,
          weekEnd: CURRENT_WEEK_END,
          summary: '本周 AI 没有执行过任何操作',
          items: [],
        },
      }),
    ]);

    renderPage();

    const digest = await screen.findByTestId('weekly-reflection-operation-digest');
    expect(digest).toHaveTextContent('本周 AI 没有执行过任何操作');
    expect(screen.queryByTestId('weekly-reflection-digest-item-0-undone')).not.toBeInTheDocument();
  });

  it('renders a saved letter with data status labels and the local-only footnote', async () => {
    listActiveReflectionLettersMock.mockResolvedValue([createLetter()]);

    renderPage();

    expect(await screen.findByTestId('weekly-reflection-letter')).toBeInTheDocument();
    expect(screen.getByTestId('weekly-reflection-observation-0-status')).toHaveTextContent(
      '数据充分',
    );
    expect(screen.getByTestId('weekly-reflection-encouragement')).toHaveTextContent(
      '坚持记录',
    );
    expect(screen.getByTestId('weekly-reflection-action-proposal-summary')).toHaveTextContent(
      '将创建任务',
    );
    expect(screen.getByText('仅保存在本机')).toBeInTheDocument();
  });

  it('confirms an action through the unified action bus with an undo handle', async () => {
    const letter = createLetter();
    listActiveReflectionLettersMock.mockResolvedValue([letter]);
    updateReflectionLetterActionMock.mockResolvedValue({ changed: true, letter });
    executeAIActionProposalMock.mockImplementation(async (input: { proposal: AIActionProposal }) => ({
      proposal: { ...input.proposal, status: 'executed' as const },
      execution: createExecution(input.proposal),
    }));

    renderPage();

    fireEvent.click(await screen.findByTestId('weekly-reflection-open-action-modal'));

    const titleInput = await screen.findByTestId('weekly-reflection-action-title-input');
    fireEvent.change(titleInput, { target: { value: '下周固定 23:30 放下手机' } });

    fireEvent.click(screen.getByTestId('weekly-reflection-confirm-action'));

    await waitFor(() => {
      expect(executeAIActionProposalMock).toHaveBeenCalledTimes(1);
    });

    const executeInput = executeAIActionProposalMock.mock.calls[0][0] as {
      proposal: AIActionProposal;
      executor: string;
      activeDate: string;
    };
    expect(executeInput.proposal.toolName).toBe('task.create');
    expect(executeInput.proposal.arguments).toMatchObject({
      title: '下周固定 23:30 放下手机',
      planDate: NEXT_WEEK_MONDAY,
    });
    expect(executeInput.executor).toBe('user-confirmed');
    expect(executeInput.activeDate).toBe(NEXT_WEEK_MONDAY);

    await waitFor(() => {
      expect(saveProposalsMock).toHaveBeenCalledTimes(1);
      expect(saveExecutionMock).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
        'letter-1',
        expect.objectContaining({
          status: 'rewritten',
          rewrittenTitle: '下周固定 23:30 放下手机',
          confirmedTaskId: 'task-ai-1',
          actionExecutionId: 'execution-1',
        }),
        expect.any(String),
      );
    });
  });

  it('undoes the committed action and restores the suggested status', async () => {
    const letter = createLetter({
      suggestedAction: {
        title: '下周尝试 23:30 前入睡',
        status: 'confirmed',
        confirmedTaskId: 'task-ai-1',
        actionExecutionId: 'execution-1',
      },
    });
    const execution = createExecution({
      id: 'reflection-action:letter-1',
      sessionId: 'reflection-letter',
      messageId: 'letter-1',
      toolName: 'task.create',
      title: '把本周行动写入任务管理',
      summary: '创建任务「下周尝试 23:30 前入睡」',
      arguments: { title: '下周尝试 23:30 前入睡' },
      preview: undefined,
      riskLevel: 'low',
      executionMode: 'confirm',
      confidence: 1,
      targetRefs: [],
      createdAt: '2026-03-15T20:30:00.000Z',
      status: 'executed',
    });
    listActiveReflectionLettersMock.mockResolvedValue([letter]);
    readAllExecutionsMock.mockResolvedValue([execution]);
    undoAIActionExecutionMock.mockResolvedValue({ ...execution, undoneAt: '2026-03-16T09:00:00.000Z' });
    updateReflectionLetterActionMock.mockResolvedValue({ changed: true, letter });

    renderPage();

    fireEvent.click(await screen.findByTestId('weekly-reflection-undo-action'));

    await waitFor(() => {
      expect(undoAIActionExecutionMock).toHaveBeenCalledWith(execution);
    });
    await waitFor(() => {
      expect(saveExecutionMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'execution-1', undoneAt: '2026-03-16T09:00:00.000Z' }),
      );
      expect(updateProposalStatusMock).toHaveBeenCalledWith(
        'reflection-action:letter-1',
        { status: 'undone' },
      );
    });
    await waitFor(() => {
      expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
        'letter-1',
        {
          status: 'suggested',
          confirmedTaskId: undefined,
          actionExecutionId: undefined,
        },
        expect.any(String),
      );
    });
  });

  it('shows an error and keeps the letter unchanged when the action execution fails', async () => {
    const letter = createLetter();
    listActiveReflectionLettersMock.mockResolvedValue([letter]);
    updateReflectionLetterActionMock.mockResolvedValue({ changed: true, letter });
    executeAIActionProposalMock.mockRejectedValue(new Error('任务写入失败'));

    renderPage();

    fireEvent.click(await screen.findByTestId('weekly-reflection-open-action-modal'));
    fireEvent.click(await screen.findByTestId('weekly-reflection-confirm-action'));

    expect(await screen.findByTestId('weekly-reflection-action-error')).toHaveTextContent(
      '任务写入失败',
    );
    expect(updateReflectionLetterActionMock).not.toHaveBeenCalled();
  });

  it('rejects an action without executing any AI action', async () => {
    const letter = createLetter();
    listActiveReflectionLettersMock.mockResolvedValue([letter]);
    updateReflectionLetterActionMock.mockResolvedValue({ changed: true, letter });

    renderPage();

    fireEvent.click(await screen.findByTestId('weekly-reflection-open-action-modal'));
    fireEvent.click(screen.getByTestId('weekly-reflection-reject-action'));

    await waitFor(() => {
      expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
        'letter-1',
        { status: 'rejected' },
      );
    });
    expect(executeAIActionProposalMock).not.toHaveBeenCalled();
  });
});
