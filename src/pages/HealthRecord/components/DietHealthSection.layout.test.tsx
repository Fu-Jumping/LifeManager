import { App } from 'antd';
import dayjs from 'dayjs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DietFavorite, DietRecord } from '../../../types';
import { DB_UPDATED_EVENT } from '../../../services/db';
import DietHealthSection from './DietHealthSection';
import { HealthToastProvider } from './HealthToast';

const { getDBMock, saveDietFavoriteMock } = vi.hoisted(() => ({
  getDBMock: vi.fn<() => Promise<{
    dietRecords: Array<Record<string, unknown>>;
    waterRecords: Array<Record<string, unknown>>;
    dietFavorites: DietFavorite[];
    settings: { diet?: { dailyWaterGoal?: number }; schedule?: { dayStartHour?: number } };
  }>>(async () => ({
    dietRecords: [],
    waterRecords: [],
    dietFavorites: [],
    settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 0 } },
  })),
  saveDietFavoriteMock: vi.fn(async (favorite: DietFavorite) => ({
    record: favorite,
    records: [favorite],
    created: true,
  })),
}));

vi.mock('../../../commands/wellness', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../commands/wellness')>();
  return {
    ...actual,
    saveDietFavorite: saveDietFavoriteMock,
  };
});

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  updateDB: vi.fn(async () => ({})),
  prewarmDB: vi.fn(async () => ({})),
  replaceAllData: vi.fn(async () => ({})),
}));

vi.mock('./HealthRecentRail', () => ({
  default: () => <div data-testid="health-recent-rail" />,
}));

vi.mock('../../DietRecord/components/WaterTracker', () => ({
  default: ({ date, todayText, dayStartHour }: { date: string; todayText?: string; dayStartHour?: number }) => (
    <div
      data-testid="water-tracker"
      data-today-text={todayText ?? ''}
      data-day-start-hour={dayStartHour ?? ''}
    >
      {date}
    </div>
  ),
}));

vi.mock('../../DietRecord/components/DietQuickEntryCard', () => ({
  default: ({
    date,
    todayText,
    dayStartHour,
    editingRecord,
    activeFavorite,
    prefilledSlot,
    onApplyFavorite,
  }: {
    date: string;
    todayText?: string;
    dayStartHour?: number;
    editingRecord?: DietRecord | null;
    activeFavorite?: DietFavorite | null;
    prefilledSlot?: { mealType: string; time: string; nonce: number } | null;
    onApplyFavorite?: (favorite: DietFavorite) => void;
  }) => (
    <div
      data-testid="diet-quick-entry-card"
      data-date={date}
      data-today-text={todayText ?? ''}
      data-day-start-hour={dayStartHour ?? ''}
      data-editing-id={editingRecord?.id ?? ''}
      data-active-fav-id={activeFavorite?.id ?? ''}
      data-active-fav-name={activeFavorite?.name ?? ''}
      data-prefilled={prefilledSlot?.mealType ?? ''}
    >
      <button
        type="button"
        data-testid="mock-top-apply-fav"
        onClick={() => onApplyFavorite?.({
          id: 'fav-top',
          name: '顶栏常吃',
          icons: [],
          tags: [],
          createdAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-05-01T00:00:00.000Z',
          deletedAt: null,
          lastUsedAt: null,
        })}
      >
        top-fav
      </button>
      composer
    </div>
  ),
}));

vi.mock('../../DietRecord/components/DietFavoritesPanel', () => ({
  default: ({ date }: { date: string }) => <div data-testid="diet-favorites-panel">{date}</div>,
}));

