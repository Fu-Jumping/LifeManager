import dayjs from 'dayjs';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';

import type { DBData } from '../../types';
import StatisticsScene from './StatisticsScene';
import { STATISTICS_SCROLL_TEST_IDS, isAllowedStatisticsScrollTestId } from './statisticsScrollContracts';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const statCss = nodeFs.readFileSync('src/pages/Statistics/stat-prototype.css', 'utf8');
const sharedProtoCss = nodeFs.readFileSync('src/styles/paper-prototype-shared.css', 'utf8');
const statisticsSource = nodeFs.readFileSync('src/pages/Statistics/StatisticsScene.tsx', 'utf8');

const today = dayjs();

const createDb = (): DBData => ({
  tasks: [
    {
      id: 'project-1',
      title: '项目统计',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      scene: 'project' as unknown as DBData['tasks'][number]['scene'],
      dateMode: 'progress',
      progressConfig: { type: 'count', total: 10, unit: '次' },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    },
  ],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [
    {
      id: 'focus-1',
      taskId: 'task-1',
      date: today.format('YYYY-MM-DD'),
      startTime: '09:00',
      endTime: '10:00',
      duration: 60,
      tag: '学习',
      createdAt: today.format('YYYY-MM-DDT08:00:00.000Z'),
      updatedAt: today.format('YYYY-MM-DDT08:00:00.000Z'),
    },
  ],
  progressRecords: [
    {
      id: 'progress-1',
      taskId: 'project-1',
      date: today.format('YYYY-MM-DD'),
      delta: 8,
      unitType: 'count',
      note: '推进项目',
      createdAt: today.format('YYYY-MM-DDT08:00:00.000Z'),
      updatedAt: today.format('YYYY-MM-DDT08:00:00.000Z'),
    },
    {
      id: 'progress-2',
      taskId: 'project-1',
      date: today.subtract(1, 'day').format('YYYY-MM-DD'),
      delta: 2,
      unitType: 'count',
      createdAt: today.subtract(1, 'day').format('YYYY-MM-DDT08:00:00.000Z'),
      updatedAt: today.subtract(1, 'day').format('YYYY-MM-DDT08:00:00.000Z'),
    },
  ],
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
  settings: {
    general: {},
    schedule: { startOfWeek: 1 },
    focus: {},
    notifications: {},
    interface: {},
    diet: {},
  } as unknown as DBData['settings'],
});

const renderScene = (overrides: Partial<React.ComponentProps<typeof StatisticsScene>> = {}) => render(
  <StatisticsScene
    data={overrides.data ?? createDb()}
    rangeType={overrides.rangeType ?? 'week'}
    dateRange={overrides.dateRange ?? [dayjs().startOf('week'), dayjs().endOf('week')]}
    onRangeTypeChange={overrides.onRangeTypeChange ?? vi.fn()}
    onDateRangeChange={overrides.onDateRangeChange ?? vi.fn()}
    onExport={overrides.onExport ?? vi.fn()}
    startOfWeek={overrides.startOfWeek ?? 1}
    initialCategoryKey={overrides.initialCategoryKey}
  />,
);

