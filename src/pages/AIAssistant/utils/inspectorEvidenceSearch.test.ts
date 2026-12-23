import { describe, expect, it } from 'vitest';
import type { DBData } from '../../../types';
import { searchLocalEvidence } from './inspectorEvidenceSearch';

const makeSnapshot = (): Partial<DBData> => ({
  tasks: [
    {
      id: 't-1',
      title: '高数错题整理',
      description: '复习极限与中值定理错题',
      planDate: '2026-12-20',
      status: 'todo',
      createdAt: '2026-12-18T08:00:00.000Z',
      updatedAt: '2026-12-18T08:00:00.000Z',
    },
    {
      id: 't-deleted',
      title: '已删除高数任务',
      planDate: '2026-12-20',
      status: 'todo',
      deletedAt: '2026-12-19T08:00:00.000Z',
      createdAt: '2026-12-18T08:00:00.000Z',
      updatedAt: '2026-12-19T08:00:00.000Z',
    },
  ] as DBData['tasks'],
  journals: {
    '2026-12-19': {
      date: '2026-12-19',
      lifeLog: '上午完成了高数真题，晚上睡前有点焦虑。',
      mood: '平静',
      updatedAt: '2026-12-19T22:00:00.000Z',
    },
  } as DBData['journals'],
  weeklyReviews: [
    {
      id: 'wr-1',
      startDate: '2026-12-14',
      endDate: '2026-12-20',
      content: '本周高数复习和睡眠节奏有进步',
      createdAt: '2026-12-20T18:00:00.000Z',
      updatedAt: '2026-12-20T18:00:00.000Z',
    },
  ] as DBData['weeklyReviews'],
  sleepRecords: [
    {
      id: 'sl-1',
      date: '2026-12-19',
      bedTime: '23:20',
      wakeTime: '07:00',
      duration: 460,
      quality: 4,
      memo: '睡前喝了温水，睡眠质量不错',
      tags: ['早睡'],
      createdAt: '2026-12-19T07:05:00.000Z',
      updatedAt: '2026-12-19T07:05:00.000Z',
    },
  ] as DBData['sleepRecords'],
  dietRecords: [
    {
      id: 'dr-1',
      date: '2026-12-19',
      time: '12:10',
      type: 'lunch',
      name: '鸡胸肉沙拉',
      tags: ['high-protein', 'healthy'],
      createdAt: '2026-12-19T12:10:00.000Z',
      updatedAt: '2026-12-19T12:10:00.000Z',
    },
  ] as DBData['dietRecords'],
  habits: [
    {
      id: 'hb-1',
      title: '每日背诵高数公式',
      type: 'time',
      goal: 15,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    },
    {
      id: 'hb-archived',
      title: '已归档高数习惯',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: true,
      createdAt: '2026-11-01T08:00:00.000Z',
      updatedAt: '2026-11-01T08:00:00.000Z',
    },
  ] as DBData['habits'],
});

describe('searchLocalEvidence', () => {
  it('returns empty items for blank query or missing snapshot', () => {
    expect(searchLocalEvidence(makeSnapshot(), '   ')).toEqual({ query: '', items: [] });
    expect(searchLocalEvidence(null, '高数')).toEqual({ query: '高数', items: [] });
  });

  it('matches active records across all 6 local domains while excluding soft-deleted and archived entries', () => {
    const result = searchLocalEvidence(makeSnapshot(), '高数');
    expect(result.query).toBe('高数');
    expect(result.items.map((item) => item.id)).toEqual([
      'task:t-1',
      'weeklyReview:wr-1',
      'journal:2026-12-19',
      'habit:hb-1',
    ]);
    expect(result.items.some((item) => item.id === 'task:t-deleted')).toBe(false);
    expect(result.items.some((item) => item.id === 'habit:hb-archived')).toBe(false);

    const sleepRes = searchLocalEvidence(makeSnapshot(), '早睡');
    expect(sleepRes.items.map((item) => item.id)).toEqual(['sleep:sl-1']);

    const dietRes = searchLocalEvidence(makeSnapshot(), '鸡胸肉');
    expect(dietRes.items.map((item) => item.id)).toEqual(['diet:dr-1']);
  });

  it('ranks multi-token matches higher and respects limit', () => {
    const result = searchLocalEvidence(makeSnapshot(), '高数 错题', { limit: 2 });
    expect(result.items).toHaveLength(2);
    expect(result.items[0]?.id).toBe('task:t-1');
    expect(result.items[0]?.excerpt).toContain('错题');
  });
});
