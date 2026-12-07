import { App } from 'antd';
import dayjs from 'dayjs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SleepRecord } from '../../../types';
import SleepHealthSection from './SleepHealthSection';
import { HealthToastProvider } from './HealthToast';
import { HealthCsvProvider } from './HealthPageChrome';
import { SLEEP_TAGS } from '../../../components/Sleep/constants';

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
    // 近 7 晚均值：净睡眠 (445 + 470 + 400) / 3 = 438 → 7h 18m（00:20 入睡晚于起床阈值前的口径与原型一致）
    expect(strip.textContent).toContain('7h 18m');
    expect(strip.textContent).toContain('在床 7h 33m');
    // 平均质量 (4+5+3)/3 = 4.0
    expect(strip.textContent).toContain('4.0');
    // 作息达标率：净睡眠 ≥7h 的两晚 / 3 → 67%
    expect(strip.textContent).toContain('67%');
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
    expect(screen.getByText('当晚睡眠')).toBeInTheDocument();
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
      );
    });

    fireEvent.click(screen.getByTestId('sleep-energy-seg-2'));
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ wakeEnergy: 2 }),
        expect.any(String),
      );
    });

    // 全量 20 项 SLEEP_TAGS 归因 chips
    const chips = screen.getByTestId('sleep-factor-chips');
    expect(chips.querySelectorAll('.factor-chip')).toHaveLength(SLEEP_TAGS.length);

    fireEvent.click(screen.getByTestId(`sleep-factor-${SLEEP_TAGS[0].value}`));
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ tags: [SLEEP_TAGS[0].value] }),
        expect.any(String),
      );
    });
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
    // 近七天窗口（activeDate -6 ~ activeDate）；fixture 未覆写 duration → 三条均 460 → 平均 7h 40m
    expect(trendPanel.textContent).toContain('睡眠趋势洞察');
    expect(trendPanel.textContent).toContain('近七天');
    expect(screen.getByTestId('sleep-trend-duration').textContent).toContain('7h 40m');
    expect(trendPanel.textContent).toContain('规律性波动：入睡 ±');
    expect(trendPanel.textContent).toContain('恢复感均值 4.0 / 5');
    expect(trendPanel.textContent).toContain('结构总览：夜间');
    expect(screen.getByTestId('sleep-trend-advice').textContent).toContain('建议：');
  });

  it('shows the trend advice line even without any sleep records', async () => {
    getDBMock.mockResolvedValue({ sleepRecords: [] });

    renderSection();

    const trendPanel = await screen.findByTestId('health-sleep-trend-panel');
    expect(trendPanel.textContent).toContain('平均睡眠时长 -');
    expect(screen.getByTestId('sleep-trend-advice').textContent).toContain('建议先补齐几天睡眠记录');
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
});
