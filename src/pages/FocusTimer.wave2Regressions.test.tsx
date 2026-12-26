import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import FocusTimer from './FocusTimer';
import { DB_UPDATED_EVENT } from '../services/db';
import type { Task } from '../types';

const updateUserSettingsMock = vi.fn();

vi.mock('../commands/settings', () => ({
  updateUserSettings: (...args: unknown[]) => updateUserSettingsMock(...args),
}));

vi.mock('../components/SupplementaryFocusModal', () => ({
  default: () => null,
}));

vi.mock('../components/FocusRecordDetailModal', () => ({
  default: () => null,
}));

vi.mock('../components/ProgressTaskInfoModal', () => ({
  default: () => null,
}));

vi.mock('../components/TaskInfoModal', () => ({
  default: ({ open, task, onEdit }: { open: boolean; task: Task | null; onEdit?: (t: Task) => void }) =>
    open && task ? (
      <div data-testid="mock-task-info-modal">
        <span>{task.title}</span>
        <span>{task.id}</span>
        <button type="button" onClick={() => onEdit?.(task)}>
          去编辑
        </button>
      </div>
    ) : null,
}));

vi.mock('../components/TaskEditModal', () => ({
  default: ({ visible, task }: { visible: boolean; task: Task | null }) =>
    visible && task ? (
      <div data-testid="mock-task-edit-modal">
        <span>{task.title}</span>
      </div>
    ) : null,
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: () => null,
}));

