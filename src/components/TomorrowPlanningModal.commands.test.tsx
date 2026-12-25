import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types';
import TomorrowPlanningModal from './TomorrowPlanningModal';

const renderModal = (ui: React.ReactElement) => render(<AntdApp>{ui}</AntdApp>);

const {
  saveTaskMock,
  setTaskPlanDateMock,
  getDBMock,
  mockTasks,
} = vi.hoisted(() => {
  const tasks: Task[] = [
    {
      id: 'pool-task',
      title: 'Pool task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:00:00.000Z',
    },
  ];
  return {
    saveTaskMock: vi.fn(async (task: Task) => ({ task, tasks: [task], created: true })),
    setTaskPlanDateMock: vi.fn<(_id: string, _date: string) => Promise<{ changed: boolean; tasks: Task[] }>>(async () => ({ changed: true, tasks: [] })),
    mockTasks: tasks,
    getDBMock: vi.fn<() => Promise<{ tasks: Task[]; settings?: { schedule?: { dayStartHour?: number } } }>>(async () => ({
      tasks,
    })),
  };
});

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
    renderModal(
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
    renderModal(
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
      status: 'todo',
      planDate: dayjs().format('YYYY-MM-DD'),
      isDailyPlan: false,
      timeSpent: 15,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:30:00.000Z',
    });

    renderModal(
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
        progressConfig: { type: 'count', total: 10, currentCount: 2, unit: '章' },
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

    renderModal(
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
    const first = renderModal(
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

    renderModal(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    expect(await screen.findByText('明日计划 (2026-03-08)')).toBeInTheDocument();
  });

  it('rejects whitespace-only titles, trims valid titles, and surfaces save errors without closing', async () => {
    renderModal(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: /添加新任务/i }));
    const [titleInput] = await screen.findAllByRole('textbox');
    fireEvent.change(titleInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(screen.getByText('请输入任务名称')).toBeInTheDocument();
    }, { timeout: 5000 });
    expect(saveTaskMock).not.toHaveBeenCalled();

    saveTaskMock.mockRejectedValueOnce(new Error('save failed'));
    fireEvent.change(titleInput, { target: { value: '  Trimmed task  ' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Trimmed task' }),
      );
    });
    expect(screen.getByTestId('tomorrow-add-task-paper-modal')).toBeInTheDocument();
  });

  it('renders clean time labels without "?" fallback and applies transient-scrollbars on scroll lists', async () => {
    const tomorrow = dayjs().add(1, 'day').format('YYYY-MM-DD');
    mockTasks.push({
      id: 'start-only-task',
      title: 'Start only task',
      status: 'todo',
      isDailyPlan: true,
      planDate: tomorrow,
      startTime: '09:30',
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:00:00.000Z',
    } as any);

    renderModal(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    expect(await screen.findByText('09:30 开始')).toBeInTheDocument();
    expect(screen.queryByText(/\?/)).not.toBeInTheDocument();
    expect(document.querySelectorAll('.transient-scrollbars').length).toBeGreaterThanOrEqual(1);
  });

  it('unifies tomorrow plan count with recurring/range read-only items, buckets startDate-only tasks, and excludes range tasks from pool (TASK-01/STAT-12)', async () => {
    const today = dayjs().format('YYYY-MM-DD');
    const tomorrow = dayjs().add(1, 'day').format('YYYY-MM-DD');
    const dayAfter = dayjs().add(2, 'day').format('YYYY-MM-DD');
    mockTasks.push(
      {
        id: 'start-date-only-tomorrow',
        title: 'StartDate only tomorrow',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'single',
        startDate: tomorrow,
        timeSpent: 0,
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T09:00:00.000Z',
      } as any,
      {
        id: 'range-spanning-tomorrow',
        title: 'Range spanning tomorrow',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'range',
        startDate: today,
        endDate: dayAfter,
        timeSpent: 0,
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T09:00:00.000Z',
      } as any,
      {
        id: 'range-outside-tomorrow',
        title: 'Range outside tomorrow',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'range',
        startDate: dayjs().add(5, 'day').format('YYYY-MM-DD'),
        endDate: dayjs().add(7, 'day').format('YYYY-MM-DD'),
        timeSpent: 0,
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T09:00:00.000Z',
      } as any,
      {
        id: 'recurring-daily-tomorrow',
        title: 'Daily recurring tomorrow',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'recurring',
        startDate: today,
        recurringRule: { frequency: 'daily', interval: 1 },
        timeSpent: 0,
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T09:00:00.000Z',
      } as any,
    );

    renderModal(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    expect(await screen.findByText('明日计划 (3)')).toBeInTheDocument();
    expect(screen.getByText('StartDate only tomorrow')).toBeInTheDocument();
    expect(screen.getByTestId('tomorrow-plan-remove-start-date-only-tomorrow')).toBeInTheDocument();

    const rangeCard = screen.getByTestId('tomorrow-plan-readonly-range-spanning-tomorrow');
    expect(rangeCard).toHaveTextContent('Range spanning tomorrow');
    expect(rangeCard).toHaveTextContent('跨天任务');

    const recurringCard = screen.getByTestId(`tomorrow-plan-readonly-recurring-daily-tomorrow:${tomorrow}`);
    expect(recurringCard).toHaveTextContent('Daily recurring tomorrow');
    expect(recurringCard).toHaveTextContent('重复任务');

    fireEvent.click(screen.getByTestId('tomorrow-plan-open-pool'));
    expect(await screen.findByText('任务池 (1)')).toBeInTheDocument();
    expect(screen.getByText('Pool task')).toBeInTheDocument();
    expect(screen.queryByText('Range outside tomorrow')).not.toBeInTheDocument();
  });

  it('HS-7: resets addTaskDirtyRef after save so reopening and cancelling an untouched form does not show a discard confirmation', async () => {
    renderModal(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    // 1) Open add-task modal, edit title, and save
    fireEvent.click(await screen.findByRole('button', { name: /添加新任务/i }));
    const [titleInput] = await screen.findAllByRole('textbox');
    fireEvent.change(titleInput, { target: { value: '已保存的新任务' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledTimes(1);
    });

    // 2) Immediately reopen add-task modal without editing and click Cancel
    fireEvent.click(screen.getByRole('button', { name: /添加新任务/i }));
    await screen.findByTestId('tomorrow-add-task-paper-modal');
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));

    expect(screen.queryByText('尚未保存新任务，是否直接关闭？')).not.toBeInTheDocument();
  });

  it('HS-15: keeps a single renderReadonlyTomorrowTaskCard definition without dead nested copies', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const source = readFileSync('src/components/TomorrowPlanningModal.tsx', 'utf8');
    const matches = source.match(/const renderReadonlyTomorrowTaskCard\s*=/g) ?? [];
    expect(matches).toHaveLength(1);
  });

  it('T05-09: blocks half-filled timeRange, ignores IME Enter composition, and prevents closing main modal during active save', async () => {
    const onSuccess = vi.fn();
    let resolveMove!: (value: { changed: boolean; tasks: Task[] }) => void;
    setTaskPlanDateMock.mockImplementationOnce(
      () => new Promise<{ changed: boolean; tasks: Task[] }>((resolve) => {
        resolveMove = resolve;
      }),
    );

    renderModal(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={onSuccess}
      />,
    );

    // 1) Active task move disables "完成计划" until saved
    fireEvent.click(await screen.findByTestId('tomorrow-plan-open-pool'));
    fireEvent.click(await screen.findByTestId('tomorrow-plan-add-pool-task'));

    const doneButton = screen.getByRole('button', { name: /完成计划/ });
    await waitFor(() => {
      expect(doneButton).toBeDisabled();
    });
    fireEvent.click(doneButton);
    expect(onSuccess).not.toHaveBeenCalled();

    resolveMove({ changed: true, tasks: [] });
    await waitFor(() => {
      expect(doneButton).not.toBeDisabled();
    });

    // 2) IME Enter on title input must not submit
    fireEvent.click(screen.getByRole('button', { name: /添加新任务/i }));
    const [titleInput] = await screen.findAllByRole('textbox');
    fireEvent.change(titleInput, { target: { value: '输入法组字中' } });
    fireEvent.keyDown(titleInput, { key: 'Enter', keyCode: 229, isComposing: true });
    expect(saveTaskMock).not.toHaveBeenCalled();

    // 3) Half-filled timeRange triggers validation error instead of silently dropping
    const addModal = screen.getByTestId('tomorrow-add-task-paper-modal');
    const timeInputs = Array.from(addModal.querySelectorAll('.ant-picker-input input')) as HTMLInputElement[];
    expect(timeInputs.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(timeInputs[0]);
    fireEvent.change(timeInputs[0], { target: { value: '09:00' } });
    fireEvent.keyDown(timeInputs[0], { key: 'Enter', code: 'Enter' });
    fireEvent.blur(timeInputs[0]);
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(screen.getByText('请同时选择开始时间和结束时间')).toBeInTheDocument();
    }, { timeout: 5000 });
    expect(saveTaskMock).not.toHaveBeenCalled();
  });
});
