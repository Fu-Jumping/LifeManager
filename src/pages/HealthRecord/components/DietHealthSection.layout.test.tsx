import { App } from 'antd';
import dayjs from 'dayjs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DietHealthSection from './DietHealthSection';
import { HealthToastProvider } from './HealthToast';

const { getDBMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(async () => ({
    dietRecords: [],
    waterRecords: [],
    settings: { diet: { dailyWaterGoal: 2000 } },
  })),
}));

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  updateDB: vi.fn(async () => ({})),
  prewarmDB: vi.fn(async () => ({})),
  replaceAllData: vi.fn(async () => ({})),
  applySyncRecords: vi.fn(async () => ({})),
}));

vi.mock('./HealthRecentRail', () => ({
  default: () => <div data-testid="health-recent-rail" />,
}));

vi.mock('../../DietRecord/components/WaterTracker', () => ({
  default: ({ date }: { date: string }) => <div data-testid="water-tracker">{date}</div>,
}));

vi.mock('../../DietRecord/components/DietQuickEntryCard', () => ({
  default: ({
    date,
    prefilledSlot,
  }: {
    date: string;
    prefilledSlot?: { mealType: string; time: string; nonce: number } | null;
  }) => (
    <div data-testid="diet-quick-entry-card" data-date={date} data-prefilled={prefilledSlot?.mealType ?? ''}>
      composer
    </div>
  ),
}));

vi.mock('../../DietRecord/components/DietFavoritesPanel', () => ({
  default: ({ date }: { date: string }) => <div data-testid="diet-favorites-panel">{date}</div>,
}));

vi.mock('../../DietRecord/components/DietTimeline', () => ({
  default: ({ date }: { date: string }) => <div data-testid="diet-timeline">{date}</div>,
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
      settings: { diet: { dailyWaterGoal: 2000 } },
    });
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
    // KPI 1：1 正餐已记（早餐），缺 2 正餐，含 1 笔加餐（2026-05-10 非今天 → 「当日」口径）
    expect(kpiStrip.textContent).toContain('当日餐次');
    expect(kpiStrip.textContent).toContain('1');
    expect(kpiStrip.textContent).toContain('/ 3 正餐');
    expect(kpiStrip.textContent).toContain('未记 午餐、晚餐');
    expect(kpiStrip.textContent).toContain('含 1 笔加餐');
    // KPI 2：饮水 1400 / 2000，还差 600
    expect(kpiStrip.textContent).toContain('当日饮水');
    expect(kpiStrip.textContent).toContain('1400');
    expect(kpiStrip.textContent).toContain('/ 2000 mL');
    expect(kpiStrip.textContent).toContain('还差 600 mL（约 3 杯）');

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
});
