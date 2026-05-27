import { describe, expect, it } from 'vitest';
import {
  formatAIAssistantTaskPlanDateLabel,
  resolveAIAssistantRelativePlanDate,
} from './taskDateResolution';

describe('taskDateResolution', () => {
  it('formats task plan date labels as today, tomorrow, or the explicit date', () => {
    expect(formatAIAssistantTaskPlanDateLabel({
      isDailyPlan: false,
    }, '2026-05-08')).toBe('今天');
    expect(formatAIAssistantTaskPlanDateLabel({
      isDailyPlan: true,
    }, '2026-05-08')).toBe('明天');
    expect(formatAIAssistantTaskPlanDateLabel({
      isDailyPlan: false,
      planDate: '2026-05-12',
    }, '2026-05-08')).toBe('2026-05-12');
  });

  it('resolves common relative date phrases against the anchor date', () => {
    expect(resolveAIAssistantRelativePlanDate('昨天补饮食', '2026-05-08')).toBe('2026-05-07');
    expect(resolveAIAssistantRelativePlanDate('前天补睡眠', '2026-05-08')).toBe('2026-05-06');
    expect(resolveAIAssistantRelativePlanDate('昨晚补睡眠', '2026-05-08')).toBe('2026-05-07');
    expect(resolveAIAssistantRelativePlanDate('后天提交实验', '2026-05-08')).toBe('2026-05-10');
    expect(resolveAIAssistantRelativePlanDate('大后天复盘', '2026-05-08')).toBe('2026-05-11');
    expect(resolveAIAssistantRelativePlanDate('三天后交作业', '2026-05-08')).toBe('2026-05-11');
    expect(resolveAIAssistantRelativePlanDate('10天后答辩', '2026-05-08')).toBe('2026-05-18');
    expect(resolveAIAssistantRelativePlanDate('下周三找导师', '2026-05-08')).toBe('2026-05-13');
    expect(resolveAIAssistantRelativePlanDate('下下周一开组会', '2026-05-08')).toBe('2026-05-18');
  });

  it('resolves explicit month-day expressions to the nearest future date', () => {
    expect(resolveAIAssistantRelativePlanDate('5月12日交作业', '2026-05-08')).toBe('2026-05-12');
    expect(resolveAIAssistantRelativePlanDate('5-12 交作业', '2026-05-08')).toBe('2026-05-12');
    expect(resolveAIAssistantRelativePlanDate('12号提交材料', '2026-05-28')).toBe('2026-06-12');
    expect(resolveAIAssistantRelativePlanDate('1月3日返校', '2026-05-28')).toBe('2027-01-03');
  });
});
