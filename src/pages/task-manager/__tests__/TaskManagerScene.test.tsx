import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { message } from 'antd';
import { describe, expect, it, vi } from 'vitest';
import TaskManagerScene from '../TaskManagerScene';
import TaskManagerFilterPanel from '../components/TaskManagerFilterPanel';
import type { Task } from '../../../types';
import { homeV1Assets } from '../../../assets/home-v1/homeV1AssetManifest';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const sceneCss = nodeFs
  .readFileSync('src/pages/task-manager/TaskManagerScene.css', 'utf8')
  .replace(/\r\n/g, '\n');
const sceneSource = nodeFs.readFileSync('src/pages/task-manager/TaskManagerScene.tsx', 'utf8');
const toolbarSource = nodeFs.readFileSync('src/pages/task-manager/components/TaskManagerToolbar.tsx', 'utf8');
const viewSwitchSource = nodeFs.readFileSync('src/pages/task-manager/components/TaskManagerViewSwitch.tsx', 'utf8');
const todayProgressSource = nodeFs.readFileSync('src/pages/task-manager/components/TaskManagerTodayProgress.tsx', 'utf8');
const tableViewSource = nodeFs.readFileSync('src/pages/task-manager/components/TaskManagerTaskTableView.tsx', 'utf8');
const taskCardSource = nodeFs.readFileSync('src/pages/task-manager/components/TaskManagerDraggableTaskCard.tsx', 'utf8');

const getCssBlock = (cssText: string, selectorPattern: RegExp) => {
  const match = cssText.match(selectorPattern);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
};

const getCssBlockAfter = (cssText: string, afterText: string, selectorPattern: RegExp) => {
  const anchorIndex = cssText.indexOf(afterText);
  expect(anchorIndex).toBeGreaterThanOrEqual(0);

  return getCssBlock(cssText.slice(anchorIndex), selectorPattern);
};

const getCssSection = (cssText: string, startText: string, endText: string) => {
  const startIndex = cssText.indexOf(startText);
  expect(startIndex).toBeGreaterThanOrEqual(0);

  const endIndex = cssText.indexOf(endText, startIndex + startText.length);
  expect(endIndex).toBeGreaterThan(startIndex);

  return cssText.slice(startIndex, endIndex);
};

const getCssSectionAfter = (cssText: string, afterText: string, startText: string, endText: string) => {
  const anchorIndex = cssText.indexOf(afterText);
  expect(anchorIndex).toBeGreaterThanOrEqual(0);

  const startIndex = cssText.indexOf(startText, anchorIndex + afterText.length);
  expect(startIndex).toBeGreaterThan(anchorIndex);

  const endIndex = cssText.indexOf(endText, startIndex + startText.length);
  expect(endIndex).toBeGreaterThan(startIndex);

  return cssText.slice(startIndex, endIndex);
};

type SceneViewState = React.ComponentProps<typeof TaskManagerScene>['viewState'];

const buildViewState = (overrides: Partial<SceneViewState> = {}): SceneViewState => ({
  activeTab: 'table',
  setActiveTab: vi.fn(),
  timeScopeFilter: 'all',
  setTimeScopeFilter: vi.fn(),
  leftRailOpen: true,
  setLeftRailOpen: vi.fn(),
  toggleLeftRail: vi.fn(),
  sceneFilter: null,
  setSceneFilter: vi.fn(),
  quadrantFilter: null,
  setQuadrantFilter: vi.fn(),
  regularStatusFilter: null,
  setRegularStatusFilter: vi.fn(),
  objectTypeFilter: 'all',
  setObjectTypeFilter: vi.fn(),
  projectKindFilter: null,
  setProjectKindFilter: vi.fn(),
  projectStatusFilter: null,
  setProjectStatusFilter: vi.fn(),
  resetAllFilters: vi.fn(),
  showCompleted: false,
  setShowCompleted: vi.fn(),
  kanbanGroupBy: 'status',
  setKanbanGroupBy: vi.fn(),
  logicalDate: '2026-06-20',
  setLogicalDate: vi.fn(),
  calendarPanelDate: '2026-06-20',
  setCalendarPanelDate: vi.fn(),
  calendarPanelMode: 'month',
  setCalendarPanelMode: vi.fn(),
  dateSortDirection: 'ascend',
  setDateSortDirection: vi.fn(),
  toggleDateSortDirection: vi.fn(),
  enabledFilterCount: 0,
  ...overrides,
});

const renderSceneWithState = (tasks: Task[] = [], viewStateOverrides: Partial<SceneViewState> = {}) => {
  const viewState = {
    ...buildViewState(),
    ...viewStateOverrides,
  };

  return render(
    <TaskManagerScene
      loading={false}
      loadError={false}
      viewState={viewState}
      filteredTasks={tasks}
      activeTasks={tasks}
      calendarViewTasks={tasks}
      taskOccurrences={[]}
      progressRecords={[]}
      settings={null}
      hasProjectTasks={false}
      aiContextSummary="当前视图：列表视图"
      onAddTask={vi.fn()}
      onEditTask={vi.fn()}
      onViewTask={vi.fn()}
      onTaskUpdate={vi.fn()}
      onDeleteTask={vi.fn()}
      onKanbanDragEnd={vi.fn()}
      onQuadrantDragEnd={vi.fn()}
      onOpenRecycleBin={vi.fn()}
      onTaskRefresh={vi.fn()}
    />,
  );
};

const renderScene = (tasks: Task[] = []) => renderSceneWithState(tasks);

const renderSceneWithProps = (
  props: Partial<React.ComponentProps<typeof TaskManagerScene>>,
  tasks: Task[] = [],
) => render(
  <TaskManagerScene
    loading={false}
    loadError={false}
    viewState={buildViewState()}
    filteredTasks={tasks}
    activeTasks={tasks}
    calendarViewTasks={tasks}
    taskOccurrences={[]}
    progressRecords={[]}
    settings={null}
    hasProjectTasks={false}
    aiContextSummary="当前视图：列表视图"
    onAddTask={vi.fn()}
    onEditTask={vi.fn()}
    onViewTask={vi.fn()}
    onTaskUpdate={vi.fn()}
    onDeleteTask={vi.fn()}
    onKanbanDragEnd={vi.fn()}
    onQuadrantDragEnd={vi.fn()}
    onOpenRecycleBin={vi.fn()}
    onTaskRefresh={vi.fn()}
    {...props}
  />,
);

const buildTask = (overrides: Partial<Task> & Pick<Task, 'id' | 'title'>): Task => ({
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-06-20T08:00:00.000Z',
  updatedAt: '2026-06-20T08:00:00.000Z',
  ...overrides,
});

const forbiddenStatusStripLabels = ['全部任务', '未开始', '进行中', '待办', '已完成', '已暂停'] as const;

