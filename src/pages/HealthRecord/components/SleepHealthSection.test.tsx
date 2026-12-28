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
import {
  getDirtyRendererState,
  resetExternalAgentLeaseStateForTests,
} from '../../../services/externalAgentLeaseState';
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
    resetExternalAgentLeaseStateForTests();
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

  it('HLT-1: promotes source from import-* to manual on inline edit and on unmount memo flush', async () => {
    const importedRecord = createSleepRecord({
      id: 'sleep-import-1',
      source: 'import-xiaomi',
      quality: 3,
      memo: '导入原备注',
    });
    getDBMock.mockResolvedValue({ sleepRecords: [importedRecord] });

    const view = renderSection();
    fireEvent.click(await screen.findByTestId('sleep-quality-seg-5'));

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          id: 'sleep-import-1',
          quality: 5,
          source: 'manual',
        }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
    view.unmount();

    // Unmount flush with pending memo also promotes source to manual
    saveSleepRecordMock.mockClear();
    getDBMock.mockResolvedValue({
      sleepRecords: [createSleepRecord({ id: 'sleep-import-2', source: 'import-huawei', memo: '' })],
    });
    const view2 = renderSection();
    const noteInput = await screen.findByTestId('sleep-note-input');
    fireEvent.change(noteInput, { target: { value: '手动补充备注' } });
    view2.unmount();

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'sleep-import-2',
          memo: '手动补充备注',
          source: 'manual',
        }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
  });

  it('HLT-2: awaits pending memo/inline saveQueue before opening full editor modal (完整编辑 & 补充夜间睡眠)', async () => {
    let resolvePendingSave: (() => void) | null = null;
    saveSleepRecordMock.mockImplementationOnce(
      (record: SleepRecord) => new Promise((resolve) => {
        resolvePendingSave = () => resolve({ record, records: [record], created: false });
      }),
    );

    getDBMock.mockResolvedValue({
      sleepRecords: [createSleepRecord({ id: 'sleep-race-1', memo: '旧备注' })],
    });

    const view1 = renderSection();
    const noteInput = await screen.findByTestId('sleep-note-input');
    fireEvent.change(noteInput, { target: { value: '刚编辑的新备注' } });
    fireEvent.blur(noteInput);

    // Click 完整编辑 while saveSleepRecord is still pending
    fireEvent.click(screen.getByTestId('sleep-full-edit-button'));
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('mock-sleep-record-modal')).not.toBeInTheDocument();

    // Once the queued save completes, SleepRecordModal opens
    await act(async () => {
      resolvePendingSave?.();
      await Promise.resolve();
    });
    expect(await screen.findByTestId('mock-sleep-record-modal')).toBeInTheDocument();
    view1.unmount();

    // Nap-only 补充夜间睡眠 also flushes pending memo and awaits saveQueue before opening modal
    saveSleepRecordMock.mockReset();
    let resolveNapSave: (() => void) | null = null;
    saveSleepRecordMock.mockImplementationOnce(
      (record: SleepRecord) => new Promise((resolve) => {
        resolveNapSave = () => resolve({ record, records: [record], created: false });
      }),
    );
    getDBMock.mockResolvedValue({
      sleepRecords: [createSleepRecord({
        id: 'sleep-nap-race',
        bedTime: '00:00',
        wakeTime: '00:00',
        duration: 0,
        memo: '',
        naps: [{ id: 'n1', startTime: '13:00', endTime: '13:30', duration: 30 }],
      })],
    });

    renderSection();
    const napNoteInput = await screen.findByTestId('sleep-note-input');
    fireEvent.change(napNoteInput, { target: { value: '午睡备注未失焦' } });
    // Click 补充夜间睡眠 directly without blurring input first
    fireEvent.click(screen.getByRole('button', { name: /补充夜间睡眠/ }));
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'sleep-nap-race', memo: '午睡备注未失焦', source: 'manual' }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
    expect(screen.queryByTestId('mock-sleep-record-modal')).not.toBeInTheDocument();

    await act(async () => {
      resolveNapSave?.();
      await Promise.resolve();
    });
    expect(await screen.findByTestId('mock-sleep-record-modal')).toBeInTheDocument();
  });

  it('HLT-15: renders out-of-range marker for daytime sleep outside 21:00-09:00 and clamps partial edge bars inside chart-slot', async () => {
    const anchorDate = dayjs('2026-05-11');
    getDBMock.mockResolvedValue({
      sleepRecords: [
        // Completely after 09:00 window
        createSleepRecord({ id: 's-day1', date: '2026-05-09', bedTime: '09:30', wakeTime: '17:00', duration: 450 }),
        // Completely before 21:00 window
        createSleepRecord({ id: 's-day2', date: '2026-05-10', bedTime: '13:00', wakeTime: '17:00', duration: 240 }),
        // Partially overlapping near 09:00 bottom edge
        createSleepRecord({ id: 's-edge', date: '2026-05-11', bedTime: '08:50', wakeTime: '15:00', duration: 370 }),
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

    await screen.findByTestId('health-sleep-chart');
    const cols = screen.getAllByTestId('sleep-chart-col');
    const day1Col = cols.find((col) => col.getAttribute('data-date') === '2026-05-09')!;
    const day2Col = cols.find((col) => col.getAttribute('data-date') === '2026-05-10')!;
    const edgeCol = cols.find((col) => col.getAttribute('data-date') === '2026-05-11')!;

    // Out-of-window daytime sleep renders distinct marker instead of phantom/overflow bar, keeping tooltip intact
    expect(day1Col.querySelector('.chart-bar')).toBeNull();
    expect(day1Col.querySelector('[data-testid="sleep-chart-out-of-range"]')).not.toBeNull();
    expect(day2Col.querySelector('.chart-bar')).toBeNull();
    expect(day2Col.querySelector('[data-testid="sleep-chart-out-of-range"]')).not.toBeNull();

    fireEvent.pointerEnter(day1Col);
    const tip = await screen.findByTestId('sleep-chart-tip');
    expect(tip.textContent).toContain('09:30 → 17:00');
    expect(tip.style.insetBlockStart).toBe('50%');

    // Edge overlap 08:50 -> 15:00 stays strictly within [0%, 100%]
    const edgeBar = edgeCol.querySelector('.chart-bar') as HTMLElement | null;
    expect(edgeBar).not.toBeNull();
    const topPct = Number.parseFloat(edgeBar!.style.insetBlockStart);
    const sizePct = Number.parseFloat(edgeBar!.style.blockSize);
    expect(topPct).toBeLessThanOrEqual(97);
    expect(topPct + sizePct).toBeLessThanOrEqual(100);
  });

  it('T11-10: does not clobber continuous memo typing when debounced save echo or same-record DB update arrives', async () => {
    try {
      const initial = createSleepRecord({ id: 'sleep-memo-race', memo: '初始' });
      getDBMock.mockResolvedValue({ sleepRecords: [initial] });

      renderSection();
      const noteInput = await screen.findByTestId('sleep-note-input') as HTMLInputElement;
      expect(noteInput).toHaveValue('初始');

      vi.useFakeTimers();

      // 1. 输入第一段后等待 600ms 触发防抖保存
      fireEvent.change(noteInput, { target: { value: '第一段' } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(650);
      });
      expect(saveSleepRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'sleep-memo-race', memo: '第一段' }),
        expect.any(String),
        { rejectIfDeleted: true },
      );

      // 2. 用户紧接着继续续打，同时收到上一轮保存回显 / 并发同步事件
      fireEvent.change(noteInput, { target: { value: '第一段续打文字' } });
      act(() => {
        window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'sleepRecords',
            value: [createSleepRecord({ id: 'sleep-memo-race', memo: '第一段' })],
          },
        }));
      });

      // 续打文字不得被回刷抹掉，再等 600ms 后完整保存第二段
      expect(noteInput).toHaveValue('第一段续打文字');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(650);
      });
      expect(saveSleepRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'sleep-memo-race', memo: '第一段续打文字' }),
        expect.any(String),
        { rejectIfDeleted: true },
      );

      // 3. 当用户停笔且未处于待提交草稿态时，外部修改同一条记录仍可正常同步
      fireEvent.blur(noteInput);
      act(() => {
        window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
          detail: {
            key: 'sleepRecords',
            value: [createSleepRecord({ id: 'sleep-memo-race', memo: '外部更新内容' })],
          },
        }));
      });
      expect(noteInput).toHaveValue('外部更新内容');
    } finally {
      vi.useRealTimers();
    }
  });

  it('T11-16: marks sleep-health dirty while quickRecordSleep is saving and clears dirty guard on completion and failure', async () => {
    const emptyDate = dayjs('2026-05-11');
    getDBMock.mockResolvedValue({ sleepRecords: [] });

    let resolveFirst: (() => void) | null = null;
    saveSleepRecordMock.mockImplementationOnce(
      (record: SleepRecord) => new Promise((resolve) => {
        resolveFirst = () => resolve({ record, records: [record], created: true });
      }),
    );

    render(
      <App>
        <HealthToastProvider>
          <HealthCsvProvider>
            <SleepHealthSection selectedDate={emptyDate} todayText="2026-05-11" />
          </HealthCsvProvider>
        </HealthToastProvider>
      </App>,
    );

    const quickBtn = await screen.findByTestId('sleep-quick-record');
    expect(getDirtyRendererState().isDirty).toBe(false);

    fireEvent.click(quickBtn);
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(1);
    });
    expect(getDirtyRendererState()).toMatchObject({
      isDirty: true,
      dirtySourceIds: ['sleep-health'],
    });

    await act(async () => {
      resolveFirst?.();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(getDirtyRendererState()).toMatchObject({
        isDirty: false,
        dirtySourceIds: [],
      });
    });

    // 保存失败时同样清理脏标记，避免永久阻塞退出或外部协同
    let rejectSecond: ((err: Error) => void) | null = null;
    saveSleepRecordMock.mockImplementationOnce(
      () => new Promise((_, reject) => {
        rejectSecond = reject;
      }),
    );
    fireEvent.click(quickBtn);
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(2);
    });
    expect(getDirtyRendererState().isDirty).toBe(true);

    await act(async () => {
      rejectSecond?.(new Error('disk error'));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(getDirtyRendererState()).toMatchObject({
        isDirty: false,
        dirtySourceIds: [],
      });
    });
  });

  it('LM-071 & memo hydration race: caps note input at 200 chars and keeps typed draft across DB update before blur', async () => {
    const initial = createSleepRecord({ id: 'sleep-hydrated', memo: '旧备注' });
    getDBMock.mockResolvedValue({
      sleepRecords: [initial],
      settings: { schedule: { dayStartHour: 0 } },
    });

    render(
      <App>
        <HealthToastProvider>
          <HealthCsvProvider>
            <SleepHealthSection selectedDate={today} todayText={today.format('YYYY-MM-DD')} />
          </HealthCsvProvider>
        </HealthToastProvider>
      </App>,
    );

    const noteInput = await screen.findByTestId('sleep-note-input') as HTMLInputElement;
    expect(noteInput).toHaveAttribute('maxLength', '200');
    expect(noteInput.value).toBe('旧备注');

    // 在防抖尚未落盘前输入备注，并立即触发外部 DB 更新回流
    fireEvent.change(noteInput, { target: { value: '水合期间输入的备注' } });
    expect(noteInput.value).toBe('水合期间输入的备注');

    getDBMock.mockResolvedValue({
      sleepRecords: [{ ...initial, memo: '远端旧版本' }],
      settings: { schedule: { dayStartHour: 0 } },
    });
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'sleepRecords' } }));
      await Promise.resolve();
    });

    // 未提交的草稿不得被回流清空
    expect((screen.getByTestId('sleep-note-input') as HTMLInputElement).value).toBe('水合期间输入的备注');

    // 失焦必须读取最新 memoDraftRef 并保存
    fireEvent.blur(screen.getByTestId('sleep-note-input'));
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'sleep-hydrated',
          memo: '水合期间输入的备注',
        }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
  });
});
