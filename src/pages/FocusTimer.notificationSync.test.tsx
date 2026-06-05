import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import FocusTimer from './FocusTimer';
import {
  createFocusSessionElectronApiMock,
  createFocusSessionSnapshot,
} from '../test/focusSession.test-utils';

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe () {}
    unobserve () {}
    disconnect () {}
  };
}

const renderFocusTimer = () =>
  render(
    <AntdApp>
      <FocusTimer />
    </AntdApp>,
  );

const getControlButton = (title: string) =>
  within(screen.getByLabelText('专注控制')).getByTitle(title);

const flushEffects = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

describe('FocusTimer notification sync', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => void 0);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => void 0);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('syncs focus reminder state to the main process on start, pause, resume, and stop', async () => {
    vi.setSystemTime(new Date('2026-03-22T10:00:00'));

    const task = {
      id: 't-focus-sync',
      title: 'Sync Task',
      status: 'todo',
      startDate: '2026-03-22',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const db: any = {
      tasks: [task],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      settings: {
        focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
        notifications: {
          dailySummary: { enabled: true, time: '21:00' },
          focusReminder: { enabled: true, interval: 120 },
        },
        interface: {
          showSplashScreen: false,
          buttonSfxEnabled: true,
          closeAction: 'ask',
        },
      },
    };

    const syncFocusReminderState = vi.fn();
    const focusSession = createFocusSessionElectronApiMock();

    (window as any).__test_db__ = db;
    (window as any).electronAPI = {
      ...focusSession.api,
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
      syncFocusReminderState,
    };

    renderFocusTimer();

    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      window.dispatchEvent(new CustomEvent('focus-timer-start-task', { detail: task }));
      await Promise.resolve();
    });

    await act(async () => {
      await Promise.resolve();
    });

    await flushEffects();
    expect(syncFocusReminderState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        enabled: true,
        intervalMinutes: 120,
        isRunning: true,
        startedAtMs: new Date('2026-03-22T10:00:00').getTime(),
        elapsedMs: 0,
      }),
    );

    await act(async () => {
      vi.advanceTimersByTime(3000);
      focusSession.emit(createFocusSessionSnapshot({
        ...focusSession.getSnapshot(),
        status: 'running',
        hasStarted: true,
        isActive: true,
        startedAtMs: new Date('2026-03-22T10:00:00').getTime(),
        elapsedMs: 3000,
        timeSeconds: 3,
        displayTime: '00:03',
        statusLabel: '专注中',
        modeStatusLabel: '正计时 · 专注中',
      }));
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(getControlButton('暂停计时'));
      await Promise.resolve();
    });

    await flushEffects();
    expect(syncFocusReminderState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        enabled: true,
        intervalMinutes: 120,
        isRunning: false,
        startedAtMs: null,
        elapsedMs: 3000,
      }),
    );

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(getControlButton('继续专注'));
      await Promise.resolve();
    });

    await flushEffects();
    expect(syncFocusReminderState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        enabled: true,
        intervalMinutes: 120,
        isRunning: true,
        startedAtMs: new Date('2026-03-22T10:00:05').getTime(),
        elapsedMs: 3000,
      }),
    );

    const stopButton = getControlButton('结束专注');
    expect(stopButton).toBeTruthy();

    await act(async () => {
      fireEvent.click(stopButton!);
      await Promise.resolve();
    });

    const confirmButton = screen
      .getAllByRole('button')
      .find((button) => button.textContent?.replace(/\s+/g, '') === '结束');
    expect(confirmButton).toBeTruthy();

    await act(async () => {
      fireEvent.click(confirmButton!);
      await Promise.resolve();
      await Promise.resolve();
    });

    await flushEffects();

    expect(syncFocusReminderState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        enabled: true,
        intervalMinutes: 120,
        isRunning: false,
      }),
    );
  });
});
