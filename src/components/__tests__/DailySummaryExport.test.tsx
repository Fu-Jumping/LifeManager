import React from 'react';
import { render, screen } from '@testing-library/react';
import DailySummaryExport from '../DailySummaryExport';
import { describe, it, expect, vi } from 'vitest';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  PieChart: () => <div>PieChart</div>,
  Pie: () => <div>Pie</div>,
  Cell: () => <div>Cell</div>,
  Tooltip: () => <div>Tooltip</div>,
  Legend: () => <div>Legend</div>,
  BarChart: () => <div>BarChart</div>,
  Bar: () => <div>Bar</div>,
  LineChart: () => <div>LineChart</div>,
  Line: () => <div>Line</div>,
  XAxis: () => <div>XAxis</div>,
  YAxis: () => <div>YAxis</div>,
  CartesianGrid: () => <div>CartesianGrid</div>,
  ReferenceLine: () => <div>ReferenceLine</div>,
}));

vi.mock('../../hooks/useAphorism', () => ({
  useDailyQuote: () => 'Test Quote',
}));

describe('DailySummaryExport', () => {
  const mockProps = {
    date: '2023-10-25',
    stats: {
      focus: '5h 30m',
      words: 1000,
      completion: '80%',
      tomorrow: 3,
    },
    focusLogs: [],
    tasks: [],
    habits: [],
    habitRecords: [],
    journal: '',
    tomorrowTasks: [],
  };

  it('renders daily summary export component', () => {
    render(<DailySummaryExport {...mockProps} />);
    expect(screen.getByText('每日总结')).toBeInTheDocument();
  });

  it('renders project date summary instead of project kind and status on export cards', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        date="2026-03-12"
        tasks={[
          {
            id: 'project-1',
            title: 'HTML、CSS',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-03-08',
            endDate: '2026-03-21',
            createdAt: '2026-03-08T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:00.000Z',
            progressConfig: { type: 'count', total: 100, unit: '集', currentCount: 34 },
            projectMeta: { kind: 'stage', status: 'in_progress' },
          },
        ]}
      />,
    );

    expect(screen.getByText('2026-03-08 ~ 2026-03-21')).toBeInTheDocument();
    expect(screen.queryByText(/阶段型项目/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^进行中$/)).not.toBeInTheDocument();
  });

  it('renders translated sleep tags', () => {
    const propsWithSleep = {
      ...mockProps,
      sleep: {
        date: '2023-10-25',
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 480,
        quality: 4,
        tags: ['caffeine', 'reading'],
        remark: '',
      },
    };
    render(<DailySummaryExport {...propsWithSleep} />);
    expect(screen.getByText(/咖啡因/)).toBeInTheDocument();
    expect(screen.getByText(/阅读/)).toBeInTheDocument();
  });
});
