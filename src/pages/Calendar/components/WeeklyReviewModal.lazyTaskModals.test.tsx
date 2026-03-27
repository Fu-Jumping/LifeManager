import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';

vi.mock('../../../components/MarkdownEditor', () => ({
  default: () => <div>editor</div>,
}));

vi.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ currentTheme: 'light' }),
}));

describe('WeeklyReviewModal lazy task dialogs', () => {
  beforeEach(() => {
    const db = {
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
      settings: undefined,
    };

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (db as Record<string, unknown>)[key] = value;
        return db;
      }),
    };
  });

  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders the weekly review shell without importing task dialogs before they are requested', async () => {
    vi.doMock('../../../components/TaskEditModal', () => {
      throw new Error(
        'TaskEditModal should not be imported during initial render',
      );
    });
    vi.doMock('../../../components/TaskInfoModal', () => {
      throw new Error(
        'TaskInfoModal should not be imported during initial render',
      );
    });
    vi.doMock('../../../components/ProgressTaskInfoModal', () => {
      throw new Error(
        'ProgressTaskInfoModal should not be imported during initial render',
      );
    });

    const { default: WeeklyReviewModal } = await import('./WeeklyReviewModal');

    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});