vi.mock('../components/media/LocalMediaThumbnail', () => ({
  default: () => null,
}));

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

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as {
    ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void };
  }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('FocusTimer Wave 2 regressions (FOC-3 & FOC-15)', () => {
  const today = dayjs().format('YYYY-MM-DD');

  beforeEach(() => {
    localStorage.clear();
    updateUserSettingsMock.mockReset();

    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => void 0);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => void 0);

    const db = {
      tasks: [
        {
          id: 'rec-task-1',
          title: '每日复盘',
          status: 'todo',
          isDailyPlan: true,
          dateMode: 'recurring',
          startDate: today,
          recurringRule: { frequency: 'daily', interval: 1 },
          createdAt: '2026-04-01T08:00:00.000Z',
          updatedAt: '2026-04-01T08:00:00.000Z',
        },
      ],
      taskOccurrences: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      settings: {
        focus: {
          defaultDuration: 25,
          allowManualEntry: true,
          sounds: { enabled: true, volume: 50 },
          pomodoro: {
            enabled: true,
            rounds: 4,
            shortBreakMinutes: 5,
            longBreakMinutes: 15,
            sets: 1,
            autoStartNext: false,
          },
        },
      },
    };

    window.electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (db as Record<string, unknown>)[key] = value;
        return db;
      }),
      focusFloatingGetDisplaySettings: vi.fn(async () => ({
        layoutPreset: 'compact',
        showTargetName: true,
        width: 220,
        height: 96,
      })),
      focusFloatingSubscribeDisplaySettings: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('FOC-3: keeps TaskInfoModal and TaskEditModal open for recurring task occurrences and closes them if the base task is deleted', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    const row = await screen.findByTestId('focus-target-task');
    expect(row).toHaveTextContent('每日复盘');

    fireEvent.click(within(row).getByTitle('查看详情'));

    const infoModal = await screen.findByTestId('mock-task-info-modal');
    expect(infoModal).toHaveTextContent('每日复盘');
    expect(infoModal).toHaveTextContent(`rec-task-1:${today}`);

    // Clicking edit transitions cleanly to TaskEditModal without self-closing
    fireEvent.click(within(infoModal).getByRole('button', { name: '去编辑' }));
    const editModal = await screen.findByTestId('mock-task-edit-modal');
    expect(editModal).toHaveTextContent('每日复盘');

    // Deleting the underlying base task still closes the modal
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'tasks',
          value: [
            {
              id: 'rec-task-1',
              title: '每日复盘',
              status: 'todo',
              dateMode: 'recurring',
              deletedAt: '2026-04-02T08:00:00.000Z',
            },
          ],
        },
      }));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('mock-task-edit-modal')).not.toBeInTheDocument();
    });
  });

  it('FOC-15: prevents intermediate DB_UPDATED_EVENT from reverting optimistic pomodoro stepper clicks or dropping subsequent steps', async () => {
    localStorage.setItem('focusTimerLastMode', 'pomodoro');

    const pendingResolvers: Array<(value: { settings: Record<string, unknown> }) => void> = [];
    updateUserSettingsMock.mockImplementation(
      () => new Promise((resolve) => {
        pendingResolvers.push(resolve);
      }),
    );

    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    // Open timer parameter popover in pomodoro mode
    fireEvent.click(await screen.findByTestId('focus-dock-timer'));
    const pop = await screen.findByTestId('focus-timer-pop');
    const incRoundsBtn = within(pop).getByLabelText('增加一轮');
    const incBreakBtn = within(pop).getByLabelText('增加一分钟休息');

    // Rapidly click rounds + twice (4 -> 5 -> 6) and break + once (5 -> 6)
    fireEvent.click(incRoundsBtn);
    fireEvent.click(incRoundsBtn);
    fireEvent.click(incBreakBtn);

    expect(updateUserSettingsMock).toHaveBeenNthCalledWith(1, { focus: { pomodoro: { rounds: 5 } } });
    expect(updateUserSettingsMock).toHaveBeenNthCalledWith(2, { focus: { pomodoro: { rounds: 6 } } });
    expect(updateUserSettingsMock).toHaveBeenNthCalledWith(3, { focus: { pomodoro: { shortBreakMinutes: 6 } } });
    expect(screen.getByTestId('focus-dock-timer')).toHaveTextContent('25m · 6 轮');

    // Intermediate DB_UPDATED_EVENT from click #1 arrives (rounds=5, shortBreakMinutes=5) while clicks #2/#3 are still in flight
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'settings',
          value: {
            focus: {
              defaultDuration: 25,
              pomodoro: {
                enabled: true,
                rounds: 5,
                shortBreakMinutes: 5,
                longBreakMinutes: 15,
                sets: 1,
                autoStartNext: false,
              },
            },
          },
        },
      }));
    });

    // Must NOT revert to 5 rounds or 5m break!
    expect(screen.getByTestId('focus-dock-timer')).toHaveTextContent('25m · 6 轮');
    expect(within(pop).getByText('6m')).toBeInTheDocument();

    // A 4th rapid click must increment from 6 -> 7, NOT from stale 5 -> 6
    fireEvent.click(incRoundsBtn);
    expect(updateUserSettingsMock).toHaveBeenNthCalledWith(4, { focus: { pomodoro: { rounds: 7 } } });
    expect(screen.getByTestId('focus-dock-timer')).toHaveTextContent('25m · 7 轮');

    // Resolve all in-flight updates cleanly
    await act(async () => {
      pendingResolvers[0]?.({ settings: { focus: { defaultDuration: 25, pomodoro: { enabled: true, rounds: 5, shortBreakMinutes: 5, longBreakMinutes: 15, sets: 1, autoStartNext: false } } } });
      pendingResolvers[1]?.({ settings: { focus: { defaultDuration: 25, pomodoro: { enabled: true, rounds: 6, shortBreakMinutes: 5, longBreakMinutes: 15, sets: 1, autoStartNext: false } } } });
      pendingResolvers[2]?.({ settings: { focus: { defaultDuration: 25, pomodoro: { enabled: true, rounds: 6, shortBreakMinutes: 6, longBreakMinutes: 15, sets: 1, autoStartNext: false } } } });
      pendingResolvers[3]?.({ settings: { focus: { defaultDuration: 25, pomodoro: { enabled: true, rounds: 7, shortBreakMinutes: 6, longBreakMinutes: 15, sets: 1, autoStartNext: false } } } });
      await Promise.resolve();
    });

    expect(screen.getByTestId('focus-dock-timer')).toHaveTextContent('25m · 7 轮');
  });

  it('T08-07: forwards pomodoro.enabled=false from settings to FocusCanvas and FocusTimerParamFields', async () => {
    localStorage.setItem('focusTimerLastMode', 'pomodoro');

    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    await screen.findByTestId('focus-target-task');

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'settings',
          value: {
            focus: {
              defaultDuration: 25,
              pomodoro: {
                enabled: false,
                rounds: 4,
                shortBreakMinutes: 5,
                longBreakMinutes: 15,
                sets: 1,
                autoStartNext: false,
              },
            },
          },
        },
      }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('focus-task-pill')).toHaveTextContent('单轮倒计时');
    });
    expect(screen.getByTestId('focus-task-pill')).not.toHaveTextContent('第 1/4 轮');
    expect(screen.getByTestId('focus-dock-timer')).toHaveTextContent('25m');
    expect(screen.getByTestId('focus-dock-timer')).not.toHaveTextContent('4 轮');

    fireEvent.click(screen.getByTestId('focus-dock-timer'));
    const pop = await screen.findByTestId('focus-timer-pop');
    expect(within(pop).queryByLabelText('增加一轮')).not.toBeInTheDocument();
    expect(within(pop).queryByLabelText('增加一分钟休息')).not.toBeInTheDocument();
  });

  it('AUD-049: warns user when runtime emits paused snapshot with pendingClockJumpGapMs', async () => {
    let subscriber: ((snapshot: Record<string, unknown>) => void) | null = null;
    (window.electronAPI as unknown as Record<string, unknown>).focusSessionSubscribe = vi.fn(
      (cb: (snapshot: Record<string, unknown>) => void) => {
        subscriber = cb;
        return () => {
          subscriber = null;
        };
      },
    );
    (window.electronAPI as unknown as Record<string, unknown>).focusSessionGetSnapshot = vi.fn(
      async () => ({
        status: 'idle',
        isActive: false,
        elapsedMs: 0,
        seq: 1,
      }),
    );

    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    await waitFor(() => expect(subscriber).not.toBeNull());

    act(() => {
      subscriber?.({
        status: 'paused',
        isActive: false,
        elapsedMs: 60_000,
        pendingClockJumpGapMs: 180_000,
        seq: 2,
      });
    });

    expect(
      await screen.findByText('检测到系统时间向前跳变或长时间休眠，已为你自动暂停计时，确认后可继续。'),
    ).toBeInTheDocument();
  });
});
