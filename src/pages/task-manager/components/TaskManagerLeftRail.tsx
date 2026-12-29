import React from 'react';
import type { TaskScene } from '../../../types';
import { TASK_SCENES } from '../../../utils/constants';
import { DSSwitch, FigmaIcon } from '../../../components/design-system';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import type { TaskManagerScopeCounts, TaskManagerTimeScopeFilter } from '../../taskManagerFilters';
import {
  TASK_MANAGER_TIME_SCOPE_META,
  TASK_SCENE_COLOR_MAP,
  type TaskManagerVisibleViewKey,
} from '../taskManagerViewMeta';

type TaskManagerLeftRailProps = {
  open: boolean;
  isDrawer?: boolean;
  onClose?: () => void;
  activeView: TaskManagerVisibleViewKey;
  kanbanGroupBy: 'status' | 'scene';
  timeScopeFilter: TaskManagerTimeScopeFilter;
  onTimeScopeChange: (scope: TaskManagerTimeScopeFilter) => void;
  sceneFilter: TaskScene | null;
  onSceneFilterChange: (scene: TaskScene | null) => void;
  showCompleted: boolean;
  onShowCompletedChange: (value: boolean) => void;
  scopeCounts: TaskManagerScopeCounts;
};

const TaskManagerLeftRail: React.FC<TaskManagerLeftRailProps> = ({
  open,
  isDrawer = false,
  onClose,
  activeView,
  kanbanGroupBy,
  timeScopeFilter,
  onTimeScopeChange,
  sceneFilter,
  onSceneFilterChange,
  showCompleted,
  onShowCompletedChange,
  scopeCounts,
}) => {
  const railScrollbar = useTransientScrollbar();
  const showCompletedApplies =
    activeView === 'table' ||
    activeView === 'gantt' ||
    activeView === 'quadrant' ||
    (activeView === 'kanban' && kanbanGroupBy === 'scene');
  const showCompletedTitle = showCompletedApplies
    ? '控制是否显示已完成任务'
    : activeView === 'calendar'
      ? '日历视图固定显示全部任务'
      : '按状态分组看板固定包含已完成列';

  return (
    <aside
      className={`task-manager-left-rail${isDrawer ? ' task-manager-left-rail--drawer' : ''} ${railScrollbar.scrollbarClassName}`}
      data-testid="task-manager-left-rail"
      aria-label="任务范围筛选"
      hidden={!open}
      onScroll={railScrollbar.handleScroll}
    >
      {isDrawer && onClose ? (
        <div className="task-manager-left-rail__drawer-head">
          <span>范围筛选</span>
          <button
            type="button"
            className="task-manager-left-rail__close-btn"
            data-testid="task-manager-left-rail-close"
            aria-label="关闭范围栏"
            title="关闭范围栏"
            onClick={onClose}
          >
            <FigmaIcon name="close" size={14} />
          </button>
        </div>
      ) : null}
      <div className="task-manager-left-rail__group">
        <div className="task-manager-left-rail__heading">时间聚焦</div>
        {TASK_MANAGER_TIME_SCOPE_META.map((item) => {
          const active = timeScopeFilter === item.key;
          const count = scopeCounts.timeScopes[item.key] ?? 0;
          const isOverdueHighlight = item.key === 'overdue' && count > 0;
          const scopeTitle = item.key === 'all'
            ? '全部任务与重复规则条目数'
            : item.key === 'today'
              ? '今日日程数（含今日重复日程）'
              : item.key === 'tomorrow'
                ? '明日日程数（含明日重复日程）'
                : undefined;

          return (
            <button
              key={item.key}
              type="button"
              className={[
                'task-manager-left-rail__item',
                active ? 'task-manager-left-rail__item--active' : '',
              ].filter(Boolean).join(' ')}
              aria-pressed={active}
              data-testid={`task-manager-time-scope-${item.key}`}
              title={scopeTitle}
              onClick={() => onTimeScopeChange(item.key)}
            >
              <span className="task-manager-left-rail__item-left">
                <FigmaIcon name={item.icon} size={15} className="task-manager-left-rail__icon" />
                <span className="task-manager-left-rail__label" title={item.label}>{item.label}</span>
              </span>
              <span
                className={[
                  'task-manager-left-rail__count',
                  isOverdueHighlight ? 'task-manager-left-rail__count--danger' : '',
                ].filter(Boolean).join(' ')}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <div className="task-manager-left-rail__group">
        <div className="task-manager-left-rail__heading">场景分类</div>
        {(Object.keys(TASK_SCENES) as TaskScene[]).map((sceneKey) => {
          const meta = TASK_SCENES[sceneKey];
          const active = sceneFilter === sceneKey;
          const count = scopeCounts.scenes[sceneKey] ?? 0;

          return (
            <button
              key={sceneKey}
              type="button"
              className={[
                'task-manager-left-rail__item',
                active ? 'task-manager-left-rail__item--active' : '',
              ].filter(Boolean).join(' ')}
              aria-pressed={active}
              data-testid={`task-manager-scene-scope-${sceneKey}`}
              onClick={() => onSceneFilterChange(active ? null : sceneKey)}
            >
              <span className="task-manager-left-rail__item-left">
                <span
                  className="task-manager-left-rail__scene-dot"
                  style={{ backgroundColor: TASK_SCENE_COLOR_MAP[sceneKey] }}
                  aria-hidden="true"
                />
                <span className="task-manager-left-rail__label" title={meta.label}>{meta.label}</span>
              </span>
              <span className="task-manager-left-rail__count">{count}</span>
            </button>
          );
        })}
      </div>

      <div
        className="task-manager-left-rail__switch-row"
        title={showCompletedTitle}
      >
        <span id="task-manager-rail-completed-label" className="task-manager-left-rail__switch-label">
          显示已完成
        </span>
        <DSSwitch
          id="task-manager-rail-show-completed"
          data-testid="task-manager-rail-show-completed-switch"
          aria-labelledby="task-manager-rail-completed-label"
          checked={showCompleted}
          onChange={onShowCompletedChange}
          disabled={!showCompletedApplies}
        />
      </div>
    </aside>
  );
};

export default TaskManagerLeftRail;
