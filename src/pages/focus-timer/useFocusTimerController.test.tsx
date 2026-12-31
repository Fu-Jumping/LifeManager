import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusSessionSnapshot } from '../../shared/focusSessionTypes';
import { DEFAULT_POMODORO_SETTINGS } from '../../shared/pomodoroSettings';
import type { FocusSelection, UseFocusTimerControllerOptions } from './types';
import { useFocusTimerController } from './useFocusTimerController';
import { focusSessionFallbackSnapshot } from './useFocusSessionBridge';

const taskSelection: FocusSelection = { type: 'task', taskId: 'task-1', label: '规划下一天' };
const customSelection: FocusSelection = { type: 'custom', label: '阅读' };

let bridgeSnapshot: FocusSessionSnapshot = focusSessionFallbackSnapshot;
let bridgeHydrated = true;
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
      hydrated: bridgeHydrated,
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
  pomodoroSettings: overrides.pomodoroSettings ?? { ...DEFAULT_POMODORO_SETTINGS },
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
    bridgeHydrated = true;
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

    bridgeStop.mockResolvedValueOnce(createSnapshot({
      status: 'idle',
      lastEvent: 'stopped',
      lastStopSaved: true,
    }));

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

  it('triggers onSessionCompleted on phase-changed and stopped events', () => {
    const onSessionCompleted = vi.fn();
    const playSfx = vi.fn();
    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      lastEvent: 'started',
      startedAtMs: 1_700_000_000_000,
    });

    const { rerender } = renderController(taskSelection, { onSessionCompleted, playSfx });
    expect(onSessionCompleted).not.toHaveBeenCalled();

    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      mode: 'pomodoro',
      lastEvent: 'phase-changed',
      startedAtMs: 1_700_001_500_000,
      cycle: {
        phase: 'shortBreak',
        roundInSet: 1,
        setIndex: 1,
        roundsPerSet: 4,
        totalSets: 1,
        completedFocusRounds: 1,
        plannedFocusRounds: 4,
      },
    });
    rerender();
    expect(onSessionCompleted).toHaveBeenCalledTimes(1);

    bridgeSnapshot = createSnapshot({
      status: 'idle',
      hasStarted: false,
      isActive: false,
      lastEvent: 'stopped',
    });
    rerender();
    expect(onSessionCompleted).toHaveBeenCalledTimes(2);
  });

  it('unlocks mode, customMinutes, and selection in completed status and exits back to idle', () => {
    bridgeSnapshot = createSnapshot({
      status: 'completed',
      mode: 'pomodoro',
      customMinutes: 25,
      selection: taskSelection,
      hasStarted: false,
      isActive: false,
      timeSeconds: 0,
      initialTimeSeconds: 1500,
      elapsedMs: 1_500_000,
      displayTime: '25:00',
      statusLabel: '已完成',
      modeStatusLabel: '番茄钟 · 已完成',
      progressPercent: 100,
      completedAtMs: 1_700_001_500_000,
      lastEvent: 'completed',
    });

    const { result, rerender } = renderController(taskSelection);
    expect(result.current.state.status).toBe('completed');

    act(() => {
      result.current.setMode('custom');
    });
    expect(result.current.state.status).toBe('idle');
    expect(result.current.state.mode).toBe('custom');

    // New completed snapshot restores completion view until another interaction occurs
    bridgeSnapshot = createSnapshot({
      ...bridgeSnapshot,
      completedAtMs: 1_700_003_000_000,
    });
    rerender();
    expect(result.current.state.status).toBe('completed');

    act(() => {
      result.current.setCustomMinutes(40);
    });
    expect(result.current.state.status).toBe('idle');
    expect(result.current.state.customMinutes).toBe(40);

    bridgeSnapshot = createSnapshot({
      ...bridgeSnapshot,
      completedAtMs: 1_700_004_500_000,
    });
    rerender();
    expect(result.current.state.status).toBe('completed');

    act(() => {
      result.current.setSelection(customSelection);
    });
    expect(result.current.state.status).toBe('idle');
    expect(result.current.state.selection).toEqual(customSelection);
  });

  it('uses latest stop snapshot / elapsedMs instead of stale confirm-open closure in requestStop', async () => {
    let pendingOnOk: (() => Promise<void>) | null = null;
    const confirmStop = vi.fn(({ onOk }: { onOk: () => Promise<void> }) => {
      pendingOnOk = onOk;
    });
    const onInfo = vi.fn();

    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      selection: taskSelection,
      elapsedMs: 30_000,
    });

    const { result, rerender } = renderController(taskSelection, { confirmStop, onInfo });

    act(() => {
      result.current.requestStop();
    });
    expect(pendingOnOk).toBeTruthy();

    // Time keeps advancing past 60s before user confirms
    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      selection: taskSelection,
      elapsedMs: 75_000,
    });
    rerender();
    bridgeStop.mockResolvedValueOnce(createSnapshot({
      status: 'idle',
      lastEvent: 'stopped',
      elapsedMs: 0,
    }));

    await act(async () => {
      await pendingOnOk?.();
    });

    expect(onInfo).not.toHaveBeenCalledWith('时间太短，不保存记录');

    // If bridge.stop returns elapsedMs < 60s and latest snapshot was also < 60s, warn user
    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      selection: taskSelection,
      elapsedMs: 20_000,
    });
    rerender();
    bridgeStop.mockResolvedValueOnce(createSnapshot({
      status: 'idle',
      lastEvent: 'stopped',
      elapsedMs: 25_000,
    }));

    act(() => {
      result.current.requestStop();
    });
    await act(async () => {
      await pendingOnOk?.();
    });

    expect(onInfo).toHaveBeenCalledWith('时间太短，不保存记录');
  });

  it('syncs idle preview to main process when idle parameters change and before opening floating window', async () => {
    const focusSessionSetIdlePreview = vi.fn(async () => focusSessionFallbackSnapshot);
    window.electronAPI = {
      focusSessionSetIdlePreview,
    } as unknown as Window['electronAPI'];

    const { result } = renderController(taskSelection);

    expect(focusSessionSetIdlePreview).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'stopwatch',
      selection: taskSelection,
      initialTimeSeconds: 0,
    }));

    focusSessionSetIdlePreview.mockClear();

    act(() => {
      result.current.setMode('custom');
      result.current.setCustomMinutes(35);
    });

    expect(focusSessionSetIdlePreview).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'custom',
      customMinutes: 35,
      initialTimeSeconds: 35 * 60,
      remainingSeconds: 35 * 60,
      selection: taskSelection,
    }));

    focusSessionSetIdlePreview.mockClear();
    await act(async () => {
      await result.current.toggleFloating();
    });

    expect(focusSessionSetIdlePreview).toHaveBeenCalledTimes(1);
    expect(bridgeToggleFloating).toHaveBeenCalledTimes(1);
  });

  it('skips automatic idle preview sync before bridge hydration completes', () => {
    bridgeHydrated = false;
    const focusSessionSetIdlePreview = vi.fn(async () => focusSessionFallbackSnapshot);
    window.electronAPI = {
      focusSessionSetIdlePreview,
    } as unknown as Window['electronAPI'];

    const { rerender } = renderController(taskSelection);
    expect(focusSessionSetIdlePreview).not.toHaveBeenCalled();

    bridgeHydrated = true;
    rerender();
    expect(focusSessionSetIdlePreview).toHaveBeenCalledTimes(1);
  });

  it('FOC-17: prefers lastStopSaved and lastStoppedElapsedMs returned by stop() over stale pre-stop snapshot', async () => {
    const onInfo = vi.fn();
    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      selection: taskSelection,
      elapsedMs: 55_000,
    });
    const { result, rerender } = renderController(taskSelection, { onInfo });

    // 主进程结算时已达到 63s 并落库：即使停止前旧快照只有 55s，也不得误弹「时间太短，不保存记录」
    bridgeStop.mockResolvedValueOnce(createSnapshot({
      status: 'idle',
      lastEvent: 'stopped',
      elapsedMs: 0,
      lastStopSaved: true,
      lastStoppedElapsedMs: 63_000,
    }));
    await act(async () => {
      result.current.requestStop();
      await Promise.resolve();
    });
    expect(onInfo).not.toHaveBeenCalledWith('时间太短，不保存记录');

    // 主进程明确返回未保存且结算时长 < 60s 时，准确提示
    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      selection: taskSelection,
      elapsedMs: 62_000,
    });
    rerender();
    bridgeStop.mockResolvedValueOnce(createSnapshot({
      status: 'idle',
      lastEvent: 'stopped',
      elapsedMs: 0,
      lastStopSaved: false,
      lastStoppedElapsedMs: 45_000,
    }));
    await act(async () => {
      result.current.requestStop();
      await Promise.resolve();
    });
    expect(onInfo).toHaveBeenCalledWith('时间太短，不保存记录');
  });

  it('FOC-7: hydrates selection from main-process snapshot on remount without wiping idle preview, and retains active selection after stop', () => {
    bridgeHydrated = false;
    bridgeSnapshot = createSnapshot({
      status: 'idle',
      selection: taskSelection,
    });
    const focusSessionSetIdlePreview = vi.fn(async () => focusSessionFallbackSnapshot);
    window.electronAPI = {
      focusSessionSetIdlePreview,
    } as unknown as Window['electronAPI'];

    const { result, rerender } = renderController(null);
    expect(focusSessionSetIdlePreview).not.toHaveBeenCalled();

    // Path A: bridge finishes hydrating while idle with non-null snapshot.selection -> hydrates local selection without sending selection: null
    bridgeHydrated = true;
    rerender();
    expect(result.current.state.selection).toEqual(taskSelection);
    expect(focusSessionSetIdlePreview).not.toHaveBeenCalledWith(expect.objectContaining({
      selection: null,
    }));
    expect(focusSessionSetIdlePreview).toHaveBeenCalledWith(expect.objectContaining({
      selection: taskSelection,
    }));

    // Path B: remount while active with local selection null, then stop -> retains taskSelection instead of falling back to null
    bridgeHydrated = true;
    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      selection: taskSelection,
    });
    const activeHook = renderController(null);
    expect(activeHook.result.current.state.selection).toEqual(taskSelection);

    bridgeSnapshot = createSnapshot({
      status: 'idle',
      hasStarted: false,
      isActive: false,
      selection: null,
      lastEvent: 'stopped',
    });
    activeHook.rerender();
    expect(activeHook.result.current.state.selection).toEqual(taskSelection);
  });

  it('FOC-16: reset() returns Promise<boolean> reflecting whether bridge.stop({ save: false }) ran and succeeded', async () => {
    const onError = vi.fn();
    bridgeSnapshot = createSnapshot({ status: 'idle' });
    const { result, rerender } = renderController(taskSelection, { onError });

    // Idle state -> returns false without calling bridge.stop
    await expect(result.current.reset()).resolves.toBe(false);
    expect(bridgeStop).not.toHaveBeenCalled();

    // Running state -> bridge.stop rejects -> returns false and reports error
    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      selection: taskSelection,
    });
    rerender();
    bridgeStop.mockRejectedValueOnce(new Error('IPC error'));
    await expect(result.current.reset()).resolves.toBe(false);
    expect(onError).toHaveBeenCalledWith('重置专注失败，请重试');

    // Running state -> bridge.stop succeeds -> returns true
    bridgeStop.mockResolvedValueOnce(createSnapshot({ status: 'idle', lastEvent: 'stopped' }));
    await expect(result.current.reset()).resolves.toBe(true);
    expect(bridgeStop).toHaveBeenLastCalledWith({ save: false });
  });

  it('T08-08: plays end SFX only after bridge.stop confirms persistence succeeded', async () => {
    const playSfx = vi.fn();
    const onInfo = vi.fn();
    const onError = vi.fn();
    let resolveStop!: (value: FocusSessionSnapshot) => void;

    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      selection: taskSelection,
      elapsedMs: 120_000,
    });

    const { result, rerender } = renderController(taskSelection, { playSfx, onInfo, onError });

    bridgeStop.mockImplementationOnce(() => new Promise<FocusSessionSnapshot>((resolve) => {
      resolveStop = resolve;
    }));

    act(() => {
      result.current.requestStop();
    });

    expect(bridgeStop).toHaveBeenCalledWith({ save: true });
    expect(playSfx).not.toHaveBeenCalledWith('end');

    await act(async () => {
      resolveStop(createSnapshot({
        status: 'idle',
        lastEvent: 'stopped',
        lastStopSaved: true,
        lastStoppedElapsedMs: 120_000,
      }));
      await Promise.resolve();
    });

    expect(playSfx).toHaveBeenCalledTimes(1);
    expect(playSfx).toHaveBeenCalledWith('end');

    // When duration is too short (lastStopSaved: false), end SFX must NOT play
    playSfx.mockClear();
    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      selection: taskSelection,
      elapsedMs: 20_000,
    });
    rerender();
    bridgeStop.mockResolvedValueOnce(createSnapshot({
      status: 'idle',
      lastEvent: 'stopped',
      lastStopSaved: false,
      lastStoppedElapsedMs: 20_000,
    }));

    await act(async () => {
      result.current.requestStop();
      await Promise.resolve();
    });

    expect(playSfx).not.toHaveBeenCalled();
    expect(onInfo).toHaveBeenCalledWith('时间太短，不保存记录');

    // When bridge.stop rejects, end SFX must NOT play
    playSfx.mockClear();
    bridgeStop.mockRejectedValueOnce(new Error('DB write failed'));
    await act(async () => {
      result.current.requestStop();
      await Promise.resolve();
    });

    expect(playSfx).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith('结束并保存专注失败，请重试');
  });

  it('LM-012: guards requestStop confirm onOk against rapid duplicate execution', async () => {
    let capturedOnOk: (() => Promise<void>) | null = null;
    let resolveStop!: (value: FocusSessionSnapshot) => void;
    bridgeSnapshot = createSnapshot({
      status: 'running',
      hasStarted: true,
      isActive: true,
      selection: taskSelection,
      elapsedMs: 120_000,
    });
    bridgeStop.mockImplementationOnce(
      () => new Promise<FocusSessionSnapshot>((resolve) => {
        resolveStop = resolve;
      }),
    );

    const { result } = renderController(taskSelection, {
      confirmStop: vi.fn(({ onOk }) => {
        capturedOnOk = onOk;
      }),
    });

    act(() => {
      result.current.requestStop();
    });
    expect(capturedOnOk).not.toBeNull();

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = capturedOnOk!();
      second = capturedOnOk!();
    });
    expect(bridgeStop).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveStop(createSnapshot({
        status: 'idle',
        lastEvent: 'stopped',
        lastStopSaved: true,
        lastStoppedElapsedMs: 120_000,
      }));
      await Promise.all([first, second]);
    });
  });

  it('falls back to stopwatch mode safely when localStorage.getItem throws', () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('SecurityError', 'SecurityError');
    });

    const { result } = renderController(taskSelection);
    expect(result.current.state.mode).toBe('stopwatch');
    getItemSpy.mockRestore();
  });
});
