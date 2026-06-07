import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import FocusFloatingWindowApp from './FocusFloatingWindowApp';
import type { FocusFloatingDisplaySettings } from '../types';
import { mergeSettings } from '../shared/settings';
import {
  DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
  normalizeFocusFloatingDisplaySettings,
} from './focusFloatingDisplaySettings';
import {
  FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR,
  FOCUS_FLOATING_WINDOW_CORNER_RADIUS,
} from './focusFloatingWindowChrome';
import {
  createFocusSessionElectronApiMock,
  createFocusSessionSnapshot,
} from '../test/focusSession.test-utils';

const { readSettingsSnapshotMock } = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
}));

vi.mock('../services/settingsSnapshot', () => ({
  readSettingsSnapshot: readSettingsSnapshotMock,
}));

let resizeObserverCallback: ResizeObserverCallback | null = null;
let audioPlayMock: ReturnType<typeof vi.fn>;

class MockResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    resizeObserverCallback = callback;
  }

  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}

class MockAudio {
  volume = 0;

  play = audioPlayMock;

  constructor(_src: string) {}
}

const mountFloatingApp = (
  initialSnapshot = createFocusSessionSnapshot(),
  options: {
    floatingDisplaySettings?: FocusFloatingDisplaySettings;
  } = {},
) => {
  const focusSession = createFocusSessionElectronApiMock(initialSnapshot);
  let floatingDisplaySettings = normalizeFocusFloatingDisplaySettings(
    options.floatingDisplaySettings ?? DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
  );
  const floatingDisplayListeners = new Set<(settings: FocusFloatingDisplaySettings) => void>();
  const dbUpdatedListeners = new Set<(payload: { key: string; value: unknown }) => void>();
  Object.assign(focusSession.api, {
    dbSubscribeUpdated: vi.fn((callback: (payload: { key: string; value: unknown }) => void) => {
      dbUpdatedListeners.add(callback);
      return () => dbUpdatedListeners.delete(callback);
    }),
    focusFloatingGetDisplaySettings: vi.fn(async () => floatingDisplaySettings),
    focusFloatingUpdateDisplaySettings: vi.fn(async (patch: Partial<FocusFloatingDisplaySettings>) => {
      floatingDisplaySettings = normalizeFocusFloatingDisplaySettings({
        ...floatingDisplaySettings,
        ...patch,
      });
      floatingDisplayListeners.forEach((listener) => listener(floatingDisplaySettings));
      return floatingDisplaySettings;
    }),
    focusFloatingSubscribeDisplaySettings: vi.fn((callback: (settings: FocusFloatingDisplaySettings) => void) => {
      floatingDisplayListeners.add(callback);
      return () => floatingDisplayListeners.delete(callback);
    }),
  });
  (window as any).electronAPI = focusSession.api;
  const rendered = render(<FocusFloatingWindowApp />);
  return {
    ...rendered,
    focusSession,
    emitDbUpdated: (payload: { key: string; value: unknown }) => {
      dbUpdatedListeners.forEach((listener) => listener(payload));
    },
  };
};

const flushEffects = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

