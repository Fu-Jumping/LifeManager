import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DailySummary from './DailySummary';

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

vi.mock('../hooks/useAphorism', () => ({ useDailyQuote: () => 'Test Quote' }));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

describe('DailySummary project visibility', () => {
  beforeEach(async () => {
    const today = dayjs().format('YYYY-MM-DD');
    const { getDB } = await import('../services/db');

    (getDB as any).mockResolvedValue({
      settings: {
        general: {},
        schedule: { dayStartHour: 0 },
        focus: {},
        notifications: {},
        interface: {},
        diet: {},
      },
      tasks: [
        {
          id: 'regular-1',
          title: 'Regular Today',
          status: 'completed',
          isDailyPlan: false,
          timeSpent: 0,
          startDate: today,
          planDate: today,
          createdAt: `${today}T08:00:00.000Z`,
          updatedAt: `${today}T08:00:00.000Z`,
        },
        {
          id: 'project-active',
          title: 'Project Active',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: today,
          createdAt: `${today}T08:00:00.000Z`,
          updatedAt: `${today}T08:00:00.000Z`,
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
          projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
        },
        {
          id: 'project-paused',
          title: 'Project Paused',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: today,
          createdAt: `${today}T08:00:00.000Z`,
          updatedAt: `${today}T08:00:00.000Z`,
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
          projectMeta: { kind: 'continuous', status: 'paused', manualStatus: 'paused' },
        },
        {
          id: 'project-completed-yesterday',
          title: 'Project Done Yesterday',
          status: 'completed',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: dayjs(today).subtract(3, 'day').format('YYYY-MM-DD'),
          createdAt: `${today}T08:00:00.000Z`,
          updatedAt: `${today}T08:00:00.000Z`,
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 10 },
          projectMeta: {
            kind: 'continuous',
            status: 'completed',
            manualStatus: null,
            completedAt: dayjs(today).subtract(1, 'day').format('YYYY-MM-DD'),
            completionSource: 'manual',
          },
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
    });
  });

  it('shows only visible projects and keeps completion stats scoped to regular tasks', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    expect((await screen.findAllByText('Regular Today')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Project Active').length).toBeGreaterThan(0);
    expect(screen.queryByText('Project Paused')).not.toBeInTheDocument();
    expect(screen.queryByText('Project Done Yesterday')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText((content) => content.includes('完成: 1/1'))).toBeInTheDocument();
    });
  });
});
