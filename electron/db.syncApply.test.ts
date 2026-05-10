// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { DBData, SleepRecord } from '../src/types';
import type { SyncRecordEnvelope } from '../src/types/sync';

const createTask = () => ({
  id: 'task-1',
  title: 'Original task',
  status: 'todo' as const,
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-03-23T08:00:00.000Z',
  updatedAt: '2026-03-23T08:00:00.000Z',
});

const createBaseSnapshot = async (): Promise<DBData> => {
  const mod = await import('./db');

  return mod.normalizeImportedDBSnapshot({
    tasks: [createTask()],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    journals: {},
    progressRecords: [],
    sleepRecords: [],
    dietRecords: [],
    waterRecords: [],
  } as any);
};

describe('electron db apply-sync helpers', () => {
  it('applies remote records against the latest main-process snapshot without dropping concurrent local writes', async () => {
    const mod = await import('./db');
    const concurrentSleepRecord: SleepRecord = {
      id: 'sleep-1',
      date: '2026-03-23',
      bedTime: '23:30',
      wakeTime: '07:30',
      duration: 480,
      quality: 4,
      tags: ['local'],
      createdAt: '2026-03-23T10:40:00.000Z',
      updatedAt: '2026-03-23T10:40:00.000Z',
      deletedAt: null,
    };
    const targetDb = {
      data: await createBaseSnapshot(),
      write: async () => undefined,
    };
    targetDb.data = {
      ...targetDb.data,
      sleepRecords: [concurrentSleepRecord],
    };

    const result = await mod.applySyncRecordsToDBData(
      targetDb as any,
      [
        {
          domain: 'tasks',
          recordId: 'task-1',
          operation: 'upsert',
          payload: {
            ...targetDb.data.tasks[0],
            title: 'Write sync repository',
            updatedAt: '2026-03-23T11:00:00.000Z',
          },
          updatedAt: '2026-03-23T11:00:00.000Z',
          deviceId: 'device-remote',
          idempotencyKey: 'remote-task-1',
        },
        {
          domain: 'userSettings',
          recordId: 'notifications.dailySummary.time',
          operation: 'upsert',
          payload: {
            value: '08:30',
          },
          updatedAt: '2026-03-23T11:05:00.000Z',
          deviceId: 'device-remote',
          idempotencyKey: 'remote-setting-1',
        },
      ] satisfies SyncRecordEnvelope[],
    );

    expect(result.appliedCount).toBe(2);
    expect(result.snapshot.sleepRecords).toEqual([
      expect.objectContaining({
        ...concurrentSleepRecord,
        naps: [],
        source: 'manual',
        sourceUpdatedAt: concurrentSleepRecord.updatedAt,
      }),
    ]);
    expect(result.snapshot.tasks.find((task) => task.id === 'task-1')?.title).toBe(
      'Write sync repository',
    );
    expect(result.snapshot.settings?.notifications.dailySummary.time).toBe('08:30');
  });

  it('rolls back the main-process snapshot if apply-sync persistence fails mid-batch', async () => {
    const mod = await import('./db');
    const before = await createBaseSnapshot();
    const targetDb = {
      data: structuredClone(before),
      write: async () => {
        throw new Error('disk write failed');
      },
    };

    await expect(
      mod.applySyncRecordsToDBData(targetDb as any, [
        {
          domain: 'tasks',
          recordId: 'task-1',
          operation: 'upsert',
          payload: {
            ...before.tasks[0],
            title: 'Write sync repository',
            updatedAt: '2026-03-23T11:00:00.000Z',
          },
          updatedAt: '2026-03-23T11:00:00.000Z',
          deviceId: 'device-remote',
          idempotencyKey: 'remote-task-1',
        },
      ] satisfies SyncRecordEnvelope[]),
    ).rejects.toThrow('disk write failed');

    expect(targetDb.data).toEqual(before);
  });
});
