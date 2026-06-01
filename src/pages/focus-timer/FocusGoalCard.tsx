import React from 'react';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../assets/figma-greenhouse/figmaAssetManifest';
import type { FocusLog } from '../../types';
import type {
  FocusHabitView,
  FocusRecentRecordView,
  FocusTargetsActions,
  FocusTaskView,
} from './types';
import { FocusRecentRecords } from './FocusRecentRecords';
import { FocusTargetRow } from './FocusTargetRow';
import './FocusTimerGardenScene.css';

export interface FocusGoalCardProps {
  tasks: FocusTaskView[];
  habits: FocusHabitView[];
  recentRecords: FocusRecentRecordView[];
  allowManualEntry: boolean;
  activeTab: 'tasks' | 'habits';
  onTabChange: (tab: 'tasks' | 'habits') => void;
  onManualEntry: () => void;
  onOpenRecord: (log: FocusLog) => void;
  actions: FocusTargetsActions;
}

const focusAssets = figmaGreenhouseAssets.focus;
const focusGroups = figmaGreenhouseAssetGroups.focus;

export const FocusGoalCard: React.FC<FocusGoalCardProps> = ({
  tasks,
  habits,
  recentRecords,
  allowManualEntry,
  activeTab,
  onTabChange,
  onManualEntry,
  onOpenRecord,
  actions,
}) => {
  const isTasksTab = activeTab === 'tasks';

  return (
    <section className="focus-goal-card" data-testid="focus-goal-card" aria-label="今日目标">
      <img
        className="focus-goal-card__decor focus-goal-card__decor--left"
        src={focusAssets[focusGroups.leftCardDecor.leftVine]}
        alt=""
        data-figma-asset-name={focusGroups.leftCardDecor.leftVine}
      />
      <img
        className="focus-goal-card__decor focus-goal-card__decor--right"
        src={focusAssets[focusGroups.leftCardDecor.rightVine]}
        alt=""
        data-figma-asset-name={focusGroups.leftCardDecor.rightVine}
      />
      <img
        className="focus-goal-card__decor focus-goal-card__decor--foreground"
        src={focusAssets[focusGroups.leftCardDecor.foregroundPlant]}
        alt=""
        data-figma-asset-name={focusGroups.leftCardDecor.foregroundPlant}
      />

      <div className="focus-goal-card__shell">
        <header className="focus-goal-card__header">
          <img src={focusAssets[focusGroups.leftCardDecor.titlePlant]} alt="" />
          <h2>今日目标</h2>
        </header>

        <div
          className="focus-goal-card__tabs"
          role="tablist"
          aria-label="今日目标类型"
          data-active-tab={activeTab}
        >
          <button
            type="button"
            role="tab"
            aria-selected={isTasksTab}
            className={`focus-goal-card__tab${isTasksTab ? ' is-active' : ''}`}
            onClick={() => onTabChange('tasks')}
          >
            {isTasksTab && <img src={focusAssets[focusGroups.leftCardDecor.activeTabPlant]} alt="" />}
            今日任务
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!isTasksTab}
            className={`focus-goal-card__tab${!isTasksTab ? ' is-active' : ''}`}
            onClick={() => onTabChange('habits')}
          >
            {!isTasksTab && <img src={focusAssets[focusGroups.leftCardDecor.activeTabPlant]} alt="" />}
            习惯打卡
          </button>
        </div>

        <div className="focus-goal-card__body-scroll transient-scrollbars">
          <div key={activeTab} className="focus-goal-card__tab-panel" data-active-tab={activeTab}>
            {isTasksTab ? (
              <div className="focus-goal-card__target-list">
                {tasks.map((task) => (
                  <FocusTargetRow
                    key={task.id}
                    title={task.title}
                    subtitle={task.timeLabel}
                    kind="task"
                    completed={task.completed}
                    onComplete={() => void actions.completeTask(task)}
                    onStartFocus={() => actions.startTaskFocus(task)}
                    onOpenDetail={() => actions.openTaskDetail(task)}
                  />
                ))}
                {tasks.length === 0 && <div className="focus-goal-card__empty">今天暂无任务</div>}
              </div>
            ) : (
              <div className="focus-goal-card__target-list">
                {habits.map((habit) => (
                  <FocusTargetRow
                    key={habit.id}
                    title={habit.title}
                    subtitle={habit.unit}
                    kind="habit"
                    completed={habit.completed}
                    habitType={habit.type}
                    countValue={habit.currentValue}
                    countGoal={habit.goal}
                    onComplete={() => void actions.toggleBooleanHabit(habit)}
                    onIncrement={() => void actions.incrementCountHabit(habit)}
                    onStartFocus={() => actions.startHabitFocus(habit)}
                  />
                ))}
                {habits.length === 0 && <div className="focus-goal-card__empty">今天暂无习惯</div>}
              </div>
            )}
          </div>
        </div>

        {allowManualEntry && (
          <button type="button" className="focus-goal-card__manual" onClick={onManualEntry}>
            <img src={focusAssets[focusGroups.targetActions.manualEntry]} alt="" />
            补录今日专注记录
          </button>
        )}

        <FocusRecentRecords records={recentRecords} onOpenRecord={onOpenRecord} />
      </div>
    </section>
  );
};
