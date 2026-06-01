import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusSelection, UseFocusTimerControllerOptions } from './types';
import { useFocusTimerController } from './useFocusTimerController';

const taskSelection: FocusSelection = { type: 'task', taskId: 'task-1', label: '规划下一天' };
const customSelection: FocusSelection = { type: 'custom', label: '阅读' };

const createOptions = (
  selection: FocusSelection,
  onSelectionChange: (selection: FocusSelection) => void,
  overrides: Partial<UseFocusTimerControllerOptions> = {},
): UseFocusTimerControllerOptions => ({
  defaultDurationMinutes: 25,
  volume: 50,
  soundsEnabled: true,
  selection,
  onSelectionChange,
  onSaveFocusLog: vi.fn(async () => void 0),
  onInfo: vi.fn(),
  onWarning: vi.fn(),
  onSuccess: vi.fn(),
  onError: vi.fn(),
  confirmStop: vi.fn(({ onOk }) => {
    void onOk();
  }),
  playSfx: vi.fn(),
  ...overrides,
});

const renderController = (
  initialSelection: FocusSelection = null,
  overrides: Partial<UseFocusTimerControllerOptions> = {},
) => {
  const optionRefs = {
    onSaveFocusLog: overrides.onSaveFocusLog ?? vi.fn(async () => void 0),
    onInfo: overrides.onInfo ?? vi.fn(),
    onWarning: overrides.onWarning ?? vi.fn(),
    onSuccess: overrides.onSuccess ?? vi.fn(),
    onError: overrides.onError ?? vi.fn(),
    confirmStop: overrides.confirmStop
      ?? vi.fn(({ onOk }: { onOk: () => Promise<void> }) => {
        void onOk();
      }),
    playSfx: overrides.playSfx ?? vi.fn(),
  };

  const SelectionContext = React.createContext<{
    selection: FocusSelection;
    setSelection: (selection: FocusSelection) => void;
  } | null>(null);

  const Wrapper: React.FC<React.PropsWithChildren> = ({ children }) => {
    const [selection, setSelection] = React.useState<FocusSelection>(initialSelection);
    return (
      <SelectionContext.Provider value={{ selection, setSelection }}>
        {children}
      </SelectionContext.Provider>
    );
  };

  const rendered = renderHook(() => {
    const context = React.useContext(SelectionContext);
    if (!context) {
      throw new Error('missing selection context');
    }
    return useFocusTimerController(createOptions(context.selection, context.setSelection, {
      ...overrides,
      ...optionRefs,
      }));
  }, { wrapper: Wrapper });

  return { ...rendered, ...optionRefs };
};

