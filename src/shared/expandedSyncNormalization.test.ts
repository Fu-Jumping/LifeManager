// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeExpandedSyncCollections } from './expandedSyncNormalization';

describe('expandedSyncNormalization sleep migration', () => {
  it('backfills legacy sleep records with local enhanced defaults', () => {
    const normalized = normalizeExpandedSyncCollections({
      sleepRecords: [
        {
          id: 'sleep-legacy-1',
          date: '2026-03-23',
          bedTime: '23:20',
          wakeTime: '07:10',
          duration: 470,
          quality: 4,
          tags: ['legacy'],
          createdAt: '2026-03-23T00:00:00.000Z',
          updatedAt: '2026-03-23T07:10:00.000Z',
          deletedAt: null,
        },
      ],
    } as any);

    expect(normalized.sleepRecords).toEqual([
      expect.objectContaining({
        id: 'sleep-legacy-1',
        source: 'manual',
        sourceUpdatedAt: '2026-03-23T07:10:00.000Z',
        naps: [],
        sleepLatencyMinutes: undefined,
        nightAwakenings: undefined,
        wakeEnergy: undefined,
      }),
    ]);
  });

  it('keeps valid enhanced fields and normalizes invalid source to manual', () => {
    const normalized = normalizeExpandedSyncCollections({
      sleepRecords: [
        {
          id: 'sleep-1',
          date: '2026-03-23',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 5,
          tags: [],
          sleepLatencyMinutes: 15,
          nightAwakenings: 1,
          wakeEnergy: 5,
          naps: [
            {
              id: 'nap-1',
              startTime: '13:00',
              endTime: '13:20',
              duration: 20,
              source: 'import-huawei',
            },
          ],
          source: 'unexpected-source',
          sourceUpdatedAt: '2026-03-23T08:00:00.000Z',
          createdAt: '2026-03-23T00:00:00.000Z',
          updatedAt: '2026-03-23T08:00:00.000Z',
          deletedAt: null,
        },
      ],
    } as any);

    expect(normalized.sleepRecords[0]).toEqual(
      expect.objectContaining({
        source: 'manual',
        sleepLatencyMinutes: 15,
        nightAwakenings: 1,
        wakeEnergy: 5,
        naps: [
          expect.objectContaining({
            id: 'nap-1',
            source: 'import-huawei',
          }),
        ],
      }),
    );
  });
});

