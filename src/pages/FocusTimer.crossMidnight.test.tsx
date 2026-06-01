import { act, fireEvent, render, screen, within } from '@testing-library/react';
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

describe('FocusTimer cross-midnight behavior', () => {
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

  it('switches the sidebar task list to the new date after midnight', async () => {
    vi.setSystemTime(new Date('2026-03-19T23:59:58'));

    const db: any = {
      tasks: [
        {
          id: 't-today',
          title: 'Task Before Midnight',
          status: 'todo',
          startDate: '2026-03-19',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 't-next',
          title: 'Task After Midnight',
          status: 'todo',
          startDate: '2026-03-20',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
    };

    (window as any).__test_db__ = db;
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };

    renderFocusTimer();

    await act(async () => {
      await Promise.resolve();
    });

    const goalCard = screen.getByTestId('focus-goal-card');
    expect(within(goalCard).getByText('Task Before Midnight')).toBeInTheDocument();
    expect(within(goalCard).queryByText('Task After Midnight')).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(3000);
      await Promise.resolve();
    });

    expect(within(goalCard).getByText('Task After Midnight')).toBeInTheDocument();
    expect(within(goalCard).queryByText('Task Before Midnight')).not.toBeInTheDocument();
  }, 10000);

  it('saves two focus logs when a running session crosses midnight', async () => {
    vi.setSystemTime(new Date('2026-03-19T23:50:00'));

    const task = {
      id: 't-focus',
      title: 'Midnight Task',
      status: 'todo',
      startDate: '2026-03-19',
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
    };

    (window as any).__test_db__ = db;
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };

    renderFocusTimer();

    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      window.dispatchEvent(new CustomEvent('focus-timer-start-task', { detail: task }));
      await Promise.resolve();
    });

    expect(screen.getAllByText('Midnight Task').length).toBeGreaterThan(0);

    await act(async () => {
      vi.advanceTimersByTime(20 * 60 * 1000);
      await Promise.resolve();
    });

    const stopButton = within(screen.getByLabelText('专注控制')).getByTitle('结束专注');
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

    expect(db.focusLogs.map((log: any) => [log.date, log.duration])).toEqual([
      ['2026-03-19', 10],
      ['2026-03-20', 10],
    ]);
  }, 10000);
});
