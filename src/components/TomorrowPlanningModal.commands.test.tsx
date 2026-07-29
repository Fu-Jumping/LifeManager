import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
});
