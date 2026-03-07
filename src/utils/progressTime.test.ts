import { describe, it, expect } from 'vitest';
import { fromMinutes, timeUnitToMinutesFactor, toMinutes } from './progressTime';

describe('progressTime', () => {
  it('小时换算为分钟', () => {
    expect(timeUnitToMinutesFactor('小时')).toBe(60);
    expect(toMinutes(1, '小时')).toBe(60);
    expect(fromMinutes(60, '小时')).toBe(1);
  });

  it('分钟保持不变', () => {
    expect(timeUnitToMinutesFactor('分钟')).toBe(1);
    expect(toMinutes(30, '分钟')).toBe(30);
    expect(fromMinutes(30, '分钟')).toBe(30);
  });
});

