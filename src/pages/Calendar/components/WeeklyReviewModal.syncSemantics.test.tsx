import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_UPDATED_EVENT } from '../../../services/db';
import { invalidateRawDbSnapshot } from '../../../services/dbSnapshot';
import WeeklyReviewModal from './WeeklyReviewModal';

const {
  saveWeeklyReviewMock,
  setTaskCompletedMock,
  softDeleteTaskMock,
  capturedExportTagDistributions,
} = vi.hoisted(() => ({
  saveWeeklyReviewMock: vi.fn(async (input: any, _savedAt?: string, _options?: unknown) => ({
    review: {
      id: input.id ?? 'review-saved',
      startDate: input.startDate,
      endDate: input.endDate,
      content: input.content,
      nextWeekPlan: input.nextWeekPlan,
      statsSnapshot: input.statsSnapshot as Record<string, unknown> | undefined,
      createdAt: '2026-03-15T12:00:00.000Z',
      updatedAt: '2026-03-15T12:00:00.000Z',
      deletedAt: null,
    },
    reviews: [],
    created: !input.id,
  })),
  setTaskCompletedMock: vi.fn(async () => undefined),
  softDeleteTaskMock: vi.fn(async () => undefined),
  capturedExportTagDistributions: [] as Array<{
    startDate: string;
    tagDistribution: Array<{ name: string; value: number }>;
  }>,
}));

vi.mock('../../../commands/weeklyReviews', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../commands/weeklyReviews')>();
  return {
    ...actual,
    saveWeeklyReview: saveWeeklyReviewMock,
  };
});

vi.mock('../../../commands/tasks', () => ({
  setTaskCompleted: setTaskCompletedMock,
  softDeleteTask: softDeleteTaskMock,
}));

vi.mock('../../../components/WeeklySummaryExport', () => ({
  default: ({
    startDate,
    tagDistribution,
  }: {
    startDate: string;
    tagDistribution: Array<{ name: string; value: number }>;
  }) => {
    capturedExportTagDistributions.push({ startDate, tagDistribution });
    return <div data-testid="mock-weekly-summary-export">{startDate}</div>;
  },
}));

vi.mock('../../../utils/exportCapture', () => ({
  buildExportHtml2CanvasOptions: () => ({}),
  captureElementToPngDataUrl: vi.fn(async () => 'data:image/png;base64,AA=='),
}));

