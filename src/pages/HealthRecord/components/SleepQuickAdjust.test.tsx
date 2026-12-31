import { App } from 'antd';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SleepRecord } from '../../../types';
import SleepQuickAdjust from './SleepQuickAdjust';
import { HealthToastProvider } from './HealthToast';

const baseRecord = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: 'sleep-1',
  date: '2026-05-10',
  bedTime: '23:20',
  wakeTime: '07:00',
  duration: 460,
  quality: 4,
  tags: [],
  sleepLatencyMinutes: 15,
  nightAwakenings: 1,
  createdAt: '2026-05-10T00:00:00.000Z',
  updatedAt: '2026-05-10T07:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const renderAdjust = (
  record = baseRecord(),
  previousNet: number | null = null,
  onCommit = vi.fn(),
) => {
  render(
    <SleepQuickAdjust record={record} previousNet={previousNet} onCommit={onCommit} />,
  );
  return { onCommit };
};

describe('SleepQuickAdjust（当晚睡眠快速调节）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the net-sleep hero, track, chips, and compare row from the real record', () => {
    const { onCommit } = renderAdjust(baseRecord(), 400);

    expect(screen.getByTestId('sleep-net-value')).toHaveTextContent('7h 25m');
    expect(screen.getByTestId('sleep-inbed-value')).toHaveTextContent('7h 40m');
    expect(screen.getByTestId('sleep-eff-value')).toHaveTextContent('97%');
    expect(screen.getByTestId('sleep-bed-chip')).toHaveTextContent('入睡 23:20');
    expect(screen.getByTestId('sleep-wake-chip')).toHaveTextContent('起床 07:00');
    expect(screen.getByTestId('sleep-latency-chip')).toHaveTextContent('入睡耗时 15m');
    expect(screen.getByTestId('sleep-awakenings-chip')).toHaveTextContent('夜醒 1 次');
    expect(screen.getByTestId('sleep-compare')).toHaveTextContent('较前一晚 +45m');

    const bedHandle = screen.getByTestId('sleep-handle-bed');
    expect(bedHandle.getAttribute('style')).toContain('20.83333');
    expect(screen.getByTestId('sleep-quick-track')).toBeInTheDocument();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('steps handles with arrow keys (5 minutes, Shift 15) and commits the patched record', () => {
    const onCommit = vi.fn();
    renderAdjust(baseRecord(), null, onCommit);

    const bedHandle = screen.getByTestId('sleep-handle-bed');
    fireEvent.keyDown(bedHandle, { key: 'ArrowRight' });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ bedTime: '23:25', wakeTime: '07:00' }),
    );

    fireEvent.keyDown(bedHandle, { key: 'ArrowLeft', shiftKey: true });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ bedTime: '23:10', wakeTime: '07:00' }),
    );

    const wakeHandle = screen.getByTestId('sleep-handle-wake');
    fireEvent.keyDown(wakeHandle, { key: 'ArrowRight', shiftKey: true });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ bedTime: '23:10', wakeTime: '07:15', duration: 485 }),
    );
  });

  it('clamps bed to the track start and to wake − latency − 30, and wake to the track end', () => {
    const onCommit = vi.fn();
    renderAdjust(baseRecord(), null, onCommit);

    const bedHandle = screen.getByTestId('sleep-handle-bed');
    // 下界：入睡最早到轨道起点 20:00
    for (let index = 0; index < 40; index += 1) {
      fireEvent.keyDown(bedHandle, { key: 'ArrowLeft' });
    }
    expect(onCommit.mock.calls.at(-1)?.[0].bedTime).toBe('20:00');

    // 上界：入睡最晚到 wake − latency − 30 = 06:15（净睡眠 ≥ 30 分钟）
    for (let index = 0; index < 130; index += 1) {
      fireEvent.keyDown(bedHandle, { key: 'ArrowRight' });
    }
    expect(onCommit.mock.calls.at(-1)?.[0].bedTime).toBe('06:15');

    const wakeHandle = screen.getByTestId('sleep-handle-wake');
    // 起床最多到次日 12:00
    for (let index = 0; index < 60; index += 1) {
      fireEvent.keyDown(wakeHandle, { key: 'ArrowRight' });
    }
    expect(onCommit.mock.calls.at(-1)?.[0].wakeTime).toBe('12:00');
  });

  it('accepts only valid chip edits: rejects in-bed under 60m and net under 30m, accepts valid values', () => {
    const onCommit = vi.fn();
    renderAdjust(baseRecord(), null, onCommit);

    // 入睡 chip 编辑为 06:50 → 在床仅 10 分钟，非法不提交
    fireEvent.click(screen.getByTestId('sleep-bed-chip'));
    const timeInput = document.querySelector('.sleep-times input.chip') as HTMLInputElement;
    fireEvent.change(timeInput, { target: { value: '06:50' } });
    fireEvent.keyDown(timeInput, { key: 'Enter' });
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByTestId('sleep-bed-chip')).toHaveTextContent('入睡 23:20');

    // 入睡 chip 编辑为 23:00 → 合法（净睡眠 7h45m）
    fireEvent.click(screen.getByTestId('sleep-bed-chip'));
    const timeInput2 = document.querySelector('.sleep-times input.chip') as HTMLInputElement;
    fireEvent.change(timeInput2, { target: { value: '23:00' } });
    fireEvent.keyDown(timeInput2, { key: 'Enter' });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ bedTime: '23:00', wakeTime: '07:00' }),
    );

    // 耗时 chip 限幅 0-360（且不超过 inBed - 30）
    fireEvent.click(screen.getByTestId('sleep-latency-chip'));
    const latencyInput = document.querySelector('.sleep-times input.chip') as HTMLInputElement;
    fireEvent.change(latencyInput, { target: { value: '600' } });
    fireEvent.keyDown(latencyInput, { key: 'Enter' });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sleepLatencyMinutes: 360 }),
    );

    // Escape 取消编辑
    fireEvent.click(screen.getByTestId('sleep-wake-chip'));
    const wakeInput = document.querySelector('.sleep-times input.chip') as HTMLInputElement;
    fireEvent.keyDown(wakeInput, { key: 'Escape' });
    expect(screen.getByTestId('sleep-wake-chip')).toHaveTextContent('起床 07:00');
  });

  it('cycles night awakenings 0-4 and marks the warn state at 2+', () => {
    const onCommit = vi.fn();
    renderAdjust(baseRecord({ nightAwakenings: 0 }), null, onCommit);

    const chip = screen.getByTestId('sleep-awakenings-chip');
    fireEvent.click(chip);
    expect(chip).toHaveTextContent('夜醒 1 次');
    fireEvent.click(chip);
    expect(chip).toHaveTextContent('夜醒 2 次');
    expect(chip).toHaveClass('is-warn');
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ nightAwakenings: 2 }),
    );

    for (let index = 0; index < 3; index += 1) {
      fireEvent.click(chip);
    }
    // 2→3→4→0 循环回零
    expect(chip).toHaveTextContent('夜醒 0 次');
    expect(chip).not.toHaveClass('is-warn');
  });

  it('shows the no-previous-data hint when there is nothing to compare', () => {
    renderAdjust(baseRecord(), null);
    expect(screen.getByTestId('sleep-compare')).toHaveTextContent('没有前一晚数据可对比');
    expect(screen.getByTestId('sleep-compare-late')).toHaveTextContent('实际晚 20m');
  });

  it('SLP-02: keeps latestRef synced across external record switches and interactions so tapping a handle never reverts to stale values', () => {
    const onCommit = vi.fn();
    const { rerender } = render(
      <SleepQuickAdjust
        record={baseRecord({ id: 'sleep-a', date: '2026-05-09', bedTime: '23:20', wakeTime: '07:00', sleepLatencyMinutes: 15 })}
        previousNet={null}
        onCommit={onCommit}
      />,
    );

    // 切换日期 / 外部 record 更新（LM-018: 起止时间未改时严格保留 record.duration）
    rerender(
      <SleepQuickAdjust
        record={baseRecord({ id: 'sleep-b', date: '2026-05-10', bedTime: '22:30', wakeTime: '06:45', duration: 495, sleepLatencyMinutes: 10 })}
        previousNet={null}
        onCommit={onCommit}
      />,
    );

    const rail = document.querySelector('.sleep-track__rail') as HTMLDivElement;
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 320,
      height: 18,
      right: 320,
      bottom: 18,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // 轻点手柄（pointerDown + pointerUp 无移动）不应回退到旧记录 23:20 / 07:00 / 15
    const bedHandle = screen.getByTestId('sleep-handle-bed');
    fireEvent.pointerDown(bedHandle);
    fireEvent.pointerUp(window);
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        bedTime: '22:30',
        wakeTime: '06:45',
        sleepLatencyMinutes: 10,
        duration: 495,
      }),
    );

    // 键盘微调后再次轻点手柄，也不应回退
    fireEvent.keyDown(bedHandle, { key: 'ArrowRight', shiftKey: true });
    fireEvent.pointerDown(bedHandle);
    fireEvent.pointerUp(window);
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        bedTime: '22:45',
        wakeTime: '06:45',
        sleepLatencyMinutes: 10,
        duration: 480,
      }),
    );
  });

  it('SLP-03: enters readonly track protection for out-of-track schedules and preserves real duration on awakening/latency edits', () => {
    const onCommit = vi.fn();
    const { rerender } = render(
      <SleepQuickAdjust
        record={baseRecord({ bedTime: '19:00', wakeTime: '07:00', duration: 720, sleepLatencyMinutes: 15, nightAwakenings: 0 })}
        previousNet={null}
        onCommit={onCommit}
      />,
    );

    const track = screen.getByTestId('sleep-quick-track');
    expect(track).toHaveAttribute('data-readonly', 'true');
    expect(screen.getByTestId('sleep-track-readonly-note')).toHaveTextContent(
      '当前作息超出夜间轨道，请点击「完整编辑」调整起止时间',
    );
    expect(screen.queryByTestId('sleep-handle-bed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sleep-handle-wake')).not.toBeInTheDocument();
    expect(screen.getByTestId('sleep-bed-chip')).toBeDisabled();
    expect(screen.getByTestId('sleep-wake-chip')).toBeDisabled();
    expect(screen.getByTestId('sleep-net-value')).toHaveTextContent('11h 45m');
    expect(screen.getByTestId('sleep-inbed-value')).toHaveTextContent('12h 00m');

    // 点击轨道不触发修改
    const rail = document.querySelector('.sleep-track__rail') as HTMLDivElement;
    fireEvent.pointerDown(rail, { clientX: 100 });
    expect(onCommit).not.toHaveBeenCalled();

    // 切换夜醒次数时，duration 按 resolveSleepWindow 保留 720，不覆写为 0
    fireEvent.click(screen.getByTestId('sleep-awakenings-chip'));
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        bedTime: '19:00',
        wakeTime: '07:00',
        nightAwakenings: 1,
        duration: 720,
      }),
    );

    // 调整入睡耗时时同样保留 720
    fireEvent.click(screen.getByTestId('sleep-latency-chip'));
    const latencyInput = document.querySelector('.sleep-times input.chip') as HTMLInputElement;
    fireEvent.change(latencyInput, { target: { value: '20' } });
    fireEvent.keyDown(latencyInput, { key: 'Enter' });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        bedTime: '19:00',
        wakeTime: '07:00',
        sleepLatencyMinutes: 20,
        duration: 720,
      }),
    );

    // 白天小睡 13:00-15:00 同样进入受保护只读态
    rerender(
      <SleepQuickAdjust
        record={baseRecord({ bedTime: '13:00', wakeTime: '15:00', duration: 120, sleepLatencyMinutes: 10 })}
        previousNet={null}
        onCommit={onCommit}
      />,
    );
    expect(screen.getByTestId('sleep-quick-track')).toHaveAttribute('data-readonly', 'true');
    expect(screen.queryByTestId('sleep-handle-bed')).not.toBeInTheDocument();
  });

  it('exposes slider ARIA attributes, ignores right-click/zero-width drag, cleans up listeners on unmount, and clamps latency <= inBed - 30', () => {
    const onCommit = vi.fn();
    const { unmount } = render(
      <SleepQuickAdjust
        record={baseRecord({ bedTime: '23:00', wakeTime: '00:30', duration: 90, sleepLatencyMinutes: 10 })}
        previousNet={null}
        onCommit={onCommit}
      />,
    );

    const bedHandle = screen.getByTestId('sleep-handle-bed');
    expect(bedHandle).toHaveAttribute('role', 'slider');
    expect(bedHandle).toHaveAttribute('aria-valuemin');
    expect(bedHandle).toHaveAttribute('aria-valuemax');
    expect(bedHandle).toHaveAttribute('aria-valuenow');
    expect(bedHandle).toHaveAttribute('aria-valuetext', '23:00');

    // 右键拖动不触发
    const rail = document.querySelector('.sleep-track__rail') as HTMLDivElement;
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 0,
      height: 18,
      right: 0,
      bottom: 18,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(bedHandle, { button: 2 });
    fireEvent.pointerDown(rail, { clientX: 50, button: 0 });
    expect(onCommit).not.toHaveBeenCalled();

    // 在床 90 分钟时，入睡耗时上限钳位到 inBed - 30 = 60
    fireEvent.click(screen.getByTestId('sleep-latency-chip'));
    const latencyInput = document.querySelector('.sleep-times input.chip') as HTMLInputElement;
    fireEvent.change(latencyInput, { target: { value: '120' } });
    fireEvent.keyDown(latencyInput, { key: 'Enter' });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sleepLatencyMinutes: 60 }),
    );

    // 开始拖动后直接卸载，不应抛出或泄漏触发提交
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 320,
      height: 18,
      right: 320,
      bottom: 18,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    onCommit.mockClear();
    fireEvent.pointerDown(bedHandle, { button: 0 });
    unmount();
    fireEvent.pointerUp(window);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('HLTH-04 & HLTH-05: rounds decimal latency, prevents jump on inverted history, and rejects out-of-track or invalid chip times', () => {
    const onCommit = vi.fn();
    const { rerender } = render(
      <SleepQuickAdjust
        record={baseRecord({ bedTime: '23:00', wakeTime: '01:00', duration: 120, sleepLatencyMinutes: 240 })}
        previousNet={null}
        onCommit={onCommit}
      />,
    );

    // 历史越界倒挂记录：按 ArrowRight 不应倒跳至 20:30，保持在 23:00
    fireEvent.keyDown(screen.getByTestId('sleep-handle-bed'), { key: 'ArrowRight' });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ bedTime: '23:00', wakeTime: '01:00' }),
    );
    // 按 ArrowLeft 仍可向左微调至 22:55
    fireEvent.keyDown(screen.getByTestId('sleep-handle-bed'), { key: 'ArrowLeft' });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ bedTime: '22:55', wakeTime: '01:00' }),
    );

    onCommit.mockClear();
    rerender(
      <SleepQuickAdjust
        record={baseRecord({ bedTime: '23:00', wakeTime: '07:00', duration: 480, sleepLatencyMinutes: 10 })}
        previousNet={null}
        onCommit={onCommit}
      />,
    );

    // 小数入睡耗时取整：12.7 → 13
    fireEvent.click(screen.getByTestId('sleep-latency-chip'));
    const latencyInput = document.querySelector('.sleep-times input.chip') as HTMLInputElement;
    fireEvent.change(latencyInput, { target: { value: '12.7' } });
    fireEvent.keyDown(latencyInput, { key: 'Enter' });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sleepLatencyMinutes: 13 }),
    );

    // 超轨道起床时间 13:00 与非法时间被拒绝并提示去「完整编辑」
    onCommit.mockClear();
    fireEvent.click(screen.getByTestId('sleep-wake-chip'));
    const wakeInput = document.querySelector('.sleep-times input.chip') as HTMLInputElement;
    fireEvent.change(wakeInput, { target: { value: '13:00' } });
    fireEvent.keyDown(wakeInput, { key: 'Enter' });
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByTestId('sleep-chip-error')).toHaveTextContent('完整编辑');
  });

  it('T11-12: hides night 23:00 target badge on daytime sleep and shows explicit error + toast when < 1h chip edit is rejected', () => {
    const onCommit = vi.fn();
    const { rerender } = render(
      <App>
        <HealthToastProvider>
          <SleepQuickAdjust
            record={baseRecord({ bedTime: '13:00', wakeTime: '15:00', duration: 120 })}
            previousNet={null}
            onCommit={onCommit}
          />
        </HealthToastProvider>
      </App>,
    );

    // 日间睡眠不显示误导性的「目标 23:00 入睡 · 已达标」
    expect(screen.queryByTestId('sleep-compare-late')).not.toBeInTheDocument();

    // 夜间记录尝试把在床时长改为 < 1h（06:50 入睡、07:00 起床）→ 给出明确错误提示与 toast
    rerender(
      <App>
        <HealthToastProvider>
          <SleepQuickAdjust
            record={baseRecord({ bedTime: '23:20', wakeTime: '07:00', duration: 460 })}
            previousNet={null}
            onCommit={onCommit}
          />
        </HealthToastProvider>
      </App>,
    );
    expect(screen.getByTestId('sleep-compare-late')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sleep-bed-chip'));
    const bedInput = document.querySelector('.sleep-times input.chip') as HTMLInputElement;
    fireEvent.change(bedInput, { target: { value: '06:50' } });
    fireEvent.keyDown(bedInput, { key: 'Enter' });

    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByTestId('sleep-chip-error')).toHaveTextContent('至少需 1 小时');
    expect(screen.getByTestId('health-toast')).toHaveTextContent('至少需 1 小时');
  });

  it('T11-15: focuses the slider thumb on drag start, marks dragging state, and blocks ArrowUp/ArrowDown from committing or bubbling mid-drag', () => {
    const onCommit = vi.fn();
    const docKeyDownSpy = vi.fn();
    document.addEventListener('keydown', docKeyDownSpy);
    try {
      renderAdjust(baseRecord({ bedTime: '23:20', wakeTime: '07:00' }), null, onCommit);

      const rail = document.querySelector('.sleep-track__rail') as HTMLDivElement;
      vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 320,
        height: 18,
        right: 320,
        bottom: 18,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      const bedHandle = screen.getByTestId('sleep-handle-bed');
      const track = screen.getByTestId('sleep-quick-track');

      fireEvent.pointerDown(bedHandle, { button: 0 });
      expect(document.activeElement).toBe(bedHandle);
      expect(bedHandle).toHaveClass('is-dragging');
      expect(track).toHaveAttribute('data-sleep-dragging', 'true');

      // 拖拽期间按 ArrowUp / ArrowDown 既不冒泡给页面翻日，也不提前打断提交
      fireEvent.keyDown(bedHandle, { key: 'ArrowUp' });
      fireEvent.keyDown(bedHandle, { key: 'ArrowDown' });
      expect(docKeyDownSpy).not.toHaveBeenCalled();
      expect(onCommit).not.toHaveBeenCalled();

      // 拖到新位置并松手，正常提交拖拽结果并清除拖拽标记
      fireEvent.pointerMove(window, { clientX: 40 }); // 20:00 + 2h = 22:00
      fireEvent.pointerUp(window);

      expect(track).not.toHaveAttribute('data-sleep-dragging');
      expect(bedHandle).not.toHaveClass('is-dragging');
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenLastCalledWith(
        expect.objectContaining({ bedTime: '22:00', wakeTime: '07:00' }),
      );
    } finally {
      document.removeEventListener('keydown', docKeyDownSpy);
    }
  });

  it('LM-018: honors stored record.duration when bed/wake clock is unchanged and avoids overwriting it on awakening/latency tweaks', () => {
    const onCommit = vi.fn();
    render(
      <SleepQuickAdjust
        record={baseRecord({
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 420,
          sleepLatencyMinutes: 0,
          nightAwakenings: 0,
        })}
        previousNet={null}
        onCommit={onCommit}
      />,
    );

    // 钟面跨度 8h，但存储 duration=420 (7h)，卡片展示应与趋势/统计一致为 7h 00m
    expect(screen.getByTestId('sleep-inbed-value')).toHaveTextContent('7h 00m');
    expect(screen.getByTestId('sleep-net-value')).toHaveTextContent('7h 00m');

    // 点击夜醒次数不应把 duration=420 覆写为 480
    fireEvent.click(screen.getByTestId('sleep-awakenings-chip'));
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        bedTime: '23:00',
        wakeTime: '07:00',
        nightAwakenings: 1,
        duration: 420,
      }),
    );
  });

  it('preserves undefined nightAwakenings across bed/wake/latency adjustments and cycles undefined -> 1 on awakenings chip click', () => {
    const onCommit = vi.fn();
    render(
      <SleepQuickAdjust
        record={baseRecord({
          bedTime: '23:20',
          wakeTime: '07:00',
          duration: 460,
          sleepLatencyMinutes: 15,
          nightAwakenings: undefined,
        })}
        previousNet={null}
        onCommit={onCommit}
      />,
    );

    expect(screen.getByTestId('sleep-awakenings-chip')).toHaveTextContent('夜醒 0 次');

    // Moving bed handle must preserve nightAwakenings: undefined instead of fabricating 0
    fireEvent.keyDown(screen.getByTestId('sleep-handle-bed'), { key: 'ArrowRight' });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ bedTime: '23:25' }),
    );
    expect(onCommit.mock.calls.at(-1)?.[0].nightAwakenings).toBeUndefined();

    // Explicitly clicking awakenings chip transitions undefined -> 1
    fireEvent.click(screen.getByTestId('sleep-awakenings-chip'));
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ nightAwakenings: 1 }),
    );
  });
});
