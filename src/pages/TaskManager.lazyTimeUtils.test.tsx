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

describe('TaskManager lightweight date formatting bootstrap', () => {
  afterEach(() => {
    vi.doUnmock('../utils/timeUtils');
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders without importing the full timeUtils module during initial render', async () => {
    vi.doMock('../utils/timeUtils', () => {
      throw new Error('timeUtils should not be imported during initial render');
    });

    const { default: TaskManager } = await import('./TaskManager');

    render(<TaskManager />);

    expect(
      await screen.findByRole('tab', { name: /列表/ }),
    ).toBeInTheDocument();
  }, 60000);
});
