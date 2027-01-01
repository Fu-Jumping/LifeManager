import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import FocusFloatingWindowApp from './FocusFloatingWindowApp';
import type { FocusFloatingDisplaySettings } from '../types';
import { mergeSettings } from '../shared/settings';
import * as dbSnapshot from '../services/dbSnapshot';
import {
  DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
  normalizeFocusFloatingDisplaySettings,
} from './focusFloatingDisplaySettings';
import {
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
      .toBe('#FBF9F6');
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
      '--focus-floating-time-primary-size': '15px',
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

  it('delegates window drag and edge resize to native chrome without renderer pointer IPC', async () => {
    const { focusSession } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '稳定性测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');

    expect(document.querySelector('.focus-floating-window__resize-layer')).not.toBeInTheDocument();
    expect(screen.queryByTestId('focus-floating-resize-se')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.pointerDown(root, {
        button: 0,
        buttons: 1,
        clientX: 252,
        clientY: 124,
        screenX: 640,
        screenY: 480,
        pointerId: 21,
      });
      fireEvent.pointerMove(window, {
        buttons: 1,
        clientX: 280,
        clientY: 150,
        screenX: 668,
        screenY: 506,
        pointerId: 21,
      });
      await Promise.resolve();
    });

    expect(root).not.toHaveAttribute('data-resize-edge');
    expect(root).not.toHaveAttribute('data-hover-resize-edge');
    expect(root).not.toHaveAttribute('data-dragging');
    expect(document.documentElement.dataset.focusFloatingResizeEdge).toBeUndefined();
    expect(document.body.style.cursor).toBe('');
    expect(focusSession.api.focusFloatingResizeByDelta).not.toHaveBeenCalled();
    expect(focusSession.api.focusFloatingMoveByDelta).not.toHaveBeenCalled();
  });

  it('uses the actual supported floating viewport size for responsive metrics', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 420 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 220 });

    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '真实窗口尺寸响应式测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '04:20',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }), {
      floatingDisplaySettings: {
        layoutPreset: 'standard',
        showTargetName: true,
        width: 260,
        height: 128,
      },
    });
    await flushEffects();

    const root = screen.getByTestId('focus-floating-window');
    await waitFor(() => {
      expect(root).toHaveStyle({
        '--focus-floating-setting-width': '420px',
        '--focus-floating-setting-height': '220px',
      });
    });

    expect(root).toHaveAttribute('data-responsive-layout', 'standard');
    expect(Number.parseFloat(root.style.getPropertyValue('--focus-floating-ring-size')))
      .toBeGreaterThan(86);
  });

  it('shows idle state without triggering pause or resume actions', async () => {
    const { focusSession } = mountFloatingApp();
    await flushEffects();

    expect(screen.getByText('未开始')).toBeInTheDocument();
    expect(screen.getByText('选择专注内容')).toBeInTheDocument();

    const primaryButton = screen.getByTitle('当前没有进行中的专注');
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
    expect(screen.getByTitle('当前没有进行中的专注')).toBeDisabled();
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

  it('aligns renderer corner clipping with the native rounded chrome and delegates drag/resize to Electron', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusFloatingWindowCss = readFileSync(
      'src/focus-floating/FocusFloatingWindowApp.css',
      'utf8',
    ) as string;
    const indexCss = readFileSync('src/index.css', 'utf8') as string;

    expect(focusFloatingWindowCss).toContain('--floating-window-chrome-background: var(--lm-paper-bg, #FBF9F6)');
    expect(FOCUS_FLOATING_WINDOW_CORNER_RADIUS).toBe(8);
    expect(focusFloatingWindowCss).toContain('--floating-native-corner-radius: 8px');
    expect(focusFloatingWindowCss).not.toContain('--floating-native-corner-radius: 0px');
    expect(focusFloatingWindowCss).not.toContain('border-radius: 0px');
    expect(focusFloatingWindowCss).not.toContain('border-radius: 10px');
    expect(indexCss).toContain('background: var(--floating-window-chrome-background) !important');
    expect(indexCss).toContain('border-radius: var(--floating-native-corner-radius, 8px)');
    expect(focusFloatingWindowCss).toContain('html.focus-floating-window-html');
    expect(focusFloatingWindowCss).toContain('background: var(--floating-window-chrome-background) !important');
    expect(focusFloatingWindowCss).toContain('width: 100dvw;');
    expect(focusFloatingWindowCss).toContain('height: 100dvh;');
    expect(focusFloatingWindowCss).toContain('data-responsive-layout="bar"');
    expect(focusFloatingWindowCss).toContain('data-responsive-layout="stack"');
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window\[data-responsive-layout="standard"\] \.focus-floating-window__target\s*\{[^}]*width:\s*calc\(100% - 26px\);/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__target\.is-marquee\s*\{[^}]*#000 12px,\s*#000 calc\(100% - 12px\)/s);
    expect(focusFloatingWindowCss).toMatch(/@media \(max-width: 260px\) and \(min-height: 88px\)[\s\S]*width:\s*calc\(100% - 24px\);/);
    expect(focusFloatingWindowCss).toContain('--focus-floating-ring-size');
    expect(focusFloatingWindowCss).toContain('--focus-floating-time-primary-size');
    expect(focusFloatingWindowCss).toContain('--focus-floating-action-size');
    expect(focusFloatingWindowCss).toContain('--focus-floating-padding-block');
    expect(focusFloatingWindowCss).toContain('--focus-floating-padding-inline');
    expect(focusFloatingWindowCss).toContain('--focus-floating-target-height');
    expect(focusFloatingWindowCss).toContain('--focus-floating-target-size');
    expect(focusFloatingWindowCss).toContain('var(--focus-floating-target-width, 100%)');
    expect(focusFloatingWindowCss).toContain('-webkit-app-region: drag');
    expect(focusFloatingWindowCss).toContain('-webkit-app-region: no-drag');
    expect(focusFloatingWindowCss).not.toContain('data-dragging="true"');
    expect(focusFloatingWindowCss).not.toContain('.focus-floating-window__resize-layer');
    expect(focusFloatingWindowCss).not.toContain('.focus-floating-window__resize-handle');
    expect(focusFloatingWindowCss).not.toContain('data-resize-edge');
    expect(focusFloatingWindowCss).not.toContain('data-hover-resize-edge');
    expect(focusFloatingWindowCss).not.toContain('--focus-floating-resize-cursor');
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window\s*\{[^}]*box-shadow:\s*none;/s);
    expect(focusFloatingWindowCss).not.toMatch(/\.focus-floating-window\s*\{[^}]*inset\s+0\s+0\s+0\s+1px/s);
    expect(focusFloatingWindowCss).not.toContain('--floating-resize-edge-size');
    expect(focusFloatingWindowCss).not.toContain('--floating-resize-corner-inline-size');
    expect(focusFloatingWindowCss).not.toContain('--floating-resize-corner-block-size');
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window\[data-responsive-layout="stack"\]\s*\{[^}]*grid-template-rows:\s*var\(--floating-ring-size\)\s+max-content;/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window\[data-responsive-layout="stack"\]\s+\.focus-floating-window__content\s*\{[^}]*flex:\s*0\s+0\s+auto;/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window\[data-responsive-layout="stack"\]\s+\.focus-floating-window__actions\s*\{[^}]*flex:\s*0\s+0\s+var\(--floating-action-size\);/s);
    expect(focusFloatingWindowCss).not.toContain('cursor: ew-resize');
    expect(focusFloatingWindowCss).not.toContain('cursor: ns-resize');
    expect(focusFloatingWindowCss).not.toContain('cursor: nwse-resize');
    expect(focusFloatingWindowCss).not.toContain('cursor: nesw-resize');
    expect(focusFloatingWindowCss).toContain('cursor: grab');
    expect(focusFloatingWindowCss).not.toContain('cursor: grabbing');
    const rootWindowRule = focusFloatingWindowCss.match(/\.focus-floating-window\s*\{(?<body>[\s\S]*?)\n\}/);
    expect(rootWindowRule?.groups?.body).toContain('-webkit-app-region: drag');
    expect(rootWindowRule?.groups?.body).not.toContain('-webkit-app-region: no-drag');
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__icon-button\s*\{[^}]*-webkit-app-region:\s*no-drag;/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__actions\s*\{[^}]*-webkit-app-region:\s*no-drag;/s);
    expect(focusFloatingWindowCss).toMatch(/\.focus-floating-window__close\s*\{[^}]*z-index:\s*9;/s);
    expect(focusFloatingWindowCss).toContain('border-radius: var(--floating-native-corner-radius)');
    expect(focusFloatingWindowCss).not.toContain('border: 1px solid rgba(230, 255, 238, 0.76)');
    expect(focusFloatingWindowCss).not.toContain('width: var(--floating-width)');
    expect(focusFloatingWindowCss).not.toContain('height: var(--floating-height)');
    expect(focusFloatingWindowCss).not.toContain('grid-template-rows: auto minmax(0, 1fr)');
    expect(focusFloatingWindowCss).not.toMatch(/\.focus-floating-window__time strong\s*\{[^}]*overflow:\s*hidden;/s);
  });

  it('syncs theme and color-mode live to documentElement and body including system preference changes', async () => {
    let darkMatches = false;
    const listeners = new Set<() => void>();
    const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('dark') ? darkMatches : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn((_type: string, cb: () => void) => listeners.add(cb)),
      removeEventListener: vi.fn((_type: string, cb: () => void) => listeners.delete(cb)),
      dispatchEvent: vi.fn(),
    }));
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: matchMediaMock });

    readSettingsSnapshotMock.mockResolvedValue(mergeSettings({
      interface: {
        colorModePref: 'system',
        themeAccent: 'sky',
        themeTimeAuto: false,
      },
    }));

    const { emitDbUpdated } = mountFloatingApp();
    await flushEffects();

    expect(document.documentElement).toHaveAttribute('data-theme', 'sky');
    expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');
    expect(document.body).toHaveAttribute('data-color-mode', 'light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.querySelector('.focus-floating-window__time')).not.toHaveAttribute('aria-live');

    darkMatches = true;
    await act(async () => {
      listeners.forEach((cb) => cb());
    });
    expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');
    expect(document.body).toHaveAttribute('data-color-mode', 'dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');

    await act(async () => {
      emitDbUpdated({
        key: 'settings',
        value: mergeSettings({
          interface: {
            colorModePref: 'light',
            themeAccent: 'sunset',
            themeTimeAuto: false,
          },
        }),
      });
      await Promise.resolve();
    });

    expect(document.documentElement).toHaveAttribute('data-theme', 'sunset');
    expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');
  });

  it('FOC-20: refreshes schedule color mode across minute boundary using self-aligning timeout', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 6, 18, 59, 58, 200));

    readSettingsSnapshotMock.mockResolvedValue(mergeSettings({
      interface: {
        colorModePref: 'schedule',
        themeAccent: 'emerald',
        themeTimeAuto: false,
      },
    }));

    mountFloatingApp();
    await flushEffects();
    expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');
  });

  it('CORE-6: invalidates raw db snapshot cache on dbSubscribeUpdated so floating window audio settings never stay stale', async () => {
    dbSnapshot.resetRawDbSnapshotForTests();
    const invalidateSpy = vi.spyOn(dbSnapshot, 'invalidateRawDbSnapshot');

    const { focusSession, emitDbUpdated } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '专注静音测试' },
      hasStarted: true,
      isActive: true,
      displayTime: '05:00',
      statusLabel: '专注中',
      modeStatusLabel: '自定义倒计时 · 专注中',
    }));
    const dbReadMock = vi.fn()
      .mockResolvedValueOnce({
        settings: mergeSettings({ focus: { sounds: { enabled: true, volume: 80 } } }),
      })
      .mockResolvedValueOnce({
        settings: mergeSettings({ focus: { sounds: { enabled: false, volume: 0 } } }),
      });
    (focusSession.api as unknown as { dbRead?: typeof dbReadMock }).dbRead = dbReadMock;

    await flushEffects();

    // Populate raw snapshot cache as floating window mount / reminder playback would
    const initialRaw = await dbSnapshot.readRawDbSnapshot();
    expect(initialRaw?.settings?.focus?.sounds?.enabled).toBe(true);
    expect(dbReadMock).toHaveBeenCalledTimes(1);

    invalidateSpy.mockClear();

    // Main window updates settings via db:updated broadcast
    await act(async () => {
      emitDbUpdated({
        key: 'settings',
        value: mergeSettings({ focus: { sounds: { enabled: false, volume: 0 } } }),
      });
      await Promise.resolve();
    });

    expect(invalidateSpy).toHaveBeenCalled();

    const refreshedRaw = await dbSnapshot.readRawDbSnapshot();
    expect(refreshedRaw?.settings?.focus?.sounds?.enabled).toBe(false);
    expect(dbReadMock).toHaveBeenCalledTimes(2);
    dbSnapshot.resetRawDbSnapshotForTests();
  });

  it('FOC-5: activates marquee from child span scrollWidth when parent target clips in real Chromium and respects horizontal padding', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: {
        type: 'custom',
        label: '超长任务名称：在真实 Chromium 中由子 span 自身裁切',
      },
      hasStarted: true,
      isActive: true,
      displayTime: '00:12',
      statusLabel: '专注中',
      modeStatusLabel: '正计时 · 专注中',
    }));

    const target = await screen.findByTestId('focus-floating-target-text');
    const span = target.firstElementChild as HTMLElement;
    expect(span).not.toBeNull();
    expect(target).not.toHaveClass('is-marquee');

    // Simulate Chromium layout where child span has max-width: 100%; overflow: hidden;
    // so target.scrollWidth === target.clientWidth (120) while span.scrollWidth is 110 (> visibleWidth 94)
    target.style.paddingRight = '26px';
    Object.defineProperty(target, 'clientWidth', { configurable: true, value: 120 });
    Object.defineProperty(target, 'scrollWidth', { configurable: true, value: 120 });
    Object.defineProperty(span, 'scrollWidth', { configurable: true, value: 110 });

    await act(async () => {
      resizeObserverCallback?.([], {} as ResizeObserver);
    });

    expect(target).toHaveClass('is-marquee');
    expect(target.style.getPropertyValue('--focus-floating-target-width')).toBe('94px');

    // Shrinking text width below visibleWidth (94px) turns marquee off cleanly
    Object.defineProperty(span, 'scrollWidth', { configurable: true, value: 88 });
    await act(async () => {
      resizeObserverCallback?.([], {} as ResizeObserver);
    });
    expect(target).not.toHaveClass('is-marquee');

    // Re-enter marquee with symmetric padding-inline (12px left + 18px right = 30px) matching CSS
    target.style.paddingRight = '26px';
    span.style.paddingLeft = '12px';
    span.style.paddingRight = '18px';
    Object.defineProperty(span, 'scrollWidth', { configurable: true, value: 112 });
    await act(async () => {
      resizeObserverCallback?.([], {} as ResizeObserver);
    });
    expect(target).toHaveClass('is-marquee');

    // When text shrinks so intrinsic width (120 - 30 = 90) fits within visibleWidth (94), marquee turns off
    Object.defineProperty(span, 'scrollWidth', { configurable: true, value: 120 });
    await act(async () => {
      resizeObserverCallback?.([], {} as ResizeObserver);
    });
    expect(target).not.toHaveClass('is-marquee');
  });

  it('scopes narrow bar 3-button stack override to data-target-visible="true"', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync('src/focus-floating/FocusFloatingWindowApp.css', 'utf8') as string;
    const narrowTallBar = css.match(/@media \(max-width: 260px\) and \(min-height: 88px\)\s*\{([\s\S]*?)\n\}/);
    expect(narrowTallBar).not.toBeNull();
    expect(narrowTallBar![1]).toContain(
      '[data-responsive-layout="bar"][data-target-visible="true"]:has(.focus-floating-window__actions > button:nth-child(3)) .focus-floating-window__content',
    );
  });

  it('FOC-14: positions completion notice clear of the close button in bar layout', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync('src/focus-floating/FocusFloatingWindowApp.css', 'utf8') as string;

    const barNoticeMatch = css.match(
      /\.focus-floating-window\[data-responsive-layout="bar"\]\s+\.focus-floating-window__notice\s*\{([^}]+)\}/,
    );
    expect(barNoticeMatch).not.toBeNull();
    const block = barNoticeMatch![1];
    expect(block).toContain('right: 32px');
    expect(block).toContain('top: 3px');
    expect(block).toContain('bottom: auto');
    expect(block).toContain('z-index: 10');
    expect(css).toContain('focus-floating-window__actions > button:nth-child(3)');
  });

  it('FHS-03: allows dismissing completion and clock-jump notices via the close button', async () => {
    const { focusSession, unmount } = mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      selection: { type: 'custom', label: '写计划' },
      hasStarted: true,
      isActive: true,
    }));
    await flushEffects();

    await act(async () => {
      focusSession.emitCompleted(createFocusSessionSnapshot({
        status: 'completed',
        selection: { type: 'custom', label: '写计划' },
        hasStarted: false,
        isActive: false,
        lastEvent: 'completed',
      }));
      await Promise.resolve();
    });
    expect(screen.getByRole('status')).toHaveTextContent('本次专注已完成');
    fireEvent.click(screen.getByRole('button', { name: '关闭提示' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    unmount();

    mountFloatingApp(createFocusSessionSnapshot({
      status: 'paused',
      hasStarted: true,
      isActive: false,
      pendingClockJumpGapMs: 120_000,
    }));
    await flushEffects();
    expect(screen.getByTestId('focus-floating-clock-jump-notice')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭提示' }));
    expect(screen.queryByTestId('focus-floating-clock-jump-notice')).not.toBeInTheDocument();
  });

  it('ignores stale initial settings and display-settings fetches after newer live broadcasts arrive', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-06T14:05:09'));

    let resolveInitialSettings!: (value: ReturnType<typeof mergeSettings>) => void;
    readSettingsSnapshotMock.mockImplementationOnce(
      () => new Promise<ReturnType<typeof mergeSettings>>((resolve) => {
        resolveInitialSettings = resolve;
      }),
    );

    let resolveInitialFloatingDisplay!: (value: FocusFloatingDisplaySettings) => void;
    const focusSession = createFocusSessionElectronApiMock(
      createFocusSessionSnapshot({
        status: 'running',
        selection: { type: 'custom', label: '竞态测试' },
        hasStarted: true,
        isActive: true,
        displayTime: '05:09',
        statusLabel: '专注中',
        modeStatusLabel: '正计时 · 专注中',
      }),
    );
    const dbUpdatedListeners = new Set<(payload: { key: string; value: unknown }) => void>();
    const floatingDisplayListeners = new Set<(settings: FocusFloatingDisplaySettings) => void>();

    Object.assign(focusSession.api, {
      dbSubscribeUpdated: vi.fn((callback: (payload: { key: string; value: unknown }) => void) => {
        dbUpdatedListeners.add(callback);
        return () => dbUpdatedListeners.delete(callback);
      }),
      focusFloatingGetDisplaySettings: vi.fn(
        () => new Promise<FocusFloatingDisplaySettings>((resolve) => {
          resolveInitialFloatingDisplay = resolve;
        }),
      ),
      focusFloatingSubscribeDisplaySettings: vi.fn((callback: (settings: FocusFloatingDisplaySettings) => void) => {
        floatingDisplayListeners.add(callback);
        return () => floatingDisplayListeners.delete(callback);
      }),
    });
    (window as { electronAPI?: unknown }).electronAPI = focusSession.api;

    render(<FocusFloatingWindowApp />);

    // 实时广播先于初始拉取返回
    await act(async () => {
      dbUpdatedListeners.forEach((listener) =>
        listener({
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
        }),
      );
      floatingDisplayListeners.forEach((listener) =>
        listener({
          layoutPreset: 'bar',
          showTargetName: false,
          width: 320,
          height: 72,
        }),
      );
      await Promise.resolve();
    });

    expect(screen.getByText('14:05')).toBeInTheDocument();
    expect(screen.getByTestId('focus-floating-window')).toHaveAttribute('data-layout-preset', 'bar');

    // 陈旧的初始拉取稍后返回，不得覆盖实时广播结果
    await act(async () => {
      resolveInitialSettings(mergeSettings({
        focus: {
          display: {
            clockMode: 'timer',
          },
        },
      }));
      resolveInitialFloatingDisplay({
        layoutPreset: 'standard',
        showTargetName: true,
        width: 260,
        height: 128,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('14:05')).toBeInTheDocument();
    expect(screen.getByTestId('focus-floating-window')).toHaveAttribute('data-layout-preset', 'bar');
    expect(screen.queryByTestId('focus-floating-target-text')).not.toBeInTheDocument();
  });
});
