import React from 'react';

import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { useScrollEdgeFade } from '../../hooks/useScrollEdgeFade';
import type { Habit } from '../../types';
import HomeCardShell from './HomeCardShell';
import type { HomeHabitView } from './homeModel';
import { HomeCheckbox, HomeEmpty, HomePill } from './HomePrimitives';

type HomeHabitsCardProps = {
  habits: HomeHabitView[];
  onToggle: (habit: Habit, recordId?: string) => void;
  onIncrement: (habit: Habit, value: number, recordId?: string) => void;
  pendingHabitIds?: ReadonlySet<string>;
  onStartFocus: (habit: Habit) => void;
  onManageHabits?: () => void;
};

const HomeHabitsCard: React.FC<HomeHabitsCardProps> = ({
  habits,
  onToggle,
  onIncrement,
  pendingHabitIds,
  onStartFocus,
  onManageHabits,
}) => {
  const { ref: listRef, onScroll: handleListScroll } = useScrollEdgeFade<HTMLDivElement>([habits.length]);

  return (
  <HomeCardShell
    title="习惯打卡"
    icon={homeV1Assets.cardHabits}
    variant="section"
    testId="home-habits-card"
    className="lm-home-card--habits"
  >
    {habits.length > 0 ? (
      <div
        ref={listRef}
        onScroll={handleListScroll}
        className="lm-home-habits__list lm-scroll-fade-y"
        data-testid="home-habits-list"
      >
        {habits.map((habit) => (
          <div
            key={habit.id}
            className={`lm-home-habit${habit.completed ? ' is-completed' : ''}`}
            data-testid={`home-habit-${habit.id}`}
          >
            <HomeCheckbox
              checked={habit.completed}
              disabled={pendingHabitIds?.has(habit.id)}
              label={habit.completed ? `取消完成 ${habit.title}` : `完成 ${habit.title}`}
              onChange={() => onToggle(habit.habit, habit.recordId)}
              testId={`home-habit-check-${habit.id}`}
            />
            <div className="lm-home-habit__copy">
              <div className="lm-home-habit__title-row">
                <span className="lm-home-habit__title" title={habit.title}>{habit.title}</span>
                <span className="lm-home-habit__streak">
                  <img
                    src={habit.completed ? homeV1Assets.fireHot : homeV1Assets.fireMuted}
                    alt=""
                  />
                  <span>{habit.streak}</span>
                </span>
              </div>
              <span className="lm-home-habit__secondary" title={habit.secondaryLabel}>
                {habit.secondaryLabel}
              </span>
            </div>
            {habit.type === 'time' ? (
              <HomePill
                label="开始"
                icon={homeV1Assets.focusIcon}
                variant="soft"
                onClick={() => onStartFocus(habit.habit)}
                testId={`home-habit-start-${habit.id}`}
                ariaLabel={`开始专注 ${habit.title}`}
              />
            ) : habit.type === 'count' ? (
              <button
                type="button"
                className="lm-home-habit__plus"
                disabled={pendingHabitIds?.has(habit.id)}
                aria-label={`${habit.title} 加一`}
                data-testid={`home-habit-plus-${habit.id}`}
                onClick={() => onIncrement(habit.habit, Math.max(0, habit.value) + 1, habit.recordId)}
              >
                +
              </button>
            ) : null}
          </div>
        ))}
      </div>
    ) : (
      <HomeEmpty
        title="今天没有到期的习惯"
        actionLabel={onManageHabits ? '管理习惯' : undefined}
        onAction={onManageHabits}
        testId="home-habits-empty"
      />
    )}
  </HomeCardShell>
  );
};

export default React.memo(HomeHabitsCard);
