import { App } from 'antd';
import dayjs from 'dayjs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SleepRecord } from '../../../types';
import SleepHealthSection from './SleepHealthSection';
import { HealthToastProvider } from './HealthToast';
import { HealthCsvProvider } from './HealthPageChrome';
import { DB_UPDATED_EVENT } from '../../../services/db';
import { resolveSleepWindow } from './healthMetrics';

const { getDBMock, saveSleepRecordMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(),
  saveSleepRecordMock: vi.fn(async (record: SleepRecord) => ({
    record,
    records: [record],
    created: true,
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
  default: ({
    visible,
    onSuccess,
    onCancel,
  }: {
    visible: boolean;
    onSuccess: () => void;
    onCancel: () => void;
  }) => (visible ? (
    <div data-testid="mock-sleep-record-modal">
      <button type="button" onClick={onSuccess}>mock-modal-save</button>
      <button type="button" onClick={onCancel}>mock-modal-cancel</button>
    </div>
  ) : null),
}));

const today = dayjs();

const createSleepRecord = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: 'sleep-1',
  date: today.format('YYYY-MM-DD'),
  bedTime: '22:30',
  wakeTime: '06:30',
  duration: 480,
  quality: 4,
  tags: [],
  createdAt: '2026-03-01T00:00:00.000Z',
  updatedAt: '2026-03-01T06:30:00.000Z',
  deletedAt: null,
  ...overrides,
});

const renderSection = () => render(
  <App>
    <HealthToastProvider>
      <HealthCsvProvider>
        <SleepHealthSection selectedDate={today} />
      </HealthCsvProvider>
    </HealthToastProvider>
  </App>,
);

