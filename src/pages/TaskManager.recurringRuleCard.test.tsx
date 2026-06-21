import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TaskManager from './TaskManager';
import { getDB } from '../services/db';

vi.mock('../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(async (_key: string, value: unknown) => value),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

const saveTaskMock = vi.fn(async (task: any) => ({
  task,
  tasks: [task],
  created: false,
}));

vi.mock('../commands/tasks', () => ({
  saveTask: (...args: any[]) => saveTaskMock(...args),
  softDeleteTask: vi.fn(async () => ({ tasks: [] })),
}));

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

describe('TaskManager recurring rule cards', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    (getDB as any).mockResolvedValue({
      tasks: [
        {
          id: 'recurring-task',
          title: 'Daily recurring',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'recurring',
          startDate: '2026-05-01',
          recurringRule: {
            frequency: 'daily',
            interval: 1,
          },
          createdAt: '2026-05-01T08:00:00.000Z',
          updatedAt: '2026-05-01T08:00:00.000Z',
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
        general: {},
        schedule: { startOfWeek: 1 },
        focus: {},
        notifications: {},
        interface: {},
        diet: {},
      },
    });
  });

  it('does not render a direct complete action for recurring kanban rule cards', async () => {
    render(
      <AntdApp>
        <TaskManager />
      </AntdApp>,
    );

    await screen.findByRole('button', { name: /新建任务/i });
    fireEvent.click(screen.getByRole('tab', { name: /看板/i }));

    await waitFor(() => {
      expect(screen.getByTestId('task-kanban-column-todo')).toBeInTheDocument();
    });

    const todoColumn = screen.getByTestId('task-kanban-column-todo');
    const recurringText = await within(todoColumn).findByText('Daily recurring');
    const card = recurringText.closest('.task-manager-task-card');
    expect(card).not.toBeNull();
    expect(card).toHaveTextContent('重复规则');
    expect((card as HTMLElement).querySelector('.anticon-check-circle')).toBeNull();
    expect(saveTaskMock).not.toHaveBeenCalled();
  });
});
