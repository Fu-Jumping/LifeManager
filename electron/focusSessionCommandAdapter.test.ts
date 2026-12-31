// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../src/types';

const writeMock = vi.fn(async () => {});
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
  settings: undefined as never,
});

const dbMock: { data: DBData; write: typeof writeMock } = {
  data: createDbData(),
  write: writeMock,
};

const broadcastDBUpdatedMock = vi.fn();
const enqueueMainDBWriteMock = vi.fn(<T>(task: () => Promise<T>) => task());
const mutateMainDBMock = vi.fn(async <T>(
  mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
): Promise<T> => {
  const draft = JSON.parse(JSON.stringify(dbMock.data ?? {})) as DBData;
  const { changedKeys, result } = mutator(draft);
  dbMock.data = draft;
  await dbMock.write();
  for (const key of new Set(changedKeys)) {
    broadcastDBUpdatedMock(null, key, dbMock.data[key]);
  }
  return result;
});

vi.mock('./db', () => ({
  getMainDB: vi.fn(() => dbMock),
  mutateMainDB: mutateMainDBMock,
  enqueueMainDBWrite: enqueueMainDBWriteMock,
  broadcastDBUpdated: broadcastDBUpdatedMock,
}));

describe('focus session command adapter', () => {
  beforeEach(() => {
    dbMock.data = createDbData();
    writeMock.mockClear();
    mutateMainDBMock.mockClear();
    enqueueMainDBWriteMock.mockClear();
    broadcastDBUpdatedMock.mockClear();
  });

  it('persists focus sessions through mutateMainDB, returns FocusStopMutationReceipt, keeps derived stats aligned, and broadcasts db:updated', async () => {
    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    const commands = createMainProcessFocusSessionCommands({
      createId: () => 'focus-1',
      now: () => '2026-06-05T09:30:00.000Z',
    });

    const receipt = await commands.addFocusSession({
      date: '2026-06-05',
      startTime: '09:00',
      endTime: '09:01',
      duration: 1,
      tag: '写计划',
    });

    expect(receipt).toEqual({
      createdFocusLogIds: ['focus-1'],
      persistedDurationMinutes: 1,
      previousTasks: [],
      createdProgressIds: [],
      previousProgressRecords: [],
      createdHabitIds: [],
      previousHabitRecords: [],
    });

    expect(dbMock.data.focusLogs).toEqual([
      expect.objectContaining({
        id: 'focus-1',
        date: '2026-06-05',
        startTime: '09:00',
        endTime: '09:01',
        duration: 1,
        tag: '写计划',
        createdAt: '2026-06-05T09:30:00.000Z',
        updatedAt: '2026-06-05T09:30:00.000Z',
        deletedAt: null,
      }),
    ]);
    expect(dbMock.data.dailyStats).toEqual([
      { date: '2026-06-05', focusDuration: 1 },
    ]);
    expect(mutateMainDBMock).toHaveBeenCalled();
    expect(writeMock).toHaveBeenCalled();
    expect(broadcastDBUpdatedMock).toHaveBeenCalledWith(null, 'focusLogs', dbMock.data.focusLogs);
    expect(broadcastDBUpdatedMock).toHaveBeenCalledWith(null, 'dailyStats', dbMock.data.dailyStats);
  });

  it('falls back to enqueueMainDBWrite + broadcastDBUpdated when mutateMainDB reports uninitialized internal db', async () => {
    mutateMainDBMock.mockRejectedValueOnce(new Error('Database has not been initialized'));

    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    const commands = createMainProcessFocusSessionCommands({
      createId: () => 'focus-2',
      now: () => '2026-06-05T10:30:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-06-05',
      startTime: '10:00',
      endTime: '10:05',
      duration: 5,
      tag: '复盘',
    });

    expect(enqueueMainDBWriteMock).toHaveBeenCalledTimes(1);
    expect(writeMock).toHaveBeenCalledTimes(1);
    expect(broadcastDBUpdatedMock).toHaveBeenCalledWith(null, 'focusLogs', dbMock.data.focusLogs);
    expect(broadcastDBUpdatedMock).toHaveBeenCalledWith(null, 'dailyStats', dbMock.data.dailyStats);
  });

  it('passes configured dayStartHour from settings into focus command dependencies', async () => {
    dbMock.data.settings = {
      schedule: {
        startHour: 7,
        endHour: 23,
        startOfWeek: 1,
        dayStartHour: 4,
        timeFormat: '24h',
        dateFormat: 'YYYY-MM-DD',
        dateSeparator: '-',
      },
    } as never;

    vi.resetModules();
    const createFocusCommandsSpy = vi.fn((_deps: unknown) => ({
      addFocusSession: vi.fn(async () => {}),
      replaceFocusSession: vi.fn(async () => {}),
      deleteFocusSession: vi.fn(async () => {}),
      restoreFocusSessions: vi.fn(async () => {}),
    }));
    vi.doMock('../src/commands/focus', () => ({
      createFocusCommands: createFocusCommandsSpy,
    }));

    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    createMainProcessFocusSessionCommands();

    const depsArg = createFocusCommandsSpy.mock.calls[0]?.[0] as unknown as {
      getDayStartHour?: () => number;
    };
    expect(depsArg?.getDayStartHour?.()).toBe(4);
    vi.doUnmock('../src/commands/focus');
  });

  it('persists late-night focus sessions under the logical day defined by dayStartHour', async () => {
    vi.resetModules();
    dbMock.data = {
      ...createDbData(),
      settings: {
        schedule: {
          startHour: 7,
          endHour: 23,
          startOfWeek: 1,
          dayStartHour: 4,
          timeFormat: '24h',
          dateFormat: 'YYYY-MM-DD',
          dateSeparator: '-',
        },
      } as never,
    };

    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    const commands = createMainProcessFocusSessionCommands({
      createId: () => 'focus-night',
      now: () => '2026-06-05T02:00:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-06-05',
      startTime: '01:30',
      endTime: '02:00',
      duration: 30,
      tag: '夜读',
    });

    expect(dbMock.data.focusLogs).toEqual([
      expect.objectContaining({
        id: 'focus-night',
        date: '2026-06-04',
        startTime: '01:30',
        endTime: '02:00',
        duration: 30,
      }),
    ]);
    expect(dbMock.data.dailyStats).toEqual([
      { date: '2026-06-04', focusDuration: 30 },
    ]);
  });

  it('defers focus persistence into the deferral callback while an external write lease is active and flushes cleanly once unlocked', async () => {
    vi.resetModules();
    let leaseActive = true;
    const deferredLogs: Array<Record<string, unknown>> = [];

    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    const deferredCommands = createMainProcessFocusSessionCommands({
      createId: () => 'focus-deferred-1',
      now: () => '2026-12-18T11:30:00.000Z',
      deferFocusPersistence: () => leaseActive,
      onDeferFocusSession: async (log) => {
        deferredLogs.push(log as unknown as Record<string, unknown>);
      },
    });
    const directCommands = createMainProcessFocusSessionCommands({
      createId: () => 'focus-deferred-1',
      now: () => '2026-12-18T11:30:00.000Z',
    });

    await deferredCommands.addFocusSession({
      date: '2026-12-18',
      startTime: '11:00',
      endTime: '11:25',
      duration: 25,
      tag: '深度工作',
    });

    expect(deferredLogs).toHaveLength(1);
    expect(deferredLogs[0]).toEqual(expect.objectContaining({
      date: '2026-12-18',
      duration: 25,
      tag: '深度工作',
    }));
    expect(mutateMainDBMock).not.toHaveBeenCalled();
    expect(dbMock.data.focusLogs).toEqual([]);

    // 租约解锁后：既可由 FocusDeferralTray 冲刷直接入库，后续新专注也走正常入库分支
    leaseActive = false;
    await directCommands.addFocusSession(deferredLogs[0] as never);
    expect(dbMock.data.focusLogs).toHaveLength(1);
    expect(dbMock.data.dailyStats).toEqual([
      { date: '2026-12-18', focusDuration: 25 },
    ]);
    expect(broadcastDBUpdatedMock).toHaveBeenCalledWith(null, 'focusLogs', dbMock.data.focusLogs);
    expect(broadcastDBUpdatedMock).toHaveBeenCalledWith(null, 'dailyStats', dbMock.data.dailyStats);

    await deferredCommands.addFocusSession({
      date: '2026-12-18',
      startTime: '14:00',
      endTime: '14:15',
      duration: 15,
      tag: '复盘',
    });
    expect(dbMock.data.focusLogs).toHaveLength(2);
    expect(dbMock.data.dailyStats).toEqual([
      { date: '2026-12-18', focusDuration: 40 },
    ]);
  });

  it('splits multi-segment cross-day pause sessions with shared sessionId and conserved minutes (FOC-04)', async () => {
    vi.resetModules();
    let seq = 0;
    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    const commands = createMainProcessFocusSessionCommands({
      createId: () => `focus-seg-${++seq}`,
      now: () => '2026-04-11T09:20:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-04-10',
      startTime: '23:45',
      endTime: '09:20',
      duration: 30,
      tag: '跨天任务',
      segments: [
        {
          startMs: new Date('2026-04-10T23:45:00').getTime(),
          endMs: new Date('2026-04-10T23:55:00').getTime(),
        },
        {
          startMs: new Date('2026-04-11T09:00:00').getTime(),
          endMs: new Date('2026-04-11T09:20:00').getTime(),
        },
      ],
    });

    expect(dbMock.data.focusLogs).toHaveLength(2);
    expect(dbMock.data.focusLogs[0]?.sessionId).toBeTruthy();
    expect(dbMock.data.focusLogs[0]?.sessionId).toBe(dbMock.data.focusLogs[1]?.sessionId);
    expect(dbMock.data.focusLogs).toEqual([
      expect.objectContaining({ date: '2026-04-10', startTime: '23:45', endTime: '23:55', duration: 10 }),
      expect.objectContaining({ date: '2026-04-11', startTime: '09:00', endTime: '09:20', duration: 20 }),
    ]);
    expect(dbMock.data.dailyStats).toEqual([
      { date: '2026-04-10', focusDuration: 10 },
      { date: '2026-04-11', focusDuration: 20 },
    ]);
    expect(mutateMainDBMock).toHaveBeenCalledTimes(1);
  });

  it('splits a single segment spanning >= 24h across logical day boundaries while conserving minutes (FOC-04)', async () => {
    vi.resetModules();
    let seq = 0;
    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    const commands = createMainProcessFocusSessionCommands({
      createId: () => `focus-24h-${++seq}`,
      now: () => '2026-04-11T11:20:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-04-10',
      startTime: '10:00',
      endTime: '11:20',
      duration: 1520,
      tag: '长跑实验',
      segments: [
        {
          startMs: new Date('2026-04-10T10:00:00').getTime(),
          endMs: new Date('2026-04-11T11:20:00').getTime(),
        },
      ],
    });

    expect(dbMock.data.focusLogs).toHaveLength(2);
    expect(dbMock.data.focusLogs[0]?.sessionId).toBe(dbMock.data.focusLogs[1]?.sessionId);
    expect(dbMock.data.focusLogs).toEqual([
      expect.objectContaining({ date: '2026-04-10', startTime: '10:00', endTime: '00:00', duration: 840 }),
      expect.objectContaining({ date: '2026-04-11', startTime: '00:00', endTime: '11:20', duration: 680 }),
    ]);
  });

  it('CALFOC-5: never persists startTime === endTime after >=60s pause + same-minute stop or at 23:59 boundary', async () => {
    vi.resetModules();
    let seq = 0;
    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    const { resolveFocusFormTimeRange, findFocusLogConflicts } = await import('../src/utils/focusLogForm');
    const commands = createMainProcessFocusSessionCommands({
      createId: () => `focus-cal5-pause-${++seq}`,
      now: () => '2026-04-10T10:12:50.000Z',
    });

    await commands.addFocusSession({
      date: '2026-04-10',
      startTime: '10:00',
      endTime: '10:12',
      duration: 10,
      tag: '暂停同分钟收尾',
      segments: [
        {
          startMs: new Date('2026-04-10T10:00:00').getTime(),
          endMs: new Date('2026-04-10T10:10:00').getTime(),
        },
        {
          startMs: new Date('2026-04-10T10:12:05').getTime(),
          endMs: new Date('2026-04-10T10:12:50').getTime(),
        },
      ],
    });

    expect(dbMock.data.focusLogs).toHaveLength(2);
    expect(dbMock.data.focusLogs.reduce((sum, item) => sum + item.duration, 0)).toBe(10);
    for (const log of dbMock.data.focusLogs) {
      expect(log.startTime).not.toBe(log.endTime);
      expect(log.duration).toBeGreaterThanOrEqual(1);
      expect(log.duration).toBeLessThanOrEqual(1439);
      const resolved = resolveFocusFormTimeRange({
        date: log.date,
        startTime: log.startTime,
        endTime: log.endTime,
        allowCrossMidnight: log.endTime < log.startTime,
        dayStartHour: 0,
        dateKind: 'logical',
      });
      expect(resolved.ok).toBe(true);
      if (resolved.ok) {
        expect(log.duration).toBeLessThanOrEqual(resolved.durationMinutes);
      }
    }
    expect(dbMock.data.focusLogs[1]).toEqual(
      expect.objectContaining({ date: '2026-04-10', startTime: '10:12', endTime: '10:13', duration: 1 }),
    );
    // Adjusted second slice participates in conflict detection
    const conflicts = findFocusLogConflicts(
      { date: '2026-04-10', startTime: '10:12', endTime: '10:20', duration: 8, tag: '重叠检查' },
      dbMock.data.focusLogs,
      { dayStartHour: 0, draftDateKind: 'logical' },
    );
    expect(conflicts.map((item) => item.id)).toContain(dbMock.data.focusLogs[1]?.id);

    // Same-minute slice at 23:59 stays within the same logical day (23:59-00:00)
    dbMock.data = createDbData();
    await commands.addFocusSession({
      date: '2026-04-10',
      startTime: '23:45',
      endTime: '23:59',
      duration: 10,
      tag: '午夜前收尾',
      segments: [
        {
          startMs: new Date('2026-04-10T23:45:00').getTime(),
          endMs: new Date('2026-04-10T23:55:00').getTime(),
        },
        {
          startMs: new Date('2026-04-10T23:59:10').getTime(),
          endMs: new Date('2026-04-10T23:59:50').getTime(),
        },
      ],
    });
    expect(dbMock.data.focusLogs).toEqual([
      expect.objectContaining({ date: '2026-04-10', startTime: '23:45', endTime: '23:55', duration: 9 }),
      expect.objectContaining({ date: '2026-04-10', startTime: '23:59', endTime: '00:00', duration: 1 }),
    ]);
  });

  it('CALFOC-5: splits >=48h continuous sessions without duration=1440 or 00:00-00:00 slices under dayStartHour=0 and dayStartHour=4', async () => {
    vi.resetModules();
    let seq = 0;
    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    const { isFocusLogCrossMidnight, resolveFocusFormTimeRange } = await import('../src/utils/focusLogForm');
    const commands = createMainProcessFocusSessionCommands({
      createId: () => `focus-50h-${++seq}`,
      now: () => '2026-04-12T12:00:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-04-10',
      startTime: '10:00',
      endTime: '12:00',
      duration: 3000,
      tag: '50小时马拉松',
      segments: [
        {
          startMs: new Date('2026-04-10T10:00:00').getTime(),
          endMs: new Date('2026-04-12T12:00:00').getTime(),
        },
      ],
    });

    expect(dbMock.data.focusLogs).toHaveLength(4);
    expect(dbMock.data.focusLogs.reduce((sum, item) => sum + item.duration, 0)).toBe(3000);
    expect(dbMock.data.focusLogs).toEqual([
      expect.objectContaining({ date: '2026-04-10', startTime: '10:00', endTime: '00:00', duration: 840 }),
      expect.objectContaining({ date: '2026-04-11', startTime: '00:00', endTime: '12:00', duration: 720 }),
      expect.objectContaining({ date: '2026-04-11', startTime: '12:00', endTime: '00:00', duration: 720 }),
      expect.objectContaining({ date: '2026-04-12', startTime: '00:00', endTime: '12:00', duration: 720 }),
    ]);
    for (const log of dbMock.data.focusLogs) {
      expect(log.startTime).not.toBe(log.endTime);
      expect(log.duration).toBeLessThanOrEqual(1439);
      const resolved = resolveFocusFormTimeRange({
        date: log.date,
        startTime: log.startTime,
        endTime: log.endTime,
        allowCrossMidnight: isFocusLogCrossMidnight(log.startTime, log.endTime, 0),
        dayStartHour: 0,
        dateKind: 'logical',
      });
      expect(resolved.ok).toBe(true);
    }
    expect(dbMock.data.dailyStats).toEqual([
      { date: '2026-04-10', focusDuration: 840 },
      { date: '2026-04-11', focusDuration: 1440 },
      { date: '2026-04-12', focusDuration: 720 },
    ]);

    // Also verify with dayStartHour=4
    dbMock.data = {
      ...createDbData(),
      settings: { schedule: { dayStartHour: 4 } } as never,
    };
    await commands.addFocusSession({
      date: '2026-04-10',
      startTime: '10:00',
      endTime: '12:00',
      duration: 3000,
      tag: '50小时逻辑日',
      segments: [
        {
          startMs: new Date('2026-04-10T10:00:00').getTime(),
          endMs: new Date('2026-04-12T12:00:00').getTime(),
        },
      ],
    });
    expect(dbMock.data.focusLogs).toEqual([
      expect.objectContaining({ date: '2026-04-10', startTime: '10:00', endTime: '04:00', duration: 1080 }),
      expect.objectContaining({ date: '2026-04-11', startTime: '04:00', endTime: '16:00', duration: 720 }),
      expect.objectContaining({ date: '2026-04-11', startTime: '16:00', endTime: '04:00', duration: 720 }),
      expect.objectContaining({ date: '2026-04-12', startTime: '04:00', endTime: '12:00', duration: 480 }),
    ]);
    for (const log of dbMock.data.focusLogs) {
      expect(log.startTime).not.toBe(log.endTime);
      expect(log.duration).toBeLessThanOrEqual(1439);
      const resolved = resolveFocusFormTimeRange({
        date: log.date,
        startTime: log.startTime,
        endTime: log.endTime,
        allowCrossMidnight: isFocusLogCrossMidnight(log.startTime, log.endTime, 4),
        dayStartHour: 4,
        dateKind: 'logical',
      });
      expect(resolved.ok).toBe(true);
    }
  });

  it('T08-01: executes atomic add/replace/delete/restore via executeFocusLogMutate across focusLogs, dailyStats, tasks, progressRecords, and habitRecords', async () => {
    vi.resetModules();
    let seq = 0;
    dbMock.data = {
      ...createDbData(),
      tasks: [
        {
          id: 'task-day-1',
          title: '英语阅读',
          status: 'todo',
          priority: 'medium',
          dateMode: 'progress',
          startDate: '2026-06-05',
          timeSpent: 0,
          progressConfig: { unit: '天', totalCount: 10, currentCount: 0, mode: 'count' },
        } as never,
      ],
      habits: [
        {
          id: 'habit-time-1',
          name: '冥想练习',
          type: 'time',
          goal: 20,
          unit: '分钟',
          frequency: 'daily',
          createdAt: '2026-06-01T00:00:00.000Z',
        } as never,
      ],
    };

    const { executeFocusLogMutate, validateFocusLogMutateRequest } = await import('./focusSessionCommandAdapter');
    const opts = {
      createId: () => `mut-${++seq}`,
      now: () => '2026-06-05T12:00:00.000Z',
    };

    // 1. Add focus log linked to day-progress task
    const addRes = await executeFocusLogMutate(
      {
        action: 'add',
        log: {
          date: '2026-06-05',
          startTime: '10:00',
          endTime: '10:30',
          duration: 30,
          tag: '英语阅读',
          taskId: 'task-day-1',
        },
        options: { dateKind: 'logical' },
      },
      opts,
    );
    expect(addRes).toEqual({ action: 'add', ok: true });
    expect(dbMock.data.focusLogs).toHaveLength(1);
    const addedId = dbMock.data.focusLogs[0]!.id;
    expect(dbMock.data.dailyStats).toEqual([{ date: '2026-06-05', focusDuration: 30 }]);
    expect(dbMock.data.tasks[0]?.timeSpent).toBe(30);
    expect(dbMock.data.tasks[0]?.progressConfig?.currentCount).toBe(1);
    expect(dbMock.data.progressRecords).toHaveLength(1);

    // 2. Replace focus log to link a timed habit instead and change duration
    const replaceRes = await executeFocusLogMutate(
      {
        action: 'replace',
        recordId: addedId,
        log: {
          date: '2026-06-05',
          startTime: '11:00',
          endTime: '11:25',
          duration: 25,
          tag: '冥想练习',
          habitId: 'habit-time-1',
        },
      },
      opts,
    );
    expect(replaceRes).toEqual({ action: 'replace', ok: true, changed: true });
    expect(dbMock.data.dailyStats).toEqual([{ date: '2026-06-05', focusDuration: 25 }]);
    expect(dbMock.data.tasks[0]?.timeSpent).toBe(0);
    expect(dbMock.data.tasks[0]?.progressConfig?.currentCount).toBe(0);
    expect(dbMock.data.habitRecords).toEqual([
      expect.objectContaining({
        habitId: 'habit-time-1',
        date: '2026-06-05',
        value: 25,
        completed: true,
        deletedAt: null,
      }),
    ]);

    // 3. Delete focus log atomically rolls back dailyStats and habitRecords
    const deleteRes = await executeFocusLogMutate(
      { action: 'delete', recordId: addedId },
      opts,
    );
    expect(deleteRes).toEqual({ action: 'delete', ok: true });
    expect(dbMock.data.focusLogs[0]?.deletedAt).toBeTruthy();
    expect(dbMock.data.dailyStats).toEqual([]);
    expect(dbMock.data.habitRecords[0]?.deletedAt).toBeTruthy();

    // 4. Restore focus log atomically restores dailyStats and habitRecords
    const restoreRes = await executeFocusLogMutate(
      { action: 'restore', logs: [dbMock.data.focusLogs[0]!] },
      opts,
    );
    expect(restoreRes).toEqual({ action: 'restore', ok: true });
    expect(dbMock.data.focusLogs[0]?.deletedAt).toBeNull();
    expect(dbMock.data.dailyStats).toEqual([{ date: '2026-06-05', focusDuration: 25 }]);
    expect(dbMock.data.habitRecords[0]).toMatchObject({
      value: 25,
      completed: true,
      deletedAt: null,
    });

    // Validation rejects malformed requests
    expect(() => validateFocusLogMutateRequest({ action: 'unknown' })).toThrow();
    expect(() => validateFocusLogMutateRequest({ action: 'delete', recordId: '' })).toThrow();
    expect(() => validateFocusLogMutateRequest({ action: 'add', log: { date: '' } })).toThrow();
  });

  it('T08-03: preserves sibling cross-midnight slice per guardrail §7.3 #7 on single-slice or moved-date replace without duplicate IDs', async () => {
    vi.resetModules();
    let seq = 0;
    dbMock.data = {
      ...createDbData(),
      focusLogs: [
        {
          id: 'cross-1',
          sessionId: 'sess-cross',
          date: '2026-06-05',
          startTime: '23:30',
          endTime: '00:00',
          duration: 30,
          tag: '跨夜专注',
        },
        {
          id: 'cross-2',
          sessionId: 'sess-cross',
          date: '2026-06-06',
          startTime: '00:00',
          endTime: '00:30',
          duration: 30,
          tag: '跨夜专注',
        },
      ],
    };

    const { executeFocusLogMutate } = await import('./focusSessionCommandAdapter');
    const opts = {
      createId: () => `moved-${++seq}`,
      now: () => '2026-06-07T01:00:00.000Z',
    };

    // Moving cross-1 to 2026-06-07 23:30-00:30 creates 2026-06-07 + 2026-06-08 without deleting cross-2 on 2026-06-06
    const res = await executeFocusLogMutate(
      {
        action: 'replace',
        recordId: 'cross-1',
        log: {
          sessionId: 'sess-cross',
          date: '2026-06-07',
          startTime: '23:30',
          endTime: '00:30',
          duration: 60,
          tag: '改期跨夜',
        },
        options: { dateKind: 'logical' },
      },
      opts,
    );

    expect(res).toEqual({ action: 'replace', ok: true, changed: true });
    expect(dbMock.data.focusLogs).toHaveLength(3);
    expect(new Set(dbMock.data.focusLogs.map((item) => item.id)).size).toBe(3);
    expect(dbMock.data.focusLogs.find((item) => item.id === 'cross-2')?.deletedAt).toBeUndefined();
    expect(dbMock.data.dailyStats).toEqual([
      { date: '2026-06-06', focusDuration: 30 },
      { date: '2026-06-07', focusDuration: 30 },
      { date: '2026-06-08', focusDuration: 30 },
    ]);
  });

  it('AUD-048: rejects out-of-range duration, invalid dates/times, oversized segment spans, and invalid delete scope in validateFocusLogMutateRequest', async () => {
    vi.resetModules();
    const { validateFocusLogMutateRequest } = await import('./focusSessionCommandAdapter');
    const { MAX_FOCUS_SESSION_DURATION_MINUTES, splitFocusSpanAcrossMidnight } = await import(
      '../src/utils/focusLogSplit'
    );

    expect(() =>
      validateFocusLogMutateRequest({
        action: 'add',
        log: {
          date: '2026-06-05',
          startTime: '09:00',
          endTime: '10:00',
          duration: MAX_FOCUS_SESSION_DURATION_MINUTES + 1,
          tag: '超限专注',
        },
      }),
    ).toThrow();

    expect(() =>
      validateFocusLogMutateRequest({
        action: 'add',
        log: {
          date: '2026-02-30',
          startTime: '09:00',
          endTime: '10:00',
          duration: 60,
          tag: '非法日期',
        },
      }),
    ).toThrow();

    expect(() =>
      validateFocusLogMutateRequest({
        action: 'add',
        log: {
          date: '2026-06-05',
          startTime: '25:00',
          endTime: '26:00',
          duration: 30,
          tag: '非法时间',
        },
      }),
    ).toThrow();

    expect(() =>
      validateFocusLogMutateRequest({
        action: 'add',
        log: {
          date: '2026-06-05',
          startTime: '09:00',
          endTime: '10:00',
          duration: 60,
          tag: '超长段',
          segments: [
            {
              startMs: Date.parse('2026-06-01T00:00:00.000Z'),
              endMs: Date.parse('2026-06-15T00:00:00.000Z'),
            },
          ],
        },
      }),
    ).toThrow();

    expect(() =>
      validateFocusLogMutateRequest({
        action: 'delete',
        recordId: 'log-1',
        scope: 'invalid-scope' as any,
      }),
    ).toThrow();

    const cappedSlices = splitFocusSpanAcrossMidnight({
      date: '2026-06-01',
      startTime: '00:00',
      endTime: '23:59',
      duration: 999_999,
      tag: '极限拆分',
    }, {
      startAtMs: Date.parse('2026-06-01T00:00:00.000Z'),
      endAtMs: Date.parse('2026-08-20T00:00:00.000Z'),
    });
    expect(cappedSlices.length).toBeLessThanOrEqual(64);
    const totalMinutes = cappedSlices.reduce((sum, item) => sum + item.duration, 0);
    expect(totalMinutes).toBeLessThanOrEqual(MAX_FOCUS_SESSION_DURATION_MINUTES);
  });

  it('AUD-062: deletes only the targeted slice on scope="single" and deletes the whole session on scope="session"', async () => {
    vi.resetModules();
    dbMock.data = {
      ...createDbData(),
      focusLogs: [
        {
          id: 'cross-1',
          sessionId: 'sess-del',
          date: '2026-06-05',
          startTime: '23:30',
          endTime: '00:00',
          duration: 30,
          tag: '跨夜专注',
        },
        {
          id: 'cross-2',
          sessionId: 'sess-del',
          date: '2026-06-06',
          startTime: '00:00',
          endTime: '00:30',
          duration: 30,
          tag: '跨夜专注',
        },
      ],
      dailyStats: [
        { date: '2026-06-05', focusDuration: 30 },
        { date: '2026-06-06', focusDuration: 30 },
      ],
    };

    const { executeFocusLogMutate } = await import('./focusSessionCommandAdapter');
    const opts = {
      now: () => '2026-06-07T02:00:00.000Z',
    };

    await executeFocusLogMutate(
      { action: 'delete', recordId: 'cross-1', scope: 'single' },
      opts,
    );
    expect(dbMock.data.focusLogs.find((item) => item.id === 'cross-1')?.deletedAt).toBeTruthy();
    expect(dbMock.data.focusLogs.find((item) => item.id === 'cross-2')?.deletedAt).toBeUndefined();
    expect(dbMock.data.dailyStats).toEqual([
      { date: '2026-06-06', focusDuration: 30 },
    ]);

    // 整次删除会将剩余关联段一并软删除并清零对应统计
    await executeFocusLogMutate(
      { action: 'delete', recordId: 'cross-2', scope: 'session' },
      opts,
    );
    expect(dbMock.data.focusLogs.every((item) => Boolean(item.deletedAt))).toBe(true);
    expect(dbMock.data.dailyStats).toEqual([]);
  });

  it('LM-014: aggregates >64 segments by logical day without dropping later days or inflating pause gaps', async () => {
    dbMock.data = {
      ...createDbData(),
      settings: { schedule: { dayStartHour: 4 } } as DBData['settings'],
    };
    const segments: Array<{ startMs: number; endMs: number }> = [];
    // Day 1 (2026-06-05 logical): 80 short 1-minute segments separated by pauses (total 80 min active)
    const day1Base = new Date(2026, 5, 5, 8, 0, 0).getTime();
    for (let i = 0; i < 80; i += 1) {
      const startMs = day1Base + i * 3 * 60_000;
      segments.push({ startMs, endMs: startMs + 60_000 });
    }
    // Day 2 (2026-06-06 logical): 20 segments totaling 20 min active
    const day2Base = new Date(2026, 5, 6, 8, 0, 0).getTime();
    for (let i = 0; i < 20; i += 1) {
      const startMs = day2Base + i * 3 * 60_000;
      segments.push({ startMs, endMs: startMs + 60_000 });
    }
    // Day 3 (2026-06-07 logical): 1 active 20-min segment with huge pause before it
    const day3Start = new Date(2026, 5, 7, 10, 0, 0).getTime();
    segments.push({ startMs: day3Start, endMs: day3Start + 20 * 60_000 });

    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    let idSeq = 0;
    const commands = createMainProcessFocusSessionCommands({
      createId: () => `seg-${++idSeq}`,
      now: () => '2026-06-08T00:00:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-06-05',
      startTime: '08:00',
      endTime: '10:20',
      duration: 120,
      tag: '超多段测试',
      segments,
    });

    const byDate = new Map<string, number>();
    for (const log of dbMock.data.focusLogs) {
      byDate.set(log.date, (byDate.get(log.date) ?? 0) + log.duration);
    }
    expect(byDate.get('2026-06-05')).toBe(80);
    expect(byDate.get('2026-06-06')).toBe(20);
    expect(byDate.get('2026-06-07')).toBe(20);
    expect(dbMock.data.focusLogs.reduce((sum, item) => sum + item.duration, 0)).toBe(120);
  });

  it('LM-066 & LM-067: advances date when subdividing >1439min focus log and rejects invalid tag/content payloads', async () => {
    dbMock.data = {
      ...createDbData(),
      settings: { schedule: { dayStartHour: 0 } } as DBData['settings'],
    };
    const { createMainProcessFocusSessionCommands, validateFocusLogMutateRequest } = await import('./focusSessionCommandAdapter');
    let idSeq = 0;
    const commands = createMainProcessFocusSessionCommands({
      createId: () => `sub-${++idSeq}`,
      now: () => '2026-12-28T00:00:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-12-26',
      startTime: '00:00',
      endTime: '00:01',
      duration: 2880,
      tag: '超长无分段测试',
    });

    const dates = [...new Set(dbMock.data.focusLogs.map((item) => item.date))].sort();
    expect(dates).toEqual(['2026-12-26', '2026-12-27']);
    const dayTotals = new Map<string, number>();
    for (const log of dbMock.data.focusLogs) {
      dayTotals.set(log.date, (dayTotals.get(log.date) ?? 0) + log.duration);
    }
    expect(dayTotals.get('2026-12-26')).toBe(1440);
    expect(dayTotals.get('2026-12-27')).toBe(1440);

    expect(() => validateFocusLogMutateRequest({
      action: 'add',
      log: { date: '2026-12-26', startTime: '09:00', endTime: '09:30', duration: 30, tag: '   ' },
    })).toThrow(/不能为空/);
    expect(() => validateFocusLogMutateRequest({
      action: 'add',
      log: { date: '2026-12-26', startTime: '09:00', endTime: '09:30', duration: 30, tag: 'a'.repeat(201) },
    })).toThrow(/200/);
    expect(() => validateFocusLogMutateRequest({
      action: 'add',
      log: { date: '2026-12-26', startTime: '09:00', endTime: '09:30', duration: 30, tag: '合法', content: 123 as any },
    })).toThrow(/笔记内容/);
    expect(() => validateFocusLogMutateRequest({
      action: 'add',
      log: { date: '2026-12-26', startTime: '09:00', endTime: '09:30', duration: 30, tag: '合法', taskId: 123 as any },
    })).toThrow(/任务 ID/);
    expect(() => validateFocusLogMutateRequest({
      action: 'add',
      log: { date: '2026-12-26', startTime: '09:00', endTime: '09:30', duration: 30, tag: '合法', habitId: {} as any },
    })).toThrow(/习惯 ID/);
    expect(() => validateFocusLogMutateRequest({
      action: 'add',
      log: { date: '2026-12-26', startTime: '09:00', endTime: '09:30', duration: 30, tag: '合法', sessionId: [] as any },
    })).toThrow(/会话 ID/);
    expect(() => validateFocusLogMutateRequest({
      action: 'add',
      log: { date: '2026-12-26', startTime: '09:00', endTime: '09:30', duration: 30, tag: '合法', isConcurrent: 'true' as any },
    })).toThrow(/并发标记/);
  });

  it('TM-07: preserves exact startAtMs/endAtMs on single continuous session across dayStartHour and DST fall-back', async () => {
    dbMock.data = {
      ...createDbData(),
      settings: { schedule: { dayStartHour: 4 } } as DBData['settings'],
    };
    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    let idSeq = 0;
    const commands = createMainProcessFocusSessionCommands({
      createId: () => `ms-${++idSeq}`,
      now: () => '2026-12-28T05:00:00.000Z',
    });

    // 03:59:55 -> 04:01:10（实际前日 5 秒、当日 70 秒，共 1 分钟）应归属新逻辑日 2026-12-27
    const startMs = new Date(2026, 11, 27, 3, 59, 55).getTime();
    const endMs = new Date(2026, 11, 27, 4, 1, 10).getTime();
    await commands.addFocusSession({
      date: '2026-12-27',
      startTime: '03:59',
      endTime: '04:01',
      duration: 1,
      tag: '跨换日点精确归属',
      startAtMs: startMs,
      endAtMs: endMs,
    });

    expect(dbMock.data.focusLogs).toHaveLength(1);
    expect(dbMock.data.focusLogs[0]).toMatchObject({
      date: '2026-12-27',
      duration: 1,
    });
    expect((dbMock.data.focusLogs[0] as unknown as Record<string, unknown>).startAtMs).toBeUndefined();
    expect((dbMock.data.focusLogs[0] as unknown as Record<string, unknown>).endAtMs).toBeUndefined();

    // 夏令时回拨模拟：startTime 01:30、endTime 01:20，但毫秒差为真实 50 分钟，不拆出次日假记录
    dbMock.data.focusLogs = [];
    const fallBackStart = new Date(2026, 10, 1, 1, 30, 0).getTime();
    const fallBackEnd = fallBackStart + 50 * 60_000;
    await commands.addFocusSession({
      date: '2026-11-01',
      startTime: '01:30',
      endTime: '01:20',
      duration: 50,
      tag: '回拨连续专注',
      startAtMs: fallBackStart,
      endAtMs: fallBackEnd,
    });
    expect(dbMock.data.focusLogs).toHaveLength(1);
    expect(dbMock.data.focusLogs[0]).toMatchObject({
      duration: 50,
    });
  });

  it('forwards bypassExternalWriteLeaseGuard to mutateMainDB across add, replace, delete, and restore', async () => {
    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    let idSeq = 0;
    const commands = createMainProcessFocusSessionCommands({
      createId: () => `bypass-${++idSeq}`,
      now: () => '2026-12-30T10:00:00.000Z',
      bypassExternalWriteLeaseGuard: true,
    });

    await commands.addFocusSession({
      date: '2026-12-30',
      startTime: '09:00',
      endTime: '09:25',
      duration: 25,
      tag: '延后补写',
    });
    expect(mutateMainDBMock).toHaveBeenLastCalledWith(
      expect.any(Function),
      expect.objectContaining({ bypassExternalWriteLeaseGuard: true }),
    );

    await commands.replaceFocusSession('bypass-1', {
      date: '2026-12-30',
      startTime: '09:00',
      endTime: '09:30',
      duration: 30,
      tag: '延后补写改',
    });
    expect(mutateMainDBMock).toHaveBeenLastCalledWith(
      expect.any(Function),
      expect.objectContaining({ bypassExternalWriteLeaseGuard: true }),
    );

    await commands.deleteFocusSession('bypass-1');
    expect(mutateMainDBMock).toHaveBeenLastCalledWith(
      expect.any(Function),
      expect.objectContaining({ bypassExternalWriteLeaseGuard: true }),
    );

    const deletedLog = dbMock.data.focusLogs[0]!;
    await commands.restoreFocusSessions([deletedLog]);
    expect(mutateMainDBMock).toHaveBeenLastCalledWith(
      expect.any(Function),
      expect.objectContaining({ bypassExternalWriteLeaseGuard: true }),
    );
  });
});
