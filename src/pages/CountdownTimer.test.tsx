import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Countdown, DBData } from '../types';
import CountdownTimer from './CountdownTimer';
import { DB_UPDATED_EVENT, getDB, updateDB } from '../services/db';

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

const defaultSettings: DBData['settings'] = {
  general: {},
  schedule: {},
  focus: {},
  notifications: {},
  interface: {},
  diet: {},
} as DBData['settings'];

describe('CountdownTimer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      countdowns: [],
      settings: defaultSettings,
    });
    (updateDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // 决策 P-11：原型顶栏/空态主按钮为 DSButton primary（铁律 6 禁亮蓝胶囊），
  // 子页内新建入口收敛到空态创建按钮，断言改写为 lm-ds-btn--primary + 文字 + 加号图标。
  it('renders the create-countdown action as the paper primary button inside the empty state', async () => {
    render(
      <AntdApp>
        <CountdownTimer />
      </AntdApp>,
    );

    const button = await screen.findByRole('button', { name: /新建重要日子/ });

    await waitFor(() => {
      expect(button.className).toContain('lm-ds-btn--primary');
      expect(button.textContent).toContain('新建重要日子');
      expect(button.querySelector('svg[data-figma-icon="plus"]')).not.toBeNull();
      expect(button.className).not.toContain('ant-btn-round');
    });
  });

  it('filters Other category accurately, resets to All when filtered category becomes empty, and jumps via rail feed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 1, 10, 0, 0));

    let currentCountdowns: Countdown[] = [
      {
        id: 'c-other',
        title: '其他分类事项',
        targetDate: '2026-08-10 00:00:00',
        category: 'Other',
        createdAt: '2026-08-01 00:00:00',
      },
      {
        id: 'c-birthday',
        title: '朋友生日',
        targetDate: '2026-08-12 00:00:00',
        category: 'Birthday',
        createdAt: '2026-08-01 00:00:00',
      },
      {
        id: 'c-work',
        title: '项目里程碑',
        targetDate: '2026-08-15 00:00:00',
        category: 'Work',
        createdAt: '2026-08-01 00:00:00',
      },
    ];

    (getDB as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      countdowns: currentCountdowns,
      settings: defaultSettings,
    }));
    (updateDB as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (key: string, value: unknown) => {
      if (key === 'countdowns' && Array.isArray(value)) {
        currentCountdowns = value as Countdown[];
      }
      return value;
    });

    const host = document.createElement('aside');
    document.body.appendChild(host);

    try {
      render(
        <AntdApp>
          <CountdownTimer railNode={host} railVisible />
        </AntdApp>,
      );

      await screen.findByTestId('countdown-record-c-other');

      // CTD-01：点击「其他」分类不应被取反滤空。
      const filterGroup = host.querySelector('[aria-label="重要日子分类筛选"]') as HTMLElement;
      fireEvent.click(within(filterGroup).getByRole('button', { name: /其他/ }));

      expect(screen.getByTestId('countdown-record-c-other')).toBeInTheDocument();
      expect(screen.queryByTestId('countdown-record-c-birthday')).toBeNull();
      expect(screen.queryByTestId('countdown-record-c-work')).toBeNull();

      // CTD-06：在「其他」筛选下点击左栏「全部节点」中的「朋友生日」，自动切回全部并选中。
      const railFeed = host.querySelector('[data-testid="countdown-timer-rail-feed"]') as HTMLElement;
      fireEvent.click(within(railFeed).getByText('朋友生日'));

      await waitFor(() => {
        expect(within(filterGroup).getByRole('button', { name: /全部日子/ })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('countdown-feature-card')).toHaveTextContent('朋友生日');
        expect(screen.getByTestId('countdown-record-c-work')).toBeInTheDocument();
      });

      // CTD-02：筛选为「生日」后删掉最后一条生日记录，自动回退「全部日子」。
      fireEvent.click(within(filterGroup).getByRole('button', { name: /生日/ }));
      expect(screen.getByTestId('countdown-record-c-birthday')).toBeInTheDocument();
      expect(screen.queryByTestId('countdown-record-c-other')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: '删除朋友生日' }));

      await waitFor(() => {
        expect(within(filterGroup).getByRole('button', { name: /全部日子/ })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('countdown-record-c-other')).toBeInTheDocument();
        expect(screen.getByTestId('countdown-record-c-work')).toBeInTheDocument();
      });

      // 再验证 DB_UPDATED_EVENT 移除了当前分类时同样重置回 All
      fireEvent.click(within(filterGroup).getByRole('button', { name: /其他/ }));
      expect(screen.queryByTestId('countdown-record-c-work')).toBeNull();

      act(() => {
        window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
          detail: { key: 'countdowns', value: [currentCountdowns[1]] },
        }));
      });

      await waitFor(() => {
        expect(within(filterGroup).getByRole('button', { name: /全部日子/ })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('countdown-record-c-work')).toBeInTheDocument();
      });
    } finally {
      document.body.removeChild(host);
    }
  });

  it('recomputes display order when crossing expiration or midnight via tick or active toggle', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date(2026, 7, 4, 10, 0, 0));

    const items: Countdown[] = [
      {
        id: 'expiring-soon',
        title: '两秒后到期',
        targetDate: '2026-08-04 10:00:02',
        category: 'Work',
        createdAt: '2026-08-04 09:00:00',
      },
      {
        id: 'later-event',
        title: '五天后节点',
        targetDate: '2026-08-09 00:00:00',
        category: 'Life',
        createdAt: '2026-08-01 00:00:00',
      },
    ];

    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      countdowns: items,
      settings: defaultSettings,
    });

    const { rerender } = render(
      <AntdApp>
        <CountdownTimer active />
      </AntdApp>,
    );

    await screen.findByTestId('countdown-record-expiring-soon');
    let rows = screen.getAllByTestId(/^countdown-record-/);
    expect(rows[0]).toHaveAttribute('data-testid', 'countdown-record-expiring-soon');
    expect(rows[1]).toHaveAttribute('data-testid', 'countdown-record-later-event');

    // CTD-10：秒级 tick 跨过到期时刻后，到期条目自动沉底。
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });

    rows = screen.getAllByTestId(/^countdown-record-/);
    expect(rows[0]).toHaveAttribute('data-testid', 'countdown-record-later-event');
    expect(rows[1]).toHaveAttribute('data-testid', 'countdown-record-expiring-soon');
    expect(rows[1].textContent).toContain('前');

    // CTD-10：失活期间跨午夜再切回 active 时，全天节点过期沉底。
    rerender(
      <AntdApp>
        <CountdownTimer active={false} />
      </AntdApp>,
    );
    vi.setSystemTime(new Date(2026, 7, 10, 0, 1, 0));
    rerender(
      <AntdApp>
        <CountdownTimer active />
      </AntdApp>,
    );

    rows = screen.getAllByTestId(/^countdown-record-/);
    // 2026-08-09 (1 day ago) 排在 2026-08-04 (5 days ago) 前，两者均已过期显示「天前」。
    expect(rows[0].textContent).toContain('1天前');
    expect(rows[1].textContent).toContain('5天前');
  });

  it('auto-switches filter to All when a newly created countdown does not match active category', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 1, 10, 0, 0));

    let currentCountdowns: Countdown[] = [
      {
        id: 'c-work-only',
        title: '工作节点',
        targetDate: '2026-08-15 00:00:00',
        category: 'Work',
        createdAt: '2026-08-01 00:00:00',
      },
    ];
    (getDB as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      countdowns: currentCountdowns,
      settings: defaultSettings,
    }));
    (updateDB as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (key: string, value: unknown) => {
      if (key === 'countdowns' && Array.isArray(value)) {
        currentCountdowns = value as Countdown[];
      }
      return value;
    });

    const host = document.createElement('aside');
    document.body.appendChild(host);

    try {
      render(
        <AntdApp>
          <CountdownTimer railNode={host} railVisible />
        </AntdApp>,
      );

      await screen.findByTestId('countdown-record-c-work-only');
      const filterGroup = host.querySelector('[aria-label="重要日子分类筛选"]') as HTMLElement;
      fireEvent.click(within(filterGroup).getByRole('button', { name: /学习\/工作/ }));

      // 通过页面事件新建默认 Life 分类节点（与当前 Work 筛选不一致）
      act(() => {
        window.dispatchEvent(new CustomEvent('lifemanager:project-companion-create', {
          detail: { section: 'countdowns' },
        }));
      });

      const titleInput = await screen.findByPlaceholderText('例如：期末考试、纪念日');
      fireEvent.change(titleInput, { target: { value: '生活新节点' } });
      fireEvent.click(screen.getByRole('button', { name: '保存' }));

      await waitFor(() => {
        expect(within(filterGroup).getByRole('button', { name: /全部日子/ })).toHaveAttribute('aria-pressed', 'true');
        expect(within(screen.getByTestId('countdown-timer-scene-records')).getByText('生活新节点')).toBeInTheDocument();
      });
    } finally {
      document.body.removeChild(host);
    }
  });
});
