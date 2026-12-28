// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildWellnessTrendWindow,
  calculateSleepTrendMetricsFromRecords,
  computeSleepWindowKpis,
  dedupeSleepRecordsByDate,
  dedupeWaterRecordsByDate,
  findWaterRecordForDate,
  hasMainNightSleepRecord,
  resolveEffectiveSleepDurationMinutes,
  resolveNetSleepDurationMinutes,
  resolveWellnessActiveDate,
  summarizeSleepTrend,
  summarizeWaterTrend,
} from './wellnessTrends';
import type { DailyWater, SleepRecord } from '../types';

const iso = (date: string) => `${date}T08:00:00.000Z`;

const sleep = (
  id: string,
  date: string,
  bedTime: string,
  quality: SleepRecord['quality'] = 4,
  duration = 450,
): SleepRecord => ({
  id,
  date,
  bedTime,
  wakeTime: '07:00',
  duration,
  quality,
  tags: [],
  createdAt: iso(date),
  updatedAt: iso(date),
  deletedAt: null,
});

describe('late bedtime predicate（凌晨 00:00–04:59 入睡）', () => {
  it('counts a cross-midnight 00:30 bedtime as late', () => {
    const summary = summarizeSleepTrend(
      [sleep('s-0030', '2026-10-12', '00:30', 3)],
      '2026-10-12',
    );

    expect(summary.lateBedtimeCount).toBe(1);
  });

  it('does not count 23:xx bedtimes (23:20 / 23:40 / 22:50 / 23:00)', () => {
    const summary = summarizeSleepTrend(
      [
        sleep('s-1', '2026-10-11', '23:20'),
        sleep('s-2', '2026-10-10', '22:50', 5),
        sleep('s-3', '2026-10-09', '23:40', 3),
        sleep('s-4', '2026-10-08', '23:00'),
      ],
      '2026-10-12',
    );

    expect(summary.lateBedtimeCount).toBe(0);
    expect(summary.summary).toContain('凌晨 0 点后入睡 0 天');
    expect(summary.summary).not.toContain('01:00 以后入睡');
  });

  it('counts 04:59, 05:30, and 11:59 as late while keeping 12:00 out (Q5 / LM-019)', () => {
    const before5 = summarizeSleepTrend(
      [sleep('s-0459', '2026-10-12', '04:59', 2)],
      '2026-10-12',
    );
    const at530 = summarizeSleepTrend(
      [sleep('s-0530', '2026-10-12', '05:30', 2)],
      '2026-10-12',
    );
    const beforeNoon = summarizeSleepTrend(
      [sleep('s-1159', '2026-10-12', '11:59', 2)],
      '2026-10-12',
    );
    const atNoon = summarizeSleepTrend(
      [sleep('s-1200', '2026-10-12', '12:00', 2)],
      '2026-10-12',
    );

    expect(before5.lateBedtimeCount).toBe(1);
    expect(at530.lateBedtimeCount).toBe(1);
    expect(beforeNoon.lateBedtimeCount).toBe(1);
    expect(atNoon.lateBedtimeCount).toBe(0);
  });

  it('LM-017: merges overlapping naps and deduplicates duration=0 duplicate nap entries', () => {
    const overlapping: SleepRecord = {
      id: 'nap-overlap',
      date: '2026-10-12',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 4,
      tags: [],
      naps: [
        { id: 'n1', startTime: '13:00', endTime: '14:00', duration: 60 },
        { id: 'n2', startTime: '13:30', endTime: '15:00', duration: 90 },
      ],
      createdAt: iso('2026-10-12'),
      updatedAt: iso('2026-10-12'),
      deletedAt: null,
    };
    const summaryOverlap = summarizeSleepTrend([overlapping], '2026-10-12');
    expect(summaryOverlap.totalNapMinutes).toBe(120);

    const primaryRec: SleepRecord = {
      id: 'dup-main',
      date: '2026-10-11',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 4,
      tags: [],
      naps: [{ id: 'a1', startTime: '13:00', endTime: '13:30', duration: 30 }],
      createdAt: iso('2026-10-11'),
      updatedAt: '2026-10-11T09:00:00.000Z',
      deletedAt: null,
    };
    const secondaryRec: SleepRecord = {
      ...primaryRec,
      id: 'dup-sec',
      updatedAt: '2026-10-11T08:00:00.000Z',
      naps: [{ id: 'a2', startTime: '13:00', endTime: '13:30', duration: 0 }],
    };
    const summaryDedup = summarizeSleepTrend([primaryRec, secondaryRec], '2026-10-12');
    expect(summaryDedup.totalNapMinutes).toBe(30);
  });

  it('does not count a daytime 13:00 bedtime', () => {
    const summary = summarizeSleepTrend(
      [sleep('s-1300', '2026-10-12', '13:00')],
      '2026-10-12',
    );

    expect(summary.lateBedtimeCount).toBe(0);
  });

  it('reports exactly 1 late day for the eval-seed window 10-06 ~ 10-12 (only 00:30)', () => {
    const summary = summarizeSleepTrend(
      [
        sleep('s1', '2026-10-11', '23:20', 4),
        sleep('s2', '2026-10-10', '22:50', 5),
        sleep('s3', '2026-10-09', '00:30', 3),
        sleep('s4', '2026-10-08', '23:00', 4),
        sleep('s5', '2026-10-07', '23:40', 3),
      ],
      '2026-10-12',
    );

    expect(summary.lateBedtimeCount).toBe(1);
    expect(summary.summary).toContain('凌晨 0 点后入睡 1 天');
    expect(summary.summary).not.toContain('01:00 以后入睡');
  });
});

