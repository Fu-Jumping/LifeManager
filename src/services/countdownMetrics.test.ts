import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { getCountdownMetrics, getCountdownProgress } from './countdownMetrics';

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
    expect(metrics).toMatchObject({ days: 0, hours: 10, minutes: 15, seconds: 20 });
  });

  it('calculates elapsed time after an all-day countdown ends', () => {
    const metrics = getCountdownMetrics(
      '2026-08-03 00:00:00',
      dayjs('2026-08-04 10:00:01'),
    );

    expect(metrics.isPast).toBe(true);
    expect(metrics).toMatchObject({ days: 0, hours: 10, minutes: 0, seconds: 1 });
  });

  it('handles an exact one-second boundary', () => {
    const metrics = getCountdownMetrics(
      '2026-08-04 10:00:01',
      dayjs('2026-08-04 10:00:00'),
    );

    expect(metrics).toMatchObject({ days: 0, hours: 0, minutes: 0, seconds: 1 });
  });

  it('clamps progress to the 0..100 range', () => {
    expect(getCountdownProgress('2026-08-04 00:00:00', '2026-08-05 00:00:00', { now: dayjs('2026-08-03 00:00:00') })).toBe(0);
    expect(getCountdownProgress('2026-08-04 00:00:00', '2026-08-05 00:00:00', { now: dayjs('2026-08-04 12:00:00') })).toBe(50);
    expect(getCountdownProgress('2026-08-04 00:00:00', '2026-08-05 00:00:00', { now: dayjs('2026-08-06 00:00:00') })).toBe(100);
  });
});
