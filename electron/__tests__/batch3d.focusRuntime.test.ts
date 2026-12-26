// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, FocusLog } from '../../src/types';
import {
  createMainProcessFocusSessionCommands,
  validateFocusLogMutateRequest,
} from '../focusSessionCommandAdapter';
import {
  createFocusSessionRuntime,
  createStoreBackedRecoveryDraftStore,
  type FocusSessionRecoveryDraft,
} from '../focusSessionRuntime';

const ANCHOR_DATE = '2026-12-02';
const ANCHOR_START_TIME = '2026-12-02T09:00:00';
const ANCHOR_NOW_ISO = '2026-12-02T09:00:00.000Z';

const createDbData = (): DBData => ({
  tasks: [],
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
  waterRecords: [],
  settings: {
    general: {},
    schedule: { dayStartHour: 0, startOfWeek: 1 },
    focus: {},
    notifications: {},
    interface: {},
    diet: {},
  } as unknown as DBData['settings'],
});

const { dbMock, mutateMainDBMock } = vi.hoisted(() => {
  const db: { data: DBData; write: () => Promise<void> } = {
    data: {
      tasks: [],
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
      waterRecords: [],
      settings: undefined as never,
    },
    write: vi.fn(async () => {}),
  };
  const mutateMainDB = vi.fn(async <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ): Promise<T> => {
    const draft = JSON.parse(JSON.stringify(db.data)) as DBData;
    const { result } = mutator(draft);
    db.data = draft;
    await db.write();
    return result;
  });
  return { dbMock: db, mutateMainDBMock: mutateMainDB };
});

vi.mock('../db', () => ({
  getMainDB: vi.fn(() => dbMock),
  mutateMainDB: mutateMainDBMock,
  enqueueMainDBWrite: vi.fn(<T>(task: () => Promise<T>) => task()),
  broadcastDBUpdated: vi.fn(),
}));

