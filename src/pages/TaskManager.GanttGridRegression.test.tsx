import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';

import TaskManager from './TaskManager';
import { getDB } from '../services/db';

vi.mock('../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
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

describe('TaskManager gantt grid regression', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    (getDB as any).mockResolvedValue({
      tasks: Array.from({ length: 40 }, (_, index) => {
        const date = dayjs().add(index % 10, 'day').format('YYYY-MM-DD');
        return {
          id: `task-${index + 1}`,
          title: `Grid Task ${index + 1}`,
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          startDate: date,
          endDate: date,
          createdAt: dayjs().toISOString(),
          updatedAt: dayjs().toISOString(),
        };
      }),
      habits: [],
      habitRecords: [],
      focusLogs: [],
      taskOccurrences: [],
      journals: {},
    });
  });

  it('sizes the gantt content layer to cover all date columns and task rows', async () => {
    render(<TaskManager />);

    await screen.findByText('Grid Task 1');

    const tabs = screen.getAllByRole('tab');
    fireEvent.click(tabs[4] as Element);

    const content = await screen.findByTestId('task-gantt-content');

    expect(content).toHaveStyle({
      width: '1440px',
      height: '1960px',
    });

    expect(screen.getByTestId('task-gantt-grid-background')).toBeInTheDocument();
  });

  it('renders recurring occurrences as one row with multiple visible segments', async () => {
    (getDB as any).mockResolvedValueOnce({
      tasks: [
        {
          id: 'recurring-task',
          title: 'Daily recurring',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'recurring',
          startDate: dayjs().format('YYYY-MM-DD'),
          recurringRule: {
            frequency: 'daily',
            interval: 1,
          },
          createdAt: dayjs().toISOString(),
          updatedAt: dayjs().toISOString(),
        },
      ],
      taskOccurrences: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      journals: {},
    });

    render(<TaskManager />);

    await screen.findByText('Daily recurring');

    const tabs = screen.getAllByRole('tab');
    fireEvent.click(tabs[4] as Element);

    expect(await screen.findByTestId('task-gantt-row-label-recurring-task')).toBeInTheDocument();
    expect(screen.getAllByTestId('task-gantt-segment-recurring-task').length).toBeGreaterThan(3);
  });
});
