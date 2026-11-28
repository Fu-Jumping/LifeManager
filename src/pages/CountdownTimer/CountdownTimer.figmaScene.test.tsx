import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { describe, expect, it, vi } from 'vitest';
import type { Countdown } from '../../types';
import CountdownTimerScene from './CountdownTimerScene';

const countdown: Countdown = {
  id: 'countdown-1',
  title: '研究生入学报到',
  targetDate: '2026-08-29T00:00:00.000Z',
  category: 'Work',
  color: '#538fef',
  createdAt: '2026-08-01T00:00:00.000Z',
};

const countdowns: Countdown[] = [
  countdown,
  { ...countdown, id: 'countdown-2', title: '妈妈生日', category: 'Birthday', targetDate: '2026-09-12T00:00:00.000Z' },
  { ...countdown, id: 'countdown-3', title: '项目提案截止', category: 'Work', targetDate: '2026-09-20T00:00:00.000Z' },
  { ...countdown, id: 'countdown-4', title: '毕业旅行', category: 'Trip', targetDate: '2026-10-01T00:00:00.000Z' },
];

describe('CountdownTimer paper scene', () => {
  it('renders the paper feature card and record list with working actions', () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const onAdd = vi.fn();
    const { container } = render(
      <AntdApp>
        <CountdownTimerScene
          countdowns={countdowns}
          filteredCountdowns={countdowns}
          settings={null}
          selectedCategory="All"
          onCategoryChange={vi.fn()}
          onAdd={onAdd}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('countdown-timer-figma-scene')).toHaveAttribute('data-material', 'paper');
    expect(screen.getByTestId('countdown-feature-card')).toHaveTextContent('最近的重要日子');
    expect(screen.getByTestId('countdown-feature-card')).toHaveAttribute('data-material', 'paper');
    expect(screen.getByTestId('countdown-feature-calendar-plaque')).toHaveTextContent('目标日期');
    expect(screen.getByTestId('countdown-record-countdown-1')).toHaveTextContent('研究生入学报到');
    expect(container.querySelector('[data-figma-asset-name]')).toBeNull();
    expect(container.querySelector('[data-generated-ui-asset-name]')).toBeNull();
    expect(container.querySelector('img')).toBeNull();

    const tabs = screen.getByTestId('countdown-timer-category-tabs');
    expect(tabs).toHaveAttribute('role', 'tablist');
    expect(tabs).toHaveAttribute('aria-label', '倒计时分类');
    expect(screen.getAllByText('学习/工作').length).toBeGreaterThan(0);
    expect(screen.queryByText('每一个重要日子，都值得认真期待。')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /查看全部记录/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '提醒研究生入学报到' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '更多研究生入学报到' })).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /新建倒计时/ })[0]);
    expect(onAdd).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '编辑研究生入学报到' }));
    expect(onEdit).toHaveBeenCalledWith(countdown);
    fireEvent.click(screen.getByRole('button', { name: '删除研究生入学报到' }));
    expect(onDelete).toHaveBeenCalledWith(countdown.id);
  });

  it('shows a paper empty state with the home 3D icon when there are no countdowns', () => {
    const { container } = render(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[]}
          filteredCountdowns={[]}
          settings={null}
          selectedCategory="All"
          onCategoryChange={vi.fn()}
          onAdd={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('countdown-feature-empty')).toHaveAttribute('data-material', 'paper');
    expect(screen.getByTestId('countdown-feature-empty').querySelector('[data-paper-empty-icon="navHourglass"]')).toBeInTheDocument();
    expect(screen.getByText('还没有重要日子')).toBeInTheDocument();
    expect(container.querySelector('[data-generated-ui-asset-name]')).toBeNull();
  });
});
