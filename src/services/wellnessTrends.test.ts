// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildWellnessTrendWindow, resolveWellnessActiveDate, summarizeSleepTrend } from './wellnessTrends';
import type { SleepRecord } from '../types';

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

  it('counts 04:59 as late but keeps 05:00 out', () => {
    const before5 = summarizeSleepTrend(
      [sleep('s-0459', '2026-10-12', '04:59', 2)],
      '2026-10-12',
    );
    const at5 = summarizeSleepTrend(
      [sleep('s-0500', '2026-10-12', '05:00', 2)],
      '2026-10-12',
    );

    expect(before5.lateBedtimeCount).toBe(1);
    expect(at5.lateBedtimeCount).toBe(0);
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
});
