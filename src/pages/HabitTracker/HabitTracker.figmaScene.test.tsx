import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import type { Habit, HabitRecord } from '../../types';
import HabitTrackerScene from './HabitTrackerScene';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const habitSceneCss = nodeFs.readFileSync('src/pages/HabitTracker/HabitTrackerScene.css', 'utf8');

const habit: Habit = {
  id: 'habit-1',
  title: '晨间阅读',
  type: 'boolean',
  goal: 1,
  unit: '次',
  frequency: { type: 'daily' },
  timeOfDay: 'morning',
  archived: false,
  createdAt: '2026-08-01T00:00:00.000Z',
};

const record: HabitRecord = {
  id: 'record-1',
  habitId: habit.id,
  date: '2026-08-17',
  value: 1,
  completed: true,
};

describe('HabitTracker Figma scene', () => {
  it('keeps desktop habit cards in the reference five-column layout at narrower widths', () => {
    expect(habitSceneCss).not.toContain('container-type: inline-size;');
    expect(habitSceneCss).not.toContain('@container (max-width: 760px)');
    expect(habitSceneCss).not.toContain('grid-template-areas:');
    expect(habitSceneCss).not.toMatch(/\.habit-tracker-scene__week\s*\{[^}]*grid-column:/);
    expect(habitSceneCss).toMatch(
      /\.habit-tracker-scene__habit-card\s*\{[\s\S]*grid-template-columns: minmax\(76px, 88px\) minmax\(100px, 1\.05fr\) minmax\(90px, 132px\) minmax\(130px, 1\.15fr\) minmax\(96px, 118px\);/,
    );
    expect(habitSceneCss).not.toMatch(
      /@media \(max-width: 1280px\) \{[\s\S]*\.habit-tracker-scene__habit-card \{[^}]*grid-template-columns:/,
    );
  });

  it('renders the formal habit artwork and preserves scene interactions', () => {
    const onCheckIn = vi.fn();
    const onAddHabit = vi.fn();
    const onTabChange = vi.fn();
    const onDateChange = vi.fn();
    const onViewStats = vi.fn();
    const { container } = render(
      <HabitTrackerScene
        habits={[habit]}
        records={[record]}
        selectedDate={dayjs('2026-08-17')}
        activeTab="dashboard"
        onTabChange={onTabChange}
        onDateChange={onDateChange}
        onCheckIn={onCheckIn}
        onViewStats={onViewStats}
        onStartFocus={vi.fn()}
        onAddHabit={onAddHabit}
        onEditHabit={vi.fn()}
        onDeleteHabit={vi.fn()}
        getRecord={(_habitId, date) => date.isSame(dayjs('2026-08-17'), 'day') ? record : undefined}
        calculateStreak={() => 7}
        isHabitDue={() => true}
        focusActive={false}
      />,
    );

    expect(screen.getByTestId('habit-tracker-figma-scene')).toHaveAttribute('data-background-asset', 'msx4i7cr-k9hzbmf.png');
    expect(screen.getByTestId('habit-scene-card-habit-1')).toHaveTextContent('连续 7 天');
    expect(screen.getByTestId('habit-scene-card-habit-1')).toHaveTextContent('近7天打卡');
    expect(screen.getByTestId('habit-scene-card-habit-1').querySelector('img')).toHaveAttribute('data-figma-asset-name', 'msx4i7d8-w5338j2.png');
    expect(container.querySelector('.habit-tracker-scene__heading-plant')).toHaveAttribute('data-figma-asset-name', 'msx4i7d8-gn87uui.png');
    expect(container.querySelector('.habit-tracker-scene__overview-decor')).toHaveAttribute('data-figma-asset-name', 'msx4i7d8-xcfat1g.png');
    expect(screen.queryByText('习惯构成')).not.toBeInTheDocument();
    expect(container.querySelector('.habit-tracker-scene__projects-decor')).not.toBeInTheDocument();
    expect(container.querySelector('[data-figma-asset-name="msx4i7d8-gwmuqt7.png"]')).not.toBeInTheDocument();
    expect(screen.getByTestId('habit-tracker-view-tabs-thumb')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /全部展开/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/小贴士/)).not.toBeInTheDocument();
    expect(screen.getByText('2026年8月')).toBeInTheDocument();
    expect(container.querySelector('input[type="date"]')).not.toBeInTheDocument();
    expect(container.querySelector('.habit-tracker-scene__date-picker.ant-picker')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /添加习惯/ }));
    expect(onAddHabit).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '上个月' }));
    expect(onDateChange).toHaveBeenCalledWith(expect.objectContaining({}));
    fireEvent.keyDown(screen.getAllByRole('button', { name: /晨间阅读/ })[0], { key: ' ' });
    expect(onViewStats).toHaveBeenCalledWith(habit);
    fireEvent.click(screen.getByRole('tab', { name: /习惯管理/ }));
    expect(onTabChange).toHaveBeenCalledWith('manage');
    for (const image of Array.from(container.querySelectorAll('img'))) expect(image.getAttribute('src') || '').not.toContain('.figma');
  });

  it('shows generated empty-state artwork when no habits are due or managed', () => {
    const { container } = render(
      <HabitTrackerScene
        habits={[]}
        records={[]}
        selectedDate={dayjs('2026-08-17')}
        activeTab="dashboard"
        onTabChange={vi.fn()}
        onDateChange={vi.fn()}
        onCheckIn={vi.fn()}
        onViewStats={vi.fn()}
        onStartFocus={vi.fn()}
        onAddHabit={vi.fn()}
        onEditHabit={vi.fn()}
        onDeleteHabit={vi.fn()}
        getRecord={vi.fn()}
        calculateStreak={() => 0}
        isHabitDue={() => false}
        focusActive={false}
      />,
    );

    const empty = screen.getByTestId('habit-tracker-figma-scene').querySelector('[data-generated-ui-asset-name="prop-project-companion-habits-empty"]');
    expect(empty).toBeInTheDocument();
    expect(screen.getByText('今天没有安排习惯任务')).toBeInTheDocument();
    expect(container.querySelector('input[type="date"]')).not.toBeInTheDocument();
  });
});
