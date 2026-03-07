import { describe, it, expect } from 'vitest';
import { clampDaysCount, maxDaysInclusive } from './dayCountProgress';

describe('dayCountProgress', () => {
  it('计算开始日期到当天的最大可累计天数（含当天）', () => {
    expect(maxDaysInclusive('2026-03-07', '2026-03-07')).toBe(1);
    expect(maxDaysInclusive('2026-03-07', '2026-03-08')).toBe(2);
  });

  it('累计天数不得超过开始日期到当天的天数', () => {
    expect(clampDaysCount(5, '2026-03-07', '2026-03-08')).toBe(2);
    expect(clampDaysCount(1, '2026-03-07', '2026-03-08')).toBe(1);
  });
});

