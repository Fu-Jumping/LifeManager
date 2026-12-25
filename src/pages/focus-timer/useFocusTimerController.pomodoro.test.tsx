import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_POMODORO_SETTINGS } from '../../shared/pomodoroSettings';
import type { FocusSessionSnapshot } from '../../shared/focusSessionTypes';
import type { UseFocusTimerControllerOptions } from './types';
import { useFocusTimerController } from './useFocusTimerController';
import { focusSessionFallbackSnapshot } from './useFocusSessionBridge';

let bridgeSnapshot: FocusSessionSnapshot = focusSessionFallbackSnapshot;
const bridgeStart = vi.fn();

vi.mock('./useFocusSessionBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useFocusSessionBridge')>();
  return {
    ...actual,
    useFocusSessionBridge: () => ({
      snapshot: bridgeSnapshot,
      hydrated: true,
      start: bridgeStart,
      pause: vi.fn(),
      resume: vi.fn(),
      stop: vi.fn(),
      showFloating: vi.fn(),
      toggleFloating: vi.fn(),
    }),
  };
});

const renderController = (overrides: Partial<UseFocusTimerControllerOptions> = {}) =>
  renderHook(() => useFocusTimerController({
    defaultDurationMinutes: 25,
    pomodoroSettings: { ...DEFAULT_POMODORO_SETTINGS },
    volume: 50,
    soundsEnabled: true,
    selection: { type: 'custom', label: '阅读' },
    onSelectionChange: vi.fn(),
    onInfo: vi.fn(),
    onWarning: vi.fn(),
    onSuccess: vi.fn(),
    onError: vi.fn(),
    confirmStop: vi.fn(),
    playSfx: vi.fn(),
    ...overrides,
  }));

