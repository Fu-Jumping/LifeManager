import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';

import HomeGoalsCard from '../HomeGoalsCard';
import type { HomeTaskView } from '../homeModel';

const buildTaskView = (): HomeTaskView => ({
  id: 'task-1',
  title: '写周报',
  completed: false,
  color: '#34a360',
  tint: '#f0faf4',
  dateLabel: '今天',
  dateTone: 'muted',
  recurring: false,
  task: {
    id: 'task-1',
    title: '写周报',
    status: 'todo',
    isDailyPlan: true,
    timeSpent: 0,
    createdAt: '2026-11-27T08:00:00+08:00',
    updatedAt: '2026-11-27T08:00:00+08:00',
  },
});

const buildProps = (tasks: HomeTaskView[] = []) => ({
  tasks,
  onAdd: vi.fn(),
  onOpenTomorrowPlan: vi.fn(),
  onToggle: vi.fn(),
  onOpenTask: vi.fn(),
});

describe('HomeGoalsCard tomorrow plan entry', () => {
  it('shows the entry in the empty state and forwards clicks', () => {
    const props = buildProps();
    render(<HomeGoalsCard {...props} />);

    const entry = screen.getByTestId('home-goals-tomorrow-plan');
    expect(entry).toBeInTheDocument();
    expect(entry).toHaveAttribute('aria-label', '打开明日计划');
    expect(screen.getByTestId('home-goals-add')).toBeInTheDocument();

    fireEvent.click(entry);
    expect(props.onOpenTomorrowPlan).toHaveBeenCalledTimes(1);
    expect(props.onAdd).not.toHaveBeenCalled();
  });

  it('keeps the entry visible when tasks are present', () => {
    const props = buildProps([buildTaskView()]);
    render(<HomeGoalsCard {...props} />);

    expect(screen.getByTestId('home-goals-list')).toBeInTheDocument();
    expect(screen.getByTestId('home-goals-tomorrow-plan')).toBeInTheDocument();
  });

  it('hides the entry when the tomorrow plan section is disabled', () => {
    const props = buildProps();
    render(<HomeGoalsCard {...props} showTomorrowPlan={false} />);

    expect(screen.queryByTestId('home-goals-tomorrow-plan')).not.toBeInTheDocument();
    expect(screen.getByTestId('home-goals-add')).toBeInTheDocument();
  });

  it('renders as a decarded flat section and removes full-row task background while keeping the 2px color bar', () => {
    const task = buildTaskView();
    const props = buildProps([task]);
    render(<HomeGoalsCard {...props} />);

    const card = screen.getByTestId('home-goals-card');
    expect(card).toHaveAttribute('data-home-surface', 'section');
    expect(card).toHaveClass('lm-home-card--section');
    expect(card.querySelector('.lm-home-goals__count-row')).toBeNull();
    const header = card.querySelector('.lm-home-card__header');
    expect(header).not.toBeNull();
    expect(header).toContainElement(screen.getByTestId('home-goals-count'));
    expect(screen.getByTestId('home-goals-count')).toHaveTextContent('1 项');
    expect(header).toContainElement(screen.getByTestId('home-goals-tomorrow-plan'));
    expect(header).toContainElement(screen.getByTestId('home-goals-add'));

    const row = screen.getByTestId(`home-task-${task.id}`);
    expect(row.style.backgroundColor).toBe('');

    const bar = row.querySelector('.lm-home-task__bar') as HTMLElement | null;
    expect(bar).not.toBeNull();
    expect(bar?.style.backgroundColor).toBe('rgb(52, 163, 96)');
  });
});
