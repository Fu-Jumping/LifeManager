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

describe('CountdownTimer Figma scene', () => {
  it('renders the formal feature card, record list and runtime assets', () => {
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

    expect(screen.getByTestId('countdown-timer-figma-scene')).toBeInTheDocument();
    expect(screen.getByTestId('countdown-feature-card')).toHaveTextContent('最近的重要日子');
    expect(screen.getByTestId('countdown-record-countdown-1')).toHaveTextContent('研究生入学报到');
    const featureCard = screen.getByTestId('countdown-feature-card');
    const featureAssetNames = Array.from(featureCard.querySelectorAll('[data-figma-asset-name]'))
      .map((node) => node.getAttribute('data-figma-asset-name'));
    expect(featureAssetNames).toEqual(expect.arrayContaining([
      'msx4irt4-zrdkh69.svg',
      'msx4irtb-ypuarj6.png',
      'msx4irtb-z7dtq61.png',
      'msx4irtb-zh3qhst.png',
      'msx4irtb-ometmxz.png',
      'msx4irtb-5olkm5v.png',
      'msx4irtb-n7crii1.png',
    ]));
    expect(screen.getByTestId('countdown-feature-left-vine')).toHaveAttribute('data-figma-asset-name', 'msx4irtb-5olkm5v.png');
    expect(screen.getByTestId('countdown-feature-bottom-plants')).toHaveAttribute('data-figma-asset-name', 'msx4irtb-ometmxz.png');
    expect(screen.getByTestId('countdown-feature-right-flowers')).toHaveAttribute('data-figma-asset-name', 'msx4irtb-n7crii1.png');
    expect(screen.getByTestId('countdown-feature-calendar-plaque')).toHaveTextContent('目标日期');
    expect(screen.getByTestId('countdown-feature-calendar-plaque').querySelector('img')).toHaveAttribute('data-figma-asset-name', 'msx4irtb-z7dtq61.png');
    expect(Array.from(container.querySelectorAll('.countdown-timer-scene__record-icon img'))
      .map((node) => node.getAttribute('data-figma-asset-name'))).toEqual([
      'msx4irtb-pbj86xe.png',
      'msx4irtb-9j8oz4c.png',
      'msx4irtb-s8rrevy.png',
      'msx4irtb-sgrhhp5.png',
    ]);
    expect(container.querySelector('[data-figma-asset-name="msx4irt4-m3nxmx3.png"]')).not.toBeInTheDocument();
    expect(screen.getByTestId('countdown-timer-category-tabs-thumb')).toBeInTheDocument();
    expect(screen.queryByText('每一个重要日子，都值得认真期待。')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /查看全部记录/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '提醒研究生入学报到' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '更多研究生入学报到' })).not.toBeInTheDocument();
    expect(screen.getAllByText('学习/工作').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /新建倒计时/ }));
    expect(onAdd).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '编辑研究生入学报到' }));
    expect(onEdit).toHaveBeenCalledWith(countdown);
    fireEvent.click(screen.getByRole('button', { name: '删除研究生入学报到' }));
    expect(onDelete).toHaveBeenCalledWith(countdown.id);
    for (const image of Array.from(container.querySelectorAll('img'))) expect(image.getAttribute('src') || '').not.toContain('.figma');
  });

  it('renders generated empty-state artwork when there are no countdowns', () => {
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

    expect(screen.getByTestId('countdown-feature-empty')).toBeInTheDocument();
    expect(container.querySelector('[data-generated-ui-asset-name="prop-project-companion-countdowns-empty"]')).toBeInTheDocument();
    expect(screen.getByText('还没有重要日子')).toBeInTheDocument();
  });
});