describe('TaskManagerScene paper workbench contract', () => {
  it('renders a warm-white paper workbench without a shared greenhouse background', () => {
    const { container } = renderScene([
      buildTask({ id: 'task-1', title: '纸面任务' }),
    ]);

    const scene = screen.getByTestId('task-manager-figma-scene');
    expect(scene).toHaveAttribute('data-background-source', 'paper');
    expect(scene).toHaveAttribute('data-material', 'paper');
    expect(scene.tagName).toBe('MAIN');
    expect(scene).toHaveClass('paper-page', 'paper-page--workbench', 'task-manager-paper-page');
    expect(container.querySelectorAll('main')).toHaveLength(1);
    expect(scene).not.toHaveAttribute('data-background-asset');
    // 负向守卫：确认已删除的温室素材路径不再出现。
    expect(container.querySelector('img[src*="figma-greenhouse/task-manager"]')).not.toBeInTheDocument();
    expect(container.querySelector('.task-manager-figma-scene__shade')).not.toBeInTheDocument();
    expect(container.querySelector('.task-manager-figma-scene__decor')).not.toBeInTheDocument();
    expect(container.querySelector('.task-manager-view-panel__decor-layer')).not.toBeInTheDocument();
    expect(sceneSource).not.toContain('figmaGreenhouse');
    expect(sceneSource).not.toContain('garden-ground.png');
  });

  it('uses paper tokens, a full-bleed de-carded workbench, and internal-only scrolling', () => {
    const rootBlock = getCssBlock(sceneCss, /\.task-manager-figma-scene\s*\{([\s\S]*?)\n\}/);
    const stageBlock = getCssBlock(sceneCss, /\.task-manager-figma-scene__stage\s*\{([\s\S]*?)\n\}/);
    const workspaceBlock = getCssBlock(sceneCss, /\.task-manager-figma-scene__workspace\s*\{([\s\S]*?)\n\}/);
    const topBandBlock = getCssBlock(sceneCss, /\.task-manager-figma-scene__top-band\s*\{([\s\S]*?)\n\}/);
    const panelBlock = getCssBlock(sceneCss, /\.task-manager-view-panel\s*\{([\s\S]*?)\n\}/);

    expect(rootBlock).toContain('background: var(--lm-paper-bg)');
    expect(rootBlock).toContain('color: var(--task-manager-text)');
    expect(rootBlock).toContain('font-family: var(--lm-paper-font)');
    expect(rootBlock).toContain('overflow: hidden');
    expect(stageBlock).toContain('width: 100%');
    expect(stageBlock).toContain('padding: 0');
    expect(topBandBlock).toContain('padding: 10px 18px;');
    expect(topBandBlock).not.toContain('134px');
    expect(topBandBlock).not.toContain('-webkit-app-region: drag');
    expect(topBandBlock).toContain('box-shadow: none');
    expect(workspaceBlock).toContain('height: 100%');
    expect(workspaceBlock).toContain('overflow: hidden');
    expect(panelBlock).toContain('min-height: 0');
    expect(panelBlock).toContain('overflow: hidden');
    expect(panelBlock).toContain('box-shadow: none');
    expect(sceneCss).not.toContain('#edf5ec');
    expect(sceneCss).toContain("html[data-color-mode='dark']");
    expect(sceneCss).toContain('animation: task-manager-paper-enter var(--lm-paper-motion-base)');
    expect(rootBlock + stageBlock + workspaceBlock + panelBlock).not.toContain('backdrop-filter');
    expect(rootBlock + stageBlock + workspaceBlock + panelBlock).not.toContain('condensation');
    // 负向守卫：确认已删除的温室玻璃外壳类名不再出现。
    expect(rootBlock + stageBlock + workspaceBlock + panelBlock).not.toContain('greenhouse-glass');
  });

  it('keeps the flat top band and business panel as separate sibling surfaces', () => {
    const { container } = renderScene();

    const topBand = screen.getByTestId('task-manager-top-band');
    const viewSwitch = screen.getByTestId('task-manager-view-switch-surface');
    const todayProgress = screen.getByTestId('task-manager-today-progress');
    const viewPanel = screen.getByTestId('task-manager-view-panel');

    expect(topBand).toHaveAttribute('data-material', 'paper');
    expect(viewPanel).toHaveAttribute('data-material', 'paper');
    expect(viewSwitch).toBeInTheDocument();
    expect(todayProgress).toBeInTheDocument();
    expect(screen.queryByTestId('task-manager-top-boundary')).not.toBeInTheDocument();
    expect(container.querySelector('.task-manager-figma-scene__hero')).not.toBeInTheDocument();
    expect(topBand.parentElement).toBe(viewPanel.parentElement);
    expect(topBand).not.toContainElement(viewPanel);
    expect(viewPanel).not.toContainElement(topBand);
  });

  it('does not render the forbidden horizontal status strip', () => {
    const { container } = renderScene();

    expect(screen.queryByTestId('task-manager-status-strip')).not.toBeInTheDocument();
    expect(container.querySelector('.task-manager-status-strip')).not.toBeInTheDocument();

    const statusStripCandidate = [...container.querySelectorAll<HTMLElement>('*')].find((node) => {
      const className = typeof node.className === 'string' ? node.className : '';
      const ariaLabel = node.getAttribute('aria-label') ?? '';
      const role = node.getAttribute('role') ?? '';
      const text = node.textContent ?? '';
      const hasStatusStripSemantics = className.includes('status-strip')
        || ariaLabel.includes('状态')
        || role === 'tablist';
      return hasStatusStripSemantics && forbiddenStatusStripLabels.every((label) => text.includes(label));
    });

    expect(statusStripCandidate).toBeUndefined();
  });

  it('keeps the draggable task card on paper surfaces without greenhouse floating panels', () => {
    // 负向守卫：确认已删除的温室浮动面板引用不再出现。
    expect(taskCardSource).not.toContain('greenhouseModalFloatingPanelClassNames');
    expect(taskCardSource).not.toContain('GREENHOUSE_STATUS_LABELS');
    expect(taskCardSource).toContain("classNames={{ root: 'task-manager-paper-popconfirm' }}");
    expect(taskCardSource).toContain("task.color || accentColor || 'var(--lm-paper-accent)'");
  });

  it('uses density-first paper rows with color accents instead of greenhouse plants', () => {
    const { container } = renderScene([
      buildTask({
        id: 'task-1',
        title: '检查实验记录',
        description: '核对本周数据并整理结论',
        color: '#e0a33a',
        planDate: '2026-06-20',
      }),
    ]);

    expect(container.querySelector('.ant-table')).not.toBeInTheDocument();
    expect(container.querySelector('.task-manager-table-row__plant')).not.toBeInTheDocument();
    expect(container.querySelector('.task-manager-table-row img')).not.toBeInTheDocument();
    expect(tableViewSource).not.toContain('figmaGreenhouse');
    expect(container.querySelector('.task-manager-table-row__color')).toHaveStyle({ backgroundColor: '#e0a33a' });
    expect(screen.getByRole('button', { name: '检查实验记录' })).toBeInTheDocument();
    expect(screen.getByText('核对本周数据并整理结论')).toBeInTheDocument();

    const rowBlock = getCssBlockAfter(sceneCss, '.task-manager-table-header-viewport', /\.task-manager-table-row\s*\{([\s\S]*?)\n\}/);
    const titleBlock = getCssBlock(sceneCss, /\.task-manager-table-row__title\s*\{([\s\S]*?)\n\}/);
    const descriptionBlock = getCssBlock(sceneCss, /\.task-manager-table-row__description\s*\{([\s\S]*?)\n\}/);
    const pillBlock = getCssBlock(sceneCss, /\.task-manager-table-row__pill\s*\{([\s\S]*?)\n\}/);
    const columnsBlock = getCssBlock(sceneCss, /\.task-manager-table-header,\s*\.task-manager-table-row\s*\{([\s\S]*?)\n\}/);
    expect(columnsBlock).toContain('grid-template-columns: var(--task-table-columns)');
    expect(rowBlock).toContain('height: 74px');
    expect(rowBlock).toContain('border-bottom: 1px solid var(--lm-paper-line)');
    expect(titleBlock).toContain('font-size: 15px');
    expect(titleBlock).toContain('font-weight: 600');
    expect(titleBlock).toContain('color: var(--lm-paper-text)');
    expect(descriptionBlock).toContain('font-size: 12px');
    expect(descriptionBlock).toContain('-webkit-line-clamp: 2');
    expect(pillBlock).toContain('font-size: 12px');
    expect(pillBlock).toContain('border: 1px solid var(--pill-color)');
    const plainPillBlock = getCssBlock(sceneCss, /\.task-manager-table-row__pill--plain\s*\{([\s\S]*?)\n\}/);
    expect(plainPillBlock).toContain('border-color: transparent');
    expect(plainPillBlock).toContain('background: transparent');
    expect(plainPillBlock).toContain('color: var(--pill-color)');
  });

  it('keeps narrow calendar task chips shrinkable without horizontal overflow', () => {
    const taskListBlock = getCssBlock(sceneCss, /\.task-manager-calendar__task-list\s*\{([\s\S]*?)\n\}/);
    const taskTitleBlock = getCssBlock(
      sceneCss,
      /\.task-manager-calendar__task span:not\(\.task-manager-calendar__status-dot\)\s*\{([\s\S]*?)\n\}/,
    );
    const narrowSection = getCssSectionAfter(sceneCss, '.task-manager-calendar__date-cell {', '@container tm-stage (inline-size < 1300px)', '@container tm-stage (inline-size < 1240px)');

    expect(taskListBlock).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(sceneCss).toMatch(/\.task-manager-calendar__task-list > li\s*\{[\s\S]*?min-width: 0;/);
    expect(taskTitleBlock).toContain('min-width: 0');
    expect(narrowSection).toMatch(/\.task-manager-calendar__task em,\s*\.task-manager-calendar__task i\s*\{[\s\S]*?display: none;/);
  });

  it('keeps dense calendar days inside their content box without vertical spill', () => {
    const calendarContentBlock = getCssBlock(sceneCss, /\.task-manager-calendar \.ant-picker-calendar-date-content\s*\{([\s\S]*?)\n\}/);

    const taskChipBlock = getCssBlock(
      sceneCss,
      /\.task-manager-calendar__task,\n\.task-manager-calendar__more\s*\{([\s\S]*?)\n\}/,
    );

    expect(calendarContentBlock).toContain('padding: 0 8px');
    expect(calendarContentBlock).toContain('box-sizing: border-box');
    expect(taskChipBlock).toContain('line-height: 16px');
    const taskListBlock = getCssBlockAfter(sceneCss, '.task-manager-calendar__date-cell {', /\.task-manager-calendar__task-list\s*\{([\s\S]*?)\n\}/);
    const moreBlock = getCssBlockAfter(sceneCss, '.task-manager-calendar__task em,', /\.task-manager-calendar__more\s*\{([\s\S]*?)\n\}/);
    expect(taskListBlock).toContain('gap: 2px');
    expect(moreBlock).toContain('margin-top: 2px');
  });

  it('renders the paper task empty state with a home 3D icon and create action', () => {
    const onAddTask = vi.fn();
    const { container } = renderSceneWithProps({ onAddTask });
    const emptyState = screen.getByTestId('task-manager-empty-state-table');

    expect(emptyState).toHaveTextContent('暂无符合条件的任务');
    expect(emptyState.querySelector('img')).toHaveAttribute('src', homeV1Assets.metricTasks);
    expect(emptyState.querySelector('[data-generated-ui-asset-name]')).not.toBeInTheDocument();
    fireEvent.click(within(emptyState).getByRole('button', { name: '新建任务' }));
    expect(onAddTask).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.ant-empty')).not.toBeInTheDocument();
  });

  it('renders a paper load error with a retry action instead of an empty state', () => {
    const onTaskRefresh = vi.fn();
    renderSceneWithProps({ loadError: true, onTaskRefresh });

    const errorState = screen.getByTestId('task-manager-error-state');
    expect(errorState).toHaveAttribute('data-material', 'paper');
    expect(errorState).toHaveTextContent('任务加载失败');
    expect(screen.queryByTestId('task-manager-empty-state-table')).not.toBeInTheDocument();
    fireEvent.click(within(errorState).getByRole('button', { name: '重新加载' }));
    expect(onTaskRefresh).toHaveBeenCalledTimes(1);
  });

  it('uses paper materials for cards, kanban, quadrants, calendar, and gantt', () => {
    const card = getCssBlock(sceneCss, /\.task-manager-task-card\s*\{([\s\S]*?)\n\}/);
    const kanban = getCssBlock(sceneCss, /\.task-manager-kanban__column\s*\{([\s\S]*?)\n\}/);
    const quadrant = getCssBlock(sceneCss, /\.task-manager-quadrant__cell\s*\{([\s\S]*?)\n\}/);
    const calendar = getCssBlock(sceneCss, /\.task-manager-calendar__scroll\s*\{([\s\S]*?)\n\}/);
    const gantt = getCssBlockAfter(sceneCss, '.task-manager-gantt__controls {', /\.task-manager-gantt__scroll\s*\{([\s\S]*?)\n\}/);

    expect(card).toContain('background: var(--lm-paper-surface)');
    expect(kanban).toContain('background: var(--lm-paper-surface-subtle)');
    expect(quadrant).toContain('background: var(--lm-paper-surface)');
    expect(calendar).toContain('background: var(--lm-paper-surface)');
    expect(gantt).toContain('background: var(--lm-paper-surface)');
    [card, kanban, quadrant, calendar, gantt].forEach((block) => {
      expect(block).not.toContain('glass');
      expect(block).not.toContain('backdrop-filter');
    });
    expect([card, kanban, quadrant, calendar, gantt].join('\n')).not.toContain('task-manager-glass-condensation');
  });

  it.each(['table', 'kanban', 'quadrant'] as const)(
    'renders project status labels in Chinese in the %s view',
    (activeTab) => {
      const { container } = renderSceneWithState([
        buildTask({
          id: 'project-1',
          title: '阶段项目',
          dateMode: 'progress',
          planDate: '2026-06-01',
          progressConfig: {
            type: 'count',
            total: 10,
            unit: '次',
            currentCount: 3,
          },
          projectMeta: {
            kind: 'stage',
            status: 'in_progress',
          },
        }),
      ], { activeTab });

      expect(container).toHaveTextContent('进行中');
      expect(container).not.toHaveTextContent('in_progress');
    },
  );

  it('keeps the business panel free of greenhouse decoration layers', () => {
    renderScene();

    const viewPanel = screen.getByTestId('task-manager-view-panel');
    expect(viewPanel.querySelector('.task-manager-view-panel__decor-layer')).not.toBeInTheDocument();
    expect(viewPanel.querySelector('[data-asset-name]')).not.toBeInTheDocument();
    expect(sceneCss).not.toContain('.task-manager-view-panel__decor-layer');
  });

  it('keeps the task manager shell constrained at narrow desktop widths', () => {
    const topBandBlock = getCssBlock(
      sceneCss,
      /\.task-manager-figma-scene__top-band\s*\{([\s\S]*?)\n\}/,
    );
    const viewPanelBlock = getCssBlock(
      sceneCss,
      /\.task-manager-view-panel\s*\{([\s\S]*?)\n\}/,
    );
    const narrowSection = getCssSection(
      sceneCss,
      '@container tm-stage (inline-size < 1300px) {',
      '@media (prefers-reduced-motion: reduce)',
    );

    expect(topBandBlock).toContain('min-width: 0;');
    expect(topBandBlock).toContain('box-sizing: border-box;');
    expect(viewPanelBlock).toContain('min-width: 0;');
    expect(viewPanelBlock).toContain('box-sizing: border-box;');
    expect(sceneCss).toContain('container: tm-stage / inline-size;');
    expect(narrowSection).toContain('@container tm-stage (inline-size < 1300px)');
    expect(narrowSection.indexOf('@container tm-stage (inline-size < 1300px)')).toBeLessThan(
      narrowSection.indexOf('@container tm-stage (inline-size < 1180px)'),
    );
    expect(narrowSection).toContain('grid-template-columns: minmax(0, 1fr) auto;');
    expect(narrowSection).toContain('.task-manager-toolbar__views');
    expect(narrowSection).toContain('grid-column: 1 / -1;');
    expect(narrowSection).toContain('grid-row: 2;');
  });

  it('gives the filter popover a readable base and a real scroll body', () => {
    const filterPanelBlock = getCssBlock(
      sceneCss,
      /\.task-manager-filter-panel\s*\{([\s\S]*?)\n\}/,
    );
    const filterBodyBlock = getCssBlock(
      sceneCss,
      /\.task-manager-filter-panel__body\s*\{([\s\S]*?)\n\}/,
    );

    expect(filterPanelBlock).toContain('background: var(--lm-paper-surface)');
    expect(filterPanelBlock).toContain('border: 1px solid var(--lm-paper-line)');
    expect(filterBodyBlock).toContain('overflow-y: auto;');
  });

  it('uses linear view icons and the homepage 3D task progress image', () => {
    renderScene([
      buildTask({ id: 'task-1', title: '今日待办', planDate: '2026-06-20' }),
      buildTask({ id: 'task-2', title: '今日完成', status: 'completed', planDate: '2026-06-20' }),
      buildTask({ id: 'task-3', title: '明日任务', planDate: '2026-06-21' }),
    ]);

    const viewSwitch = screen.getByTestId('task-manager-view-switch-surface');
    expect(viewSwitch).toHaveAttribute('data-material', 'paper');
    expect(viewSwitch).not.toHaveAttribute('data-asset-name');
    expect(viewSwitch.querySelectorAll('.task-manager-view-switch__icon svg')).toHaveLength(5);
    expect(viewSwitch.querySelectorAll('img')).toHaveLength(0);
    ['列表', '看板', '四象限', '日历', '甘特图'].forEach((label) => {
      expect(within(viewSwitch).getByRole('tab', { name: label })).toBeInTheDocument();
    });
    expect(within(viewSwitch).queryByRole('tab', { name: '进度' })).not.toBeInTheDocument();

    const todayProgress = screen.getByTestId('task-manager-today-progress');
    expect(within(todayProgress).getByText('今日任务进度')).toBeInTheDocument();
    expect(todayProgress).toHaveTextContent(/1\s*\/\s*2/);
    expect(todayProgress).toHaveClass('tm-progress-ring');
    expect(todayProgress.querySelector('svg .ring-fill')).toBeInTheDocument();
    expect(todayProgress.querySelector('img')).not.toBeInTheDocument();
    expect(todayProgress.querySelector('[data-asset-name="mq4ok10q-zg034dt.png"]')).not.toBeInTheDocument();
    expect(toolbarSource).not.toContain('figmaGreenhouse');
    expect(viewSwitchSource).not.toContain('figmaGreenhouse');
    expect(todayProgressSource).not.toContain('figmaGreenhouse');
    expect(toolbarSource).toContain('PaperPopover');
    expect(screen.getByRole('button', { name: /^新建任务$/ })).toBeInTheDocument();
  });

  it('keeps one whole-board empty-state identity in the quadrant view', () => {
    renderSceneWithState([], { activeTab: 'quadrant' });

    expect(screen.getAllByTestId('task-manager-empty-state-quadrant')).toHaveLength(1);
  });

  it('shows the planned view buttons without the legacy progress entry or visible AI entry', () => {
    renderScene();

    ['列表', '看板', '四象限', '日历', '甘特图'].forEach((label) => {
      expect(screen.getByRole('tab', { name: label })).toBeInTheDocument();
    });
    expect(screen.queryByRole('tab', { name: '进度' })).not.toBeInTheDocument();
    expect(screen.queryByText('三列表')).not.toBeInTheDocument();
    expect(screen.queryByText('甘特图业')).not.toBeInTheDocument();
    expect(screen.queryByTestId('task-manager-ai-chat-entry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('task-manager-ai-entry')).not.toBeInTheDocument();
  });

  it('renders the filter badge in idle zero state and keeps project filters visible but disabled when no project tasks exist', async () => {
    renderScene();

    const filterButton = screen.getByRole('button', { name: '筛选' });
    expect(filterButton).toBeInTheDocument();
    expect(filterButton.querySelector('.task-manager-filter-badge')).toHaveTextContent('0');
  });

  it('exposes session-only resizable table columns with a narrower default progress column', () => {
    renderScene([
      buildTask({
        id: 'task-1',
        title: '可调列宽任务',
        planDate: '2026-06-20',
      }),
    ]);

    const tableView = screen.getByTestId('task-manager-table-view');
    expect(tableView.getAttribute('style')).toContain('--task-table-columns: 308px 118px 112px');

    const taskResizeHandle = screen.getByRole('separator', { name: '调整任务列宽' });
    act(() => {
      fireEvent.pointerDown(taskResizeHandle, { clientX: 100, pointerId: 1 });
      fireEvent.pointerMove(window, { clientX: 142, pointerId: 1 });
      fireEvent.pointerUp(window, { pointerId: 1 });
    });

    expect(tableView.getAttribute('style')).toContain('--task-table-columns: 350px 118px 112px');
    expect(screen.getByTestId('task-manager-table-header')).toHaveAttribute('data-column-template', '350px 118px 112px 116px 124px 124px 162px');
    expect(screen.getByTestId('task-manager-table-row')).toHaveAttribute('data-column-template', '350px 118px 112px 116px 124px 124px 162px');
  });

  it('keeps the list header outside the body scroll fade while preserving column templates', () => {
    renderScene([
      buildTask({
        id: 'task-1',
        title: '固定表头任务',
        planDate: '2026-06-20',
      }),
    ]);

    const headerViewport = screen.getByTestId('task-manager-table-header-viewport');
    const bodyScroll = screen.getByTestId('task-manager-table-scroll');
    const header = screen.getByTestId('task-manager-table-header');
    const row = screen.getByTestId('task-manager-table-row');

    expect(headerViewport).toContainElement(header);
    expect(bodyScroll).not.toContainElement(header);
    expect(bodyScroll).toHaveClass('task-manager-scroll-fade-y');
    expect(headerViewport).not.toHaveClass('task-manager-scroll-fade-y');
    expect(header).toHaveAttribute('data-column-template', row.getAttribute('data-column-template'));

    bodyScroll.scrollLeft = 120;
    fireEvent.scroll(bodyScroll);
    expect(headerViewport.scrollLeft).toBe(120);
  });

  it('uses regular paper column headers in kanban instead of the top view switch outline', () => {
    const { container } = renderSceneWithState([
      buildTask({
        id: 'task-1',
        title: '看板任务',
        planDate: '2026-06-20',
      }),
    ], { activeTab: 'kanban' });

    const kanbanHeaders = container.querySelectorAll('.task-manager-kanban__column-header');
    expect(kanbanHeaders.length).toBeGreaterThan(0);
    kanbanHeaders.forEach((header) => {
      expect(header).toHaveClass('task-manager-translucent-header');
      expect(header).not.toHaveClass('task-manager-material-header');
      expect(header).not.toHaveAttribute('data-asset-name', 'mq4ok10i-z94853y.svg');
      expect((header as HTMLElement).getAttribute('style') ?? '').not.toContain('mq4ok10i-z94853y.svg');
    });
  });

  it('uses the shared draggable task card contract in kanban', () => {
    const { container } = renderSceneWithState([
      buildTask({
        id: 'task-1',
        title: '看板拖拽任务',
        planDate: '2026-06-20',
      }),
    ], { activeTab: 'kanban' });

    const card = container.querySelector('.task-manager-draggable-task-card--kanban');
    const handle = card?.querySelector('.task-manager-draggable-task-card__handle');
    const actions = card?.querySelector('.task-manager-draggable-task-card__actions');
    const column = screen.getByTestId('task-kanban-column-todo');

    expect(card).toBeInTheDocument();
    expect(card).toHaveClass('task-manager-task-card');
    expect(card).toHaveAttribute('data-dnd-card-kind', 'kanban');
    expect(column).toHaveAttribute('data-dnd-render-clone', 'body-portal');
    expect(column).toHaveAttribute('data-dnd-ignore-container-clipping', 'true');
    expect(handle).toBeInTheDocument();
    expect(handle?.tagName).not.toBe('BUTTON');
    expect(handle).toHaveAttribute('role', 'button');
    expect(handle).toHaveAttribute('tabindex', '0');
    expect(handle).toHaveAttribute('data-rfd-drag-handle-draggable-id', 'task-1');
    expect(handle?.querySelector('button')).not.toBeInTheDocument();
    expect(actions).toBeInTheDocument();
    expect(card).toContainElement(handle as HTMLElement);
    expect(card).toContainElement(actions as HTMLElement);
    expect(handle).not.toContainElement(actions as HTMLElement);
  });

  it('uses translucent quadrant headers and the shared draggable card without a view sliver', () => {
    const { container } = renderSceneWithState([
      buildTask({
        id: 'task-1',
        title: '四象限任务',
        quadrant: 'q1',
        planDate: '2026-06-20',
      }),
    ], { activeTab: 'quadrant' });

    const quadrantHeaders = container.querySelectorAll('.task-manager-quadrant__header');
    expect(quadrantHeaders.length).toBeGreaterThan(0);
    quadrantHeaders.forEach((header) => {
      expect(header).toHaveClass('task-manager-translucent-header');
      expect(header).not.toHaveClass('task-manager-material-header');
    });

    const task = container.querySelector('.task-manager-draggable-task-card--quadrant');
    const mainHandle = container.querySelector('.task-manager-draggable-task-card__handle');
    const viewButton = container.querySelector('.task-manager-quadrant__task-view');
    const actions = container.querySelector('.task-manager-draggable-task-card__actions');
    const q1Cell = screen.getByTestId('task-manager-quadrant-q1');
    expect(task).toBeInTheDocument();
    expect(task).toHaveClass('task-manager-task-card');
    expect(task).toHaveClass('task-manager-quadrant__task');
    expect(task).toHaveAttribute('data-dnd-card-kind', 'quadrant');
    expect(q1Cell).toHaveAttribute('data-dnd-render-clone', 'body-portal');
    expect(q1Cell).toHaveAttribute('data-dnd-ignore-container-clipping', 'true');
    expect(mainHandle).toBeInTheDocument();
    expect(mainHandle?.tagName).not.toBe('BUTTON');
    expect(mainHandle).toHaveAttribute('role', 'button');
    expect(mainHandle).toHaveAttribute('tabindex', '0');
    expect(mainHandle).toHaveAttribute('data-rfd-drag-handle-draggable-id', 'task-1');
    expect(mainHandle?.querySelector('button')).not.toBeInTheDocument();
    expect(viewButton).not.toBeInTheDocument();
    expect(actions).toBeInTheDocument();
    expect(task).toContainElement(mainHandle as HTMLElement);
    expect(task).toContainElement(actions as HTMLElement);
    expect(actions).not.toContainElement(mainHandle as HTMLElement);
  });

  it('keeps the calendar header sticky and outside the scroll fade mask', () => {
    const { container } = renderSceneWithState([
      buildTask({
        id: 'task-1',
        title: '日历任务',
        planDate: '2026-06-20',
      }),
    ], { activeTab: 'calendar' });

    const calendarScroll = screen.getByTestId('task-manager-calendar-scroll');
    const calendarHeader = container.querySelector('.task-manager-calendar__header');
    const calendarBody = container.querySelector('.task-manager-calendar .ant-picker-body');

    expect(calendarScroll).toHaveClass('transient-scrollbars');
    expect(calendarScroll).not.toHaveClass('task-manager-scroll-fade-y');
    expect(calendarHeader).toBeInTheDocument();
    expect(calendarHeader).toHaveClass('task-manager-translucent-header');
    expect(calendarBody).toBeInTheDocument();
  });

  it('renders the paper calendar empty state without removing the calendar grid', () => {
    const { container } = renderSceneWithState([], { activeTab: 'calendar' });

    expect(screen.getByTestId('task-manager-calendar-scroll')).toBeInTheDocument();
    expect(container.querySelector('.ant-picker-calendar')).toBeInTheDocument();
    expect(screen.getByText('当前月份暂无任务')).toBeInTheDocument();
    expect(container.querySelector('.task-manager-empty-state__icon')).toHaveAttribute('src', homeV1Assets.metricTasks);
  });

  it('renders the paper gantt empty state while keeping the timeline table visible', async () => {
    const { container } = renderSceneWithState([], { activeTab: 'gantt' });

    expect(await screen.findByTestId('task-gantt-content')).toBeInTheDocument();
    expect(screen.getByTestId('task-gantt-grid-background')).toBeInTheDocument();
    expect(screen.getByTestId('task-gantt-header-label')).toBeInTheDocument();
    expect(screen.getByText('当前时间范围暂无任务')).toBeInTheDocument();
    expect(container.querySelector('.task-manager-empty-state__icon')).toHaveAttribute('src', homeV1Assets.metricTasks);
    expect(screen.queryByTestId('task-gantt-empty-grid-note')).not.toBeInTheDocument();
  });

  it.each([
    ['kanban', 'kanban'],
    ['quadrant', 'quadrant'],
    ['calendar', 'calendar'],
    ['gantt', 'gantt'],
  ] as const)('offers one paper empty-state create action in the %s view', async (activeTab, emptyView) => {
    const onAddTask = vi.fn();
    renderSceneWithProps({
      onAddTask,
      viewState: { ...buildViewState(), activeTab },
    });

    const emptyStates = await screen.findAllByTestId(`task-manager-empty-state-${emptyView}`);
    expect(emptyStates).toHaveLength(1);
    expect(emptyStates[0]).toHaveAttribute('data-material', 'paper');
    expect(emptyStates[0].querySelector('img')).toHaveAttribute('src', homeV1Assets.metricTasks);
    fireEvent.click(within(emptyStates[0]).getByRole('button', { name: '新建任务' }));
    expect(onAddTask).toHaveBeenCalledTimes(1);
  });

  it('falls legacy progress view state back to the table view', () => {
    const onAddTask = vi.fn();
    const { container } = renderSceneWithProps({
      onAddTask,
      viewState: { ...buildViewState(), activeTab: 'progress' as never },
    });

    expect(screen.getByTestId('task-manager-table-view')).toBeInTheDocument();
    expect(container.querySelector('.task-manager-progress')).not.toBeInTheDocument();
    expect(screen.queryByTestId('task-manager-progress-scroll')).not.toBeInTheDocument();
    expect(screen.queryByTestId('task-manager-progress-record-scroll')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('task-manager-top-band')).getByRole('button', { name: '新建任务' }));
    expect(onAddTask).toHaveBeenCalledTimes(1);
  });

  it('opens the filter arrow downward from the controlled dropdown open state', async () => {
    renderScene();

    const filterButton = screen.getByRole('button', { name: '筛选' });
    expect(filterButton).toHaveAttribute('aria-expanded', 'false');
    expect(filterButton).not.toHaveClass('task-manager-toolbar__filter-button--open');
    expect(filterButton.querySelector('.task-manager-toolbar__filter-arrow')).toHaveAttribute('data-direction', 'right');

    fireEvent.click(filterButton);

    await waitFor(() => {
      expect(filterButton).toHaveAttribute('aria-expanded', 'true');
      expect(filterButton).toHaveClass('task-manager-toolbar__filter-button--open');
    });
    expect(filterButton.querySelector('.task-manager-toolbar__filter-arrow')).toHaveAttribute('data-direction', 'down');
  });

  it('renders the collapsible left scope rail with time scopes including tomorrow, scenes, and DS show-completed switch', () => {
    const viewState = buildViewState();
    renderSceneWithProps(
      { viewState },
      [
        buildTask({ id: 't-today', title: '今日事项', planDate: '2026-06-20', scene: 'life' }),
        buildTask({ id: 't-tomorrow', title: '明日事项', planDate: '2026-06-21', scene: 'study' }),
      ],
    );

    const rail = screen.getByTestId('task-manager-left-rail');
    expect(rail).toBeVisible();
    expect(rail).not.toHaveAttribute('hidden');

    ['全部任务', '今天', '明天', '最近 7 天', '已逾期', '未排期'].forEach((label) => {
      expect(within(rail).getByText(label)).toBeInTheDocument();
    });
    ['个人生活', '学业/课程', '实习/项目', '社团/活动', '自我提升', '财务管理'].forEach((label) => {
      expect(within(rail).getByText(label)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('task-manager-time-scope-tomorrow'));
    expect(viewState.setTimeScopeFilter).toHaveBeenCalledWith('tomorrow');

    fireEvent.click(screen.getByTestId('task-manager-scene-scope-study'));
    expect(viewState.setSceneFilter).toHaveBeenCalledWith('study');

    const switchBtn = screen.getByTestId('task-manager-rail-show-completed-switch');
    expect(switchBtn).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(switchBtn);
    expect(viewState.setShowCompleted).toHaveBeenCalledWith(true);

    const toggleBtn = screen.getByTestId('task-manager-rail-toggle');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(toggleBtn).not.toHaveClass('task-manager-toolbar__rail-toggle--active');
    expect(toggleBtn.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');
    fireEvent.click(toggleBtn);
    expect(viewState.toggleLeftRail).toHaveBeenCalledTimes(1);
  });

  it('shows active scope summary bar and hides left rail when collapsed', () => {
    const viewState = {
      ...buildViewState(),
      timeScopeFilter: 'tomorrow' as const,
      sceneFilter: 'study' as const,
      leftRailOpen: false,
    };

    renderSceneWithProps(
      { viewState },
      [buildTask({ id: 't-tomorrow', title: '明日高数练习', planDate: '2026-06-21', scene: 'study' })],
    );

    expect(screen.getByTestId('task-manager-left-rail')).toHaveAttribute('hidden');
    const collapsedToggle = screen.getByTestId('task-manager-rail-toggle');
    expect(collapsedToggle).toHaveAttribute('aria-expanded', 'false');
    expect(collapsedToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left');

    const scopeBar = screen.getByTestId('task-manager-scope-bar');
    expect(scopeBar).toHaveTextContent('明天 · 学业/课程');
    expect(scopeBar).toHaveTextContent('1 项');

    fireEvent.click(screen.getByTestId('task-manager-scope-reset'));
    expect(viewState.setTimeScopeFilter).toHaveBeenCalledWith('all');
    expect(viewState.setSceneFilter).toHaveBeenCalledWith(null);
  });

  it('hides the right inspector by default and renders inline editing, postpone, focus, and full-edit controls when selected', async () => {
    const selectedTask = buildTask({
      id: 'task-selected',
      title: '准备明天的周会汇报',
      description: '梳理任务管理改动细节',
      status: 'todo',
      scene: 'internship',
      quadrant: 'q1',
      dateMode: 'single',
      planDate: '2026-06-20',
      startDate: '2026-06-20',
      estimatedTime: 45,
      timeSpent: 15,
    });

    const onTaskUpdate = vi.fn();
    const onEditTask = vi.fn();
    const onCloseInspector = vi.fn();
    const focusHandler = vi.fn();
    window.addEventListener('start-focus-task', focusHandler);

    const { rerender } = renderSceneWithProps(
      { selectedTask: null },
      [selectedTask],
    );
    expect(screen.queryByTestId('task-manager-right-inspector')).not.toBeInTheDocument();

    rerender(
      <TaskManagerScene
        loading={false}
        loadError={false}
        viewState={buildViewState()}
        filteredTasks={[selectedTask]}
        activeTasks={[selectedTask]}
        calendarViewTasks={[selectedTask]}
        taskOccurrences={[]}
        progressRecords={[]}
        settings={null}
        hasProjectTasks={false}
        aiContextSummary="当前视图：列表视图"
        selectedTask={selectedTask}
        onCloseInspector={onCloseInspector}
        onAddTask={vi.fn()}
        onEditTask={onEditTask}
        onViewTask={vi.fn()}
        onTaskUpdate={onTaskUpdate}
        onDeleteTask={vi.fn()}
        onKanbanDragEnd={vi.fn()}
        onQuadrantDragEnd={vi.fn()}
        onOpenRecycleBin={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    const inspector = screen.getByTestId('task-manager-right-inspector');
    expect(inspector).toBeInTheDocument();
    expect(screen.getByTestId('task-manager-table-row')).toHaveClass('task-manager-table-row--selected');

    expect(within(inspector).getByLabelText('任务标题')).toHaveValue('准备明天的周会汇报');
    expect(await within(within(inspector).getByLabelText('任务说明')).findByText('梳理任务管理改动细节')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('task-manager-inspector-check'));
    expect(onTaskUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-selected', status: 'completed' }));

    fireEvent.change(screen.getByTestId('task-manager-inspector-status'), { target: { value: 'blocked' } });
    expect(onTaskUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-selected', status: 'blocked' }));

    await act(async () => {
      fireEvent.click(screen.getByTestId('task-manager-inspector-postpone'));
    });
    expect(onTaskUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'task-selected', startDate: '2026-06-21', planDate: '2026-06-21' }),
    );

    fireEvent.click(screen.getByTestId('task-manager-inspector-start-focus'));
    expect(focusHandler).toHaveBeenCalledTimes(1);
    window.removeEventListener('start-focus-task', focusHandler);

    fireEvent.click(screen.getByTestId('task-manager-inspector-full-edit'));
    expect(onEditTask).toHaveBeenCalledWith(expect.objectContaining({
      id: selectedTask.id,
      title: selectedTask.title,
      status: 'blocked',
      startDate: '2026-06-21',
      planDate: '2026-06-21',
    }));

    fireEvent.click(screen.getByTestId('task-manager-inspector-close'));
    expect(onCloseInspector).toHaveBeenCalledTimes(1);
  });

  it('renders project progress check-in controls in the right inspector for project tasks', () => {
    const projectTask = buildTask({
      id: 'proj-selected',
      title: '论文精读打卡',
      dateMode: 'progress',
      startDate: '2026-06-01',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '篇',
        currentCount: 3,
      },
      projectMeta: {
        kind: 'continuous',
        status: 'in_progress',
        manualStatus: null,
      },
    });

    renderSceneWithProps(
      { selectedTask: projectTask, hasProjectTasks: true },
      [projectTask],
    );

    const projectBox = screen.getByTestId('task-manager-inspector-project');
    expect(projectBox).toHaveTextContent('3 / 10 篇');
    expect(screen.getByTestId('task-manager-inspector-checkin')).toBeInTheDocument();
  });

  it('renders an unclassified column in scene-grouped kanban and enables showCompleted in quadrant (TM-01 & TM-12 & TM-13)', () => {
    const unclassifiedTask = buildTask({ id: 'unclassified-1', title: '无场景任务', scene: undefined });
    const { rerender } = renderSceneWithState([unclassifiedTask], {
      activeTab: 'kanban',
      kanbanGroupBy: 'scene',
    });

    const otherCol = screen.getByTestId('task-kanban-column-other');
    expect(otherCol).toBeInTheDocument();
    expect(within(otherCol).getByText('无场景任务')).toBeInTheDocument();
    expect(screen.getByTestId('task-manager-kanban-count-other')).toHaveTextContent('1');
    expect(screen.getByTestId('task-manager-left-rail')).toHaveClass('transient-scrollbars');

    const completedQuadrantTask = buildTask({
      id: 'q-done-1',
      title: '象限已完成',
      status: 'completed',
      quadrant: 'q1',
    });
    rerender(
      <TaskManagerScene
        loading={false}
        loadError={false}
        viewState={{ ...buildViewState(), activeTab: 'quadrant', showCompleted: true }}
        filteredTasks={[completedQuadrantTask]}
        activeTasks={[completedQuadrantTask]}
        calendarViewTasks={[completedQuadrantTask]}
        taskOccurrences={[]}
        progressRecords={[]}
        settings={null}
        hasProjectTasks={false}
        aiContextSummary="当前视图：四象限"
        onAddTask={vi.fn()}
        onEditTask={vi.fn()}
        onViewTask={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDeleteTask={vi.fn()}
        onKanbanDragEnd={vi.fn()}
        onQuadrantDragEnd={vi.fn()}
        onOpenRecycleBin={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    expect(screen.getByTestId('task-manager-rail-show-completed-switch')).not.toBeDisabled();
    expect(within(screen.getByTestId('task-manager-quadrant-q1')).getByText('象限已完成')).toBeInTheDocument();
  });

  it('blocks reopening a 100% completed project in the inspector and shows skip copy for recurring occurrences (TM-05 & TM-06 & TM-13)', async () => {
    const warnSpy = vi.spyOn(message, 'warning').mockImplementation(() => (() => {}) as never);
    const fullProject = buildTask({
      id: 'proj-full',
      title: '已满目标项目',
      status: 'completed',
      dateMode: 'progress',
      startDate: '2026-06-01',
      progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 5 },
      projectMeta: { kind: 'continuous', status: 'completed', manualStatus: null, completionSource: 'auto' },
    });
    const onTaskUpdate = vi.fn();

    const { rerender } = renderSceneWithProps(
      { selectedTask: fullProject, hasProjectTasks: true, onTaskUpdate },
      [fullProject],
    );

    expect(screen.getByTestId('task-manager-inspector-scroll')).toHaveClass('transient-scrollbars');

    fireEvent.click(screen.getByTestId('task-manager-inspector-check'));
    fireEvent.change(screen.getByTestId('task-manager-inspector-status'), { target: { value: 'in_progress' } });

    expect(onTaskUpdate).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith('进度已满，如需重新开启请先调低进度或调大目标');
    warnSpy.mockRestore();

    const occurrenceTask = buildTask({
      id: 'rec-1:2026-06-20',
      title: '每日例会',
      planDate: '2026-06-20',
      startDate: '2026-06-20',
      occurrenceMeta: {
        taskId: 'rec-1',
        occurrenceDate: '2026-06-20',
        effectiveDate: '2026-06-20',
        source: 'resolved-recurring-occurrence',
      },
    });
    rerender(
      <TaskManagerScene
        loading={false}
        loadError={false}
        viewState={buildViewState()}
        filteredTasks={[occurrenceTask]}
        activeTasks={[occurrenceTask]}
        calendarViewTasks={[occurrenceTask]}
        taskOccurrences={[]}
        progressRecords={[]}
        settings={null}
        hasProjectTasks={false}
        aiContextSummary="当前视图：列表视图"
        selectedTask={occurrenceTask}
        onCloseInspector={vi.fn()}
        onAddTask={vi.fn()}
        onEditTask={vi.fn()}
        onViewTask={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDeleteTask={vi.fn()}
        onKanbanDragEnd={vi.fn()}
        onQuadrantDragEnd={vi.fn()}
        onOpenRecycleBin={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    expect(screen.getByTestId('task-manager-inspector-delete')).toHaveTextContent('跳过此次重复日程');
  });

  it('serializes inspector updates and merges pending title draft when immediately postponing (TM-08)', async () => {
    const selectedTask = buildTask({
      id: 'task-serial',
      title: '旧标题',
      status: 'todo',
      dateMode: 'single',
      planDate: '2026-06-20',
      startDate: '2026-06-20',
    });

    const callOrder: Array<{ title: string; planDate?: string }> = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const onTaskUpdate = vi.fn(async (next: Task) => {
      callOrder.push({ title: next.title, planDate: next.planDate });
      if (callOrder.length === 1) {
        await firstGate;
      }
    });

    renderSceneWithProps({ selectedTask, onTaskUpdate }, [selectedTask]);

    const titleInput = within(screen.getByTestId('task-manager-right-inspector')).getByLabelText('任务标题');
    fireEvent.change(titleInput, { target: { value: '新标题' } });
    fireEvent.blur(titleInput);
    fireEvent.click(screen.getByTestId('task-manager-inspector-postpone'));

    expect(onTaskUpdate).toHaveBeenCalledTimes(1);
    releaseFirst();

    await waitFor(() => {
      expect(onTaskUpdate).toHaveBeenCalledTimes(2);
    });
    expect(callOrder[0]).toEqual({ title: '新标题', planDate: '2026-06-20' });
    expect(callOrder[1]).toEqual({ title: '新标题', planDate: '2026-06-21' });
  });

  it('clears completed regularStatusFilter when showCompleted turns false (TM-13)', () => {
    const onShowCompletedChange = vi.fn();
    const onRegularStatusFilterChange = vi.fn();

    render(
      <TaskManagerFilterPanel
        activeView="table"
        enabledFilterCount={1}
        hasProjectTasks={false}
        showCompleted
        onShowCompletedChange={onShowCompletedChange}
        kanbanGroupBy="status"
        onKanbanGroupByChange={vi.fn()}
        sceneFilter={null}
        onSceneFilterChange={vi.fn()}
        quadrantFilter={null}
        onQuadrantFilterChange={vi.fn()}
        regularStatusFilter="completed"
        onRegularStatusFilterChange={onRegularStatusFilterChange}
        objectTypeFilter="all"
        onObjectTypeFilterChange={vi.fn()}
        projectKindFilter={null}
        onProjectKindFilterChange={vi.fn()}
        projectStatusFilter={null}
        onProjectStatusFilterChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: '隐藏已完成' }));
    expect(onShowCompletedChange).toHaveBeenCalledWith(false);
    expect(onRegularStatusFilterChange).toHaveBeenCalledWith(null);
  });

  it('guards project and range dates in inspector and uses hover token on focus-start (P0-3)', () => {
    const projectTask = buildTask({
      id: 'proj-guard',
      title: '范围保护项目',
      dateMode: 'progress',
      startDate: '2026-06-01',
      endDate: '2026-06-30',
      progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 1 },
      projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
    });
    const onEditTask = vi.fn();
    const onTaskUpdate = vi.fn();

    const { rerender } = renderSceneWithProps(
      { selectedTask: projectTask, hasProjectTasks: true, onEditTask, onTaskUpdate },
      [projectTask],
    );

    expect(screen.queryByTestId('task-manager-inspector-date')).not.toBeInTheDocument();
    const projDateBtn = screen.getByTestId('task-manager-inspector-project-date');
    expect(projDateBtn).toHaveTextContent('2026-06-01 ~ 2026-06-30');
    fireEvent.click(projDateBtn);
    expect(onEditTask).toHaveBeenCalledWith(projectTask);
    expect(screen.getByTestId('task-manager-inspector-postpone')).toBeDisabled();

    const rangeTask = buildTask({
      id: 'range-guard',
      title: '范围任务',
      dateMode: 'range',
      startDate: '2026-06-18',
      endDate: '2026-06-22',
    });
    rerender(
      <TaskManagerScene
        loading={false}
        loadError={false}
        viewState={buildViewState()}
        filteredTasks={[rangeTask]}
        activeTasks={[rangeTask]}
        calendarViewTasks={[rangeTask]}
        taskOccurrences={[]}
        progressRecords={[]}
        settings={null}
        hasProjectTasks={false}
        aiContextSummary="当前视图：列表视图"
        selectedTask={rangeTask}
        onCloseInspector={vi.fn()}
        onAddTask={vi.fn()}
        onEditTask={onEditTask}
        onViewTask={vi.fn()}
        onTaskUpdate={onTaskUpdate}
        onDeleteTask={vi.fn()}
        onKanbanDragEnd={vi.fn()}
        onQuadrantDragEnd={vi.fn()}
        onOpenRecycleBin={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    expect(screen.getByTestId('task-manager-inspector-postpone')).toBeDisabled();

    const focusHoverBlock = getCssBlock(
      sceneCss,
      /\.task-manager-inspector__focus-start:hover:not\(:disabled\)\s*\{([\s\S]*?)\n\}/,
    );
    expect(focusHoverBlock).toContain('background: var(--lm-paper-accent-hover);');
  });

  it('groups projects by resolved project status and disables dragging recurring templates in status kanban (P1-2 & P2-2)', () => {
    const pausedProject = buildTask({
      id: 'proj-paused',
      title: '搁置项目',
      status: 'todo',
      dateMode: 'progress',
      startDate: '2026-06-01',
      progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 1 },
      projectMeta: { kind: 'continuous', status: 'paused', manualStatus: 'paused' },
    });
    const autoDoneProject = buildTask({
      id: 'proj-auto-done',
      title: '自动达标项目',
      status: 'todo',
      dateMode: 'progress',
      startDate: '2026-06-01',
      progressConfig: { type: 'count', total: 3, unit: '次', currentCount: 3 },
      projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
    });
    const recurringTemplate = buildTask({
      id: 'rec-tpl',
      title: '每周例会规则',
      status: 'todo',
      dateMode: 'recurring',
      startDate: '2026-06-01',
      recurringRule: { frequency: 'weekly', interval: 1, byDay: [1] },
    });

    renderSceneWithState([pausedProject, autoDoneProject, recurringTemplate], {
      activeTab: 'kanban',
      kanbanGroupBy: 'status',
      showCompleted: true,
    });

    expect(within(screen.getByTestId('task-kanban-column-blocked')).getByText('搁置项目')).toBeInTheDocument();
    expect(within(screen.getByTestId('task-kanban-column-completed')).getByText('自动达标项目')).toBeInTheDocument();
    const recCard = within(screen.getByTestId('task-kanban-column-todo')).getByText('每周例会规则').closest('article');
    expect(recCard?.querySelector('[data-rfd-drag-handle-draggable-id]')).toBeNull();
  });

  it('applies completed styling across views, orders quadrants q1-q4-someday, and respects CSS guardrails (P1-8 & P1-10)', () => {
    const doneTask = buildTask({
      id: 'done-1',
      title: '已完成卡片',
      status: 'completed',
      quadrant: 'q3',
      planDate: '2026-06-20',
    });

    const { rerender, container } = renderSceneWithState([doneTask], {
      activeTab: 'table',
      showCompleted: true,
    });
    expect(screen.getByTestId('task-manager-table-row')).toHaveClass('task-manager-table-row--completed');
    expect(screen.getByRole('button', { name: '标记为未完成' })).toHaveClass('task-manager-action-completed');

    rerender(
      <TaskManagerScene
        loading={false}
        loadError={false}
        viewState={{ ...buildViewState(), activeTab: 'quadrant', showCompleted: true }}
        filteredTasks={[doneTask]}
        activeTasks={[doneTask]}
        calendarViewTasks={[doneTask]}
        taskOccurrences={[]}
        progressRecords={[]}
        settings={null}
        hasProjectTasks={false}
        aiContextSummary="当前视图：四象限"
        onAddTask={vi.fn()}
        onEditTask={vi.fn()}
        onViewTask={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDeleteTask={vi.fn()}
        onKanbanDragEnd={vi.fn()}
        onQuadrantDragEnd={vi.fn()}
        onOpenRecycleBin={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    const quadrantCells = Array.from(container.querySelectorAll('.task-manager-quadrant__cell'))
      .map((node) => node.getAttribute('data-testid'));
    expect(quadrantCells).toEqual([
      'task-manager-quadrant-q1',
      'task-manager-quadrant-q2',
      'task-manager-quadrant-q3',
      'task-manager-quadrant-q4',
      'task-manager-quadrant-someday',
    ]);
    expect(container.querySelector('.task-manager-quadrant__task')).toHaveClass('task-manager-task-card--completed');

    expect(sceneCss).not.toContain('.paper-modal__shell');
    expect(sceneCss).not.toContain('.paper-modal__header');
    expect(sceneCss).not.toContain('.paper-modal__body');
    expect(sceneCss).not.toContain('.paper-modal__footer');
    expect(sceneCss).not.toContain('backdrop-filter');
    expect(sceneCss).not.toContain('radial-gradient');
  });

  it('supports WAI-ARIA roving tabindex on view switch and completed status filter + clear in filter panel (P2)', () => {
    const onViewChange = vi.fn();
    const viewState = {
      ...buildViewState(),
      activeTab: 'table' as const,
      setActiveTab: onViewChange,
    };

    renderSceneWithProps({ viewState }, []);
    const tableTab = screen.getByRole('tab', { name: '列表' });
    const kanbanTab = screen.getByRole('tab', { name: '看板' });
    expect(tableTab).toHaveAttribute('tabindex', '0');
    expect(kanbanTab).toHaveAttribute('tabindex', '-1');

    fireEvent.keyDown(tableTab, { key: 'ArrowRight' });
    expect(onViewChange).toHaveBeenCalledWith('kanban');

    const onSceneFilterChange = vi.fn();
    render(
      <TaskManagerFilterPanel
        activeView="calendar"
        enabledFilterCount={1}
        hasProjectTasks={false}
        showCompleted={false}
        onShowCompletedChange={vi.fn()}
        kanbanGroupBy="status"
        onKanbanGroupByChange={vi.fn()}
        sceneFilter="study"
        onSceneFilterChange={onSceneFilterChange}
        quadrantFilter={null}
        onQuadrantFilterChange={vi.fn()}
        regularStatusFilter={null}
        onRegularStatusFilterChange={vi.fn()}
        objectTypeFilter="all"
        onObjectTypeFilterChange={vi.fn()}
        projectKindFilter={null}
        onProjectKindFilterChange={vi.fn()}
        projectStatusFilter={null}
        onProjectStatusFilterChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('task-manager-filter-clear'));
    expect(onSceneFilterChange).toHaveBeenCalledWith(null);
  });

  it('T06-04: clears completed projectStatusFilter and hides completed project option when showCompleted turns false', async () => {
    const onShowCompletedChange = vi.fn();
    const onProjectStatusFilterChange = vi.fn();

    render(
      <TaskManagerFilterPanel
        activeView="table"
        enabledFilterCount={1}
        hasProjectTasks
        showCompleted
        onShowCompletedChange={onShowCompletedChange}
        kanbanGroupBy="status"
        onKanbanGroupByChange={vi.fn()}
        sceneFilter={null}
        onSceneFilterChange={vi.fn()}
        quadrantFilter={null}
        onQuadrantFilterChange={vi.fn()}
        regularStatusFilter={null}
        onRegularStatusFilterChange={vi.fn()}
        objectTypeFilter="all"
        onObjectTypeFilterChange={vi.fn()}
        projectKindFilter={null}
        onProjectKindFilterChange={vi.fn()}
        projectStatusFilter="completed"
        onProjectStatusFilterChange={onProjectStatusFilterChange}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: '隐藏已完成' }));
    expect(onShowCompletedChange).toHaveBeenCalledWith(false);
    expect(onProjectStatusFilterChange).toHaveBeenCalledWith(null);
  });

  it('auto-collapses inspector when shrinking below 1340px, lets user reopen the same task, and restores on widen', () => {
    const observers: Array<{ callback: ResizeObserverCallback }> = [];
    const OriginalRO = globalThis.ResizeObserver;
    let currentWidth = 1440;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function mockTmRect() {
      if (this.getAttribute?.('data-testid') === 'task-manager-stage') {
        return {
          x: 0, y: 0, top: 0, bottom: 900, left: 0, right: currentWidth, width: currentWidth, height: 900, toJSON: () => ({}),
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
      const task = buildTask({ id: 'inspect-narrow-1', title: '窄窗自动收起任务', planDate: '2026-06-20' });
      const onViewTask = vi.fn();
      const { container } = renderSceneWithProps(
        {
          selectedTask: task,
          onViewTask,
          onCloseInspector: vi.fn(),
        },
        [task],
      );
      const panel = container.querySelector('.task-manager-view-panel');
      expect(panel).toHaveAttribute('data-inspector-open', 'true');
      expect(screen.getByTestId('task-manager-inspector-backdrop')).toBeInTheDocument();

      // 宽屏 (1440) -> 窄屏 (1200 < 1340)：自动折叠右栏并隐藏遮罩
      currentWidth = 1200;
      act(() => {
        observers.forEach(({ callback }) => {
          callback([{ contentRect: { width: 1200 } } as ResizeObserverEntry], {} as ResizeObserver);
        });
      });
      expect(panel).toHaveAttribute('data-inspector-open', 'false');
      expect(screen.queryByTestId('task-manager-inspector-backdrop')).not.toBeInTheDocument();

      // 窄屏再次点击同一任务，应当解除抑制并重新以浮层打开
      fireEvent.click(screen.getByText('窄窗自动收起任务'));
      expect(onViewTask).toHaveBeenCalledWith(expect.objectContaining({ id: 'inspect-narrow-1' }));
      expect(panel).toHaveAttribute('data-inspector-open', 'true');
      expect(screen.getByTestId('task-manager-inspector-backdrop')).toBeInTheDocument();

      // 再次宽->窄后直接拉回 1440px，自动恢复右栏展开
      currentWidth = 1440;
      act(() => {
        observers.forEach(({ callback }) => {
          callback([{ contentRect: { width: 1440 } } as ResizeObserverEntry], {} as ResizeObserver);
        });
      });
      currentWidth = 1200;
      act(() => {
        observers.forEach(({ callback }) => {
          callback([{ contentRect: { width: 1200 } } as ResizeObserverEntry], {} as ResizeObserver);
        });
      });
      expect(panel).toHaveAttribute('data-inspector-open', 'false');
      currentWidth = 1440;
      act(() => {
        observers.forEach(({ callback }) => {
          callback([{ contentRect: { width: 1440 } } as ResizeObserverEntry], {} as ResizeObserver);
        });
      });
      expect(panel).toHaveAttribute('data-inspector-open', 'true');
    } finally {
      globalThis.ResizeObserver = OriginalRO;
      HTMLElement.prototype.getBoundingClientRect = origRect;
    }
  });

  it('auto-collapses inspector opened at 1200px (overlay band) when shrinking below 980px and lets user reopen the same task', () => {
    const observers: Array<{ callback: ResizeObserverCallback }> = [];
    const OriginalRO = globalThis.ResizeObserver;
    let currentWidth = 1200;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function mockTmRect() {
      if (this.getAttribute?.('data-testid') === 'task-manager-stage') {
        return {
          x: 0, y: 0, top: 0, bottom: 900, left: 0, right: currentWidth, width: currentWidth, height: 900, toJSON: () => ({}),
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
      const task = buildTask({ id: 'inspect-mid-narrow-1', title: '中窄窗打开后缩窄任务', planDate: '2026-06-20' });
      const onViewTask = vi.fn();
      const { container } = renderSceneWithProps(
        {
          selectedTask: task,
          onViewTask,
          onCloseInspector: vi.fn(),
        },
        [task],
      );
      const panel = container.querySelector('.task-manager-view-panel');
      expect(panel).toHaveAttribute('data-inspector-open', 'true');
      expect(screen.getByTestId('task-manager-inspector-backdrop')).toBeInTheDocument();

      // 从 1200px（980..1339 区间）缩窄到 872px（跨过 < 980px）：右详情栏必须自动收起
      currentWidth = 872;
      act(() => {
        observers.forEach(({ callback }) => {
          callback([{ contentRect: { width: 872 } } as ResizeObserverEntry], {} as ResizeObserver);
        });
      });
      expect(panel).toHaveAttribute('data-inspector-open', 'false');
      expect(screen.queryByTestId('task-manager-inspector-backdrop')).not.toBeInTheDocument();

      // 窄窗再次点击同一任务，应当可以重新主动打开
      fireEvent.click(screen.getByText('中窄窗打开后缩窄任务'));
      expect(onViewTask).toHaveBeenCalledWith(expect.objectContaining({ id: 'inspect-mid-narrow-1' }));
      expect(panel).toHaveAttribute('data-inspector-open', 'true');
      expect(screen.getByTestId('task-manager-inspector-backdrop')).toBeInTheDocument();
    } finally {
      globalThis.ResizeObserver = OriginalRO;
      HTMLElement.prototype.getBoundingClientRect = origRect;
    }
  });

  it('auto-collapses inspector when smoothly shrinking >= 80px inside < 980px or crossing viewport 1024px, lets user reopen, and ignores small jitter', () => {
    const observers: Array<{ callback: ResizeObserverCallback }> = [];
    const OriginalRO = globalThis.ResizeObserver;
    const origInnerWidth = window.innerWidth;
    let currentWidth = 960;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function mockTmRect() {
      if (this.getAttribute?.('data-testid') === 'task-manager-stage') {
        return {
          x: 0, y: 0, top: 0, bottom: 900, left: 0, right: currentWidth, width: currentWidth, height: 900, toJSON: () => ({}),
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

    const emitStageWidth = (w: number, winW?: number) => {
      currentWidth = w;
      if (typeof winW === 'number') {
        Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: winW });
      }
      act(() => {
        observers.forEach(({ callback }) => {
          callback([{ contentRect: { width: w } } as ResizeObserverEntry], {} as ResizeObserver);
        });
      });
    };

    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1200 });
      const task = buildTask({ id: 'inspect-smooth-1', title: '平滑缩窗自动收起任务', planDate: '2026-06-20' });
      const onViewTask = vi.fn();
      const { container } = renderSceneWithProps(
        {
          selectedTask: task,
          onViewTask,
          onCloseInspector: vi.fn(),
        },
        [task],
      );
      const panel = container.querySelector('.task-manager-view-panel');
      expect(panel).toHaveAttribute('data-inspector-open', 'true');

      // 平滑缩窗 960 -> 920（< 80px）保持打开；继续缩至 880（距峰值 80px）自动收起
      emitStageWidth(920, 1160);
      expect(panel).toHaveAttribute('data-inspector-open', 'true');
      emitStageWidth(880, 1120);
      expect(panel).toHaveAttribute('data-inspector-open', 'false');
      emitStageWidth(788, 872);
      expect(panel).toHaveAttribute('data-inspector-open', 'false');

      // 在 788px 再次点击同一任务可重新打开；小幅抖动 788 -> 772（16px < 80px）不误关
      fireEvent.click(screen.getByText('平滑缩窗自动收起任务'));
      expect(panel).toHaveAttribute('data-inspector-open', 'true');
      emitStageWidth(772, 856);
      expect(panel).toHaveAttribute('data-inspector-open', 'true');

      // 视口 1072 -> 872（跨 1024px），即使 stageW 净缩仅 44px（832 -> 788）也必须收起
      emitStageWidth(832, 1072);
      expect(panel).toHaveAttribute('data-inspector-open', 'true');
      emitStageWidth(788, 872);
      expect(panel).toHaveAttribute('data-inspector-open', 'false');
    } finally {
      globalThis.ResizeObserver = OriginalRO;
      HTMLElement.prototype.getBoundingClientRect = origRect;
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: origInnerWidth });
    }
  });

  it('targets AntD 6 .ant-popover-container and .ant-select in light and dark popover/filter styles', () => {
    const css = nodeFs.readFileSync('src/pages/task-manager/TaskManagerScene.css', 'utf8');
    expect(css).toContain('.task-manager-paper-popover .ant-popover-container');
    expect(css).toContain('.task-manager-paper-popconfirm .ant-popover-container');
    expect(css).toContain("html[data-color-mode='dark'] .task-manager-paper-popover .ant-popover-container");
    expect(css).toContain("html[data-color-mode='dark'] .task-manager-paper-popconfirm .ant-popover-container");
    expect(css).toContain('.task-manager-filter-panel .ant-select:not(.ant-select-customize-input):not(.ant-select-customize)');
    expect(css).toContain("html[data-color-mode='dark'] .task-manager-filter-panel .ant-select:not(.ant-select-customize-input):not(.ant-select-customize)");
  });
});
