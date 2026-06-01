import React from 'react';
import { render, screen, within } from '@testing-library/react';
import DailySummaryExport from '../DailySummaryExport';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { buildFigmaGreenhouseExportProps } from '../../test/figmaGreenhouseFixtures';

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

  it('uses the botanical long-poster canvas contract', () => {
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

  it('keeps full-poster botanical side art in the background and anchors bottom art after content', () => {
    const { container } = render(<DailySummaryExport {...mockProps} />);

    const sideDecor = screen.getAllByTestId('daily-summary-export-side-decor');
    expect(sideDecor).toHaveLength(2);
    expect(sideDecor[0]).toHaveAttribute('src', expect.stringContaining('mpjtpwy3-jyafsjv.png'));
    expect(sideDecor[1]).toHaveAttribute('src', expect.stringContaining('mpjtpwy3-hr2dql0.png'));
    expect(sideDecor[0]).toHaveAttribute('data-decor-anchor', 'left-top');
    expect(sideDecor[1]).toHaveAttribute('data-decor-anchor', 'right-mid');
    const bottomDecor = container.querySelector('.daily-summary-export__bottom-decor');
    expect(bottomDecor).toBeTruthy();
    expect(bottomDecor?.querySelector('img[src*="mpjtpwy3-jyafsjv.png"]')).toBeNull();
    expect(bottomDecor?.querySelector('img[src*="mpjtpwy3-hr2dql0.png"]')).toBeNull();
    expect(bottomDecor?.compareDocumentPosition(screen.getByText('LifeManager'))).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
  });

  it('uses the original vertical export background with top and bottom material overlays', () => {
    render(<DailySummaryExport {...mockProps} />);

    const mainBackground = screen.getByTestId('daily-summary-export-main-background');
    const topMaterial = screen.getByTestId('daily-summary-export-top-material');
    const bottomMaterial = screen.getByTestId('daily-summary-export-bottom-material');
    const exportHtml = document.getElementById('daily-summary-export')?.innerHTML ?? '';

    expect(mainBackground).toHaveAttribute('src', expect.stringContaining('ExportedImageBackground.png'));
    expect(mainBackground).toHaveAttribute('src', expect.not.stringContaining('.figma'));
    expect(mainBackground).toHaveAttribute('data-background-role', 'original-vertical-export-background');
    expect(mainBackground).toHaveAttribute('data-background-mode', 'cover-fixed-canvas-width');
    expect(topMaterial).toHaveAttribute('src', expect.stringContaining('mpjtpwxv-l35etev.svg'));
    expect(topMaterial).toHaveAttribute('data-material-role', 'export-top-foliage-material');
    expect(bottomMaterial).toHaveAttribute('src', expect.stringContaining('mpjtpwxv-y0abchs.png'));
    expect(bottomMaterial).toHaveAttribute('data-material-role', 'export-bottom-botanical-material');
    expect(exportHtml).toContain('ExportedImageBackground.png');
    expect(exportHtml).not.toContain('daily-summary-garden');
    expect(exportHtml).not.toContain('garden-ground');
    expect(screen.queryByTestId('daily-summary-export-poster-background')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-export-bottom-background-region')).not.toBeInTheDocument();
  });

  it('keeps the original vertical background clipped to the fixed 1600px canvas', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync('src/components/DailySummaryExport.css', 'utf8') as string;

    expect(css).toMatch(/\.daily-summary-export__bg\s*\{[\s\S]*overflow:\s*hidden\s*;/);
    expect(css).toMatch(/\.daily-summary-export__bg::before,\s*\.daily-summary-export__bg::after\s*\{[\s\S]*z-index:\s*1\s*;/);
    expect(css).toMatch(/\.daily-summary-export__bg::before\s*\{[\s\S]*top:\s*0\s*;[\s\S]*height:\s*1350px\s*;[\s\S]*linear-gradient\([\s\S]*rgba\(250,\s*249,\s*239,\s*0\.78\)\s*0%[\s\S]*rgba\(250,\s*249,\s*239,\s*0\.18\)\s*82%/);
    expect(css).toMatch(/\.daily-summary-export__bg::after\s*\{[\s\S]*bottom:\s*0\s*;[\s\S]*height:\s*980px\s*;[\s\S]*linear-gradient\(/);
    expect(css).toMatch(/\.daily-summary-export__bg-main\s*\{[\s\S]*inset:\s*0\s*;[\s\S]*z-index:\s*0\s*;[\s\S]*width:\s*100%\s*;[\s\S]*height:\s*100%\s*;[\s\S]*object-fit:\s*cover\s*;[\s\S]*opacity:\s*0\.72\s*;/);
    expect(css).toMatch(/\.daily-summary-export__top-material,\s*\.daily-summary-export__bottom-material\s*\{[\s\S]*z-index:\s*2\s*;/);
    expect(css).toMatch(/\.daily-summary-export__top-material\s*\{[\s\S]*left:\s*350px\s*;[\s\S]*width:\s*1250px\s*;[\s\S]*height:\s*520px\s*;/);
    expect(css).toMatch(/\.daily-summary-export__bottom-material\s*\{[\s\S]*left:\s*0\s*;[\s\S]*bottom:\s*0\s*;[\s\S]*width:\s*1600px\s*;[\s\S]*height:\s*1003px\s*;/);
    expect(css).toMatch(/\.daily-summary-export__side-decor\s*\{[\s\S]*overflow:\s*hidden\s*;/);
    expect(css).not.toMatch(/right:\s*-\d/);
    expect(css).not.toMatch(/--daily-summary-export-bottom-bg-height/);
    expect(css).not.toMatch(/\.daily-summary-export__bg-poster/);
    expect(css).not.toMatch(/\.daily-summary-export__bg-middle/);
    expect(css).not.toMatch(/\.daily-summary-export__bg-bottom/);
    expect(css).toMatch(/\.daily-summary-export__date-dayline\s*\{[\s\S]*display:\s*inline-flex\s*;[\s\S]*align-items:\s*baseline\s*;/);
    expect(css).toMatch(/\.daily-summary-export__heading h1\s*\{[\s\S]*font-size:\s*88px\s*;/);
    expect(css).toMatch(/\.daily-summary-export__heading p\s*\{[\s\S]*font-size:\s*44px\s*;/);
    expect(css).toMatch(/\.daily-summary-export-stat,\s*\.daily-summary-export-card\s*\{[\s\S]*background:\s*rgba\(244,\s*248,\s*218,\s*0\.9\)\s*;/);
    expect(css).toMatch(/\.daily-summary-export-row\s*\{[\s\S]*background:\s*rgba\(248,\s*251,\s*229,\s*0\.78\)\s*;/);
    expect(css).toMatch(/\.daily-summary-export-journal\s*\{[\s\S]*font-size:\s*36px\s*;/);
    expect(css).toMatch(/\.daily-summary-export-markdown h1\s*\{[\s\S]*font-size:\s*48px\s*;/);
    expect(css).toMatch(/\.daily-summary-export__footer\s*\{[\s\S]*margin-top:\s*92px\s*;[\s\S]*font-size:\s*42px\s*;/);
    expect(css).toMatch(/\.daily-summary-export__footer img\s*\{[\s\S]*width:\s*44px\s*;[\s\S]*height:\s*44px\s*;/);
    expect(css).toMatch(/\.daily-summary-export__export-time\s*\{[\s\S]*font-size:\s*30px\s*;/);
    expect(css).toMatch(/\.daily-summary-export__bottom-spacer\s*\{[\s\S]*height:\s*48px\s*;/);
  });

  it('builds an ultra-long visual preview fixture for background stress testing', () => {
    const props = buildFigmaGreenhouseExportProps('ultra');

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

  it('removes the duplicated focus legend chips and keeps timed focus records in two columns', () => {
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
    expect(within(distributionCard as HTMLElement).queryByTestId('daily-summary-export-focus-legend')).not.toBeInTheDocument();
    expect(within(distributionCard as HTMLElement).queryByText(/深度工作 60min/)).not.toBeInTheDocument();
    expect(within(recordsCard as HTMLElement).queryByTestId('daily-summary-export-focus-legend')).not.toBeInTheDocument();
    expect(within(recordsCard as HTMLElement).queryByText(/深度工作 60min/)).not.toBeInTheDocument();
    expect(recordsList).toHaveAttribute('data-focus-records-layout', 'two-column');
    expect(recordsList).toHaveClass('daily-summary-export-focus-record-list');
    expect(within(recordsCard as HTMLElement).getByText('09:00-10:00')).toBeInTheDocument();
    expect(within(recordsCard as HTMLElement).getByText('11:00-11:30')).toBeInTheDocument();
    expect(within(recordsCard as HTMLElement).getByText('1h')).toBeInTheDocument();
    expect(within(recordsCard as HTMLElement).getByText('30min')).toBeInTheDocument();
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

  it('uses the clock icon asset for the time distribution card', () => {
    const { container } = render(
      <DailySummaryExport
        {...mockProps}
        focusLogs={[
          { id: 'f1', date: '2023-10-25', startTime: '09:00', endTime: '10:00', duration: 60, tag: '深度工作' },
        ]}
      />,
    );

    const timelineIcon = container.querySelector('[data-section-id="timeline"] .daily-summary-export-card__asset-icon');
    expect(timelineIcon).toHaveAttribute('data-asset-name', 'mpjtpwxv-fpouza7.svg');
    expect(timelineIcon).not.toHaveAttribute('data-asset-name', 'mpjtpwxv-rpe23xx.svg');
  });

  it('uses distinct focus icons for records and distribution cards', () => {
    const { container } = render(
      <DailySummaryExport
        {...mockProps}
        focusLogs={[
          { id: 'f1', date: '2023-10-25', startTime: '09:00', endTime: '10:00', duration: 60, tag: '深度工作' },
        ]}
      />,
    );

    const recordsIcon = container.querySelector('[data-section-id="focus-records"] .daily-summary-export-card__asset-icon');
    const distributionIcon = container.querySelector('[data-section-id="focus-distribution"] .daily-summary-export-card__asset-icon');

    expect(recordsIcon).toHaveAttribute('data-asset-name', 'mpjtpwxv-seqz5gs.svg');
    expect(recordsIcon).not.toHaveAttribute('data-asset-name', 'mpjtpwxv-54wxp9r.svg');
    expect(distributionIcon).toHaveAttribute('data-asset-name', 'mpjtpwxv-cz5v00j.svg');
    expect(distributionIcon).not.toHaveAttribute('data-asset-name', 'mpjtpwxv-2o8hwpg.svg');
  });

  it('makes time distribution grid and reference lines more visible in the export chart', () => {
    render(
      <DailySummaryExport
        {...mockProps}
        focusLogs={[
          { id: 'f1', date: '2023-10-25', startTime: '09:00', endTime: '10:00', duration: 60, tag: '深度工作' },
        ]}
      />,
    );

    expect(captured.gridProps.at(0)?.stroke).toBe('rgba(123, 137, 103, 0.38)');
    expect(captured.referenceLineProps.at(0)?.stroke).toBe('rgba(123, 137, 103, 0.52)');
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
