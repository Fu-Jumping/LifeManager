import React from 'react';
import { render, screen } from '@testing-library/react';
import DailySummaryExport from '../DailySummaryExport';
import { beforeEach, describe, it, expect, vi } from 'vitest';

const captured = {
  pieProps: [] as Record<string, any>[],
  cellProps: [] as Record<string, any>[],
  lineProps: [] as Record<string, any>[],
};

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  PieChart: ({ children }: any) => <div>{children}</div>,
  Pie: (props: any) => {
    captured.pieProps.push(props);
    return <div>{props.children}</div>;
  },
  Cell: (props: any) => {
    captured.cellProps.push(props);
    return <div>Cell</div>;
  },
  Tooltip: () => <div>Tooltip</div>,
  Legend: () => <div>Legend</div>,
  BarChart: () => <div>BarChart</div>,
  Bar: () => <div>Bar</div>,
  LineChart: ({ children }: any) => <div>{children}</div>,
  Line: (props: any) => {
    captured.lineProps.push(props);
    return <div>Line</div>;
  },
  XAxis: () => <div>XAxis</div>,
  YAxis: () => <div>YAxis</div>,
  CartesianGrid: () => <div>CartesianGrid</div>,
  ReferenceLine: () => <div>ReferenceLine</div>,
}));

vi.mock('../../hooks/useAphorism', () => ({
  useDailyQuote: () => 'Test Quote',
}));

