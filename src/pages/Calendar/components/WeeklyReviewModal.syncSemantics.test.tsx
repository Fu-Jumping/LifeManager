import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WeeklyReviewModal from './WeeklyReviewModal';

const {
  saveWeeklyReviewMock,
  setTaskCompletedMock,
  softDeleteTaskMock,
} = vi.hoisted(() => ({
  saveWeeklyReviewMock: vi.fn(async (input: any) => ({
    review: {
      id: input.id ?? 'review-saved',
      startDate: input.startDate,
      endDate: input.endDate,
      content: input.content,
      nextWeekPlan: input.nextWeekPlan,
      statsSnapshot: input.statsSnapshot,
      createdAt: '2026-03-15T12:00:00.000Z',
      updatedAt: '2026-03-15T12:00:00.000Z',
      deletedAt: null,
    },
    reviews: [],
    created: !input.id,
  })),
  setTaskCompletedMock: vi.fn(async () => undefined),
  softDeleteTaskMock: vi.fn(async () => undefined),
}));

vi.mock('../../../commands/weeklyReviews', () => ({
  saveWeeklyReview: saveWeeklyReviewMock,
}));

vi.mock('../../../commands/tasks', () => ({
  setTaskCompleted: setTaskCompletedMock,
  softDeleteTask: softDeleteTaskMock,
}));

