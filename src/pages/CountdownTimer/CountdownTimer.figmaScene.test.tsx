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
  motto: '稳步每天一套题',
  createdAt: '2026-08-01T00:00:00.000Z',
};

const countdowns: Countdown[] = [
  countdown,
  { ...countdown, id: 'countdown-2', title: '妈妈生日', category: 'Birthday', targetDate: '2026-09-12T00:00:00.000Z' },
  { ...countdown, id: 'countdown-3', title: '项目提案截止', category: 'Work', targetDate: '2026-09-20T00:00:00.000Z' },
  { ...countdown, id: 'countdown-4', title: '毕业旅行', category: 'Trip', targetDate: '2026-10-01T00:00:00.000Z' },
];

describe('CountdownTimer paper scene', () => {
  it('renders the focus card and the full record list with working actions', () => {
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

    // 原型 stage-head（calendar.png 贴图 + h2 重要日子）。
    expect(screen.getByText('重要日子')).toBeInTheDocument();
    expect(container.querySelector('img.board-glyph')).not.toBeNull();

    // 聚焦卡（原型 pc-cd-focus）：倒计时徽标 + 分类 + 标题 + motto + 天数 + 编辑。
    // 注：示例目标日 2026-08-29 相对运行日已过去，徽标为「已过去」。
    const focusCard = screen.getByTestId('countdown-feature-card');
    expect(focusCard).toHaveAttribute('data-material', 'paper');
    expect(focusCard).toHaveTextContent('已过去');
    expect(focusCard).toHaveTextContent('学习/工作');
    expect(focusCard).toHaveTextContent('研究生入学报到');
    // 决策 P-2：一句话备忘按原型显示在聚焦卡与列表行。
    expect(focusCard).toHaveTextContent('稳步每天一套题');
    expect(screen.getByTestId('countdown-feature-days')).toBeInTheDocument();
    expect(container.querySelector('.pc-cd-focus__bar span')).not.toBeNull();

    // 决策：节点行不再截断（原 slice(0,4) 放开），4 条全量渲染。
    expect(screen.getByTestId('countdown-record-countdown-1')).toHaveTextContent('研究生入学报到');
    expect(screen.getByTestId('countdown-record-countdown-4')).toHaveTextContent('毕业旅行');
    expect(screen.getAllByTestId(/^countdown-record-/)).toHaveLength(4);
    expect(container.querySelector('[data-figma-asset-name]')).toBeNull();
    expect(container.querySelector('[data-generated-ui-asset-name]')).toBeNull();
    // 贴图只有 stage-head 一枚 board-glyph。
    expect(container.querySelectorAll('img')).toHaveLength(1);

    fireEvent.click(screen.getAllByRole('button', { name: '编辑研究生入学报到' })[0]);
    expect(onEdit).toHaveBeenCalledWith(countdown);
    fireEvent.click(screen.getByRole('button', { name: '删除研究生入学报到' }));
    expect(onDelete).toHaveBeenCalledWith(countdown.id);

    // 行点击切聚焦卡（原型 33886-33890）。
    fireEvent.click(screen.getByTestId('countdown-record-countdown-2'));
    expect(screen.getByTestId('countdown-feature-card')).toHaveTextContent('妈妈生日');
  });

  it('shows a paper empty state with the home 3D icon when there are no countdowns', () => {
    const onAdd = vi.fn();
    const { container } = render(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[]}
          filteredCountdowns={[]}
          settings={null}
          selectedCategory="All"
          onCategoryChange={vi.fn()}
          onAdd={onAdd}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('countdown-feature-empty')).toHaveAttribute('data-material', 'paper');
    expect(screen.getByTestId('countdown-feature-empty')).toHaveAttribute('data-paper-empty-icon', 'navHourglass');
    expect(screen.getByText('还没有重要日子')).toBeInTheDocument();
    expect(container.querySelector('[data-generated-ui-asset-name]')).toBeNull();

    fireEvent.click(screen.getByTestId('countdown-create-button'));
    expect(onAdd).toHaveBeenCalledOnce();
  });

  it('renders the category rail into the provided rail node with counts and quick jumps', () => {
    const onCategoryChange = vi.fn();
    const host = document.createElement('aside');
    document.body.appendChild(host);

    try {
      render(
        <AntdApp>
          <CountdownTimerScene
            countdowns={countdowns}
            filteredCountdowns={countdowns}
            settings={null}
            selectedCategory="All"
            onCategoryChange={onCategoryChange}
            onAdd={vi.fn()}
            onEdit={vi.fn()}
            onDelete={vi.fn()}
            railNode={host}
            railVisible
          />
        </AntdApp>,
      );

      expect(host.querySelector('[aria-label="重要日子分类筛选"]')).not.toBeNull();
      expect(host.textContent).toContain('全部日子');
      expect(host.textContent).toContain('全部节点');
      // 速览点选切聚焦卡（原型 33811-33817）。
      const feedRows = host.querySelectorAll('.pc-feed-row');
      expect(feedRows.length).toBe(4);
      fireEvent.click(feedRows[1]);
      expect(screen.getByTestId('countdown-feature-card')).toHaveTextContent('妈妈生日');
    } finally {
      document.body.removeChild(host);
    }
  });
});
