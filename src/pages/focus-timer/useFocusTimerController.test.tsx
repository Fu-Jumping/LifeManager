import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusSessionSnapshot } from '../../shared/focusSessionTypes';
import type { FocusSelection, UseFocusTimerControllerOptions } from './types';
import { useFocusTimerController } from './useFocusTimerController';
import { focusSessionFallbackSnapshot } from './useFocusSessionBridge';

const taskSelection: FocusSelection = { type: 'task', taskId: 'task-1', label: '规划下一天' };
const customSelection: FocusSelection = { type: 'custom', label: '阅读' };

let bridgeSnapshot: FocusSessionSnapshot = focusSessionFallbackSnapshot;
const bridgeStart = vi.fn();
const bridgePause = vi.fn();
const bridgeResume = vi.fn();
const bridgeStop = vi.fn();
const bridgeShowFloating = vi.fn();
const bridgeToggleFloating = vi.fn();

vi.mock('./useFocusSessionBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useFocusSessionBridge')>();
  return {
    ...actual,
    useFocusSessionBridge: () => ({
      snapshot: bridgeSnapshot,
      start: bridgeStart,
      pause: bridgePause,
      resume: bridgeResume,
      stop: bridgeStop,
      showFloating: bridgeShowFloating,
      toggleFloating: bridgeToggleFloating,
    }),
  };
});

const createSnapshot = (overrides: Partial<FocusSessionSnapshot> = {}): FocusSessionSnapshot => ({
  ...focusSessionFallbackSnapshot,
  ...overrides,
});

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
    bridgeSnapshot = focusSessionFallbackSnapshot;
    bridgeStart.mockResolvedValue(focusSessionFallbackSnapshot);
    bridgePause.mockResolvedValue(focusSessionFallbackSnapshot);
    bridgeResume.mockResolvedValue(focusSessionFallbackSnapshot);
    bridgeStop.mockResolvedValue(focusSessionFallbackSnapshot);
    bridgeShowFloating.mockResolvedValue(true);
    bridgeToggleFloating.mockResolvedValue(true);
    localStorage.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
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

  it('uses custom minutes for custom countdown while idle', () => {
    const { result } = renderController(customSelection);

    act(() => {
      result.current.setMode('custom');
      result.current.setCustomMinutes(5);
    });

    expect(result.current.state.mode).toBe('custom');
    expect(result.current.state.initialTimeSeconds).toBe(5 * 60);
    expect(result.current.state.timeSeconds).toBe(5 * 60);
  });

  it('maps a running bridge snapshot into the existing controller state shape', () => {
    bridgeSnapshot = createSnapshot({
      status: 'running',
      mode: 'stopwatch',
      customMinutes: 25,
      selection: taskSelection,
      hasStarted: true,
      isActive: true,
      timeSeconds: 7,
      initialTimeSeconds: 0,
      elapsedMs: 7000,
      startedAtMs: new Date('2026-05-27T10:00:00').getTime(),
      displayTime: '00:07',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
      lastEvent: 'started',
    });

    const { result } = renderController(null);

    expect(result.current.state).toEqual(expect.objectContaining({
      mode: 'stopwatch',
      hasStarted: true,
      isActive: true,
      timeSeconds: 7,
      elapsedMs: 7000,
      displayTime: '00:07',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
      selection: taskSelection,
    }));
  });

  it('starts through the shared bridge and keeps record saving out of the renderer controller', async () => {
    const playSfx = vi.fn();
    const { result } = renderController(taskSelection, { playSfx });

    await act(async () => {
      await result.current.start();
    });

    expect(bridgeStart).toHaveBeenCalledWith({
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: taskSelection,
      soundsEnabled: true,
    });
    expect(playSfx).toHaveBeenCalledWith('start');
  });

  it('does not start without selected focus content', async () => {
    const { result, onWarning } = renderController(null);

    await act(async () => {
      await result.current.start();
    });

    expect(bridgeStart).not.toHaveBeenCalled();
    expect(onWarning).toHaveBeenCalledWith('请先选择专注内容');
  });

  it('forwards pause, resume, and stop to the shared bridge', async () => {
    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      selection: taskSelection,
      statusLabel: '专注中',
    });
    const { result, rerender, confirmStop, playSfx } = renderController(taskSelection);

    await act(async () => {
      await result.current.pause();
    });

    bridgeSnapshot = createSnapshot({
      status: 'paused',
      hasStarted: true,
      isActive: false,
      selection: taskSelection,
      statusLabel: '暂停中',
    });
    rerender();

    await act(async () => {
      await result.current.resume();
      result.current.requestStop();
      await Promise.resolve();
    });

    expect(bridgePause).toHaveBeenCalledTimes(1);
    expect(bridgeResume).toHaveBeenCalledTimes(1);
    expect(confirmStop).toHaveBeenCalledTimes(1);
    expect(playSfx).toHaveBeenCalledWith('end');
    expect(bridgeStop).toHaveBeenCalledWith({ save: true });
  });

  it('reacts to a completed snapshot once and leaves global reminder playback to the app shell', () => {
    const onSessionCompleted = vi.fn();
    const playSfx = vi.fn();
    const onSuccess = vi.fn();
    bridgeSnapshot = createSnapshot({
      status: 'completed',
      mode: 'custom',
      customMinutes: 1,
      selection: customSelection,
      hasStarted: false,
      isActive: false,
      timeSeconds: 0,
      initialTimeSeconds: 60,
      elapsedMs: 60_000,
      displayTime: '01:00',
      statusLabel: '已完成',
      modeStatusLabel: '自定义倒计时 · 已完成',
      progressPercent: 100,
      completedAtMs: new Date('2026-05-27T10:01:00').getTime(),
      lastEvent: 'completed',
    });

    const { rerender } = renderController(customSelection, {
      onSessionCompleted,
      onSuccess,
      playSfx,
    } as Partial<UseFocusTimerControllerOptions>);
    rerender();

    expect(playSfx).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onSessionCompleted).toHaveBeenCalledTimes(1);
  });

  it('rejects external quick-start while a paused shared session exists', () => {
    bridgeSnapshot = createSnapshot({
      status: 'paused',
      hasStarted: true,
      isActive: false,
      selection: taskSelection,
      statusLabel: '暂停中',
    });
    const { result, onInfo } = renderController(taskSelection);

    expect(result.current.rejectExternalStartIfBusy()).toBe(true);
    expect(onInfo).toHaveBeenCalledWith('请先结束当前专注');
  });

  it('forwards floating window commands through the bridge', async () => {
    const { result } = renderController(taskSelection);

    await act(async () => {
      await result.current.showFloating();
      await result.current.toggleFloating();
    });

    expect(bridgeShowFloating).toHaveBeenCalledTimes(1);
    expect(bridgeToggleFloating).toHaveBeenCalledTimes(1);
  });
});
