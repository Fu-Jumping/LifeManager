import { describe, expect, it } from 'vitest';
import {
  applyPendingCandidateFieldCarryOver,
  buildPendingCandidateRefs,
  mergePendingCandidateRefs,
} from './pendingCandidateCarryOver';
import type { AIAssistantParsePayload, AIChatPendingCandidateRef } from '../../types/ai';

const NOW = '2026-05-24T09:00:00.000Z';

const emptyPayload = (): AIAssistantParsePayload => ({
  tasks: [],
  taskUpdates: [],
  dietCandidates: [],
  habitCandidates: [],
  focusCandidates: [],
  projectProgressCandidates: [],
  weeklyReviewDrafts: [],
  memoryDrafts: [],
});

describe('会话级候选池（阶段 2 P4）', () => {
  it('buildPendingCandidateRefs：逐候选入池并生成摘要（S2）', () => {
    const payload = emptyPayload();
    payload.tasks = [
      { title: '组会', planDate: '2026-05-26', startTime: '09:00', isDailyPlan: false },
      { title: '交作业', isDailyPlan: false },
    ];
    payload.taskUpdates = [
      { targetHint: '组会', startTime: '10:30' },
    ];

    const refs = buildPendingCandidateRefs(payload, NOW);

    expect(refs).toHaveLength(3);
    expect(refs[0]).toMatchObject({ kind: 'tasks', index: 0 });
    expect(refs[0].summary).toContain('组会');
    expect(refs[0].summary).toContain('2026-05-26');
    expect(refs[1].summary).not.toContain('planDate');
    expect(refs[2]).toMatchObject({ kind: 'taskUpdates', index: 0 });
  });

  it('mergePendingCandidateRefs：同类型同摘要去重、保留最近 10 条（S2）', () => {
    const base: AIChatPendingCandidateRef = {
      kind: 'tasks',
      index: 0,
      payload: { title: 'A' },
      summary: '新建任务「A」',
      createdAt: NOW,
    };
    expect(mergePendingCandidateRefs([base], [{ ...base }])).toHaveLength(1);

    const eleven = Array.from({ length: 11 }, (_, index) => ({
      ...base,
      summary: `新建任务「A${index}」`,
    }));
    const merged = mergePendingCandidateRefs([], eleven);
    expect(merged).toHaveLength(10);
    expect(merged[0].summary).toBe('新建任务「A1」');
    expect(merged[9].summary).toBe('新建任务「A10」');
  });

  it('S4 MT08 形状：第二轮 taskUpdates 只改时间，planDate 从池中候选沿用', () => {
    const pool = buildPendingCandidateRefs(emptyPayload(), NOW);
    pool.push({
      kind: 'tasks',
      index: 0,
      payload: { title: '组会', planDate: '2026-05-26', startTime: '09:00', isDailyPlan: false },
      summary: '新建任务「组会」，planDate=2026-05-26，startTime=09:00',
      createdAt: NOW,
    });

    const payload = emptyPayload();
    payload.taskUpdates = [
      { targetHint: '组会', startTime: '10:30' },
    ];

    const next = applyPendingCandidateFieldCarryOver(payload, pool);

    expect(next.taskUpdates?.[0]).toMatchObject({
      targetHint: '组会',
      startTime: '10:30',
      planDate: '2026-05-26',
    });
    // 原载荷不被修改。
    expect(payload.taskUpdates?.[0].planDate).toBeUndefined();
  });

  it('S4 MT12 形状：taskUpdates 对 taskUpdates 池条目沿用日期', () => {
    const pool: AIChatPendingCandidateRef[] = [
      {
        kind: 'taskUpdates',
        index: 0,
        payload: { targetHint: '开题准备', planDate: '2026-10-14' },
        summary: '调整「开题准备」，planDate=2026-10-14',
        createdAt: NOW,
      },
    ];
    const payload = emptyPayload();
    payload.taskUpdates = [
      { targetHint: '开题准备', startTime: '14:00' },
    ];

    const next = applyPendingCandidateFieldCarryOver(payload, pool);

    expect(next.taskUpdates?.[0]).toMatchObject({
      targetHint: '开题准备',
      startTime: '14:00',
      planDate: '2026-10-14',
    });
  });

  it('S4 守卫：显式给出的字段不被覆盖；无命中/池为空时原样返回', () => {
    const pool: AIChatPendingCandidateRef[] = [
      {
        kind: 'tasks',
        index: 0,
        payload: { title: '组会', planDate: '2026-05-26', startTime: '09:00', isDailyPlan: false },
        summary: '新建任务「组会」',
        createdAt: NOW,
      },
    ];

    const explicit = emptyPayload();
    explicit.taskUpdates = [
      { targetHint: '组会', planDate: '2026-06-01', startTime: '11:00' },
    ];
    const nextExplicit = applyPendingCandidateFieldCarryOver(explicit, pool);
    expect(nextExplicit.taskUpdates?.[0]).toMatchObject({ planDate: '2026-06-01', startTime: '11:00' });

    const noMatch = emptyPayload();
    noMatch.taskUpdates = [{ targetHint: '别的任务', startTime: '10:00' }];
    expect(applyPendingCandidateFieldCarryOver(noMatch, pool)).toBe(noMatch);

    const emptyPool = emptyPayload();
    emptyPool.taskUpdates = [{ targetHint: '组会' }];
    expect(applyPendingCandidateFieldCarryOver(emptyPool, [])).toBe(emptyPool);
  });

  it('S4：tasks 新候选同实体命中时沿用空日期字段', () => {
    const pool: AIChatPendingCandidateRef[] = [
      {
        kind: 'tasks',
        index: 0,
        payload: { title: '交周报', planDate: '2026-05-25', isDailyPlan: false },
        summary: '新建任务「交周报」，planDate=2026-05-25',
        createdAt: NOW,
      },
    ];
    const payload = emptyPayload();
    payload.tasks = [{ title: '交周报', isDailyPlan: false }];

    const next = applyPendingCandidateFieldCarryOver(payload, pool);

    expect(next.tasks[0]).toMatchObject({ title: '交周报', planDate: '2026-05-25' });
  });
});

