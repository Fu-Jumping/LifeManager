import { App } from 'antd';
import dayjs from 'dayjs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DailyWater, WaterIntake } from '../../../types';
import { DB_UPDATED_EVENT } from '../../../services/db';
import { WaterDailyLimitExceededError } from '../../../commands/waterModel';
import WaterTracker from '../components/WaterTracker';
import { HealthToastProvider } from '../../HealthRecord/components/HealthToast';

const {
  addWaterIntakeMock,
  setDailyWaterAmountMock,
  setWaterGoalMock,
  softDeleteWaterIntakeMock,
  updateUserSettingsMock,
  getDBMock,
} = vi.hoisted(() => ({
  addWaterIntakeMock: vi.fn(),
  setDailyWaterAmountMock: vi.fn(),
  setWaterGoalMock: vi.fn(),
  softDeleteWaterIntakeMock: vi.fn(),
  updateUserSettingsMock: vi.fn<(patch: { diet: { dailyWaterGoal: number } }) => Promise<void>>(async () => undefined),
  getDBMock: vi.fn(),
}));

vi.mock('../../../commands/wellness', () => ({
  addWaterIntake: addWaterIntakeMock,
  setDailyWaterAmount: setDailyWaterAmountMock,
  setWaterGoal: setWaterGoalMock,
  softDeleteWaterIntake: softDeleteWaterIntakeMock,
}));

vi.mock('../../../commands/settings', () => ({
  updateUserSettings: updateUserSettingsMock,
}));

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

// 每个用例使用独立日期，避免组件的按日期缓存跨用例污染。
const dateFor = (offset: number) => dayjs().add(offset, 'day').format('YYYY-MM-DD');

const intake = (overrides: Partial<WaterIntake> = {}): WaterIntake => ({
  intakeId: overrides.intakeId ?? 'intake-1',
  time: overrides.time ?? '09:00',
  amount: overrides.amount ?? 200,
  createdAt: overrides.createdAt ?? new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  deletedAt: null,
});