describe('StatisticsScene paper contracts（原型 stat-shell 骨架）', () => {
  it('renders a full-bleed paper workbench without any greenhouse background contract', () => {
    renderScene();

    const scene = screen.getByTestId('statistics-figma-scene');
    expect(scene).toHaveAttribute('data-surface', 'paper');
    expect(scene).not.toHaveAttribute('data-background-source');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(scene).toHaveClass('paper-page--workbench');
    expect(document.querySelector('.statistics-figma-scene__lower-bg')).not.toBeInTheDocument();
    expect(screen.getByTestId('stat-shell')).toBeInTheDocument();
    expect(screen.getByTestId('statistics-export-button')).toHaveTextContent('导出报告');
    expect(document.body.innerHTML).not.toContain('.figma');
    expect(document.body.innerHTML).not.toContain('data-asset-name=');
  });

  it('builds the prototype topbar with sidebar toggle, range tablist and export button', () => {
    renderScene();

    const toggle = screen.getByTestId('stat-toggle-left-btn');
    expect(toggle).toHaveClass('sidebar-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');

    const tablist = screen.getByTestId('stat-range-tabs');
    expect(tablist).toHaveClass('tm-tablist');
    expect(tablist.querySelector('.seg-thumb')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '今日' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '本周' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '本月' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '本年' })).toHaveAttribute('aria-pressed', 'false');

    expect(screen.getByTestId('stat-range-label')).toBeInTheDocument();
    expect(screen.getByTestId('stat-custom-range-button')).toHaveAttribute('aria-label', '选择自定义区间');
    expect(screen.queryByTestId('statistics-horizontal-stage')).not.toBeInTheDocument();
    expect(screen.queryByTestId('statistics-section-pager')).not.toBeInTheDocument();
  });

  it('switches ranges through the prototype tablist and reports back to the page', () => {
    const onRangeTypeChange = vi.fn();
    const { rerender } = renderScene({ onRangeTypeChange });

    fireEvent.click(screen.getByRole('button', { name: '本月' }));
    expect(onRangeTypeChange).toHaveBeenCalledWith('month');

    rerender(
      <StatisticsScene
        data={createDb()}
        rangeType="month"
        dateRange={[dayjs().startOf('month'), dayjs().endOf('month')]}
        onRangeTypeChange={onRangeTypeChange}
        onDateRangeChange={vi.fn()}
        onExport={vi.fn()}
        startOfWeek={1}
      />,
    );
    expect(screen.getByRole('button', { name: '本月' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '本周' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('renders the seven-item dimension rail with live badges and range highlights', () => {
    renderScene();

    expect(screen.getByTestId('stat-left-rail')).toHaveClass('wb-left-rail');
    expect(screen.getByTestId('stat-badge-all')).toHaveTextContent('总表');
    expect(screen.getByTestId('stat-badge-focus')).toHaveTextContent('1.0h');
    expect(screen.getByTestId('stat-rail-highlights-title')).toHaveTextContent('本周速览');
    expect(screen.getByTestId('stat-rail-highlights')).toHaveTextContent('任务完成率');
    expect(screen.queryByTestId('statistics-category-nav')).not.toBeInTheDocument();
  });

  it('switches categories through the rail and resets the canvas scroll target', () => {
    renderScene();

    const progressItem = screen.getByRole('button', { name: /项目与热力图/ });
    expect(progressItem).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(progressItem);

    expect(screen.getByTestId('statistics-figma-scene')).toHaveAttribute('data-category', 'progress');
    expect(progressItem).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('stat-center-stage')).toHaveTextContent('项目推进总览');
  });

  it('shows the prototype heatmap with a 60-cell grid ending today and a live readout', () => {
    renderScene({ rangeType: 'week', dateRange: [dayjs().startOf('week'), dayjs().endOf('week')] });

    fireEvent.click(screen.getByRole('button', { name: /项目与热力图/ }));

    const grid = screen.getByTestId('stat-heatmap-grid');
    expect(grid.children).toHaveLength(60);

    const lastCell = grid.children[59] as HTMLElement;
    expect(lastCell).toHaveClass('is-selected');
    expect(lastCell).toHaveAttribute('data-lvl', '4');
    expect(lastCell.getAttribute('aria-label')).toContain('推进 +8 次');

    const readout = screen.getByTestId('stat-heat-readout');
    expect(readout).toHaveTextContent('当日推进 +8 次');

    fireEvent.click(grid.children[58] as HTMLElement);
    expect(grid.children[58]).toHaveClass('is-selected');
    expect(lastCell).not.toHaveClass('is-selected');
    expect(screen.getByTestId('stat-heat-readout')).toHaveTextContent('当日推进 +2 次');

    expect(screen.getByTestId('stat-heat-window')).toBeInTheDocument();
    expect(screen.getByTestId('stat-heat-footer')).toBeInTheDocument();
  });

  it('switches the heatmap window to the long horizontal form and keeps the transient scrollbar contract', () => {
    renderScene();

    fireEvent.click(screen.getByRole('button', { name: /项目与热力图/ }));
    expect(screen.queryByTestId('statistics-heatmap-scroll')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '近半年' }));

    const longScroll = screen.getByTestId('statistics-heatmap-scroll');
    expect(longScroll).toHaveClass('transient-scrollbars');
    expect(screen.getByTestId('stat-heatmap-grid--long')).toBeInTheDocument();
    expect(screen.queryByTestId('stat-heatmap-grid')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '近 60 天' }));
    expect(screen.queryByTestId('statistics-heatmap-scroll')).not.toBeInTheDocument();
    expect(screen.getByTestId('stat-heatmap-grid')).toBeInTheDocument();
  });

  it('shows the unified reading tooltip on bar hover and hides it again', () => {
    renderScene({ rangeType: 'week', dateRange: [dayjs().startOf('week'), dayjs().endOf('week')] });

    const barCols = document.querySelectorAll('.stat-bar-col');
    expect(barCols.length).toBeGreaterThan(0);
    fireEvent.mouseEnter(barCols[0]);
    const tooltip = screen.getByTestId('stat-tooltip');
    expect(tooltip).toHaveClass('is-visible');
    expect(tooltip.getAttribute('aria-hidden')).toBe('false');

    fireEvent.mouseLeave(barCols[0]);
    expect(screen.getByTestId('stat-tooltip')).not.toHaveClass('is-visible');
  });

  it('renders the dimension empty card for a blank workspace', () => {
    const emptyDb = createDb();
    emptyDb.focusLogs = [];
    emptyDb.tasks = [];
    emptyDb.progressRecords = [];

    renderScene({ data: emptyDb, rangeType: 'week', dateRange: [dayjs().startOf('week'), dayjs().endOf('week')] });

    expect(screen.getByTestId('stat-center-stage')).toHaveTextContent('当前还没有统计数据');
  });

  it('keeps the scroll whitelist restricted to the long heatmap container', () => {
    expect(STATISTICS_SCROLL_TEST_IDS).toEqual(['statistics-heatmap-scroll', 'statistics-legend-scroll']);
    expect(isAllowedStatisticsScrollTestId('statistics-heatmap-scroll')).toBe(true);
    expect(isAllowedStatisticsScrollTestId('statistics-horizontal-stage')).toBe(false);
    expect(isAllowedStatisticsScrollTestId('statistics-project-list-scroll')).toBe(false);
  });

  it('uses only paper tokens and keeps the prototype negative guards in CSS and source', () => {
    const shellBlock = getCssBlock(statCss, /\.statistics-figma-scene\s*\{([\s\S]*?)\n\}/);
    expect(shellBlock).toContain('background: var(--lm-paper-surface)');
    expect(shellBlock).toContain('animation: statistics-paper-enter var(--lm-paper-motion-base)');
    expect(shellBlock).toContain('font-family: var(--lm-paper-font)');

    // 负向守卫：温室素材路径、变量与旧玻璃语言不得回归。
    expect(statCss).not.toContain('figma-greenhouse');
    expect(statCss).not.toContain('--greenhouse-');
    expect(statCss).not.toContain('--statistics-glass-');
    expect(statCss).not.toContain('condensation');
    expect(statCss).toContain('var(--lm-paper-accent');

    expect(statisticsSource).not.toContain('figmaGreenhouseAssets');
    expect(statisticsSource).not.toContain('data-background-source');
    // 主题色不写死：强调色全部走 token（usePaperAccent 由 token 渲染图表色）。
    expect(statCss).not.toMatch(/#[0-9a-fA-F]{6}\s*;?\s*\/\*\s*accent/);
    expect(statisticsSource).not.toMatch(/#[0-9a-fA-F]{6}/);
  });

  it('STAT-01: syncs activeCategoryKey when initialCategoryKey updates after mount', () => {
    const db = createDb();
    const { rerender } = renderScene({ data: db, initialCategoryKey: null });
    expect(screen.getByTestId('statistics-figma-scene')).toHaveAttribute('data-category', 'all');

    rerender(
      <StatisticsScene
        data={db}
        rangeType="week"
        dateRange={[dayjs().startOf('week'), dayjs().endOf('week')]}
        onRangeTypeChange={vi.fn()}
        onDateRangeChange={vi.fn()}
        onExport={vi.fn()}
        startOfWeek={1}
        initialCategoryKey="diet"
      />,
    );
    expect(screen.getByTestId('statistics-figma-scene')).toHaveAttribute('data-category', 'diet');
  });

  it('STAT-06: displays heatRecentStreakDays and dynamic window active days note in progress KPI', () => {
    const db = createDb();
    (db.progressRecords ??= []).push({
      id: 'progress-gap',
      taskId: 'project-1',
      date: today.subtract(10, 'day').format('YYYY-MM-DD'),
      delta: 3,
      unitType: 'count',
      createdAt: '',
      updatedAt: '',
    });

    renderScene({ data: db });
    fireEvent.click(screen.getByRole('button', { name: /项目与热力图/ }));

    const kpiStrip = screen.getByTestId('stat-kpi-strip');
    expect(kpiStrip).toHaveTextContent('连续推进天数2天');
    expect(kpiStrip).toHaveTextContent('近 60 天活跃 3 天');

    fireEvent.click(screen.getByRole('tab', { name: '近半年' }));
    expect(screen.getByTestId('stat-kpi-strip')).toHaveTextContent('近半年活跃 3 天');
    const halfHeatHeading = screen.getByTestId('stat-heat-window').closest('.wb-section-heading');
    expect(halfHeatHeading?.textContent).not.toMatch(/近半年.*近半年/);

    fireEvent.click(screen.getByRole('tab', { name: '近一年' }));
    expect(screen.getByTestId('stat-kpi-strip')).toHaveTextContent('近一年活跃 3 天');
    const yearHeatHeading = screen.getByTestId('stat-heat-window').closest('.wb-section-heading');
    expect(yearHeatHeading?.textContent).not.toMatch(/近一年.*近一年/);
  });

  it('STAT-09: hides tooltip on scroll, heatWindow/data changes, clamps horizontally, and flips down near top', () => {
    const db = createDb();
    const { rerender } = renderScene({ data: db });

    const barCols = document.querySelectorAll('.stat-bar-col');
    expect(barCols.length).toBeGreaterThan(0);

    // 靠视口顶部空间不足时向下翻转，且水平钳制 ≥ 132px
    (barCols[0] as HTMLElement).getBoundingClientRect = () => ({
      x: 10,
      y: 20,
      top: 20,
      bottom: 60,
      left: 10,
      right: 30,
      width: 20,
      height: 40,
      toJSON: () => ({}),
    });

    fireEvent.mouseEnter(barCols[0]);
    const tooltip = screen.getByTestId('stat-tooltip');
    expect(tooltip).toHaveClass('is-visible', 'is-bottom');
    expect(tooltip).toHaveAttribute('data-placement', 'bottom');
    expect(Number.parseFloat(tooltip.style.left)).toBeGreaterThanOrEqual(132);
    expect(tooltip.style.top).toBe('60px');

    // 主画布滚动收起气泡
    fireEvent.scroll(screen.getByTestId('stat-center-stage'), { target: { scrollTop: 40 } });
    expect(screen.getByTestId('stat-tooltip')).not.toHaveClass('is-visible');

    // data 变动收起气泡
    fireEvent.mouseEnter(barCols[0]);
    expect(screen.getByTestId('stat-tooltip')).toHaveClass('is-visible');
    rerender(
      <StatisticsScene
        data={{ ...db }}
        rangeType="week"
        dateRange={[dayjs().startOf('week'), dayjs().endOf('week')]}
        onRangeTypeChange={vi.fn()}
        onDateRangeChange={vi.fn()}
        onExport={vi.fn()}
        startOfWeek={1}
      />,
    );
    expect(screen.getByTestId('stat-tooltip')).not.toHaveClass('is-visible');

    // 环形图图例滚动收起气泡
    const legendRow = document.querySelector('.stat-pie-legend-row');
    expect(legendRow).not.toBeNull();
    fireEvent.mouseEnter(legendRow!);
    expect(screen.getByTestId('stat-tooltip')).toHaveClass('is-visible');
    fireEvent.scroll(screen.getByTestId('statistics-legend-scroll'), { target: { scrollTop: 20 } });
    expect(screen.getByTestId('stat-tooltip')).not.toHaveClass('is-visible');

    // 长热力图横滚容器滚动 & heatWindow 切换收起气泡
    fireEvent.click(screen.getByRole('button', { name: /项目与热力图/ }));
    const heatCell = document.querySelector('.stat-heat-cell');
    expect(heatCell).not.toBeNull();
    fireEvent.mouseEnter(heatCell!);
    expect(screen.getByTestId('stat-tooltip')).toHaveClass('is-visible');
    fireEvent.click(screen.getByRole('tab', { name: '近半年' }));
    expect(screen.getByTestId('stat-tooltip')).not.toHaveClass('is-visible');
    fireEvent.scroll(screen.getByTestId('statistics-heatmap-scroll'), { target: { scrollLeft: 60 } });
    expect(screen.getByTestId('stat-tooltip')).not.toHaveClass('is-visible');
  });

  it('STAT-10: toggles custom range picker open/closed, hides seg-thumb in custom mode, and uses controlled RangePicker value', () => {
    const db = createDb();
    const customRange: [dayjs.Dayjs, dayjs.Dayjs] = [dayjs('2026-06-01'), dayjs('2026-06-10')];
    renderScene({ data: db, rangeType: 'custom', dateRange: customRange });

    const tablist = screen.getByTestId('stat-range-tabs');
    const thumb = tablist.querySelector('.seg-thumb') as HTMLElement;
    expect(thumb).toBeInTheDocument();
    expect(thumb.hidden).toBe(true);

    const pickerInputs = document.querySelectorAll<HTMLInputElement>('.stat-range-picker-host input');
    expect(pickerInputs[0]?.value).toBe('2026-06-01');
    expect(pickerInputs[1]?.value).toBe('2026-06-10');

    const toggleBtn = screen.getByTestId('stat-custom-range-button');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
  });

  it('STAT-04: disables dates beyond 365-day span in RangePicker', () => {
    renderScene();
    fireEvent.click(screen.getByTestId('stat-custom-range-button'));

    // RangePicker 受控面板支持禁用跨度超过 365 天的日期
    expect(statisticsSource).toContain('MAX_CUSTOM_RANGE_DAYS');
    expect(statisticsSource).toContain('disabledDate=');
  });

  it('STAT-11: filters zero-value pie items, handles user-defined 其他 tag safely, and keeps last conic slice', () => {
    const db = createDb();
    const todayStr = today.format('YYYY-MM-DD');
    db.focusLogs = [
      { id: 'f0', date: todayStr, startTime: '07:00', endTime: '07:00', duration: 0, tag: '零分钟', createdAt: '', updatedAt: '' },
      { id: 'f1', date: todayStr, startTime: '08:00', endTime: '09:00', duration: 51, tag: '核心', createdAt: '', updatedAt: '' },
      { id: 'f2', date: todayStr, startTime: '10:00', endTime: '10:17', duration: 17, tag: '其他', createdAt: '', updatedAt: '' },
      { id: 'f3', date: todayStr, startTime: '11:00', endTime: '11:17', duration: 17, tag: '复盘', createdAt: '', updatedAt: '' },
      { id: 'f4', date: todayStr, startTime: '12:00', endTime: '12:16', duration: 16, tag: '阅读', createdAt: '', updatedAt: '' },
      { id: 'f5', date: todayStr, startTime: '13:00', endTime: '13:01', duration: 1, tag: '沟通', createdAt: '', updatedAt: '' },
      { id: 'f6', date: todayStr, startTime: '14:00', endTime: '14:01', duration: 1, tag: '整理', createdAt: '', updatedAt: '' },
    ];

    renderScene({ data: db, rangeType: 'week', dateRange: [today.startOf('week'), today.endOf('week')] });

    expect(screen.queryByText('零分钟')).not.toBeInTheDocument();
    const legendRows = document.querySelectorAll('.stat-pie-legend-row');
    expect(legendRows).toHaveLength(5);

    const pie = document.querySelector('.stat-pie') as HTMLElement;
    const bg = pie.style.background;
    // 末尾切片起点应 < 100%（不能被四舍五入进位推到 100%+ 而消失）
    const matches = Array.from(bg.matchAll(/(\d+(?:\.\d+)?)%\s+100(?:\.0+)?%/g));
    expect(matches.length).toBeGreaterThan(0);
    const lastStart = Number.parseFloat(matches[matches.length - 1][1]);
    expect(lastStart).toBeLessThan(100);
  });

  it('uses --stat-pie-1..6 mapped directly to --chart-c1..c6, active tab specificity, box-sizing, and visibility:hidden on RangePicker host', () => {
    expect(statisticsSource).toContain("import '../../styles/paper-prototype-shared.css'");
    expect(statisticsSource).toContain('var(--stat-pie-1)');
    expect(statCss).toContain('--stat-pie-1: var(--chart-c1);');
    expect(statCss).toContain('--stat-pie-6: var(--chart-c6);');
    expect(statCss).not.toMatch(/--stat-pie-[1-6]:\s*color-mix\(/);
    expect(statCss).toContain('[data-color-mode="dark"] .stat-shell');
    expect(statCss).toContain('.stat-shell .tm-tablist .tm-tab:not([aria-pressed="true"])');
    expect(statCss).toContain('box-sizing: border-box');
    expect(statCss).toContain('visibility: hidden');
    expect(statCss).toMatch(/\.stat-shell \.wb-topbar__right\s*\{[^}]*position:\s*relative;/s);
    expect(statCss).toMatch(/\.stat-shell \.stat-range-picker-host\s*\{[^}]*inline-size:\s*260px;[^}]*inset-inline-end:\s*0;[^}]*inset-block-end:\s*0;/s);
    expect(document.querySelector('.stat-range-picker-host')).toBeNull();

    renderScene();
    expect(document.querySelector('.stat-range-picker-host')).toHaveAttribute('aria-hidden', 'true');
  });

  it('matches prototype card ordering for habits/tasks, caps habit matrix legend to 6 天前, and uses dense bar styling', () => {
    const db = createDb();
    const todayStr = today.format('YYYY-MM-DD');
    db.habits = [
      { id: 'h1', title: '早起', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '' },
    ];
    db.habitRecords = [
      { id: 'hr1', habitId: 'h1', date: todayStr, value: 1, completed: true, createdAt: '', updatedAt: '' },
    ];
    db.tasks.push({
      id: 't1',
      title: '测试任务',
      status: 'completed',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single',
      startDate: todayStr,
      quadrant: 'q1',
      createdAt: '',
      updatedAt: '',
    });

    // 非宽趋势（本周）下习惯卡顺：排行 -> 打卡矩阵（非 wide）-> 连续记录 -> 柱状趋势
    const { rerender } = renderScene({ data: db, rangeType: 'week', dateRange: [today.startOf('week'), today.endOf('week')] });
    fireEvent.click(screen.getByRole('button', { name: /习惯坚持/ }));
    const weekHabitSections = Array.from(document.querySelectorAll('.stat-chart-section'));
    expect(weekHabitSections[0]).toHaveTextContent('习惯完成率');
    expect(weekHabitSections[1]).toHaveTextContent('最近 7 天打卡矩阵');
    expect(weekHabitSections[1]).not.toHaveClass('is-wide');
    expect(weekHabitSections[1]).toHaveTextContent('6 天前');
    expect(weekHabitSections[3]).toHaveTextContent('本周习惯完成率');

    // 宽趋势（本年）下习惯卡顺：柱状趋势（wide）-> 排行 -> 连续记录 -> 打卡矩阵（wide）
    rerender(
      <StatisticsScene
        data={db}
        rangeType="year"
        dateRange={[today.startOf('year'), today.endOf('year')]}
        onRangeTypeChange={vi.fn()}
        onDateRangeChange={vi.fn()}
        onExport={vi.fn()}
        startOfWeek={1}
      />,
    );
    const yearHabitSections = Array.from(document.querySelectorAll('.stat-chart-section'));
    expect(yearHabitSections[0]).toHaveClass('is-wide');
    expect(yearHabitSections[0]).toHaveTextContent('本年习惯完成率');
    expect(yearHabitSections[3]).toHaveClass('is-wide');
    expect(yearHabitSections[3]).toHaveTextContent('最近 7 天打卡矩阵');
    expect(document.querySelector('.stat-bars--dense')).toBeInTheDocument();

    // 宽趋势（本年）下任务卡顺：趋势（wide）-> 四象限 -> 类型占比 -> 逾期与临期（wide）
    fireEvent.click(screen.getByRole('button', { name: /任务完成/ }));
    const yearTaskSections = Array.from(document.querySelectorAll('.stat-chart-section'));
    expect(yearTaskSections[0]).toHaveClass('is-wide');
    expect(yearTaskSections[1]).toHaveTextContent('四象限分布');
    expect(yearTaskSections[2]).toHaveTextContent('任务类型占比');
    expect(yearTaskSections[3]).toHaveClass('is-wide');
    expect(yearTaskSections[3]).toHaveTextContent('逾期与临期任务');
  });

  it('upgrades HeatmapLongSection with interactive buttons, aria-pressed, readout, legend, and tooltip', () => {
    renderScene();
    fireEvent.click(screen.getByRole('button', { name: /项目与热力图/ }));
    fireEvent.click(screen.getByRole('tab', { name: '近半年' }));

    const longGrid = screen.getByTestId('stat-heatmap-grid--long');
    const longCells = longGrid.querySelectorAll('button.stat-heat-cell-long');
    expect(longCells).toHaveLength(184);
    expect(longCells[183]).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('stat-heat-readout')).toHaveTextContent('当日推进 +8 次');
    expect(screen.getByTestId('stat-heat-footer')).toBeInTheDocument();

    fireEvent.click(longCells[182]);
    expect(longCells[182]).toHaveAttribute('aria-pressed', 'true');
    expect(longCells[183]).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('stat-heat-readout')).toHaveTextContent('当日推进 +2 次');

    fireEvent.focus(longCells[182]);
    expect(screen.getByTestId('stat-tooltip')).toHaveClass('is-visible');
  });

  it('formats zero bars as 0px/0%, omits 次 on — night awakenings, unifies water denominator, and preserves tooltip fade-out coordinates', () => {
    const db = createDb();
    const todayStr = today.format('YYYY-MM-DD');
    db.sleepRecords = [
      { id: 's1', date: todayStr, bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 4, tags: [], createdAt: '', updatedAt: '' },
    ];
    db.waterRecords = [
      { id: 'w1', date: todayStr, amount: 2200, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '' },
    ];

    renderScene({ data: db, rangeType: 'week', dateRange: [today.startOf('week'), today.endOf('week')] });

    // 统一喝水达标分母为 recordedDays (1 / 1 天)
    expect(screen.getByTestId('stat-rail-highlights')).toHaveTextContent('1 / 1 天');
    expect(screen.getByTestId('stat-kpi-strip')).toHaveTextContent('达标 1 / 1 天');

    // 0 分钟柱子高度为 0px（.is-zero），且离开后 tooltip 保留坐标淡出
    const zeroBarFill = document.querySelector('.stat-bar-fill.is-zero') as HTMLElement | null;
    expect(zeroBarFill).not.toBeNull();
    expect(zeroBarFill?.style.blockSize).toBe('0px');

    const firstBar = document.querySelector('.stat-bar-col') as HTMLElement;
    (firstBar as HTMLElement).getBoundingClientRect = () => ({
      x: 200, y: 200, top: 200, bottom: 240, left: 200, right: 220, width: 20, height: 40, toJSON: () => ({}),
    });
    fireEvent.mouseEnter(firstBar);
    const tooltip = screen.getByTestId('stat-tooltip');
    const visibleLeft = tooltip.style.left;
    const visibleTop = tooltip.style.top;
    fireEvent.mouseLeave(firstBar);
    expect(tooltip).not.toHaveClass('is-visible');
    expect(tooltip.style.left).toBe(visibleLeft);
    expect(tooltip.style.top).toBe(visibleTop);

    // 专注 24 小时分布 0 分钟槽位高度为 0%
    fireEvent.click(screen.getByRole('button', { name: /专注投入/ }));
    const hourBars = Array.from(document.querySelectorAll('.stat-hour-bar > span')) as HTMLElement[];
    expect(hourBars.some((bar) => bar.style.height === '0%')).toBe(true);

    // 睡眠平均夜醒为 null 时渲染 — 而不带「次」
    fireEvent.click(screen.getByRole('button', { name: /睡眠记录/ }));
    expect(screen.getByTestId('stat-kpi-strip')).toHaveTextContent('平均夜醒—暂无夜醒记录');
    expect(screen.getByTestId('stat-kpi-strip')).not.toHaveTextContent('—次');

    // 饮食维度与总览同口径：达标 1 / 1 天
    fireEvent.click(screen.getByRole('button', { name: /饮食与饮水/ }));
    expect(screen.getByTestId('stat-kpi-strip')).toHaveTextContent('达标 1 / 1 天');
  });

  it('STAT-10: invokes onRangeTypeChange even when clicking the already active preset tab', () => {
    const onRangeTypeChange = vi.fn();
    renderScene({ rangeType: 'today', dateRange: [today.startOf('day'), today.endOf('day')], onRangeTypeChange });

    fireEvent.click(screen.getByRole('button', { name: '今日' }));
    expect(onRangeTypeChange).toHaveBeenCalledWith('today');
  });

  it('HLT-8 & HLT-9: classifies canteen/restaurant as dining out in diet KPI & chart, and hides full-day water target line in today mode', () => {
    const db = createDb();
    const todayStr = today.format('YYYY-MM-DD');
    db.dietRecords = [
      { id: 'd1', date: todayStr, time: '12:00', type: 'lunch', name: '食堂套餐', tags: ['canteen'], cost: 15, createdAt: '', updatedAt: '' },
      { id: 'd2', date: todayStr, time: '18:30', type: 'dinner', name: '朋友聚餐', tags: ['restaurant'], cost: 80, createdAt: '', updatedAt: '' },
    ];
    db.waterRecords = [
      {
        id: 'w1',
        date: todayStr,
        amount: 2000,
        goal: 2000,
        goalUpdatedAt: '',
        intakes: [
          { intakeId: 'i1', time: '09:00', amount: 400, createdAt: '', updatedAt: '', deletedAt: null },
          { intakeId: 'i2', time: '13:00', amount: 1600, createdAt: '', updatedAt: '', deletedAt: null },
        ],
        createdAt: '',
        updatedAt: '',
      },
    ];

    // Today mode -> 2-hour water bars must NOT show full-day target line or "距目标差"
    const { rerender } = renderScene({
      data: db,
      rangeType: 'today',
      dateRange: [today.startOf('day'), today.endOf('day')],
      initialCategoryKey: 'diet',
    });

    const kpiStrip = screen.getByTestId('stat-kpi-strip');
    expect(kpiStrip).toHaveTextContent('外食比例100%');
    expect(screen.getByTestId('stat-center-stage')).toHaveTextContent('外食 100%');
    expect(screen.getByTestId('stat-center-stage')).not.toHaveTextContent('自煮 100%');

    expect(screen.getByTestId('stat-center-stage')).toHaveTextContent('今日累计 2000 / 2000 mL');
    expect(screen.queryByText(/达标线/)).not.toBeInTheDocument();
    expect(document.querySelector('.stat-target-line')).toBeNull();

    const waterBar = document.querySelector('.stat-bar-col') as HTMLElement;
    fireEvent.mouseEnter(waterBar);
    const tooltip = screen.getByTestId('stat-tooltip');
    expect(tooltip).toHaveTextContent('数值：400mL');
    expect(tooltip.textContent).not.toContain('距目标差');

    // Week mode -> daily-average water bars still display full-day target line
    rerender(
      <StatisticsScene
        data={db}
        rangeType="week"
        dateRange={[today.startOf('week'), today.endOf('week')]}
        onRangeTypeChange={vi.fn()}
        onDateRangeChange={vi.fn()}
        onExport={vi.fn()}
        startOfWeek={1}
        initialCategoryKey="diet"
      />,
    );
    expect(screen.getByText('达标线 2000 mL')).toBeInTheDocument();
    expect(document.querySelector('.stat-target-line')).not.toBeNull();
  });

  it('T12-01 & T12-10: portals stat-tooltip to document.body, unscopes .stat-tooltip CSS with overflow-wrap, and clamps flipped bottom Y', () => {
    renderScene({ rangeType: 'week', dateRange: [today.startOf('week'), today.endOf('week')] });

    // 样式规则必须脱离 .stat-shell 作用域且支持长字符串折行
    expect(statCss).not.toContain('.stat-shell .stat-tooltip');
    expect(statCss).toContain('.stat-tooltip {');
    expect(statCss).toContain('overflow-wrap: anywhere');

    const barCols = document.querySelectorAll('.stat-bar-col');
    expect(barCols.length).toBeGreaterThan(0);

    const originalInnerHeight = window.innerHeight;
    const originalProtoRect = HTMLElement.prototype.getBoundingClientRect;
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 140 });
    HTMLElement.prototype.getBoundingClientRect = function mockRect() {
      if (this.getAttribute?.('data-testid') === 'stat-tooltip') {
        return {
          x: 0,
          y: 0,
          top: 0,
          bottom: 80,
          left: 0,
          right: 200,
          width: 200,
          height: 80,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return {
        x: 50,
        y: 20,
        top: 20,
        bottom: 110,
        left: 50,
        right: 90,
        width: 40,
        height: 90,
        toJSON: () => ({}),
      } as DOMRect;
    };

    try {
      fireEvent.mouseEnter(barCols[0]);
      const tooltip = screen.getByTestId('stat-tooltip');
      expect(tooltip.parentElement).toBe(document.body);
      expect(screen.getByTestId('stat-shell').contains(tooltip)).toBe(false);
      expect(tooltip).toHaveAttribute('data-placement', 'bottom');
      // 140 - 80 - 16 = 44（不会直接放到底部的 110 导致溢出）
      expect(Number.parseFloat(tooltip.style.top)).toBeLessThanOrEqual(44);
    } finally {
      Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: originalInnerHeight });
      HTMLElement.prototype.getBoundingClientRect = originalProtoRect;
    }
  });

  it('T12-06 & T12-04: guards against NaN/negative/non-finite dirty data and aligns task chart notes & pending KPI with activeTotal/skipped', () => {
    const db = createDb();
    const weekStart = dayjs('2026-06-15');
    const weekEnd = dayjs('2026-06-21');
    db.focusLogs = [
      { id: 'f-nan', date: '2026-06-16', startTime: '09:00', endTime: '09:30', duration: Number.NaN, tag: '学习', createdAt: '', updatedAt: '' },
      { id: 'f-neg', date: '2026-06-17', startTime: '10:00', endTime: '10:20', duration: -20, tag: '学习', createdAt: '', updatedAt: '' },
      { id: 'f-inf', date: '2026-06-18', startTime: '11:00', endTime: '11:30', duration: Number.POSITIVE_INFINITY, tag: '学习', createdAt: '', updatedAt: '' },
    ];
    db.waterRecords = [
      { id: 'w-neg', date: '2026-06-16', amount: -100, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '' },
    ];
    db.sleepRecords = [
      { id: 's-nan', date: '2026-06-16', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: Number.NaN as unknown as DBData['sleepRecords'][number]['quality'], nightAwakenings: Number.NaN, tags: [], createdAt: '', updatedAt: '' },
    ];
    db.tasks = [
      {
        id: 'rec-task',
        title: '每日练习',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'recurring',
        startDate: '2026-06-15',
        recurringRule: { frequency: 'daily', interval: 1 },
        timeSpent: 0,
        createdAt: '',
        updatedAt: '',
      },
    ];
    db.taskOccurrences = [
      ...['2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18', '2026-06-19'].map((date) => ({
        id: `rec-task:${date}`,
        taskId: 'rec-task',
        occurrenceDate: date,
        statusOverride: 'completed' as const,
        createdAt: '',
        updatedAt: '',
      })),
      ...['2026-06-20', '2026-06-21'].map((date) => ({
        id: `rec-task:${date}`,
        taskId: 'rec-task',
        occurrenceDate: date,
        statusOverride: 'skipped' as const,
        createdAt: '',
        updatedAt: '',
      })),
    ];

    renderScene({
      data: db,
      rangeType: 'week',
      dateRange: [weekStart, weekEnd],
    });

    const bodyText = document.body.textContent ?? '';
    expect(bodyText).not.toContain('NaN');
    expect(bodyText).not.toContain('-20分');
    expect(bodyText).not.toContain('Infinity');
    expect(screen.getByTestId('stat-badge-focus')).toHaveTextContent('0.0h');

    // 任务维度：待办任务扣除 skipped 为 0 项，四象限与类型占比副标题显示有效 5 项
    fireEvent.click(screen.getByRole('button', { name: /任务完成/ }));
    expect(screen.getByTestId('stat-kpi-strip')).toHaveTextContent('待办任务0项');
    expect(screen.getByTestId('stat-chart-grid')).toHaveTextContent('共 5 项（已排除 2 次跳过）');

    // 睡眠维度：NaN 夜醒回落为 —，不显示 NaN
    fireEvent.click(screen.getByRole('button', { name: /睡眠记录/ }));
    expect(screen.getByTestId('stat-kpi-strip')).toHaveTextContent('平均夜醒—暂无夜醒记录');
    expect(screen.getByTestId('stat-kpi-strip').textContent).not.toContain('NaN');
  });

  it('T12-08: disambiguates custom 其他 pie row, sums pie percentages to 100%, and keeps double-goal bars above target line on spike days', () => {
    const db = createDb();
    const weekStart = dayjs('2026-06-15');
    const weekEnd = dayjs('2026-06-21');
    db.focusLogs = [
      { id: 'f1', date: '2026-06-15', startTime: '08:00', endTime: '09:00', duration: 51, tag: '核心', createdAt: '', updatedAt: '' },
      { id: 'f2', date: '2026-06-15', startTime: '10:00', endTime: '10:17', duration: 17, tag: '其他', createdAt: '', updatedAt: '' },
      { id: 'f3', date: '2026-06-15', startTime: '11:00', endTime: '11:17', duration: 17, tag: '复盘', createdAt: '', updatedAt: '' },
      { id: 'f4', date: '2026-06-15', startTime: '12:00', endTime: '12:16', duration: 16, tag: '阅读', createdAt: '', updatedAt: '' },
      { id: 'f5', date: '2026-06-15', startTime: '13:00', endTime: '13:01', duration: 1, tag: '沟通', createdAt: '', updatedAt: '' },
      { id: 'f6', date: '2026-06-15', startTime: '14:00', endTime: '14:01', duration: 1, tag: '整理', createdAt: '', updatedAt: '' },
    ];

    const { rerender } = renderScene({ data: db, rangeType: 'week', dateRange: [weekStart, weekEnd] });

    const legendLabels = Array.from(document.querySelectorAll('.stat-pie-legend-label')).map((el) => el.textContent);
    expect(legendLabels.filter((name) => name === '其他')).toHaveLength(1);
    expect(legendLabels).toContain('其余项');

    // 极端偏斜占比：999 / 1 / 1 / 1 -> 最大余数法总和严格等于 100%（而非 103%）
    const skewedDb = createDb();
    skewedDb.focusLogs = [
      { id: 's1', date: '2026-06-15', startTime: '08:00', endTime: '23:00', duration: 999, tag: '核心', createdAt: '', updatedAt: '' },
      { id: 's2', date: '2026-06-16', startTime: '08:00', endTime: '08:01', duration: 1, tag: '沟通', createdAt: '', updatedAt: '' },
      { id: 's3', date: '2026-06-17', startTime: '08:00', endTime: '08:01', duration: 1, tag: '整理', createdAt: '', updatedAt: '' },
      { id: 's4', date: '2026-06-18', startTime: '08:00', endTime: '08:01', duration: 1, tag: '复盘', createdAt: '', updatedAt: '' },
    ];
    skewedDb.waterRecords = [
      { id: 'w-spike', date: '2026-06-15', amount: 50000, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '' },
      { id: 'w-double', date: '2026-06-16', amount: 4000, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '' },
    ];
    skewedDb.settings = { ...skewedDb.settings!, diet: { dailyWaterGoal: 2000 } };

    rerender(
      <StatisticsScene
        data={skewedDb}
        rangeType="week"
        dateRange={[weekStart, weekEnd]}
        onRangeTypeChange={vi.fn()}
        onDateRangeChange={vi.fn()}
        onExport={vi.fn()}
        startOfWeek={1}
      />,
    );

    const pctTotal = Array.from(document.querySelectorAll('.stat-pie-legend-row dd'))
      .reduce((sum, el) => sum + Number.parseInt(el.textContent ?? '0', 10), 0);
    expect(pctTotal).toBe(100);

    // 极端峰值下双倍达标柱（4000mL > 2000mL 目标）高度须高于目标虚线
    fireEvent.click(screen.getByRole('button', { name: /饮食与饮水/ }));
    const targetLine = document.querySelector('.stat-target-line') as HTMLElement;
    expect(targetLine).not.toBeNull();
    const targetBottomMatch = /calc\(25px \+ (\d+)px\)/.exec(targetLine.style.insetBlockEnd);
    const targetPx = Number(targetBottomMatch?.[1] ?? '0');
    const barFills = document.querySelectorAll<HTMLElement>('.stat-bar-fill');
    const doubleGoalBarPx = Number.parseInt(barFills[1].style.blockSize, 10);
    expect(doubleGoalBarPx).toBeGreaterThan(targetPx);
  });

  it('T12-11: aligns @container topbar & drawer rules, initializes narrow rail before paint, traps Tab/Escape in drawer, clears AI FAB, and compacts dense 14-bar labels', () => {
    // 1. @container 顶栏与抽屉断点统一、底部 AI 悬浮球安全留白、密集柱签防碰撞
    expect(sharedProtoCss).toContain('container-name: wb-topbar;');
    expect(sharedProtoCss).toContain('@container wb-topbar (inline-size < 980px)');
    expect(statCss).toContain('@container stat-stage (inline-size < 1100px)');
    const narrowStatBlock = statCss.slice(statCss.indexOf('@container stat-stage (inline-size < 1100px)'));
    expect(narrowStatBlock).toContain('.stat-shell .wb-topbar__left');
    expect(narrowStatBlock).toContain('.stat-shell .wb-topbar .wb-topbar__left > .tm-tablist');
    expect(narrowStatBlock).toContain('overflow: visible;');
    expect(statCss).toContain('--stat-fab-clearance:');
    expect(statCss).toContain('env(safe-area-inset-bottom');
    expect(statCss).toContain('.stat-shell .stat-bars.stat-bars--dense .stat-bar-val');
    expect(statCss).toContain('max-inline-size: 100%;');

    // 2. 窄屏首帧前即同步收起左栏，不闪现展开；打开后支持 Tab 循环锁焦与 Escape 关闭还焦
    const originalProtoRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function mockNarrowRect() {
      if (this.getAttribute?.('data-testid') === 'stat-shell') {
        return {
          x: 0,
          y: 0,
          top: 0,
          bottom: 800,
          left: 0,
          right: 960,
          width: 960,
          height: 800,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return originalProtoRect.call(this);
    };

    try {
      const db = createDb();
      const customStart = dayjs('2026-06-01');
      const customEnd = dayjs('2026-06-14');
      db.focusLogs = Array.from({ length: 14 }, (_, idx) => ({
        id: `f-${idx}`,
        date: customStart.add(idx, 'day').format('YYYY-MM-DD'),
        startTime: '09:00',
        endTime: '11:00',
        duration: idx === 0 ? 0 : (idx + 1) * 30,
        tag: '学习',
        createdAt: '',
        updatedAt: '',
      }));

      renderScene({
        data: db,
        rangeType: 'custom',
        dateRange: [customStart, customEnd],
      });

      const rail = screen.getByTestId('stat-left-rail');
      const toggleBtn = screen.getByTestId('stat-toggle-left-btn');
      expect(rail).toHaveAttribute('hidden');
      expect(rail).toHaveAttribute('role', 'dialog');
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');

      // 14 根密集柱状图：零值不渲染冗余标签，非零值紧凑显示（去单位）且保留完整 aria-label
      const denseBars = document.querySelector('.stat-bars--dense');
      expect(denseBars).toBeInTheDocument();
      const denseVals = Array.from(denseBars!.querySelectorAll('.stat-bar-val')).map((el) => el.textContent);
      expect(denseVals).toHaveLength(13);
      expect(denseVals).not.toContain('0分');
      expect(denseVals).toContain('60');
      expect(denseBars!.querySelectorAll('.stat-bar-col')[0]).toHaveAttribute('aria-label', expect.stringContaining('0分'));

      // 打开窄屏抽屉 -> 具备 aria-modal，焦点进入抽屉内第一/激活项，Tab 在抽屉内闭环，Esc 收起并还焦到开关按钮
      toggleBtn.focus();
      fireEvent.click(toggleBtn);
      expect(rail).not.toHaveAttribute('hidden');
      expect(rail).toHaveAttribute('aria-modal', 'true');

      const railButtons = Array.from(rail.querySelectorAll<HTMLButtonElement>('button'));
      expect(document.activeElement).toBe(railButtons[0]);

      railButtons[railButtons.length - 1].focus();
      fireEvent.keyDown(window, { key: 'Tab' });
      expect(document.activeElement).toBe(railButtons[0]);

      fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
      expect(document.activeElement).toBe(railButtons[railButtons.length - 1]);

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(rail).toHaveAttribute('hidden');
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
      expect(document.activeElement).toBe(toggleBtn);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalProtoRect;
    }
  });

  it('T12-12: balances 1/1/1 bedtime & meal distributions to 100%, distinguishes not_due rest days in habit matrix, and shows YYYY-MM-DD in tooltip', () => {
    const db = createDb();
    const todayStr = today.format('YYYY-MM-DD');
    const weekStart = today.startOf('week');
    const weekEnd = today.endOf('week');
    const todayWeekday = today.day();
    const restWeekday = (todayWeekday + 1) % 7;
    const dueOnlyWeekday = todayWeekday;

    db.sleepRecords = [
      { id: 's1', date: todayStr, bedTime: '22:30', wakeTime: '06:30', duration: 480, quality: 4, tags: [], createdAt: '', updatedAt: '' },
      { id: 's2', date: today.subtract(1, 'day').format('YYYY-MM-DD'), bedTime: '23:30', wakeTime: '07:30', duration: 480, quality: 4, tags: [], createdAt: '', updatedAt: '' },
      { id: 's3', date: today.subtract(2, 'day').format('YYYY-MM-DD'), bedTime: '00:30', wakeTime: '08:30', duration: 480, quality: 4, tags: [], createdAt: '', updatedAt: '' },
    ];
    db.dietRecords = [
      { id: 'd1', date: todayStr, time: '08:00', type: 'breakfast', name: '早', tags: [], createdAt: '', updatedAt: '' },
      { id: 'd2', date: todayStr, time: '12:00', type: 'lunch', name: '午', tags: [], createdAt: '', updatedAt: '' },
      { id: 'd3', date: todayStr, time: '18:00', type: 'dinner', name: '晚', tags: [], createdAt: '', updatedAt: '' },
    ];
    db.habits = [
      {
        id: 'h-weekly',
        title: '单日周习惯',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'weekly', days: [dueOnlyWeekday] },
        archived: false,
        createdAt: today.subtract(14, 'day').format('YYYY-MM-DDTHH:mm:ss[Z]'),
      },
    ];
    db.habitRecords = [];

    renderScene({
      data: db,
      rangeType: 'custom',
      dateRange: [today.subtract(6, 'day'), today],
    });

    // 睡眠「入睡时间分布」1/1/1 -> 34% + 33% + 33% = 100%（而非 99%）
    fireEvent.click(screen.getByRole('button', { name: /睡眠记录/ }));
    const bedPctTotal = Array.from(document.querySelectorAll('.stat-rank-row > span:nth-child(2)'))
      .reduce((sum, el) => sum + Number.parseInt(el.textContent ?? '0', 10), 0);
    expect(bedPctTotal).toBe(100);

    // 饮食「餐次记录分布」1/1/1 -> 34% + 33% + 33% = 100%（而非 99%）
    fireEvent.click(screen.getByRole('button', { name: /饮食与饮水/ }));
    const mealPctTotal = Array.from(document.querySelectorAll('.stat-rank-row > span:nth-child(2)'))
      .reduce((sum, el) => sum + Number.parseInt(el.textContent ?? '0', 10), 0);
    expect(mealPctTotal).toBe(100);

    // 习惯「最近 7 天打卡矩阵」区分休息日（not_due）与未打卡（missed），悬停气泡显示具体 YYYY-MM-DD 日期而非 "第 1 天"
    fireEvent.click(screen.getByRole('button', { name: /习惯坚持/ }));
    const matrixCells = Array.from(document.querySelectorAll<HTMLButtonElement>('.stat-habit-cell'));
    expect(matrixCells).toHaveLength(7);
    const notDueCells = matrixCells.filter((cell) => cell.getAttribute('data-status') === 'not_due');
    const missedCells = matrixCells.filter((cell) => cell.getAttribute('data-status') === 'missed');
    expect(notDueCells.length).toBeGreaterThan(0);
    expect(missedCells).toHaveLength(1);
    expect(notDueCells[0]).toHaveClass('is-rest');
    expect(missedCells[0]).toHaveClass('is-missed');

    const firstCellDate = today.subtract(6, 'day').format('YYYY-MM-DD');
    fireEvent.mouseEnter(matrixCells[0]);
    const tooltip = screen.getByTestId('stat-tooltip');
    expect(tooltip).toHaveClass('is-visible');
    expect(tooltip.textContent).toContain(firstCellDate);
    expect(tooltip.textContent).not.toContain('第 1 天');
    if (today.subtract(6, 'day').day() === restWeekday || today.subtract(6, 'day').day() !== dueOnlyWeekday) {
      expect(tooltip.textContent).toContain('休息日');
    }

    expect(weekStart.isBefore(weekEnd)).toBe(true);
  });

  it('FHS-06 / FHS-07 / FHS-14: marks peak on dense bars, ships very-dense & narrow breakpoints, and caps habit cells', () => {
    const db = createDb();
    const rangeStart = dayjs('2026-06-01');
    const rangeEnd = dayjs('2026-06-14');
    db.focusLogs = Array.from({ length: 14 }, (_, idx) => ({
      id: `m-${idx}`,
      date: rangeStart.add(idx, 'day').format('YYYY-MM-DD'),
      startTime: '09:00',
      endTime: '10:00',
      duration: idx === 10 ? 120 : 30,
      tag: '学习',
      createdAt: '',
      updatedAt: '',
    }));

    renderScene({
      data: db,
      rangeType: 'custom',
      dateRange: [rangeStart, rangeEnd],
    });

    const denseBars = document.querySelector('.stat-bars--dense');
    expect(denseBars).toBeInTheDocument();
    const cols = Array.from(denseBars!.querySelectorAll('.stat-bar-col'));
    expect(cols).toHaveLength(14);
    expect(cols[10]).toHaveClass('is-peak');
    expect(cols[0]).toHaveClass('is-label-keep');
    expect(cols[13]).toHaveClass('is-label-keep');

    // statisticsMetrics groups month/15..90d by week and >90d by month; guard very-dense branch >= 20 too
    expect(statisticsSource).toContain('const isVeryDense = safeVals.length >= 20;');
    expect(statisticsSource).toContain('((index + 1) % 5 === 0 && index < safeVals.length - 2)');
    expect(statCss).toContain('.stat-bars.stat-bars--very-dense .stat-bar-col:not(.is-peak):not(:hover):not(:focus-visible) .stat-bar-val');
    expect(statCss).toContain('.stat-bars.stat-bars--very-dense .stat-bar-col.is-label-keep .stat-bar-label');
    expect(statCss).toContain('@container stat-stage (inline-size < 760px)');
    expect(statCss).toContain('@container stat-stage (inline-size < 720px)');
    expect(statCss).toContain('@container stat-stage (inline-size < 640px)');
    expect(statCss).toContain('@container stat-stage (inline-size < 600px)');
    expect(statCss).toContain('grid-template-columns: repeat(15, minmax(0, 1fr));');
    expect(statCss).toContain('grid-template-columns: repeat(12, minmax(0, 1fr));');
    expect(statCss).toMatch(/\.stat-habit-cell\s*\{[^}]*max-inline-size:\s*28px;/s);
    expect(statCss).toMatch(/\.stat-habit-cell\s*\{[^}]*justify-self:\s*center;/s);
    expect(statCss).toMatch(/\.stat-shell \.stat-heat-footer\s*\{[^}]*flex-wrap:\s*wrap;/s);
  });

  it('preserves wide-screen left rail preference across narrow (<1100px) resize round-trip', () => {
    const observers: Array<{ callback: ResizeObserverCallback }> = [];
    const OriginalRO = globalThis.ResizeObserver;
    let currentWidth = 1280;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function mockStatRect() {
      if (this.getAttribute?.('data-testid') === 'stat-shell') {
        return {
          x: 0, y: 0, top: 0, bottom: 800, left: 0, right: currentWidth, width: currentWidth, height: 800, toJSON: () => ({}),
        } as DOMRect;
      }
      return origRect.call(this);
    };
    globalThis.ResizeObserver = class {
      private callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        observers.push({ callback });
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    try {
      renderScene({
        data: createDb(),
        rangeType: 'week',
        dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      });
      const toggle = screen.getByRole('button', { name: '切换统计维度栏' });
      const backdrop = screen.getByTestId('stat-rail-backdrop');

      // 宽屏默认展开 -> 缩窄 -> 自动折叠；拉回宽屏 -> 自动恢复展开
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      currentWidth = 960;
      act(() => {
        observers.forEach(({ callback }) => {
          callback([{ contentRect: { width: 960 } } as ResizeObserverEntry], {} as ResizeObserver);
        });
      });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(backdrop).toHaveAttribute('hidden');

      currentWidth = 1280;
      act(() => {
        observers.forEach(({ callback }) => {
          callback([{ contentRect: { width: 1280 } } as ResizeObserverEntry], {} as ResizeObserver);
        });
      });
      expect(toggle).toHaveAttribute('aria-expanded', 'true');

      // 宽屏主动收起 -> 缩窄 -> 窄屏手动打开抽屉 -> 拉回宽屏 -> 必须保持收起
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      currentWidth = 960;
      act(() => {
        observers.forEach(({ callback }) => {
          callback([{ contentRect: { width: 960 } } as ResizeObserverEntry], {} as ResizeObserver);
        });
      });
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(backdrop).not.toHaveAttribute('hidden');

      currentWidth = 1280;
      act(() => {
        observers.forEach(({ callback }) => {
          callback([{ contentRect: { width: 1280 } } as ResizeObserverEntry], {} as ResizeObserver);
        });
      });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(backdrop).toHaveAttribute('hidden');
    } finally {
      globalThis.ResizeObserver = OriginalRO;
      HTMLElement.prototype.getBoundingClientRect = origRect;
    }
  });
});

function getCssBlock(cssText: string, selectorPattern: RegExp) {
  const match = cssText.match(selectorPattern);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
}