describe('包3 G8：睡眠/饮水单候选跨轮日期沿用（指代守卫）', () => {
  const poolWithSleepAndWater = (): AIChatPendingCandidateRef[] => [
    {
      kind: 'sleepCandidate',
      index: 0,
      payload: { date: '2026-05-23', bedTime: '23:00', wakeTime: '07:00' },
      summary: '睡眠候选：2026-05-23',
      createdAt: NOW,
    },
    {
      kind: 'waterCandidate',
      index: 0,
      payload: { date: '2026-05-23', amount: 500, goal: 2000 },
      summary: '饮水候选：2026-05-23',
      createdAt: NOW,
    },
  ];

  it('本轮命中指代词且 date 为空时沿用池日期', () => {
    const payload = emptyPayload();
    payload.sleepCandidate = { bedTime: '23:30', wakeTime: '07:10' };

    const next = applyPendingCandidateFieldCarryOver(
      payload,
      poolWithSleepAndWater(),
      { userText: '昨晚那个睡眠改成 8 小时' },
    );

    expect(next.sleepCandidate?.date).toBe('2026-05-23');
  });

  it('无指代词时不沿用（今天的喝水不能记到昨天）', () => {
    const payload = emptyPayload();
    payload.waterCandidate = { amount: 300, goal: 2000 };

    const next = applyPendingCandidateFieldCarryOver(
      payload,
      poolWithSleepAndWater(),
      { userText: '刚才喝了 300ml 水' },
    );

    expect(next.waterCandidate?.date).toBeUndefined();
  });

  it('显式日期绝不覆盖；未传 userText 时行为不变', () => {
    const payload = emptyPayload();
    payload.waterCandidate = { date: '2026-05-24', amount: 300, goal: 2000 };

    const explicit = applyPendingCandidateFieldCarryOver(
      payload,
      poolWithSleepAndWater(),
      { userText: '之前那个改成 200ml' },
    );
    expect(explicit.waterCandidate?.date).toBe('2026-05-24');

    const legacy = applyPendingCandidateFieldCarryOver(payload, poolWithSleepAndWater());
    expect(legacy.waterCandidate?.date).toBe('2026-05-24');
  });
});
