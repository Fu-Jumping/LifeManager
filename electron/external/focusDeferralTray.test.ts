import { describe, expect, it, vi } from 'vitest';
import { createFocusCommands } from '../../src/commands/focus';
import type { AppRepository } from '../../src/repositories/appRepository';
import type { DBData, FocusLog, ProgressRecord, Task } from '../../src/types';
import { createFocusSessionRuntime } from '../focusSessionRuntime';
import { normalizeStoredDBSnapshot } from '../db';
import { createFocusDeferralTray } from './focusDeferralTray';

const createInMemoryAppRepos = (initial: DBData) => {
  let state = normalizeStoredDBSnapshot(initial);

  const appRepo: AppRepository = {
    readSnapshot: async () => structuredClone(state),
    readCollection: async (key) => structuredClone(state[key]),
    writeCollection: async (key, value) => {
      state = normalizeStoredDBSnapshot({ ...state, [key]: structuredClone(value) });
      return structuredClone(state);
    },
    replaceSnapshot: async (patch) => {
      state = normalizeStoredDBSnapshot({ ...state, ...structuredClone(patch) });
      return structuredClone(state);
    },
    updateCollection: async (key, updater) => {
      const nextVal = updater(structuredClone(state[key]), structuredClone(state));
      state = normalizeStoredDBSnapshot({ ...state, [key]: nextVal });
      return structuredClone(state);
    },
  };

  return {
    getState: () => state,
    appRepo,
    focusRepo: {
      writeAll: async (logs: FocusLog[]) => {
        await appRepo.writeCollection('focusLogs', logs);
        return logs;
      },
    },
    taskRepo: {
      writeAll: async (tasks: Task[]) => {
        await appRepo.writeCollection('tasks', tasks);
        return tasks;
      },
    },
    progressRepo: {
      writeAll: async (records: ProgressRecord[]) => {
        await appRepo.writeCollection('progressRecords', records);
        return records;
      },
    },
    habitRepo: {
      writeHabitRecords: async (records: DBData['habitRecords']) => {
        await appRepo.writeCollection('habitRecords', records);
        return records;
      },
    },
  };
};

describe('external focusDeferralTray', () => {
  it('buffers focus completion payloads in FIFO order and flushes cleanly', async () => {
    const persistedOrder: string[] = [];
    const onChange = vi.fn();

    const tray = createFocusDeferralTray({
      persistFocusSession: async (log) => {
        persistedOrder.push(`${log.date}:${log.duration}`);
      },
      now: () => '2026-12-18T12:00:00.000Z',
      onChange,
    });

    expect(tray.getPendingCount()).toBe(0);

    tray.enqueueFocusCompletion(
      {
        taskId: 't1',
        date: '2026-12-18',
        startTime: '11:00',
        endTime: '11:25',
        duration: 25,
        tag: '学习',
      },
      '第一段番茄专注 25 分钟',
    );
    tray.enqueueFocusCompletion(
      {
        taskId: 't1',
        date: '2026-12-18',
        startTime: '11:30',
        endTime: '11:45',
        duration: 15,
        tag: '学习',
      },
      '第二段专注 15 分钟',
    );

    expect(tray.getPendingCount()).toBe(2);
    expect(persistedOrder).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(2);

    const flushResult = await tray.flushPendingFocusCompletions();
    expect(flushResult.flushedCount).toBe(2);
    expect(flushResult.failedCount).toBe(0);
    expect(tray.getPendingCount()).toBe(0);
    expect(persistedOrder).toEqual(['2026-12-18:25', '2026-12-18:15']);
  });

  it('defers focus completion while write lease is active without stopping timer, then updates dailyStats and task.timeSpent on flush', async () => {
    const repos = createInMemoryAppRepos(
      normalizeStoredDBSnapshot({
        tasks: [
          {
            id: 'task-focus-1',
            title: '完成架构设计',
            status: 'todo',
            quadrant: 'q1',
            dateMode: 'single',
            planDate: '2026-12-18',
            startDate: '2026-12-18',
            isDailyPlan: false,
            timeSpent: 10,
            createdAt: '2026-12-18T08:00:00.000Z',
            updatedAt: '2026-12-18T08:00:00.000Z',
          },
        ],
      }),
    );

    const focusCommands = createFocusCommands({
      appRepo: repos.appRepo,
      focusRepo: repos.focusRepo,
      taskRepo: repos.taskRepo,
      progressRepo: repos.progressRepo,
      habitRepo: repos.habitRepo,
      now: () => '2026-12-18T12:30:00.000Z',
    });

    const tray = createFocusDeferralTray({
      persistFocusSession: focusCommands.addFocusSession,
      now: () => '2026-12-18T12:30:00.000Z',
    });

    let leaseActive = true;
    let fakeNowMs = Date.parse('2026-12-18T12:00:00.000Z');

    const runtime = createFocusSessionRuntime({
      now: () => fakeNowMs,
      addFocusSession: async (log) => {
        if (leaseActive) {
          tray.enqueueFocusCompletion(log, `专注 ${log.duration} 分钟待入库`);
          return;
        }
        await focusCommands.addFocusSession(log);
      },
    });

    await runtime.start({
      mode: 'custom',
      customMinutes: 25,
      initialTimeSeconds: 25 * 60,
      soundsEnabled: false,
      selection: {
        type: 'task',
        taskId: 'task-focus-1',
        label: '完成架构设计',
      },
    });

    expect(runtime.getSnapshot().status).toBe('running');

    // Advance 25 minutes and complete while lease is still active
    fakeNowMs += 25 * 60 * 1000;
    const completedSnapshot = await runtime.stop({ save: true, completed: true });
    expect(completedSnapshot.status).toBe('completed');

    // Buffered in Pending Tray; DB not mutated during lease
    expect(tray.getPendingCount()).toBe(1);
    expect(repos.getState().focusLogs).toHaveLength(0);
    expect(repos.getState().tasks[0]?.timeSpent).toBe(10);

    // Release lease and flush tray
    leaseActive = false;
    const flushed = await tray.flushPendingFocusCompletions();
    expect(flushed.flushedCount).toBe(1);
    expect(tray.getPendingCount()).toBe(0);

    const finalState = repos.getState();
    expect(finalState.focusLogs).toHaveLength(1);
    expect(finalState.focusLogs[0]?.duration).toBe(25);
    expect(finalState.dailyStats).toEqual([{ date: '2026-12-18', focusDuration: 25 }]);
    expect(finalState.tasks[0]?.timeSpent).toBe(35);

    runtime.dispose();
  });

  it('retains failed items in the tray when persistence throws partway through flush', async () => {
    let calls = 0;
    const tray = createFocusDeferralTray({
      persistFocusSession: async () => {
        calls += 1;
        if (calls === 2) {
          throw new Error('临时写入故障');
        }
      },
    });

    tray.enqueueFocusCompletion({
      date: '2026-12-18',
      startTime: '09:00',
      endTime: '09:10',
      duration: 10,
      tag: '学习',
    });
    tray.enqueueFocusCompletion({
      date: '2026-12-18',
      startTime: '09:15',
      endTime: '09:30',
      duration: 15,
      tag: '学习',
    });

    const result = await tray.flushPendingFocusCompletions();
    expect(result.flushedCount).toBe(1);
    expect(result.failedCount).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(tray.getPendingCount()).toBe(1);
    expect(tray.getPendingItems()[0]?.focusLog.duration).toBe(15);
  });
});
