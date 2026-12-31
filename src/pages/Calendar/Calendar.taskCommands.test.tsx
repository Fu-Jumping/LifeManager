import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CalendarPage from './index';
import { buildCalendarTaskScheduleUpdate } from './utils';
import { buildTaskOccurrenceRecordId } from '../../services/recurringTasks';

const { setTaskCompletedMock, setProjectTaskStatusMock, saveTaskMock, patchTaskMock, dbTasksRef, lastCourseDetailPropsRef, lastQuickCreateResultRef } = vi.hoisted(() => {
  const saveTask = vi.fn(async (task: any) => ({ task, tasks: [task], created: false }));
  const dbTasks: { current: any[] } = { current: [] };
  const lastCourseDetailProps: { current: any } = { current: null };
  const lastQuickCreateResult: { current: { rejected?: boolean } } = { current: {} };
  const patchTask = vi.fn(async (taskId: string, updater: (latest: any) => any) => {
    const base = dbTasks.current.find((t) => t.id === taskId)
      ?? (taskId.includes(':')
        ? {
            ...dbTasks.current.find((t) => t.id === taskId.split(':')[0]),
            id: taskId,
            planDate: taskId.split(':')[1],
            startDate: taskId.split(':')[1],
            occurrenceMeta: {
              taskId: taskId.split(':')[0],
              occurrenceDate: taskId.split(':')[1],
              effectiveDate: taskId.split(':')[1],
              source: 'resolved-recurring-occurrence',
            },
          }
        : undefined);
    if (!base) {
      return { changed: false, task: undefined, tasks: dbTasks.current };
    }
    const next = updater(base);
    if (!next) {
      return { changed: false, task: base, tasks: dbTasks.current };
    }
    const saved = await saveTask(next);
    return { changed: true, task: saved.task, tasks: saved.tasks };
  });
  return {
    setTaskCompletedMock: vi.fn(async () => ({ changed: true, tasks: [] })),
    setProjectTaskStatusMock: vi.fn(async ({ taskId, status }: any) => {
      const updated = dbTasks.current.map((t) => (
        t.id === taskId ? { ...t, status: status === 'completed' ? 'completed' : 'todo' } : t
      ));
      return { changed: true, task: updated.find((t) => t.id === taskId), tasks: updated };
    }),
    saveTaskMock: saveTask,
    patchTaskMock: patchTask,
    dbTasksRef: dbTasks,
    lastCourseDetailPropsRef: lastCourseDetailProps,
    lastQuickCreateResultRef: lastQuickCreateResult,
  };
});

vi.mock('../../commands/tasks', () => ({
  setTaskCompleted: setTaskCompletedMock,
  saveTask: saveTaskMock,
  patchTask: patchTaskMock,
}));

vi.mock('../../commands/taskProgress', () => ({
  setProjectTaskStatus: setProjectTaskStatusMock,
}));