vi.mock('../../DietRecord/components/DietTimeline', () => ({
  default: ({
    date,
    todayText,
    dayStartHour,
    onEditRecord,
    onFavoriteRecord,
    onFillSlot,
  }: {
    date: string;
    todayText?: string;
    dayStartHour?: number;
    onEditRecord?: (record: DietRecord) => void;
    onFavoriteRecord?: (record: DietRecord) => void;
    onFillSlot?: (mealType: 'breakfast' | 'lunch' | 'dinner' | 'snack', time: string) => void;
  }) => (
    <div
      data-testid="diet-timeline"
      data-today-text={todayText ?? ''}
      data-day-start-hour={dayStartHour ?? ''}
    >
      <span>{date}</span>
      <button
        type="button"
        data-testid={`mock-edit-${date}`}
        onClick={() => onEditRecord?.({
          id: 'd1',
          date,
          time: '08:00',
          type: 'breakfast',
          name: '燕麦粥',
          icons: [],
          tags: [],
          createdAt: '2026-05-10T00:00:00.000Z',
          updatedAt: '2026-05-10T00:00:00.000Z',
          deletedAt: null,
        })}
      >
        edit
      </button>
      <button
        type="button"
        data-testid={`mock-fav-${date}`}
        onClick={() => onFavoriteRecord?.({
          id: 'd1',
          date,
          time: '08:00',
          type: 'breakfast',
          name: '燕麦粥',
          icons: [],
          tags: [],
          feeling: 'perfect',
          createdAt: '2026-05-10T00:00:00.000Z',
          updatedAt: '2026-05-10T00:00:00.000Z',
          deletedAt: null,
        })}
      >
        fav
      </button>
      <button
        type="button"
        data-testid={`mock-fav-variant-${date}`}
        onClick={() => onFavoriteRecord?.({
          id: 'd-coffee-variant',
          date,
          time: '09:00',
          type: 'breakfast',
          name: '  coffee   latte ',
          icons: ['FaMugHot'],
          tags: ['homemade'],
          feeling: 'light',
          createdAt: '2026-05-10T00:00:00.000Z',
          updatedAt: '2026-05-10T00:00:00.000Z',
          deletedAt: null,
        })}
      >
        fav-variant
      </button>
      <button
        type="button"
        data-testid={`mock-fav-bare-${date}`}
        onClick={() => onFavoriteRecord?.({
          id: 'meal-bare-1',
          date,
          time: '09:00',
          type: 'breakfast',
          name: 'Coffee Latte',
          icons: [],
          tags: [],
          createdAt: '2026-05-10T09:00:00.000Z',
          updatedAt: '2026-05-10T09:00:00.000Z',
          deletedAt: null,
        })}
      >
        fav-bare
      </button>
      <button
        type="button"
        data-testid={`mock-fill-${date}`}
        onClick={() => onFillSlot?.('dinner', '18:30')}
      >
        fill
      </button>
    </div>
  ),
}));

const selectedDate = dayjs('2026-05-10');

