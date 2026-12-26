import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, Task } from '../types';
import { getDB } from './db';
import {
  invalidateRawDbSnapshot,
  readRawDbSnapshot,
  resetRawDbSnapshotForTests,
} from './dbSnapshot';
import { resolveTasksForDateRange } from './recurringTasks';

const buildCleanMinimalDb = (): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  reflectionLetters: [],
  aiMemoryCards: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  settings: {
    general: { username: '测试用户', theme: 'emerald' },
    companion: {
      useCustomName: false,
      tone: 'gentle',
      nameUsage: 'balanced',
      lateNightCare: true,
      focusCare: true,
    },
    schedule: {
      startHour: 8,
      endHour: 22,
      startOfWeek: 1,
      dayStartHour: 0,
      timeFormat: '24h',
      dateFormat: 'YYYY-MM-DD',
      dateSeparator: '-',
    },
    focus: {
      defaultDuration: 25,
      allowManualEntry: true,
      pomodoro: {
        enabled: true,
        rounds: 4,
        shortBreakMinutes: 5,
        longBreakMinutes: 15,
        sets: 1,
        autoStartNext: false,
      },
      sounds: { enabled: true, volume: 50 },
      display: {
        clockMode: 'timer',
        clockHourCycle: '24h',
        showClockSeconds: false,
        fontFamily: 'system',
        timeSize: 'normal',
      },
    },
    notifications: {
      dailySummary: { enabled: false, time: '21:00' },
      focusReminder: { enabled: false, interval: 60 },
    },
    interface: { showSplashScreen: true, closeAction: 'tray' },
    diet: { dailyWaterGoal: 2000 },
    dailySummary: {
      sections: {
        sleep: true,
        focus: true,
        diet: true,
        journal: true,
        tasks: true,
        projectProgress: true,
        habits: true,
        tomorrowTasks: true,
      },
    },
    ai: {
      providerPreset: 'openai',
      enableStreaming: true,
      allowWellnessWrites: true,
    },
  },
});

describe('Batch 2F AUD-126 (renderer-side): dbSnapshot TTL release, getDB generation cache & recurring range clamp', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-10T12:00:00.000Z'));
    resetRawDbSnapshotForTests();
  });

  afterEach(() => {
    resetRawDbSnapshotForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('dbSnapshot coalesces concurrent reads within TTL and releases snapshot reference after TTL expires', async () => {
    const dbRead = vi.fn().mockResolvedValue({ tasks: [] });
    (window as unknown as { electronAPI: Partial<typeof window.electronAPI> }).electronAPI = {
      dbRead,
    };

    const [a, b] = await Promise.all([readRawDbSnapshot(), readRawDbSnapshot()]);
    expect(a).toEqual({ tasks: [] });
    expect(b).toEqual({ tasks: [] });
    expect(dbRead).toHaveBeenCalledTimes(1);

    // Within 2000ms coalescing TTL: still shares cached snapshot.
    vi.advanceTimersByTime(500);
    await readRawDbSnapshot();
    expect(dbRead).toHaveBeenCalledTimes(1);

    // After TTL expires (> 2000ms): reference is released, next read fetches fresh.
    vi.advanceTimersByTime(2000);
    await readRawDbSnapshot();
    expect(dbRead).toHaveBeenCalledTimes(2);

    // Explicit invalidation clears active TTL immediately.
    invalidateRawDbSnapshot();
    await readRawDbSnapshot();
    expect(dbRead).toHaveBeenCalledTimes(3);
  });

  it('getDB skips redundant full migration scans on repeated reads at clean mainDBGeneration and re-checks when generation advances', async () => {
    let generation = 10;
    const cleanDb = buildCleanMinimalDb();
    const dbRead = vi.fn().mockImplementation(async () => structuredClone(cleanDb));
    const dbGetGenerations = vi.fn().mockImplementation(async () => ({
      mainDBGeneration: generation,
      collectionGenerations: {},
    }));
    const dbUpdate = vi.fn();

    (window as unknown as { electronAPI: Partial<typeof window.electronAPI> }).electronAPI = {
      dbRead,
      dbGetGenerations,
      dbUpdate,
    };

    const first = await getDB();
    expect(first.tasks).toEqual([]);
    expect(dbUpdate).not.toHaveBeenCalled();

    // Advance past dbSnapshot 2s TTL so getDB performs a fresh dbRead at the same generation.
    vi.advanceTimersByTime(2500);
    const second = await getDB();
    expect(second.tasks).toEqual([]);
    expect(dbGetGenerations).toHaveBeenCalledTimes(2);
    expect(dbUpdate).not.toHaveBeenCalled();

    // Bump mainDBGeneration -> if snapshot now contains a legacy migration case, getDB re-validates.
    generation = 11;
    cleanDb.tasks = [
      {
        id: 'legacy-progress-1',
        title: '旧进度任务',
        status: 'todo',
        dateMode: 'progress',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-05-10T08:00:00.000Z',
        updatedAt: '2026-05-10T08:00:00.000Z',
      },
    ];
    vi.advanceTimersByTime(2500);
    const third = await getDB();
    expect(third.tasks).toHaveLength(1);
    expect(dbGetGenerations).toHaveBeenCalledTimes(3);
  });

  it('resolveTasksForDateRange clamps extreme multi-decade spans and respects task startDate/endDate bounds', () => {
    const recurringTask: Task = {
      id: 'rec-bounded',
      title: 'Bounded Weekly Task',
      status: 'todo',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      endDate: '2026-05-15',
      recurringRule: {
        frequency: 'daily',
        interval: 1,
      },
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };

    const startMs = Date.now();
    const resolved = resolveTasksForDateRange(
      { tasks: [recurringTask], taskOccurrences: [], settings: buildCleanMinimalDb().settings },
      { startDate: '2026-05-01', endDate: '2099-12-31' },
    );
    const elapsedMs = Date.now() - startMs;

    expect(resolved).toHaveLength(15);
    expect(resolved[0]?.planDate).toBe('2026-05-01');
    expect(resolved[14]?.planDate).toBe('2026-05-15');
    expect(elapsedMs).toBeLessThan(1000);
  });
});
