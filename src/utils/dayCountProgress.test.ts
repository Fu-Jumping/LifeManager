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

  it('忽略起始日期和目标日期的时分秒部分', () => {
    expect(maxDaysInclusive('2026-03-07T18:00:00', '2026-03-08T06:00:00')).toBe(2);
    expect(clampDaysCount(3, '2026-03-07T18:00:00', '2026-03-08')).toBe(2);
  });

  it('T07-07: 按纯公历 UTC 日差计算，跨夏令时月份仍准确', () => {
    expect(maxDaysInclusive('2026-03-01', '2026-03-31')).toBe(31);
    expect(maxDaysInclusive('2026-03-08', '2026-03-09')).toBe(2);
    expect(maxDaysInclusive('2026-03-10', '2026-03-09')).toBe(0);
  });
});

