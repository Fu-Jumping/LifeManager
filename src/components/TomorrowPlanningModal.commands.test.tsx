import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TomorrowPlanningModal from './TomorrowPlanningModal';

const {
  saveTaskMock,
  setTaskPlanDateMock,
  getDBMock,
  mockTasks,
} = vi.hoisted(() => ({
  saveTaskMock: vi.fn(async (task) => ({ task, tasks: [task], created: true })),
  setTaskPlanDateMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  mockTasks: [
    {
      id: 'pool-task',
      title: 'Pool task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:00:00.000Z',
    },
  ],
  getDBMock: vi.fn(async () => ({
    tasks: mockTasks,
  })),
}));

vi.mock('../commands/tasks', () => ({
  saveTask: saveTaskMock,
  setTaskPlanDate: setTaskPlanDateMock,
}));

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: getDBMock,
}));

vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({ currentTheme: 'emerald' }),
}));

describe('TomorrowPlanningModal command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTasks.splice(0, mockTasks.length, {
      id: 'pool-task',
      title: 'Pool task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:00:00.000Z',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('adds an existing task to tomorrow plan through task command', async () => {
    render(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    fireEvent.click(await screen.findByTestId('tomorrow-plan-open-pool'));
    fireEvent.click(await screen.findByTestId('tomorrow-plan-add-pool-task'));

    await waitFor(() => {
      expect(setTaskPlanDateMock).toHaveBeenCalledWith(
        'pool-task',
        dayjs().add(1, 'day').format('YYYY-MM-DD'),
      );
    });
  });

  it('creates a new tomorrow task through task command', async () => {
    render(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: /添加新任务/i }));

    const [titleInput] = await screen.findAllByRole('textbox');
    fireEvent.change(titleInput, { target: { value: 'New tomorrow task' } });

    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'New tomorrow task',
          planDate: dayjs().add(1, 'day').format('YYYY-MM-DD'),
          isDailyPlan: true,
        }),
      );
    });
  });

  it('includes today planned but incomplete tasks in the pool for tomorrow planning', async () => {
    mockTasks.push({
      id: 'today-planned-task',
      title: 'Today planned task',
      status: 'in_progress',
      planDate: dayjs().format('YYYY-MM-DD'),
      isDailyPlan: false,
      timeSpent: 15,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:30:00.000Z',
    });

    render(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    fireEvent.click(await screen.findByTestId('tomorrow-plan-open-pool'));
    fireEvent.click(await screen.findByTestId('tomorrow-plan-add-today-planned-task'));

    await waitFor(() => {
      expect(setTaskPlanDateMock).toHaveBeenCalledWith(
        'today-planned-task',
        dayjs().add(1, 'day').format('YYYY-MM-DD'),
      );
    });
  });

  it('excludes deleted, archived, project, recurring, and completed tasks from both pool and tomorrow list', async () => {
    const tomorrow = dayjs().add(1, 'day').format('YYYY-MM-DD');
    mockTasks.push(
      {
        id: 'deleted-task',
        title: 'Deleted task',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        deletedAt: '2026-03-23T10:00:00.000Z',
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T10:00:00.000Z',
      },
      {
        id: 'archived-task',
        title: 'Archived task',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        archived: true,
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T10:00:00.000Z',
      },
      {
        id: 'project-task',
        title: 'Project task',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'progress',
        timeSpent: 0,
        progressConfig: { type: 'count', total: 10, current: 2, unit: '章' },
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T10:00:00.000Z',
      },
      {
        id: 'recurring-task',
        title: 'Recurring task',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'recurring',
        planDate: tomorrow,
        timeSpent: 0,
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T10:00:00.000Z',
      },
      {
        id: 'completed-task',
        title: 'Completed task',
        status: 'completed',
        isDailyPlan: false,
        planDate: tomorrow,
        timeSpent: 0,
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T10:00:00.000Z',
      },
    );

    render(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    fireEvent.click(await screen.findByTestId('tomorrow-plan-open-pool'));

    expect(await screen.findByText('Pool task')).toBeInTheDocument();
    expect(screen.queryByText('Deleted task')).not.toBeInTheDocument();
    expect(screen.queryByText('Archived task')).not.toBeInTheDocument();
    expect(screen.queryByText('Project task')).not.toBeInTheDocument();
    expect(screen.queryByText('Recurring task')).not.toBeInTheDocument();
    expect(screen.queryByText('Completed task')).not.toBeInTheDocument();
  });

  it('uses explicit targetDate prop and falls back to logical today + 1 under dayStartHour', async () => {
    const first = render(
      <TomorrowPlanningModal
        visible
        targetDate="2026-04-10"
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    expect(await screen.findByText('明日计划 (2026-04-10)')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('tomorrow-plan-open-pool'));
    fireEvent.click(await screen.findByTestId('tomorrow-plan-add-pool-task'));
    await waitFor(() => {
      expect(setTaskPlanDateMock).toHaveBeenCalledWith('pool-task', '2026-04-10');
    });
    first.unmount();

    // 验证未传 targetDate 时在 dayStartHour=4 的凌晨 03:00 窗口回落为逻辑今天(03-07) + 1 = 03-08
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 2, 8, 3, 0, 0));
    getDBMock.mockResolvedValueOnce({
      tasks: mockTasks,
      settings: { schedule: { dayStartHour: 4 } },
    });

    render(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    expect(await screen.findByText('明日计划 (2026-03-08)')).toBeInTheDocument();
  });
});
