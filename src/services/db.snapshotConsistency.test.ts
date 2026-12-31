import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllData,
  DB_UPDATED_EVENT,
  DEFAULT_SETTINGS,
  getDB,
  normalizeRawDBShape,
  replaceAllData,
  updateDB,
} from './db';
import { readRawDbSnapshot, resetRawDbSnapshotForTests } from './dbSnapshot';
import { useFocusTargets } from '../pages/focus-timer/useFocusTargets';

describe('T03-05: snapshot invalidation before writes, 26-key normalization, and settings reset', () => {
  beforeEach(() => {
    resetRawDbSnapshotForTests();
    delete window.__lmRawDbSnapshotPromise;
    delete (window as Window & { __lmRawDbSnapshotError?: unknown }).__lmRawDbSnapshotError;
    (window as unknown as { electronAPI?: unknown }).electronAPI = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetRawDbSnapshotForTests();
    delete window.__lmRawDbSnapshotPromise;
    delete (window as Window & { __lmRawDbSnapshotError?: unknown }).__lmRawDbSnapshotError;
    delete (window as any).electronAPI;
  });

  it('invalidates cached raw snapshot BEFORE awaiting dbUpdate so concurrent reads do not see stale pre-write cache', async () => {
    const initialSnapshot = { tasks: [{ id: 'old-task' }], settings: DEFAULT_SETTINGS };
    const updatedSnapshot = { tasks: [{ id: 'new-task' }], settings: DEFAULT_SETTINGS };

    let resolveUpdate!: (value: any) => void;
    const pendingUpdate = new Promise((resolve) => {
      resolveUpdate = resolve;
    });

    const dbRead = vi.fn()
      .mockResolvedValueOnce(initialSnapshot)
      .mockResolvedValueOnce(updatedSnapshot);
    const dbUpdate = vi.fn(() => pendingUpdate);

    (window as any).electronAPI = { dbRead, dbUpdate };

    // 1. Prime cache
    expect((await readRawDbSnapshot())?.tasks).toEqual([{ id: 'old-task' }]);
    expect(dbRead).toHaveBeenCalledTimes(1);

    // 2. Start updateDB (not yet resolved)
    const updatePromise = updateDB('tasks', [{ id: 'new-task' }]);

    // 3. Concurrent read while dbUpdate is still awaiting must NOT reuse the pre-write cached promise
    const concurrentRead = await readRawDbSnapshot();
    expect(dbRead).toHaveBeenCalledTimes(2);
    expect(concurrentRead?.tasks).toEqual([{ id: 'new-task' }]);

    resolveUpdate(updatedSnapshot);
    await updatePromise;
  });

  it('invalidates cached raw snapshot BEFORE awaiting dbReplaceAll and dbClearAll', async () => {
    const initialSnapshot = { tasks: [{ id: 'old' }], settings: DEFAULT_SETTINGS };
    const replacedSnapshot = { tasks: [{ id: 'replaced' }], settings: DEFAULT_SETTINGS };
    const clearedSnapshot = { tasks: [], settings: undefined };

    let resolveReplace!: (value: any) => void;
    let resolveClear!: (value: any) => void;
    const dbRead = vi.fn()
      .mockResolvedValueOnce(initialSnapshot)
      .mockResolvedValueOnce(replacedSnapshot)
      .mockResolvedValueOnce(clearedSnapshot);
    const dbReplaceAll = vi.fn(() => new Promise((resolve) => { resolveReplace = resolve; }));
    const dbClearAll = vi.fn(() => new Promise((resolve) => { resolveClear = resolve; }));

    (window as any).electronAPI = { dbRead, dbReplaceAll, dbClearAll };

    await readRawDbSnapshot();
    expect(dbRead).toHaveBeenCalledTimes(1);

    const replacePromise = replaceAllData({ tasks: [{ id: 'replaced' }] as any });
    await readRawDbSnapshot();
    expect(dbRead).toHaveBeenCalledTimes(2);
    resolveReplace(replacedSnapshot);
    await replacePromise;

    const clearPromise = clearAllData({ keepSettings: false });
    await readRawDbSnapshot();
    expect(dbRead).toHaveBeenCalledTimes(3);
    resolveClear(clearedSnapshot);
    await clearPromise;
  });

  it('normalizeRawDBShape covers all 26 DBData keys including reflectionLetters and aiMemoryCards, and rejects array/invalid journals', () => {
    const normalized = normalizeRawDBShape({
      tasks: { bad: true } as any,
      journals: ['not-a-map'] as any,
      reflectionLetters: 'bad' as any,
      aiMemoryCards: null as any,
    });

    expect(normalized.tasks).toEqual([]);
    expect(normalized.journals).toEqual({});
    expect(normalized.reflectionLetters).toEqual([]);
    expect(normalized.aiMemoryCards).toEqual([]);
    expect(normalized.progressRecords).toEqual([]);
    expect(normalized.taskOccurrences).toEqual([]);
    expect(normalized.dietFavorites).toEqual([]);
    expect(normalized.aiChatSessions).toEqual([]);
    expect(normalized.aiChatMessages).toEqual([]);
    expect(normalized.aiActionProposals).toEqual([]);
    expect(normalized.aiActionExecutions).toEqual([]);
    expect(normalized.aiAssistantProfiles).toEqual([]);
    expect(normalized.aiExternalToolConfigs).toEqual([]);
    expect(normalized.settings).toBeDefined();

    const expectedKeys = [
      'tasks',
      'taskOccurrences',
      'habits',
      'habitRecords',
      'focusLogs',
      'progressRecords',
      'countdowns',
      'journals',
      'dailyStats',
      'courses',
      'courseExceptions',
      'semesters',
      'weeklyReviews',
      'sleepRecords',
      'dietRecords',
      'dietFavorites',
      'waterRecords',
      'reflectionLetters',
      'aiMemoryCards',
      'aiChatSessions',
      'aiChatMessages',
      'aiActionProposals',
      'aiActionExecutions',
      'aiAssistantProfiles',
      'aiExternalToolConfigs',
      'settings',
    ];
    for (const key of expectedKeys) {
      expect(Object.prototype.hasOwnProperty.call(normalized, key)).toBe(true);
    }
  });

  it('getDB fallback and clearAllData(keepSettings: false) include reflectionLetters, aiMemoryCards, progressRecords, and dispatch settings undefined', async () => {
    const db = await getDB();
    expect(db.reflectionLetters).toEqual([]);
    expect(db.aiMemoryCards).toEqual([]);
    expect(db.progressRecords).toEqual([]);

    const dispatched: Array<{ key: string; value: unknown }> = [];
    const listener = (event: Event) => {
      dispatched.push((event as CustomEvent).detail);
    };
    window.addEventListener(DB_UPDATED_EVENT, listener);
    try {
      const empty = await clearAllData({ keepSettings: false });
      expect(empty.reflectionLetters).toEqual([]);
      expect(empty.aiMemoryCards).toEqual([]);
      expect(empty.progressRecords).toEqual([]);
      expect(empty.settings).toBeUndefined();
      expect(dispatched).toContainEqual({ key: 'settings', value: undefined });
    } finally {
      window.removeEventListener(DB_UPDATED_EVENT, listener);
    }
  });

  it('useFocusTargets resets schedule settings back to defaults when DB_UPDATED_EVENT fires settings with undefined', async () => {
    // At 2026-12-25T02:00 local time, dayStartHour=4 treats today as 2026-12-24; dayStartHour=0 treats today as 2026-12-25.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 25, 2, 0, 0));
    try {
      (window as any).electronAPI = {
        dbRead: vi.fn(async () => ({
          tasks: [
            {
              id: 't-24',
              title: '昨天任务',
              status: 'todo',
              dateMode: 'single',
              startDate: '2026-12-24',
              planDate: '2026-12-24',
              isDailyPlan: false,
              timeSpent: 0,
              createdAt: '2026-12-24T10:00:00.000Z',
              updatedAt: '2026-12-24T10:00:00.000Z',
            },
            {
              id: 't-25',
              title: '今天任务',
              status: 'todo',
              dateMode: 'single',
              startDate: '2026-12-25',
              planDate: '2026-12-25',
              isDailyPlan: false,
              timeSpent: 0,
              createdAt: '2026-12-25T01:00:00.000Z',
              updatedAt: '2026-12-25T01:00:00.000Z',
            },
          ],
          taskOccurrences: [],
          habits: [],
          habitRecords: [],
          settings: {
            ...DEFAULT_SETTINGS,
            schedule: {
              ...DEFAULT_SETTINGS.schedule,
              dayStartHour: 4,
              startOfWeek: 0,
            },
          },
        })),
      };

      const { result } = renderHook(() =>
        useFocusTargets({
          selection: null,
          onSelectionChange: vi.fn(),
          onRequestStartSelection: vi.fn(),
          rejectExternalStartIfBusy: () => false,
          onOpenTaskDetail: vi.fn(),
        }),
      );

      await waitFor(() => {
        expect(result.current.state.dbLoaded).toBe(true);
      });
      expect(result.current.state.tasks.map((t) => t.id)).toEqual(['t-24']);

      act(() => {
        window.dispatchEvent(
          new CustomEvent(DB_UPDATED_EVENT, {
            detail: { key: 'settings', value: undefined },
          }),
        );
      });

      await waitFor(() => {
        expect(result.current.state.tasks.map((t) => t.id)).toEqual(['t-25']);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('Gate2-R2: getDB throws instead of falling back to mock data when Electron dbRead fails or returns invalid snapshot, and recovers on retry', async () => {
    const win = window as Window & { __lmRawDbSnapshotError?: unknown };
    const bootError = new Error('boot dbRead failed');
    win.__lmRawDbSnapshotError = bootError;
    window.__lmRawDbSnapshotPromise = Promise.resolve(undefined) as unknown as Promise<import('../types').DBData>;

    const dbRead = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ tasks: [{ id: 'real-task' }], settings: DEFAULT_SETTINGS });
    const dbUpdate = vi.fn();
    (window as any).electronAPI = { dbRead, dbUpdate };

    await expect(getDB()).rejects.toThrow('boot dbRead failed');
    expect(dbUpdate).not.toHaveBeenCalled();

    // Non-object / empty snapshot when electronAPI.dbRead exists must also reject instead of mock fallback
    await expect(getDB()).rejects.toThrow('Failed to load data');
    expect(dbUpdate).not.toHaveBeenCalled();

    // Subsequent retry succeeds once dbRead returns valid data
    resetRawDbSnapshotForTests();
    const recovered = await getDB();
    expect(recovered.tasks).toEqual([{ id: 'real-task' }]);
  });

  it('LM-005: updateDB and writeDB dispatch DB_UPDATED_EVENT for implicitly changed collections in returned snapshot', async () => {
    const seeded = {
      tasks: [{ id: 't-1' }],
      progressRecords: [{ id: 'p-1', taskId: 't-1' }],
      taskOccurrences: [{ id: 'o-1', seriesTaskId: 't-1' }],
      settings: DEFAULT_SETTINGS,
    };
    const dbRead = vi.fn().mockResolvedValue(seeded);
    const dbUpdate = vi.fn().mockResolvedValue({
      tasks: [],
      progressRecords: [],
      taskOccurrences: [],
      settings: DEFAULT_SETTINGS,
    });
    (window as any).electronAPI = { dbRead, dbUpdate };

    await getDB();

    const dispatched: Array<{ key: string; value: unknown }> = [];
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; value: unknown }>).detail;
      dispatched.push({ key: detail.key, value: detail.value });
    };
    window.addEventListener(DB_UPDATED_EVENT, listener);
    try {
      await updateDB('tasks', []);
    } finally {
      window.removeEventListener(DB_UPDATED_EVENT, listener);
    }

    expect(dispatched.map((item) => item.key)).toEqual(
      expect.arrayContaining(['tasks', 'progressRecords', 'taskOccurrences']),
    );
  });

  it('R4: tolerates synchronous throws and async rejections from dbGetGenerations during getDB and migration writes', async () => {
    const seeded = {
      tasks: [{ id: 't-gen-safe' }],
      settings: DEFAULT_SETTINGS,
    };
    const dbRead = vi.fn().mockResolvedValue(seeded);
    const dbGetGenerations = vi.fn()
      .mockImplementationOnce(() => {
        throw new Error('sync ipc bridge error');
      })
      .mockRejectedValueOnce(new Error('async ipc bridge error'));
    const dbUpdate = vi.fn().mockResolvedValue(seeded);
    (window as any).electronAPI = { dbRead, dbGetGenerations, dbUpdate };

    const loaded = await getDB();
    expect(loaded.tasks).toEqual([{ id: 't-gen-safe' }]);

    resetRawDbSnapshotForTests();
    const loadedAfterAsyncReject = await getDB();
    expect(loadedAfterAsyncReject.tasks).toEqual([{ id: 't-gen-safe' }]);
  });
});
