import { App } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_UPDATED_EVENT } from '../../../services/db';
import type { DailyWater, DietRecord, SleepRecord } from '../../../types';
import HealthRecentRail from './HealthRecentRail';
import { HealthToastProvider } from './HealthToast';

const { getDBMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(),
}));

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

const dietRecord = (overrides: Partial<DietRecord> = {}): DietRecord => ({
  id: overrides.id ?? 'd1',
  date: overrides.date ?? '2026-05-10',
  time: overrides.time ?? '08:10',
  type: overrides.type ?? 'breakfast',
  name: overrides.name ?? '燕麦碗',
  icons: [],
  tags: [],
  createdAt: '2026-05-10T00:00:00.000Z',
  updatedAt: '2026-05-10T00:00:00.000Z',
  deletedAt: overrides.deletedAt ?? null,
});

const sleepRecord = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: overrides.id ?? 's1',
  date: overrides.date ?? '2026-05-10',
  bedTime: overrides.bedTime ?? '23:20',
  wakeTime: overrides.wakeTime ?? '07:00',
  duration: overrides.duration ?? 460,
  quality: overrides.quality ?? 4,
  tags: [],
  sleepLatencyMinutes: overrides.sleepLatencyMinutes ?? 15,
  nightAwakenings: overrides.nightAwakenings ?? 1,
  naps: overrides.naps,
  createdAt: '2026-05-10T00:00:00.000Z',
  updatedAt: '2026-05-10T07:00:00.000Z',
  deletedAt: null,
});

const waterRecord = (overrides: Partial<DailyWater> = {}): DailyWater => ({
  id: overrides.id ?? 'w1',
  date: overrides.date ?? '2026-05-10',
  amount: overrides.amount ?? 2000,
  goal: overrides.goal ?? 2000,
  goalUpdatedAt: '2026-05-10T00:00:00.000Z',
  intakes: [],
  createdAt: '2026-05-10T00:00:00.000Z',
  updatedAt: '2026-05-10T00:00:00.000Z',
  deletedAt: null,
});

const renderRail = (
  activeSection: 'diet' | 'sleep',
  onSelectDate = vi.fn(),
) => render(
  <App>
    <HealthToastProvider>
      <HealthRecentRail
        activeSection={activeSection}
        selectedDateText="2026-05-10"
        todayText="2026-05-10"
        onSelectDate={onSelectDate}
      />
    </HealthToastProvider>
  </App>,
);

