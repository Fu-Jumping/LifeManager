import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import SleepStatistics from './SleepStatistics';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  ComposedChart: ({ children }: any) => <svg>{children}</svg>,
  Bar: () => <g />,
  Line: () => <g />,
  XAxis: () => <g />,
  YAxis: () => <g />,
  CartesianGrid: () => <g />,
  Tooltip: () => null,
  Legend: () => null,
  ScatterChart: ({ children }: any) => <svg>{children}</svg>,
  Scatter: () => <g />,
  ZAxis: () => <g />,
  ReferenceLine: () => <g />,
  Cell: () => <g />,
}));

describe('SleepStatistics', () => {
  it('excludes deleted sleep records from visible statistics', () => {
    render(
      <SleepStatistics
        dateRange={[dayjs('2026-03-01'), dayjs('2026-03-07')]}
        records={[
          {
            id: 'sleep-active',
            date: '2026-03-01',
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 480,
            quality: 4,
            tags: [],
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T08:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'sleep-deleted',
            date: '2026-03-02',
            bedTime: '00:30',
            wakeTime: '06:30',
            duration: 360,
            quality: 1,
            tags: [],
            createdAt: '2026-03-02T00:00:00.000Z',
            updatedAt: '2026-03-02T06:30:00.000Z',
            deletedAt: '2026-03-02T07:00:00.000Z',
          },
        ]}
      />,
    );

    expect(screen.getByText('8h 0m')).toBeInTheDocument();
    expect(screen.queryByText('7h 0m')).not.toBeInTheDocument();
    expect(screen.queryByText(/2\.5/)).not.toBeInTheDocument();
    expect(screen.getByText((_, node) => node?.textContent === '1天')).toBeInTheDocument();
  });
});
