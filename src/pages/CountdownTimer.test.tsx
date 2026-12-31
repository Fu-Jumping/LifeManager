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
      const confirmBirthdayDelete = await screen.findByRole('button', { name: /^删\s*除$/ });
      fireEvent.click(confirmBirthdayDelete);

      await waitFor(() => {
        expect(within(filterGroup).getByRole('button', { name: /全部日子/ })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('countdown-record-c-other')).toBeInTheDocument();
        expect(screen.getByTestId('countdown-record-c-work')).toBeInTheDocument();
      });
      // UI 删除以软删除墓碑落库，不销毁记录
      expect(currentCountdowns.find((item) => item.id === 'c-birthday')?.deletedAt).toEqual(expect.any(String));

      // 再验证 DB_UPDATED_EVENT 移除了当前分类时同样重置回 All
      fireEvent.click(within(filterGroup).getByRole('button', { name: /其他/ }));
      expect(screen.queryByTestId('countdown-record-c-work')).toBeNull();

      act(() => {
        window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'countdowns',
            value: currentCountdowns.filter((item) => item.id !== 'c-other'),
          },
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
    // 2026-08-09 (1 day ago) 排在 2026-08-04 10:00 (5 days 14 hours ago) 前；TM-40 定时节点保留小时数。
    expect(rows[0].textContent).toContain('1天');
    expect(rows[1].textContent).toContain('5天14小时前');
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

  it('STOR-9: filters soft-deleted items on live DB_UPDATED_EVENT and preserves existing tombstones during UI create/delete', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 1, 10, 0, 0));

    const aiDeletedTombstone: Countdown = {
      id: 'c-ai-deleted',
      title: 'AI 已删倒数日',
      targetDate: '2026-08-18 00:00:00',
      category: 'Work',
      createdAt: '2026-08-01T08:00:00.000Z',
      updatedAt: '2026-08-01T09:00:00.000Z',
      deletedAt: '2026-08-01T09:00:00.000Z',
    };

    let currentCountdowns: Countdown[] = [
      {
        id: 'c-live-1',
        title: '答辩节点',
        targetDate: '2026-08-10 00:00:00',
        category: 'Work',
        createdAt: '2026-08-01T08:00:00.000Z',
        updatedAt: '2026-08-01T08:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'c-live-2',
        title: '待 AI 删除节点',
        targetDate: '2026-08-12 00:00:00',
        category: 'Life',
        createdAt: '2026-08-01T08:00:00.000Z',
        updatedAt: '2026-08-01T08:00:00.000Z',
        deletedAt: null,
      },
      aiDeletedTombstone,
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

    render(
      <AntdApp>
        <CountdownTimer />
      </AntdApp>,
    );

    await screen.findByTestId('countdown-record-c-live-1');
    expect(screen.getByTestId('countdown-record-c-live-2')).toBeInTheDocument();
    expect(screen.queryByTestId('countdown-record-c-ai-deleted')).toBeNull();

    // 1. 模拟 AI 软删 c-live-2 后广播含完整墓碑的 db:updated：UI 必须立即隐藏被软删项，不得渲染墓碑
    const live2Tombstone: Countdown = {
      ...currentCountdowns[1],
      updatedAt: '2026-08-01T10:05:00.000Z',
      deletedAt: '2026-08-01T10:05:00.000Z',
    };
    currentCountdowns = [currentCountdowns[0], live2Tombstone, aiDeletedTombstone];

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: { key: 'countdowns', value: currentCountdowns },
      }));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('countdown-record-c-live-2')).toBeNull();
      expect(screen.queryByTestId('countdown-record-c-ai-deleted')).toBeNull();
      expect(screen.getByTestId('countdown-record-c-live-1')).toBeInTheDocument();
    });

    // 2. 在 UI 中新建倒数日：写回集合必须完整保留两个软删除墓碑供 AI 撤销使用
    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:project-companion-create', {
        detail: { section: 'countdowns' },
      }));
    });
    const titleInput = await screen.findByPlaceholderText('例如：期末考试、纪念日');
    fireEvent.change(titleInput, { target: { value: 'UI 新建日子' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(within(screen.getByTestId('countdown-timer-scene-records')).getByText('UI 新建日子')).toBeInTheDocument();
    });
    expect(currentCountdowns.find((item) => item.id === 'c-ai-deleted')).toEqual(aiDeletedTombstone);
    expect(currentCountdowns.find((item) => item.id === 'c-live-2')).toEqual(live2Tombstone);
    expect(screen.queryByTestId('countdown-record-c-ai-deleted')).toBeNull();
    expect(screen.queryByTestId('countdown-record-c-live-2')).toBeNull();

    // 3. 在 UI 中删除 c-live-1：经 Popconfirm 确认后以软删方式保存且保留既有墓碑
    fireEvent.click(screen.getByRole('button', { name: '删除答辩节点' }));
    const confirmLive1Delete = await screen.findByRole('button', { name: /^删\s*除$/ });
    fireEvent.click(confirmLive1Delete);

    await waitFor(() => {
      expect(screen.queryByTestId('countdown-record-c-live-1')).toBeNull();
    });
    expect(currentCountdowns.find((item) => item.id === 'c-live-1')?.deletedAt).toEqual(expect.any(String));
    expect(currentCountdowns.find((item) => item.id === 'c-ai-deleted')).toEqual(aiDeletedTombstone);
    expect(currentCountdowns.find((item) => item.id === 'c-live-2')).toEqual(live2Tombstone);
  });

  it('TASKS-8: all-day countdown row aligns remaining days and elapsed progress bar with dayStartHour at 02:00', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 4, 10, 2, 0, 0));

    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      countdowns: [
        {
          id: 'c-daystart-8',
          title: '逻辑明天答辩',
          targetDate: '2026-05-10',
          isAllDay: true,
          category: 'Work',
          createdAt: '2026-05-01',
        },
      ],
      settings: {
        ...defaultSettings,
        schedule: { dayStartHour: 4 },
      },
    });

    render(
      <AntdApp>
        <CountdownTimer />
      </AntdApp>,
    );

    const row = await screen.findByTestId('countdown-record-c-daystart-8');
    expect(row.textContent).toContain('1天后');
    expect(row.textContent).toContain('已过 8 / 9 天');
    expect(row.textContent).not.toContain('已过 9 / 9 天');
    const trackFill = row.querySelector('.pc-cd-row__track > span') as HTMLElement | null;
    expect(trackFill).not.toBeNull();
    expect(trackFill?.style.inlineSize).not.toBe('100%');
  });

  it('TASKS-9: filters a custom category named "All" without colliding with or double-highlighting "全部日子"', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 1, 10, 0, 0));

    let currentCountdowns: Countdown[] = [
      {
        id: 'c-custom-all',
        title: '自定义All节点',
        targetDate: '2026-08-10 00:00:00',
        category: 'All',
        createdAt: '2026-08-01 00:00:00',
      },
      {
        id: 'c-life',
        title: '生活节点',
        targetDate: '2026-08-12 00:00:00',
        category: 'Life',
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

      await screen.findByTestId('countdown-record-c-custom-all');
      expect(screen.getByTestId('countdown-record-c-life')).toBeInTheDocument();

      const filterGroup = host.querySelector('[aria-label="重要日子分类筛选"]') as HTMLElement;
      const allSentinelBtn = within(filterGroup).getByRole('button', { name: /全部日子/ });
      const customAllBtn = within(filterGroup).getByRole('button', { name: /^All/ });

      // 初始仅高亮「全部日子」，自定义分类 "All" 不应同时高亮
      expect(allSentinelBtn).toHaveAttribute('aria-pressed', 'true');
      expect(customAllBtn).toHaveAttribute('aria-pressed', 'false');

      // 点击自定义分类 "All"：仅高亮 "All" 并精确滤出该分类事项
      fireEvent.click(customAllBtn);
      expect(allSentinelBtn).toHaveAttribute('aria-pressed', 'false');
      expect(customAllBtn).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('countdown-record-c-custom-all')).toBeInTheDocument();
      expect(screen.queryByTestId('countdown-record-c-life')).toBeNull();

      // 点回「全部日子」：重新展示全部事项且取消 "All" 高亮
      fireEvent.click(allSentinelBtn);
      expect(allSentinelBtn).toHaveAttribute('aria-pressed', 'true');
      expect(customAllBtn).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('countdown-record-c-custom-all')).toBeInTheDocument();
      expect(screen.getByTestId('countdown-record-c-life')).toBeInTheDocument();
    } finally {
      document.body.removeChild(host);
    }
  });

  it('resets dayStartHour when DB_UPDATED_EVENT clears settings to null', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 4, 10, 2, 0, 0));

    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      countdowns: [
        {
          id: 'c-reset-settings',
          title: '设置清空节点',
          targetDate: '2026-05-10',
          isAllDay: true,
          category: 'Work',
          createdAt: '2026-05-01',
        },
      ],
      settings: {
        ...defaultSettings,
        schedule: { dayStartHour: 4 },
      },
    });

    render(
      <AntdApp>
        <CountdownTimer />
      </AntdApp>,
    );

    const row = await screen.findByTestId('countdown-record-c-reset-settings');
    expect(row.textContent).toContain('1天后');

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: { key: 'settings', value: null },
      }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('countdown-record-c-reset-settings').textContent).not.toContain('1天后');
    });
  });
});
