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
});
