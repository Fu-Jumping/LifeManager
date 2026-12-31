import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, FocusLog } from '../../types';
import { useFocusRecords } from './useFocusRecords';

const { getDBMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(),
}));

vi.mock('../../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: getDBMock,
}));

const createFocusLog = (index: number, overrides: Partial<FocusLog> = {}): FocusLog => ({
  id: `focus-log-${index}`,
  date: '2026-05-27',
  startTime: `09:${String(index).padStart(2, '0')}`,
  endTime: `10:${String(index).padStart(2, '0')}`,
  duration: 25,
  tag: `专注 ${index}`,
  ...overrides,
});

const createDb = (focusLogs: FocusLog[]): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs,
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  settings: {},
} as unknown as DBData);

const renderRecords = (logs: FocusLog[]) => {
  getDBMock.mockResolvedValue(createDb(logs));
  return renderHook(() => useFocusRecords());
};

describe('useFocusRecords', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads the newest five valid focus logs and preserves the original log on each recent record', async () => {
    const logs = [
      createFocusLog(1, { date: '2026-05-20' }),
      createFocusLog(2, { date: '2026-05-21' }),
      createFocusLog(3, { date: '2026-05-22' }),
      createFocusLog(4, { date: '2026-05-23' }),
      createFocusLog(5, { date: '2026-05-24' }),
      createFocusLog(6, { date: '2026-05-25' }),
      createFocusLog(7, { date: '2026-05-26', duration: 0 }),
      createFocusLog(8, { date: '2026-05-27', deletedAt: '2026-05-27T20:00:00.000Z' }),
      createFocusLog(9, { date: '2026-05-27', endTime: '22:00', tag: '最新专注' }),
    ];

    const { result } = renderRecords(logs);

    await waitFor(() => expect(result.current.focusLogs).toHaveLength(logs.length));

    expect(result.current.recentRecords.map((record) => record.label)).toEqual([
      '最新专注',
      '专注 6',
      '专注 5',
      '专注 4',
      '专注 3',
    ]);
    expect(result.current.recentRecords).toHaveLength(5);
    expect(result.current.recentRecords[0].log).toBe(logs[8]);
  });

  it('maps recent record plants in a stable repeating sequence', async () => {
    const logs = [1, 2, 3, 4, 5].map((index) => createFocusLog(index, {
      date: `2026-05-${20 + index}`,
    }));

    const { result } = renderRecords(logs);

    await waitFor(() => expect(result.current.recentRecords).toHaveLength(5));

    expect(result.current.recentRecords.map((record) => record.plantAssetName)).toEqual([
      'mpnkv0zu-vhh5w3e.png',
      'mpnkv0zu-fu4329x.png',
      'mpnkv0zu-d1w8whw.png',
      'mpnkv0zu-v4qpckq.png',
      'mpnkv0zu-vhh5w3e.png',
    ]);
  });

  it('derives achievement unlocks from active valid focus logs only', async () => {
    const validLogs = Array.from({ length: 10 }, (_, index) => createFocusLog(index + 1));
    const invalidLogs = [
      createFocusLog(101, { duration: 0 }),
      createFocusLog(102, { deletedAt: '2026-05-27T20:00:00.000Z' }),
      createFocusLog(103, { duration: Number.POSITIVE_INFINITY }),
      createFocusLog(104, { duration: Number.NaN }),
    ];

    const { result } = renderRecords([...validLogs, ...invalidLogs]);

    await waitFor(() => expect(result.current.completedFocusCount).toBe(10));

    expect(result.current.achievements.map((achievement) => achievement.unlocked)).toEqual([
      true,
      false,
      false,
    ]);
    expect(result.current.achievements.map((achievement) => achievement.threshold)).toEqual([10, 50, 100]);
  });

  it.each([
    [9, [false, false, false]],
    [10, [true, false, false]],
    [50, [true, true, false]],
    [100, [true, true, true]],
  ])('unlocks achievements at %i completed focus logs', async (count, expectedUnlocks) => {
    const { result } = renderRecords(
      Array.from({ length: count }, (_, index) => createFocusLog(index + 1)),
    );

    await waitFor(() => expect(result.current.completedFocusCount).toBe(count));

    expect(result.current.achievements.map((achievement) => achievement.unlocked)).toEqual(expectedUnlocks);
  });

  it('T03-11: refreshes records via DB_UPDATED_EVENT without subscribing to duplicate dbSubscribeUpdated IPC', async () => {
    const initialLogs = [createFocusLog(1, { tag: '初始记录' })];
    const updatedLogs = [createFocusLog(1, { tag: '初始记录' }), createFocusLog(2, { tag: '新记录' })];
    const dbSubscribeUpdated = vi.fn();

    window.electronAPI = {
      dbSubscribeUpdated,
    } as unknown as Window['electronAPI'];

    const { result, unmount } = renderRecords(initialLogs);
    await waitFor(() => expect(result.current.recentRecords).toHaveLength(1));

    expect(dbSubscribeUpdated).not.toHaveBeenCalled();

    getDBMock.mockResolvedValue(createDb(updatedLogs));
    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', { detail: { key: 'all' } }));
    });
    await waitFor(() => expect(result.current.recentRecords).toHaveLength(2));

    const pushedLogs = [...updatedLogs, createFocusLog(3, { tag: '实时同步' })];
    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', { detail: { key: 'focusLogs', value: pushedLogs } }));
    });
    expect(result.current.recentRecords).toHaveLength(3);
    expect(result.current.recentRecords[0].label).toBe('实时同步');

    unmount();
    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', { detail: { key: 'focusLogs', value: [] } }));
    });
    expect(result.current.recentRecords).toHaveLength(3);
  });

  it('FOC-14: sorts recent records by physical end timestamp with dayStartHour and cross-midnight handling', async () => {
    const logs = [
      createFocusLog(1, { date: '2026-04-10', startTime: '09:00', endTime: '10:00', tag: '上午专注' }),
      createFocusLog(2, { date: '2026-04-10', startTime: '23:50', endTime: '00:00', tag: '跨零点首片' }),
      createFocusLog(3, { date: '2026-04-10', startTime: '01:00', endTime: '01:30', tag: '凌晨专注', createdAt: '2026-04-11T01:30:00.000Z' }),
      createFocusLog(4, { date: '2026-04-10', startTime: '01:00', endTime: '01:30', tag: '凌晨较新同刻', createdAt: '2026-04-11T01:31:00.000Z' }),
    ];

    getDBMock.mockResolvedValue({
      ...createDb(logs),
      settings: { schedule: { dayStartHour: 4 } },
    });
    const { result } = renderHook(() => useFocusRecords());

    await waitFor(() => expect(result.current.recentRecords).toHaveLength(4));

    expect(result.current.recentRecords.map((record) => record.label)).toEqual([
      '凌晨较新同刻',
      '凌晨专注',
      '跨零点首片',
      '上午专注',
    ]);
  });

  it('CALFOC-5: does not pin legacy same-minute focus logs to the top for 24h while keeping 1440m full-day ordering valid', async () => {
    const logs = [
      createFocusLog(1, { date: '2026-04-10', startTime: '10:12', endTime: '10:12', duration: 1, tag: '历史同分钟记录' }),
      createFocusLog(2, { date: '2026-04-10', startTime: '14:00', endTime: '14:30', duration: 30, tag: '下午较新专注' }),
      createFocusLog(3, { date: '2026-04-09', startTime: '00:00', endTime: '00:00', duration: 1440, tag: '历史满日记录' }),
    ];

    const { result } = renderRecords(logs);
    await waitFor(() => expect(result.current.recentRecords).toHaveLength(3));

    expect(result.current.recentRecords.map((record) => record.label)).toEqual([
      '下午较新专注',
      '历史同分钟记录',
      '历史满日记录',
    ]);
  });
});
