import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Countdown } from '../../types';
import CountdownTimerScene, { ALL_COUNTDOWN_CATEGORY } from './CountdownTimerScene';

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
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-05T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the focus card and the full record list with working actions', async () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const onAdd = vi.fn();
    const { container } = render(
      <AntdApp>
        <CountdownTimerScene
          countdowns={countdowns}
          filteredCountdowns={countdowns}
          settings={null}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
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

    // 聚焦卡（原型 pc-cd-focus）：未过期升序第一项（2026-09-12 妈妈生日）在最前。
    const focusCard = screen.getByTestId('countdown-feature-card');
    expect(focusCard).toHaveAttribute('data-material', 'paper');
    expect(focusCard).toHaveTextContent('倒计时');
    expect(focusCard).toHaveTextContent('生日');
    expect(focusCard).toHaveTextContent('妈妈生日');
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

    fireEvent.click(screen.getByRole('button', { name: '编辑妈妈生日' }));
    expect(onEdit).toHaveBeenCalledWith(countdowns[1]);
    // T07-08：点击删除图标只弹出确认框，不直接删除；点确认后才调用 onDelete
    fireEvent.click(screen.getByRole('button', { name: '删除研究生入学报到' }));
    expect(onDelete).not.toHaveBeenCalled();
    const confirmDeleteBtn = await screen.findByRole('button', { name: /^删\s*除$/ });
    fireEvent.click(confirmDeleteBtn);
    expect(onDelete).toHaveBeenCalledWith(countdown.id);

    // 行点击切聚焦卡（点击已过期的 2026-08-29 研究生入学报到，核对已过去徽标）。
    fireEvent.click(screen.getByTestId('countdown-record-countdown-1'));
    expect(screen.getByTestId('countdown-feature-card')).toHaveTextContent('研究生入学报到');
    expect(screen.getByTestId('countdown-feature-card')).toHaveTextContent('已过去');
  });

  it('shows a paper empty state with the home 3D icon when there are no countdowns', () => {
    const onAdd = vi.fn();
    const { container } = render(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[]}
          filteredCountdowns={[]}
          settings={null}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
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

  it('renders the category rail with display order and resets category filter when clicking another category node', () => {
    const onCategoryChange = vi.fn();
    const host = document.createElement('aside');
    document.body.appendChild(host);

    try {
      render(
        <AntdApp>
          <CountdownTimerScene
            countdowns={countdowns}
            filteredCountdowns={countdowns.filter((item) => item.category === 'Work')}
            settings={null}
            selectedCategory="Work"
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

      // CTD-06：左栏「全部节点」复用未过去升序在前、已过去在后排序规则。
      const feedRows = host.querySelectorAll('.pc-feed-row');
      expect(feedRows.length).toBe(4);
      expect(feedRows[0].textContent).toContain('妈妈生日');
      expect(feedRows[1].textContent).toContain('项目提案截止');
      expect(feedRows[2].textContent).toContain('毕业旅行');
      expect(feedRows[3].textContent).toContain('研究生入学报到');

      // CTD-06：开着 Work 筛选时点击 Birthday 节点，切回全部日子哨兵。
      fireEvent.click(feedRows[0]);
      expect(onCategoryChange).toHaveBeenCalledWith(ALL_COUNTDOWN_CATEGORY);
    } finally {
      document.body.removeChild(host);
    }
  });

  it('formats today all-day, tomorrow all-day, within-24h timed, recent past, and unified progress consistently', () => {
    vi.setSystemTime(new Date(2026, 7, 4, 10, 15, 0));

    const items: Countdown[] = [
      {
        id: 'today-all-day',
        title: '今天全天节点',
        targetDate: '2026-08-04 00:00:00',
        category: 'Life',
        createdAt: '2026-08-04 08:00:00',
      },
      {
        id: 'within-24h',
        title: '今晚发布会',
        targetDate: '2026-08-04 18:45:00',
        category: 'Work',
        createdAt: '2026-08-04 01:45:00',
      },
      {
        id: 'tomorrow-all-day',
        title: '明天全天节点',
        targetDate: '2026-08-05 00:00:00',
        category: 'Trip',
        createdAt: '2026-08-03 00:00:00',
      },
      {
        id: 'recent-past',
        title: '两小时前截止',
        targetDate: '2026-08-04 08:00:00',
        category: 'Exam',
        createdAt: '2026-08-03 08:00:00',
      },
    ];

    const host = document.createElement('aside');
    document.body.appendChild(host);

    try {
      const { container } = render(
        <AntdApp>
          <CountdownTimerScene
            countdowns={items}
            filteredCountdowns={items}
            settings={null}
            selectedCategory={ALL_COUNTDOWN_CATEGORY}
            onCategoryChange={vi.fn()}
            onAdd={vi.fn()}
            onEdit={vi.fn()}
            onDelete={vi.fn()}
            railNode={host}
            railVisible
          />
        </AntdApp>,
      );

      // CTD-03：今天全天只显示「今天」，绝不渲染「今天天后」。
      const todayRow = screen.getByTestId('countdown-record-today-all-day');
      expect(todayRow.textContent).toContain('今天');
      expect(todayRow.textContent).not.toContain('今天天后');
      expect(todayRow.textContent).not.toContain('天后');

      // CTD-05：今天全天在聚焦卡（默认第一项）与列表行进度条同为 100%。
      const focusBar = container.querySelector('.pc-cd-focus__bar span') as HTMLElement;
      const todayRowBar = todayRow.querySelector('.pc-cd-row__track span') as HTMLElement;
      expect(focusBar.style.inlineSize).toBe('100%');
      expect(todayRowBar.style.inlineSize).toBe('100%');

      // CTD-04：不足 24h 具体时刻直接显示小时分钟，不显示 0 天。
      const timedRow = screen.getByTestId('countdown-record-within-24h');
      expect(timedRow.textContent).toContain('8 小时 30 分后');
      expect(timedRow.textContent).not.toContain('0 天');

      fireEvent.click(timedRow);
      const focusCard = screen.getByTestId('countdown-feature-card');
      expect(focusCard.textContent).toContain('8 小时 30 分钟');
      expect(focusBar.style.inlineSize).toBe('50%');
      expect((timedRow.querySelector('.pc-cd-row__track span') as HTMLElement).style.inlineSize).toBe('50%');

      // CTD-04：明天全天显示 1 天 / 1 天后，不再显示 0 天。
      const tomorrowRow = screen.getByTestId('countdown-record-tomorrow-all-day');
      expect(tomorrowRow.textContent).toContain('1天后');
      expect(tomorrowRow.textContent).not.toContain('0 天');

      // CTD-04：刚过期不足 24h 合理显示小时分钟前。
      const pastRow = screen.getByTestId('countdown-record-recent-past');
      expect(pastRow.textContent).toContain('2 小时 15 分前');

      // 左栏同步展示合理格式
      expect(host.textContent).toContain('今天');
      expect(host.textContent).toContain('8 小时 30 分');
      expect(host.textContent).toContain('1 天');
      expect(host.textContent).toContain('已过 2 小时 15 分');
    } finally {
      document.body.removeChild(host);
    }
  });

  it('guards against NaN on invalid target dates and blocks duplicate delete clicks while in flight', async () => {
    let resolveDelete: (() => void) | null = null;
    const onDelete = vi.fn(
      () => new Promise<void>((resolve) => {
        resolveDelete = resolve;
      }),
    );

    const invalidItem: Countdown = {
      id: 'invalid-item',
      title: '损坏日期项',
      targetDate: 'not-a-valid-date',
      category: 'Other',
      createdAt: '2026-08-01 00:00:00',
    };

    const host = document.createElement('aside');
    document.body.appendChild(host);

    try {
      render(
        <AntdApp>
          <CountdownTimerScene
            countdowns={[invalidItem]}
            filteredCountdowns={[invalidItem]}
            settings={null}
            selectedCategory={ALL_COUNTDOWN_CATEGORY}
            onCategoryChange={vi.fn()}
            onAdd={vi.fn()}
            onEdit={vi.fn()}
            onDelete={onDelete}
            railNode={host}
            railVisible
          />
        </AntdApp>,
      );

      // CTD-09：无效日期安全降级，无 NaN。
      const focusCard = screen.getByTestId('countdown-feature-card');
      const row = screen.getByTestId('countdown-record-invalid-item');
      expect(focusCard.textContent).toContain('日期无效');
      expect(focusCard.textContent).toContain('—');
      expect(focusCard.textContent).not.toContain('NaN');
      expect(row.textContent).toContain('日期无效');
      expect(row.textContent).not.toContain('NaN');
      expect(host.textContent).toContain('日期无效');
      expect(host.textContent).not.toContain('NaN');

      // CTD-08 & T07-08：删除需经气泡确认，在途防重入期间按钮禁用，完成后恢复。
      const deleteButton = screen.getByRole('button', { name: '删除损坏日期项' });
      fireEvent.click(deleteButton);
      expect(onDelete).not.toHaveBeenCalled();
      const confirmDeleteBtn = await screen.findByRole('button', { name: /^删\s*除$/ });
      fireEvent.click(confirmDeleteBtn);
      expect(deleteButton).toBeDisabled();
      fireEvent.click(deleteButton);
      expect(onDelete).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveDelete?.();
        await Promise.resolve();
      });
      expect(deleteButton).not.toBeDisabled();
    } finally {
      document.body.removeChild(host);
    }
  });

  it('shows 即将开始 for <1000ms remaining, supports keyboard row focus, and uses semantic danger tag for invalid date', () => {
    vi.setSystemTime(new Date(2026, 7, 4, 10, 0, 0, 500));

    const imminentItem: Countdown = {
      id: 'imminent',
      title: '即将到来节点',
      targetDate: '2026-08-04 10:00:00.900',
      category: 'Work',
      createdAt: '2026-08-04 09:00:00',
    };
    const invalidItem: Countdown = {
      id: 'invalid-2',
      title: '坏日期节点',
      targetDate: 'bad-date',
      category: 'Other',
      createdAt: '2026-08-01 00:00:00',
    };

    render(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[imminentItem, invalidItem]}
          filteredCountdowns={[imminentItem, invalidItem]}
          settings={null}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={vi.fn()}
          onAdd={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      </AntdApp>,
    );

    const focusCard = screen.getByTestId('countdown-feature-card');
    expect(focusCard.textContent).toContain('即将开始');
    expect(focusCard.textContent).not.toContain('距离目标还剩 刚刚');

    const invalidRow = screen.getByTestId('countdown-record-invalid-2');
    expect(invalidRow).toHaveAttribute('tabindex', '0');
    expect(invalidRow.querySelector('.pc-cd-tag.is-danger')).toHaveTextContent('日期无效');

    fireEvent.keyDown(invalidRow, { key: 'Enter' });
    expect(invalidRow).toHaveAttribute('aria-current', 'true');
    expect(screen.getByTestId('countdown-feature-card').querySelector('.pc-cd-tag.is-danger')).toHaveTextContent('日期无效');
  });

  it('HLTH-19 & HLTH-20: passes explicit isAllDay=false for 00:00 timed events and shows 进度 XX% for >1-day timed events within 24h', () => {
    vi.setSystemTime(new Date(2026, 7, 5, 8, 0, 0));

    const multiDaySoon: Countdown = {
      id: 'multi-day-soon',
      title: '多日前建今晚截止',
      targetDate: '2026-08-05 22:00:00',
      isAllDay: false,
      category: 'Work',
      createdAt: '2026-08-01 10:00:00',
    };
    const explicitMidnightTimed: Countdown = {
      id: 'midnight-timed',
      title: '零点定时上线',
      targetDate: '2026-08-06 00:00:00',
      isAllDay: false,
      category: 'Work',
      createdAt: '2026-08-01 00:00:00',
    };

    render(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[multiDaySoon, explicitMidnightTimed]}
          filteredCountdowns={[multiDaySoon, explicitMidnightTimed]}
          settings={null}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={vi.fn()}
          onAdd={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      </AntdApp>,
    );

    const soonRow = screen.getByTestId('countdown-record-multi-day-soon');
    expect(soonRow.textContent).toContain('14 小时 0 分后');
    expect(soonRow.textContent).toMatch(/进度 \d+%/);
    expect(soonRow.textContent).not.toContain('已过 4 / 4 天');

    const midnightRow = screen.getByTestId('countdown-record-midnight-timed');
    expect(midnightRow.textContent).toContain('16 小时 0 分后');
    expect(midnightRow.textContent).toMatch(/进度 \d+%/);
  });

  it('TASKS-9: keeps custom category literally named "All" independent from the all-countdowns rail sentinel', () => {
    const onCategoryChange = vi.fn();
    const allNamedItem: Countdown = {
      id: 'custom-all',
      title: '自定义All分类事项',
      targetDate: '2026-09-10T00:00:00.000Z',
      category: 'All',
      createdAt: '2026-08-01T00:00:00.000Z',
    };
    const lifeItem: Countdown = {
      id: 'life-item',
      title: '普通生活事项',
      targetDate: '2026-09-12T00:00:00.000Z',
      category: 'Life',
      createdAt: '2026-08-01T00:00:00.000Z',
    };

    const host = document.createElement('aside');
    document.body.appendChild(host);

    try {
      const { rerender } = render(
        <AntdApp>
          <CountdownTimerScene
            countdowns={[allNamedItem, lifeItem]}
            filteredCountdowns={[allNamedItem, lifeItem]}
            settings={null}
            selectedCategory={ALL_COUNTDOWN_CATEGORY}
            onCategoryChange={onCategoryChange}
            onAdd={vi.fn()}
            onEdit={vi.fn()}
            onDelete={vi.fn()}
            railNode={host}
            railVisible
          />
        </AntdApp>,
      );

      const filterGroup = host.querySelector('[aria-label="重要日子分类筛选"]') as HTMLElement;
      const allSentinelBtn = within(filterGroup).getByRole('button', { name: /全部日子/ });
      const customAllBtn = within(filterGroup).getByRole('button', { name: /^All/ });

      expect(allSentinelBtn).toHaveAttribute('aria-pressed', 'true');
      expect(customAllBtn).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(customAllBtn);
      expect(onCategoryChange).toHaveBeenCalledWith('All');

      rerender(
        <AntdApp>
          <CountdownTimerScene
            countdowns={[allNamedItem, lifeItem]}
            filteredCountdowns={[allNamedItem]}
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

      expect(within(filterGroup).getByRole('button', { name: /全部日子/ })).toHaveAttribute('aria-pressed', 'false');
      expect(within(filterGroup).getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');

      // 在自定义 "All" 筛选下点击左栏中的 "Life" 节点，切回全部日子哨兵而非字符串 'All'
      onCategoryChange.mockClear();
      const railFeed = host.querySelector('[data-testid="countdown-timer-rail-feed"]') as HTMLElement;
      expect(within(railFeed).getByText('普通生活事项')).toBeInTheDocument();
      fireEvent.click(within(railFeed).getByText('普通生活事项'));
      expect(onCategoryChange).toHaveBeenCalledWith(ALL_COUNTDOWN_CATEGORY);
    } finally {
      document.body.removeChild(host);
    }
  });

  it('T07-07: renders 每年重复 tag and next occurrence target for yearly repeating countdowns', () => {
    const yearlyBirthday: Countdown = {
      id: 'yearly-bday',
      title: '周年纪念日',
      targetDate: '2020-10-01',
      isAllDay: true,
      repeatYearly: true,
      category: 'Memorial',
      createdAt: '2020-01-01T00:00:00.000Z',
    };

    render(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[yearlyBirthday]}
          filteredCountdowns={[yearlyBirthday]}
          settings={null}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={vi.fn()}
          onAdd={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      </AntdApp>,
    );

    const focusCard = screen.getByTestId('countdown-feature-card');
    expect(focusCard).toHaveTextContent('每年重复');
    expect(focusCard).toHaveTextContent('倒计时');
    expect(focusCard).toHaveTextContent('2026 年 10 月 1 日');
    expect(screen.getByTestId('countdown-feature-days')).toHaveTextContent('26');
  });

  it('T07-13: computes with live dayjs immediately on first frame when active flips back to true', () => {
    vi.setSystemTime(new Date(2026, 7, 4, 10, 0, 0));
    const timedItem: Countdown = {
      id: 'timed-live',
      title: '精准秒表节点',
      targetDate: '2026-08-04 10:01:00',
      category: 'Work',
      createdAt: '2026-08-04 09:59:00',
    };

    const { rerender } = render(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[timedItem]}
          filteredCountdowns={[timedItem]}
          settings={null}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={vi.fn()}
          onAdd={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          active
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('countdown-feature-days')).toHaveTextContent('1');

    // 切走失活并推进时钟 45 秒（仅剩 15 秒）
    rerender(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[timedItem]}
          filteredCountdowns={[timedItem]}
          settings={null}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={vi.fn()}
          onAdd={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          active={false}
        />
      </AntdApp>,
    );

    vi.setSystemTime(new Date(2026, 7, 4, 10, 0, 45));

    // 切回 active=true 的首帧即刻显示 15 秒，不闪现离开前的 1 分钟
    rerender(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[timedItem]}
          filteredCountdowns={[timedItem]}
          settings={null}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={vi.fn()}
          onAdd={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          active
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('countdown-feature-days')).toHaveTextContent('15');
  });

  it('T07-15: clears selectedId when countdowns becomes empty and uses 已过去 for past anniversary/birthday rows', () => {
    const pastBirthday: Countdown = {
      id: 'past-birthday',
      title: '去年生日',
      targetDate: '2026-08-01',
      isAllDay: true,
      category: 'Birthday',
      createdAt: '2026-07-01T00:00:00.000Z',
    };
    const pastExam: Countdown = {
      id: 'past-exam',
      title: '期末考试',
      targetDate: '2026-08-10',
      isAllDay: true,
      category: 'Exam',
      createdAt: '2026-07-01T00:00:00.000Z',
    };

    const { rerender } = render(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[pastBirthday, pastExam]}
          filteredCountdowns={[pastBirthday, pastExam]}
          settings={null}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={vi.fn()}
          onAdd={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('countdown-record-past-birthday')).toHaveTextContent('已过去');
    expect(screen.getByTestId('countdown-record-past-exam')).toHaveTextContent('已达成');

    // 手动选中第二项 past-birthday（列表按已过天数升序，past-exam 26天前在前，past-birthday 35天前在后）
    fireEvent.click(screen.getByTestId('countdown-record-past-birthday'));
    expect(screen.getByTestId('countdown-feature-card')).toHaveTextContent('去年生日');

    // 列表清空后 selectedId 随之重置，后续再加入新列表时默认落回首项（past-exam）而非旧 selectedId
    rerender(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[]}
          filteredCountdowns={[]}
          settings={null}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={vi.fn()}
          onAdd={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      </AntdApp>,
    );
    expect(screen.getByTestId('countdown-feature-empty')).toBeInTheDocument();

    rerender(
      <AntdApp>
        <CountdownTimerScene
          countdowns={[pastBirthday, pastExam]}
          filteredCountdowns={[pastBirthday, pastExam]}
          settings={null}
          selectedCategory={ALL_COUNTDOWN_CATEGORY}
          onCategoryChange={vi.fn()}
          onAdd={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      </AntdApp>,
    );
    expect(screen.getByTestId('countdown-feature-card')).toHaveTextContent('期末考试');
  });
});
