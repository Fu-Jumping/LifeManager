import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import DietStatistics from './DietStatistics';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  BarChart: ({ children }: any) => <svg>{children}</svg>,
  Bar: () => <g />,
  XAxis: () => <g />,
  YAxis: () => <g />,
  CartesianGrid: () => <g />,
  Tooltip: () => null,
  Legend: () => null,
}));

vi.mock('../../../../components/LegendPieChart', () => ({
  default: () => <div data-testid="legend-pie-chart" />,
}));

describe('DietStatistics', () => {
  it('excludes deleted diet and water records from summary statistics', () => {
    render(
      <DietStatistics
        dateRange={[dayjs('2026-03-01'), dayjs('2026-03-07')]}
        dietRecords={[
          {
            id: 'diet-active',
            date: '2026-03-01',
            time: '12:00',
            type: 'lunch',
            name: 'Active lunch',
            tags: ['takeout'],
            cost: 20,
            createdAt: '2026-03-01T12:00:00.000Z',
            updatedAt: '2026-03-01T12:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'diet-deleted',
            date: '2026-03-02',
            time: '18:00',
            type: 'dinner',
            name: 'Deleted dinner',
            tags: ['restaurant'],
            cost: 35,
            createdAt: '2026-03-02T18:00:00.000Z',
            updatedAt: '2026-03-02T18:00:00.000Z',
            deletedAt: '2026-03-02T19:00:00.000Z',
          },
        ]}
        waterRecords={[
          {
            id: 'water-active',
            date: '2026-03-01',
            amount: 1500,
            goal: 2000,
            goalUpdatedAt: '2026-03-01T00:00:00.000Z',
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T10:00:00.000Z',
            deletedAt: null,
            intakes: [],
          },
          {
            id: 'water-deleted',
            date: '2026-03-02',
            amount: 900,
            goal: 2000,
            goalUpdatedAt: '2026-03-02T00:00:00.000Z',
            createdAt: '2026-03-02T00:00:00.000Z',
            updatedAt: '2026-03-02T10:00:00.000Z',
            deletedAt: '2026-03-02T11:00:00.000Z',
            intakes: [],
          },
        ]}
      />,
    );

    expect(screen.getByText('1500 / 214')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('100')).toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
  });
});