vi.mock('./components/WeekView', () => ({
  default: (props: any) => (
    <div>
      <button data-testid="calendar-check-task" onClick={() => props.onTaskCheck('task-1', true)} />
      <button data-testid="calendar-resize-task" onClick={() => props.onTaskResize('task-1', '09:00', '10:00')} />
      <button data-testid="calendar-drop-task" onClick={() => props.onTaskDrop('task-1', '2026-03-16', '08:00')} />
      <button data-testid="calendar-drop-task-all-day" onClick={() => props.onTaskDrop('task-1', '2026-03-16')} />
      <button data-testid="calendar-move-task" onClick={() => props.onTaskMove('task-1', '2026-03-17', '10:00', '11:00')} />
      <button
        data-testid="calendar-resize-occurrence"
        onClick={() => props.onTaskResize(buildTaskOccurrenceRecordId('recurring-task', '2026-03-15'), '12:00', '13:00')}
      />
      <button
        data-testid="calendar-drop-occurrence"
        onClick={() => props.onTaskDrop(buildTaskOccurrenceRecordId('recurring-task', '2026-03-15'), '2026-03-16', '14:00')}
      />
      <button
        data-testid="calendar-move-occurrence"
        onClick={() => props.onTaskMove(buildTaskOccurrenceRecordId('recurring-task', '2026-03-15'), '2026-03-17', '15:00', '16:00')}
      />
      <button
        data-testid="calendar-drop-overnight"
        onClick={() => props.onTaskDrop('overnight-task', '2026-03-16', '10:00')}
      />
      <button
        data-testid="calendar-drop-overnight-late"
        onClick={() => props.onTaskDrop('overnight-task', '2026-03-16', '23:00')}
      />
      <button
        data-testid="calendar-start-focus-range"
        onClick={() => props.onStartFocus?.({
          id: 'range-focus-task',
          title: '跨日区间任务',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'range',
          startDate: '2026-03-14',
          endDate: '2026-03-18',
        })}
      />
      <button
        data-testid="calendar-start-focus-overnight-prev"
        onClick={() => props.onStartFocus?.({
          id: 'overnight-prev-task',
          title: '昨晚跨夜任务',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          startDate: '2026-03-15',
          planDate: '2026-03-15',
          startTime: '23:00',
          endTime: '02:00',
        })}
      />
      <button
        data-testid="calendar-click-recurring-unslotted"
        onClick={() => props.onTaskClick?.({
          id: buildTaskOccurrenceRecordId('recurring-unslotted', '2026-03-16'),
          title: 'Recurring master backlog',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          startDate: '2026-03-16',
          planDate: '2026-03-16',
          estimatedTime: 45,
          occurrenceMeta: {
            taskId: 'recurring-unslotted',
            occurrenceDate: '2026-03-16',
            effectiveDate: '2026-03-16',
            source: 'resolved-recurring-occurrence',
          },
        })}
      />
      <button
        data-testid="calendar-move-progress-task"
        onClick={() => props.onTaskMove('progress-timed', '2026-03-16', '14:00', '15:00')}
      />
      <button
        data-testid="calendar-drop-progress-allday"
        onClick={() => props.onTaskDrop('progress-timed', '2026-03-16')}
      />
      <button
        data-testid="calendar-move-range-inside"
        onClick={() => props.onTaskMove('range-timed', '2026-03-16', '11:00', '12:00')}
      />
      <button
        data-testid="calendar-move-range-outside"
        onClick={() => props.onTaskMove('range-timed', '2026-03-20', '11:00', '12:00')}
      />
      <button
        data-testid="calendar-drop-range-allday"
        onClick={() => props.onTaskDrop('range-timed', '2026-03-16')}
      />
      <button
        data-testid="calendar-check-project-task"
        onClick={() => props.onTaskCheck('progress-timed', true)}
      />
      <button
        data-testid="calendar-uncheck-project-full"
        onClick={() => props.onTaskCheck('progress-full', false)}
      />
      <button
        data-testid="calendar-check-recurring-occ"
        onClick={() => props.onTaskCheck(buildTaskOccurrenceRecordId('recurring-task', '2026-03-16'), true)}
      />
      <button
        data-testid="calendar-check-colon-regular"
        onClick={() => props.onTaskCheck('todo:colon-regular', true)}
      />
      <button
        data-testid="calendar-check-colon-recurring-occ"
        onClick={() => props.onTaskCheck(buildTaskOccurrenceRecordId('import:101', '2026-03-16'), true)}
      />
      <div data-testid="calendar-occ-ids">
        {(props.data?.taskOccurrences ?? []).map((o: any) => `${o.id}:${o.statusOverride}`).join(',')}
      </div>
      <div data-testid="calendar-task-statuses">
        {(props.data?.tasks ?? []).map((t: any) => `${t.id}=${t.status}`).join(',')}
      </div>
      <button
        data-testid="calendar-start-focus-progress-stage"
        onClick={() => props.onStartFocus?.({
          id: 'progress-stage-active',
          title: '进行中阶段项目',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: '2026-03-10',
          endDate: '2026-03-30',
        })}
      />
      <button
        data-testid="calendar-start-focus-progress-continuous"
        onClick={() => props.onStartFocus?.({
          id: 'progress-continuous-active',
          title: '持续型项目',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: '2026-03-10',
        })}
      />
      <button
        data-testid="calendar-start-focus-progress-expired"
        onClick={() => props.onStartFocus?.({
          id: 'progress-stage-expired',
          title: '已过期阶段项目',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: '2026-03-01',
          endDate: '2026-03-12',
        })}
      />
      <button
        data-testid="calendar-click-course-w1"
        onClick={() => {
          const course = props.data?.courses?.[0];
          if (course && course.schedule?.[0]) {
            props.onCourseClick?.(course, course.schedule[0], '2026-03-16');
          }
        }}
      />
      <button
        data-testid="calendar-quick-create-trigger"
        onClick={() => {
          lastQuickCreateResultRef.current = {};
          Promise.resolve(props.onQuickCreate?.({
            title: '新建失败测试日程',
            date: '2026-03-16',
            startTime: '10:00',
            endTime: '11:00',
          })).then(
            () => { lastQuickCreateResultRef.current = { rejected: false }; },
            () => { lastQuickCreateResultRef.current = { rejected: true }; },
          );
        }}
      />
    </div>
  ),
}));

