import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Course, DBData, Task } from '../../types';
import CalCompactStepper from './components/CalCompactStepper';
import CalendarInspector from './components/CalendarInspector';
import CourseEditModal from './components/CourseEditModal';
import WeekView from './components/WeekView';

vi.mock('../../commands/calendar', () => ({
  getCurrentSemester: vi.fn(async () => ({
    id: 'sem-1',
    name: '2026 春季学期',
    startDate: '2026-03-02',
    totalWeeks: 16,
    isCurrent: true,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
  })),
  saveCourse: vi.fn(async () => ({ changed: true, courses: [] })),
  updateCourseWithExceptionReconciliation: vi.fn(async (course: Course) => ({ created: false, course, courses: [course] })),
  saveCourseException: vi.fn(async () => ({ changed: true })),
  softDeleteCourse: vi.fn(async () => ({ changed: true })),
  softDeleteCourseException: vi.fn(async () => ({ changed: true })),
}));

const { updateCourseWithExceptionReconciliation } = await import('../../commands/calendar');

const buildTask = (partial: Partial<Task> = {}): Task => ({
  id: partial.id ?? 'cal-task-1',
  title: partial.title ?? '算法复习',
  status: 'todo',
  scene: 'study',
  quadrant: 'q2',
  dateMode: 'single',
  planDate: '2026-06-20',
  startDate: '2026-06-20',
  startTime: '14:00',
  endTime: '15:00',
  estimatedTime: 60,
  timeSpent: 0,
  isDailyPlan: false,
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
  ...partial,
});

const emptyDb: DBData = {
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
  settings: {
    general: { username: '测试用户', exportPath: '' },
    schedule: { startHour: 8, endHour: 22, startOfWeek: 1, dayStartHour: 0, timeFormat: '24h' },
  } as DBData['settings'],
};