describe('Batch 3D M4: Electron Focus Command Adapter & Runtime regressions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(ANCHOR_START_TIME));
    dbMock.data = createDbData();
    (dbMock.write as ReturnType<typeof vi.fn>).mockClear();
    mutateMainDBMock.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('AUD-252: strict integer duration & calendar date validation + replaceFocusSession sanitization', () => {
    it.each([
      {
        label: 'decimal duration',
        payload: { date: ANCHOR_DATE, startTime: '09:00', endTime: '09:12', duration: 12.5, tag: '学习' },
      },
      {
        label: 'zero duration',
        payload: { date: ANCHOR_DATE, startTime: '09:00', endTime: '09:00', duration: 0, tag: '学习' },
      },
      {
        label: 'negative duration',
        payload: { date: ANCHOR_DATE, startTime: '09:00', endTime: '09:10', duration: -10, tag: '学习' },
      },
      {
        label: 'invalid calendar date',
        payload: { date: '2026-02-30', startTime: '09:00', endTime: '09:30', duration: 30, tag: '学习' },
      },
      {
        label: 'whitespace-only date',
        payload: { date: '   ', startTime: '09:00', endTime: '09:30', duration: 30, tag: '学习' },
      },
    ])('rejects invalid focus log payload ($label)', ({ payload }) => {
      expect(() =>
        validateFocusLogMutateRequest({
          action: 'add',
          log: payload,
        }),
      ).toThrow();
    });

    it('sanitizes replaced focus logs via sanitizePersistedFocusLogs (duration <= 1439 & startTime !== endTime)', async () => {
      const existingLog: FocusLog = {
        id: 'focus-orig',
        date: ANCHOR_DATE,
        startTime: '08:00',
        endTime: '09:00',
        duration: 60,
        tag: '原记录',
        createdAt: ANCHOR_NOW_ISO,
        updatedAt: ANCHOR_NOW_ISO,
      };
      dbMock.data.focusLogs = [existingLog];

      let idSeq = 0;
      const cmds = createMainProcessFocusSessionCommands({
        createId: () => `gen-${++idSeq}`,
        now: () => ANCHOR_NOW_ISO,
        getDayStartHour: () => 0,
      });

      const outcome = await cmds.replaceFocusSession(
        'focus-orig',
        {
          date: ANCHOR_DATE,
          startTime: '00:00',
          endTime: '00:00',
          duration: 1500,
          tag: '跨天替换',
          createdAt: ANCHOR_NOW_ISO,
          updatedAt: ANCHOR_NOW_ISO,
        },
        { dateKind: 'logical' },
      );

      expect(outcome.changed).toBe(true);
      const activeLogs = (dbMock.data.focusLogs ?? []).filter((item) => !item.deletedAt);
      expect(activeLogs.length).toBeGreaterThan(0);
      for (const persisted of activeLogs) {
        expect(persisted.duration).toBeGreaterThanOrEqual(1);
        expect(persisted.duration).toBeLessThanOrEqual(1439);
        expect(persisted.startTime).not.toBe(persisted.endTime);
      }
    });
  });

  describe('AUD-266: unified stopInternal & clean paused/idle rollback on flushForShutdown failure', () => {
    it('rolls back cleanly to paused with cleared tick tracking and paused recovery draft when deferred === false', async () => {
      const storeMap = new Map<string, FocusSessionRecoveryDraft>();
      const recoveryDraftStore = createStoreBackedRecoveryDraftStore({
        get: (key) => storeMap.get(key),
        set: (key, val) => {
          storeMap.set(key, val as FocusSessionRecoveryDraft);
        },
        delete: (key) => {
          storeMap.delete(key);
        },
      });

      let monoMs = 1_000;
      let shouldFailPersist = true;
      const addFocusSession = vi.fn(async () => {
        if (shouldFailPersist) {
          throw new Error('sqlite busy');
        }
      });

      const runtime = createFocusSessionRuntime({
        addFocusSession,
        onPersistFailed: vi.fn(() => false),
        recoveryDraftStore,
        now: () => Date.now(),
        monotonicNow: () => monoMs,
        setInterval: global.setInterval,
        clearInterval: global.clearInterval,
      });

      await runtime.start({
        mode: 'stopwatch',
        customMinutes: 25,
        initialTimeSeconds: 0,
        selection: { type: 'custom', label: '关机保护' },
        soundsEnabled: false,
      });

      monoMs += 65_000;
      vi.advanceTimersByTime(65_000);

      const flushResult = await runtime.flushForShutdown();
      expect(flushResult.persisted).toBe(false);
      expect(flushResult.deferred).toBe(false);

      const pausedSnap = runtime.getSnapshot();
      expect(pausedSnap.status).toBe('paused');
      expect(pausedSnap.isActive).toBe(false);
      expect(pausedSnap.statusLabel).toBe('暂停中');
      expect(pausedSnap.lastEvent).toBe('paused');
      expect(pausedSnap.elapsedMs).toBe(65_000);

      const savedDraft = runtime.getRecoveryDraft();
      expect(savedDraft).not.toBeNull();
      expect(savedDraft?.status).toBe('paused');
      expect(savedDraft?.hasActiveSession).toBe(true);
      expect(savedDraft?.segments).toHaveLength(1);

      // Resuming after a paused gap should continue cleanly from 65s without absorbing the paused gap
      shouldFailPersist = false;
      monoMs += 180_000;
      vi.advanceTimersByTime(180_000);
      const resumed = runtime.resume();
      expect(resumed.status).toBe('running');
      expect(resumed.elapsedMs).toBe(65_000);

      runtime.dispose();
    });

    it('resets runtime to idle and clears recovery draft when persist fails and deferred === true', async () => {
      const storeMap = new Map<string, FocusSessionRecoveryDraft>();
      const recoveryDraftStore = createStoreBackedRecoveryDraftStore({
        get: (key) => storeMap.get(key),
        set: (key, val) => {
          storeMap.set(key, val as FocusSessionRecoveryDraft);
        },
        delete: (key) => {
          storeMap.delete(key);
        },
      });

      let monoMs = 5_000;
      const runtime = createFocusSessionRuntime({
        addFocusSession: vi.fn(async () => {
          throw new Error('sqlite unavailable');
        }),
        onPersistFailed: vi.fn(() => true),
        recoveryDraftStore,
        now: () => Date.now(),
        monotonicNow: () => monoMs,
        setInterval: global.setInterval,
        clearInterval: global.clearInterval,
      });

      await runtime.start({
        mode: 'stopwatch',
        customMinutes: 25,
        initialTimeSeconds: 0,
        selection: { type: 'custom', label: '延迟落盘' },
        soundsEnabled: false,
      });

      monoMs += 62_000;
      vi.advanceTimersByTime(62_000);

      const flushResult = await runtime.flushForShutdown();
      expect(flushResult.persisted).toBe(false);
      expect(flushResult.deferred).toBe(true);

      const idleSnap = runtime.getSnapshot();
      expect(idleSnap.status).toBe('idle');
      expect(idleSnap.hasStarted).toBe(false);
      expect(idleSnap.isActive).toBe(false);
      expect(idleSnap.lastStopSaved).toBe(false);
      expect(runtime.getRecoveryDraft()).toBeNull();

      runtime.dispose();
    });
  });
});