vi.mock('../../../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
    readOnly,
  }: {
    value?: string;
    onChange?: (value?: string) => void;
    readOnly?: boolean;
  }) => (
    <textarea
      data-testid="weekly-review-editor"
      value={value}
      readOnly={readOnly}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

describe('WeeklyReviewModal sync semantics', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    const db: any = {
      tasks: [
        {
          id: 'next-week-task',
          title: 'Prepare next sprint',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          planDate: '2026-03-16',
          startDate: '2026-03-16',
          createdAt: '2026-03-09T00:00:00.000Z',
          updatedAt: '2026-03-09T00:00:00.000Z',
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [
        {
          id: 'focus-1',
          date: '2026-03-10',
          startTime: '09:00',
          duration: 90,
          tag: 'deep-work',
          createdAt: '2026-03-10T09:00:00.000Z',
          updatedAt: '2026-03-10T10:30:00.000Z',
        },
      ],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [
        {
          id: 'review-deleted',
          startDate: '2026-03-09',
          endDate: '2026-03-15',
          content: 'deleted content',
          nextWeekPlan: '- [03-16] deleted plan',
          createdAt: '2026-03-15T08:00:00.000Z',
          updatedAt: '2026-03-15T08:00:00.000Z',
          deletedAt: '2026-03-15T09:00:00.000Z',
        },
        {
          id: 'review-last-week',
          startDate: '2026-03-02',
          endDate: '2026-03-08',
          content: 'Previous week summary',
          nextWeekPlan: '- [03-09] Archived task\n\n补充说明：\nRemember to sleep earlier',
          statsSnapshot: {
            totalFocusMinutes: 480,
            completedTasks: 9,
            completionRate: 90,
          },
          createdAt: '2026-03-08T20:00:00.000Z',
          updatedAt: '2026-03-08T20:00:00.000Z',
          deletedAt: null,
        },
      ],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      settings: undefined,
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };
  });

  it('ignores deleted weekly reviews when loading the editor state', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    expect(await screen.findByTestId('weekly-review-editor')).toHaveValue('');
  });

  it('saves through weekly review commands with the current snapshot payload', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    fireEvent.change(await screen.findByTestId('weekly-review-editor'), {
      target: { value: 'Weekly review content' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(saveWeeklyReviewMock).toHaveBeenCalledWith(
        expect.objectContaining({
          startDate: '2026-03-09',
          endDate: '2026-03-15',
          content: 'Weekly review content',
          nextWeekPlan: '- [03-16] Prepare next sprint',
          statsSnapshot: {
            totalFocusMinutes: 90,
            completedTasks: 0,
            completionRate: 0,
          },
        }),
        expect.any(String),
      );
    });
  });

  it('counts recurring occurrences in weekly stats and next-week plan lists', async () => {
    (window as any).electronAPI.dbRead.mockResolvedValueOnce({
      tasks: [
        {
          id: 'recurring-next-week',
          title: 'Daily recurring next week',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'recurring',
          startDate: '2026-03-16',
          recurringRule: {
            frequency: 'daily',
            interval: 1,
          },
          createdAt: '2026-03-09T00:00:00.000Z',
          updatedAt: '2026-03-09T00:00:00.000Z',
        },
      ],
      taskOccurrences: [
        {
          id: 'recurring-next-week:2026-03-16',
          taskId: 'recurring-next-week',
          occurrenceDate: '2026-03-16',
          statusOverride: 'completed',
          createdAt: '2026-03-16T08:00:00.000Z',
          updatedAt: '2026-03-16T08:00:00.000Z',
        },
      ],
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
      settings: undefined,
    });

    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getAllByRole('tab')[1]);

    expect((await screen.findAllByText('Daily recurring next week')).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(saveWeeklyReviewMock).toHaveBeenCalledWith(
        expect.objectContaining({
          nextWeekPlan: expect.stringContaining('Daily recurring next week'),
        }),
        expect.any(String),
      );
    });
  });

  it('saves next-week notes together with the system-generated task draft', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getAllByRole('tab')[1]);
    fireEvent.change(await screen.findByTestId('weekly-review-plan-notes'), {
      target: { value: 'Remember to rest' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      const [payload, savedAt] = saveWeeklyReviewMock.mock.lastCall ?? [];

      expect(savedAt).toEqual(expect.any(String));
      expect(payload).toEqual(
        expect.objectContaining({
          nextWeekPlan: expect.stringContaining('Prepare next sprint'),
        }),
      );
      expect(payload.nextWeekPlan).toContain('Remember to rest');
    });
  });

  it('does not emit deprecated list or invalid height warnings when editing next-week notes', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      render(
        <AntdApp>
          <WeeklyReviewModal
            visible
            onCancel={() => undefined}
            startDate={dayjs('2026-03-09')}
            endDate={dayjs('2026-03-15')}
          />
        </AntdApp>,
      );

      fireEvent.click(screen.getAllByRole('tab')[1]);
      fireEvent.change(await screen.findByTestId('weekly-review-plan-notes'), {
        target: { value: 'Stable notes draft' },
      });
      fireEvent.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => {
        expect(saveWeeklyReviewMock).toHaveBeenCalledWith(
          expect.objectContaining({
            nextWeekPlan: expect.stringContaining('Prepare next sprint'),
          }),
          expect.any(String),
        );
        expect(saveWeeklyReviewMock).toHaveBeenCalledWith(
          expect.objectContaining({
            nextWeekPlan: expect.stringContaining('Stable notes draft'),
          }),
          expect.any(String),
        );
      });

      const warningText = warnSpy.mock.calls.flat().map(String).join('\n');
      const errorText = errorSpy.mock.calls.flat().map(String).join('\n');

      expect(warningText).not.toContain('Warning: [antd: List]');
      expect(errorText).not.toContain('invalid value for the `height` css style property');
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('updates the preview title and date range when browsing to a previous week', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    expect((await screen.findAllByRole('heading', { name: '本周总结' })).length).toBeGreaterThan(0);
    expect(screen.getByText('2026-03-09 - 2026-03-15')).toBeInTheDocument();
    expect(screen.getByText('本周')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /查看上一周/ }));

    expect((await screen.findAllByRole('heading', { name: '该周总结' })).length).toBeGreaterThan(0);
    expect(screen.getByText('2026-03-02 - 2026-03-08')).toBeInTheDocument();
    expect(screen.queryByText('本周')).not.toBeInTheDocument();
  });

  it('keeps unsaved review content when toggling next-week tasks', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    fireEvent.change(await screen.findByTestId('weekly-review-editor'), {
      target: { value: 'Unsaved weekly draft' },
    });

    fireEvent.click(screen.getAllByRole('tab')[1]);
    fireEvent.click(await screen.findByTestId('weekly-review-plan-toggle-next-week-task'));

    await waitFor(() => {
      expect(setTaskCompletedMock).toHaveBeenCalledWith('next-week-task', true);
    });

    expect(screen.getByTestId('weekly-review-editor')).toHaveValue('Unsaved weekly draft');
  });

  it('keeps unsaved next-week notes when toggling next-week tasks', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getAllByRole('tab')[1]);
    fireEvent.change(await screen.findByTestId('weekly-review-plan-notes'), {
      target: { value: 'Unsaved plan note' },
    });
    fireEvent.click(await screen.findByTestId('weekly-review-plan-toggle-next-week-task'));

    await waitFor(() => {
      expect(setTaskCompletedMock).toHaveBeenCalledWith('next-week-task', true);
    });

    expect(screen.getByTestId('weekly-review-plan-notes')).toHaveValue('Unsaved plan note');
  });

  it('reuses the saved stats snapshot when browsing to a historical week', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getByRole('button', { name: /查看上一周/ }));

    expect((await screen.findAllByText('90%')).length).toBeGreaterThan(0);
  });

  it('shows the saved next-week task draft when browsing a historical weekly review', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getByRole('button', { name: /查看上一周/ }));
    fireEvent.click((await screen.findAllByRole('tab'))[1]);

    expect((await screen.findAllByText('Archived task')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('Remember to sleep earlier')).length).toBeGreaterThan(0);
  });

  it('does not close the modal when save-and-close fails', async () => {
    saveWeeklyReviewMock.mockRejectedValueOnce(new Error('save failed'));
    const onCancel = vi.fn();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      render(
        <AntdApp>
          <WeeklyReviewModal
            visible
            onCancel={onCancel}
            startDate={dayjs('2026-03-09')}
            endDate={dayjs('2026-03-15')}
          />
        </AntdApp>,
      );

      fireEvent.change(await screen.findByTestId('weekly-review-editor'), {
        target: { value: 'Unsaved weekly draft' },
      });

      fireEvent.click(screen.getAllByRole('button', { name: '关闭弹窗' })[0]);
      fireEvent.click(await screen.findByRole('button', { name: '保存并关闭' }, { timeout: 3000 }));

      await waitFor(() => {
        expect(saveWeeklyReviewMock).toHaveBeenCalled();
      });

      expect(onCancel).not.toHaveBeenCalled();
      expect(screen.getByTestId('weekly-review-editor')).toBeInTheDocument();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
