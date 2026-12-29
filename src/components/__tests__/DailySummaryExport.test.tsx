import React from 'react';
import { render, screen, within } from '@testing-library/react';
import DailySummaryExport from '../DailySummaryExport';
import { describe, expect, it, vi } from 'vitest';
import { buildVisualExportProps } from '../../test/visualFixtures';

vi.mock('../../hooks/useAphorism', () => ({
  useDailyQuote: () => 'Test Quote',
}));

describe('DailySummaryExport v2 paper poster contracts', () => {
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

  const completedTask = (id: string, title: string) => ({
    id,
    title,
    status: 'completed' as const,
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2023-10-25T00:00:00.000Z',
    updatedAt: '2023-10-25T00:00:00.000Z',
  });

  const progressTask = (id: string, title: string) => ({
    ...completedTask(id, title),
    status: 'todo' as const,
    dateMode: 'progress' as const,
    startDate: '2023-10-01',
    endDate: '2023-11-01',
    progressConfig: { type: 'count' as const, total: 10, currentCount: 4, unit: '次' },
  });

  const dailyHabit = (id: string, title: string) => ({
    id,
    title,
    type: 'boolean' as const,
    goal: 1,
    unit: '次',
    frequency: { type: 'daily' as const },
    archived: false,
    createdAt: '2023-10-25T00:00:00.000Z',
    updatedAt: '2023-10-25T00:00:00.000Z',
  });

  it('uses the 1080px paper poster contract with Chinese timestamp and theme/colorMode attributes', () => {
    render(<DailySummaryExport {...mockProps} theme="sunset" colorMode="dark" />);
    const root = document.getElementById('daily-summary-export');

    expect(root).toHaveAttribute('data-testid', 'daily-summary-export');
    expect(root).toHaveAttribute('data-theme', 'sunset');
    expect(root).toHaveAttribute('data-color-mode', 'dark');
    expect(root).toHaveStyle({ width: '1080px' });
    expect(root?.style.height).toBe('');
    expect(screen.getByText('青竹')).toBeInTheDocument();
    expect(screen.getByText(/导出时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/)).toBeInTheDocument();
    expect(screen.queryByText(/Generated on/)).not.toBeInTheDocument();
  });

  it('keeps zero greenhouse asset references and avoids color-mix in SummaryExport.css', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync('src/components/summary-export/SummaryExport.css', 'utf8') as string;
    const { container } = render(<DailySummaryExport {...mockProps} />);
    const exportHtml = container.innerHTML;

    // 负向守卫：确认已删除的温室素材路径不再出现。
    expect(exportHtml).not.toContain('figma-greenhouse');
    expect(exportHtml).not.toContain('daily-summary-garden');
    expect(exportHtml).not.toContain('ExportedImageBackground');
    expect(exportHtml).not.toContain('mpjtpw');
    expect(css).not.toMatch(/figma-greenhouse/);
    expect(css).not.toMatch(/daily-summary-garden/);
    expect(css).not.toMatch(/color-mix\(/);
    expect(css).not.toMatch(/mix-blend-mode/);
    expect(css).not.toMatch(/backdrop-filter/);
    expect(css).not.toMatch(/var\(--color-/);
    expect(css).not.toMatch(/\.paper-btn/);
    expect(css).toMatch(/width:\s*1080px\s*;/);
  });

  it('switches the third KPI cell dynamically between 习惯打卡 and 明日计划', () => {
    const { rerender, container } = render(
      <DailySummaryExport
        {...mockProps}
        sectionVisibility={{ ...mockProps.sectionVisibility, habits: true }}
      />,
    );
    let labels = Array.from(container.querySelectorAll('.lm-export-kpi-cell__label')).map((el) => el.textContent);
    expect(labels).toEqual(['专注时长', '完成计划', '习惯打卡', '今日记录']);

    rerender(
      <DailySummaryExport
        {...mockProps}
        sectionVisibility={{ ...mockProps.sectionVisibility, habits: false }}
      />,
    );
    labels = Array.from(container.querySelectorAll('.lm-export-kpi-cell__label')).map((el) => el.textContent);
    expect(labels).toEqual(['专注时长', '完成计划', '明日计划', '今日记录']);
  });

  it('builds an ultra-long visual preview fixture for background stress testing', () => {
    const props = buildVisualExportProps('ultra');

    expect(props.focusLogs).toHaveLength(72);
    expect(props.tasks).toHaveLength(56);
    expect(props.habits).toHaveLength(28);
    expect(props.journal.split(/\n\n/)).toHaveLength(72);
    expect(props.tomorrowTasks).toHaveLength(24);
  });

  it('renders project date summary without project kind or status badges', () => {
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

  it('renders translated sleep tags and hides disabled sections', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        sectionVisibility={{
          ...mockProps.sectionVisibility,
          focus: false,
          journal: false,
          tomorrowTasks: false,
        }}
        sleep={{
          id: 'sleep-1',
          date: '2023-10-25',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 4,
          tags: ['caffeine', 'reading'],
          createdAt: '2023-10-25T07:00:00.000Z',
          updatedAt: '2023-10-25T07:00:00.000Z',
        }}
      />,
    );

    expect(screen.getByText('咖啡因')).toBeInTheDocument();
    expect(screen.getByText('阅读')).toBeInTheDocument();
    expect(screen.queryByText('专注分布')).not.toBeInTheDocument();
    expect(document.querySelector('[data-section-id="journal"]')).not.toBeInTheDocument();
    expect(document.querySelector('[data-section-id="tomorrow"]')).not.toBeInTheDocument();
  });

  it('places focus timeline on the left and donut distribution on the right with merged session caption', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        focusLogs={[
          { id: 'f1', date: '2023-10-25', startTime: '09:00', endTime: '09:25', duration: 25, tag: '深度工作' },
          { id: 'f2', date: '2023-10-25', startTime: '09:30', endTime: '09:55', duration: 25, tag: '深度工作' },
          { id: 'f3', date: '2023-10-25', startTime: '11:00', endTime: '11:30', duration: 30, tag: '阅读' },
        ]}
      />,
    );

    const charts = screen.getByTestId('daily-summary-export-focus-charts');
    expect(charts).toHaveAttribute('data-focus-chart-layout', 'timeline-left-distribution-right');
    expect(screen.getByText('共 3 次专注 · 归并为 2 个连续时段')).toBeInTheDocument();
    const legend = screen.getByTestId('daily-summary-export-focus-legend');
    expect(legend.textContent).toContain('深度工作');
    expect(legend.textContent).toContain('阅读');
  });

  it('renders static Markdown journal content and resolves local image paths with crossOrigin anonymous', () => {
    const { container } = render(
      <DailySummaryExport
        {...mockProps}
        journal={'# 复盘标题\n- 条目一\n**重点内容**\n- [x] 完成任务\n![本地图](C:\\Users\\test\\photo.png)'}
      />,
    );

    const journalCard = container.querySelector('[data-section-id="journal"]') as HTMLElement;
    expect(within(journalCard).getByRole('heading', { level: 1, name: '复盘标题' })).toBeInTheDocument();
    expect(within(journalCard).getByText('条目一').tagName).toBe('LI');
    expect(journalCard.querySelector('strong')?.textContent).toBe('重点内容');
    expect(journalCard.querySelector('[data-markdown-task-checked="true"]')).toHaveTextContent('完成任务');
    const img = journalCard.querySelector('.lm-export-md__image img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('lifemanager-file://C/Users/test/photo.png');
    expect(img).toHaveAttribute('crossorigin', 'anonymous');
  });

  it('uses stacked-no-journal when journal is blank and stacked-journal-only when left side has no items', () => {
    const { rerender } = render(
      <DailySummaryExport
        {...mockProps}
        journal=""
        tasks={[completedTask('task-1', '完成阅读')]}
      />,
    );
    expect(document.getElementById('daily-summary-export')).toHaveAttribute('data-daily-layout', 'stacked-no-journal');

    rerender(
      <DailySummaryExport
        {...mockProps}
        sectionVisibility={{
          ...mockProps.sectionVisibility,
          tasks: false,
          habits: false,
          projectProgress: false,
        }}
        journal="今天散步很开心"
        tomorrowTasks={[completedTask('t-1', '明日计划一项')]}
      />,
    );
    expect(document.getElementById('daily-summary-export')).toHaveAttribute('data-daily-layout', 'stacked-journal-only');
    expect(document.getElementById('daily-summary-export')).toHaveAttribute('data-tomorrow-placement', 'bottom');
  });

  it('keeps both columns rendered in two-col mode when tasks, habits, projects and balanced journal coexist', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        journal={Array.from({ length: 10 }, (_, idx) => `今日记录内容第 ${idx + 1} 行。`).join('\n')}
        tasks={[completedTask('task-1', '完成英语阅读'), progressTask('proj-1', '项目推进')]}
        habits={[dailyHabit('habit-1', '早起')]}
        habitRecords={[
          {
            id: 'hr-1',
            habitId: 'habit-1',
            date: '2023-10-25',
            value: 1,
            completed: true,
            createdAt: '',
            updatedAt: '',
          },
        ]}
        tomorrowTasks={[completedTask('tmr-1', '明日复盘')]}
      />,
    );

    const columns = screen.getAllByTestId('daily-summary-export-column');
    expect(columns).toHaveLength(2);
    expect(columns[0]).toHaveAttribute('data-column-key', 'left');
    expect(columns[1]).toHaveAttribute('data-column-key', 'right');
    expect(columns[0].querySelector('[data-section-id="tasks"]')).toBeTruthy();
    expect(columns[1].querySelector('[data-section-id="journal"]')).toBeTruthy();
  });

  it('TM-20: merges cross-midnight focus sessions and shifts early-morning hours when dayStartHour > 0', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        dayStartHour={4}
        focusLogs={[
          { id: 'f-late-1', date: '2023-10-25', startTime: '23:30', endTime: '00:30', duration: 60, tag: '夜读' },
          { id: 'f-late-2', date: '2023-10-25', startTime: '00:35', endTime: '01:35', duration: 60, tag: '夜读' },
        ]}
      />,
    );

    expect(screen.getByText('共 2 次专注 · 归并为 1 个连续时段')).toBeInTheDocument();
    expect(screen.getByText('上午 04–12')).toBeInTheDocument();
    expect(screen.getByText(/含跨零点 1h 30m/)).toBeInTheDocument();
  });

  it('TM-21: excludes habits created after the exported historical date unless a record exists', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        date="2023-10-25"
        habits={[
          { ...dailyHabit('h-old', '历史习惯'), createdAt: '2023-10-01T00:00:00.000Z' },
          { ...dailyHabit('h-future', '未来新建习惯'), createdAt: '2023-11-01T00:00:00.000Z' },
          { ...dailyHabit('h-backfilled', '补录习惯'), createdAt: '2023-11-01T00:00:00.000Z' },
        ]}
        habitRecords={[
          {
            id: 'hr-old',
            habitId: 'h-old',
            date: '2023-10-25',
            value: 1,
            completed: true,
            createdAt: '2023-10-25T08:00:00.000Z',
            updatedAt: '2023-10-25T08:00:00.000Z',
          },
          {
            id: 'hr-backfilled',
            habitId: 'h-backfilled',
            date: '2023-10-25',
            value: 1,
            completed: true,
            createdAt: '2023-11-01T08:00:00.000Z',
            updatedAt: '2023-11-01T08:00:00.000Z',
          },
        ]}
      />,
    );

    const habitSection = document.querySelector('[data-section-id="habits"]') as HTMLElement;
    expect(habitSection).toBeTruthy();
    expect(within(habitSection).getByText('历史习惯')).toBeInTheDocument();
    expect(within(habitSection).getByText('补录习惯')).toBeInTheDocument();
    expect(within(habitSection).queryByText('未来新建习惯')).not.toBeInTheDocument();
    expect(within(habitSection).getByText('2 / 2 已达成')).toBeInTheDocument();
  });
});
