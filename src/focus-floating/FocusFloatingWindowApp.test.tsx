import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import FocusFloatingWindowApp from './FocusFloatingWindowApp';
import {
  createFocusSessionElectronApiMock,
  createFocusSessionSnapshot,
} from '../test/focusSession.test-utils';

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
) => {
  const focusSession = createFocusSessionElectronApiMock(initialSnapshot);
  (window as any).electronAPI = focusSession.api;
  const rendered = render(<FocusFloatingWindowApp />);
  return {
    ...rendered,
    focusSession,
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
  });

  afterEach(() => {
    cleanup();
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
    expect(root).toHaveAttribute('data-status', 'completed');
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
  });

  it('uses rounded transparent-window chrome without the old hard white border', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusFloatingWindowCss = readFileSync(
      'src/focus-floating/FocusFloatingWindowApp.css',
      'utf8',
    ) as string;

    expect(focusFloatingWindowCss).toContain('border-radius: 10px');
    expect(focusFloatingWindowCss).not.toContain('border-radius: 0');
    expect(focusFloatingWindowCss).not.toContain('border: 1px solid rgba(230, 255, 238, 0.76)');
  });
});
