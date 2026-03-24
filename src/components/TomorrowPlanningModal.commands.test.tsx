import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TomorrowPlanningModal from './TomorrowPlanningModal';

const {
  saveTaskMock,
  setTaskPlanDateMock,
} = vi.hoisted(() => ({
  saveTaskMock: vi.fn(async (task) => ({ task, tasks: [task], created: true })),
  setTaskPlanDateMock: vi.fn(async () => ({ changed: true, tasks: [] })),
}));

vi.mock('../commands/tasks', () => ({
  saveTask: saveTaskMock,
  setTaskPlanDate: setTaskPlanDateMock,
}));

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(async () => ({
    tasks: [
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
  })),
}));

vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({ currentTheme: 'emerald' }),
}));

describe('TomorrowPlanningModal command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('adds an existing task to tomorrow plan through task command', async () => {
    render(
      <TomorrowPlanningModal
        visible
        onCancel={() => undefined}
        onSuccess={() => undefined}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: /打开任务池/i }));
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

    const titleInput = await screen.findByPlaceholderText(/请输入任务名称/i);
    fireEvent.change(titleInput, { target: { value: 'New tomorrow task' } });

    fireEvent.click(screen.getByRole('button', { name: /确\s*定|ok/i }));

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'New tomorrow task',
          planDate: dayjs().add(1, 'day').format('YYYY-MM-DD'),
        }),
      );
    });
  });
});
