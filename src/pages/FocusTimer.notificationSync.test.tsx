import { act, render } from '@testing-library/react';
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

  it('leaves system focus reminder scheduling to the main process runtime', async () => {
    vi.setSystemTime(new Date('2026-03-22T10:00:00'));

    const task = {
      id: 't-focus-main-owned-reminder',
      title: 'Main Owned Reminder Task',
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

    const { unmount } = renderFocusTimer();
    await flushEffects();

    await act(async () => {
      window.dispatchEvent(new CustomEvent('focus-timer-start-task', { detail: task }));
      await Promise.resolve();
    });

    await flushEffects();

    await act(async () => {
      focusSession.emit(createFocusSessionSnapshot({
        ...focusSession.getSnapshot(),
        status: 'running',
        hasStarted: true,
        isActive: true,
        startedAtMs: new Date('2026-03-22T10:00:00').getTime(),
        elapsedMs: 120 * 60 * 1000,
        timeSeconds: 120 * 60,
        displayTime: '02:00:00',
        statusLabel: '专注中',
        modeStatusLabel: '正计时 · 专注中',
      }));
      await Promise.resolve();
    });

    unmount();

    expect(syncFocusReminderState).not.toHaveBeenCalled();
  });
});