describe('per-day sleep quality detail', () => {
  it('appends an ascending per-day quality line and a structured perDayQuality field', () => {
    const summary = summarizeSleepTrend(
      [
        sleep('s1', '2026-10-11', '23:20', 4),
        sleep('s2', '2026-10-10', '22:50', 5),
        sleep('s3', '2026-10-09', '00:30', 3),
        sleep('s4', '2026-10-08', '23:00', 4),
        sleep('s5', '2026-10-07', '23:40', 3),
      ],
      '2026-10-12',
    );

    expect(summary.summary).toContain('逐日质量 10-07 3分、10-08 4分、10-09 3分、10-10 5分、10-11 4分');
    expect(summary.perDayQuality).toEqual([
      { date: '2026-10-07', quality: 3 },
      { date: '2026-10-08', quality: 4 },
      { date: '2026-10-09', quality: 3 },
      { date: '2026-10-10', quality: 5 },
      { date: '2026-10-11', quality: 4 },
    ]);
  });

  it('keeps existing summary fields for consumers that only render the old tags', () => {
    const summary = summarizeSleepTrend(
      [
        sleep('s1', '2026-10-11', '23:20', 4),
        sleep('s2', '2026-10-10', '22:50', 5),
        sleep('s3', '2026-10-09', '00:30', 3),
      ],
      '2026-10-12',
    );

    expect(summary.title).toBe('近期睡眠趋势');
    expect(summary.sourceId).toBe('wellness-sleep-trend');
    expect(summary.recordCount).toBe(3);
    expect(summary.averageQuality).toBeCloseTo(4, 5);
    expect(summary.summary).toContain('记录天数 3');
    expect(summary.summary).toContain('平均质量 4.0 / 5');
  });

  it('keeps the zero-record summary shape without a per-day line', () => {
    const summary = summarizeSleepTrend([], '2026-10-12');

    expect(summary.recordCount).toBe(0);
    expect(summary.perDayQuality).toEqual([]);
    expect(summary.summary).not.toContain('逐日质量');
    expect(summary.summary).toContain('记录天数 0');
  });
});