describe('focus timer controller - pomodoro wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bridgeSnapshot = focusSessionFallbackSnapshot;
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('uses the configured default duration for pomodoro instead of hardcoded 25 minutes', () => {
    window.localStorage.setItem('focusTimerLastMode', 'pomodoro');
    const { result } = renderController({ defaultDurationMinutes: 45 });

    expect(result.current.state.mode).toBe('pomodoro');
    expect(result.current.state.initialTimeSeconds).toBe(45 * 60);
    expect(result.current.state.displayTime).toBe('45:00');
    expect(result.current.state.cycle).toBeNull();
  });

  it('passes the cycle config and configured focus duration to the main-process start IPC', async () => {
    window.localStorage.setItem('focusTimerLastMode', 'pomodoro');
    const cycle = { ...DEFAULT_POMODORO_SETTINGS, rounds: 3, sets: 2 };
    const { result } = renderController({
      defaultDurationMinutes: 30,
      pomodoroSettings: cycle,
    });

    await act(async () => {
      await result.current.start();
    });

    expect(bridgeStart).toHaveBeenCalledTimes(1);
    expect(bridgeStart).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'pomodoro',
      initialTimeSeconds: 30 * 60,
      cycle,
    }));
  });

  it('does not attach cycle config to custom countdown', async () => {
    window.localStorage.setItem('focusTimerLastMode', 'custom');
    const { result } = renderController({ defaultDurationMinutes: 25 });

    await act(async () => {
      await result.current.start();
    });

    expect(bridgeStart).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'custom',
      cycle: undefined,
    }));
  });

  it('exposes the shared cycle state and plays the break sound once per phase change', () => {
    const playSfx = vi.fn();
    const cycle: FocusSessionSnapshot['cycle'] = {
      phase: 'shortBreak',
      roundInSet: 1,
      setIndex: 1,
      roundsPerSet: 4,
      totalSets: 1,
      completedFocusRounds: 1,
      plannedFocusRounds: 4,
    };
    bridgeSnapshot = {
      ...focusSessionFallbackSnapshot,
      status: 'running',
      hasStarted: true,
      isActive: true,
      statusLabel: '休息中',
      cycle,
      startedAtMs: 1_700_000_000_000,
      lastEvent: 'phase-changed',
    };

    const { result, rerender } = renderController({ playSfx });
    expect(result.current.state.cycle).toEqual(cycle);
    expect(result.current.state.statusLabel).toBe('休息中');

    rerender();
    expect(playSfx).toHaveBeenCalledTimes(1);
    expect(playSfx).toHaveBeenCalledWith('break');
  });

  it('T08-06: exits completed state and syncs idle preview immediately when defaultDurationMinutes changes', () => {
    window.localStorage.setItem('focusTimerLastMode', 'pomodoro');
    const focusSessionSetIdlePreview = vi.fn(async () => focusSessionFallbackSnapshot);
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      focusSessionSetIdlePreview,
    };

    bridgeSnapshot = {
      ...focusSessionFallbackSnapshot,
      status: 'completed',
      mode: 'pomodoro',
      customMinutes: 25,
      selection: { type: 'custom', label: '阅读' },
      hasStarted: false,
      isActive: false,
      timeSeconds: 0,
      initialTimeSeconds: 25 * 60,
      elapsedMs: 25 * 60 * 1000,
      startedAtMs: 1_700_000_000_000,
      completedAtMs: 1_700_001_500_000,
      displayTime: '25:00',
      statusLabel: '已完成',
      modeStatusLabel: '番茄钟 · 已完成',
      lastEvent: 'completed',
    };

    const { result, rerender } = renderHook(
      ({ defaultDurationMinutes }: { defaultDurationMinutes: number }) => useFocusTimerController({
        defaultDurationMinutes,
        pomodoroSettings: { ...DEFAULT_POMODORO_SETTINGS },
        volume: 50,
        soundsEnabled: true,
        selection: { type: 'custom', label: '阅读' },
        onSelectionChange: vi.fn(),
        onInfo: vi.fn(),
        onWarning: vi.fn(),
        onSuccess: vi.fn(),
        onError: vi.fn(),
        confirmStop: vi.fn(),
        playSfx: vi.fn(),
      }),
      { initialProps: { defaultDurationMinutes: 25 } },
    );

    expect(result.current.state.status).toBe('completed');
    focusSessionSetIdlePreview.mockClear();

    rerender({ defaultDurationMinutes: 15 });

    expect(result.current.state.status).toBe('idle');
    expect(result.current.state.timeSeconds).toBe(15 * 60);
    expect(result.current.state.displayTime).toBe('15:00');
    expect(focusSessionSetIdlePreview).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'pomodoro',
      initialTimeSeconds: 15 * 60,
      remainingSeconds: 15 * 60,
    }));

    // Subsequent adjustment while runtime snapshot is still catching up also refreshes preview
    focusSessionSetIdlePreview.mockClear();
    rerender({ defaultDurationMinutes: 50 });

    expect(result.current.state.status).toBe('idle');
    expect(result.current.state.displayTime).toBe('50:00');
    expect(focusSessionSetIdlePreview).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'pomodoro',
      initialTimeSeconds: 50 * 60,
      remainingSeconds: 50 * 60,
    }));
  });

  it('T08-06: does not dismiss completed overlay on initial settings hydration matching completed duration', () => {
    window.localStorage.setItem('focusTimerLastMode', 'pomodoro');
    const focusSessionSetIdlePreview = vi.fn(async () => focusSessionFallbackSnapshot);
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      focusSessionSetIdlePreview,
    };

    bridgeSnapshot = {
      ...focusSessionFallbackSnapshot,
      status: 'completed',
      mode: 'pomodoro',
      customMinutes: 45,
      selection: { type: 'custom', label: '深度阅读' },
      hasStarted: false,
      isActive: false,
      timeSeconds: 0,
      initialTimeSeconds: 45 * 60,
      elapsedMs: 45 * 60 * 1000,
      startedAtMs: 1_700_000_000_000,
      completedAtMs: 1_700_002_700_000,
      displayTime: '45:00',
      statusLabel: '已完成',
      modeStatusLabel: '番茄钟 · 已完成',
      lastEvent: 'completed',
    };

    const { result, rerender } = renderHook(
      ({ defaultDurationMinutes }: { defaultDurationMinutes: number }) => useFocusTimerController({
        defaultDurationMinutes,
        pomodoroSettings: { ...DEFAULT_POMODORO_SETTINGS },
        volume: 50,
        soundsEnabled: true,
        selection: { type: 'custom', label: '深度阅读' },
        onSelectionChange: vi.fn(),
        onInfo: vi.fn(),
        onWarning: vi.fn(),
        onSuccess: vi.fn(),
        onError: vi.fn(),
        confirmStop: vi.fn(),
        playSfx: vi.fn(),
      }),
      { initialProps: { defaultDurationMinutes: 25 } },
    );

    rerender({ defaultDurationMinutes: 45 });

    expect(result.current.state.status).toBe('completed');
    expect(focusSessionSetIdlePreview).not.toHaveBeenCalled();
  });
});
