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

  it('persists focus sessions through mutateMainDB, keeps derived stats aligned, and broadcasts db:updated', async () => {
    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    const commands = createMainProcessFocusSessionCommands({
      createId: () => 'focus-1',
      now: () => '2026-06-05T09:30:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-06-05',
      startTime: '09:00',
      endTime: '09:01',
      duration: 1,
      tag: '写计划',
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

    expect(enqueueMainDBWriteMock).toHaveBeenCalledTimes(2);
    expect(writeMock).toHaveBeenCalledTimes(2);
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
    const createFocusCommandsSpy = vi.fn(() => ({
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
});
