import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/db', () => ({
  getDB: vi.fn(async () => ({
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
      general: {},
      schedule: { startOfWeek: 1 },
      focus: {},
      notifications: {},
      interface: {},
      diet: {},
    },
  })),
  updateDB: vi.fn(async (_key: string, value: unknown) => value),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

describe('TaskManager lazy modal loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders without importing low-frequency task dialogs before they are requested', async () => {
    vi.doMock('../components/MarkdownEditor', () => {
      throw new Error(
        'MarkdownEditor should not be imported during initial render',
      );
    });
    vi.doMock('../components/TaskDatePicker', () => {
      throw new Error(
        'TaskDatePicker should not be imported during initial render',
      );
    });
    vi.doMock('../components/TaskEditModal', () => {
      throw new Error(
        'TaskEditModal should not be imported during initial render',
      );
    });
    vi.doMock('../components/TaskInfoModal', () => {
      throw new Error(
        'TaskInfoModal should not be imported during initial render',
      );
    });
    vi.doMock('../components/ProgressTaskInfoModal', () => {
      throw new Error(
        'ProgressTaskInfoModal should not be imported during initial render',
      );
    });
    vi.doMock('../components/RecycleBinModal', () => {
      throw new Error(
        'RecycleBinModal should not be imported during initial render',
      );
    });

    const { default: TaskManager } = await import('./TaskManager');

    render(<TaskManager />);

    expect(
      await screen.findByRole('tab', { name: /列表/ }),
    ).toBeInTheDocument();
  }, 60000);
});