const waterRecord = (date: string, overrides: Partial<DailyWater> = {}): DailyWater => ({
  id: `water-${date}`,
  date,
  amount: overrides.amount ?? 0,
  goal: overrides.goal ?? 2000,
  goalUpdatedAt: new Date().toISOString(),
  intakes: overrides.intakes ?? [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  deletedAt: null,
});

const renderTracker = (date: string, todayText?: string) => render(
  <App>
    <HealthToastProvider>
      <WaterTracker date={date} todayText={todayText} />
    </HealthToastProvider>
  </App>,
);

const waitForHydrated = async () => {
  await waitFor(() => {
    expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-water-hydrated', 'true');
  });
  return screen.getByTestId('water-tracker');
};

describe('WaterTracker（原型水面板）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [],
    });
    addWaterIntakeMock.mockImplementation(async ({ amount }: { amount: number }) => {
      const date = dateFor(0);
      const record = waterRecord(date, { amount, intakes: [intake({ intakeId: `intake-${amount}`, amount })] });
      return { record, records: [record] };
    });
    softDeleteWaterIntakeMock.mockImplementation(async () => {
      const date = dateFor(0);
      const record = waterRecord(date, { amount: 0, intakes: [] });
      return { changed: true, record, removedIntakeId: 'x' };
    });
    setWaterGoalMock.mockImplementation(async ({ goal }: { goal: number }) => {
      const record = waterRecord(dateFor(0), { goal });
      return { record, records: [record] };
    });
    setDailyWaterAmountMock.mockImplementation(async (date: string, targetAmountMl: number) => {
      const record = waterRecord(date, {
        amount: targetAmountMl,
        intakes: targetAmountMl > 0 ? [intake({ intakeId: `set-${targetAmountMl}`, amount: targetAmountMl })] : [],
      });
      return { changed: true, record, records: [record], deletedIntakes: [] };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the prototype side surface with goal controls, big figure, bar, cups, and quick actions', async () => {
    const date = dateFor(0);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(date, { amount: 1400 })],
    });

    renderTracker(date);
    const panel = await waitForHydrated();

    expect(panel).toHaveClass('diet-side-surface');
    expect(panel.textContent).toContain('今日饮水');
    expect(panel.textContent).toContain('1400');
    expect(panel.textContent).toContain('/ 2000 mL');
    expect(panel.textContent).toContain('7 / 10 杯');
    expect(screen.getByTestId('water-percent-text')).toHaveTextContent('70%');
    expect(panel.querySelector('.water-bar span')?.getAttribute('style')).toContain('70%');
    expect(screen.getAllByTestId('water-cups')[0].querySelectorAll('.water-cup')).toHaveLength(10);
    expect(screen.getAllByTestId('water-cups')[0].querySelectorAll('.water-cup.is-filled')).toHaveLength(7);
    expect(screen.getByTestId('water-quick-200')).toHaveTextContent('+200 mL');
    expect(screen.getByTestId('water-quick-350')).toHaveTextContent('+350 mL');
    expect(screen.getByTestId('water-quick-500')).toHaveTextContent('+500 mL');
    // 纯水量记录经归一化会合成一条 00:00 明细 → 撤回可用；完全空账（amount 0）时才禁用
    expect(screen.getByTestId('water-undo')).toBeEnabled();
    // 水杯贴图为原型 boardWater 位图
    expect(panel.querySelectorAll('.water-cup img').length).toBeGreaterThan(0);
  });

  it('adds water through the real intake command and crosses the goal with a celebration toast', async () => {
    const date = dateFor(1);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(date, { amount: 1900, intakes: [intake({ intakeId: 'i1', amount: 1900 })] })],
    });
    // 真实命令在既有总量上累加：1900 + 200 = 2100
    addWaterIntakeMock.mockResolvedValue({
      record: waterRecord(date, { amount: 2100, goal: 2000, intakes: [intake({ intakeId: 'i2', amount: 200 })] }),
      records: [],
    });

    renderTracker(date);
    await waitForHydrated();

    fireEvent.click(screen.getByTestId('water-quick-200'));
    await waitFor(() => {
      expect(addWaterIntakeMock).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 200 }),
        expect.objectContaining({ defaultGoal: 2000 }),
      );
    });

    // 跨过目标线 → 达标 toast + 达标态
    await waitFor(() => {
      expect(screen.getByTestId('health-toast').textContent).toContain('当日饮水已达标');
    });
    expect(screen.getByTestId('water-percent-text')).toHaveTextContent('已达标');
    expect(screen.getByTestId('water-tracker')).toHaveClass('is-reached');
  });

  it('sets the water amount by clicking a cup: forward adds the delta to reach N×200', async () => {
    const date = dateFor(2);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(date, { amount: 400, intakes: [intake({ intakeId: 'i1', amount: 400 })] })],
    });

    renderTracker(date);
    await waitForHydrated();

    // 点击第 5 杯：400 → 1000，经原子 setDailyWaterAmount 一次落库
    setDailyWaterAmountMock.mockResolvedValueOnce({
      changed: true,
      record: waterRecord(date, { amount: 1000, intakes: [intake({ intakeId: 'i2', amount: 1000 })] }),
      records: [],
      deletedIntakes: [],
    });
    const cups = screen.getAllByTestId('water-cups')[0];
    fireEvent.click(cups.querySelectorAll('.water-cup')[4]);
    await waitFor(() => {
      expect(setDailyWaterAmountMock).toHaveBeenCalledWith(
        date,
        1000,
        expect.objectContaining({ defaultGoal: 2000 }),
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId('water-tracker').textContent).toContain('1000');
    });
  });

  it('undoes the newest intake with the quick undo button and keeps the per-item list working', async () => {
    const date = dateFor(3);
    const nowIso = new Date().toISOString();
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(date, {
        amount: 700,
        intakes: [
          intake({ intakeId: 'intake-new', amount: 500, time: '10:00', createdAt: nowIso }),
          intake({ intakeId: 'intake-old', amount: 200, time: '09:00', createdAt: new Date(Date.now() - 3600_000).toISOString() }),
        ],
      })],
    });
    softDeleteWaterIntakeMock.mockImplementation(async ({ intakeId }: { intakeId: string }) => ({
      changed: true,
      record: waterRecord(date, {
        amount: 200,
        intakes: [intake({ intakeId: 'intake-old', amount: 200, time: '09:00', createdAt: new Date(Date.now() - 3600_000).toISOString() })],
      }),
      removedIntakeId: intakeId,
    }));

    renderTracker(date);
    await waitForHydrated();

    const scroll = screen.getByTestId('water-intake-scroll');
    expect(scroll).toHaveClass('transient-scrollbars');
    await waitFor(() => {
      expect(scroll).toHaveAttribute('data-record-count', '2');
    });
    expect(screen.getByTestId('water-intake-delete-intake-new')).toBeInTheDocument();
    expect(screen.getByTestId('water-intake-delete-intake-old')).toBeInTheDocument();

    // 四格撤回：软删最新一笔
    fireEvent.click(screen.getByTestId('water-undo'));
    await waitFor(() => {
      expect(softDeleteWaterIntakeMock).toHaveBeenCalledWith({ date, intakeId: 'intake-new' }, { defaultGoal: 2000 });
    });

    // 逐笔删除按钮仍可用
    fireEvent.click(screen.getByTestId('water-intake-delete-intake-old'));
    await waitFor(() => {
      expect(softDeleteWaterIntakeMock).toHaveBeenLastCalledWith({ date, intakeId: 'intake-old' }, { defaultGoal: 2000 });
    });
  });

  it('cycles the goal through the four presets and writes both settings and record goal on today, while isolating historical dates', async () => {
    const date = dateFor(4);
    // 模拟真实持久化：写入命令落库后，getDB 再读到的就是新目标
    const persisted = { goal: 2000, dailyWaterGoalSetting: 2000 };
    getDBMock.mockImplementation(async () => ({
      settings: { diet: { dailyWaterGoal: persisted.dailyWaterGoalSetting } },
      waterRecords: [waterRecord(date, { goal: persisted.goal })],
    }));
    updateUserSettingsMock.mockImplementation(async ({ diet }: { diet: { dailyWaterGoal: number } }) => {
      persisted.dailyWaterGoalSetting = diet.dailyWaterGoal;
    });
    setWaterGoalMock.mockImplementation(async ({ goal }: { goal: number }) => {
      persisted.goal = goal;
      return { record: waterRecord(date, { goal }), records: [] };
    });

    renderTracker(date, date);
    await waitForHydrated();

    fireEvent.click(screen.getByTestId('water-goal-cycle'));
    await waitFor(() => {
      expect(updateUserSettingsMock).toHaveBeenCalledWith({ diet: { dailyWaterGoal: 2500 } });
    });
    await waitFor(() => {
      expect(setWaterGoalMock).toHaveBeenCalledWith(
        expect.objectContaining({ goal: 2500 }),
        expect.objectContaining({ defaultGoal: 2500 }),
      );
    });

    // 预置表循环 1500→2000→2500→3000→1500：等面板回显 2500 后再点 → 3000
    await waitFor(() => {
      expect(screen.getByTestId('water-goal-cycle').textContent).toContain('目标 2500 mL');
    });
    fireEvent.click(screen.getByTestId('water-goal-cycle'));
    await waitFor(() => {
      expect(updateUserSettingsMock).toHaveBeenLastCalledWith({ diet: { dailyWaterGoal: 3000 } });
    });
  });

  it('keeps the custom goal modal with slider and number input (decision H-5) and isolates historical dates from updateUserSettings', async () => {
    const date = dateFor(5);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(date, { goal: 2000 })],
    });

    const { rerender } = renderTracker(date, date);
    await waitForHydrated();

    fireEvent.click(screen.getByTestId('water-goal-settings'));

    expect(await screen.findByTestId('water-goal-paper-modal')).toBeInTheDocument();
    expect(screen.getByText('设置每日饮水目标')).toBeInTheDocument();

    // 弹窗处于出场动画准备态时 role 查询不可达；两字按钮文案被 antd 自动加空格
    fireEvent.click(screen.getByText(/保\s*存/));
    await waitFor(() => {
      expect(updateUserSettingsMock).toHaveBeenCalledWith({ diet: { dailyWaterGoal: 2000 } });
    });

    // 非今日（历史/其他日期）调整目标只写当日记录，不修改全局设置
    updateUserSettingsMock.mockClear();
    setWaterGoalMock.mockClear();
    const historicalDate = '2026-12-29';
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(historicalDate, { goal: 2000 })],
    });
    rerender(
      <App>
        <HealthToastProvider>
          <WaterTracker date={historicalDate} todayText="2026-12-26" />
        </HealthToastProvider>
      </App>,
    );
    await waitForHydrated();
    fireEvent.click(screen.getByTestId('water-goal-cycle'));
    await waitFor(() => {
      expect(setWaterGoalMock).toHaveBeenCalledWith(
        { date: historicalDate, goal: 2500 },
        { defaultGoal: 2500 },
      );
    });
    expect(updateUserSettingsMock).not.toHaveBeenCalled();
  });

  it('houses the per-item water intake panel inside the water bay and omits the duplicate diet feeling digest', async () => {
    const date = dateFor(8);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(date, {
        amount: 350,
        intakes: [intake({ intakeId: 'i-inside', amount: 350, time: '14:20' })],
      })],
      dietRecords: [
        { id: 'r1', date, time: '08:10', type: 'breakfast', name: 'A', icons: [], tags: [], feeling: 'perfect', deletedAt: null },
      ],
    });

    renderTracker(date);
    const panel = await waitForHydrated();

    const intakePanel = panel.querySelector('.water-intake-panel');
    expect(intakePanel).not.toBeNull();
    expect(panel).toContainElement(screen.getByTestId('water-intake-scroll'));
    expect(screen.getByTestId('water-intake-delete-i-inside')).toBeInTheDocument();
    expect(screen.queryByTestId('diet-digest')).not.toBeInTheDocument();
  });

  it('shows the real percent over 100 in the hint while the bar caps and the badge reads reached', async () => {
    const date = dateFor(6);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(date, { amount: 4000, goal: 2000, intakes: [intake({ amount: 4000 })] })],
    });

    renderTracker(date);
    const panel = await waitForHydrated();

    expect(panel).toHaveAttribute('data-water-percent-raw', '200');
    // 达标徽标按原型显示「已达标」；真实百分比保留在提示文案与面板数据属性里（既有合同）
    expect(screen.getByTestId('water-percent-text')).toHaveTextContent('已达标');
    expect(panel.querySelector('.water-hint')?.textContent).toContain('200%');
    expect(panel.querySelector('.water-bar span')?.getAttribute('style')).toContain('100%');
    expect(panel).toHaveClass('is-reached');
  });

  it('keeps a stable skeleton before hydration and the empty hint after', async () => {
    const date = dateFor(7);
    let resolveDb: (value: unknown) => void = () => {};
    getDBMock.mockReturnValue(new Promise((resolve) => {
      resolveDb = resolve;
    }));

    renderTracker(date);

    const panel = screen.getByTestId('water-tracker');
    // 未完成读取前：保持稳定骨架
    expect(panel).toHaveAttribute('data-water-hydrated', 'false');
    expect(screen.getByTestId('water-percent-text')).toHaveTextContent('0%');

    resolveDb({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [],
    });

    await waitFor(() => {
      expect(panel).toHaveAttribute('data-water-hydrated', 'true');
    });
    expect(screen.getByTestId('water-intake-scroll')).toHaveAttribute('data-record-count', '0');
    expect(screen.getByText('当天还没有记录饮水，先喝第一口吧。')).toBeInTheDocument();
    // 空账时撤回不可用
    expect(screen.getByTestId('water-undo')).toBeDisabled();
  });

  it('DIET-05: caps rendered cup icons for high valid goals (4000 mL), clamps out-of-range goals to 500..5000, and falls back non-positive goals', async () => {
    const date = dateFor(10);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 4000 } },
      waterRecords: [waterRecord(date, { amount: 2400, goal: 4000, intakes: [intake({ amount: 2400 })] })],
    });

    const { rerender } = renderTracker(date);
    const panel = await waitForHydrated();

    // 4000 mL = 20 杯，保留 12 / 20 杯
    expect(panel.querySelectorAll('.water-cup')).toHaveLength(20);
    expect(panel.textContent).toContain('12 / 20 杯');
    expect(panel.textContent).toContain('/ 4000 mL');

    // 超出 500..5000 上限的 12000 统一钳位到 5000 mL（25 杯）
    const clampedHighDate = dateFor(100);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 12000 } },
      waterRecords: [waterRecord(clampedHighDate, { amount: 2400, goal: 12000, intakes: [intake({ amount: 2400 })] })],
    });
    rerender(
      <App>
        <HealthToastProvider>
          <WaterTracker date={clampedHighDate} />
        </HealthToastProvider>
      </App>,
    );
    const clampedPanel = await waitForHydrated();
    expect(clampedPanel.querySelectorAll('.water-cup')).toHaveLength(25);
    expect(clampedPanel.textContent).toContain('12 / 25 杯');
    expect(clampedPanel.textContent).toContain('/ 5000 mL');

    // 异常非正目标（0 或负数）自动回落正数目标 2000
    const badGoalDate = dateFor(11);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: -500 } },
      waterRecords: [],
    });
    rerender(
      <App>
        <HealthToastProvider>
          <WaterTracker date={badGoalDate} />
        </HealthToastProvider>
      </App>,
    );
    const badPanel = await waitForHydrated();
    expect(badPanel.textContent).toContain('/ 2000 mL');
  });

  it('DIET-06: reloads settings on DB_UPDATED_EVENT and clears module cache on full refresh', async () => {
    const date = dateFor(12);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 0 } },
      waterRecords: [],
    });

    renderTracker(date);
    const panel = await waitForHydrated();
    expect(panel.textContent).toContain('/ 2000 mL');

    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2600 }, schedule: { dayStartHour: 0 } },
      waterRecords: [],
    });

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'settings' } }));
    });
    await waitFor(() => {
      expect(screen.getByTestId('water-tracker').textContent).toContain('/ 2600 mL');
    });

    // 全量刷新（无 detail.key）应清空缓存并刷新最新数据
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 3000 }, schedule: { dayStartHour: 0 } },
      waterRecords: [waterRecord(date, { amount: 600, goal: 3000 })],
    });
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT));
    });
    await waitFor(() => {
      expect(screen.getByTestId('water-tracker').textContent).toContain('/ 3000 mL');
      expect(screen.getByTestId('water-tracker').textContent).toContain('600');
    });
  });

  it('DIET-10: drops stale date responses and serializes rapid addWater/undo clicks via mutex lock', async () => {
    const dateA = dateFor(13);
    const dateB = dateFor(14);
    let resolveA: (value: unknown) => void = () => {};
    let resolveB: (value: unknown) => void = () => {};
    getDBMock
      .mockImplementationOnce(() => new Promise((resolve) => { resolveA = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveB = resolve; }));

    const { rerender } = renderTracker(dateA);
    rerender(
      <App>
        <HealthToastProvider>
          <WaterTracker date={dateB} />
        </HealthToastProvider>
      </App>,
    );

    resolveB({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(dateB, { amount: 800, intakes: [intake({ intakeId: 'b1', amount: 800 })] })],
    });
    await waitForHydrated();
    expect(screen.getByTestId('water-tracker').textContent).toContain('800');

    // 较旧的 dateA 延迟返回，不能覆盖 dateB
    resolveA({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(dateA, { amount: 400, intakes: [intake({ intakeId: 'a1', amount: 400 })] })],
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('water-tracker').textContent).toContain('800');
    expect(screen.getByTestId('water-tracker').textContent).not.toContain('400');

    // 互斥锁防连击漏加：连续点击两次 +200 mL 再点撤回，必须按序执行
    const dateC = dateFor(15);
    let totalAmount = 0;
    const savedIntakes: WaterIntake[] = [];
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [],
    });
    let resolveFirstAdd: () => void = () => {};
    let callIdx = 0;
    addWaterIntakeMock.mockImplementation(async ({ amount }: { amount: number }) => {
      callIdx += 1;
      const currentIdx = callIdx;
      if (currentIdx === 1) {
        await new Promise<void>((resolve) => { resolveFirstAdd = resolve; });
      }
      totalAmount += amount;
      const newIntake = intake({ intakeId: `seq-${currentIdx}`, amount, createdAt: `2026-05-01T00:00:0${currentIdx}.000Z` });
      savedIntakes.push(newIntake);
      const record = waterRecord(dateC, { amount: totalAmount, intakes: [...savedIntakes] });
      return { record, records: [record] };
    });
    softDeleteWaterIntakeMock.mockImplementation(async ({ intakeId }: { intakeId: string }) => {
      const idx = savedIntakes.findIndex((item) => item.intakeId === intakeId);
      if (idx >= 0) {
        totalAmount -= savedIntakes[idx].amount;
        savedIntakes.splice(idx, 1);
      }
      const record = waterRecord(dateC, { amount: totalAmount, intakes: [...savedIntakes] });
      return { changed: idx >= 0, record };
    });

    rerender(
      <App>
        <HealthToastProvider>
          <WaterTracker date={dateC} />
        </HealthToastProvider>
      </App>,
    );
    await waitForHydrated();

    fireEvent.click(screen.getByTestId('water-quick-200'));
    fireEvent.click(screen.getByTestId('water-quick-200'));

    // 第一次未完成前，第二次不会并发进入 addWaterIntake
    await waitFor(() => {
      expect(addWaterIntakeMock).toHaveBeenCalledTimes(1);
    });
    resolveFirstAdd();

    await waitFor(() => {
      expect(addWaterIntakeMock).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.getByTestId('water-tracker').textContent).toContain('400');
    });

    // 再连击一次 +200 后立刻点击撤回（基于互斥锁最新态）
    fireEvent.click(screen.getByTestId('water-quick-200'));
    fireEvent.click(screen.getByTestId('water-undo'));

    await waitFor(() => {
      expect(softDeleteWaterIntakeMock).toHaveBeenCalledWith({ date: dateC, intakeId: 'seq-3' }, { defaultGoal: 2000 });
    });
    await waitFor(() => {
      expect(screen.getByTestId('water-tracker').textContent).toContain('400');
    });
  });

  it('DIET-11: renders 今日/今天 vs 当日/当天 copy with logical dayStartHour', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 10, 2, 0, 0)); // 2026-05-10 02:00, dayStartHour=4 -> logical today is 2026-05-09

    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 4 } },
      waterRecords: [],
    });

    const { rerender } = renderTracker('2026-05-09');
    const todayPanel = await waitForHydrated();
    expect(todayPanel.textContent).toContain('今日饮水');
    expect(screen.getByText('今日饮水记录')).toBeInTheDocument();
    expect(screen.getByText('今天还没有记录饮水，先喝第一口吧。')).toBeInTheDocument();

    rerender(
      <App>
        <HealthToastProvider>
          <WaterTracker date="2026-05-08" />
        </HealthToastProvider>
      </App>,
    );
    const historyPanel = await waitForHydrated();
    expect(historyPanel.textContent).toContain('当日饮水');
    expect(screen.getByText('当日饮水记录')).toBeInTheDocument();
    expect(screen.getByText('当天还没有记录饮水，先喝第一口吧。')).toBeInTheDocument();
  });

  it('allows toggling off cup #1, smart decreases single large intakes, and exposes progressbar ARIA', async () => {
    const date = dateFor(16);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(date, { amount: 200, intakes: [intake({ intakeId: 'cup-1', amount: 200 })] })],
    });
    softDeleteWaterIntakeMock.mockResolvedValueOnce({
      changed: true,
      record: waterRecord(date, { amount: 0, intakes: [] }),
    });

    renderTracker(date);
    await waitForHydrated();

    const progress = screen.getByRole('progressbar', { name: '饮水进度' });
    expect(progress).toHaveAttribute('aria-valuemin', '0');
    expect(progress).toHaveAttribute('aria-valuemax', '2000');
    expect(progress).toHaveAttribute('aria-valuenow', '200');

    // 点击第 1 杯可经原子命令切换回 0 mL
    setDailyWaterAmountMock.mockResolvedValueOnce({
      changed: true,
      record: waterRecord(date, { amount: 0, intakes: [] }),
      records: [],
      deletedIntakes: [],
    });
    const cups = screen.getAllByTestId('water-cups')[0];
    fireEvent.click(cups.querySelectorAll('.water-cup')[0]);
    await waitFor(() => {
      expect(setDailyWaterAmountMock).toHaveBeenCalledWith(date, 0, expect.anything());
    });
    await waitFor(() => {
      expect(screen.getByTestId('water-tracker').textContent).toContain('0 / 10 杯');
    });

    // 智能回退：单笔 500 mL 点第 2 杯 (400 mL) → 单次 setDailyWaterAmount(400)
    const date2 = dateFor(17);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(date2, { amount: 500, intakes: [intake({ intakeId: 'big-1', amount: 500 })] })],
    });
    setDailyWaterAmountMock.mockResolvedValueOnce({
      changed: true,
      record: waterRecord(date2, { amount: 400, intakes: [intake({ intakeId: 'adj-400', amount: 400 })] }),
      records: [],
      deletedIntakes: [],
    });

    const { unmount } = renderTracker(date2);
    await waitFor(() => {
      expect(screen.getAllByTestId('water-tracker').at(-1)).toHaveAttribute('data-water-hydrated', 'true');
    });
    const cups2 = screen.getAllByTestId('water-cups').at(-1)!;
    fireEvent.click(cups2.querySelectorAll('.water-cup')[1]);
    await waitFor(() => {
      expect(setDailyWaterAmountMock).toHaveBeenLastCalledWith(
        date2,
        400,
        expect.anything(),
      );
    });
    unmount();
  });

  it('HLTHSTAT-3: disables controls and rejects pre-hydration cup/quick/goal clicks after switching to an uncached date (1400mL / 3000mL goal)', async () => {
    const dateA = dateFor(18);
    const dateB = dateFor(19);
    const dbStateB = {
      settings: { diet: { dailyWaterGoal: 3000 } },
      waterRecords: [
        waterRecord(dateB, {
          amount: 1400,
          goal: 3000,
          intakes: [intake({ intakeId: 'b-initial', amount: 1400, time: '10:00' })],
        }),
      ],
    };

    getDBMock.mockResolvedValueOnce({
      settings: { diet: { dailyWaterGoal: 3000 } },
      waterRecords: [waterRecord(dateA, { amount: 400, goal: 3000, intakes: [intake({ intakeId: 'a-1', amount: 400 })] })],
    });

    const { rerender } = renderTracker(dateA);
    await waitForHydrated();
    expect(screen.getByTestId('water-tracker').textContent).toContain('400');

    let resolveDateB: (value: unknown) => void = () => {};
    getDBMock.mockImplementationOnce(() => new Promise((resolve) => {
      resolveDateB = resolve;
    }));

    rerender(
      <App>
        <HealthToastProvider>
          <WaterTracker date={dateB} />
        </HealthToastProvider>
      </App>,
    );

    const panel = screen.getByTestId('water-tracker');
    expect(panel).toHaveAttribute('data-water-hydrated', 'false');
    expect(panel).toHaveAttribute('aria-busy', 'true');

    const cup5 = screen.getByTestId('water-cups').querySelectorAll('button.water-cup')[4] as HTMLButtonElement;
    const quick200 = screen.getByTestId('water-quick-200') as HTMLButtonElement;
    const quick350 = screen.getByTestId('water-quick-350') as HTMLButtonElement;
    const quick500 = screen.getByTestId('water-quick-500') as HTMLButtonElement;
    const undoBtn = screen.getByTestId('water-undo') as HTMLButtonElement;
    const goalCycleBtn = screen.getByTestId('water-goal-cycle') as HTMLButtonElement;
    const goalSettingsBtn = screen.getByTestId('water-goal-settings') as HTMLButtonElement;

    expect(cup5).toBeDisabled();
    expect(quick200).toBeDisabled();
    expect(quick350).toBeDisabled();
    expect(quick500).toBeDisabled();
    expect(undoBtn).toBeDisabled();
    expect(goalCycleBtn).toBeDisabled();
    expect(goalSettingsBtn).toBeDisabled();

    // 即使绕过原生 disabled 属性触发点击，同步守卫也必须拒绝按占位 0mL / 2000mL 落库
    cup5.removeAttribute('disabled');
    quick200.removeAttribute('disabled');
    goalCycleBtn.removeAttribute('disabled');
    goalSettingsBtn.removeAttribute('disabled');

    fireEvent.click(cup5);
    fireEvent.click(quick200);
    fireEvent.click(goalCycleBtn);
    fireEvent.click(goalSettingsBtn);

    await act(async () => {
      await Promise.resolve();
    });

    expect(addWaterIntakeMock).not.toHaveBeenCalled();
    expect(softDeleteWaterIntakeMock).not.toHaveBeenCalled();
    expect(setWaterGoalMock).not.toHaveBeenCalled();
    expect(updateUserSettingsMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('water-goal-paper-modal')).not.toBeInTheDocument();

    // 加载完成后，真实 1400mL / 3000mL 目标到位，点击第 5 杯（1000mL）必须从 1400 回退到 1000 且保留 3000mL 目标
    getDBMock.mockResolvedValue(dbStateB);
    setDailyWaterAmountMock.mockResolvedValueOnce({
      changed: true,
      record: waterRecord(dateB, {
        amount: 1000,
        goal: 3000,
        intakes: [intake({ intakeId: 'b-adj-1000', amount: 1000 })],
      }),
      records: [],
      deletedIntakes: [],
    });

    resolveDateB(dbStateB);

    await waitForHydrated();
    expect(panel).toHaveAttribute('aria-busy', 'false');
    expect(panel.textContent).toContain('1400');
    expect(panel.textContent).toContain('/ 3000 mL');
    expect(panel.textContent).toContain('7 / 15 杯');

    const loadedCup5 = screen.getByTestId('water-cups').querySelectorAll('button.water-cup')[4] as HTMLButtonElement;
    expect(loadedCup5).toBeEnabled();
    expect(screen.getByTestId('water-quick-200')).toBeEnabled();
    expect(screen.getByTestId('water-goal-cycle')).toBeEnabled();

    fireEvent.click(loadedCup5);

    await waitFor(() => {
      expect(setDailyWaterAmountMock).toHaveBeenCalledWith(
        dateB,
        1000,
        expect.objectContaining({ defaultGoal: 3000 }),
      );
    });
    await waitFor(() => {
      expect(panel.textContent).toContain('1000');
      expect(panel.textContent).toContain('/ 3000 mL');
      expect(panel.textContent).not.toContain('2400');
      expect(panel.textContent).not.toContain('/ 2000 mL');
    });
  });

  it('HLTHSTAT-3: quick-add on an uncached empty date preserves 3000mL global goal instead of placeholder 2000mL', async () => {
    const dateA = dateFor(20);
    const dateEmpty = dateFor(21);

    getDBMock.mockResolvedValueOnce({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(dateA, { amount: 200, goal: 2000 })],
    });

    const { rerender } = renderTracker(dateA);
    await waitForHydrated();

    let resolveEmptyDate: (value: unknown) => void = () => {};
    getDBMock.mockImplementationOnce(() => new Promise((resolve) => {
      resolveEmptyDate = resolve;
    }));

    rerender(
      <App>
        <HealthToastProvider>
          <WaterTracker date={dateEmpty} />
        </HealthToastProvider>
      </App>,
    );

    const quick200 = screen.getByTestId('water-quick-200') as HTMLButtonElement;
    expect(quick200).toBeDisabled();
    quick200.removeAttribute('disabled');
    fireEvent.click(quick200);
    expect(addWaterIntakeMock).not.toHaveBeenCalled();

    const emptyDateDb = {
      settings: { diet: { dailyWaterGoal: 3000 } },
      waterRecords: [],
    };
    getDBMock.mockResolvedValue(emptyDateDb);
    addWaterIntakeMock.mockResolvedValueOnce({
      record: waterRecord(dateEmpty, {
        amount: 200,
        goal: 3000,
        intakes: [intake({ intakeId: 'empty-200', amount: 200 })],
      }),
      records: [],
    });

    resolveEmptyDate(emptyDateDb);
    await waitForHydrated();

    expect(screen.getByTestId('water-tracker').textContent).toContain('/ 3000 mL');
    expect(screen.getByTestId('water-quick-200')).toBeEnabled();

    fireEvent.click(screen.getByTestId('water-quick-200'));
    await waitFor(() => {
      expect(addWaterIntakeMock).toHaveBeenCalledWith(
        expect.objectContaining({ date: dateEmpty, amount: 200 }),
        expect.objectContaining({ defaultGoal: 3000 }),
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId('water-tracker').textContent).toContain('200');
      expect(screen.getByTestId('water-tracker').textContent).toContain('/ 3000 mL');
    });
  });

  it('HLTHSTAT-3: locks controls during external DB_UPDATED_EVENT refresh and keeps placeholder locked on fetch failure until retry succeeds', async () => {
    const dateD = dateFor(22);
    const dateE = dateFor(23);

    getDBMock.mockResolvedValueOnce({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [],
    });

    const { rerender } = renderTracker(dateD);
    await waitForHydrated();

    let resolveRefresh: (value: unknown) => void = () => {};
    getDBMock.mockImplementationOnce(() => new Promise((resolve) => {
      resolveRefresh = resolve;
    }));

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'waterRecords' } }));
    });

    expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-water-hydrated', 'false');
    expect(screen.getByTestId('water-quick-200')).toBeDisabled();
    fireEvent.click(screen.getByTestId('water-quick-200'));
    expect(addWaterIntakeMock).not.toHaveBeenCalled();

    resolveRefresh({
      settings: { diet: { dailyWaterGoal: 3000 } },
      waterRecords: [waterRecord(dateD, { amount: 1400, goal: 3000 })],
    });

    await waitForHydrated();
    expect(screen.getByTestId('water-tracker').textContent).toContain('1400');
    expect(screen.getByTestId('water-tracker').textContent).toContain('/ 3000 mL');

    // 拉取失败不得把 0mL / 2000mL 占位标记为已加载，应保持禁用并支持重试恢复
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      getDBMock.mockRejectedValueOnce(new Error('sqlite busy'));
      rerender(
        <App>
          <HealthToastProvider>
            <WaterTracker date={dateE} />
          </HealthToastProvider>
        </App>,
      );

      expect(await screen.findByTestId('water-load-error')).toBeInTheDocument();
      expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-water-hydrated', 'false');
      expect(screen.getByTestId('water-quick-200')).toBeDisabled();
      expect(screen.getByTestId('water-goal-cycle')).toBeDisabled();

      getDBMock.mockResolvedValueOnce({
        settings: { diet: { dailyWaterGoal: 2500 } },
        waterRecords: [waterRecord(dateE, { amount: 600, goal: 2500 })],
      });

      fireEvent.click(screen.getByTestId('water-load-retry'));
      await waitForHydrated();
      expect(screen.getByTestId('water-tracker').textContent).toContain('600');
      expect(screen.getByTestId('water-tracker').textContent).toContain('/ 2500 mL');
      expect(screen.getByTestId('water-quick-200')).toBeEnabled();
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('HLTHSTAT-3: ignores late stale date fetch responses so newer date goal and clicks remain authoritative', async () => {
    const slowDate = dateFor(24);
    const fastDate = dateFor(25);
    let resolveSlow: (value: unknown) => void = () => {};
    let resolveFast: (value: unknown) => void = () => {};

    getDBMock
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSlow = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFast = resolve; }));

    const { rerender } = renderTracker(slowDate);
    expect(screen.getByTestId('water-quick-200')).toBeDisabled();

    rerender(
      <App>
        <HealthToastProvider>
          <WaterTracker date={fastDate} />
        </HealthToastProvider>
      </App>,
    );
    expect(screen.getByTestId('water-quick-200')).toBeDisabled();

    const fastDb = {
      settings: { diet: { dailyWaterGoal: 2500 } },
      waterRecords: [waterRecord(fastDate, { amount: 600, goal: 2500, intakes: [intake({ intakeId: 'fast-1', amount: 600 })] })],
    };
    resolveFast(fastDb);
    await waitForHydrated();

    // 较早日期延迟返回不能覆盖新日期，也不能篡改后续点击目标
    resolveSlow({
      settings: { diet: { dailyWaterGoal: 3000 } },
      waterRecords: [waterRecord(slowDate, { amount: 1400, goal: 3000, intakes: [intake({ intakeId: 'slow-1', amount: 1400 })] })],
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('water-tracker').textContent).toContain('600');
    expect(screen.getByTestId('water-tracker').textContent).toContain('/ 2500 mL');

    getDBMock.mockResolvedValue(fastDb);
    addWaterIntakeMock.mockResolvedValueOnce({
      record: waterRecord(fastDate, {
        amount: 800,
        goal: 2500,
        intakes: [intake({ intakeId: 'fast-1', amount: 600 }), intake({ intakeId: 'fast-2', amount: 200 })],
      }),
      records: [],
    });

    fireEvent.click(screen.getByTestId('water-quick-200'));
    await waitFor(() => {
      expect(addWaterIntakeMock).toHaveBeenCalledWith(
        expect.objectContaining({ date: fastDate, amount: 200 }),
        expect.objectContaining({ defaultGoal: 2500 }),
      );
    });
  });

  it('T11-05: shows inline validation error inside the custom goal PaperModal when goal is empty or out of 500..5000', async () => {
    const date = dateFor(26);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 } },
      waterRecords: [waterRecord(date, { goal: 2000 })],
    });

    renderTracker(date);
    await waitForHydrated();

    fireEvent.click(screen.getByTestId('water-goal-settings'));
    const modal = await screen.findByTestId('water-goal-paper-modal');
    expect(modal).toBeInTheDocument();

    const goalInput = screen.getByLabelText('每日饮水目标（mL）');
    fireEvent.change(goalInput, { target: { value: '100' } });
    fireEvent.click(screen.getByText(/保\s*存/));

    const errorEl = await screen.findByTestId('water-goal-error');
    expect(errorEl).toHaveTextContent('请输入 500 ~ 5000 mL 之间的饮水目标');
    expect(modal).toContainElement(errorEl);
    expect(updateUserSettingsMock).not.toHaveBeenCalled();

    // 改为合法数值后错误提示立即清除并可保存关闭
    fireEvent.change(goalInput, { target: { value: '2500' } });
    expect(screen.queryByTestId('water-goal-error')).not.toBeInTheDocument();
  });

  it('T11-13: updates 今日 vs 当日 copy immediately when todayText prop rolls over', async () => {
    const targetDate = '2026-05-11';
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 0 } },
      waterRecords: [],
    });

    const { rerender } = render(
      <App>
        <HealthToastProvider>
          <WaterTracker date={targetDate} todayText="2026-05-10" dayStartHour={0} />
        </HealthToastProvider>
      </App>,
    );
    const panel = await waitForHydrated();
    expect(panel.textContent).toContain('当日饮水');

    rerender(
      <App>
        <HealthToastProvider>
          <WaterTracker date={targetDate} todayText="2026-05-11" dayStartHour={0} />
        </HealthToastProvider>
      </App>,
    );
    expect(panel.textContent).toContain('今日饮水');
  });

  it('LM-016: recovers from switching to an uncached date while a water mutation is still in flight', async () => {
    const today = '2026-05-20';
    const yesterday = '2026-05-19';
    let releaseAdd!: () => void;
    addWaterIntakeMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        releaseAdd = () => resolve({
          record: waterRecord(today, { amount: 200, intakes: [intake({ amount: 200 })] }),
          records: [waterRecord(today, { amount: 200, intakes: [intake({ amount: 200 })] })],
        });
      }),
    );
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 0 } },
      waterRecords: [waterRecord(yesterday, { amount: 400, intakes: [intake({ intakeId: 'y-1', amount: 400 })] })],
    });

    const { rerender } = render(
      <App>
        <HealthToastProvider>
          <WaterTracker date={today} todayText={today} dayStartHour={0} />
        </HealthToastProvider>
      </App>,
    );
    await waitForHydrated();

    // 触发一次挂起中的 +200 写入，确认写入已进入在途状态后再切到未缓存的昨天
    fireEvent.click(screen.getByTestId('water-quick-200'));
    await waitFor(() => {
      expect(addWaterIntakeMock).toHaveBeenCalledTimes(1);
    });
    rerender(
      <App>
        <HealthToastProvider>
          <WaterTracker date={yesterday} todayText={today} dayStartHour={0} />
        </HealthToastProvider>
      </App>,
    );

    // 写入完成后应自动重拉昨天并恢复可操作
    await act(async () => {
      releaseAdd();
      await Promise.resolve();
    });

    const hydratedPanel = await waitForHydrated();
    expect(hydratedPanel.textContent).toContain('400');
    expect(screen.getByTestId('water-quick-200')).not.toBeDisabled();
  });

  it('LM-072 & LM-073: refetches after external DB update during in-flight mutation and surfaces daily water cap message', async () => {
    const targetDate = dateFor(30);
    let releaseAdd!: () => void;
    addWaterIntakeMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        releaseAdd = () => resolve({
          record: waterRecord(targetDate, { amount: 200 }),
          intake: intake({ amount: 200 }),
        });
      }),
    );
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 0 } },
      waterRecords: [waterRecord(targetDate, { amount: 0, intakes: [] })],
    });

    render(
      <App>
        <HealthToastProvider>
          <WaterTracker date={targetDate} todayText={targetDate} dayStartHour={0} />
        </HealthToastProvider>
      </App>,
    );
    await waitForHydrated();

    const callsBefore = getDBMock.mock.calls.length;
    fireEvent.click(screen.getByTestId('water-quick-200'));
    await waitFor(() => {
      expect(addWaterIntakeMock).toHaveBeenCalledTimes(1);
    });

    // 在途写入期间收到外部 DB_UPDATED_EVENT（如 AI 刚记录了另一杯水）
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 0 } },
      waterRecords: [waterRecord(targetDate, { amount: 500, intakes: [intake({ intakeId: 'ext-1', amount: 500 })] })],
    });
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'waterRecords' } }));
    });

    await act(async () => {
      releaseAdd();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(getDBMock.mock.calls.length).toBeGreaterThan(callsBefore + 1);
      expect(screen.getByTestId('water-tracker').textContent).toContain('500');
    });

    // LM-073: 超出单日上限 20,000 mL 时展示明确提示
    addWaterIntakeMock.mockRejectedValueOnce(new WaterDailyLimitExceededError(20_000));
    fireEvent.click(screen.getByTestId('water-quick-200'));
    await waitFor(() => {
      expect(screen.getByTestId('health-toast').textContent).toContain('单日饮水量不能超过 20000 mL');
    });
  });

  it('catches getDB() rejection in undoLatestIntake and marks the last cup filled for non-200-multiple goals (2050 mL)', async () => {
    const targetDate = dateFor(31);
    getDBMock.mockResolvedValueOnce({
      settings: { diet: { dailyWaterGoal: 2050 }, schedule: { dayStartHour: 0 } },
      waterRecords: [
        waterRecord(targetDate, {
          amount: 2050,
          goal: 2050,
          intakes: [intake({ intakeId: 'goal-hit-1', amount: 2050 })],
        }),
      ],
    });

    renderTracker(targetDate);
    await waitForHydrated();

    // Goal 2050 mL has 11 cups; reaching 2050 mL must show 11 / 11 cups with Cup 11 pressed
    expect(screen.getByTestId('water-tracker').textContent).toContain('11 / 11 杯');
    const cupButtons = screen.getByTestId('water-cups').querySelectorAll('button.water-cup');
    expect(cupButtons).toHaveLength(11);
    expect(cupButtons[10]).toHaveAttribute('aria-pressed', 'true');

    // Clicking Undo when getDB() rejects must catch cleanly and surface 撤回失败 toast
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      getDBMock.mockRejectedValueOnce(new Error('db unavailable'));
      fireEvent.click(screen.getByTestId('water-undo'));
      await waitFor(() => {
        expect(screen.getByTestId('health-toast').textContent).toContain('撤回失败');
      });
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('Round 4: differentiates WaterDailyLimitExceededError, increase failure, and decrease failure toast copy in setCupAmount', async () => {
    const targetDate = dateFor(32);
    getDBMock.mockResolvedValue({
      settings: { diet: { dailyWaterGoal: 2000 }, schedule: { dayStartHour: 0 } },
      waterRecords: [
        waterRecord(targetDate, {
          amount: 400,
          goal: 2000,
          intakes: [intake({ intakeId: 'base-400', amount: 400 })],
        }),
      ],
    });

    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      renderTracker(targetDate);
      await waitForHydrated();

      const cups = screen.getByTestId('water-cups').querySelectorAll('button.water-cup');

      // 1) WaterDailyLimitExceededError when increasing via cup click shows explicit limit message
      setDailyWaterAmountMock.mockRejectedValueOnce(new WaterDailyLimitExceededError(20_000));
      fireEvent.click(cups[4]); // 1000 mL > 400 mL
      await waitFor(() => {
        expect(screen.getByTestId('health-toast').textContent).toContain('单日饮水量不能超过 20000 mL');
      });

      // 2) Generic failure on increase shows 更新饮水量失败 (not 撤回失败)
      setDailyWaterAmountMock.mockRejectedValueOnce(new Error('disk full'));
      fireEvent.click(cups[4]); // 1000 mL > 400 mL
      await waitFor(() => {
        expect(screen.getByTestId('health-toast').textContent).toContain('更新饮水量失败');
      });

      // 3) Generic failure on decrease shows 撤回失败
      setDailyWaterAmountMock.mockRejectedValueOnce(new Error('disk full'));
      fireEvent.click(cups[0]); // 200 mL < 400 mL
      await waitFor(() => {
        expect(screen.getByTestId('health-toast').textContent).toContain('撤回失败');
      });
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
