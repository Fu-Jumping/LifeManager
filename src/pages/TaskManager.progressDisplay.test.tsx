import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/db', () => ({
  getDB: vi.fn(async () => ({
    tasks: [
      {
        id: 'project-1',
        title: '按天推进项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        color: '#10b981',
        dateMode: 'progress',
        startDate: '2026-03-10',
        endDate: '2026-03-30',
        createdAt: '2026-03-10T00:00:00.000Z',
        updatedAt: '2026-03-12T00:00:00.000Z',
        progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 8 },
        projectMeta: { kind: 'stage', status: 'in_progress' },
      },
    ],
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

describe('TaskManager progress display semantics', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-11T10:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('LM-006 (Q11): preserves persisted day-based project progress in the table view instead of truncating it', async () => {
    const { default: TaskManager } = await import('./TaskManager');

    render(<TaskManager />);

    await waitFor(() => {
      expect(
        screen.getAllByText((_, node) => node?.textContent === '8 / 10 天').length,
      ).toBeGreaterThan(0);
    });
  });
});