describe('HealthRecentRail（左栏最近记录）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the diet week rows with meal icons, water state, and the two foot stats', async () => {
    getDBMock.mockResolvedValue({
      dietRecords: [
        dietRecord({ type: 'breakfast' }),
        dietRecord({ id: 'd2', type: 'lunch', time: '12:25' }),
        dietRecord({ id: 'd3', type: 'snack', time: '15:30' }),
      ],
      sleepRecords: [],
      waterRecords: [waterRecord({ amount: 1400 })],
      settings: { diet: { dailyWaterGoal: 2000 } },
    });

    renderRail('diet');

    const list = await screen.findByTestId('health-rail-list');
    const rows = list.querySelectorAll('[data-testid="health-side-row"]');
    expect(rows).toHaveLength(7);

    // 选中行高亮 + aria-current + 今天标记 + transient-scrollbars + 本地化餐次提示
    expect(list).toHaveClass('transient-scrollbars');
    const selectedRow = rows[0];
    expect(selectedRow).toHaveClass('is-selected');
    expect(selectedRow).toHaveAttribute('aria-current', 'date');
    expect(selectedRow.textContent).toContain('今天');
    expect(selectedRow.textContent).toContain('1400 mL');
    const mealIcons = selectedRow.querySelectorAll('.ssr-meal-icon');
    expect(mealIcons[0]).toHaveAttribute('title', '早餐 · 已记录');
    expect(mealIcons[2]).toHaveAttribute('title', '晚餐 · 未记录');

    // 栏头与栏脚统计（真实派生：7 天里只有今天有数据）
    const railContainer = list.closest('.health-rail') ?? list.parentElement?.parentElement;
    expect(railContainer?.textContent).toContain('最近饮食与饮水');
    expect(screen.getByText('7 天')).toBeInTheDocument();
    expect(screen.getByText('7 天饮水达标')).toBeInTheDocument();
    expect(screen.getByText('三餐完整天数')).toBeInTheDocument();
  });

  it('jumps the selected date when a diet rail row is clicked', async () => {
    getDBMock.mockResolvedValue({
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [],
      settings: { diet: { dailyWaterGoal: 2000 } },
    });
    const onSelectDate = vi.fn();

    renderRail('diet', onSelectDate);

    const rows = await screen.findAllByTestId('health-side-row');
    fireEvent.click(rows[2]);

    expect(onSelectDate).toHaveBeenCalledTimes(1);
    expect(onSelectDate.mock.calls[0][0]).toBe('2026-05-08');
  });

  it('renders sleep rows with stars, duration, and the sleep foot averages', async () => {
    getDBMock.mockResolvedValue({
      dietRecords: [],
      sleepRecords: [
        sleepRecord({ quality: 4, sleepLatencyMinutes: 15 }),
        sleepRecord({ id: 's2', date: '2026-05-09', bedTime: '00:10', wakeTime: '07:10', quality: 3, sleepLatencyMinutes: 20 }),
      ],
      waterRecords: [],
      settings: { diet: { dailyWaterGoal: 2000 } },
    });

    renderRail('sleep');

    const rows = await screen.findAllByTestId('health-side-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveClass('is-selected');
    // 净睡眠 = 在床 460 - 15 = 445 → 7h 25m
    expect(rows[0].textContent).toContain('7h 25m');
    expect(rows[0].textContent).toContain('23:20 → 07:00');
    expect(rows[0].querySelectorAll('.ssr-stars i.is-on')).toHaveLength(4);
    expect(rows[1].querySelectorAll('.ssr-stars i.is-on')).toHaveLength(3);

    // 默认「近14天」窗口（既有行为回归）：栏头计数显示窗口而非总数
    expect(screen.getByText('14 天')).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: '睡眠历史显示范围' })).toBeInTheDocument();
    expect(screen.getByText('7 晚均入睡')).toBeInTheDocument();
    expect(screen.getByText('7 晚均起床')).toBeInTheDocument();
    // 两晚入睡均值：(23:20=1400 + 24:10=1450) / 2 = 1425 → 23:45
    expect(screen.getByText('23:45')).toBeInTheDocument();
  });

  it('filters the sleep list between the recent-14-days window and all records', async () => {
    getDBMock.mockResolvedValue({
      dietRecords: [],
      sleepRecords: [
        sleepRecord({ quality: 4 }),
        sleepRecord({ id: 's2', date: '2026-05-09', bedTime: '00:10', wakeTime: '07:10', quality: 3, sleepLatencyMinutes: 20 }),
        // 20 天前的旧记录：近14天窗口外，切「全部」才出现
        sleepRecord({ id: 's3', date: '2026-04-20', bedTime: '22:00', wakeTime: '06:00', quality: 2, sleepLatencyMinutes: 10 }),
      ],
      waterRecords: [],
      settings: { diet: { dailyWaterGoal: 2000 } },
    });

    renderRail('sleep');

    // 默认近14天：旧记录不显示，计数显示窗口
    await waitFor(() => {
      expect(screen.getByText('14 天')).toBeInTheDocument();
    });
    expect(screen.getAllByTestId('health-side-row')).toHaveLength(2);

    // 切「全部」：旧记录出现，计数改为总晚数
    fireEvent.click(screen.getByRole('radio', { name: '全部' }));

    expect(await screen.findAllByTestId('health-side-row')).toHaveLength(3);
    expect(screen.getByText('3 晚')).toBeInTheDocument();

    // 切回近14天
    fireEvent.click(screen.getByRole('radio', { name: '近14天' }));
    expect(screen.getAllByTestId('health-side-row')).toHaveLength(2);
    expect(screen.getByText('14 天')).toBeInTheDocument();
  });

  it('shows the empty placeholder when no sleep records exist', async () => {
    getDBMock.mockResolvedValue({
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [],
      settings: { diet: { dailyWaterGoal: 2000 } },
    });

    renderRail('sleep');

    expect(await screen.findByTestId('health-rail-empty')).toHaveTextContent('暂无睡眠记录');
  });

  it('refreshes water goal and logical today highlight when DB_UPDATED_EVENT fires for settings', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 本地凌晨 02:00；dayStartHour 从 0 改为 4 后，逻辑今天从 2026-05-10 变为 2026-05-09
    vi.setSystemTime(new Date('2026-05-10T02:00:00'));

    getDBMock.mockResolvedValue({
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [
        waterRecord({ id: 'w-today', date: '2026-05-10', amount: 1400, goal: 2000 }),
        // HLTH-12：历史当日未设置有效正数 goal 时才回退使用全局目标（1200）
        waterRecord({ id: 'w-prev', date: '2026-05-09', amount: 1400, goal: 0 }),
      ],
      settings: {
        diet: { dailyWaterGoal: 2000 },
        schedule: { dayStartHour: 0 },
      },
    });

    renderRail('diet');

    const rowsBefore = await screen.findAllByTestId('health-side-row');
    expect(rowsBefore[0]).toHaveAttribute('data-date', '2026-05-10');
    expect(rowsBefore[0].textContent).toContain('今天');
    expect(rowsBefore[0].textContent).not.toContain('✓ 1400 mL');

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'settings',
          value: {
            diet: { dailyWaterGoal: 1200 },
            schedule: { dayStartHour: 4 },
          },
        },
      }));
    });

    await waitFor(() => {
      const rowsAfter = screen.getAllByTestId('health-side-row');
      expect(rowsAfter[0]).toHaveAttribute('data-date', '2026-05-09');
      expect(rowsAfter[0].textContent).toContain('今天');
      expect(rowsAfter[0].textContent).toContain('✓ 1400 mL');
    });
  });

  it('HLTH-09: excludes future-dated sleep records from the recent-14-days rail view', async () => {
    getDBMock.mockResolvedValue({
      dietRecords: [],
      sleepRecords: [
        sleepRecord({ id: 's-future', date: '2026-05-15' }),
        sleepRecord({ id: 's-today', date: '2026-05-10' }),
        sleepRecord({ id: 's-prev', date: '2026-05-09' }),
      ],
      waterRecords: [],
      settings: { diet: { dailyWaterGoal: 2000 } },
    });

    renderRail('sleep');

    const rows = await screen.findAllByTestId('health-side-row');
    expect(rows.map((row) => row.getAttribute('data-date'))).toEqual(['2026-05-10', '2026-05-09']);

    // 切「全部」后仍可见全部记录
    fireEvent.click(screen.getByRole('radio', { name: '全部' }));
    const allRows = await screen.findAllByTestId('health-side-row');
    expect(allRows).toHaveLength(3);
  });

  it('HLT-3 & T11-12 & T11-14: renders nap count without quality dots for nap-only records, guards invalid scores, and disables overlay scrollbar on rail list', async () => {
    getDBMock.mockResolvedValue({
      dietRecords: [],
      sleepRecords: [
        sleepRecord({
          id: 's-nap-only',
          date: '2026-05-10',
          bedTime: '00:00',
          wakeTime: '00:00',
          duration: 0,
          quality: 3,
          naps: [
            { id: 'n1', startTime: '13:00', endTime: '13:30', duration: 30 },
            { id: 'n2', startTime: '16:00', endTime: '16:20', duration: 20 },
          ],
        }),
        sleepRecord({
          id: 's-invalid-score',
          date: '2026-05-09',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 0 as unknown as SleepRecord['quality'],
        }),
      ],
      waterRecords: [],
      settings: { diet: { dailyWaterGoal: 2000 } },
    });

    renderRail('sleep');

    const list = await screen.findByTestId('health-rail-list');
    expect(list).toHaveAttribute('data-overlay-scrollbar', 'none');

    const rows = await screen.findAllByTestId('health-side-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('0h 50m');
    expect(rows[0].textContent).toContain('午睡 2 次');
    expect(rows[0].textContent).not.toContain('00:00 → 00:00');
    // 纯午睡隐藏误导性的 3 颗质量圆点
    expect(rows[0].querySelector('.ssr-stars')).toBeNull();

    // 越界质量分 0 不得渲染 0 分圆点标签
    const invalidStars = rows[1].querySelector('.ssr-stars');
    expect(invalidStars).toHaveAttribute('aria-label', '睡眠质量未评分');
    expect(rows[1].querySelectorAll('.ssr-stars i.is-on')).toHaveLength(0);
  });
});