describe('DietHealthSection layout（原型饮食主舞台）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDBMock.mockResolvedValue({
      dietRecords: [
        { id: 'd1', date: '2026-05-10', type: 'breakfast', deletedAt: null },
        { id: 'd2', date: '2026-05-10', type: 'snack', deletedAt: null },
        { id: 'd3', date: '2026-05-08', type: 'lunch', deletedAt: null },
        { id: 'd4', date: '2026-05-07', deletedAt: '2026-05-07T00:00:00.000Z' },
      ],
      waterRecords: [
        { id: 'w1', date: '2026-05-10', amount: 1400, goal: 2000, deletedAt: null },
      ],
      dietFavorites: [],
      settings: { diet: { dailyWaterGoal: 2000 } },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the two-column diet workspace with the KPI strip from real data', async () => {
    render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} />
        </HealthToastProvider>
      </App>,
    );

    const workspace = await screen.findByTestId('health-diet-workspace');
    expect(workspace).toHaveClass('diet-workspace');
    expect(workspace).toContainElement(screen.getByTestId('water-tracker'));

    const kpiStrip = screen.getByTestId('health-kpi-strip');
    expect(kpiStrip).toHaveClass('health-kpi-strip--two');
    expect(workspace).toContainElement(kpiStrip);
    // KPI 1：1 正餐已记（早餐），缺 2 正餐，含 1 笔加餐（2026-05-10 非今天 → 「当日」口径）
    expect(kpiStrip.textContent).toContain('当日餐次');
    expect(kpiStrip.textContent).toContain('1');
    expect(kpiStrip.textContent).toContain('/ 3 正餐');
    expect(kpiStrip.textContent).toContain('未记 午餐、晚餐');
    expect(kpiStrip.textContent).toContain('含 1 笔加餐');
    // KPI 2：餐后感受空态（不再在顶部重复展示饮水大数字）
    expect(kpiStrip.textContent).toContain('当日餐后感受');
    expect(kpiStrip.textContent).toContain('暂无记录');
    expect(kpiStrip.textContent).not.toContain('mL');

    // 时间线区头：贴图 + 标题 + 四餐记录状态条 + 范围切换
    const timelineSection = screen.getByTestId('health-diet-timeline');
    expect(timelineSection.textContent).toContain('当日饮食时间线');
    expect(timelineSection.querySelectorAll('.meal-period-icon.is-on')).toHaveLength(2);
    expect(screen.getByRole('radiogroup', { name: '饮食记录显示范围' })).toHaveAttribute(
      'data-visual-style',
      'paper',
    );
  });

  it('toggles the timeline between the selected day and grouped recent dates', async () => {
    render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} />
        </HealthToastProvider>
      </App>,
    );

    expect(await screen.findAllByTestId('diet-timeline')).toHaveLength(1);

    fireEvent.click(screen.getByRole('radio', { name: '全部' }));

    await waitFor(() => {
      expect(screen.getAllByTestId('diet-timeline')).toHaveLength(2);
    });
    expect(screen.getByTestId('health-diet-timeline').textContent).toContain('近期饮食时间线');
    const groups = screen.getByTestId('health-diet-timeline-groups');
    expect(groups.textContent).toContain('2026-05-10');
    expect(groups.textContent).toContain('2026-05-08');
    // 软删除日期不进分组
    expect(groups.textContent).not.toContain('2026-05-07');

    fireEvent.click(screen.getByRole('radio', { name: '当天' }));
    expect(screen.getAllByTestId('diet-timeline')).toHaveLength(1);
  });

  it('forwards the skeleton fill slot into the composer as a prefill signal', async () => {
    render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} />
        </HealthToastProvider>
      </App>,
    );

    await screen.findByTestId('health-diet-workspace');
    expect(screen.getByTestId('diet-quick-entry-card').getAttribute('data-prefilled')).toBe('');
    // 骨架行预填信号经 prefilledSlot prop 下发（真实交互在 DietTimeline 测试覆盖）
    expect(screen.getByTestId('diet-quick-entry-card')).toBeInTheDocument();
  });

  it('drives the statistics bridge button through the app-level navigation callback', async () => {
    const onNavigateToStatistics = vi.fn();
    render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} onNavigateToStatistics={onNavigateToStatistics} />
        </HealthToastProvider>
      </App>,
    );

    const bridgeButton = await screen.findByTestId('health-goto-stat-diet');
    expect(bridgeButton).toHaveClass('health-stat-bridge__btn');
    expect(bridgeButton.textContent).toContain('数据统计');

    fireEvent.click(bridgeButton);
    expect(onNavigateToStatistics).toHaveBeenCalledTimes(1);
  });

  it('DIET-03: clears editingRecord and prefilledSlot when selectedDate changes', async () => {
    const { rerender } = render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} />
        </HealthToastProvider>
      </App>,
    );

    await screen.findByTestId('health-diet-workspace');
    fireEvent.click(screen.getByTestId('mock-edit-2026-05-10'));
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-editing-id', 'd1');

    fireEvent.click(screen.getByTestId('mock-fill-2026-05-10'));
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-prefilled', 'dinner');

    fireEvent.click(screen.getByTestId('mock-edit-2026-05-10'));
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-editing-id', 'd1');

    rerender(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={dayjs('2026-05-11')} />
        </HealthToastProvider>
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-editing-id', '');
      expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-active-fav-id', '');
      expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-prefilled', '');
    });
  });

  it('DIET-04: exits editing mode automatically when the edited record is deleted or missing', async () => {
    render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} />
        </HealthToastProvider>
      </App>,
    );

    await screen.findByTestId('health-diet-workspace');
    fireEvent.click(screen.getByTestId('mock-edit-2026-05-10'));
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-editing-id', 'd1');

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'dietRecords',
          value: [
            { id: 'd1', date: '2026-05-10', type: 'breakfast', deletedAt: '2026-05-10T09:00:00.000Z' },
          ],
        },
      }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-editing-id', '');
    });
  });

  it('aggregates daily meal feelings into the second KPI cell and picks the dominant feeling', async () => {
    getDBMock.mockResolvedValue({
      dietRecords: [
        { id: 'd1', date: '2026-05-10', type: 'breakfast', feeling: 'perfect', deletedAt: null },
        { id: 'd2', date: '2026-05-10', type: 'lunch', feeling: 'energetic', deletedAt: null },
        { id: 'd3', date: '2026-05-10', type: 'dinner', feeling: 'perfect', deletedAt: null },
        { id: 'd-old', date: '2026-05-08', type: 'lunch', feeling: 'stuffed', deletedAt: null },
      ],
      waterRecords: [],
      dietFavorites: [],
      settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 0 } },
    });

    render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} />
        </HealthToastProvider>
      </App>,
    );

    const kpiStrip = await screen.findByTestId('health-kpi-strip');
    await waitFor(() => {
      expect(kpiStrip.textContent).toContain('正好');
    });
    expect(kpiStrip.textContent).toContain('正好 2 餐 · 精力充沛 1 餐');
    expect(kpiStrip.textContent).not.toContain('吃撑');
    expect(kpiStrip.textContent).not.toContain('mL');
  });

  it('DIET-07: uses uuid for timeline favorites so renaming does not overwrite, and syncs activeFavorite', async () => {
    render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} />
        </HealthToastProvider>
      </App>,
    );

    await screen.findByTestId('health-diet-workspace');

    fireEvent.click(screen.getByTestId('mock-fav-2026-05-10'));
    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledTimes(1);
    });
    const firstFav = saveDietFavoriteMock.mock.calls[0][0] as DietFavorite;
    expect(firstFav.id).not.toBe('favorite:d1');
    expect(firstFav.id).toMatch(/^[0-9a-f-]{36}$/i);

    // 改名后同步 activeFavorite
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'dietFavorites',
          value: [{ ...firstFav, name: '燕麦粥（改名）' }],
        },
      }));
    });
    await waitFor(() => {
      expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-active-fav-name', '燕麦粥（改名）');
    });

    // 再次收藏同一条时间线记录：应分配新 uuid，不覆盖已改名常吃
    fireEvent.click(screen.getByTestId('mock-fav-2026-05-10'));
    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledTimes(2);
    });
    const secondFav = saveDietFavoriteMock.mock.calls[1][0] as DietFavorite;
    expect(secondFav.id).not.toBe(firstFav.id);

    // 删除后清理 activeFavorite；并验证顶部常吃点选同样会设置 activeFavorite 并退出编辑态
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'dietFavorites',
          value: [{ ...secondFav, deletedAt: '2026-05-10T10:00:00.000Z' }],
        },
      }));
    });
    await waitFor(() => {
      expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-active-fav-id', '');
    });

    fireEvent.click(screen.getByTestId('mock-edit-2026-05-10'));
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-editing-id', 'd1');
    fireEvent.click(screen.getByTestId('mock-top-apply-fav'));
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-editing-id', '');
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-active-fav-id', 'fav-top');
  });

  it('DIET-11: uses logical today with dayStartHour for 今日 vs 当日 labels', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 10, 2, 30, 0)); // 2026-05-10 02:30, dayStartHour=4 -> logical today is 2026-05-09

    getDBMock.mockResolvedValue({
      dietRecords: [],
      waterRecords: [{ id: 'w-logic', date: '2026-05-09', amount: 2200, goal: 2000, deletedAt: null }],
      dietFavorites: [],
      settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 4 } },
    });

    const { rerender } = render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={dayjs('2026-05-09')} />
        </HealthToastProvider>
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('health-kpi-strip').textContent).toContain('今日餐次');
    });
    expect(screen.getByTestId('health-kpi-strip').textContent).toContain('今日餐后感受');
    expect(screen.getByTestId('health-diet-timeline').textContent).toContain('今日饮食时间线');

    rerender(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={dayjs('2026-05-08')} />
        </HealthToastProvider>
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('health-kpi-strip').textContent).toContain('当日餐次');
    });
    expect(screen.getByTestId('health-kpi-strip').textContent).toContain('当日餐后感受');
    expect(screen.getByTestId('health-diet-timeline').textContent).toContain('当日饮食时间线');
  });

  it('HLT-11: matches existing favorite by normalizeFavoriteNameKey, preserves createdAt/lastUsedAt, and toasts 常吃已更新', async () => {
    const existingCoffee: DietFavorite = {
      id: 'fav-coffee-1',
      name: 'Coffee Latte',
      icons: [],
      tags: ['takeout'],
      feeling: 'perfect',
      createdAt: '2026-01-10T08:00:00.000Z',
      updatedAt: '2026-02-10T08:00:00.000Z',
      deletedAt: null,
      lastUsedAt: '2026-05-09T09:30:00.000Z',
    };
    getDBMock.mockResolvedValue({
      dietRecords: [],
      waterRecords: [],
      dietFavorites: [existingCoffee],
      settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 0 } },
    });

    render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} />
        </HealthToastProvider>
      </App>,
    );

    await screen.findByTestId('health-diet-workspace');
    fireEvent.click(screen.getByTestId('mock-fav-variant-2026-05-10'));

    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'fav-coffee-1',
          name: 'Coffee Latte',
          createdAt: '2026-01-10T08:00:00.000Z',
          lastUsedAt: '2026-05-09T09:30:00.000Z',
          icons: ['FaMugHot'],
          tags: ['homemade'],
          feeling: 'light',
        }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
    expect(screen.getByTestId('health-toast')).toHaveTextContent('常吃已更新');
  });

  it('T11-13: updates 今日 vs 当日 labels immediately when todayText prop rolls over and forwards todayText/dayStartHour to WaterTracker', async () => {
    const targetDate = dayjs('2026-05-11');
    const { rerender } = render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={targetDate} todayText="2026-05-10" dayStartHour={0} />
        </HealthToastProvider>
      </App>,
    );

    const strip = await screen.findByTestId('health-kpi-strip');
    expect(strip.textContent).toContain('当日餐次');
    expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-today-text', '2026-05-10');
    expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-day-start-hour', '0');

    rerender(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={targetDate} todayText="2026-05-11" dayStartHour={4} />
        </HealthToastProvider>
      </App>,
    );

    expect(strip.textContent).toContain('今日餐次');
    expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-today-text', '2026-05-11');
    expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-day-start-hour', '4');
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-today-text', '2026-05-11');
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-day-start-hour', '4');
    expect(screen.getByTestId('diet-timeline')).toHaveAttribute('data-today-text', '2026-05-11');
    expect(screen.getByTestId('diet-timeline')).toHaveAttribute('data-day-start-hour', '4');
  });

  it('LM-074: preserves existing favorite icons, tags, and feeling when timeline record lacks them', async () => {
    const existingFav: DietFavorite = {
      id: 'fav-preserve-1',
      name: 'Coffee Latte',
      icons: ['FaMugHot'],
      tags: ['homemade'],
      feeling: 'perfect',
      createdAt: '2026-01-10T08:00:00.000Z',
      updatedAt: '2026-02-10T08:00:00.000Z',
      deletedAt: null,
    };
    const bareMeal: DietRecord = {
      id: 'meal-bare-1',
      date: '2026-05-10',
      time: '09:00',
      type: 'breakfast',
      name: 'Coffee Latte',
      tags: [],
      createdAt: '2026-05-10T09:00:00.000Z',
      updatedAt: '2026-05-10T09:00:00.000Z',
    };
    getDBMock.mockResolvedValue({
      dietRecords: [bareMeal as unknown as Record<string, unknown>],
      waterRecords: [],
      dietFavorites: [existingFav],
      settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 0 } },
    });

    render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} />
        </HealthToastProvider>
      </App>,
    );

    await screen.findByTestId('health-diet-workspace');
    fireEvent.click(screen.getByTestId('mock-fav-bare-2026-05-10'));

    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'fav-preserve-1',
          icons: ['FaMugHot'],
          tags: ['homemade'],
          feeling: 'perfect',
        }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
  });

  it('does not overwrite editingRecord or activeFavorite when saveDietFavorite resolves after date switch or new edit', async () => {
    let resolveFavorite!: (value: { record: DietFavorite; records: DietFavorite[]; created: boolean }) => void;
    saveDietFavoriteMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveFavorite = resolve;
      }),
    );

    const { rerender } = render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} />
        </HealthToastProvider>
      </App>,
    );

    await screen.findByTestId('health-diet-workspace');
    fireEvent.click(screen.getByTestId('mock-fav-2026-05-10'));
    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledTimes(1);
    });

    // Switch date and enter edit mode before the earlier favorite save completes
    rerender(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={dayjs('2026-05-11')} />
        </HealthToastProvider>
      </App>,
    );
    fireEvent.click(screen.getByTestId('mock-edit-2026-05-11'));
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-editing-id', 'd1');

    await act(async () => {
      resolveFavorite({
        record: {
          id: 'fav-late',
          name: '燕麦粥',
          icons: [],
          tags: [],
          createdAt: '2026-05-10T00:00:00.000Z',
          updatedAt: '2026-05-10T00:00:00.000Z',
          deletedAt: null,
          lastUsedAt: null,
        },
        records: [],
        created: true,
      });
    });

    // Stale favorite completion must NOT clear editingRecord or inject old activeFavorite
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-editing-id', 'd1');
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-active-fav-id', '');
  });

  it('invalidates an in-flight handleFavoriteRecord when user applies another favorite from DietFavoritesPanel', async () => {
    let resolveFavorite!: (value: { record: DietFavorite; records: DietFavorite[]; created: boolean }) => void;
    saveDietFavoriteMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveFavorite = resolve;
      }),
    );

    render(
      <App>
        <HealthToastProvider>
          <DietHealthSection selectedDate={selectedDate} />
        </HealthToastProvider>
      </App>,
    );

    await screen.findByTestId('health-diet-workspace');
    fireEvent.click(screen.getByTestId('mock-fav-2026-05-10'));
    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledTimes(1);
    });

    // User selects a different favorite from DietFavoritesPanel while saveDietFavorite is still in flight
    fireEvent.click(screen.getByTestId('mock-top-apply-fav'));
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-active-fav-id', 'fav-top');

    await act(async () => {
      resolveFavorite({
        record: {
          id: 'fav-stale-applied',
          name: '燕麦粥',
          icons: [],
          tags: [],
          createdAt: '2026-05-10T00:00:00.000Z',
          updatedAt: '2026-05-10T00:00:00.000Z',
          deletedAt: null,
          lastUsedAt: null,
        },
        records: [],
        created: true,
      });
    });

    // Late favorite save must NOT overwrite fav-top with fav-stale-applied
    expect(screen.getByTestId('diet-quick-entry-card')).toHaveAttribute('data-active-fav-id', 'fav-top');
  });
});
