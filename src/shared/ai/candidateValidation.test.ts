import { describe, expect, it } from 'vitest';
import { validateAIAssistantCandidateForConfirm } from './candidateValidation';

describe('validateAIAssistantCandidateForConfirm', () => {
  it('requires explicit bedtime and wake time for sleep candidates', () => {
    expect(validateAIAssistantCandidateForConfirm('sleep', {
      bedtime: '23:30',
      wakeTime: '07:00',
    })).toMatchObject({ ok: true });

    expect(validateAIAssistantCandidateForConfirm('sleep', {
      bedtime: '23:30',
    })).toEqual({
      ok: false,
      reason: '缺少入睡和起床时间',
    });
  });

  it('requires a positive duration or a valid non-zero time range for focus candidates', () => {
    expect(validateAIAssistantCandidateForConfirm('focus', {
      duration: 30,
    })).toEqual({
      ok: false,
      reason: '缺少开始或结束时间',
    });

    expect(validateAIAssistantCandidateForConfirm('focus', {
      startTime: '10:00',
      endTime: '10:00',
    })).toEqual({
      ok: false,
      reason: '缺少有效时长',
    });
  });

  it('requires a non-empty name for diet candidates', () => {
    expect(validateAIAssistantCandidateForConfirm('diet', {
      name: '鸡胸肉沙拉',
    })).toMatchObject({ ok: true });

    expect(validateAIAssistantCandidateForConfirm('diet', {
      name: '   ',
    })).toEqual({
      ok: false,
      reason: '缺少饮食名称',
    });
  });

  it('requires a positive goal or at least one positive intake for water candidates', () => {
    expect(validateAIAssistantCandidateForConfirm('water', {
      goal: 2000,
      intakes: [],
    })).toMatchObject({ ok: true });

    expect(validateAIAssistantCandidateForConfirm('water', {
      intakes: [{ amount: 0 }],
    })).toEqual({
      ok: false,
      reason: '缺少可写入的饮水量',
    });
  });

  it('requires a selected habit and a non-negative value for habit record candidates', () => {
    expect(validateAIAssistantCandidateForConfirm('habitRecord', {
      selectedHabitId: 'habit-1',
      value: 1,
    })).toMatchObject({ ok: true });

    expect(validateAIAssistantCandidateForConfirm('habitRecord', {
      value: 1,
    })).toEqual({
      ok: false,
      reason: '缺少目标习惯',
    });
  });

  it('requires a complete frequency definition for habit candidates', () => {
    expect(validateAIAssistantCandidateForConfirm('habit', {
      title: '晚间拉伸',
      type: 'time',
      goal: 15,
      unit: '分钟',
      frequency: {
        type: 'weekly',
        days: [1, 3, 5],
      },
    })).toMatchObject({ ok: true });

    expect(validateAIAssistantCandidateForConfirm('habit', {
      title: '晚间拉伸',
      type: 'time',
      goal: 15,
      unit: '分钟',
      frequency: {
        type: 'weekly',
        days: [],
      },
    })).toEqual({
      ok: false,
      reason: '缺少重复频率',
    });
  });

  it('requires a numeric value for delta and absolute project progress candidates', () => {
    expect(validateAIAssistantCandidateForConfirm('projectProgress', {
      selectedTaskId: 'task-1',
      mode: 'delta',
      value: 2,
    })).toMatchObject({ ok: true });

    expect(validateAIAssistantCandidateForConfirm('projectProgress', {
      selectedTaskId: 'task-1',
      mode: 'absolute',
    })).toEqual({
      ok: false,
      reason: '缺少有效数值',
    });
  });

  it('requires at least one patch field for task update candidates', () => {
    expect(validateAIAssistantCandidateForConfirm('taskUpdate', {
      selectedTaskId: 'task-1',
      description: '补充目标',
    })).toMatchObject({ ok: true });

    expect(validateAIAssistantCandidateForConfirm('taskUpdate', {
      selectedTaskId: 'task-1',
    })).toEqual({
      ok: false,
      reason: '缺少可写入的变更',
    });
  });

  it('AI-14：拦截 0 分钟同刻睡眠及越界习惯 days', () => {
    expect(validateAIAssistantCandidateForConfirm('sleep', {
      bedtime: '23:30',
      wakeTime: '23:30',
    })).toEqual({
      ok: false,
      reason: '入睡和起床时间不能相同',
    });

    expect(validateAIAssistantCandidateForConfirm('habit', {
      title: '越界习惯',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'weekly', days: [7] },
    })).toEqual({
      ok: false,
      reason: '缺少重复频率',
    });

    expect(validateAIAssistantCandidateForConfirm('habit', {
      title: '越界月习惯',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'monthly', days: [0] },
    })).toEqual({
      ok: false,
      reason: '缺少重复频率',
    });
  });
});
