import { act, fireEvent, render, screen } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import FocusTimer from './FocusTimer';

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
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const renderFocusTimer = () =>
  render(
    <AntdApp>
      <FocusTimer />
    </AntdApp>,
  );

const flushPromises = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

const createDb = (overrides: Record<string, unknown> = {}) => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  settings: {
    focus: { defaultDuration: 1, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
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
  ...overrides,
});

const mountWithDb = (db: Record<string, unknown>) => {
  (window as any).__test_db__ = db;
  (window as any).electronAPI = {
    dbRead: vi.fn(async () => db),
    dbUpdate: vi.fn(async (key: string, value: unknown) => {
      (db as Record<string, unknown>)[key] = value;
      return db;
    }),
  };
  return renderFocusTimer();
};

const getTimerButtonByTitle = (title: string) => screen.getByTitle(title);

describe('FocusTimer pause and resume', () => {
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

  it('continues stopwatch timing from the paused elapsed value after resume', async () => {
    vi.setSystemTime(new Date('2026-03-22T10:00:00'));

    const task = {
      id: 'task-stopwatch-resume',
      title: 'Resume Stopwatch',
      status: 'todo',
      startDate: '2026-03-22',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    mountWithDb(createDb({ tasks: [task] }));
    await flushPromises();

    await act(async () => {
      window.dispatchEvent(new CustomEvent('focus-timer-start-task', { detail: task }));
      await Promise.resolve();
    });

    await act(async () => {
      vi.advanceTimersByTime(3000);
      await Promise.resolve();
    });

    expect(screen.getByText('00:03')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(getTimerButtonByTitle('暂停计时'));
      await Promise.resolve();
    });

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });

    expect(screen.getByText('00:03')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(getTimerButtonByTitle('继续专注'));
      await Promise.resolve();
    });

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });

    expect(screen.getByText('00:05')).toBeInTheDocument();
  });

  it('continues countdown timing after pause and resume', async () => {
    vi.setSystemTime(new Date('2026-03-22T11:00:00'));

    mountWithDb(createDb());
    await flushPromises();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /计时模式：正计时/ }));
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: '自定义倒计时' }));
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('自定义'));
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('输入你要专注的内容'), {
        target: { value: 'Resume Countdown' },
      });
      await Promise.resolve();
    });

    expect(getTimerButtonByTitle('开始专注')).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(getTimerButtonByTitle('开始专注'));
      await Promise.resolve();
    });

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });

    expect(screen.getByText('00:58')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(getTimerButtonByTitle('暂停计时'));
      await Promise.resolve();
    });

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });

    expect(screen.getByText('00:58')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(getTimerButtonByTitle('继续专注'));
      await Promise.resolve();
    });

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });

    expect(screen.getByText('00:56')).toBeInTheDocument();
  });

  it('does not retag a paused session when an external quick-start event fires', async () => {
    vi.setSystemTime(new Date('2026-03-22T12:00:00'));

    const taskA = {
      id: 'task-paused-a',
      title: 'Resume Task A',
      status: 'todo',
      startDate: '2026-03-22',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const taskB = {
      id: 'task-paused-b',
      title: 'Resume Task B',
      status: 'todo',
      startDate: '2026-03-23',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    mountWithDb(createDb({ tasks: [taskA] }));
    await flushPromises();

    await act(async () => {
      window.dispatchEvent(new CustomEvent('focus-timer-start-task', { detail: taskA }));
      await Promise.resolve();
    });

    expect(screen.getAllByText('Resume Task A').length).toBeGreaterThan(0);
    expect(screen.queryByText('Resume Task B')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(getTimerButtonByTitle('暂停计时'));
      await Promise.resolve();
    });

    await flushPromises();

    await act(async () => {
      window.dispatchEvent(new CustomEvent('focus-timer-start-task', { detail: taskB }));
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(getTimerButtonByTitle('继续专注'));
      await Promise.resolve();
    });

    expect(screen.getAllByText('Resume Task A').length).toBeGreaterThan(0);
    expect(screen.queryByText('Resume Task B')).not.toBeInTheDocument();
  });
});
