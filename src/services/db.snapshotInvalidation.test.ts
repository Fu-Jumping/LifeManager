import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDB, updateDB } from './db';
import { DB_UPDATED_EVENT } from './dbEvents';
import { resetRawDbSnapshotForTests } from './dbSnapshot';

const buildSnapshot = (showSplashScreen: boolean) => ({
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
  settings: {
    general: { username: 'User', theme: 'emerald' },
    interface: {
      showSplashScreen,
      buttonSfxEnabled: true,
      closeAction: 'ask',
    },
  },
});

describe('db snapshot invalidation after writes', () => {
  beforeEach(() => {
    resetRawDbSnapshotForTests();
    delete window.__lmRawDbSnapshotPromise;
    (window as typeof window & { electronAPI?: unknown }).electronAPI = undefined;
  });

  it('re-reads settings after updateDB instead of reusing the startup snapshot', async () => {
    const newSnapshot = buildSnapshot(true);
    const dbRead = vi.fn()
      .mockResolvedValueOnce(buildSnapshot(false))
      .mockResolvedValue(newSnapshot);
    const dbUpdate = vi.fn(async () => newSnapshot);

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead,
      dbUpdate,
    };

    const beforeSave = await getDB();
    expect(beforeSave.settings?.interface.showSplashScreen).toBe(false);

    await updateDB('settings', newSnapshot.settings);

    const afterSave = await getDB();
    expect(afterSave.settings?.interface.showSplashScreen).toBe(true);
    expect(dbRead).toHaveBeenCalledTimes(2);
    expect(dbUpdate).toHaveBeenCalledTimes(1);
  });

  it('invalidates the cached snapshot when another renderer broadcasts a db update', async () => {
    const newSnapshot = buildSnapshot(true);
    const dbRead = vi.fn()
      .mockResolvedValueOnce(buildSnapshot(false))
      .mockResolvedValue(newSnapshot);
    const dbUpdate = vi.fn(async () => newSnapshot);

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead,
      dbUpdate,
    };

    const beforeSave = await getDB();
    expect(beforeSave.settings?.interface.showSplashScreen).toBe(false);

    window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
      detail: {
        key: 'settings',
        value: newSnapshot.settings,
      },
    }));

    const afterBroadcast = await getDB();
    expect(afterBroadcast.settings?.interface.showSplashScreen).toBe(true);
    expect(dbRead).toHaveBeenCalledTimes(2);
  });
});
