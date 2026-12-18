import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CalendarPage from './index';
import { buildTaskOccurrenceRecordId } from '../../services/recurringTasks';

const { setTaskCompletedMock, saveTaskMock } = vi.hoisted(() => ({
  setTaskCompletedMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  saveTaskMock: vi.fn(async (task) => ({ task, tasks: [task], created: false })),
}));

vi.mock('../../commands/tasks', () => ({
  setTaskCompleted: setTaskCompletedMock,
  saveTask: saveTaskMock,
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
    </div>
  ),
}));

vi.mock('../../components/TaskEditModal', () => ({ default: () => null }));
vi.mock('../../components/TaskInfoModal', () => ({ default: () => null }));
vi.mock('../../components/ProgressTaskInfoModal', () => ({ default: () => null }));
vi.mock('./components/CourseEditModal', () => ({ default: () => null }));
vi.mock('./components/CourseDetailModal', () => ({ default: () => null }));
vi.mock('./components/WeeklyReviewModal', () => ({ default: () => null }));
vi.mock('./components/SemesterConfigModal', () => ({ default: () => null }));
vi.mock('../../components/CustomLoading', () => ({ default: () => <div>loading</div> }));

describe('CalendarPage task command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => ({
        tasks: [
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
        ],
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
    const baseDb = await (window as any).electronAPI.dbRead();
    (window as any).electronAPI.dbRead.mockResolvedValueOnce({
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

    expect(await screen.findByText('今天已经排满，请手动换一天或调整时间')).toBeInTheDocument();
    expect(saveTaskMock).not.toHaveBeenCalled();
  });
});
