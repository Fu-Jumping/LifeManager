import { describe, expect, it } from 'vitest';
import type { DailyWater, SleepRecord } from '../../../types';
import {
  computeDietWeekStats,
  computeSleepKpis,
  fmtDur,
  fmtSpan,
  hasMainNightSleep,
  hmToMin,
  isNapOnlySleepRecord,
  minToHm,
  resolveNapMinutes,
  resolveSleepWindow,
  sleepChartPct,
  sleepRegularity,
} from './healthMetrics';

const makeSleep = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: 's-1',
  date: '2026-05-10',
  bedTime: '23:00',
  wakeTime: '07:00',
  duration: 480,
  quality: 4,
  tags: [],
  createdAt: '2026-05-10T00:00:00.000Z',
  updatedAt: '2026-05-10T07:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('healthMetrics sleepChartPct (SLP-05)', () => {
  it('uses noon 12:00 as overnight boundary so 20:00-20:55 early bedtimes clamp to 0% top instead of 100% bottom', () => {
    expect(sleepChartPct(hmToMin('20:00'))).toBe(0);
    expect(sleepChartPct(hmToMin('20:30'))).toBe(0);
    expect(sleepChartPct(hmToMin('20:55'))).toBe(0);
    expect(sleepChartPct(hmToMin('21:00'))).toBe(0);
    expect(sleepChartPct(hmToMin('00:00'))).toBe(25);
    expect(sleepChartPct(hmToMin('07:00'))).toBeCloseTo(((1860 - 1260) / 720) * 100, 4);
    expect(sleepChartPct(hmToMin('09:00'))).toBe(100);
  });
});

describe('healthMetrics resolveSleepWindow (HLTH-01)', () => {
  it('returns 0 inBed and net for equal bed/wake or invalid times instead of 24h', () => {
    expect(resolveSleepWindow(makeSleep({ bedTime: '23:00', wakeTime: '23:00' }))).toMatchObject({ inBed: 0, net: 0 });
    expect(resolveSleepWindow(makeSleep({ bedTime: '', wakeTime: '' }))).toMatchObject({ inBed: 0, net: 0 });
    expect(resolveSleepWindow(makeSleep({ bedTime: '25:99', wakeTime: '07:00' }))).toMatchObject({ inBed: 0, net: 0 });
    expect(resolveSleepWindow(makeSleep({ bedTime: '23:30', wakeTime: '06:30', sleepLatencyMinutes: 15 }))).toMatchObject({
      inBed: 480,
      net: 465,
    });
    expect(resolveSleepWindow(makeSleep({ bedTime: '23:30', wakeTime: '06:30', sleepLatencyMinutes: 15 }), { preferClock: true })).toMatchObject({
      inBed: 420,
      net: 405,
    });
  });
});

describe('healthMetrics circular stats (HLTH-02)', () => {
  it('computes circular mean and std dev across midnight and noon boundaries', () => {
    const kpis = computeSleepKpis([
      makeSleep({ id: 's1', date: '2026-05-10', bedTime: '23:30', wakeTime: '07:30' }),
      makeSleep({ id: 's2', date: '2026-05-09', bedTime: '00:30', wakeTime: '06:30' }),
    ], '2026-05-10');
    expect(kpis.avgBedMin).toBe(0);
    expect(kpis.avgWakeMin).toBe(420);
    expect(kpis.reg.sd).toBe(30);

    const noonReg = sleepRegularity([
      makeSleep({ id: 'n1', date: '2026-05-10', bedTime: '11:30', wakeTime: '14:00' }),
      makeSleep({ id: 'n2', date: '2026-05-09', bedTime: '12:30', wakeTime: '15:00' }),
    ]);
    expect(noonReg.sd).toBe(30);
    expect(noonReg.label).toBe('较稳定');
  });
});

describe('healthMetrics computeDietWeekStats (HLTH-12)', () => {
  it('prefers historical positive waterRecord.goal over global goalMl fallback', () => {
    const waterRecords: DailyWater[] = [
      {
        id: 'w1',
        date: '2026-05-09',
        amount: 1600,
        goal: 1500,
        goalUpdatedAt: '2026-05-09T00:00:00.000Z',
        intakes: [],
        createdAt: '2026-05-09T00:00:00.000Z',
        updatedAt: '2026-05-09T00:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'w2',
        date: '2026-05-10',
        amount: 1600,
        goal: 0,
        goalUpdatedAt: '2026-05-10T00:00:00.000Z',
        intakes: [],
        createdAt: '2026-05-10T00:00:00.000Z',
        updatedAt: '2026-05-10T00:00:00.000Z',
        deletedAt: null,
      },
    ];

    const stats = computeDietWeekStats([], waterRecords, 2500, '2026-05-10');
    const day09 = stats.days.find((d) => d.date === '2026-05-09');
    const day10 = stats.days.find((d) => d.date === '2026-05-10');
    expect(day09?.waterDone).toBe(true);
    expect(day10?.waterDone).toBe(false);
    expect(stats.waterDoneDays).toBe(1);

    // T12-07 & T11-07: picks latest updatedAt on duplicate date and clamps fallback goal
    const dupWater: DailyWater[] = [
      { ...waterRecords[0], id: 'w1-old', amount: 400, updatedAt: '2026-05-09T08:00:00.000Z' },
      { ...waterRecords[0], id: 'w1-new', amount: 1800, updatedAt: '2026-05-09T20:00:00.000Z' },
    ];
    const dupStats = computeDietWeekStats([], dupWater, 12000, '2026-05-10');
    expect(dupStats.days.find((d) => d.date === '2026-05-09')?.water).toBe(1800);
  });
});