vi.mock('../../../utils/exportRender', () => ({
  waitForExportContainerReady: vi.fn(async () => undefined),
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

const RealDate = Date;
let mockNowIso = '2026-03-11T10:00:00.000Z';

describe('WeeklyReviewModal sync semantics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNowIso = '2026-03-11T10:00:00.000Z';

    class MockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super(mockNowIso);
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }

      static now() {
        return new RealDate(mockNowIso).getTime();
      }
    }
    globalThis.Date = MockDate as unknown as DateConstructor;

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

  afterEach(() => {
    globalThis.Date = RealDate;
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

  it('CAL-05: guards week switching with unsaved confirmation and preserves viewed week on parent rerender with same date string', async () => {
    const { rerender } = render(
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
      target: { value: 'Unsaved before switching week' },
    });

    fireEvent.click(screen.getByRole('button', { name: /查看上一周/ }));
    fireEvent.click(await screen.findByRole('button', { name: '保存并切换' }, { timeout: 3000 }));

    await waitFor(() => {
      expect(saveWeeklyReviewMock).toHaveBeenCalledWith(
        expect.objectContaining({
          startDate: '2026-03-09',
          content: 'Unsaved before switching week',
        }),
        expect.any(String),
      );
    });

    expect(await screen.findByText('2026-03-02 - 2026-03-08')).toBeInTheDocument();

    // 父组件重渲染传入新的 dayjs 实例但日期字符串不变时，不应把当前查看周重置回 03-09
    rerender(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );
    expect(screen.getByText('2026-03-02 - 2026-03-08')).toBeInTheDocument();
  });

  it('CAL-10: evaluates current week and export label against real system logical week rather than historical startDate', async () => {
    mockNowIso = '2026-03-18T10:00:00.000Z'; // 真实自然周为 2026-03-16 ~ 2026-03-22

    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-02')}
          endDate={dayjs('2026-03-08')}
        />
      </AntdApp>,
    );

    expect((await screen.findAllByRole('heading', { name: '该周总结' })).length).toBeGreaterThan(0);
    expect(screen.queryByText('本周')).not.toBeInTheDocument();
    expect(screen.getByTestId('weekly-review-export-button')).toHaveTextContent('导出图片');

    const nextBtn = screen.getByRole('button', { name: /查看下一周/ });
    expect(nextBtn).toBeEnabled();

    // 翻两周回到真实本周 2026-03-16 ~ 2026-03-22
    fireEvent.click(nextBtn);
    expect(await screen.findByText('2026-03-09 - 2026-03-15')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /查看下一周/ }));

    expect((await screen.findAllByRole('heading', { name: '本周总结' })).length).toBeGreaterThan(0);
    expect(screen.getByText('本周')).toBeInTheDocument();
    expect(screen.getByTestId('weekly-review-export-button')).toHaveTextContent('导出上周总结');
    expect(screen.getByRole('button', { name: /查看下一周/ })).toBeDisabled();
  });

  it('CAL-06: keeps real current week editable and allows returning forward when opened from a future week', async () => {
    mockNowIso = '2026-03-18T10:00:00.000Z'; // 真实本周 2026-03-16 ~ 2026-03-22

    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-23')}
          endDate={dayjs('2026-03-29')}
        />
      </AntdApp>,
    );

    expect(await screen.findByText('2026-03-23 - 2026-03-29')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /查看上一周/ }));

    expect(await screen.findByText('2026-03-16 - 2026-03-22')).toBeInTheDocument();
    expect((await screen.findAllByRole('heading', { name: '本周总结' })).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();
    const nextBtn = screen.getByRole('button', { name: /查看下一周/ });
    expect(nextBtn).toBeEnabled();
    fireEvent.click(nextBtn);
    expect(await screen.findByText('2026-03-23 - 2026-03-29')).toBeInTheDocument();
  });

  it('CAL-22: prefers startDate over stale planDate in next-week plan draft and listing', async () => {
    (window as any).electronAPI.dbRead.mockResolvedValueOnce({
      tasks: [
        {
          id: 'task-stale-plan',
          title: 'Stale planDate task',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          startDate: '2026-03-16',
          planDate: '2026-03-10',
          createdAt: '2026-03-09T00:00:00.000Z',
          updatedAt: '2026-03-09T00:00:00.000Z',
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
    expect(await screen.findByText(/2026-03-16/)).toBeInTheDocument();
    expect(screen.queryByText(/2026-03-10/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(saveWeeklyReviewMock).toHaveBeenCalledWith(
        expect.objectContaining({
          nextWeekPlan: '- [03-16] Stale planDate task',
        }),
        expect.any(String),
      );
    });
  });

  it('E-11: closing dirty confirmation dialog via Close/Cancel keeps editing without discarding draft', async () => {
    const onCancel = vi.fn();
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

    const editor = await screen.findByTestId('weekly-review-editor');
    fireEvent.change(editor, { target: { value: 'Keep this draft safe' } });
    fireEvent.click(screen.getAllByRole('button', { name: '关闭弹窗' })[0]);

    await screen.findByRole('button', { name: '继续编辑' }, { timeout: 3000 });
    expect(screen.getByRole('button', { name: '直接关闭' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存并关闭' })).toBeInTheDocument();

    const confirmCloseBtn = document.querySelector('.calendar-paper-confirm .ant-modal-close') as HTMLElement | null;
    expect(confirmCloseBtn).not.toBeNull();
    fireEvent.click(confirmCloseBtn!);

    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByTestId('weekly-review-editor')).toHaveValue('Keep this draft safe');

    // Re-trigger close: a new confirm modal opens (proving dirtyConfirmOpenRef reset cleanly)
    const countBefore = document.querySelectorAll('.calendar-paper-confirm').length;
    fireEvent.click(screen.getAllByRole('button', { name: '关闭弹窗' })[0]);
    await waitFor(() => {
      expect(document.querySelectorAll('.calendar-paper-confirm').length).toBeGreaterThan(countBefore);
    });
    expect(onCancel).not.toHaveBeenCalled();

    const discardButtons = await screen.findAllByRole('button', { name: '直接关闭' }, { timeout: 3000 });
    fireEvent.click(discardButtons[discardButtons.length - 1]);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('CAL-21: preserves supplemental notes starting with - [待定] or - [MM-DD] when nextWeekTasks is empty', async () => {
    (window as any).electronAPI.dbRead.mockResolvedValueOnce({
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

    fireEvent.click((await screen.findAllByRole('tab'))[1]);
    const notesInput = await screen.findByTestId('weekly-review-plan-notes');
    const noteText = '- [待定] 整理书桌\n- [03-20] 复查实验数据';
    fireEvent.change(notesInput, { target: { value: noteText } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(saveWeeklyReviewMock).toHaveBeenCalledWith(
        expect.objectContaining({
          nextWeekPlan: `补充说明：\n${noteText}`,
        }),
        expect.any(String),
      );
    });

    // 保存后补充说明输入框保持完整，不被 parseNextWeekPlanNotes 误删
    expect(screen.getByTestId('weekly-review-plan-notes')).toHaveValue(noteText);
  });

  it('T09-06: detaches deleted reviewId and preserves unsaved draft when externally deleted, saving as a new review without deadlock', async () => {
    const existingThisWeek = {
      id: 'review-current-bound',
      startDate: '2026-03-09',
      endDate: '2026-03-15',
      content: 'Initial saved review',
      nextWeekPlan: '',
      createdAt: '2026-03-10T08:00:00.000Z',
      updatedAt: '2026-03-10T08:00:00.000Z',
      deletedAt: null,
    };
    const baseDb = await (window as any).electronAPI.dbRead();
    (window as any).electronAPI.dbRead.mockResolvedValue({
      ...baseDb,
      weeklyReviews: [existingThisWeek],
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

    const editor = await screen.findByTestId('weekly-review-editor');
    expect(editor).toHaveValue('Initial saved review');

    fireEvent.change(editor, { target: { value: 'Unsaved important draft' } });

    // 外部软删除当前绑定的周回顾并广播 DB_UPDATED_EVENT
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'weeklyReviews',
          value: [{ ...existingThisWeek, deletedAt: '2026-03-11T09:00:00.000Z' }],
        },
      }));
    });

    expect(await screen.findByText(/原周回顾记录已被外部删除，保存时将为您新建本周回顾/)).toBeInTheDocument();
    expect(editor).toHaveValue('Unsaved important draft');

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(saveWeeklyReviewMock).toHaveBeenCalledTimes(1);
    });
    const [payload, , thirdArg] = saveWeeklyReviewMock.mock.calls[0];
    expect(payload.id).toBeUndefined();
    expect(payload.content).toBe('Unsaved important draft');
    expect(thirdArg).toBeUndefined();
  });

  it('T09-06: retries creating a new review when save hits a concurrent deletion rejectIfDeleted error', async () => {
    const existingThisWeek = {
      id: 'review-race-deleted',
      startDate: '2026-03-09',
      endDate: '2026-03-15',
      content: 'Before race',
      nextWeekPlan: '',
      createdAt: '2026-03-10T08:00:00.000Z',
      updatedAt: '2026-03-10T08:00:00.000Z',
      deletedAt: null,
    };
    const baseDb = await (window as any).electronAPI.dbRead();
    (window as any).electronAPI.dbRead.mockResolvedValue({
      ...baseDb,
      weeklyReviews: [existingThisWeek],
    });
    saveWeeklyReviewMock
      .mockRejectedValueOnce(new Error('该周回顾已被删除'))
      .mockResolvedValueOnce({
        review: {
          id: 'review-recreated',
          startDate: '2026-03-09',
          endDate: '2026-03-15',
          content: 'Draft saved on retry',
          nextWeekPlan: '',
          statsSnapshot: undefined,
          createdAt: '2026-03-11T10:00:00.000Z',
          updatedAt: '2026-03-11T10:00:00.000Z',
          deletedAt: null,
        },
        reviews: [],
        created: true,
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

    const editor = await screen.findByTestId('weekly-review-editor');
    fireEvent.change(editor, { target: { value: 'Draft saved on retry' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(saveWeeklyReviewMock).toHaveBeenCalledTimes(2);
    });
    expect(saveWeeklyReviewMock.mock.calls[0][0].id).toBe('review-race-deleted');
    expect(saveWeeklyReviewMock.mock.calls[1][0].id).toBeUndefined();
    expect(saveWeeklyReviewMock.mock.calls[1][0].content).toBe('Draft saved on retry');
  });

  it('T09-09: uses unified live calculation over stale snapshot when live records exist, and shows snapshot source label when live records are absent', async () => {
    const baseDb = await (window as any).electronAPI.dbRead();
    // 场景一：无原始日志/任务，回退快照并显示来源说明
    const { unmount } = render(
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
    expect(await screen.findByTestId('weekly-review-snapshot-source')).toHaveTextContent('统计来自历史保存快照');
    expect(screen.getAllByText('90%').length).toBeGreaterThan(0);
    unmount();

    // 场景二：上周补录了真实专注日志（180分钟=3h）和任务（1/2=50%），预览不再沿用旧快照（8h/90%）
    invalidateRawDbSnapshot();
    (window as any).electronAPI.dbRead.mockResolvedValue({
      ...baseDb,
      focusLogs: [
        {
          id: 'last-week-log-1',
          date: '2026-03-03',
          startTime: '09:00',
          duration: 120,
          tag: '学习',
          createdAt: '2026-03-03T09:00:00.000Z',
          updatedAt: '2026-03-03T11:00:00.000Z',
        },
        {
          id: 'last-week-log-2',
          date: '2026-03-05',
          startTime: '14:00',
          duration: 60,
          tag: '阅读',
          createdAt: '2026-03-05T14:00:00.000Z',
          updatedAt: '2026-03-05T15:00:00.000Z',
        },
      ],
      tasks: [
        {
          id: 'lw-task-1',
          title: '上周任务一',
          status: 'completed',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          startDate: '2026-03-04',
          planDate: '2026-03-04',
          createdAt: '2026-03-02T00:00:00.000Z',
          updatedAt: '2026-03-04T00:00:00.000Z',
        },
        {
          id: 'lw-task-2',
          title: '上周任务二',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          startDate: '2026-03-06',
          planDate: '2026-03-06',
          createdAt: '2026-03-02T00:00:00.000Z',
          updatedAt: '2026-03-06T00:00:00.000Z',
        },
      ],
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
    fireEvent.click(await screen.findByRole('button', { name: /查看上一周/ }));
    await screen.findByText('2026-03-02 - 2026-03-08');

    await waitFor(() => {
      expect(screen.queryByTestId('weekly-review-snapshot-source')).not.toBeInTheDocument();
    });
    expect(screen.getByText('3h')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
  });

  it('clears discarded draft immediately on week switch so concurrent DB_UPDATED_EVENT cannot resurrect Week A draft onto Week B', async () => {
    const baseDb = await (window as any).electronAPI.dbRead();
    let resolveWeekBRead: ((val: any) => void) | null = null;
    (window as any).electronAPI.dbRead
      .mockResolvedValueOnce(baseDb)
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveWeekBRead = resolve;
        }),
      );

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

    const editor = await screen.findByTestId('weekly-review-editor');
    fireEvent.change(editor, { target: { value: 'Week A discarded draft' } });

    fireEvent.click(screen.getByRole('button', { name: /查看上一周/ }));
    const discardBtn = await screen.findByRole('button', { name: '直接切换' });
    fireEvent.click(discardBtn);

    // Trigger concurrent DB_UPDATED_EVENT while Week B is still loading
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'all' } }));
    });

    await act(async () => {
      resolveWeekBRead?.(baseDb);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByTestId('weekly-review-editor')).not.toHaveValue('Week A discarded draft');
    });
  });

  it('R4: locks dirty-confirm modal controls and prevents dismissal while save-and-switch is in flight', async () => {
    const baseDb = await (window as any).electronAPI.dbRead();
    (window as any).electronAPI.dbRead.mockResolvedValue(baseDb);
    let resolveSave!: (val: any) => void;
    saveWeeklyReviewMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveSave = resolve;
      }),
    );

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

    const editor = await screen.findByTestId('weekly-review-editor');
    fireEvent.change(editor, { target: { value: 'In-flight dirty draft' } });
    fireEvent.click(screen.getByRole('button', { name: /查看上一周/ }));

    const saveAndSwitchBtn = await screen.findByRole('button', { name: '保存并切换' });
    fireEvent.click(saveAndSwitchBtn);

    await waitFor(() => {
      expect(saveWeeklyReviewMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole('button', { name: '继续编辑' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '直接切换' })).toBeDisabled();
    expect(document.querySelector('.calendar-paper-confirm')).toBeInTheDocument();

    await act(async () => {
      resolveSave({
        review: {
          id: 'review-saved-switch',
          startDate: '2026-03-09',
          endDate: '2026-03-15',
          content: 'In-flight dirty draft',
          nextWeekPlan: '',
          createdAt: '2026-03-15T10:00:00.000Z',
          updatedAt: '2026-03-15T10:00:00.000Z',
          deletedAt: null,
        },
        reviews: [],
        created: true,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(document.querySelector('.calendar-paper-confirm:not(.ant-zoom-leave)')).toBeNull();
    });
    expect(await screen.findByText('2026-03-02 - 2026-03-08')).toBeInTheDocument();
  });

  it('trims padded focus log tags and folds whitespace-only tags into 无标签 in both current-week and last-week tagDistribution', async () => {
    capturedExportTagDistributions.length = 0;
    const baseDb = await (window as any).electronAPI.dbRead();
    (window as any).electronAPI.dbRead.mockResolvedValue({
      ...baseDb,
      focusLogs: [
        // Current week (2026-03-09..2026-03-15)
        {
          id: 'fl-cur-padded',
          date: '2026-03-10',
          startTime: '09:00',
          duration: 40,
          tag: ' 工作 ',
          createdAt: '2026-03-10T09:00:00.000Z',
          updatedAt: '2026-03-10T09:40:00.000Z',
        },
        {
          id: 'fl-cur-trimmed',
          date: '2026-03-10',
          startTime: '10:00',
          duration: 20,
          tag: '工作',
          createdAt: '2026-03-10T10:00:00.000Z',
          updatedAt: '2026-03-10T10:20:00.000Z',
        },
        {
          id: 'fl-cur-blank',
          date: '2026-03-10',
          startTime: '11:00',
          duration: 15,
          tag: '   ',
          createdAt: '2026-03-10T11:00:00.000Z',
          updatedAt: '2026-03-10T11:15:00.000Z',
        },
        // Last week (2026-03-02..2026-03-08)
        {
          id: 'fl-last-padded',
          date: '2026-03-04',
          startTime: '09:00',
          duration: 30,
          tag: ' 学习 ',
          createdAt: '2026-03-04T09:00:00.000Z',
          updatedAt: '2026-03-04T09:30:00.000Z',
        },
        {
          id: 'fl-last-trimmed',
          date: '2026-03-04',
          startTime: '10:00',
          duration: 25,
          tag: '学习',
          createdAt: '2026-03-04T10:00:00.000Z',
          updatedAt: '2026-03-04T10:25:00.000Z',
        },
        {
          id: 'fl-last-blank',
          date: '2026-03-04',
          startTime: '11:00',
          duration: 10,
          tag: '  \t ',
          createdAt: '2026-03-04T11:00:00.000Z',
          updatedAt: '2026-03-04T11:10:00.000Z',
        },
      ],
    });

    // 1. Mid-week (Wed 2026-03-11): export button exports last week (exercises lastWeekExportData tagDistribution)
    const { unmount } = render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );
    const exportLastBtn = await screen.findByTestId('weekly-review-export-button');
    expect(exportLastBtn).toHaveTextContent('导出上周总结');
    fireEvent.click(exportLastBtn);
    await waitFor(() => {
      expect(capturedExportTagDistributions.some((entry) => entry.startDate === '2026-03-02')).toBe(true);
    });
    const lastWeekEntry = capturedExportTagDistributions.find((entry) => entry.startDate === '2026-03-02');
    expect(lastWeekEntry?.tagDistribution).toEqual([
      { name: '学习', value: 55 },
      { name: '无标签', value: 10 },
    ]);
    unmount();

    // 2. End of week (Sun 2026-03-15): export button exports current week (exercises stats tagDistribution)
    capturedExportTagDistributions.length = 0;
    mockNowIso = '2026-03-15T20:00:00.000Z';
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
    const exportCurBtn = await screen.findByTestId('weekly-review-export-button');
    expect(exportCurBtn).toHaveTextContent('导出图片');
    fireEvent.click(exportCurBtn);
    await waitFor(() => {
      expect(capturedExportTagDistributions.some((entry) => entry.startDate === '2026-03-09')).toBe(true);
    });
    const curWeekEntry = capturedExportTagDistributions.find((entry) => entry.startDate === '2026-03-09');
    expect(curWeekEntry?.tagDistribution).toEqual([
      { name: '工作', value: 60 },
      { name: '无标签', value: 15 },
    ]);
  });
});
