import { describe, expect, it } from 'vitest';
import {
  mergeSleepImportBatch,
  parseCsvTable,
  parseMappedSleepCsv,
} from './sleepImport';

describe('sleepImport', () => {
  it('rejects nonexistent calendar dates via strict round-trip validation', () => {
    const table = parseCsvTable([
      'date,bedTime,wakeTime',
      '2026-02-30,23:00,07:00',
      '2026-04-31,23:00,07:00',
      '2026-02-29,23:00,07:00',
      '2024-02-29,23:00,07:00',
    ].join('\n'));

    const drafts = parseMappedSleepCsv(table, {
      date: 'date',
      bedTime: 'bedTime',
      wakeTime: 'wakeTime',
    });

    expect(drafts).toHaveLength(1);
    expect(drafts[0].date).toBe('2024-02-29');
  });

  it('rejects zero-duration sleep records where bedTime equals wakeTime', () => {
    const table = parseCsvTable([
      'date,bedTime,wakeTime',
      '2026-03-10,23:00,23:00',
      '2026-03-11,23:30,07:00',
    ].join('\n'));

    const drafts = parseMappedSleepCsv(table, {
      date: 'date',
      bedTime: 'bedTime',
      wakeTime: 'wakeTime',
    });

    expect(drafts).toHaveLength(1);
    expect(drafts[0].date).toBe('2026-03-11');

    const batch = mergeSleepImportBatch(
      [],
      [
        { date: '2026-03-12', bedTime: '08:00', wakeTime: '08:00', source: 'import-mapped' },
      ],
      '2026-03-12T10:00:00.000Z',
    );
    expect(batch.records).toHaveLength(0);
    expect(batch.result.skipped).toBe(1);
  });

  it('deduplicates and merges duplicate dates within the same import batch before DB comparison', () => {
    const batch = mergeSleepImportBatch(
      [],
      [
        {
          date: '2026-03-10',
          bedTime: '23:00',
          wakeTime: '06:30',
          memo: 'first row',
          sleepLatencyMinutes: 12,
          source: 'import-huawei',
        },
        {
          date: '2026-03-10',
          bedTime: '23:15',
          wakeTime: '07:15',
          quality: 5,
          source: 'import-huawei',
        },
      ],
      '2026-03-11T08:00:00.000Z',
    );

    expect(batch.records).toHaveLength(1);
    expect(batch.records[0]).toMatchObject({
      date: '2026-03-10',
      bedTime: '23:15',
      wakeTime: '07:15',
      duration: 480,
      quality: 5,
      memo: 'first row',
      sleepLatencyMinutes: 12,
    });
    expect(batch.result).toEqual({
      created: 1,
      updated: 0,
      skipped: 1,
      conflicts: [],
    });
  });
});