describe('SleepHealthSection refresh behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('applies sleep record updates directly from DB_UPDATED_EVENT detail value', async () => {
    getDBMock.mockResolvedValue({ sleepRecords: [] });

    renderSection();
    expect(await screen.findByTestId('sleep-empty')).toBeInTheDocument();
    expect(getDBMock).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'sleepRecords',
          value: [createSleepRecord()],
        },
      }));
    });

    expect(await screen.findByTestId('sleep-bed-chip')).toHaveTextContent('入睡 22:30');
    expect(screen.getByTestId('sleep-wake-chip')).toHaveTextContent('起床 06:30');
    expect(getDBMock).toHaveBeenCalledTimes(1);
  });

  it('refreshes records after the full-edit modal reports save success', async () => {
    getDBMock
      .mockResolvedValueOnce({ sleepRecords: [createSleepRecord()] })
      .mockResolvedValueOnce({ sleepRecords: [createSleepRecord({ bedTime: '23:00', wakeTime: '07:00', duration: 480 })] });

    renderSection();
    expect(await screen.findByTestId('sleep-bed-chip')).toHaveTextContent('入睡 22:30');

    fireEvent.click(screen.getByTestId('sleep-full-edit-button'));
    fireEvent.click(await screen.findByRole('button', { name: 'mock-modal-save' }));

    // 快速调节区随新记录同步到 23:00
    await waitFor(() => {
      expect(screen.getByTestId('sleep-bed-chip')).toHaveTextContent('入睡 23:00');
    });
    expect(getDBMock).toHaveBeenCalledTimes(2);
  });

  it('transitions cleanly from empty state to nap-only summary on DB_UPDATED_EVENT', async () => {
    getDBMock.mockResolvedValue({ sleepRecords: [] });

    renderSection();
    expect(await screen.findByTestId('sleep-empty')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'sleepRecords',
          value: [
            createSleepRecord({
              id: 'sleep-nap-live',
              bedTime: '',
              wakeTime: '',
              duration: 0,
              naps: [{ id: 'n1', startTime: '13:00', endTime: '13:30', duration: 30, note: '午睡' }],
            }),
          ],
        },
      }));
    });

    expect(await screen.findByTestId('sleep-nap-only-summary')).toBeInTheDocument();
    expect(screen.getByTestId('sleep-nap-total-duration')).toHaveTextContent('0h 30m');
    expect(screen.getByTestId('sleep-nap-list')).toHaveTextContent('13:00 → 13:30');
  });

  it('HLTHSTAT-6: flushes pending typed memo for the previous date on non-blurring date transition within 600ms', async () => {
    const day1 = dayjs('2026-05-10');
    const day2 = dayjs('2026-05-11');
    const rec1 = createSleepRecord({ id: 'sleep-day-1', date: '2026-05-10', memo: '旧备注' });
    const rec2 = createSleepRecord({ id: 'sleep-day-2', date: '2026-05-11', memo: '次日备注' });
    getDBMock.mockResolvedValue({ sleepRecords: [rec1, rec2] });

    const { rerender } = render(
      <App>
        <HealthToastProvider>
          <HealthCsvProvider>
            <SleepHealthSection selectedDate={day1} todayText="2026-05-11" />
          </HealthCsvProvider>
        </HealthToastProvider>
      </App>,
    );

    const memoInput = await screen.findByTestId('sleep-note-input');
    expect(memoInput).toHaveValue('旧备注');

    // 输入新备注但不失焦、不等待 600ms 防抖结束，直接切换 selectedDate
    fireEvent.change(memoInput, { target: { value: '切日前刚打的备注' } });
    expect(saveSleepRecordMock).not.toHaveBeenCalled();

    rerender(
      <App>
        <HealthToastProvider>
          <HealthCsvProvider>
            <SleepHealthSection selectedDate={day2} todayText="2026-05-11" />
          </HealthCsvProvider>
        </HealthToastProvider>
      </App>,
    );

    // 必须先把上一日的未保存备注落库，同时界面切到次日备注
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'sleep-day-1',
          date: '2026-05-10',
          memo: '切日前刚打的备注',
        }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
    expect(screen.getByTestId('sleep-note-input')).toHaveValue('次日备注');
  });

  it('HLTHSTAT-9: caps quickRecordSleep duration at 1435m so wakeTime never wraps onto bedTime', async () => {
    const emptyDate = dayjs('2026-05-11');
    const extremeLongRecord = createSleepRecord({
      id: 'sleep-extreme-long',
      date: '2026-05-10',
      bedTime: '23:00',
      wakeTime: '22:50',
      duration: 1430,
      sleepLatencyMinutes: 0,
    });
    getDBMock.mockResolvedValue({ sleepRecords: [extremeLongRecord] });

    render(
      <App>
        <HealthToastProvider>
          <HealthCsvProvider>
            <SleepHealthSection selectedDate={emptyDate} todayText="2026-05-11" />
          </HealthCsvProvider>
        </HealthToastProvider>
      </App>,
    );

    const empty = await screen.findByTestId('sleep-empty');
    expect(empty.textContent).toContain('约 23:00 上床、22:55 起床');
    expect(empty.textContent).not.toContain('约 23:00 上床、23:00 起床');

    fireEvent.click(screen.getByTestId('sleep-quick-record'));

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(1);
    });
    const saved = saveSleepRecordMock.mock.calls[0][0] as SleepRecord;
    expect(saved.date).toBe('2026-05-11');
    expect(saved.bedTime).toBe('23:00');
    expect(saved.wakeTime).toBe('22:55');
    expect(saved.bedTime).not.toBe(saved.wakeTime);
    expect(saved.duration).toBe(1435);
    expect(saved.duration).toBeLessThan(1440);
    expect(saved.sleepLatencyMinutes).toBe(15);
    expect(resolveSleepWindow(saved)).toMatchObject({
      inBed: 1435,
      net: 1420,
      isNapOnly: false,
    });
  });

  it('HLTHSTAT-9: caps quickRecordSleep when avgNet is exactly 1425m (prevents 1425+15=1440 wrap to equal bed/wake)', async () => {
    const emptyDate = dayjs('2026-05-11');
    const wrapBoundaryRecord = createSleepRecord({
      id: 'sleep-wrap-1425',
      date: '2026-05-10',
      bedTime: '23:00',
      wakeTime: '22:45',
      duration: 1425,
      sleepLatencyMinutes: 0,
    });
    getDBMock.mockResolvedValue({ sleepRecords: [wrapBoundaryRecord] });

    render(
      <App>
        <HealthToastProvider>
          <HealthCsvProvider>
            <SleepHealthSection selectedDate={emptyDate} todayText="2026-05-11" />
          </HealthCsvProvider>
        </HealthToastProvider>
      </App>,
    );

    await screen.findByTestId('sleep-empty');
    fireEvent.click(screen.getByTestId('sleep-quick-record'));

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(1);
    });
    const saved = saveSleepRecordMock.mock.calls[0][0] as SleepRecord;
    expect(saved.bedTime).toBe('23:00');
    expect(saved.wakeTime).toBe('22:55');
    expect(saved.duration).toBe(1435);
    expect(resolveSleepWindow(saved)).toMatchObject({
      inBed: 1435,
      net: 1420,
      isNapOnly: false,
    });
  });

  it('HLTHSTAT-10: hides contradictory 波动 ±0 分 when 1 night + 1 nap-only record yields 样本不足, and renders normalized 00:00/00:00 nap-only chart tooltip cleanly', async () => {
    const anchorDate = dayjs('2026-05-11');
    const nightRecord = createSleepRecord({
      id: 'sleep-night-1',
      date: '2026-05-10',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      sleepLatencyMinutes: 0,
    });
    const normalizedNapOnly = createSleepRecord({
      id: 'sleep-nap-normalized',
      date: '2026-05-11',
      bedTime: '00:00',
      wakeTime: '00:00',
      duration: 0,
      quality: 3,
      wakeEnergy: undefined,
      naps: [{ id: 'n1', startTime: '13:10', endTime: '13:45', duration: 35, note: '午睡' }],
    });
    getDBMock.mockResolvedValue({ sleepRecords: [nightRecord, normalizedNapOnly] });

    render(
      <App>
        <HealthToastProvider>
          <HealthCsvProvider>
            <SleepHealthSection selectedDate={anchorDate} todayText="2026-05-11" />
          </HealthCsvProvider>
        </HealthToastProvider>
      </App>,
    );

    const kpiStrip = await screen.findByTestId('health-kpi-strip');
    expect(kpiStrip.textContent).toContain('样本不足');
    expect(kpiStrip.textContent).toContain('需至少 2 晚');
    expect(kpiStrip.textContent).not.toContain('波动 ±0 分');

    // 归一化 00:00/00:00 纯午睡：工作区、图表列摘要与 tooltip 均一致显示午睡时长
    expect(screen.getByTestId('sleep-nap-total-duration')).toHaveTextContent('0h 35m');
    const cols = screen.getAllByTestId('sleep-chart-col');
    const todayCol = cols[cols.length - 1];
    expect(todayCol.querySelector('.chart-bar')).toBeNull();
    expect(todayCol).toHaveAttribute('aria-label', expect.stringContaining('午睡 0h 35m'));

    fireEvent.pointerEnter(todayCol);
    const tip = await screen.findByTestId('sleep-chart-tip');
    expect(tip.textContent).toContain('午睡 1 次');
    expect(tip.textContent).toContain('0h 35m');
    expect(tip.textContent).not.toContain('00:00 → 00:00');
  });

  it('HLTHSTAT-10: still shows 波动 ±0 分 when 2 valid night-sleep records have identical bedtimes (很稳定)', async () => {
    const anchorDate = dayjs('2026-05-11');
    getDBMock.mockResolvedValue({
      sleepRecords: [
        createSleepRecord({ id: 'sleep-n1', date: '2026-05-10', bedTime: '23:00', wakeTime: '07:00', duration: 480 }),
        createSleepRecord({ id: 'sleep-n2', date: '2026-05-11', bedTime: '23:00', wakeTime: '07:00', duration: 480 }),
      ],
    });

    render(
      <App>
        <HealthToastProvider>
          <HealthCsvProvider>
            <SleepHealthSection selectedDate={anchorDate} todayText="2026-05-11" />
          </HealthCsvProvider>
        </HealthToastProvider>
      </App>,
    );

    const kpiStrip = await screen.findByTestId('health-kpi-strip');
    expect(kpiStrip.textContent).toContain('很稳定');
    expect(kpiStrip.textContent).toContain('波动 ±0 分');
  });
});
