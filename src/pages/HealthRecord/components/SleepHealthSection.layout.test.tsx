import { App } from 'antd';
import dayjs from 'dayjs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_UPDATED_EVENT } from '../../../services/db';
import type { SleepRecord } from '../../../types';
import SleepHealthSection from './SleepHealthSection';
import { HealthToastProvider } from './HealthToast';
import { HealthCsvProvider } from './HealthPageChrome';
import { SLEEP_TAGS } from '../../../components/Sleep/constants';
import { getSleepFactorMeta, SLEEP_FACTOR_LABELS } from '../../../constants/sleepFactors';

const { getDBMock, saveSleepRecordMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(),
  saveSleepRecordMock: vi.fn(async (record: SleepRecord) => ({
    record,
    records: [record],
    created: false,
  })),
}));

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

vi.mock('../../../commands/wellness', () => ({
  saveSleepRecord: saveSleepRecordMock,
}));

vi.mock('../../../components/Sleep/SleepRecordModal', () => ({
  default: ({ visible }: { visible: boolean }) => (
    visible ? <div data-testid="sleep-record-modal">sleep modal</div> : null
  ),
}));

const today = dayjs();

const createSleepRecord = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: overrides.id ?? 'sleep-1',
  date: overrides.date ?? today.format('YYYY-MM-DD'),
  bedTime: overrides.bedTime ?? '23:20',
  wakeTime: overrides.wakeTime ?? '07:00',
  duration: overrides.duration ?? 460,
  quality: overrides.quality ?? 4,
  tags: overrides.tags ?? [],
  memo: overrides.memo,
  createdAt: '2026-05-10T00:00:00.000Z',
  updatedAt: '2026-05-10T07:00:00.000Z',
  deletedAt: null,
  sleepLatencyMinutes: overrides.sleepLatencyMinutes ?? 15,
  nightAwakenings: overrides.nightAwakenings ?? 1,
  wakeEnergy: overrides.wakeEnergy ?? 4,
  naps: overrides.naps,
});

const renderSection = (
  props: { selectedDate?: dayjs.Dayjs; onSelectDate?: (date: dayjs.Dayjs) => void } = {},
) => render(
  <App>
    <HealthToastProvider>
      <HealthCsvProvider>
        <SleepHealthSection
          selectedDate={props.selectedDate ?? today}
          onSelectDate={props.onSelectDate}
        />
      </HealthCsvProvider>
    </HealthToastProvider>
  </App>,
);

