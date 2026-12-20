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

  it('HLTH-07 & HLTH-08: parses datetime, Chinese dates, ISO offsets, Unix timestamps, keeps longest main sleep, and sanitizes numeric fields', () => {
    const localSample = new Date(2026, 4, 9, 23, 20, 0);
    const localWake = new Date(2026, 4, 10, 7, 10, 0);
    const unixBedSec = String(Math.floor(localSample.getTime() / 1000));
    const unixWakeMs = String(localWake.getTime());

    const table = parseCsvTable([
      'date,bedTime,wakeTime,quality,latency,awakenings,wakeEnergy',
      '2026-05-08 22:30:00,2026-05-08 22:30:00,2026-05-09 06:30:00,3.5,-15,-2,4',
      `2026年5月9日,${unixBedSec},${unixWakeMs},5,600,2.6,0`,
      `2026-05-10,${localSample.toISOString()},2026-05-10T07:05:00Z,4,15,1,3`,
      '2026-02-30 23:00:00,23:00,07:00,4,10,0,4',
    ].join('\n'));

    const drafts = parseMappedSleepCsv(table, {
      date: 'date',
      bedTime: 'bedTime',
      wakeTime: 'wakeTime',
      quality: 'quality',
      sleepLatencyMinutes: 'latency',
      nightAwakenings: 'awakenings',
      wakeEnergy: 'wakeEnergy',
    });

    expect(drafts).toHaveLength(3);
    // 非法小数评分/负数耗时/负数夜醒被过滤
    expect(drafts[0]).toMatchObject({
      date: '2026-05-08',
      bedTime: '22:30',
      wakeTime: '06:30',
      quality: undefined,
      sleepLatencyMinutes: undefined,
      nightAwakenings: undefined,
      wakeEnergy: 4,
    });
    // 中文日期 + Unix 秒/毫秒时间戳转本地时间；耗时 600 钳位到 < duration (470 → 469)；夜醒 2.6 → 3；0 精力过滤
    expect(drafts[1]).toMatchObject({
      date: '2026-05-09',
      bedTime: '23:20',
      wakeTime: '07:10',
      quality: 5,
      sleepLatencyMinutes: 469,
      nightAwakenings: 3,
      wakeEnergy: undefined,
    });

    // 同日先有 8h 主睡眠再有一行 30m 午睡，保留 8h 主睡眠不被午睡覆盖
    const batch = mergeSleepImportBatch(
      [],
      [
        { date: '2026-05-11', bedTime: '23:00', wakeTime: '07:00', quality: 4, source: 'import-huawei' },
        { date: '2026-05-11', bedTime: '13:00', wakeTime: '13:30', memo: '午睡', source: 'import-huawei' },
      ],
      '2026-05-12T00:00:00.000Z',
    );
    expect(batch.records).toHaveLength(1);
    expect(batch.records[0]).toMatchObject({
      date: '2026-05-11',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 4,
      memo: '午睡',
    });
  });
});
