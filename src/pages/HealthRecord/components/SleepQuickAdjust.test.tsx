import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SleepRecord } from '../../../types';
import SleepQuickAdjust from './SleepQuickAdjust';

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

    // 耗时 chip 限幅 0-120
    fireEvent.click(screen.getByTestId('sleep-latency-chip'));
    const latencyInput = document.querySelector('.sleep-times input.chip') as HTMLInputElement;
    fireEvent.change(latencyInput, { target: { value: '600' } });
    fireEvent.keyDown(latencyInput, { key: 'Enter' });
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sleepLatencyMinutes: 120 }),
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
});
