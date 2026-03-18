import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WeeklyReviewModal from './WeeklyReviewModal';

describe('WeeklyReviewModal project visibility', () => {
  beforeEach(() => {
    const db: any = {
      tasks: [
        {
          id: 'project-overlap',
          title: 'Overlap Project',
          status: 'completed',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: '2026-03-01',
          endDate: '2026-03-20',
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-08T00:00:00.000Z',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 10 },
          projectMeta: {
            kind: 'stage',
            status: 'completed',
            manualStatus: null,
            completedAt: '2026-03-08',
            completionSource: 'manual',
          },
        },
        {
          id: 'project-paused',
          title: 'Paused Project',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: '2026-03-10',
          createdAt: '2026-03-10T00:00:00.000Z',
          updatedAt: '2026-03-10T00:00:00.000Z',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
          projectMeta: {
            kind: 'continuous',
            status: 'paused',
            manualStatus: 'paused',
          },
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
      settings: undefined,
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };
  });

  it('shows overlapping in-progress/completed projects and hides paused projects', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-16')}
          endDate={dayjs('2026-03-22')}
        />
      </AntdApp>,
    );

    expect((await screen.findAllByText('Overlap Project')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Paused Project')).not.toBeInTheDocument();
  });
});
