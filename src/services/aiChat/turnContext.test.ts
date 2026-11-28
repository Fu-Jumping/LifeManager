import { describe, expect, it } from 'vitest';
import { deriveTurnContext } from './turnContext';

describe('turnContext（阶段 3 R3：可序列化会话运行时接口）', () => {
  it('deriveTurnContext：字段齐备时全量携带；缺省字段不出现（旧调用方兼容）', () => {
    const full = deriveTurnContext({
      previousRouteId: 'capture',
      contextClearedAt: '2026-05-24T09:00:00.000Z',
      recentCandidates: [{
        kind: 'tasks',
        index: 0,
        payload: { title: '组会', isDailyPlan: false },
        summary: '新建任务「组会」',
        createdAt: '2026-05-24T09:00:00.000Z',
      }],
      pendingClarificationCount: 2,
    });
    expect(full).toEqual({
      lastIntent: 'capture',
      contextClearedAt: '2026-05-24T09:00:00.000Z',
      recentCandidates: [expect.objectContaining({ kind: 'tasks' })],
      pendingClarificationCount: 2,
    });
    expect(Object.keys(full)).toEqual([
      'lastIntent',
      'contextClearedAt',
      'recentCandidates',
      'pendingClarificationCount',
    ]);

    const empty = deriveTurnContext({});
    expect(empty).toEqual({});
  });

  it('可序列化：JSON round-trip 无损（迁宿主合同）', () => {
    const context = deriveTurnContext({
      previousRouteId: 'local-query',
      contextClearedAt: null,
      recentCandidates: [],
    });
    expect(JSON.parse(JSON.stringify(context))).toEqual(context);
  });
});