describe('包3 G9：日期兜底统一为本地时区 ISO', () => {
  it('resolveWellnessActiveDate / buildWellnessTrendWindow 默认兜底为 YYYY-MM-DD', () => {
    expect(resolveWellnessActiveDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    const window = buildWellnessTrendWindow();
    expect(window.activeDate).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(window.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(window.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
  });

  it('normalizes cross-midnight bedtimes so 23:30 and 01:00 do not explode regularity delta', () => {
    const summary = summarizeSleepTrend(
      [
        sleep('s1', '2026-12-07', '23:30', 3),
        sleep('s2', '2026-12-08', '01:00', 2),
        sleep('s3', '2026-12-09', '01:00', 2),
        sleep('s4', '2026-12-10', '01:00', 2),
        sleep('s5', '2026-12-11', '01:00', 2),
      ],
      '2026-12-11',
    );

    expect(summary.bedTimeRegularityDeltaMinutes).not.toBeNull();
    expect(summary.bedTimeRegularityDeltaMinutes!).toBeLessThan(60);
    expect(summary.lateBedtimeCount).toBe(4);
    expect(summary.summary).not.toContain('±503 分钟');
  });

  it('rejects invalid calendar dates, returns null regularity for <2 samples, dedupes same-day sleep, and uses net duration (D-03)', () => {
    expect(resolveWellnessActiveDate('2026-02-30', '2026-05-10')).toBe('2026-05-10');

    const single = summarizeSleepTrend([sleep('s-only', '2026-05-10', '23:30', 4, 430)], '2026-05-10');
    expect(single.bedTimeRegularityDeltaMinutes).toBeNull();
    expect(single.wakeTimeRegularityDeltaMinutes).toBeNull();

    const circular = summarizeSleepTrend(
      [
        { ...sleep('w1', '2026-05-09', '11:30', 4, 440), wakeTime: '23:30', sleepLatencyMinutes: 30 },
        { ...sleep('w2', '2026-05-10', '12:30', 4, 480), wakeTime: '00:30', sleepLatencyMinutes: 0 },
        { ...sleep('w2-older', '2026-05-10', '01:00', 1, 300), updatedAt: '2026-05-09T00:00:00.000Z' },
      ],
      '2026-05-10',
      undefined,
      { startDate: '2026-05-08' },
    );

    expect(circular.recordCount).toBe(2);
    expect(circular.window.startDate).toBe('2026-05-08');
    // w1 net = 410 (< 420 -> shortSleep), w2 net = 480
    expect(circular.averageDurationMinutes).toBe(445);
    expect(circular.shortSleepCount).toBe(1);
    expect(circular.bedTimeRegularityDeltaMinutes).toBeCloseTo(30, 5);
    expect(circular.wakeTimeRegularityDeltaMinutes).toBeCloseTo(30, 5);

    const withNan = summarizeSleepTrend(
      [
        sleep('valid-1', '2026-05-09', '23:00', 4, 480),
        sleep('nan-1', '2026-05-10', '23:30', 4, Number.NaN),
      ],
      '2026-05-10',
    );
    expect(withNan.averageDurationMinutes).toBe(480);
    expect(withNan.totalNightMinutes).toBe(480);
    expect(withNan.shortSleepCount).toBe(0);
  });

  it('uses positive valid drinking days and safe fallback goal in summarizeWaterTrend', () => {
    const records: DailyWater[] = [
      {
        id: 'w1',
        date: '2026-05-09',
        amount: 2000,
        goal: 2000,
        goalUpdatedAt: '2026-05-09T08:00:00.000Z',
        intakes: [],
        createdAt: '2026-05-09T08:00:00.000Z',
        updatedAt: '2026-05-09T08:00:00.000Z',
      },
      {
        id: 'w2-zero',
        date: '2026-05-10',
        amount: 0,
        goal: 0,
        goalUpdatedAt: '2026-05-10T08:00:00.000Z',
        intakes: [],
        createdAt: '2026-05-10T08:00:00.000Z',
        updatedAt: '2026-05-10T08:00:00.000Z',
      },
    ];

    const summary = summarizeWaterTrend(records, '2026-05-10');
    expect(summary.recordCount).toBe(1);
    expect(summary.averageAmount).toBe(2000);
    expect(summary.goalMetCount).toBe(1);
    expect(summary.lowIntakeCount).toBe(0);
  });

  it('HLT-3: excludes normalized 00:00/00:00 nap-only sleep records from lateBedtimeCount and regularity while keeping totalNapMinutes', () => {
    const normalizedNapOnly: SleepRecord = {
      id: 'nap-only-1',
      date: '2026-05-10',
      bedTime: '00:00',
      wakeTime: '00:00',
      duration: 0,
      quality: 3,
      tags: [],
      naps: [{ id: 'n1', startTime: '13:00', endTime: '13:45', duration: 45, note: '午休' }],
      createdAt: iso('2026-05-10'),
      updatedAt: iso('2026-05-10'),
      deletedAt: null,
    };
    const summary = summarizeSleepTrend(
      [
        sleep('night-1', '2026-05-08', '23:00', 4, 480),
        sleep('night-2', '2026-05-09', '23:00', 4, 480),
        normalizedNapOnly,
      ],
      '2026-05-10',
    );

    expect(summary.lateBedtimeCount).toBe(0);
    expect(summary.bedTimeRegularityDeltaMinutes).toBeCloseTo(0, 5);
    expect(summary.wakeTimeRegularityDeltaMinutes).toBeCloseTo(0, 5);
    expect(summary.averageDurationMinutes).toBe(480);
    expect(summary.totalNightMinutes).toBe(960);
    expect(summary.totalNapMinutes).toBe(45);
    expect(summary.summary).toContain('凌晨 0 点后入睡 0 天');
  });
});

describe('T12-07 / T05-04 / T11-06: unified sleep validity & water deduplication', () => {
  it('excludes zero-net-sleep nights uniformly from recordedNights, averageDurationMinutes, and computeSleepWindowKpis', () => {
    const validNight = {
      ...sleep('s-valid', '2026-05-09', '23:00', 4, 480),
      sleepLatencyMinutes: 0,
    };
    const zeroNetNight = {
      ...sleep('s-zero-net', '2026-05-10', '23:30', 3, 30),
      sleepLatencyMinutes: 45,
    };

    expect(resolveNetSleepDurationMinutes(zeroNetNight)).toBe(0);
    expect(hasMainNightSleepRecord(zeroNetNight)).toBe(false);
    expect(hasMainNightSleepRecord(validNight)).toBe(true);

    const metrics = calculateSleepTrendMetricsFromRecords([validNight, zeroNetNight]);
    expect(metrics.recordedNights).toBe(1);
    expect(metrics.averageDurationMinutes).toBe(480);
    expect(metrics.shortSleepCount).toBe(0);

    const summary = summarizeSleepTrend([validNight, zeroNetNight], '2026-05-10');
    expect(summary.recordedNights).toBe(1);
    expect(summary.averageDurationMinutes).toBe(480);

    const kpis = computeSleepWindowKpis([validNight, zeroNetNight], '2026-05-10');
    expect(kpis.recordedNights).toBe(1);
    expect(kpis.avgNetMinutes).toBe(480);
    expect(kpis.goalRate).toBe(100);
  });

  it('dedupeSleepRecordsByDate ignores soft-deleted records and prefers valid records over empty ones', () => {
    const deleted: SleepRecord = {
      ...sleep('s-del', '2026-05-10', '23:00', 5, 500),
      deletedAt: '2026-05-10T10:00:00.000Z',
    };
    const empty = sleep('s-empty', '2026-05-09', '00:00', 3, 0);
    const valid = sleep('s-ok', '2026-05-09', '23:00', 4, 420);
    const napOnly: SleepRecord = {
      ...sleep('s-nap', '2026-05-08', '00:00', 3, 0),
      wakeTime: '00:00',
      naps: [{ id: 'n1', startTime: '13:00', endTime: '13:40', duration: 40 }],
    };

    const deduped = dedupeSleepRecordsByDate([deleted, empty, valid, napOnly]);
    expect(deduped.map((r) => r.id)).toEqual(['s-ok', 's-nap']);
    expect(resolveEffectiveSleepDurationMinutes(valid)).toBe(420);
    expect(resolveEffectiveSleepDurationMinutes(napOnly)).toBe(40);
  });

  it('dedupeWaterRecordsByDate keeps latest valid updatedAt per date and ignores deleted/negative/NaN/zero entries', () => {
    const makeWater = (overrides: Partial<DailyWater>): DailyWater => ({
      id: 'w-default',
      date: '2026-05-10',
      amount: 1000,
      goal: 2000,
      goalUpdatedAt: '2026-05-10T08:00:00.000Z',
      intakes: [],
      createdAt: '2026-05-10T08:00:00.000Z',
      updatedAt: '2026-05-10T08:00:00.000Z',
      deletedAt: null,
      ...overrides,
    });

    const records: DailyWater[] = [
      makeWater({ id: 'd10-old', date: '2026-05-10', amount: 1000, updatedAt: '2026-05-10T08:00:00.000Z' }),
      makeWater({ id: 'd10-new', date: '2026-05-10', amount: 1800, updatedAt: '2026-05-10T12:00:00.000Z' }),
      makeWater({ id: 'd10-nan', date: '2026-05-10', amount: Number.NaN, updatedAt: '2026-05-10T15:00:00.000Z' }),
      makeWater({ id: 'd10-neg', date: '2026-05-10', amount: -200, updatedAt: '2026-05-10T16:00:00.000Z' }),
      makeWater({ id: 'd10-del', date: '2026-05-10', amount: 3000, updatedAt: '2026-05-10T18:00:00.000Z', deletedAt: '2026-05-10T18:00:00.000Z' }),
      // 较新的 0 量记录应覆盖同日较旧正数，并最终从有效饮水天数中剔除
      makeWater({ id: 'd09-old', date: '2026-05-09', amount: 900, updatedAt: '2026-05-09T08:00:00.000Z' }),
      makeWater({ id: 'd09-cleared', date: '2026-05-09', amount: 0, updatedAt: '2026-05-09T11:00:00.000Z' }),
      makeWater({ id: 'd08-ok', date: '2026-05-08', amount: 2200, updatedAt: '2026-05-08T19:00:00.000Z' }),
    ];

    const deduped = dedupeWaterRecordsByDate(records);
    expect(deduped.map((r) => ({ id: r.id, date: r.date, amount: r.amount }))).toEqual([
      { id: 'd10-new', date: '2026-05-10', amount: 1800 },
      { id: 'd08-ok', date: '2026-05-08', amount: 2200 },
    ]);

    // findWaterRecordForDate uses identical latest-updatedAt rule while preserving zero-amount records (e.g. goal-only / cleared)
    expect(findWaterRecordForDate(records, '2026-05-10')?.id).toBe('d10-new');
    expect(findWaterRecordForDate(records, '2026-05-09')?.id).toBe('d09-cleared');
    expect(findWaterRecordForDate(records, '2026-05-07')).toBeUndefined();
  });

  it('AUD-041 & AUD-039: excludes nap-only/zero-net-sleep quality from averageQuality and defaults NaN windowDays to 7', () => {
    const validNight: SleepRecord = {
      ...sleep('s-valid', '2026-05-10', '23:00', 5, 480),
      sleepLatencyMinutes: 10,
    };
    const napOnly: SleepRecord = {
      ...sleep('s-nap-only', '2026-05-09', '00:00', 1, 0),
      wakeTime: '00:00',
      naps: [{ id: 'nap-1', startTime: '13:00', endTime: '13:30', duration: 30 }],
    };
    const zeroNet: SleepRecord = {
      ...sleep('s-zero-net', '2026-05-08', '23:30', 1, 20),
      sleepLatencyMinutes: 30,
    };

    const metrics = calculateSleepTrendMetricsFromRecords([validNight, napOnly, zeroNet]);
    expect(metrics.recordedNights).toBe(1);
    expect(metrics.averageQuality).toBe(5);
    expect(metrics.averageDurationMinutes).toBe(470);
    expect(metrics.totalNapMinutes).toBe(30);

    const kpis = computeSleepWindowKpis([validNight], '2026-05-10', { windowDays: Number.NaN });
    expect(kpis.startDate).toBe('2026-05-04');
    expect(kpis.endDate).toBe('2026-05-10');
    expect(kpis.recordedNights).toBe(1);
  });

  it('LM-076 (Q10) & LM-077: prioritizes manual sleep records over newer imports and filters invalid wakeEnergy values', () => {
    const manualRecord: SleepRecord = {
      ...sleep('manual-1', '2026-05-10', '23:10', 4, 460),
      source: 'manual',
      wakeEnergy: 4,
      updatedAt: '2026-05-10T08:00:00.000Z',
    };
    const newerImport: SleepRecord = {
      ...sleep('import-1', '2026-05-10', '23:30', 2, 420),
      source: 'import-xiaomi',
      wakeEnergy: 2,
      updatedAt: '2026-05-10T12:00:00.000Z',
    };
    const deduped = dedupeSleepRecordsByDate([newerImport, manualRecord]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].id).toBe('manual-1');

    const badFractional: SleepRecord = {
      ...sleep('bad-1', '2026-05-09', '23:00', 4, 450),
      wakeEnergy: 3.5 as SleepRecord['wakeEnergy'],
    };
    const badRange: SleepRecord = {
      ...sleep('bad-2', '2026-05-08', '23:00', 4, 450),
      wakeEnergy: 9 as SleepRecord['wakeEnergy'],
    };
    const metrics = calculateSleepTrendMetricsFromRecords([manualRecord, badFractional, badRange]);
    expect(metrics.wakeEnergyAverage).toBe(4);
  });
});