describe('DailySummaryExport', () => {
  beforeEach(() => {
    captured.pieProps = [];
    captured.cellProps = [];
    captured.lineProps = [];
  });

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
    sectionVisibility: {
      sleep: true,
      focus: true,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: true,
      habits: true,
      tomorrowTasks: true,
    },
  };

  it('renders daily summary export component', () => {
    render(<DailySummaryExport {...mockProps} />);
    expect(screen.getByText('每日总结')).toBeInTheDocument();
  });

  it('uses the botanical long-poster canvas contract', () => {
    render(<DailySummaryExport {...mockProps} />);
    const root = document.getElementById('daily-summary-export');

    expect(root).toHaveAttribute('data-testid', 'daily-summary-export');
    expect(root).toHaveStyle({ width: '1600px' });
    expect(root?.style.height).toBe('');
    expect(screen.getByText(/Generated on/)).toBeInTheDocument();
    expect(screen.queryByText(/Generatrd/)).not.toBeInTheDocument();
  });

  it('keeps full-poster botanical side art in the background and anchors bottom art after content', () => {
    const { container } = render(<DailySummaryExport {...mockProps} />);

    const sideDecor = screen.getAllByTestId('daily-summary-export-side-decor');
    expect(sideDecor).toHaveLength(2);
    expect(sideDecor[0]).toHaveAttribute('src', expect.stringContaining('mpjtpwy3-jyafsjv.png'));
    expect(sideDecor[1]).toHaveAttribute('src', expect.stringContaining('mpjtpwy3-hr2dql0.png'));
    const bottomDecor = container.querySelector('.daily-summary-export__bottom-decor');
    expect(bottomDecor).toBeTruthy();
    expect(bottomDecor?.compareDocumentPosition(screen.getByText(/Generated on/))).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
  });

  it('uses the exported vertical background as the main content poster backdrop', () => {
    render(<DailySummaryExport {...mockProps} />);

    const mainBackground = screen.getByTestId('daily-summary-export-main-background');
    expect(mainBackground).toHaveAttribute('src', expect.stringContaining('ExportedImageBackground.png'));
    expect(mainBackground).toHaveAttribute('src', expect.not.stringContaining('.figma'));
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
  it('does not render the journal-library entry button inside export output', () => {
    render(<DailySummaryExport {...mockProps} />);

    expect(screen.queryByRole('button', { name: '查看日记库' })).not.toBeInTheDocument();
    expect(screen.queryByText('查看日记库')).not.toBeInTheDocument();
  });

  it('disables chart animation in export mode', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        focusLogs={[
          { id: 'f1', date: '2023-10-25', startTime: '09:00', endTime: '09:30', duration: 30, tag: '深度工作' },
          { id: 'f2', date: '2023-10-25', startTime: '10:00', endTime: '10:20', duration: 20, tag: '复习' },
        ]}
      />
    );

    expect(captured.pieProps).not.toHaveLength(0);
    expect(captured.lineProps).not.toHaveLength(0);
    expect(captured.pieProps.every((props) => props.isAnimationActive === false)).toBe(true);
    expect(captured.lineProps.every((props) => props.isAnimationActive === false)).toBe(true);
  });

  it('keeps chart colors light while preserving accent theme metadata', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        theme="sunset"
        focusLogs={[
          { id: 'f1', date: '2023-10-25', startTime: '09:00', endTime: '09:30', duration: 30, tag: '深度工作' },
        ]}
      />,
    );

    expect(document.getElementById('daily-summary-export')).toHaveAttribute('data-theme', 'sunset');
    expect(captured.cellProps.at(0)?.fill).toBe('#0EA5E9');
  });

  it('hides disabled sections from the export output', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        sectionVisibility={{
          ...mockProps.sectionVisibility,
          focus: false,
          journal: false,
          tomorrowTasks: false,
        }}
      />,
    );

    expect(screen.queryByText('专注分布')).not.toBeInTheDocument();
    expect(screen.queryByText('时段分布')).not.toBeInTheDocument();
    expect(screen.queryByText('专注记录')).not.toBeInTheDocument();
    expect(screen.queryByText('今日记录')).not.toBeInTheDocument();
    expect(screen.queryByText('明日计划')).not.toBeInTheDocument();
    expect(screen.getByText('每日总结')).toBeInTheDocument();
  });

  it('keeps the project progress section visible with an empty state when enabled but no project exists', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        sectionVisibility={{
          ...mockProps.sectionVisibility,
          sleep: false,
          focus: false,
          diet: false,
          journal: false,
          tasks: false,
          habits: false,
          tomorrowTasks: false,
          projectProgress: true,
        }}
      />,
    );

    expect(screen.getByText('项目进度')).toBeInTheDocument();
    expect(screen.getByText('暂无进行中的子项目')).toBeInTheDocument();
  });

  it('collapses hidden export columns instead of keeping an empty column gap', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        sectionVisibility={{
          sleep: false,
          focus: false,
          diet: false,
          journal: false,
          tasks: true,
          projectProgress: false,
          habits: false,
          tomorrowTasks: false,
        }}
      />,
    );

    expect(screen.getAllByTestId('daily-summary-export-column')).toHaveLength(1);
    expect(screen.getByText('待办清单')).toBeInTheDocument();
  });

  it('rebalances long export sections instead of leaving one static column overloaded', () => {
    const manyTasks = Array.from({ length: 18 }, (_, index) => ({
      id: `task-${index}`,
      title: `复习计划 ${index + 1}`,
      status: 'completed' as const,
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2023-10-25T00:00:00.000Z',
      updatedAt: '2023-10-25T00:00:00.000Z',
    }));

    render(
      <DailySummaryExport
        {...mockProps}
        journal={Array.from({ length: 24 }, (_, index) => `今日学习记录第 ${index + 1} 条：保持复盘，继续推进。`).join('\n')}
        tasks={manyTasks}
        tomorrowTasks={manyTasks.slice(0, 10)}
      />,
    );

    const columns = screen.getAllByTestId('daily-summary-export-column');
    expect(columns).toHaveLength(2);

    const weights = columns.map((column) => Number(column.getAttribute('data-estimated-weight')));
    expect(Math.abs(weights[0] - weights[1])).toBeLessThanOrEqual(6);
    expect(columns[0].querySelector('[data-section-id="tasks"]')).toBeTruthy();
    expect(columns[1].querySelector('[data-section-id="journal"]')).toBeTruthy();
  });
});