vi.mock('../../components/TaskEditModal', () => ({ default: () => null }));
vi.mock('../../components/TaskInfoModal', () => ({ default: () => null }));
vi.mock('../../components/ProgressTaskInfoModal', () => ({ default: () => null }));
vi.mock('./components/CourseEditModal', () => ({ default: () => null }));
vi.mock('./components/CourseDetailModal', () => ({
  default: (props: any) => {
    lastCourseDetailPropsRef.current = props;
    return props.visible ? <div data-testid="mock-course-detail">{`${props.date}|${props.originalDate}|${props.schedule?.id}`}</div> : null;
  },
}));
vi.mock('./components/WeeklyReviewModal', () => ({ default: () => null }));
vi.mock('./components/SemesterConfigModal', () => ({ default: () => null }));
vi.mock('../../components/CustomLoading', () => ({ default: () => <div>loading</div> }));

describe('CalendarPage task command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    const initialTasks = [
          {
            id: 'task-1',
            title: 'Calendar task',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            planDate: '2026-03-15',
            startDate: '2026-03-15',
            startTime: '07:00',
            endTime: '08:00',
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
          {
            id: 'overnight-task',
            title: 'Overnight task',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            planDate: '2026-03-15',
            startDate: '2026-03-15',
            startTime: '22:00',
            endTime: '02:00',
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
          {
            id: 'recurring-task',
            title: 'Recurring task',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'recurring',
            startDate: '2026-03-15',
            recurringRule: {
              frequency: 'daily',
              interval: 1,
            },
            startTime: '06:00',
            endTime: '07:00',
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
          {
            id: 'recurring-unslotted',
            title: 'Recurring master backlog',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'recurring',
            startDate: '2026-03-15',
            recurringRule: { frequency: 'daily', interval: 1 },
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
          {
            id: 'progress-unslotted',
            title: 'Progress master backlog',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
          {
            id: 'progress-timed',
            title: '论文撰写项目',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 30,
            dateMode: 'progress',
            startDate: '2026-03-16',
            planDate: '2026-03-16',
            endDate: '2026-04-30',
            startTime: '09:00',
            endTime: '10:00',
            projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
            progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 3 },
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
          {
            id: 'progress-full',
            title: '已满进度项目',
            status: 'completed',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-03-16',
            planDate: '2026-03-16',
            endDate: '2026-04-30',
            projectMeta: { kind: 'stage', status: 'completed', manualStatus: null, completedAt: '2026-03-15' },
            progressConfig: { type: 'count', total: 5, unit: '章', currentCount: 5 },
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
          {
            id: 'range-timed',
            title: '三天值班安排',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'range',
            startDate: '2026-03-15',
            planDate: '2026-03-15',
            endDate: '2026-03-17',
            startTime: '09:00',
            endTime: '10:00',
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
          {
            id: 'backlog-task',
            title: '普通待排任务',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'single',
            estimatedTime: 60,
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
    ];
    dbTasksRef.current = initialTasks;

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => ({
        tasks: initialTasks,
        taskOccurrences: [],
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
          general: {
            username: 'Tester',
            theme: 'emerald',
          },
          companion: {
            useCustomName: false,
            tone: 'gentle',
            nameUsage: 'balanced',
            lateNightCare: true,
            focusCare: true,
          },
          schedule: {
            startHour: 8,
            endHour: 22,
            startOfWeek: 1,
            dayStartHour: 4,
            timeFormat: '24h',
            dateFormat: 'YYYY-MM-DD',
            dateSeparator: '-',
          },
          focus: {
            defaultDuration: 25,
            allowManualEntry: true,
            sounds: {
              enabled: true,
              volume: 50,
            },
          },
          notifications: {
            dailySummary: {
              enabled: false,
              time: '20:00',
            },
            focusReminder: {
              enabled: false,
              interval: 30,
            },
          },
          interface: {
            showSplashScreen: false,
            closeAction: 'ask',
          },
          diet: {
            dailyWaterGoal: 2000,
          },
        },
      })),
      dbUpdate: vi.fn(async (_key: string, value: any) => value),
    };
  });

  it('updates task completion through task command', async () => {
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-check-task'));

    await waitFor(() => {
      expect(setTaskCompletedMock).toHaveBeenCalledWith('task-1', true);
    });
  });

  it('saves resized and moved tasks through task command', async () => {
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-resize-task'));
    fireEvent.click(await screen.findByTestId('calendar-drop-task'));
    fireEvent.click(await screen.findByTestId('calendar-move-task'));

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledTimes(3);
    });

    expect(saveTaskMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        id: 'task-1',
        startTime: '09:00',
        endTime: '10:00',
      }),
    );
    expect(saveTaskMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        id: 'task-1',
        startDate: '2026-03-16',
        planDate: '2026-03-16',
        startTime: '08:00',
        endTime: '09:00',
        dateMode: 'single',
      }),
    );
    expect(saveTaskMock).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        id: 'task-1',
        startDate: '2026-03-17',
        planDate: '2026-03-17',
        startTime: '10:00',
        endTime: '11:00',
        dateMode: 'single',
      }),
    );
  });

  it('clears timed fields when a task is dropped onto an all-day date', async () => {
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-drop-task-all-day'));

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledTimes(1);
    });

    expect(saveTaskMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 'task-1',
      startDate: '2026-03-16',
      planDate: '2026-03-16',
      startTime: undefined,
      endTime: undefined,
      dateMode: 'single',
    }));
  });

  it('routes recurring occurrence resize and move through saveTask using occurrence ids', async () => {
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-resize-occurrence'));
    fireEvent.click(await screen.findByTestId('calendar-drop-occurrence'));
    fireEvent.click(await screen.findByTestId('calendar-move-occurrence'));

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledTimes(3);
    });

    expect(saveTaskMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        id: buildTaskOccurrenceRecordId('recurring-task', '2026-03-15'),
        startTime: '12:00',
        endTime: '13:00',
        occurrenceMeta: expect.objectContaining({
          taskId: 'recurring-task',
          occurrenceDate: '2026-03-15',
          effectiveDate: '2026-03-15',
        }),
      }),
    );

    expect(saveTaskMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        id: buildTaskOccurrenceRecordId('recurring-task', '2026-03-15'),
        startDate: '2026-03-16',
        planDate: '2026-03-16',
        startTime: '14:00',
        endTime: '15:00',
        occurrenceMeta: expect.objectContaining({
          taskId: 'recurring-task',
          occurrenceDate: '2026-03-15',
        }),
      }),
    );

    expect(saveTaskMock).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        id: buildTaskOccurrenceRecordId('recurring-task', '2026-03-15'),
        startDate: '2026-03-17',
        planDate: '2026-03-17',
        startTime: '15:00',
        endTime: '16:00',
        occurrenceMeta: expect.objectContaining({
          taskId: 'recurring-task',
          occurrenceDate: '2026-03-15',
        }),
      }),
    );
  });

  it('CAL-04: preserves overnight task duration when dropping onto a new time', async () => {
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-drop-overnight'));
    fireEvent.click(await screen.findByTestId('calendar-drop-overnight-late'));

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledTimes(2);
    });

    expect(saveTaskMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        id: 'overnight-task',
        startTime: '10:00',
        endTime: '14:00',
      }),
    );
    expect(saveTaskMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        id: 'overnight-task',
        startTime: '23:00',
        endTime: '03:00',
      }),
    );
  });

  it('CAL-07 & CAL-08: excludes recurring/progress from backlog and warns without overwriting when day is full', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-15T10:00:00'));
    try {
      const baseDb = await (window as any).electronAPI.dbRead();
      (window as any).electronAPI.dbRead.mockResolvedValue({
        ...baseDb,
        tasks: [
          ...baseDb.tasks,
          {
            id: 'full-day-blocker',
            title: '全天占满日程',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'single',
            startDate: '2026-03-16',
            planDate: '2026-03-16',
            startTime: '08:00',
            endTime: '22:00',
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
        ],
      });

      render(
        <AntdApp>
          <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
        </AntdApp>,
      );

      expect(await screen.findByText('普通待排任务')).toBeInTheDocument();
      expect(screen.queryByText('Recurring master backlog')).not.toBeInTheDocument();
      expect(screen.queryByText('Progress master backlog')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: '快捷排入空档' }));

      expect(await screen.findByText('该日已排满，请手动换一天或调整时间')).toBeInTheDocument();
      expect(saveTaskMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('CAL-07 & CAL-09 (D-07): loads prev-day overnight conflict even when a range task overlaps the week, skips past slots, and warns when remaining today is full', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // 2026-03-16（周一）08:30：上午 08:00-09:30 被上周日 23:00-09:30 跨夜任务占用，且上周日同时有跨周 range 任务
      vi.setSystemTime(new Date(2026, 2, 16, 8, 10, 0));
      const baseDb = await (window as any).electronAPI.dbRead();
      (window as any).electronAPI.dbRead.mockResolvedValue({
        ...baseDb,
        tasks: [
          {
            id: 'backlog-1',
            title: '待排学习任务',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            estimatedTime: 45,
            dateMode: 'single',
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
          {
            id: 'prev-range',
            title: '跨周范围任务',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'range',
            startDate: '2026-03-15',
            endDate: '2026-03-17',
            startTime: '14:00',
            endTime: '15:00',
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
          {
            id: 'prev-overnight-blocker',
            title: '周日跨周一通宵',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'single',
            startDate: '2026-03-15',
            planDate: '2026-03-15',
            startTime: '23:00',
            endTime: '09:30',
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
        ],
      });

      const { unmount } = render(
        <AntdApp>
          <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
        </AntdApp>,
      );

      fireEvent.click(await screen.findByRole('button', { name: '快捷排入空档' }));
      await waitFor(() => {
        expect(saveTaskMock).toHaveBeenCalledWith(expect.objectContaining({
          id: 'backlog-1',
          startDate: '2026-03-16',
          startTime: '09:30',
          endTime: '10:15',
        }));
      });
      unmount();

      // D-07：晚上 21:45 时上午空着但剩余时段不足 45 分钟，提示「今日剩余时段已排满」且不写入
      saveTaskMock.mockClear();
      vi.setSystemTime(new Date(2026, 2, 16, 21, 45, 0));
      (window as any).electronAPI.dbRead.mockResolvedValueOnce({
        ...baseDb,
        tasks: [
          {
            id: 'backlog-2',
            title: '晚间待排任务',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            estimatedTime: 45,
            dateMode: 'single',
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
        ],
      });
      render(
        <AntdApp>
          <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
        </AntdApp>,
      );
      fireEvent.click(await screen.findByRole('button', { name: '快捷排入空档' }));
      expect(await screen.findByText('今日剩余时段已排满，请手动换一天或调整时间')).toBeInTheDocument();
      expect(saveTaskMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('CAL-12: allows starting focus on active range tasks and prior-night overnight tasks', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    try {
      vi.setSystemTime(new Date(2026, 2, 16, 10, 0, 0));
      localStorage.removeItem('focus_active');
      render(
        <AntdApp>
          <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
        </AntdApp>,
      );

      fireEvent.click(await screen.findByTestId('calendar-start-focus-range'));
      fireEvent.click(screen.getByTestId('calendar-start-focus-overnight-prev'));

      const focusEvents = dispatchSpy.mock.calls.filter(
        ([event]) => event.type === 'start-focus-task',
      );
      expect(focusEvents).toHaveLength(2);
    } finally {
      dispatchSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('CALFOC-2: quick-schedules an unslotted recurring occurrence without false deleted-task error', async () => {
    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-click-recurring-unslotted'));

    const scheduleBtn = await screen.findByRole('button', { name: /排入 03\/16/ });
    fireEvent.click(scheduleBtn);

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledWith(expect.objectContaining({
        id: buildTaskOccurrenceRecordId('recurring-unslotted', '2026-03-16'),
        planDate: '2026-03-16',
        startTime: expect.stringMatching(/^\d{2}:\d{2}$/),
        endTime: expect.stringMatching(/^\d{2}:\d{2}$/),
        occurrenceMeta: expect.objectContaining({
          taskId: 'recurring-unslotted',
          occurrenceDate: '2026-03-16',
          source: 'resolved-recurring-occurrence',
        }),
      }));
    });
    expect(screen.queryByText('该任务已被删除')).not.toBeInTheDocument();
  });

  it('CALFOC-3: preserves dateMode, endDate, projectMeta and progressConfig when moving/dropping progress and range tasks', async () => {
    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-move-progress-task'));
    fireEvent.click(screen.getByTestId('calendar-drop-progress-allday'));
    fireEvent.click(screen.getByTestId('calendar-move-range-inside'));
    fireEvent.click(screen.getByTestId('calendar-move-range-outside'));
    fireEvent.click(screen.getByTestId('calendar-drop-range-allday'));

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledTimes(5);
    });

    // 1. progress 任务拖动改时间：保留 dateMode: 'progress'、endDate、projectMeta、progressConfig
    expect(saveTaskMock).toHaveBeenNthCalledWith(1, expect.objectContaining({
      id: 'progress-timed',
      dateMode: 'progress',
      endDate: '2026-04-30',
      startTime: '14:00',
      endTime: '15:00',
      projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
      progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 3 },
    }));

    // 2. progress 任务拖到全天：保留项目属性，仅清空起止时刻
    expect(saveTaskMock).toHaveBeenNthCalledWith(2, expect.objectContaining({
      id: 'progress-timed',
      dateMode: 'progress',
      endDate: '2026-04-30',
      startTime: undefined,
      endTime: undefined,
      projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
      progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 3 },
    }));

    // 3. range 任务在区间内改时间：保留原 startDate..endDate 与 dateMode: 'range'
    expect(saveTaskMock).toHaveBeenNthCalledWith(3, expect.objectContaining({
      id: 'range-timed',
      dateMode: 'range',
      startDate: '2026-03-15',
      endDate: '2026-03-17',
      startTime: '11:00',
      endTime: '12:00',
    }));

    // 4. range 任务拖出区间：按原天数跨度平移 startDate..endDate，保留 dateMode: 'range'
    expect(saveTaskMock).toHaveBeenNthCalledWith(4, expect.objectContaining({
      id: 'range-timed',
      dateMode: 'range',
      startDate: '2026-03-20',
      planDate: '2026-03-20',
      endDate: '2026-03-22',
      startTime: '11:00',
      endTime: '12:00',
    }));

    // 5. range 任务拖到全天：保留 dateMode: 'range' 与区间日期，清空时间
    expect(saveTaskMock).toHaveBeenNthCalledWith(5, expect.objectContaining({
      id: 'range-timed',
      dateMode: 'range',
      startDate: '2026-03-15',
      endDate: '2026-03-17',
      startTime: undefined,
      endTime: undefined,
    }));
  });

  it('CAL-2: routes progress task check in CalendarPage to setProjectTaskStatus and warns on reopening 100%-reached project', async () => {
    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-check-project-task'));
    await waitFor(() => {
      expect(setProjectTaskStatusMock).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'progress-timed',
        status: 'completed',
      }));
    });
    expect(setTaskCompletedMock).not.toHaveBeenCalled();

    setProjectTaskStatusMock.mockClear();
    fireEvent.click(screen.getByTestId('calendar-uncheck-project-full'));
    expect(await screen.findByText('进度已满，如需重新开启请先调低进度或调大目标')).toBeInTheDocument();
    expect(setProjectTaskStatusMock).not.toHaveBeenCalled();
  });

  it('CAL-6: shifts endDate by spanDays when dragging a stage progress task outside its range so startDate never exceeds endDate', () => {
    const stageProject: any = {
      id: 'stage-1',
      title: '阶段项目',
      status: 'todo',
      dateMode: 'progress',
      startDate: '2026-04-06',
      planDate: '2026-04-06',
      endDate: '2026-04-08',
      projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
      progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 2 },
    };

    const movedPastEnd = buildCalendarTaskScheduleUpdate(stageProject, {
      date: '2026-04-10',
      startTime: '09:00',
      endTime: '10:00',
    });
    expect(movedPastEnd.startDate).toBe('2026-04-10');
    expect(movedPastEnd.endDate).toBe('2026-04-12');

    const movedBeforeStart = buildCalendarTaskScheduleUpdate(stageProject, {
      date: '2026-04-04',
      startTime: '09:00',
      endTime: '10:00',
    });
    expect(movedBeforeStart.startDate).toBe('2026-04-04');
    expect(movedBeforeStart.endDate).toBe('2026-04-06');

    const movedInside = buildCalendarTaskScheduleUpdate(stageProject, {
      date: '2026-04-07',
      startTime: '09:00',
      endTime: '10:00',
    });
    expect(movedInside.startDate).toBe('2026-04-07');
    expect(movedInside.endDate).toBe('2026-04-08');
  });

  it('CAL-8: allows starting focus on active stage and continuous progress projects while blocking expired stage projects', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    try {
      vi.setSystemTime(new Date(2026, 2, 16, 10, 0, 0));
      localStorage.removeItem('focus_active');
      render(
        <AntdApp>
          <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
        </AntdApp>,
      );

      fireEvent.click(await screen.findByTestId('calendar-start-focus-progress-stage'));
      fireEvent.click(screen.getByTestId('calendar-start-focus-progress-continuous'));
      fireEvent.click(screen.getByTestId('calendar-start-focus-progress-expired'));

      const focusEvents = dispatchSpy.mock.calls.filter(([event]) => event.type === 'start-focus-task');
      expect(focusEvents).toHaveLength(2);
      expect(await screen.findByText('无法对今日之前的任务进行计时，请先将任务移至今天或以后')).toBeInTheDocument();
    } finally {
      dispatchSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('CAL-17: uses canonical TaskOccurrenceRecord id for optimistic recurring toggle and reverts when changed is false', async () => {
    let resolveToggle!: (value: any) => void;
    setTaskCompletedMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveToggle = resolve;
      }),
    );

    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-check-recurring-occ'));
    // Optimistic state uses canonical "${taskId}:${occurrenceDate}" (not "optimistic:...")
    await waitFor(() => {
      expect(screen.getByTestId('calendar-occ-ids')).toHaveTextContent('recurring-task:2026-03-16:completed');
    });
    expect(screen.getByTestId('calendar-occ-ids').textContent).not.toContain('optimistic:');

    // When command resolves { changed: false }, optimistic occurrence record is reverted cleanly
    resolveToggle({ changed: false });
    await waitFor(() => {
      expect(screen.getByTestId('calendar-occ-ids')).toHaveTextContent('');
    });
  });

  it('CAL-1: clears stale course sessionDate when navigating weeks so CourseDetailModal opens anchored to the new week', async () => {
    const baseDb = await (window as any).electronAPI.dbRead();
    (window as any).electronAPI.dbRead.mockResolvedValueOnce({
      ...baseDb,
      semesters: [
        {
          id: 'sem-1',
          name: '2026 春',
          startDate: '2026-03-16',
          totalWeeks: 16,
          isCurrent: true,
          createdAt: '',
          updatedAt: '',
          deletedAt: null,
        },
      ],
      courses: [
        {
          id: 'course-nav',
          name: '编译原理',
          color: '#3d6cb9',
          semesterId: 'sem-1',
          schedule: [
            { id: 'slot-1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', weekType: 'all', startWeek: 1, endWeek: 16 },
          ],
          createdAt: '',
          updatedAt: '',
          deletedAt: null,
        },
      ],
    });

    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-click-course-w1'));
    fireEvent.click(screen.getByTestId('calendar-next-week-button'));
    fireEvent.click(await screen.findByRole('button', { name: '完整详情' }));

    expect(await screen.findByTestId('mock-course-detail')).toHaveTextContent('2026-03-23|2026-03-23|slot-1');
  });

  it('CAL-22: rethrows error from handleQuickCreate after showing error message so WeekView can restore composer draft', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    saveTaskMock.mockRejectedValueOnce(new Error('写入被外部租约阻塞'));
    try {
      render(
        <AntdApp>
          <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
        </AntdApp>,
      );

      fireEvent.click(await screen.findByTestId('calendar-quick-create-trigger'));
      await waitFor(() => {
        expect(lastQuickCreateResultRef.current.rejected).toBe(true);
      });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('T09-08: handleQuickSchedule schedules regular backlog tasks onto their planned future/current date within the active week first', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date(2026, 2, 16, 9, 0, 0)); // 周一 2026-03-16
      const baseDb = await (window as any).electronAPI.dbRead();
      (window as any).electronAPI.dbRead.mockResolvedValue({
        ...baseDb,
        tasks: [
          {
            id: 'monday-full-blocker',
            title: '周一满档日程',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'single',
            startDate: '2026-03-16',
            planDate: '2026-03-16',
            startTime: '08:00',
            endTime: '22:00',
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
          {
            id: 'wed-planned-backlog',
            title: '周三待排学习任务',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'single',
            planDate: '2026-03-18',
            startDate: '2026-03-18',
            estimatedTime: 45,
            createdAt: '2026-03-15T00:00:00.000Z',
            updatedAt: '2026-03-15T00:00:00.000Z',
          },
        ],
      });

      render(
        <AntdApp>
          <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
        </AntdApp>,
      );

      fireEvent.click(await screen.findByRole('button', { name: '快捷排入空档' }));
      await waitFor(() => {
        expect(saveTaskMock).toHaveBeenCalledWith(expect.objectContaining({
          id: 'wed-planned-backlog',
          startDate: '2026-03-18',
          planDate: '2026-03-18',
          startTime: '08:00',
          endTime: '08:45',
        }));
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('handles regular colon-ID tasks and colon-parent recurring occurrences without mis-splitting IDs', async () => {
    const colonTasks = [
      {
        id: 'todo:colon-regular',
        title: '带冒号的普通任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'single',
        startDate: '2026-03-16',
        planDate: '2026-03-16',
        startTime: '09:00',
        endTime: '10:00',
        createdAt: '2026-03-15T00:00:00.000Z',
        updatedAt: '2026-03-15T00:00:00.000Z',
      },
      {
        id: 'import:101',
        title: '带冒号的重复模板',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'recurring',
        startDate: '2026-03-15',
        recurringRule: { frequency: 'daily', interval: 1 },
        startTime: '11:00',
        endTime: '12:00',
        createdAt: '2026-03-15T00:00:00.000Z',
        updatedAt: '2026-03-15T00:00:00.000Z',
      },
    ];
    dbTasksRef.current = colonTasks;
    const baseDb = await (window as any).electronAPI.dbRead();
    (window as any).electronAPI.dbRead.mockResolvedValue({
      ...baseDb,
      tasks: colonTasks,
    });

    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-check-colon-regular'));
    await waitFor(() => {
      expect(setTaskCompletedMock).toHaveBeenCalledWith('todo:colon-regular', true);
      expect(screen.getByTestId('calendar-task-statuses')).toHaveTextContent('todo:colon-regular=completed');
    });
    expect(screen.getByTestId('calendar-occ-ids')).toHaveTextContent('');

    fireEvent.click(screen.getByTestId('calendar-check-colon-recurring-occ'));
    await waitFor(() => {
      expect(setTaskCompletedMock).toHaveBeenCalledWith('import:101:2026-03-16', true);
      expect(screen.getByTestId('calendar-occ-ids')).toHaveTextContent('import:101:2026-03-16:completed');
    });
  });

  it('quick-schedules a regular backlog task containing a colon in its ID without false deleted-task warning', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date(2026, 2, 16, 9, 0, 0));
      const colonBacklogTasks = [
        {
          id: 'todo:colon-backlog',
          title: '带冒号的待排任务',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          planDate: '2026-03-18',
          startDate: '2026-03-18',
          estimatedTime: 30,
          createdAt: '2026-03-15T00:00:00.000Z',
          updatedAt: '2026-03-15T00:00:00.000Z',
        },
      ];
      dbTasksRef.current = colonBacklogTasks;
      const baseDb = await (window as any).electronAPI.dbRead();
      (window as any).electronAPI.dbRead.mockResolvedValue({
        ...baseDb,
        tasks: colonBacklogTasks,
      });

      render(
        <AntdApp>
          <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
        </AntdApp>,
      );

      fireEvent.click(await screen.findByRole('button', { name: '快捷排入空档' }));
      await waitFor(() => {
        expect(saveTaskMock).toHaveBeenCalledWith(expect.objectContaining({
          id: 'todo:colon-backlog',
          startDate: '2026-03-18',
          planDate: '2026-03-18',
          startTime: '08:00',
          endTime: '08:30',
        }));
      });
      expect(screen.queryByText('该任务已被删除')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
