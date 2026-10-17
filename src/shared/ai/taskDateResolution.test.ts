import { describe, expect, it } from 'vitest';
import {
  applyAIAssistantTaskPlanDateResolution,
  formatAIAssistantTaskPlanDateLabel,
  resolveAIAssistantRelativePlanDate,
} from './taskDateResolution';
import type { AIAssistantParsePayload } from '../../types/ai';

const createPayload = (
  tasks: AIAssistantParsePayload['tasks'],
): AIAssistantParsePayload => ({
  clarifications: [],
  clarificationQuestions: [],
  tasks,
  taskUpdates: [],
  dailySummaryDraft: null,
  weeklyReviewDraft: null,
  sleepCandidate: null,
  focusCandidates: [],
  dietCandidates: [],
  habitRecordCandidates: [],
  habitCandidates: [],
  waterCandidate: null,
  unclassifiedText: '',
});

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

describe('taskDateResolution P2-3: bare weekday and eval case anchoring', () => {
  it('resolves bare weekday words to the nearest upcoming occurrence including today', () => {
    // 2026-10-12 是周一：本周五=10-16、本周日=10-18。
    expect(resolveAIAssistantRelativePlanDate('周日晚', '2026-10-12')).toBe('2026-10-18');
    expect(resolveAIAssistantRelativePlanDate('周五理发', '2026-10-12')).toBe('2026-10-16');
    // 已过的星期几滚到下一周。
    expect(resolveAIAssistantRelativePlanDate('周三交', '2026-10-16')).toBe('2026-10-21');
    expect(resolveAIAssistantRelativePlanDate('星期天打篮球', '2026-10-16')).toBe('2026-10-18');
  });

  it('keeps next-week weekday ahead of the bare weekday fallback (R14)', () => {
    expect(resolveAIAssistantRelativePlanDate('下周五之前要把简历改完', '2026-10-12')).toBe('2026-10-23');
    expect(resolveAIAssistantRelativePlanDate('下周三前完成数学作业', '2026-10-12')).toBe('2026-10-21');
  });

  it('bumps explicit month-day dates to the next future occurrence (R16)', () => {
    expect(resolveAIAssistantRelativePlanDate('5月1日回家', '2026-10-12')).toBe('2027-05-01');
  });

  it('does not fabricate a date for vague expressions (R19)', () => {
    expect(resolveAIAssistantRelativePlanDate('明年3月初返校', '2026-10-12')).toBeNull();
    expect(resolveAIAssistantRelativePlanDate('月底之前交总结', '2026-10-12')).toBeNull();
  });
});

describe('taskDateResolution weekend words (R26)', () => {
  it('resolves 这周末/周末 to this week Saturday with a Monday anchor', () => {
    // 2026-10-12 是周一：本周六 = 10-17。
    expect(resolveAIAssistantRelativePlanDate('这周末交房租', '2026-10-12')).toBe('2026-10-17');
    expect(resolveAIAssistantRelativePlanDate('周末买电池', '2026-10-12')).toBe('2026-10-17');
    expect(resolveAIAssistantRelativePlanDate('本周末大扫除', '2026-10-12')).toBe('2026-10-17');
  });

  it('keeps the weekend on the anchor day when the anchor is already Saturday', () => {
    expect(resolveAIAssistantRelativePlanDate('这周末交房租', '2026-10-17')).toBe('2026-10-17');
  });

  it('resolves 下周末 to next week Saturday (R26)', () => {
    expect(resolveAIAssistantRelativePlanDate('下周末去爬山', '2026-10-12')).toBe('2026-10-24');
    expect(resolveAIAssistantRelativePlanDate('下周末', '2026-10-17')).toBe('2026-10-24');
  });

  it('keeps existing weekday words ahead of the weekend fallback', () => {
    // 下周六（下周的周六）先于周末兜底命中：10-24，不被周末分支吞掉。
    expect(resolveAIAssistantRelativePlanDate('下周六取快递', '2026-10-12')).toBe('2026-10-24');
    expect(resolveAIAssistantRelativePlanDate('明天交作业', '2026-10-12')).toBe('2026-10-13');
  });
});

describe('taskDateResolution user-text anchor cross validation (R35)', () => {
  it('overrides a model-computed ISO planDate with the raw user text anchor when the title has no date word', () => {
    // R35 实测失败形状：候选 title=交实验报告（无日期词），模型自算错误 ISO
    // 2026-10-23 经 planDate 兜底原样通过；原始用户输入含裸「周五」应为 10-16。
    const payload = createPayload([
      {
        title: '交实验报告',
        planDate: '2026-10-23',
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '周五下午4点交实验报告',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-16');
  });

  it('resolves task update candidates against the raw user text anchor', () => {
    const payload = createPayload([]);
    payload.taskUpdates = [
      { targetHint: '实验报告', planDate: '2026-10-23' },
    ];

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '周五下午4点交实验报告',
    });

    expect(resolved.taskUpdates[0]?.planDate).toBe('2026-10-16');
  });

  it('keeps the candidate ISO planDate untouched when the user text has no date words', () => {
    const payload = createPayload([
      {
        title: '整理衣柜',
        planDate: '2026-10-23',
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '帮我把家里收拾一下',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-23');
  });

  it('stays backward compatible when userText is not provided', () => {
    const payload = createPayload([
      {
        title: '交实验报告',
        planDate: '2026-10-23',
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12');

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-23');
  });
});