describe('FocusFloatingWindowApp', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    audioPlayMock = vi.fn(async () => undefined);
    vi.stubGlobal('Audio', MockAudio);
    resizeObserverCallback = null;
    readSettingsSnapshotMock.mockResolvedValue(mergeSettings({}));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (window as any).electronAPI;
  });

  it('renders the initial running snapshot and updates from subscription events', async () => {
    const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      mode: 'custom',
      customMinutes: 10,
      selection: { type: 'custom', label: '写悬浮窗方案' },
      hasStarted: true,
      isActive: true,
      timeSeconds: 600,
      initialTimeSeconds: 600,
      elapsedMs: 0,
      startedAtMs: new Date('2026-06-05T09:00:00').getTime(),
      displayTime: '10:00',
      statusLabel: '专注中',
      modeStatusLabel: '自定义倒计时 · 专注中',
      progressPercent: 0,
      lastEvent: 'started',
    }));

    expect(await screen.findByText('10:00')).toBeInTheDocument();
    expect(document.body).toHaveClass('focus-floating-window-body');
    expect(document.documentElement).toHaveClass('focus-floating-window-html');
    expect(document.documentElement.style.getPropertyValue('--floating-window-chrome-background'))
      .toBe(FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR);
    expect(document.body.style.getPropertyValue('--floating-native-corner-radius'))
      .toBe(`${FOCUS_FLOATING_WINDOW_CORNER_RADIUS}px`);
    expect(screen.getByTestId('focus-floating-window').style.getPropertyValue('--floating-native-corner-radius'))
      .toBe(`${FOCUS_FLOATING_WINDOW_CORNER_RADIUS}px`);
    expect(screen.getByText('专注中')).toBeInTheDocument();
    expect(screen.getByText('写悬浮窗方案')).toBeInTheDocument();

    await act(async () => {
      focusSession.emit(createFocusSessionSnapshot({
        ...focusSession.getSnapshot(),
        status: 'paused',
        isActive: false,
        timeSeconds: 540,
        elapsedMs: 60_000,
        displayTime: '09:00',
        statusLabel: '暂停中',
        modeStatusLabel: '自定义倒计时 · 暂停中',
        progressPercent: 10,
        lastEvent: 'paused',
      }));
      await Promise.resolve();
    });

    expect(screen.getByText('09:00')).toBeInTheDocument();
    expect(screen.getByText('暂停中')).toBeInTheDocument();
  });

  it('uses shared clock display settings instead of the raw session display time', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-06T14:05:09'));
    readSettingsSnapshotMock.mockResolvedValue(mergeSettings({
      focus: {
        display: {
          clockMode: 'clock',
          clockHourCycle: '24h',
          showClockSeconds: false,
          fontFamily: "'Georgia', 'Times New Roman', serif",
          timeSize: 'large',
        },
      },
    }));

    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '写计划' },
      hasStarted: true,
      isActive: true,
      displayTime: '05:09',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    expect(screen.getByText('14:05')).toBeInTheDocument();
    expect(screen.queryByText('05:09')).not.toBeInTheDocument();
    const timeNode = document.querySelector('.focus-floating-window__time strong') as HTMLElement;
    expect(timeNode).toHaveAttribute('data-time-size', 'large');
    expect(timeNode.style.fontFamily).toContain('Georgia');
  });

  it('renders timer as primary and real clock as secondary in both mode', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-06T14:05:09'));
    readSettingsSnapshotMock.mockResolvedValue(mergeSettings({
      focus: {
        display: {
          clockMode: 'both',
          clockHourCycle: '24h',
          showClockSeconds: true,
        },
      },
    }));

    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '写计划' },
      hasStarted: true,
      isActive: true,
      displayTime: '05:09',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    expect(screen.getByText('05:09')).toBeInTheDocument();
    expect(document.querySelector('.focus-floating-window__secondary-time')).toHaveTextContent('14:05:09');
  });

  it('updates shared display settings from main-process db update broadcasts', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-06T14:05:09'));
    const { emitDbUpdated } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '写计划' },
      hasStarted: true,
      isActive: true,
      displayTime: '05:09',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    expect(screen.getByText('05:09')).toBeInTheDocument();

    await act(async () => {
      emitDbUpdated({
        key: 'settings',
        value: mergeSettings({
          focus: {
            display: {
              clockMode: 'clock',
              clockHourCycle: '24h',
              showClockSeconds: false,
            },
          },
        }),
      });
      await Promise.resolve();
    });

    expect(screen.getByText('14:05')).toBeInTheDocument();
    expect(screen.queryByText('05:09')).not.toBeInTheDocument();
  });

  it('applies device-local layout preset and can hide the target name', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '隐私任务名称' },
      hasStarted: true,
      isActive: true,
      displayTime: '05:09',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }), {
      floatingDisplaySettings: {
        layoutPreset: 'compact',
        showTargetName: false,
        width: 220,
        height: 96,
      },
    });
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');
    expect(root).toHaveAttribute('data-layout-preset', 'compact');
    expect(root).toHaveAttribute('data-responsive-layout', 'bar');
    expect(root).toHaveStyle({
      '--focus-floating-setting-width': '220px',
      '--focus-floating-setting-height': '96px',
    });
    expect(screen.queryByTestId('focus-floating-target-text')).not.toBeInTheDocument();
    expect(screen.queryByText('隐私任务名称')).not.toBeInTheDocument();
  });

  it('marks the bar preset as a horizontal responsive layout', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '横条专注内容' },
      hasStarted: true,
      isActive: true,
      displayTime: '14:52',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }), {
      floatingDisplaySettings: {
        layoutPreset: 'bar',
        showTargetName: true,
        width: 320,
        height: 72,
      },
    });
    await flushEffects();

    const root = await screen.findByTestId('focus-floating-window');
    expect(root).toHaveAttribute('data-layout-preset', 'bar');
    expect(root).toHaveAttribute('data-responsive-layout', 'bar');
    expect(root).toHaveStyle({
      '--focus-floating-setting-width': '320px',
      '--focus-floating-setting-height': '72px',
      '--focus-floating-ring-size': '56px',
      '--focus-floating-time-primary-size': '20px',
      '--focus-floating-action-size': '26px',
    });
  });

  it('uses a horizontal layout for wide custom dimensions', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '宽横条专注内容' },
      hasStarted: true,
      isActive: true,
      displayTime: '14:52',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }), {
      floatingDisplaySettings: {
        layoutPreset: 'standard',
        showTargetName: true,
        width: 420,
        height: 128,
      },
    });
    await flushEffects();

    const root = await screen.findByTestId('focus-floating-window');
    expect(root).toHaveAttribute('data-responsive-layout', 'bar');
    expect(root).toHaveStyle({
      '--focus-floating-setting-width': '420px',
      '--focus-floating-setting-height': '128px',
    });
  });

  it('switches to a stacked responsive layout for narrow and tall custom sizes', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '窄高专注内容' },
      hasStarted: true,
      isActive: true,
      displayTime: '08:00',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }), {
      floatingDisplaySettings: {
        layoutPreset: 'standard',
        showTargetName: true,
        width: 220,
        height: 160,
      },
    });
    await flushEffects();

    const root = await screen.findByTestId('focus-floating-window');
    expect(root).toHaveAttribute('data-responsive-layout', 'stack');
    expect(root.style.getPropertyValue('--focus-floating-ring-size')).not.toBe('');
    expect(root.style.getPropertyValue('--focus-floating-time-primary-size')).not.toBe('');
    expect(screen.getByText('窄高专注内容')).toBeInTheDocument();
  });

  it('shrinks long real-clock text instead of clipping it inside the ring', async () => {
    readSettingsSnapshotMock.mockResolvedValue(mergeSettings({
      focus: {
        display: {
          clockMode: 'clock',
          clockHourCycle: '12h',
          showClockSeconds: true,
          timeSize: 'large',
        },
      },
    }));

    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '长时间文本测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '14:52',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }), {
      floatingDisplaySettings: {
        layoutPreset: 'compact',
        showTargetName: true,
        width: 220,
        height: 96,
      },
    });
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');
    const timeNode = document.querySelector('.focus-floating-window__time strong') as HTMLElement;
    expect(timeNode.textContent).toMatch(/\d{2}:\d{2}:\d{2} [AP]M/);
    expect(Number.parseFloat(root.style.getPropertyValue('--focus-floating-time-primary-size'))).toBeLessThan(20);
    expect(root.style.getPropertyValue('--focus-floating-primary-max-width')).not.toBe('');
  });

  it('subscribes to completed focus notifications as the floating-window fallback surface', async () => {
    const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '写计划' },
      hasStarted: true,
      isActive: true,
      displayTime: '00:30',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    expect(focusSession.api.focusSessionOnCompleted).toHaveBeenCalledTimes(1);
  });

  it('shows a compact in-window completion notice when the fallback completion event is received', async () => {
    const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '写计划' },
      hasStarted: true,
      isActive: true,
      displayTime: '00:30',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    await act(async () => {
      focusSession.emitCompleted(createFocusSessionSnapshot({
        status: 'completed',
        selection: { type: 'custom', label: '写计划' },
        hasStarted: false,
        isActive: false,
        displayTime: '01:00',
        statusLabel: '已完成',
        modeStatusLabel: '自定义倒计时 · 已完成',
        progressPercent: 100,
        completedAtMs: new Date('2026-06-05T09:01:00').getTime(),
        lastEvent: 'completed',
      }));
      await Promise.resolve();
    });

    expect(audioPlayMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('本次专注已完成');
  });

  it('forwards pause, resume, hide, and reveal actions to preload APIs', async () => {
    const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'task', taskId: 'task-1', label: '整理任务' },
      hasStarted: true,
      isActive: true,
      timeSeconds: 120,
      initialTimeSeconds: 300,
      elapsedMs: 180_000,
      displayTime: '02:00',
      statusLabel: '专注中',
      modeStatusLabel: '自定义倒计时 · 专注中',
      progressPercent: 60,
    }));
    await flushEffects();

    await act(async () => {
      fireEvent.click(screen.getByTitle('暂停计时'));
      await Promise.resolve();
    });
    expect(focusSession.api.focusSessionPause).toHaveBeenCalledTimes(1);

    await act(async () => {
      focusSession.emit(createFocusSessionSnapshot({
        ...focusSession.getSnapshot(),
        status: 'paused',
        isActive: false,
        statusLabel: '暂停中',
        modeStatusLabel: '自定义倒计时 · 暂停中',
      }));
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(screen.getByTitle('继续专注'));
      await Promise.resolve();
    });
    expect(focusSession.api.focusSessionResume).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByTitle('隐藏悬浮窗'));
      await Promise.resolve();
    });
    expect(focusSession.api.focusFloatingHide).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByTitle('返回专注时钟'));
      await Promise.resolve();
    });
    expect(focusSession.api.focusFloatingRevealMain).toHaveBeenCalledTimes(1);
  });

  it('renders edge resize hit zones as a fallback for frameless window edges', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '缩放测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    expect(document.querySelector('.focus-floating-window__resize-layer')).toBeInTheDocument();
    (['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const).forEach((edge) => {
      const handle = screen.getByTestId(`focus-floating-resize-${edge}`);
      expect(handle).toBeInTheDocument();
      expect(handle.closest('.focus-floating-window__resize-layer')).toBeInTheDocument();
    });
  });

  it('tracks renderer resize cursor state while an edge drag is active', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '光标反馈测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');
    const handle = screen.getByTestId('focus-floating-resize-se');

    await act(async () => {
      fireEvent.pointerDown(handle, {
        button: 0,
        buttons: 1,
        clientX: 258,
        clientY: 126,
        screenX: 640,
        screenY: 480,
        pointerId: 11,
      });
      await Promise.resolve();
    });

    expect(root).toHaveAttribute('data-resize-edge', 'se');
    expect(document.documentElement.dataset.focusFloatingResizeEdge).toBe('se');
    expect(document.body.dataset.focusFloatingResizeEdge).toBe('se');
    expect(document.body.style.cursor).toBe('nwse-resize');
    expect(document.documentElement.style.cursor).toBe('nwse-resize');

    await act(async () => {
      fireEvent.pointerUp(window, {
        pointerId: 11,
      });
      await Promise.resolve();
    });

    expect(root).not.toHaveAttribute('data-resize-edge');
    expect(document.documentElement.dataset.focusFloatingResizeEdge).toBeUndefined();
    expect(document.body.style.cursor).toBe('');
    expect(document.documentElement.style.cursor).toBe('');
  });

  it('sends edge resize deltas through preload without moving the window body', async () => {
    const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '缩放测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const handle = screen.getByTestId('focus-floating-resize-se');

    await act(async () => {
      fireEvent.pointerDown(handle, {
        button: 0,
        buttons: 1,
        clientX: 258,
        clientY: 126,
        screenX: 640,
        screenY: 480,
        pointerId: 12,
      });
      fireEvent.pointerMove(window, {
        buttons: 1,
        clientX: 270,
        clientY: 142,
        screenX: 652,
        screenY: 496,
        pointerId: 12,
      });
      await Promise.resolve();
    });

    expect(focusSession.api.focusFloatingResizeByDelta).toHaveBeenCalledWith({
      edge: 'se',
      deltaX: 12,
      deltaY: 16,
    });
    expect(focusSession.api.focusFloatingMoveByDelta).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.pointerUp(window, {
        clientX: 270,
        clientY: 142,
        screenX: 652,
        screenY: 496,
        pointerId: 12,
      });
      fireEvent.pointerMove(window, {
        buttons: 1,
        clientX: 288,
        clientY: 168,
        screenX: 670,
        screenY: 522,
        pointerId: 12,
      });
      await Promise.resolve();
    });

    expect(focusSession.api.focusFloatingResizeByDelta).toHaveBeenCalledTimes(1);
  });

  it('sends resize deltas for every edge and corner fallback handle', async () => {
    const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '八向缩放测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const cases = [
      { edge: 'n', dx: 0, dy: -14 },
      { edge: 's', dx: 0, dy: 18 },
      { edge: 'e', dx: 22, dy: 0 },
      { edge: 'w', dx: -20, dy: 0 },
      { edge: 'ne', dx: 16, dy: -12 },
      { edge: 'nw', dx: -16, dy: -12 },
      { edge: 'se', dx: 18, dy: 14 },
      { edge: 'sw', dx: -18, dy: 14 },
    ] as const;

    for (const item of cases) {
      const handle = screen.getByTestId(`focus-floating-resize-${item.edge}`);

      await act(async () => {
        fireEvent.pointerDown(handle, {
          button: 0,
          buttons: 1,
          clientX: 120,
          clientY: 60,
          screenX: 640,
          screenY: 480,
          pointerId: 20,
        });
        fireEvent.pointerMove(window, {
          buttons: 1,
          clientX: 120 + item.dx,
          clientY: 60 + item.dy,
          screenX: 640 + item.dx,
          screenY: 480 + item.dy,
          pointerId: 20,
        });
        fireEvent.pointerUp(window, { pointerId: 20 });
        await Promise.resolve();
      });
    }

    expect(focusSession.api.focusFloatingResizeByDelta).toHaveBeenCalledTimes(cases.length);
    cases.forEach((item, index) => {
      expect(focusSession.api.focusFloatingResizeByDelta).toHaveBeenNthCalledWith(index + 1, {
        edge: item.edge,
        deltaX: item.dx,
        deltaY: item.dy,
      });
    });
    expect(focusSession.api.focusFloatingMoveByDelta).not.toHaveBeenCalled();
  });

  it('detects resize intent from the root edge when an invisible handle is not the event target', async () => {
    const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '根边缘缩放测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');
    Object.defineProperty(root, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 260,
        bottom: 128,
        width: 260,
        height: 128,
        toJSON: () => ({}),
      }),
    });

    await act(async () => {
      fireEvent.pointerMove(root, {
        buttons: 0,
        clientX: 258,
        clientY: 126,
        screenX: 640,
        screenY: 480,
        pointerId: 13,
      });
      await Promise.resolve();
    });

    expect(root).toHaveAttribute('data-hover-resize-edge', 'se');
    expect(root).toHaveStyle({ cursor: 'nwse-resize' });

    await act(async () => {
      fireEvent.pointerDown(root, {
        button: 0,
        buttons: 1,
        clientX: 258,
        clientY: 126,
        screenX: 640,
        screenY: 480,
        pointerId: 13,
      });
      fireEvent.pointerMove(window, {
        buttons: 1,
        clientX: 274,
        clientY: 146,
        screenX: 656,
        screenY: 500,
        pointerId: 13,
      });
      await Promise.resolve();
    });

    expect(root).toHaveAttribute('data-resize-edge', 'se');
    expect(focusSession.api.focusFloatingResizeByDelta).toHaveBeenCalledWith({
      edge: 'se',
      deltaX: 16,
      deltaY: 20,
    });
    expect(focusSession.api.focusFloatingMoveByDelta).not.toHaveBeenCalled();
  });

  it('detects resize hover from document pointer movement when a content child is the event target', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '内容层边缘缩放测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');
    Object.defineProperty(root, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 260,
        bottom: 128,
        width: 260,
        height: 128,
        toJSON: () => ({}),
      }),
    });

    const content = document.querySelector('.focus-floating-window__content') as HTMLElement;
    expect(content).toBeTruthy();

    await act(async () => {
      fireEvent.pointerMove(content, {
        buttons: 0,
        clientX: 257,
        clientY: 126,
        screenX: 640,
        screenY: 480,
        pointerId: 14,
      });
      await Promise.resolve();
    });

    expect(root).toHaveAttribute('data-hover-resize-edge', 'se');
    expect(document.documentElement.style.cursor).toBe('nwse-resize');
    expect(document.body.style.cursor).toBe('nwse-resize');
  });

  it('keeps resize hover when an edge-aligned control is the pointer target', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '按钮边缘缩放测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');
    Object.defineProperty(root, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 260,
        bottom: 128,
        width: 260,
        height: 128,
        toJSON: () => ({}),
      }),
    });

    const revealButton = screen.getByTitle('返回专注时钟');

    await act(async () => {
      fireEvent.pointerMove(revealButton, {
        buttons: 0,
        clientX: 258,
        clientY: 64,
        screenX: 640,
        screenY: 480,
        pointerId: 17,
      });
      await Promise.resolve();
    });

    expect(root).toHaveAttribute('data-hover-resize-edge', 'e');
    expect(root.style.getPropertyValue('--focus-floating-resize-cursor')).toBe('ew-resize');
    expect(document.documentElement.style.cursor).toBe('ew-resize');
    expect(document.body.style.cursor).toBe('ew-resize');
  });

  it('detects resize hover from window-level pointer movement when the event does not bubble through React root', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '窗口级边缘缩放测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');
    Object.defineProperty(root, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 260,
        bottom: 128,
        width: 260,
        height: 128,
        toJSON: () => ({}),
      }),
    });

    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointermove', {
        buttons: 0,
        clientX: 258,
        clientY: 126,
        screenX: 640,
        screenY: 480,
        pointerId: 15,
      }));
      await Promise.resolve();
    });

    expect(root).toHaveAttribute('data-hover-resize-edge', 'se');
    expect(document.documentElement.style.cursor).toBe('nwse-resize');
    expect(document.body.style.cursor).toBe('nwse-resize');
  });

  it('keeps resize hover when the invisible resize handle is the event target', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '热区层缩放测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');
    Object.defineProperty(root, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 260,
        bottom: 128,
        width: 260,
        height: 128,
        toJSON: () => ({}),
      }),
    });

    const handle = screen.getByTestId('focus-floating-resize-se');

    await act(async () => {
      fireEvent.pointerMove(handle, {
        buttons: 0,
        clientX: 258,
        clientY: 126,
        screenX: 640,
        screenY: 480,
        pointerId: 16,
      });
      await Promise.resolve();
    });

    expect(root).toHaveAttribute('data-hover-resize-edge', 'se');
    expect(document.documentElement.style.cursor).toBe('nwse-resize');
    expect(document.body.style.cursor).toBe('nwse-resize');
  });

  it('drags the floating window body through the custom move preload API until pointerup', async () => {
    const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '拖动测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');

    await act(async () => {
      fireEvent.pointerDown(root, {
        button: 0,
        buttons: 1,
        clientX: 80,
        clientY: 52,
        screenX: 500,
        screenY: 400,
        pointerId: 7,
      });
      fireEvent.pointerMove(window, {
        buttons: 1,
        clientX: 110,
        clientY: 78,
        screenX: 530,
        screenY: 426,
        pointerId: 7,
      });
      await Promise.resolve();
    });

    expect(root).toHaveAttribute('data-dragging', 'true');
    expect(focusSession.api.focusFloatingMoveByDelta).toHaveBeenCalledWith({
      deltaX: 30,
      deltaY: 26,
    });

    await act(async () => {
      fireEvent.pointerUp(window, {
        clientX: 110,
        clientY: 78,
        screenX: 530,
        screenY: 426,
        pointerId: 7,
      });
      fireEvent.pointerMove(window, {
        clientX: 140,
        clientY: 108,
        screenX: 560,
        screenY: 456,
        pointerId: 7,
      });
      await Promise.resolve();
    });

    expect(root).not.toHaveAttribute('data-dragging');
    expect(focusSession.api.focusFloatingMoveByDelta).toHaveBeenCalledTimes(1);
  });

  it('does not start body dragging from action buttons', async () => {
    const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '交互过滤测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const pauseButton = screen.getByTitle('暂停计时');

    await act(async () => {
      fireEvent.pointerDown(pauseButton, {
        button: 0,
        buttons: 1,
        clientX: 130,
        clientY: 104,
        screenX: 540,
        screenY: 420,
        pointerId: 2,
      });
      fireEvent.pointerMove(window, {
        buttons: 1,
        clientX: 150,
        clientY: 124,
        screenX: 560,
        screenY: 440,
        pointerId: 2,
      });
      await Promise.resolve();
    });

    expect(focusSession.api.focusFloatingResizeByDelta).not.toHaveBeenCalled();
    expect(focusSession.api.focusFloatingMoveByDelta).not.toHaveBeenCalled();
  });

  it('starts the next body drag cleanly after an idle pointer move', async () => {
    const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '残留状态测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');

    await act(async () => {
      fireEvent.pointerMove(window, {
        buttons: 0,
        clientX: 138,
        clientY: 130,
        screenX: 138,
        screenY: 130,
        pointerId: 3,
      });
      await Promise.resolve();
    });

    expect(root).not.toHaveAttribute('data-resize-edge');
    expect(focusSession.api.focusFloatingResizeByDelta).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.pointerDown(root, {
        button: 0,
        buttons: 1,
        clientX: 90,
        clientY: 52,
        screenX: 500,
        screenY: 400,
        pointerId: 4,
      });
      fireEvent.pointerMove(window, {
        buttons: 1,
        clientX: 124,
        clientY: 72,
        screenX: 534,
        screenY: 420,
        pointerId: 4,
      });
      await Promise.resolve();
    });

    expect(root).toHaveAttribute('data-dragging', 'true');
    expect(focusSession.api.focusFloatingMoveByDelta).toHaveBeenCalledWith({
      deltaX: 34,
      deltaY: 20,
    });
    expect(focusSession.api.focusFloatingResizeByDelta).not.toHaveBeenCalled();
  });

  it('shows idle state without triggering pause or resume actions', async () => {
    const { focusSession } = mountFloatingApp();
    await flushEffects();

    expect(screen.getByText('未开始')).toBeInTheDocument();
    expect(screen.getByText('选择专注内容')).toBeInTheDocument();

    const primaryButton = screen.getByTitle('暂无可控制的专注会话');
    expect(primaryButton).toBeDisabled();

    fireEvent.click(primaryButton);
    expect(focusSession.api.focusSessionPause).not.toHaveBeenCalled();
    expect(focusSession.api.focusSessionResume).not.toHaveBeenCalled();
  });

  it('renders completed state as a non-interactive completion card', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'completed',
      selection: { type: 'custom', label: '完成设计收口' },
      hasStarted: false,
      isActive: false,
      displayTime: '25:00',
      statusLabel: '已完成',
      modeStatusLabel: '番茄钟 · 已完成',
      progressPercent: 100,
      completedAtMs: new Date('2026-06-05T09:25:00').getTime(),
      lastEvent: 'completed',
    }));

    const root = await screen.findByTestId('focus-floating-window');
    await waitFor(() => {
      expect(root).toHaveAttribute('data-status', 'completed');
    });
    expect(screen.getByText('已完成')).toBeInTheDocument();
    expect(screen.getByText('完成设计收口')).toBeInTheDocument();
    expect(screen.getByTitle('暂无可控制的专注会话')).toBeDisabled();
  });

  it('enables marquee only when the selected content overflows', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: {
        type: 'custom',
        label: '这是一段非常长的专注内容，需要在悬浮窗里慢速滚动',
      },
      hasStarted: true,
      isActive: true,
      displayTime: '00:12',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));

    const target = await screen.findByTestId('focus-floating-target-text');
    expect(target).not.toHaveClass('is-marquee');

    Object.defineProperty(target, 'clientWidth', { configurable: true, value: 96 });
    Object.defineProperty(target, 'scrollWidth', { configurable: true, value: 260 });

    await act(async () => {
      resizeObserverCallback?.([], {} as ResizeObserver);
    });

    expect(target).toHaveClass('is-marquee');
    expect(target.style.getPropertyValue('--focus-floating-target-width')).toBe('96px');
  });

  it('aligns renderer corner clipping with the native rounded chrome and keeps resize fallback visible', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusFloatingWindowCss = readFileSync(
      'src/focus-floating/FocusFloatingWindowApp.css',
      'utf8',
    ) as string;
    const indexCss = readFileSync('src/index.css', 'utf8') as string;

    expect(focusFloatingWindowCss).toContain('--floating-window-chrome-background: #6BAB84');
    expect(FOCUS_FLOATING_WINDOW_CORNER_RADIUS).toBe(8);
    expect(focusFloatingWindowCss).toContain('--floating-native-corner-radius: 8px');
    expect(focusFloatingWindowCss).not.toContain('--floating-native-corner-radius: 0px');
    expect(focusFloatingWindowCss).not.toContain('border-radius: 0px');
    expect(focusFloatingWindowCss).not.toContain('border-radius: 10px');
    expect(indexCss).toContain('background: var(--floating-window-chrome-background, #6BAB84) !important');
    expect(indexCss).toContain('border-radius: var(--floating-native-corner-radius, 8px)');
    expect(focusFloatingWindowCss).toContain('html.focus-floating-window-html');
    expect(focusFloatingWindowCss).toContain('background: var(--floating-window-chrome-background) !important');
    expect(focusFloatingWindowCss).toContain('width: 100vw;');
    expect(focusFloatingWindowCss).toContain('height: 100vh;');
    expect(focusFloatingWindowCss).toContain('data-responsive-layout="bar"');
    expect(focusFloatingWindowCss).toContain('data-responsive-layout="stack"');
    expect(focusFloatingWindowCss).toContain('--focus-floating-ring-size');
    expect(focusFloatingWindowCss).toContain('--focus-floating-time-primary-size');
    expect(focusFloatingWindowCss).toContain('--focus-floating-action-size');
    expect(focusFloatingWindowCss).toContain('--focus-floating-padding-block');
    expect(focusFloatingWindowCss).toContain('--focus-floating-padding-inline');
    expect(focusFloatingWindowCss).toContain('--focus-floating-target-height');
    expect(focusFloatingWindowCss).toContain('--focus-floating-target-size');
    expect(focusFloatingWindowCss).toContain('var(--focus-floating-target-width, 100%)');
    expect(focusFloatingWindowCss).toContain('-webkit-app-region: no-drag');
    expect(focusFloatingWindowCss).toContain('data-dragging="true"');
    expect(focusFloatingWindowCss).toContain('.focus-floating-window__resize-layer');
    expect(focusFloatingWindowCss).toContain('.focus-floating-window__resize-handle');
    expect(focusFloatingWindowCss).toContain('data-resize-edge');
    expect(focusFloatingWindowCss).toContain('data-hover-resize-edge');
    expect(focusFloatingWindowCss).toContain('--focus-floating-resize-cursor');
    expect(focusFloatingWindowCss).toContain('[data-resize-edge="n"]');
    expect(focusFloatingWindowCss).toContain('[data-resize-edge="se"]');
    expect(focusFloatingWindowCss).toContain('[data-hover-resize-edge="n"]');
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__resize-layer\s*\{[^}]*inset:\s*0;/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__resize-layer\s*\{[^}]*pointer-events:\s*none;/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__resize-handle\s*\{[^}]*pointer-events:\s*auto;/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__resize-handle\s*\{[^}]*touch-action:\s*none;/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__resize-handle\s*\{[^}]*background:\s*transparent;/s);
    expect(focusFloatingWindowCss).not.toMatch(/\.focus-floating-window__resize-handle\s*\{[^}]*background:\s*rgba\(255,\s*255,\s*255,\s*0\.00[0-9]\);/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window\s*\{[^}]*box-shadow:\s*none;/s);
    expect(focusFloatingWindowCss).not.toMatch(/\.focus-floating-window\s*\{[^}]*inset\s+0\s+0\s+0\s+1px/s);
    expect(focusFloatingWindowCss).toContain('--floating-resize-edge-size: 36px');
    expect(focusFloatingWindowCss).toContain('--floating-resize-corner-inline-size: 56px');
    expect(focusFloatingWindowCss).toContain('--floating-resize-corner-block-size: min(56px, 48vh)');
    expect(focusFloatingWindowCss).toContain('.focus-floating-window__resize-handle::after');
    expect(focusFloatingWindowCss).toContain('.focus-floating-window__resize-handle:hover::after');
    expect(focusFloatingWindowCss).toContain('.focus-floating-window[data-resize-edge] .focus-floating-window__resize-handle::after');
    expect(focusFloatingWindowCss).toContain('.focus-floating-window[data-hover-resize-edge] .focus-floating-window__resize-handle::after');
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__resize-handle--n,\s*\n\.focus-floating-window__resize-handle--s\s*\{[^}]*height:\s*var\(--floating-resize-edge-size\);/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__resize-handle--e,\s*\n\.focus-floating-window__resize-handle--w\s*\{[^}]*width:\s*var\(--floating-resize-edge-size\);/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__resize-handle--e,\s*\n\.focus-floating-window__resize-handle--w\s*\{[^}]*top:\s*0;[^}]*bottom:\s*0;/s);
    expect(focusFloatingWindowCss).not.toMatch(/\.focus-floating-window__resize-handle--e,\s*\n\.focus-floating-window__resize-handle--w\s*\{[^}]*top:\s*var\(--floating-resize-corner-block-size\);/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__resize-handle--ne,\s*\n\.focus-floating-window__resize-handle--nw,\s*\n\.focus-floating-window__resize-handle--se,\s*\n\.focus-floating-window__resize-handle--sw\s*\{[^}]*width:\s*var\(--floating-resize-corner-inline-size\);[^}]*height:\s*var\(--floating-resize-corner-block-size\);/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window\[data-responsive-layout="stack"\]\s*\{[^}]*grid-template-rows:\s*var\(--floating-ring-size\)\s+max-content;/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window\[data-responsive-layout="stack"\]\s+\.focus-floating-window__content\s*\{[^}]*flex:\s*0\s+0\s+auto;/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window\[data-responsive-layout="stack"\]\s+\.focus-floating-window__actions\s*\{[^}]*flex:\s*0\s+0\s+var\(--floating-action-size\);/s);
    expect(focusFloatingWindowCss).toContain('cursor: ew-resize');
    expect(focusFloatingWindowCss).toContain('cursor: ns-resize');
    expect(focusFloatingWindowCss).toContain('cursor: nwse-resize');
    expect(focusFloatingWindowCss).toContain('cursor: nesw-resize');
    expect(focusFloatingWindowCss).toContain('cursor: grab');
    expect(focusFloatingWindowCss).toContain('cursor: grabbing');
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window\[data-resize-edge\]\s+\.focus-floating-window__icon-button,\s*\n\.focus-floating-window\[data-hover-resize-edge\]\s+\.focus-floating-window__icon-button\s*\{[^}]*cursor:\s*var\(--focus-floating-resize-cursor\);/s);
    expect(focusFloatingWindowCss).not.toMatch(/\.focus-floating-window\[data-resize-edge\]\s*\{\s*cursor:\s*default;/);
    const rootWindowRule = focusFloatingWindowCss.match(/\.focus-floating-window\s*\{(?<body>[\s\S]*?)\n\}/);
    expect(rootWindowRule?.groups?.body).toContain('-webkit-app-region: no-drag');
    expect(rootWindowRule?.groups?.body).not.toContain('-webkit-app-region: drag');
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__close\s*\{[^}]*z-index:\s*9;/s);
    expect(focusFloatingWindowCss).toContain('border-radius: var(--floating-native-corner-radius)');
    expect(focusFloatingWindowCss).not.toContain('border: 1px solid rgba(230, 255, 238, 0.76)');
    expect(focusFloatingWindowCss).not.toContain('width: var(--floating-width)');
    expect(focusFloatingWindowCss).not.toContain('height: var(--floating-height)');
    expect(focusFloatingWindowCss).not.toContain('grid-template-rows: auto minmax(0, 1fr)');
    expect(focusFloatingWindowCss).not.toMatch(/\.focus-floating-window__time strong\s*\{[^}]*overflow:\s*hidden;/s);
  });
});
