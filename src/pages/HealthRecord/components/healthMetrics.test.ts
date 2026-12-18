import { describe, expect, it } from 'vitest';
import { hmToMin, sleepChartPct } from './healthMetrics';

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
