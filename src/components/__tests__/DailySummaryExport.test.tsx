import React from 'react';
import { render, screen, within } from '@testing-library/react';
import DailySummaryExport from '../DailySummaryExport';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { buildVisualExportProps } from '../../test/visualFixtures';

const captured = {
  pieProps: [] as Record<string, any>[],
  cellProps: [] as Record<string, any>[],
  lineProps: [] as Record<string, any>[],
  gridProps: [] as Record<string, any>[],
  referenceLineProps: [] as Record<string, any>[],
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
  CartesianGrid: (props: any) => {
    captured.gridProps.push(props);
    return <div>CartesianGrid</div>;
  },
  ReferenceLine: (props: any) => {
    captured.referenceLineProps.push(props);
    return <div>ReferenceLine</div>;
  },
}));

vi.mock('../../hooks/useAphorism', () => ({
  useDailyQuote: () => 'Test Quote',
}));

describe('DailySummaryExport', () => {
  beforeEach(() => {
    captured.pieProps = [];
    captured.cellProps = [];
    captured.lineProps = [];
    captured.gridProps = [];
    captured.referenceLineProps = [];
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

  const getDirectSectionIds = (root: Element) =>
    Array.from(root.children)
      .filter((child): child is HTMLElement => child instanceof HTMLElement && Boolean(child.dataset.sectionId))
      .map((child) => child.dataset.sectionId);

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

  it('renders daily summary export component', () => {
    render(<DailySummaryExport {...mockProps} />);
    expect(screen.getByText('每日总结')).toBeInTheDocument();
  });

  it('uses the paper long-poster canvas contract', () => {
    render(<DailySummaryExport {...mockProps} />);
    const root = document.getElementById('daily-summary-export');

    expect(root).toHaveAttribute('data-testid', 'daily-summary-export');
    expect(root).toHaveStyle({ width: '1600px' });
    expect(root?.style.height).toBe('');
    expect(screen.getByText('LifeManager')).toBeInTheDocument();
    expect(screen.getByText(/导出时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/)).toBeInTheDocument();
    expect(screen.queryByText(/Generated on/)).not.toBeInTheDocument();
    expect(screen.queryByText(/LifeManager Botanical/)).not.toBeInTheDocument();
  });

  it('renders no greenhouse assets or decor images in the export output', () => {
    const { container } = render(<DailySummaryExport {...mockProps} />);
    const exportHtml = container.innerHTML;

    expect(screen.queryByTestId('daily-summary-export-main-background')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-export-top-material')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-export-bottom-material')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-export-side-decor')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-export-poster-background')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-export-bottom-background-region')).not.toBeInTheDocument();
    // 负向守卫：确认已删除的温室素材路径不再出现。
    expect(exportHtml).not.toContain('figma-greenhouse');
    expect(exportHtml).not.toContain('daily-summary-garden');
    expect(exportHtml).not.toContain('ExportedImageBackground');
    expect(exportHtml).not.toContain('mpjtpw');
    expect(exportHtml).not.toContain('data-asset-name');
    expect(container.querySelectorAll('img').length).toBe(0);
  });

  it('keeps content complete with a text wordmark footer anchored after all sections', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        journal="纸面记录内容"
        tasks={[completedTask('task-1', '完成英语阅读')]}
        tomorrowTasks={[completedTask('tomorrow-1', '明日复盘')]}
      />,
    );

    const root = document.getElementById('daily-summary-export');
    expect(root).toBeTruthy();
    const footer = root?.querySelector('.daily-summary-export__footer');
    expect(footer).toBeTruthy();
    expect(footer?.querySelector('img')).toBeNull();
    expect(footer?.compareDocumentPosition(screen.getByText('待办清单'))).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    expect(footer?.compareDocumentPosition(screen.getByText('今日记录'))).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    expect(screen.getByText('纸面记录内容')).toBeInTheDocument();
    expect(screen.getByText('完成英语阅读')).toBeInTheDocument();
    expect(screen.getByText('明日复盘')).toBeInTheDocument();
    const bottomDecor = document.querySelector('.daily-summary-export__bottom-decor');
    expect(bottomDecor).toBeTruthy();
    expect(bottomDecor?.querySelector('img')).toBeNull();
  });

  it('keeps the paper visual contract in the export stylesheet', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync('src/components/DailySummaryExport.css', 'utf8') as string;

    expect(css).toMatch(/\.daily-summary-export\s*\{[\s\S]*width:\s*1600px\s*;/);
    expect(css).toMatch(/\.daily-summary-export\s*\{[\s\S]*color:\s*#1B1C1A\s*;/);
    expect(css).toMatch(/\.daily-summary-export\s*\{[\s\S]*background:\s*#FBF9F6\s*;/);
    expect(css).toMatch(/\.daily-summary-export-stat,\s*\.daily-summary-export-card\s*\{[\s\S]*border:\s*1px\s*solid\s*rgba\(27,\s*28,\s*26,\s*0\.10\)\s*;/);
    expect(css).toMatch(/\.daily-summary-export-stat,\s*\.daily-summary-export-card\s*\{[\s\S]*border-radius:\s*12px\s*;/);
    expect(css).toMatch(/\.daily-summary-export-stat,\s*\.daily-summary-export-card\s*\{[\s\S]*background:\s*#FFFFFF\s*;/);
    expect(css).toMatch(/\.daily-summary-export-row\s*\{[\s\S]*border:\s*1px\s*solid\s*rgba\(27,\s*28,\s*26,\s*0\.10\)\s*;/);
    expect(css).toMatch(/\.daily-summary-export__date-dayline\s*\{[\s\S]*display:\s*inline-flex\s*;[\s\S]*align-items:\s*baseline\s*;/);
    expect(css).toMatch(/\.daily-summary-export__heading h1\s*\{[\s\S]*font-size:\s*88px\s*;/);
    expect(css).toMatch(/\.daily-summary-export__heading p\s*\{[\s\S]*font-size:\s*44px\s*;/);
    expect(css).toMatch(/\.daily-summary-export-stat strong\s*\{[\s\S]*color:\s*#2A8851\s*;/);
    expect(css).toMatch(/\.daily-summary-export-journal\s*\{[\s\S]*font-size:\s*36px\s*;/);
    expect(css).toMatch(/\.daily-summary-export-markdown h1\s*\{[\s\S]*font-size:\s*48px\s*;/);
    expect(css).toMatch(/\.daily-summary-export__footer\s*\{[\s\S]*margin-top:\s*92px\s*;[\s\S]*font-size:\s*42px\s*;/);
    expect(css).toMatch(/\.daily-summary-export__export-time\s*\{[\s\S]*font-size:\s*30px\s*;/);
    expect(css).toMatch(/\.daily-summary-export__bottom-spacer\s*\{[\s\S]*height:\s*48px\s*;/);
    expect(css).not.toMatch(/url\(/);
    expect(css).not.toMatch(/\.png/);
    expect(css).not.toMatch(/\.svg/);
    // 负向守卫：确认已删除的温室素材路径不再出现。
    expect(css).not.toMatch(/figma-greenhouse/);
    expect(css).not.toMatch(/daily-summary-garden/);
    expect(css).not.toMatch(/\.daily-summary-export__bg/);
    expect(css).not.toMatch(/\.daily-summary-export__side-decor/);
    expect(css).not.toMatch(/\.daily-summary-export__top-material/);
    expect(css).not.toMatch(/\.daily-summary-export__bottom-material/);
    expect(css).not.toMatch(/backdrop-filter/);
  });

  it('builds an ultra-long visual preview fixture for background stress testing', () => {
    const props = buildVisualExportProps('ultra');

    expect(props.focusLogs).toHaveLength(72);
    expect(props.tasks).toHaveLength(56);
    expect(props.habits).toHaveLength(28);
    expect(props.journal.split(/\n\n/)).toHaveLength(72);
    expect(props.tomorrowTasks).toHaveLength(24);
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
        id: 'sleep-1',
        date: '2023-10-25',
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 480,
        quality: 4 as const,
        tags: ['caffeine', 'reading'],
        remark: '',
        createdAt: '2023-10-25T07:00:00.000Z',
        updatedAt: '2023-10-25T07:00:00.000Z',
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

  it('uses paper accent chart colors while preserving accent theme metadata', () => {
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
    expect(captured.cellProps.at(0)?.fill).toBe('#2A8851');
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
    expect(document.querySelector('[data-section-id="tomorrow"]')).not.toBeInTheDocument();
    expect(screen.getByText('每日总结')).toBeInTheDocument();
  });

  it('places time distribution and focus distribution in one focus chart row with the timeline on the left', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        focusLogs={[
          { id: 'f1', date: '2023-10-25', startTime: '09:00', endTime: '10:00', duration: 60, tag: '深度工作' },
          { id: 'f2', date: '2023-10-25', startTime: '11:00', endTime: '11:30', duration: 30, tag: '阅读' },
        ]}
      />,
    );

    const focusCharts = screen.getByTestId('daily-summary-export-focus-charts');
    expect(focusCharts).toHaveAttribute('data-focus-chart-layout', 'timeline-left-distribution-right');
    expect(getDirectSectionIds(focusCharts)).toEqual(['timeline', 'focus-distribution']);
  });

  it('renders static focus distribution legend with color dot, label, duration and percentage while keeping records in two columns without legend', () => {
    const { container } = render(
      <DailySummaryExport
        {...mockProps}
        focusLogs={[
          { id: 'f1', date: '2023-10-25', startTime: '09:00', endTime: '10:00', duration: 60, tag: '深度工作' },
          { id: 'f2', date: '2023-10-25', startTime: '11:00', endTime: '11:30', duration: 30, tag: '阅读' },
        ]}
      />,
    );

    const distributionCard = container.querySelector('[data-section-id="focus-distribution"]');
    const recordsCard = container.querySelector('[data-section-id="focus-records"]');
    const recordsList = screen.getByTestId('daily-summary-export-focus-records-list');

    expect(distributionCard).toBeTruthy();
    expect(recordsCard).toBeTruthy();

    const legend = within(distributionCard as HTMLElement).getByTestId('daily-summary-export-focus-legend');
    expect(legend).toHaveClass('daily-summary-export-legend');
    expect(legend).toHaveTextContent(/深度工作\s*1h\s*·\s*67%/);
    expect(legend).toHaveTextContent(/阅读\s*30min\s*·\s*33%/);
    expect(legend.querySelectorAll('i')).toHaveLength(2);

    expect(within(recordsCard as HTMLElement).queryByTestId('daily-summary-export-focus-legend')).not.toBeInTheDocument();
    expect(recordsList).toHaveAttribute('data-focus-records-layout', 'two-column');
    expect(recordsList).toHaveClass('daily-summary-export-focus-record-list');
    expect(within(recordsCard as HTMLElement).getByText('09:00-10:00')).toBeInTheDocument();
    expect(within(recordsCard as HTMLElement).getByText('11:00-11:30')).toBeInTheDocument();
    expect(within(recordsCard as HTMLElement).getByText('1h')).toBeInTheDocument();
    expect(within(recordsCard as HTMLElement).getByText('30min')).toBeInTheDocument();
  });

  it('uses "明日计划" as the third top stat card label and shows both incomplete and completed tasks in 待办清单', () => {
    const { container } = render(
      <DailySummaryExport
        {...mockProps}
        tasks={[
          {
            ...completedTask('task-open', '未完成任务'),
            status: 'todo',
          },
          completedTask('task-done', '已完成任务'),
        ]}
      />,
    );

    const statsBar = container.querySelector('.daily-summary-export__stats') as HTMLElement;
    const statLabels = Array.from(statsBar.querySelectorAll('.daily-summary-export-stat span')).map((el) => el.textContent);
    expect(statLabels).toEqual(['专注时长', '任务完成', '明日计划', '记录字数']);

    const tasksCard = container.querySelector('[data-section-id="tasks"]') as HTMLElement;
    const openRow = within(tasksCard).getByText('未完成任务').closest('[data-task-completed]');
    const doneRow = within(tasksCard).getByText('已完成任务').closest('[data-task-completed]');
    expect(openRow).toHaveAttribute('data-task-completed', 'false');
    expect(openRow?.querySelector('.daily-summary-export-task-box')).toBeTruthy();
    expect(within(tasksCard).getByText('未完成任务')).toHaveAttribute('data-completed', 'false');
    expect(doneRow).toHaveAttribute('data-task-completed', 'true');
    expect(within(tasksCard).getByText('已完成任务')).toHaveAttribute('data-completed', 'true');
  });

  it('resolves local markdown image paths through resolveLocalMediaDisplayUrl and evaluates custom habit intervals by calendar day', () => {
    const { container } = render(
      <DailySummaryExport
        {...mockProps}
        date="2023-10-25"
        journal={'![本地图](C:\\Users\\test\\photo.png)'}
        habits={[
          {
            id: 'habit-custom-due',
            title: '隔日习惯-到期',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'custom', interval: 2 },
            archived: false,
            createdAt: '2023-10-23 23:00:00',
          },
          {
            id: 'habit-custom-skip',
            title: '隔日习惯-未到期',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'custom', interval: 2 },
            archived: false,
            createdAt: '2023-10-24 23:00:00',
          },
        ]}
      />,
    );

    const img = container.querySelector('.daily-summary-export-markdown__image img') as HTMLImageElement;
    expect(img).toBeTruthy();
    expect(img.getAttribute('src')).toBe('lifemanager-file://C/Users/test/photo.png');
    expect(img).toHaveAttribute('crossorigin', 'anonymous');

    expect(screen.getByText('隔日习惯-到期')).toBeInTheDocument();
    expect(screen.queryByText('隔日习惯-未到期')).not.toBeInTheDocument();
  });

  it('uses fixed main columns: tasks, habits, project progress and tomorrow on the left, journal on the right before balancing', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        sectionVisibility={{
          ...mockProps.sectionVisibility,
          sleep: false,
          focus: false,
          diet: false,
        }}
        journal={Array.from({ length: 18 }, (_, index) => `今日记录内容 ${index + 1}：继续保持节奏。`).join('\n')}
        tasks={[
          completedTask('task-1', '完成英语阅读'),
          progressTask('project-1', '项目推进'),
        ]}
        habits={[dailyHabit('habit-1', '早起')]}
        habitRecords={[
          {
            id: 'habit-record-1',
            habitId: 'habit-1',
            date: '2023-10-25',
            value: 1,
            completed: true,
            createdAt: '2023-10-25T00:00:00.000Z',
            updatedAt: '2023-10-25T00:00:00.000Z',
          },
        ]}
        tomorrowTasks={[completedTask('tomorrow-1', '明日复盘')]}
      />,
    );

    const columns = screen.getAllByTestId('daily-summary-export-column');
    expect(columns).toHaveLength(2);
    expect(columns[0]).toHaveAttribute('data-column-key', 'left');
    expect(columns[1]).toHaveAttribute('data-column-key', 'right');
    expect(getDirectSectionIds(columns[0])).toEqual(['tasks', 'habits', 'project-progress', 'tomorrow']);
    expect(getDirectSectionIds(columns[1])).toEqual(['journal']);
  });

  it('moves bottom-left cards to the right column when a short journal leaves vertical whitespace', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        sectionVisibility={{
          ...mockProps.sectionVisibility,
          sleep: false,
          focus: false,
          diet: false,
        }}
        journal="短记录"
        tasks={[
          completedTask('task-1', '完成英语阅读'),
          progressTask('project-1', '项目推进'),
        ]}
        habits={[dailyHabit('habit-1', '早起')]}
        tomorrowTasks={[completedTask('tomorrow-1', '明日复盘')]}
      />,
    );

    const columns = screen.getAllByTestId('daily-summary-export-column');
    const leftIds = getDirectSectionIds(columns[0]);
    const rightIds = getDirectSectionIds(columns[1]);

    expect(leftIds).toEqual(['tasks', 'habits']);
    expect(rightIds[0]).toBe('journal');
    expect(rightIds).toContain('tomorrow');
    expect(rightIds).toContain('project-progress');
  });

  it('renders journal Markdown statically instead of exporting raw markdown text', () => {
    const { container } = render(
      <DailySummaryExport
        {...mockProps}
        journal={'# 复盘标题\n- 条目一\n**重点内容**\n- [x] 完成任务'}
      />,
    );

    const journalCard = container.querySelector('[data-section-id="journal"]');
    expect(journalCard).toBeTruthy();
    expect(within(journalCard as HTMLElement).getByRole('heading', { level: 1, name: '复盘标题' })).toBeInTheDocument();
    expect(within(journalCard as HTMLElement).getByText('条目一').tagName).toBe('LI');
    expect((journalCard as HTMLElement).querySelector('strong')?.textContent).toBe('重点内容');
    expect((journalCard as HTMLElement).querySelector('[data-markdown-task-checked="true"]')).toHaveTextContent('完成任务');
    expect(journalCard).not.toHaveTextContent('# 复盘标题');
    expect(journalCard).not.toHaveTextContent('- [x] 完成任务');
  });

  it('uses the clock line icon for the time distribution card', () => {
    const { container } = render(
      <DailySummaryExport
        {...mockProps}
        focusLogs={[
          { id: 'f1', date: '2023-10-25', startTime: '09:00', endTime: '10:00', duration: 60, tag: '深度工作' },
        ]}
      />,
    );

    const timelineIcon = container.querySelector('[data-section-id="timeline"] .daily-summary-export-card__line-icon');
    expect(timelineIcon).toHaveAttribute('data-icon-name', 'timeline');
    expect(timelineIcon).not.toHaveAttribute('data-icon-name', 'focusDistribution');
    expect(timelineIcon?.tagName.toLowerCase()).toBe('svg');
  });

  it('uses distinct line icons for records and distribution cards and labels every section', () => {
    const { container } = render(
      <DailySummaryExport
        {...mockProps}
        focusLogs={[
          { id: 'f1', date: '2023-10-25', startTime: '09:00', endTime: '10:00', duration: 60, tag: '深度工作' },
        ]}
      />,
    );

    const recordsIcon = container.querySelector('[data-section-id="focus-records"] .daily-summary-export-card__line-icon');
    const distributionIcon = container.querySelector('[data-section-id="focus-distribution"] .daily-summary-export-card__line-icon');

    expect(recordsIcon).toHaveAttribute('data-icon-name', 'focusRecords');
    expect(distributionIcon).toHaveAttribute('data-icon-name', 'focusDistribution');
    expect(recordsIcon).toHaveAttribute('aria-label', '专注记录');
    expect(distributionIcon).toHaveAttribute('aria-label', '专注分布');

    const sectionIconNames = Array.from(container.querySelectorAll('[data-section-id] [data-icon-name]'))
      .map((node) => node.getAttribute('data-icon-name'));
    expect(sectionIconNames.length).toBeGreaterThanOrEqual(8);
    expect(new Set(sectionIconNames).size).toBe(sectionIconNames.length);
  });

  it('makes time distribution grid and reference lines visible with paper neutral strokes', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        focusLogs={[
          { id: 'f1', date: '2023-10-25', startTime: '09:00', endTime: '10:00', duration: 60, tag: '深度工作' },
        ]}
      />,
    );

    expect(captured.gridProps.at(0)?.stroke).toBe('rgba(27, 28, 26, 0.10)');
    expect(captured.referenceLineProps.at(0)?.stroke).toBe('rgba(27, 28, 26, 0.20)');
    expect(captured.referenceLineProps.at(0)?.strokeWidth).toBe(2);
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

  it('keeps main column estimates close after the bottom-move balancing pass', () => {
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
    expect(Math.abs(weights[0] - weights[1])).toBeLessThanOrEqual(8);
    expect(columns[0].querySelector('[data-section-id="tasks"]')).toBeTruthy();
    expect(columns[1].querySelector('[data-section-id="journal"]')).toBeTruthy();
  });
});
