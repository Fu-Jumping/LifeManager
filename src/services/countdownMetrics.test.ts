import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import {
  getCountdownMetrics,
  getCountdownProgress,
  getCountdownProgressSummary,
} from './countdownMetrics';

describe('countdown metrics', () => {
  it('calculates a future countdown', () => {
    const metrics = getCountdownMetrics(
      '2026-08-05 12:00:00',
      dayjs('2026-08-04 10:00:00'),
    );

    expect(metrics).toMatchObject({
      days: 1,
      hours: 2,
      minutes: 0,
      seconds: 0,
      isPast: false,
      isToday: false,
      isAllDay: false,
      isValid: true,
      isWithin24Hours: false,
    });
  });

  it('keeps an all-day countdown active during the target day', () => {
    const metrics = getCountdownMetrics(
      '2026-08-04 00:00:00',
      dayjs('2026-08-04 10:15:20'),
    );

    expect(metrics.isPast).toBe(false);
    expect(metrics.isToday).toBe(true);
    expect(metrics.isAllDay).toBe(true);
    expect(metrics.isValid).toBe(true);
    expect(metrics).toMatchObject({ days: 0, hours: 10, minutes: 15, seconds: 20 });
  });

  it('calculates all-day countdown remaining and elapsed days by calendar startOf(day)', () => {
    const futureAllDay = getCountdownMetrics(
      '2026-08-05 00:00:00',
      dayjs('2026-08-04 10:00:00'),
    );
    expect(futureAllDay).toMatchObject({
      days: 1,
      hours: 0,
      minutes: 0,
      seconds: 0,
      isPast: false,
      isAllDay: true,
      isValid: true,
      isWithin24Hours: false,
    });

    const elapsedAllDay = getCountdownMetrics(
      '2026-08-03 00:00:00',
      dayjs('2026-08-04 10:00:01'),
    );
    expect(elapsedAllDay.isPast).toBe(true);
    expect(elapsedAllDay).toMatchObject({ days: 1, hours: 10, minutes: 0, seconds: 1 });
  });

  it('exposes exact hours and minutes when timed target is within 24 hours', () => {
    const metrics = getCountdownMetrics(
      '2026-08-04 18:45:00',
      dayjs('2026-08-04 10:15:00'),
    );

    expect(metrics).toMatchObject({
      days: 0,
      hours: 8,
      minutes: 30,
      seconds: 0,
      isPast: false,
      isAllDay: false,
      isValid: true,
      isWithin24Hours: true,
    });
  });

  it('handles an exact one-second boundary', () => {
    const metrics = getCountdownMetrics(
      '2026-08-04 10:00:01',
      dayjs('2026-08-04 10:00:00'),
    );

    expect(metrics).toMatchObject({ days: 0, hours: 0, minutes: 0, seconds: 1, isWithin24Hours: true });
  });

  it('falls back safely with isValid: false for invalid target dates', () => {
    const metrics = getCountdownMetrics('not-a-valid-date', dayjs('2026-08-04 10:00:00'));

    expect(metrics).toMatchObject({
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      isPast: false,
      isToday: false,
      isAllDay: false,
      isValid: false,
      isWithin24Hours: false,
    });
    expect(getCountdownProgress('2026-08-01 00:00:00', '')).toBe(0);
  });

  it('clamps progress to the 0..100 range and exposes unified progress summary', () => {
    expect(getCountdownProgress('2026-08-04 00:00:00', '2026-08-05 00:00:00', { now: dayjs('2026-08-03 00:00:00') })).toBe(0);
    expect(getCountdownProgress('2026-08-04 00:00:00', '2026-08-05 00:00:00', { now: dayjs('2026-08-04 12:00:00') })).toBe(50);
    expect(getCountdownProgress('2026-08-04 00:00:00', '2026-08-05 00:00:00', { now: dayjs('2026-08-06 00:00:00') })).toBe(100);

    const summary = getCountdownProgressSummary('2026-08-01 00:00:00', '2026-08-05 00:00:00', {
      now: dayjs('2026-08-03 00:00:00'),
    });
    expect(summary).toMatchObject({
      progress: 50,
      elapsedDays: 2,
      totalDays: 4,
      metrics: {
        days: 2,
        isPast: false,
        isValid: true,
      },
    });
  });

  it('treats UTC midnight ISO strings as local all-day dates and honors explicit isAllDay=false at 00:00', () => {
    const utcMidnight = getCountdownMetrics(
      '2026-08-29T00:00:00.000Z',
      dayjs('2026-08-29 10:00:00'),
    );
    expect(utcMidnight.isAllDay).toBe(true);
    expect(utcMidnight.isToday).toBe(true);
    expect(utcMidnight.isPast).toBe(false);

    const pureDate = getCountdownMetrics('2026-08-29', dayjs('2026-08-29 10:00:00'));
    expect(pureDate.isAllDay).toBe(true);
    expect(pureDate.isToday).toBe(true);
    expect(pureDate.isPast).toBe(false);

    const explicitTimedMidnight = getCountdownMetrics(
      '2027-01-01 00:00:00',
      dayjs('2026-12-31 23:30:00'),
      false,
    );
    expect(explicitTimedMidnight.isAllDay).toBe(false);
    expect(explicitTimedMidnight.isWithin24Hours).toBe(true);
    expect(explicitTimedMidnight).toMatchObject({ days: 0, hours: 0, minutes: 30, seconds: 0 });

    const progressSummary = getCountdownProgressSummary(
      '2026-12-31 00:00:00',
      '2027-01-01 00:00:00',
      { now: dayjs('2026-12-31 23:30:00'), isAllDay: false },
    );
    expect(progressSummary.metrics.isAllDay).toBe(false);
    expect(progressSummary.metrics.isWithin24Hours).toBe(true);
  });

  it('TASKS-8: aligns all-day elapsedDays and progress with dayStartHour logical date before dayStartHour', () => {
    // 2026-05-10 02:00 在 dayStartHour=4 下仍属逻辑日 2026-05-09：距 2026-05-10 还剩 1 天，已过 8/9 天，进度条不得显示 100%
    const beforeBoundary = getCountdownProgressSummary('2026-05-01', '2026-05-10', {
      now: dayjs('2026-05-10 02:00:00'),
      isAllDay: true,
      dayStartHour: 4,
    });
    expect(beforeBoundary.metrics).toMatchObject({
      days: 1,
      isToday: false,
      isPast: false,
      isAllDay: true,
    });
    expect(beforeBoundary.totalDays).toBe(9);
    expect(beforeBoundary.elapsedDays).toBe(8);
    expect(beforeBoundary.progress).toBeLessThan(100);
    expect(beforeBoundary.progress).toBeGreaterThan(80);

    // 到达 2026-05-10 04:00（逻辑日切到 2026-05-10）：变为「就是今天」，已过 9/9 天，进度 100%
    const atBoundary = getCountdownProgressSummary('2026-05-01', '2026-05-10', {
      now: dayjs('2026-05-10 04:00:00'),
      isAllDay: true,
      dayStartHour: 4,
    });
    expect(atBoundary.metrics).toMatchObject({
      days: 0,
      isToday: true,
      isPast: false,
    });
    expect(atBoundary.elapsedDays).toBe(9);
    expect(atBoundary.progress).toBe(100);

    // 次日凌晨 02:00（2026-05-11 02:00）仍属逻辑日 2026-05-10，仍为今天且未过期
    const stillToday = getCountdownProgressSummary('2026-05-01', '2026-05-10', {
      now: dayjs('2026-05-11 02:00:00'),
      isAllDay: true,
      dayStartHour: 4,
    });
    expect(stillToday.metrics).toMatchObject({
      days: 0,
      isToday: true,
      isPast: false,
    });
    expect(stillToday.progress).toBe(100);

    // 2026-05-11 04:00 才切到已过 1 天
    const pastTarget = getCountdownProgressSummary('2026-05-01', '2026-05-10', {
      now: dayjs('2026-05-11 04:00:00'),
      isAllDay: true,
      dayStartHour: 4,
    });
    expect(pastTarget.metrics).toMatchObject({
      days: 1,
      isToday: false,
      isPast: true,
    });
    expect(pastTarget.progress).toBe(100);
  });

  it('T07-07: rolls yearly repeating countdowns to the next valid occurrence including Feb 29 clamping', () => {
    // 1. 过去日期的周年纪念日自动顺延到下一年
    const metrics = getCountdownMetrics('2020-05-20', dayjs('2026-09-05 10:00:00'), true, 0, true);
    expect(metrics).toMatchObject({
      days: 257,
      isPast: false,
      isToday: false,
      isAllDay: true,
      isValid: true,
    });

    // 2. 周期进度按上一周年 (2026-05-20) -> 下一周年 (2027-05-20) 计算
    const summary = getCountdownProgressSummary('2020-05-20', '2020-05-20', {
      now: dayjs('2026-09-05 10:00:00'),
      isAllDay: true,
      repeatYearly: true,
    });
    expect(summary.totalDays).toBe(365);
    expect(summary.elapsedDays).toBe(108);

    // 3. 闰年 2 月 29 日在平年夹紧为 2 月 28 日
    const leapClamp = getCountdownMetrics('2024-02-29', dayjs('2026-02-28 10:00:00'), true, 0, true);
    expect(leapClamp).toMatchObject({ days: 0, isToday: true, isPast: false });
  });

  it('TM-40: anchors all-day diffMs and hours to logical day start before dayStartHour without overflow', () => {
    const todayEarlyAm = getCountdownMetrics('2026-05-10', dayjs('2026-05-11 01:00:00'), true, 4);
    expect(todayEarlyAm).toMatchObject({ days: 0, hours: 21, minutes: 0, isToday: true, isPast: false });
    expect(todayEarlyAm.diffMs).toBe(21 * 3_600_000);

    const pastEarlyAm = getCountdownMetrics('2026-05-09', dayjs('2026-05-11 01:00:00'), true, 4);
    expect(pastEarlyAm).toMatchObject({ days: 1, hours: 21, minutes: 0, isToday: false, isPast: true });
    expect(pastEarlyAm.diffMs).toBe(45 * 3_600_000);
  });
});