describe('useFocusTimerController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-27T10:00:00'));
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('defaults to stopwatch on first load', () => {
    const { result } = renderController();

    expect(result.current.state.mode).toBe('stopwatch');
    expect(result.current.state.timeSeconds).toBe(0);
    expect(result.current.state.displayTime).toBe('00:00');
    expect(result.current.state.modeStatusLabel).toBe('正计时 · 未开始');
  });

  it('restores the last valid mode from localStorage', () => {
    localStorage.setItem('focusTimerLastMode', 'pomodoro');

    const { result } = renderController();

    expect(result.current.state.mode).toBe('pomodoro');
    expect(result.current.state.timeSeconds).toBe(25 * 60);
  });

  it('falls back to stopwatch when saved mode is invalid', () => {
    localStorage.setItem('focusTimerLastMode', 'invalid');

    const { result } = renderController();

    expect(result.current.state.mode).toBe('stopwatch');
    expect(result.current.state.timeSeconds).toBe(0);
  });

  it('uses custom minutes for custom countdown', () => {
    const { result } = renderController(customSelection);

    act(() => {
      result.current.setMode('custom');
      result.current.setCustomMinutes(5);
    });

    expect(result.current.state.mode).toBe('custom');
    expect(result.current.state.initialTimeSeconds).toBe(5 * 60);
    expect(result.current.state.timeSeconds).toBe(5 * 60);
  });

  it('syncs unloaded default duration into custom countdown before a session starts', () => {
    const onSelectionChange = vi.fn();
    const { result, rerender } = renderHook(
      ({ defaultDurationMinutes }: { defaultDurationMinutes: number }) => useFocusTimerController(
        createOptions(customSelection, onSelectionChange, { defaultDurationMinutes }),
      ),
      { initialProps: { defaultDurationMinutes: 25 } },
    );

    rerender({ defaultDurationMinutes: 1 });

    act(() => {
      result.current.setMode('custom');
    });

    expect(result.current.state.customMinutes).toBe(1);
    expect(result.current.state.initialTimeSeconds).toBe(60);
    expect(result.current.state.timeSeconds).toBe(60);
  });

  it('does not start without selected focus content', () => {
    const { result, onWarning } = renderController(null);

    act(() => {
      result.current.start();
    });

    expect(result.current.state.hasStarted).toBe(false);
    expect(onWarning).toHaveBeenCalledWith('请先选择专注内容');
  });

  it('freezes elapsed stopwatch time while paused', () => {
    const { result } = renderController(taskSelection);

    act(() => {
      result.current.start();
      vi.advanceTimersByTime(3000);
    });

    expect(result.current.state.timeSeconds).toBe(3);

    act(() => {
      result.current.pause();
      vi.advanceTimersByTime(5000);
    });

    expect(result.current.state.timeSeconds).toBe(3);
    expect(result.current.state.modeStatusLabel).toBe('正计时 · 暂停中');
  });

  it('continues elapsed stopwatch time after resume', () => {
    const { result } = renderController(taskSelection);

    act(() => {
      result.current.start();
      vi.advanceTimersByTime(3000);
    });

    act(() => {
      result.current.pause();
      vi.advanceTimersByTime(5000);
    });

    act(() => {
      result.current.resume();
      vi.advanceTimersByTime(2000);
    });

    expect(result.current.state.timeSeconds).toBe(5);
  });

  it('confirms stop and saves the focus log once', async () => {
    const onSaveFocusLog = vi.fn(async () => void 0);
    const { result } = renderController(taskSelection, { onSaveFocusLog });

    await act(async () => {
      result.current.start();
      vi.advanceTimersByTime(60_000);
    });

    await act(async () => {
      result.current.requestStop();
      await Promise.resolve();
    });

    expect(onSaveFocusLog).toHaveBeenCalledTimes(1);
    expect(onSaveFocusLog).toHaveBeenCalledWith(expect.objectContaining({
      date: '2026-05-27',
      duration: 1,
      tag: '规划下一天',
      taskId: 'task-1',
    }));
    expect(result.current.state.hasStarted).toBe(false);
  });

  it('saves once and resets when countdown completes', async () => {
    const onSaveFocusLog = vi.fn(async () => void 0);
    const { result } = renderController(customSelection, { onSaveFocusLog });

    await act(async () => {
      result.current.setMode('custom');
      result.current.setCustomMinutes(1);
      result.current.start();
      vi.advanceTimersByTime(61_000);
      await Promise.resolve();
    });

    expect(onSaveFocusLog).toHaveBeenCalledTimes(1);
    expect(onSaveFocusLog).toHaveBeenCalledWith(expect.objectContaining({
      duration: 1,
      tag: '阅读',
    }));
    expect(result.current.state.hasStarted).toBe(false);
  });

  it('rejects external quick-start while a paused session exists', () => {
    const { result, onInfo } = renderController(taskSelection);

    act(() => {
      result.current.start();
      vi.advanceTimersByTime(3000);
      result.current.pause();
    });

    expect(result.current.rejectExternalStartIfBusy()).toBe(true);
    expect(onInfo).toHaveBeenCalledWith('请先结束当前专注');
  });
});
