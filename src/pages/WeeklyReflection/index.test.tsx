import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings, ReflectionLetter, Task } from '../../types';
import type { AIReflectionLetterResponse } from '../../types/ai';

dayjs.extend(isoWeek);

const CURRENT_WEEK_START = dayjs().startOf('isoWeek').format('YYYY-MM-DD');
const CURRENT_WEEK_END = dayjs().endOf('isoWeek').format('YYYY-MM-DD');
const CURRENT_WEEK_MONDAY_PLUS_ONE = dayjs().startOf('isoWeek').add(1, 'day').format('YYYY-MM-DD');

const runReflectionMock = vi.hoisted(() => vi.fn());
const saveReflectionLetterMock = vi.hoisted(() => vi.fn());
const listActiveReflectionLettersMock = vi.hoisted(() => vi.fn());
const updateReflectionLetterActionMock = vi.hoisted(() => vi.fn());
const saveTaskMock = vi.hoisted(() => vi.fn());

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
  }),
}));

vi.mock('../../commands/reflectionLetters', () => ({
  saveReflectionLetter: saveReflectionLetterMock,
  listActiveReflectionLetters: listActiveReflectionLettersMock,
  updateReflectionLetterAction: updateReflectionLetterActionMock,
  getReflectionLetterByWeek: vi.fn(async () => undefined),
}));

vi.mock('../../commands/tasks', () => ({
  saveTask: saveTaskMock,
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
    (window as unknown as { electronAPI: unknown }).electronAPI = {
      aiSecretReadStatus: async () => ({ hasKey: true }),
    };
    listActiveReflectionLettersMock.mockResolvedValue([]);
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
    const savedInput = saveReflectionLetterMock.mock.calls[0][0] as { derivedFrom: string[] };
    expect(savedInput.derivedFrom).toContain('journals');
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
    expect(screen.getByText('仅保存在本机')).toBeInTheDocument();
  });

  it('confirms an action by creating a task with behavioral wording only', async () => {
    const letter = createLetter();
    listActiveReflectionLettersMock.mockResolvedValue([letter]);
    updateReflectionLetterActionMock.mockResolvedValue({ changed: true, letter });
    saveTaskMock.mockImplementation(async (task: Task) => ({ task, tasks: [task], created: true }));

    renderPage();

    fireEvent.click(await screen.findByTestId('weekly-reflection-open-action-modal'));

    const titleInput = await screen.findByTestId('weekly-reflection-action-title-input');
    fireEvent.change(titleInput, { target: { value: '下周固定 23:30 放下手机' } });

    fireEvent.click(screen.getByTestId('weekly-reflection-confirm-action'));

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledTimes(1);
    });

    const createdTask = saveTaskMock.mock.calls[0][0] as Task;
    expect(createdTask.title).toBe('下周固定 23:30 放下手机');
    expect(createdTask.title).not.toContain('入睡时间整体提前');
    expect(createdTask.description ?? '').not.toContain('观察');
    expect(createdTask.status).toBe('todo');

    await waitFor(() => {
      expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
        'letter-1',
        expect.objectContaining({
          status: 'rewritten',
          rewrittenTitle: '下周固定 23:30 放下手机',
        }),
        expect.any(String),
      );
    });
  });

  it('rejects an action without creating any task', async () => {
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
    expect(saveTaskMock).not.toHaveBeenCalled();
  });
});