describe('SleepHealthSection layout（原型睡眠主舞台）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the 4-cell KPI strip computed from the real last-7-nights records', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [
        createSleepRecord({ quality: 4, sleepLatencyMinutes: 15 }),
        createSleepRecord({
          id: 'sleep-2',
          date: today.subtract(1, 'day').format('YYYY-MM-DD'),
          bedTime: '23:30',
          wakeTime: '07:30',
          quality: 5,
          sleepLatencyMinutes: 10,
        }),
        createSleepRecord({
          id: 'sleep-3',
          date: today.subtract(2, 'day').format('YYYY-MM-DD'),
          bedTime: '00:20',
          wakeTime: '07:20',
          quality: 3,
          sleepLatencyMinutes: 20,
        }),
      ],
    });

    renderSection();

    const strip = await screen.findByTestId('health-kpi-strip');
    // T11-06：顶部 KPI 与底部洞察统一委托 wellnessTrends.ts（净睡眠 (445 + 450 + 440) / 3 = 445 → 7h 25m）
    expect(strip.textContent).toContain('7h 25m');
    expect(strip.textContent).toContain('在床 7h 40m');
    // 平均质量 (4+5+3)/3 = 4.0
    expect(strip.textContent).toContain('4.0');
    // 作息达标率：净睡眠 ≥7h 的三晚 / 3 → 100%
    expect(strip.textContent).toContain('100%');
    expect(strip.textContent).toContain('入睡规律度');
    expect(screen.getByTitle('净睡眠达到 7 小时及以上的天数占比')).toBeInTheDocument();
  });

  it('keeps the quick adjust region with the save state bar and the full-edit modal entry', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [createSleepRecord()],
    });

    renderSection();

    await screen.findByTestId('sleep-quick-track');
    expect(screen.getByTestId('sleep-save-state')).toHaveTextContent('✓ 已自动保存');
    expect(screen.getByTestId('sleep-full-edit-button')).toBeInTheDocument();
    expect(screen.getByText('昨夜睡眠')).toBeInTheDocument();
    expect(screen.getByText('主观感受与归因')).toBeInTheDocument();
    expect(screen.getByText('修改后自动保存')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sleep-full-edit-button'));
    expect(screen.getByTestId('sleep-record-modal')).toBeInTheDocument();
  });

  it('commits quality, energy, and factor changes through the shared saveSleepRecord path', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [createSleepRecord({ tags: [] })],
    });

    renderSection();

    fireEvent.click(await screen.findByTestId('sleep-quality-seg-5'));
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ quality: 5 }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });

    fireEvent.click(screen.getByTestId('sleep-energy-seg-2'));
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ wakeEnergy: 2 }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });

    // 归因默认折叠为 6 项高频常用项 + 展开按钮；点击展开后呈现全量 20 项 SLEEP_TAGS
    const chips = screen.getByTestId('sleep-factor-chips');
    expect(chips.querySelectorAll('.factor-chip:not(.factor-chip--more)')).toHaveLength(6);
    const toggleBtn = screen.getByTestId('sleep-factor-expand-toggle');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(toggleBtn).toHaveTextContent(`+ 更多归因 (${SLEEP_TAGS.length - 6})`);

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(toggleBtn).toHaveTextContent('收起常用项');
    expect(chips.querySelectorAll('.factor-chip:not(.factor-chip--more)')).toHaveLength(SLEEP_TAGS.length);

    fireEvent.click(screen.getByTestId(`sleep-factor-${SLEEP_TAGS[0].value}`));
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ tags: [SLEEP_TAGS[0].value] }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
  });

  it('keeps non-common selected sleep factors visible even while collapsed', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [createSleepRecord({ tags: ['hot_bath'] })],
    });

    renderSection();

    const chips = await screen.findByTestId('sleep-factor-chips');
    expect(chips.querySelectorAll('.factor-chip:not(.factor-chip--more)')).toHaveLength(7);
    expect(screen.getByTestId('sleep-factor-hot_bath')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('sleep-factor-expand-toggle')).toHaveTextContent(`+ 更多归因 (${SLEEP_TAGS.length - 7})`);
  });

  it('saves the one-line memo on blur', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [createSleepRecord({ memo: undefined })],
    });

    renderSection();

    const noteInput = await screen.findByTestId('sleep-note-input');
    fireEvent.change(noteInput, { target: { value: '睡前读了 20 分钟' } });
    fireEvent.blur(noteInput);

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ memo: '睡前读了 20 分钟' }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
  });

  it('switches the rhythm chart between 7 and 14 days and picks a day by clicking a column', async () => {
    const onSelectDate = vi.fn();
    getDBMock.mockResolvedValue({
      sleepRecords: [
        createSleepRecord(),
        createSleepRecord({
          id: 'sleep-2',
          date: today.subtract(1, 'day').format('YYYY-MM-DD'),
        }),
      ],
    });

    renderSection({ onSelectDate });

    await screen.findByTestId('health-sleep-chart');
    expect(screen.getAllByTestId('sleep-chart-col')).toHaveLength(7);

    fireEvent.click(screen.getByTestId('sleep-chart-range-14'));
    expect(screen.getAllByTestId('sleep-chart-col')).toHaveLength(14);

    // 点选昨天列 → 切日
    const cols = screen.getAllByTestId('sleep-chart-col');
    const yesterdayCol = cols.find((col) => col.getAttribute('data-date') === today.subtract(1, 'day').format('YYYY-MM-DD'));
    expect(yesterdayCol).toBeDefined();
    fireEvent.click(yesterdayCol as HTMLElement);
    expect(onSelectDate).toHaveBeenCalledTimes(1);
    expect(onSelectDate.mock.calls[0][0].format('YYYY-MM-DD')).toBe(
      today.subtract(1, 'day').format('YYYY-MM-DD'),
    );

    // hover 出 tooltip（选有记录的最后一列 = 今天）
    fireEvent.pointerEnter(cols[cols.length - 1]);
    await waitFor(() => {
      expect(screen.getByTestId('sleep-chart-tip')).toBeInTheDocument();
    });
    expect(screen.getByTestId('sleep-chart-tip').textContent).toContain('质量 4/5');
  });

  it('shows the default empty state and quick-records one night through saveSleepRecord', async () => {
    getDBMock.mockResolvedValue({ sleepRecords: [] });

    renderSection();

    const empty = await screen.findByTestId('sleep-empty');
    expect(empty.textContent).toContain('还没有睡眠记录');
    expect(screen.getByTestId('sleep-quick-record')).toHaveTextContent('快速记一晚');
    // 空态可直接进全字段弹窗新增（保留清单 15/16：SleepRecordModal 新增通道不经落库即可达）
    const recordButton = screen.getByTestId('sleep-empty-record');
    expect(recordButton).toHaveTextContent('记录睡眠');
    expect(screen.getByTestId('sleep-empty-csv')).toBeInTheDocument();

    fireEvent.click(recordButton);
    expect(screen.getByTestId('sleep-record-modal')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sleep-quick-record'));
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(1);
    });
    expect(saveSleepRecordMock.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        date: today.format('YYYY-MM-DD'),
        bedTime: '23:00',
        wakeTime: '07:00',
        quality: 4,
      }),
    );
  });

  it('renders the seven-night sleep trend insight with real aggregates', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [
        createSleepRecord({ wakeEnergy: 4, sleepLatencyMinutes: 15 }),
        createSleepRecord({
          id: 'sleep-2',
          date: today.subtract(1, 'day').format('YYYY-MM-DD'),
          bedTime: '23:30',
          wakeTime: '07:30',
          quality: 5,
          sleepLatencyMinutes: 10,
          wakeEnergy: 5,
        }),
        createSleepRecord({
          id: 'sleep-3',
          date: today.subtract(2, 'day').format('YYYY-MM-DD'),
          bedTime: '23:40',
          wakeTime: '07:20',
          quality: 4,
          sleepLatencyMinutes: 20,
          wakeEnergy: 3,
        }),
      ],
    });

    renderSection();

    const trendPanel = await screen.findByTestId('health-sleep-trend-panel');
    // D-03 / HLTH-03：顶部 KPI 与底部洞察统一按净睡眠时长计算（445 + 450 + 440) / 3 = 445 → 7h 25m
    const expectedStart = today.subtract(6, 'day').format('MM/DD');
    const expectedEnd = today.format('MM/DD');
    expect(trendPanel.textContent).toContain('睡眠趋势洞察');
    expect(screen.getByTestId('sleep-trend-range')).toHaveTextContent(`近七天 · ${expectedStart} – ${expectedEnd}`);
    expect(screen.getByTestId('sleep-trend-duration').textContent).toContain('7h 25m');
    expect(trendPanel.textContent).toContain('规律性波动：入睡 ±');
    expect(trendPanel.textContent).toContain('恢复感均值 4.0 / 5');
    expect(trendPanel.textContent).toContain('结构总览：夜间');
    expect(screen.getByTestId('sleep-trend-advice').textContent).toContain('建议：');
    expect(screen.getByTestId('sleep-trend-advice').textContent).not.toContain('建议：建议');
    expect(trendPanel.querySelectorAll('.sleep-trend-line strong').length).toBeGreaterThanOrEqual(5);
  });

  it('shows the trend advice line even without any sleep records', async () => {
    getDBMock.mockResolvedValue({ sleepRecords: [] });

    renderSection();

    const trendPanel = await screen.findByTestId('health-sleep-trend-panel');
    expect(trendPanel.textContent).toContain('平均睡眠时长 -');
    expect(screen.getByTestId('sleep-trend-advice').textContent).toContain('建议：先补齐几天睡眠记录');
    expect(screen.getByTestId('sleep-trend-advice').textContent).not.toContain('建议：建议');
  });

  it('switches the empty state to the average-based copy when history exists', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [createSleepRecord()],
    });

    renderSection({ selectedDate: today.subtract(3, 'day') });

    const empty = await screen.findByTestId('sleep-empty');
    expect(empty.textContent).toContain('还没有睡眠记录');
    expect(empty.textContent).toMatch(/近 \d+ 晚平均/);
    expect(screen.getByTestId('sleep-quick-record')).toHaveTextContent('按均值快速记录');
  });

  it('T11-06: aligns top KPIs, chart/workspace deduped record, and bottom trend insight when duplicate dates and nap-only records exist', async () => {
    const todayStr = today.format('YYYY-MM-DD');
    const yesterdayStr = today.subtract(1, 'day').format('YYYY-MM-DD');
    getDBMock.mockResolvedValue({
      sleepRecords: [
        createSleepRecord({
          id: 'sleep-stale',
          date: todayStr,
          bedTime: '01:00',
          wakeTime: '07:00',
          duration: 360,
          sleepLatencyMinutes: 0,
          updatedAt: '2026-05-10T06:00:00.000Z',
        }),
        createSleepRecord({
          id: 'sleep-latest',
          date: todayStr,
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          sleepLatencyMinutes: 0,
          updatedAt: '2026-05-10T09:00:00.000Z',
        }),
        createSleepRecord({
          id: 'sleep-nap-only',
          date: yesterdayStr,
          bedTime: '00:00',
          wakeTime: '00:00',
          duration: 0,
          naps: [{ id: 'n1', startTime: '13:00', endTime: '13:35', duration: 35 }],
        }),
      ],
    });

    renderSection();

    const strip = await screen.findByTestId('health-kpi-strip');
    const trendPanel = await screen.findByTestId('health-sleep-trend-panel');
    expect(strip.textContent).toContain('8h 00m');
    expect(screen.getByTestId('sleep-trend-duration')).toHaveTextContent('8h 00m');
    expect(trendPanel.textContent).toContain('夜间 8.0h');
    expect(screen.getByTestId('sleep-bed-chip')).toHaveTextContent('入睡 23:00');
  });

  it('SLP-05 & SLP-06: renders 20:30 early bedtime rhythm bar from top 0% and keeps chart-tip em high-contrast', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [
        createSleepRecord({ bedTime: '20:30', wakeTime: '06:30', duration: 600 }),
      ],
    });

    renderSection();

    await screen.findByTestId('health-sleep-chart');
    const cols = screen.getAllByTestId('sleep-chart-col');
    const todayCol = cols[cols.length - 1];
    const bar = todayCol.querySelector('.chart-bar') as HTMLElement | null;
    expect(bar).not.toBeNull();
    expect(bar?.style.insetBlockStart).toBe('0%');
    expect(parseFloat(bar?.style.blockSize ?? '0')).toBeGreaterThan(75);

    const nodeProcess = process as NodeJS.Process & {
      getBuiltinModule?: (name: 'fs') => typeof import('node:fs');
    };
    const prototypeCss = nodeProcess.getBuiltinModule?.('fs').readFileSync(
      'src/pages/HealthRecord/health-prototype.css',
      'utf8',
    ) ?? '';
    expect(prototypeCss).toMatch(/\.chart-tip em\s*\{[^}]*color-mix\(in srgb,\s*var\(--lm-toast-text\)\s*72%,\s*transparent\)/s);
  });

  it('SLP-09: does not clear existing memo on Enter when memoDraft is null and syncs external memo updates', async () => {
    const initial = createSleepRecord({ memo: '原有睡前备注' });
    getDBMock.mockResolvedValue({ sleepRecords: [initial] });

    renderSection();

    const noteInput = await screen.findByTestId('sleep-note-input') as HTMLInputElement;
    expect(noteInput.value).toBe('原有睡前备注');

    fireEvent.keyDown(noteInput, { key: 'Enter' });
    expect(saveSleepRecordMock).not.toHaveBeenCalled();
    expect(noteInput.value).toBe('原有睡前备注');

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'sleepRecords',
          value: [createSleepRecord({ memo: '弹窗更新后的备注' })],
        },
      }));
    });
    expect(noteInput.value).toBe('弹窗更新后的备注');
  });

  it('SLP-10: merges rapid consecutive clicks across quality, wakeEnergy, and factor tags without stale overwrite', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [createSleepRecord({ quality: 3, wakeEnergy: 2, tags: [] })],
    });

    renderSection();

    const qualityBtn = await screen.findByTestId('sleep-quality-seg-5');
    const energyBtn = screen.getByTestId('sleep-energy-seg-4');
    const factor1 = screen.getByTestId('sleep-factor-caffeine');
    const factor2 = screen.getByTestId('sleep-factor-reading');

    fireEvent.click(qualityBtn);
    fireEvent.click(energyBtn);
    fireEvent.click(factor1);
    fireEvent.click(factor2);

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(4);
    });
    expect(saveSleepRecordMock.mock.calls[3][0]).toEqual(
      expect.objectContaining({
        quality: 5,
        wakeEnergy: 4,
        tags: ['caffeine', 'reading'],
      }),
    );
  });

  it('SLP-13: does not highlight energy segment 3 when wakeEnergy is undefined and allows clicking it directly', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [createSleepRecord({ wakeEnergy: undefined })],
    });

    renderSection();

    const seg3 = await screen.findByTestId('sleep-energy-seg-3');
    expect(seg3).not.toHaveClass('is-on');
    expect(seg3).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(seg3);
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ wakeEnergy: 3 }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
  });

  it('shows 需至少 2 晚 for single record regularity, supports keyboard chart focus with edge-clamped tip, and tracks save error state', async () => {
    getDBMock.mockResolvedValue({
      sleepRecords: [
        createSleepRecord({ date: today.subtract(6, 'day').format('YYYY-MM-DD') }),
      ],
    });

    renderSection({ selectedDate: today.subtract(6, 'day') });

    const strip = await screen.findByTestId('health-kpi-strip');
    expect(strip.textContent).toContain('需至少 2 晚');

    // 键盘聚焦最左列 -> 显示边缘对齐的 chart-tip
    const cols = screen.getAllByTestId('sleep-chart-col');
    expect(cols[0]).toHaveAttribute('tabindex', '0');
    fireEvent.focus(cols[0]);
    const tip = await screen.findByTestId('sleep-chart-tip');
    expect(tip.style.insetInlineStart).toBe('0%');
    expect(tip.style.transform).toContain('translate(0%');
    fireEvent.blur(cols[0]);
    expect(screen.queryByTestId('sleep-chart-tip')).not.toBeInTheDocument();

    // 保存失败显示保存失败状态
    saveSleepRecordMock.mockRejectedValueOnce(new Error('write error'));
    fireEvent.click(screen.getByTestId('sleep-quality-seg-5'));
    await waitFor(() => {
      expect(screen.getByTestId('sleep-save-state')).toHaveTextContent('保存失败');
    });
    expect(screen.getByTestId('sleep-save-state')).toHaveClass('is-error');
  });

  it('D-05: shows previous-day overnight hint and navigation button in empty state when previous night crossed midnight', async () => {
    const onSelectDate = vi.fn();
    const anchorDate = dayjs('2026-12-22');
    const previousDateText = '2026-12-21';
    getDBMock.mockResolvedValue({
      sleepRecords: [
        createSleepRecord({
          id: 'sleep-prev-overnight',
          date: previousDateText,
          bedTime: '23:30',
          wakeTime: '07:30',
          duration: 480,
        }),
      ],
    });

    renderSection({ selectedDate: anchorDate, onSelectDate });

    const empty = await screen.findByTestId('sleep-empty');
    expect(empty.textContent).toContain('12/22 还没有睡眠记录');
    expect(screen.getByTestId('sleep-empty-overnight-hint')).toHaveTextContent(
      '睡眠记录默认按醒来日期归属；前一天（12/21）有一条夜间睡眠记录，如需查看可跳转前一天',
    );
    const viewPrevBtn = screen.getByTestId('sleep-empty-view-previous');
    expect(viewPrevBtn).toHaveTextContent('查看 12/21 记录');
    expect(viewPrevBtn.querySelector('[data-figma-icon="arrow-left"]')).not.toBeNull();

    fireEvent.click(viewPrevBtn);
    expect(onSelectDate).toHaveBeenCalledTimes(1);
    expect(onSelectDate.mock.calls[0][0].format('YYYY-MM-DD')).toBe(previousDateText);
  });

  it('TM-23: shows previous-day hint for early-morning bedtime (<06:00) and omits it for nap-only previous record', async () => {
    const anchorDate = dayjs('2026-12-22');
    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        createSleepRecord({
          id: 'sleep-prev-early-morning',
          date: '2026-12-21',
          bedTime: '01:30',
          wakeTime: '09:00',
          duration: 450,
        }),
      ],
    });

    const view = renderSection({ selectedDate: anchorDate });

    await screen.findByTestId('sleep-empty');
    expect(screen.getByTestId('sleep-empty-overnight-hint')).toHaveTextContent(
      '睡眠记录默认按醒来日期归属；前一天（12/21）有一条夜间睡眠记录，如需查看可跳转前一天',
    );
    expect(screen.getByTestId('sleep-empty-view-previous')).toBeInTheDocument();
    view.unmount();

    getDBMock.mockResolvedValueOnce({
      sleepRecords: [
        createSleepRecord({
          id: 'sleep-prev-nap-only',
          date: '2026-12-21',
          bedTime: '00:00',
          wakeTime: '00:00',
          duration: 0,
          naps: [{ id: 'nap-1', startTime: '13:00', endTime: '13:30', duration: 30 }],
        }),
      ],
    });

    renderSection({ selectedDate: anchorDate });

    await screen.findByTestId('sleep-empty');
    expect(screen.queryByTestId('sleep-empty-overnight-hint')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sleep-empty-view-previous')).not.toBeInTheDocument();
  });

  it('RC-6: safely renders nap-only sleep records with nap total, nap items, and NaN-free chart tooltip', async () => {
    const napOnlyRecord = createSleepRecord({
      id: 'sleep-nap-only',
      date: today.format('YYYY-MM-DD'),
      bedTime: '',
      wakeTime: '',
      duration: 0,
      quality: 3,
      wakeEnergy: undefined,
      naps: [
        { id: 'nap-1', startTime: '13:10', endTime: '13:45', duration: 35, note: '午间小憩' },
      ],
    });
    getDBMock.mockResolvedValue({
      sleepRecords: [napOnlyRecord],
    });

    renderSection();

    const napSummary = await screen.findByTestId('sleep-nap-only-summary');
    expect(screen.getByTestId('sleep-nap-total-duration')).toHaveTextContent('0h 35m');
    expect(napSummary.textContent).toContain('午睡次数 1 次');
    expect(screen.getByTestId('sleep-nap-list').textContent).toContain('13:10 → 13:45');
    expect(screen.getByTestId('sleep-nap-list').textContent).toContain('午间小憩');
    expect(screen.getByTestId('sleep-nap-list').textContent).toContain('35m');
    expect(napSummary.textContent).not.toContain('NaN');

    // 节律图不应为纯午睡画出虚假的 00:00 柱条，悬停应安全显示午睡 tooltip
    const cols = screen.getAllByTestId('sleep-chart-col');
    const todayCol = cols[cols.length - 1];
    expect(todayCol.querySelector('.chart-bar')).toBeNull();
    fireEvent.pointerEnter(todayCol);
    const tip = await screen.findByTestId('sleep-chart-tip');
    expect(tip.textContent).toContain('午睡 1 次');
    expect(tip.textContent).toContain('0h 35m');
    expect(tip.textContent).not.toContain('NaN');
  });

  it('T11-12: clamps out-of-range/NaN quality & wakeEnergy scores and unifies alcohol factor naming as 饮酒', async () => {
    const alcoholTag = SLEEP_TAGS.find((tag) => tag.value === 'alcohol');
    expect(alcoholTag?.label).toBe('饮酒');
    expect(SLEEP_FACTOR_LABELS.alcohol).toBe('饮酒');
    expect(getSleepFactorMeta('酒精')?.id).toBe('alcohol');
    expect(getSleepFactorMeta('饮酒')?.id).toBe('alcohol');

    getDBMock.mockResolvedValue({
      sleepRecords: [
        createSleepRecord({
          quality: 0 as unknown as SleepRecord['quality'],
          wakeEnergy: Number.NaN as unknown as SleepRecord['wakeEnergy'],
        }),
      ],
    });

    renderSection();

    const qualityGroup = await screen.findByRole('group', { name: '睡眠质量' });
    const energyGroup = screen.getByRole('group', { name: '晨间精力' });
    expect(qualityGroup.querySelector('.seg__thumb')).toBeNull();
    expect(energyGroup.querySelector('.seg__thumb')).toBeNull();
    expect(energyGroup.getAttribute('style')).toContain('--i: 0');
    expect(screen.getByText('未评分')).toBeInTheDocument();

    const cols = screen.getAllByTestId('sleep-chart-col');
    fireEvent.pointerEnter(cols[cols.length - 1]);
    const tip = await screen.findByTestId('sleep-chart-tip');
    expect(tip.textContent).toContain('质量 -/5 · 精力 -/5');
    expect(tip.textContent).not.toContain('0/5');
    expect(tip.textContent).not.toContain('NaN');
  });

  it('B-30: anchors bottom sleep trend insight window to selectedDate instead of today', async () => {
    const targetDay = today.subtract(4, 'day');
    getDBMock.mockResolvedValue({
      sleepRecords: [
        createSleepRecord({
          id: 'sleep-target',
          date: targetDay.format('YYYY-MM-DD'),
          bedTime: '23:00',
          wakeTime: '06:00',
          duration: 420,
          sleepLatencyMinutes: 0,
        }),
        createSleepRecord({
          id: 'sleep-today',
          date: today.format('YYYY-MM-DD'),
          bedTime: '22:00',
          wakeTime: '08:00',
          duration: 600,
          sleepLatencyMinutes: 0,
        }),
      ],
    });

    renderSection({ selectedDate: targetDay });

    await screen.findByTestId('health-sleep-trend-panel');
    const expectedStart = targetDay.subtract(6, 'day').format('MM/DD');
    const expectedEnd = targetDay.format('MM/DD');
    expect(screen.getByTestId('sleep-trend-range')).toHaveTextContent(`近七天 · ${expectedStart} – ${expectedEnd}`);
    expect(screen.getByTestId('sleep-trend-duration')).toHaveTextContent('7h 00m');
  });
});