describe('healthMetrics nap-only sleep records (RC-6)', () => {
  it('computes safe finite durations for nap-only records without NaN', () => {
    const napOnly = makeSleep({
      id: 'nap-only-1',
      date: '2026-12-22',
      bedTime: '',
      wakeTime: '',
      duration: 0,
      naps: [
        { id: 'n1', startTime: '13:10', endTime: '13:45', duration: 35, note: '午间小憩' },
        { id: 'n2', startTime: '16:00', endTime: '16:20', duration: Number.NaN },
      ],
    });

    expect(hasMainNightSleep(napOnly)).toBe(false);
    expect(isNapOnlySleepRecord(napOnly)).toBe(true);
    expect(resolveNapMinutes(napOnly)).toBe(55);
    expect(resolveSleepWindow(napOnly)).toMatchObject({
      bed: 0,
      wake: 0,
      inBed: 55,
      net: 55,
      napMinutes: 55,
      isNapOnly: true,
    });

    const kpis = computeSleepKpis([napOnly], '2026-12-22');
    expect(kpis.count).toBe(0);
    expect(kpis.avgNet).toBe(0);
    expect(kpis.avgInBed).toBe(0);
    expect(kpis.avgBedMin).toBeNull();
    expect(kpis.avgWakeMin).toBeNull();
    expect(kpis.goal).toBe(0);
    expect(Number.isNaN(kpis.avgQuality)).toBe(false);

    expect(fmtDur(Number.NaN)).toBe('0h 00m');
    expect(fmtSpan(Number.NaN)).toBe('0m');
    expect(minToHm(Number.NaN)).toBe('00:00');
  });

  it('T11-06 & HLTHSTAT-10: aligns resolveSleepWindow and KPI stats with wellnessTrends for normalized nap-only records and deduped dates', () => {
    const normalizedNapOnly = makeSleep({
      id: 'nap-normalized-1',
      date: '2026-12-22',
      bedTime: '00:00',
      wakeTime: '00:00',
      duration: 0,
      naps: [
        { id: 'n1', startTime: '13:10', endTime: '13:45', duration: 35, note: '午睡' },
        { id: 'n2', startTime: '16:00', endTime: '16:20', duration: 20 },
      ],
    });

    expect(hasMainNightSleep(normalizedNapOnly)).toBe(false);
    expect(isNapOnlySleepRecord(normalizedNapOnly)).toBe(true);
    expect(resolveSleepWindow(normalizedNapOnly)).toMatchObject({
      bed: 0,
      wake: 0,
      inBed: 55,
      net: 55,
      napMinutes: 55,
      isNapOnly: true,
    });

    const singleNapKpis = computeSleepKpis([normalizedNapOnly], '2026-12-22');
    expect(singleNapKpis.count).toBe(0);
    expect(singleNapKpis.avgNet).toBe(0);
    expect(singleNapKpis.avgInBed).toBe(0);
    expect(singleNapKpis.avgBedMin).toBeNull();
    expect(singleNapKpis.avgWakeMin).toBeNull();
    expect(singleNapKpis.reg).toEqual({ sd: 0, label: '样本不足' });

    // 纯午睡日不拉低近 7 晚主睡眠均值；同日多条记录按最新 updatedAt 去重
    const mixedKpis = computeSleepKpis([
      makeSleep({
        id: 'night-stale',
        date: '2026-12-21',
        bedTime: '22:00',
        wakeTime: '04:00',
        duration: 360,
        updatedAt: '2026-12-21T05:00:00.000Z',
      }),
      makeSleep({
        id: 'night-1',
        date: '2026-12-21',
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 480,
        updatedAt: '2026-12-21T08:00:00.000Z',
      }),
      normalizedNapOnly,
    ], '2026-12-22');
    expect(mixedKpis.count).toBe(1);
    expect(mixedKpis.avgNet).toBe(480);
    expect(mixedKpis.avgInBed).toBe(480);
    expect(mixedKpis.avgBedMin).toBe(23 * 60);
    expect(mixedKpis.avgWakeMin).toBe(7 * 60);
    expect(mixedKpis.goal).toBe(100);
    expect(mixedKpis.reg).toEqual({ sd: 0, label: '样本不足' });

    // 等时且无午睡的归一化 00:00/00:00 记录仍返回 0 且不误判为纯午睡
    const emptyZeroRecord = makeSleep({
      id: 'empty-zero',
      date: '2026-12-20',
      bedTime: '00:00',
      wakeTime: '00:00',
      duration: 0,
      naps: [],
    });
    expect(isNapOnlySleepRecord(emptyZeroRecord)).toBe(false);
    expect(resolveSleepWindow(emptyZeroRecord)).toMatchObject({
      inBed: 0,
      net: 0,
      napMinutes: 0,
      isNapOnly: false,
    });
  });
});
