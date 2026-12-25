import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import DailySummaryExport from './DailySummaryExport';
import type { Task } from '../types';

const captured = {
  lineProps: [] as Array<Record<string, unknown>>,
};

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  PieChart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Pie: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Cell: () => <div />,
  Tooltip: () => <div />,
  LineChart: ({ data, children }: { data?: unknown[]; children?: React.ReactNode }) => {
    captured.lineProps.push({ data });
    return <div>{children}</div>;
  },
  Line: () => <div />,
  XAxis: () => <div />,
  YAxis: () => <div />,
  CartesianGrid: () => <div />,
  ReferenceLine: () => <div />,
}));

vi.mock('../hooks/useAphorism', () => ({
  useDailyQuote: () => '保持专注与热爱',
}));

const baseProps = {
  date: '2026-03-18',
  stats: {
    focus: '1h',
    words: 20,
    completion: '1/1',
    tomorrow: 0,
  },
  focusLogs: [],
  tasks: [] as Task[],
  habits: [],
  habitRecords: [],
  journal: '',
  tomorrowTasks: [],
};

describe('DailySummaryExport', () => {
  it('formats Chinese weekday standalone via zh-cn locale and uses mL unit', () => {
    render(
      <DailySummaryExport
        {...baseProps}
        waterRecord={{
          id: 'w1',
          date: '2026-03-18',
          amount: 1200,
          goal: 2000,
          goalUpdatedAt: '2026-03-18T08:00:00.000Z',
          intakes: [],
          createdAt: '2026-03-18T08:00:00.000Z',
          updatedAt: '2026-03-18T08:00:00.000Z',
        }}
      />,
    );

    expect(screen.getByText('星期三')).toBeInTheDocument();
    expect(screen.getByText('1200/2000 mL')).toBeInTheDocument();
  });

  it('clamps hourly focus buckets to 60 and handles post-midnight focus logs defensively', () => {
    captured.lineProps = [];
    render(
      <DailySummaryExport
        {...baseProps}
        focusLogs={[
          {
            id: 'f-overlap-1',
            date: '2026-03-18',
            startTime: '09:00',
            endTime: '10:00',
            duration: 60,
            tag: '学习',
            createdAt: '2026-03-18T09:00:00.000Z',
            updatedAt: '2026-03-18T10:00:00.000Z',
          },
          {
            id: 'f-overlap-2',
            date: '2026-03-18',
            startTime: '09:15',
            endTime: '09:45',
            duration: 30,
            tag: '学习',
            createdAt: '2026-03-18T09:15:00.000Z',
            updatedAt: '2026-03-18T09:45:00.000Z',
          },
          {
            id: 'f-midnight',
            date: '2026-03-18',
            startTime: '23:30',
            endTime: '00:30',
            duration: 60,
            tag: '夜读',
            createdAt: '2026-03-18T23:30:00.000Z',
            updatedAt: '2026-03-19T00:30:00.000Z',
          },
          {
            id: 'f-malformed',
            date: '2026-03-18',
            startTime: 'bad-time',
            endTime: 'invalid',
            duration: 15,
            tag: '异常',
            createdAt: '2026-03-18T00:00:00.000Z',
            updatedAt: '2026-03-18T00:15:00.000Z',
          },
        ]}
      />,
    );

    const chartData = captured.lineProps.at(-1)?.data as Array<{ hour: number; value: number }>;
    expect(chartData).toHaveLength(24);
    expect(chartData[9].value).toBe(60);
    expect(chartData[23].value).toBe(30);
    expect(chartData[0].value).toBe(30);
  });

  it('guards whitespace journal and empty images, and renders h4/blockquote/code/italic/strike/safe links', () => {
    const { rerender } = render(
      <DailySummaryExport
        {...baseProps}
        journal={'   \n  '}
      />,
    );
    expect(screen.getByText('今日未写日记')).toBeInTheDocument();

    rerender(
      <DailySummaryExport
        {...baseProps}
        journal={[
          '#### 四级标题',
          '> 引用内容',
          '包含 `inlineCode`、*斜体*、~~删除线~~、[安全链接](https://example.com) 和 [危险](javascript:alert(1))',
          '![空图]()',
        ].join('\n')}
      />,
    );

    expect(screen.getByRole('heading', { level: 4, name: '四级标题' })).toBeInTheDocument();
    expect(document.querySelector('blockquote')).toHaveTextContent('引用内容');
    expect(document.querySelector('code')).toHaveTextContent('inlineCode');
    expect(document.querySelector('.daily-summary-export-markdown em')).toHaveTextContent('斜体');
    expect(document.querySelector('del')).toHaveTextContent('删除线');
    const safeLink = screen.getByRole('link', { name: '安全链接' });
    expect(safeLink).toHaveAttribute('href', 'https://example.com');
    expect(screen.queryByRole('link', { name: '危险' })).not.toBeInTheDocument();
    expect(document.querySelector('.daily-summary-export-markdown__image')).toBeNull();
  });

  it('renders empty state when all progress tasks resolve to null metrics and clamps percent to 100%', () => {
    const invalidProjectTask = {
      id: 'proj-null',
      title: '无有效配置项目',
      status: 'todo',
      isDailyPlan: false,
      dateMode: 'progress',
      timeSpent: 0,
      createdAt: '2026-03-18T08:00:00.000Z',
      updatedAt: '2026-03-18T08:00:00.000Z',
    } as Task;

    const { rerender } = render(
      <DailySummaryExport
        {...baseProps}
        tasks={[invalidProjectTask]}
      />,
    );
    expect(screen.getByText('暂无进行中的子项目')).toBeInTheDocument();

    const over100Project = {
      ...invalidProjectTask,
      id: 'proj-over',
      title: '超额完成项目',
      startDate: '2026-03-10',
      endDate: '2026-03-20',
      projectMeta: {
        kind: 'stage',
        status: 'completed',
        completedAt: '2026-03-18',
      },
      progressConfig: {
        type: 'count',
        total: 10,
        currentCount: 15,
        unit: '章',
      },
    } as Task;

    rerender(
      <DailySummaryExport
        {...baseProps}
        tasks={[over100Project]}
      />,
    );
    const bar = document.querySelector('.daily-summary-export-progress i') as HTMLElement;
    expect(bar.style.width).toBe('100%');
  });

  it('STAT-04 & STAT-07: scales unsplit paused spans to duration, keeps shards on their own hour, and honors dayStartHour for custom habits', () => {
    captured.lineProps = [];
    render(
      <DailySummaryExport
        {...baseProps}
        date="2026-04-10"
        dayStartHour={4}
        focusLogs={[
          {
            id: 'shard-day1',
            date: '2026-04-10',
            startTime: '23:30',
            endTime: '00:00',
            duration: 30,
            tag: '跨夜分片',
            createdAt: '',
            updatedAt: '',
          },
          {
            id: 'paused-cross',
            date: '2026-04-10',
            startTime: '09:00',
            endTime: '11:00',
            duration: 60,
            tag: '暂停缩放',
            createdAt: '',
            updatedAt: '',
          },
        ]}
        habits={[
          {
            id: 'h-custom',
            title: '凌晨隔日习惯',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'custom', interval: 2 },
            archived: false,
            createdAt: new Date(2026, 3, 11, 2, 0, 0).toISOString(),
          },
        ]}
      />,
    );

    const chartData = captured.lineProps.at(-1)?.data as Array<{ hour: number; value: number }>;
    expect(chartData[23].value).toBe(30);
    expect(chartData[0].value).toBe(0);
    expect(chartData[9].value).toBe(30);
    expect(chartData[10].value).toBe(30);
    expect(screen.getByText('凌晨隔日习惯')).toBeInTheDocument();
  });

  it('HLT-3 & HLT-7: renders net sleep duration (minus latency) for night sleep and nap summary for normalized nap-only sleep', () => {
    const { rerender } = render(
      <DailySummaryExport
        {...baseProps}
        sleep={{
          id: 'sleep-net',
          date: '2026-03-18',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          sleepLatencyMinutes: 30,
          quality: 4,
          tags: [],
          createdAt: '',
          updatedAt: '',
        }}
      />,
    );

    const sleepSection = document.querySelector('[data-section-id="sleep"]') as HTMLElement;
    expect(sleepSection.textContent).toContain('7h 30min');
    expect(sleepSection.textContent).not.toContain('8h');
    expect(sleepSection.textContent).toContain('23:00-07:00');

    rerender(
      <DailySummaryExport
        {...baseProps}
        sleep={{
          id: 'sleep-nap-only',
          date: '2026-03-18',
          bedTime: '00:00',
          wakeTime: '00:00',
          duration: 0,
          quality: 3,
          tags: [],
          naps: [
            { id: 'n1', startTime: '13:10', endTime: '13:45', duration: 35, note: '午睡' },
          ],
          createdAt: '',
          updatedAt: '',
        }}
      />,
    );

    const napSection = document.querySelector('[data-section-id="sleep"]') as HTMLElement;
    expect(napSection.textContent).toContain('35min');
    expect(napSection.textContent).toContain('午睡 1 次');
    expect(napSection.textContent).toContain('13:10-13:45');
    expect(napSection.textContent).not.toContain('00:00-00:00');
    expect(napSection.textContent).not.toContain('0min');
  });

  it('HLT-12: forwards dayStartHour to getDailyProjectCollections and keeps same-minute startTime===endTime focus logs in timeline', () => {
    captured.lineProps = [];
    const lateNightCreatedAt = new Date(2026, 3, 11, 1, 30, 0).toISOString();
    render(
      <DailySummaryExport
        {...baseProps}
        date="2026-04-10"
        dayStartHour={4}
        focusLogs={[
          {
            id: 'same-minute-log',
            date: '2026-04-10',
            startTime: '09:05',
            endTime: '09:05',
            duration: 20,
            tag: '速记专注',
            createdAt: '',
            updatedAt: '',
          },
        ]}
        tasks={[
          {
            id: 'proj-late-night',
            title: '深夜新建项目',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'progress',
            progressConfig: { type: 'count', total: 10, currentCount: 3, unit: '章' },
            projectMeta: { kind: 'continuous', status: 'in_progress' },
            timeSpent: 0,
            createdAt: lateNightCreatedAt,
            updatedAt: lateNightCreatedAt,
          },
        ]}
      />,
    );

    const chartData = captured.lineProps.at(-1)?.data as Array<{ hour: number; value: number }>;
    expect(chartData[9].value).toBe(20);
    expect(screen.getByText('深夜新建项目')).toBeInTheDocument();
  });

  it('T04-08: renders markdown images with angle-bracketed spaces and quoted titles', () => {
    render(
      <DailySummaryExport
        {...baseProps}
        journal={[
          '![太空图](<https://example.com/my pic.png>)',
          '![标题图](https://example.com/with-title.png "说明文字")',
        ].join('\n')}
      />,
    );

    const imgs = Array.from(document.querySelectorAll('.daily-summary-export-markdown__image img')) as HTMLImageElement[];
    expect(imgs).toHaveLength(2);
    expect(imgs[0].getAttribute('src')).toBe('https://example.com/my pic.png');
    expect(imgs[0].getAttribute('alt')).toBe('太空图');
    expect(imgs[1].getAttribute('src')).toBe('https://example.com/with-title.png');
    expect(imgs[1].getAttribute('alt')).toBe('标题图');
  });
});
