import React from 'react';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { useScrollEdgeFade } from '../../hooks/useScrollEdgeFade';
import type { Task } from '../../types';
import HomeCardShell from './HomeCardShell';
import type { HomeTaskView } from './homeModel';
import { HomeCheckbox, HomeEmpty, HomePill } from './HomePrimitives';

type HomeGoalsCardProps = {
  tasks: HomeTaskView[];
  onAdd: () => void;
  onOpenTomorrowPlan: () => void;
  showTomorrowPlan?: boolean;
  onToggle: (taskId: string, completed: boolean) => void;
  pendingTaskIds?: ReadonlySet<string>;
  onOpenTask: (task: Task) => void;
};

const HomeGoalsCard: React.FC<HomeGoalsCardProps> = ({
  tasks,
  onAdd,
  onOpenTomorrowPlan,
  showTomorrowPlan = true,
  onToggle,
  pendingTaskIds,
  onOpenTask,
}) => {
  const { ref: listRef, onScroll: handleListScroll } = useScrollEdgeFade<HTMLDivElement>([tasks.length]);

  return (
  <HomeCardShell
    title="目标计划"
    icon={homeV1Assets.cardGoals}
    variant="section"
    testId="home-goals-card"
    className="lm-home-card--goals"
  >
    <div className="lm-home-goals__count-row">
      <span className="lm-home-goals__count">
        <span className="lm-home-goals__count-value">{tasks.length}</span>
        <span className="lm-home-goals__count-unit"> 项</span>
      </span>
      <div className="lm-home-goals__actions">
        {showTomorrowPlan ? (
          <HomePill
            label="明日计划"
            variant="plain"
            onClick={onOpenTomorrowPlan}
            testId="home-goals-tomorrow-plan"
            ariaLabel="打开明日计划"
          />
        ) : null}
        <HomePill
          label="添加"
          icon={homeV1Assets.plusIcon}
          variant="outline"
          onClick={onAdd}
          testId="home-goals-add"
          ariaLabel="添加今日计划"
        />
      </div>
    </div>

    {tasks.length > 0 ? (
      <div
        ref={listRef}
        onScroll={handleListScroll}
        className="lm-home-goals__list lm-scroll-fade-y"
        data-testid="home-goals-list"
      >
        {tasks.map((task) => (
          <div
            key={task.id}
            className="lm-home-task"
            data-testid={`home-task-${task.id}`}
          >
            <span className="lm-home-task__bar" style={{ backgroundColor: task.color }} aria-hidden="true" />
            <button
              type="button"
              className={`lm-home-task__title${task.completed ? ' is-completed' : ''}`}
              title={task.title}
              onClick={() => onOpenTask(task.task)}
            >
              {task.title}
            </button>
            <span className="lm-home-task__meta">
              {task.recurring ? <img src={homeV1Assets.repeatIcon} alt="" /> : null}
              <span className={`lm-home-task__date${task.dateTone === 'error' ? ' is-error' : ''}`}>
                {task.dateLabel}
              </span>
            </span>
            <HomeCheckbox
              checked={task.completed}
              disabled={pendingTaskIds?.has(task.id)}
              label={task.completed ? `取消完成 ${task.title}` : `完成 ${task.title}`}
              onChange={() => onToggle(task.id, !task.completed)}
              testId={`home-task-check-${task.id}`}
            />
          </div>
        ))}
      </div>
    ) : (
      <HomeEmpty
        title="今天还没有计划"
        actionLabel="添加计划"
        onAction={onAdd}
        testId="home-goals-empty"
      />
    )}
  </HomeCardShell>
  );
};

export default React.memo(HomeGoalsCard);
