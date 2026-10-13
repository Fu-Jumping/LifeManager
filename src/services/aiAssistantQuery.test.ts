// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { resolveAIAssistantQuery } from './aiAssistantQuery';
import type { DBData } from '../types';

const ACTIVE_DATE = '2026-05-24';
const YESTERDAY = '2026-05-23';

const createSnapshot = (
  overrides: Partial<DBData> = {},
): Pick<DBData, 'tasks' | 'sleepRecords' | 'dietRecords' | 'waterRecords'> => ({
  tasks: [
    {
      id: 'task-1',
      title: '统计页导出',
      status: 'todo',
      planDate: ACTIVE_DATE,
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-24T08:00:00.000Z',
      updatedAt: '2026-05-24T08:00:00.000Z',
    },
    {
      id: 'task-2',
      title: '已完成事项',
      status: 'completed',
      planDate: ACTIVE_DATE,
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-24T08:00:00.000Z',
      updatedAt: '2026-05-24T08:00:00.000Z',
    },
  ],
  sleepRecords: [
    {
      id: 'sleep-1',
      date: YESTERDAY,
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 4,
      tags: [],
      createdAt: '2026-05-23T08:00:00.000Z',
      updatedAt: '2026-05-23T08:00:00.000Z',
      deletedAt: null,
    },
  ],
  dietRecords: [
    {
      id: 'diet-1',
      date: ACTIVE_DATE,
      time: '12:00',
      type: 'lunch',
      name: '鸡胸肉沙拉',
      tags: [],
      createdAt: '2026-05-24T08:00:00.000Z',
      updatedAt: '2026-05-24T08:00:00.000Z',
      deletedAt: null,
    },
  ],
  waterRecords: [
    {
      id: 'water-1',
      date: ACTIVE_DATE,
      amount: 800,
      goal: 2000,
      goalUpdatedAt: '2026-05-24T08:00:00.000Z',
      intakes: [
        {
          intakeId: 'intake-1',
          time: '09:00',
          amount: 300,
          createdAt: '2026-05-24T08:00:00.000Z',
          updatedAt: '2026-05-24T08:00:00.000Z',
          deletedAt: null,
        },
        {
          intakeId: 'intake-2',
          time: '11:00',
          amount: 500,
          createdAt: '2026-05-24T08:00:00.000Z',
          updatedAt: '2026-05-24T08:00:00.000Z',
          deletedAt: null,
        },
      ],
      createdAt: '2026-05-24T08:00:00.000Z',
      updatedAt: '2026-05-24T08:00:00.000Z',
      deletedAt: null,
    },
  ],
  ...overrides,
});

describe('resolveAIAssistantQuery', () => {
  it('lists today tasks with status labels', () => {
    const result = resolveAIAssistantQuery({
      text: '今天有什么任务？',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('tasks');
    expect(result?.answer).toContain('共 2 个任务');
    expect(result?.answer).toContain('[待办] 统计页导出');
    expect(result?.answer).toContain('[已完成] 已完成事项');
  });

  it('answers remaining-task questions with filler words like 还', () => {
    const result = resolveAIAssistantQuery({
      text: '今天还有什么任务没完成？',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('tasks');
    expect(result?.date).toBe(ACTIVE_DATE);
    expect(result?.answer).toContain('[待办] 统计页导出');
  });

  it('anchors casual what-tomorrow questions to tomorrow tasks', () => {
    const tomorrow = '2026-05-25';
    const base = createSnapshot();
    const result = resolveAIAssistantQuery({
      text: '明天我要干嘛？',
      snapshot: {
        ...base,
        tasks: [
          ...base.tasks,
          {
            id: 'task-tomorrow',
            title: '班会',
            status: 'todo',
            planDate: tomorrow,
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-05-24T08:00:00.000Z',
            updatedAt: '2026-05-24T08:00:00.000Z',
          },
        ],
      },
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('tasks');
    expect(result?.date).toBe(tomorrow);
    expect(result?.answer).toContain('[待办] 班会');
    expect(result?.answer).not.toContain('统计页导出');
  });

  it('answers sleep questions for yesterday with duration and quality', () => {
    const result = resolveAIAssistantQuery({
      text: '昨天睡了多久？',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('sleep');
    expect(result?.date).toBe(YESTERDAY);
    expect(result?.answer).toContain('23:00 入睡');
    expect(result?.answer).toContain('8 小时');
    expect(result?.answer).toContain('4/5');
  });

  it('lists diet records for the requested date', () => {
    const result = resolveAIAssistantQuery({
      text: '今天吃了什么？',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('diet');
    expect(result?.answer).toContain('12:00 鸡胸肉沙拉');
  });

  it('summarizes water intake against the goal', () => {
    const result = resolveAIAssistantQuery({
      text: '今天喝了多少水？',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('water');
    expect(result?.answer).toContain('800ml');
    expect(result?.answer).toContain('2000ml');
  });

  it('returns null for write-style or unrelated texts so the action chain handles them', () => {
    expect(resolveAIAssistantQuery({
      text: '记录睡眠：23:30-07:00',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    })).toBeNull();

    expect(resolveAIAssistantQuery({
      text: '帮我写一段周报',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    })).toBeNull();
  });
});

describe('P2-3 anchored past-week queries', () => {
  const iso = (date: string) => `${date}T08:00:00.000Z`;
  const diet = (id: string, date: string, name: string, cost: number) => ({
    id,
    date,
    time: '12:20',
    type: 'lunch' as const,
    name,
    tags: [],
    cost,
    createdAt: iso(date),
    updatedAt: iso(date),
    deletedAt: null,
  });

  it('anchors last-Wednesday diet questions to the exact date (Q07)', () => {
    // ACTIVE_DATE 2026-05-24（周日）：上周三 = 2026-05-13。
    const result = resolveAIAssistantQuery({
      text: '上周三我吃了什么？',
      snapshot: createSnapshot({
        dietRecords: [diet('d1', '2026-05-13', '麻辣香锅', 22)],
      }),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('diet');
    expect(result?.date).toBe('2026-05-13');
    expect(result?.answer).toContain('麻辣香锅');
  });

  it('anchors the week-before-last Wednesday one more week back', () => {
    const result = resolveAIAssistantQuery({
      text: '上上周三吃了什么？',
      snapshot: createSnapshot({
        dietRecords: [diet('d1', '2026-05-06', '番茄牛肉面', 18)],
      }),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.date).toBe('2026-05-06');
    expect(result?.answer).toContain('番茄牛肉面');
  });

  it('summarizes last-week spend from diet cost fields with a real total (Q05)', () => {
    const result = resolveAIAssistantQuery({
      text: '我上周花销多少？',
      snapshot: createSnapshot({
        dietRecords: [
          diet('d1', '2026-05-13', '麻辣香锅', 22),
          diet('d2', '2026-05-14', '豆浆油条', 8),
        ],
      }),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('spend');
    expect(result?.answer).toContain('2026-05-11 至 2026-05-17');
    expect(result?.answer).toContain('30 元');
    expect(result?.answer).toContain('麻辣香锅 22元');
  });

  it('reports empty spend ranges honestly', () => {
    const result = resolveAIAssistantQuery({
      text: '上上周花销多少',
      snapshot: createSnapshot({ dietRecords: [] }),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('spend');
    expect(result?.answer).toContain('没有饮食花费记录');
  });

  it('keeps advisory and open recall questions off the fact-query path', () => {
    expect(resolveAIAssistantQuery({
      text: '最近睡眠怎么样，有什么建议',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    })).toBeNull();
    expect(resolveAIAssistantQuery({
      text: '上上周我干了啥',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    })).toBeNull();
  });
});