describe('Calendar Wave 1 parity (A-13, B-09, B-10, B-11)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('A-13: inspector edits time inline with 15-min check, jumps with base taskId, and deletes via Popconfirm', async () => {
    const onTaskDateTimeUpdate = vi.fn(async () => true);
    const onTaskDelete = vi.fn(async () => true);
    const onOpenTaskInManager = vi.fn();
    const occurrenceTask = buildTask({
      id: 'rec-base:2026-06-20',
      title: '每日背单词',
      occurrenceMeta: {
        taskId: 'rec-base',
        occurrenceDate: '2026-06-20',
        effectiveDate: '2026-06-20',
        source: 'resolved-recurring-occurrence',
      },
    });
    const weekDays = Array.from({ length: 7 }, (_, i) => dayjs('2026-06-15').add(i, 'day'));

    render(
      <AntdApp>
        <CalendarInspector
          open
          weekDays={weekDays}
          weekNum={16}
          startHour={8}
          endHour={22}
          courses={[]}
          weekTasks={[occurrenceTask]}
          allTasks={[occurrenceTask]}
          courseExceptions={[]}
          layers={{ courses: true, study: true, work: true, life: true }}
          selected={{ type: 'task', id: occurrenceTask.id }}
          onClose={vi.fn()}
          onSelect={vi.fn()}
          onCourseEdit={vi.fn()}
          onCourseDetail={vi.fn()}
          onCourseUpdate={vi.fn()}
          onToggleCourseSkip={vi.fn()}
          onStartFocusCourse={vi.fn()}
          onTaskEdit={vi.fn()}
          onTaskOpen={vi.fn()}
          onTaskCheck={vi.fn()}
          onTaskRename={vi.fn()}
          onTaskSceneChange={vi.fn()}
          onTaskDateTimeUpdate={onTaskDateTimeUpdate}
          onTaskDelete={onTaskDelete}
          onTaskUnslot={vi.fn()}
          onOpenTaskInManager={onOpenTaskInManager}
          onStartFocus={vi.fn()}
          onQuickSchedule={vi.fn()}
          onOpenWeeklyReview={vi.fn()}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getByTestId('cal-insp-time-btn'));
    fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '14:00' } });
    fireEvent.change(screen.getByLabelText('结束时间'), { target: { value: '14:10' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(screen.getByRole('alert')).toHaveTextContent('任务时长需至少 15 分钟');
    expect(onTaskDateTimeUpdate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('结束时间'), { target: { value: '15:30' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(onTaskDateTimeUpdate).toHaveBeenCalledWith(occurrenceTask, {
        date: '2026-06-20',
        startTime: '14:00',
        endTime: '15:30',
      });
    });

    fireEvent.click(screen.getByTestId('cal-insp-open-in-manager'));
    expect(onOpenTaskInManager).toHaveBeenCalledWith('rec-base');

    fireEvent.click(screen.getByTestId('cal-insp-delete-task'));
    const confirmBtns = await screen.findAllByRole('button', { name: '跳过此次' });
    fireEvent.click(confirmBtns[confirmBtns.length - 1]);
    await waitFor(() => expect(onTaskDelete).toHaveBeenCalledWith(occurrenceTask));
  });

  it('B-09: WeekView toggles is-stuck class via IntersectionObserver on sticky sentinel', () => {
    const callbacks: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
    const disconnectSpy = vi.fn();
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        callbacks.push(cb);
      }
      observe() {}
      disconnect() { disconnectSpy(); }
    });

    const { container, unmount } = render(
      <div className="cal-grid-scroll">
        <WeekView
          date={dayjs('2026-06-15')}
          data={emptyDb}
          onTaskCheck={vi.fn()}
          onTaskClick={vi.fn()}
          onCourseClick={vi.fn()}
          onTaskDrop={vi.fn()}
        />
      </div>,
    );

    const sticky = container.querySelector('#cal-sticky-container');
    expect(sticky).toBeInTheDocument();
    expect(sticky).not.toHaveClass('is-stuck');

    act(() => {
      callbacks[0]?.([{ isIntersecting: false }]);
    });
    expect(sticky).toHaveClass('is-stuck');

    act(() => {
      callbacks[0]?.([{ isIntersecting: true }]);
    });
    expect(sticky).not.toHaveClass('is-stuck');

    unmount();
    expect(disconnectSpy).toHaveBeenCalled();
  });

  it('B-10: CalCompactStepper clamps bounds and supports buttons and keyboard', () => {
    const Wrapper = () => {
      const [val, setVal] = React.useState<number | null>(1);
      return (
        <CalCompactStepper
          value={val}
          onChange={setVal}
          min={1}
          max={16}
          ariaLabel="周次"
          decrementAriaLabel="减少"
          incrementAriaLabel="增加"
        />
      );
    };

    render(<Wrapper />);
    const input = screen.getByRole('spinbutton', { name: '周次' });
    expect(screen.getByRole('button', { name: '减少' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '增加' }));
    expect(input).toHaveValue('2');

    fireEvent.keyDown(input, { key: 'End' });
    expect(input).toHaveValue('16');
    expect(screen.getByRole('button', { name: '增加' })).toBeDisabled();

    fireEvent.change(input, { target: { value: '99' } });
    fireEvent.blur(input);
    expect(input).toHaveValue('16');

    fireEvent.keyDown(input, { key: 'Home' });
    expect(input).toHaveValue('1');
  });

  it('CalCompactStepper reverts partial-prefix non-integer input on blur instead of truncating with parseInt', () => {
    const onChangeSpy = vi.fn();
    const Wrapper = () => {
      const [val, setVal] = React.useState<number | null>(16);
      return (
        <CalCompactStepper
          value={val}
          onChange={(next) => {
            onChangeSpy(next);
            setVal(next);
          }}
          min={1}
          max={20}
          ariaLabel="周次"
        />
      );
    };

    render(<Wrapper />);
    const input = screen.getByRole('spinbutton', { name: '周次' });

    fireEvent.change(input, { target: { value: '1.5' } });
    fireEvent.blur(input);
    expect(input).toHaveValue('16');
    expect(onChangeSpy).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '12abc' } });
    fireEvent.blur(input);
    expect(input).toHaveValue('16');
    expect(onChangeSpy).not.toHaveBeenCalled();
  });

  it('B-11: CourseEditModal renders PcColorSwatchField preserving custom course color', async () => {
    const course: Course = {
      id: 'c-custom',
      name: '设计史',
      color: '#4a5568',
      semesterId: 'sem-1',
      schedule: [{ id: 's-1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', startWeek: 1, endWeek: 16, weekType: 'all' }],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    };

    render(
      <AntdApp>
        <CourseEditModal
          visible
          course={course}
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
        />
      </AntdApp>,
    );

    const swatchGroup = await screen.findByRole('group', { name: '课程颜色' });
    expect(swatchGroup).toHaveClass('pc-dlg-swatches');
    expect(screen.getByTestId('pc-color-swatch-4a5568')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('pc-color-swatch-1677ff'));
    expect(screen.getByTestId('pc-color-swatch-1677ff')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() => {
      expect(updateCourseWithExceptionReconciliation).toHaveBeenCalled();
    });
    expect((updateCourseWithExceptionReconciliation as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        id: 'c-custom',
        color: '#1677ff',
      }),
    );
  });
});
