// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { resolveAIAssistantQuery } from './aiAssistantQuery';
import type { DBData } from '../types';

const ACTIVE_DATE = '2026-05-24';
const YESTERDAY = '2026-05-23';

const createSnapshot = (
  overrides: Partial<DBData> = {},
): Pick<
  DBData,
  | 'tasks'
  | 'taskOccurrences'
  | 'habitRecords'
  | 'sleepRecords'
  | 'dietRecords'
  | 'waterRecords'
  | 'focusLogs'
  | 'habits'
  | 'courses'
  | 'courseExceptions'
  | 'semesters'
> => ({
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
  focusLogs: [],
  habits: [],
  habitRecords: [],
  taskOccurrences: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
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
    // 「最近哪几天睡得踏实」走 recall 链路（contextPack 睡眠提示词 + 逐日质量），
    // 查询分支不得用「最近」抢走建议/回顾类问句。
    expect(resolveAIAssistantQuery({
      text: '最近哪几天我睡得比较踏实',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    })).toBeNull();
  });
});

describe('focus / course / sleep-quality / weekly-diet queries', () => {
  const iso = (date: string) => `${date}T08:00:00.000Z`;

  const createCourseSnapshot = () => createSnapshot({
    semesters: [
      {
        id: 'semester-1',
        name: '2026 春季学期',
        startDate: '2026-05-11',
        totalWeeks: 18,
        isCurrent: true,
        createdAt: iso('2026-05-11'),
        updatedAt: iso('2026-05-11'),
        deletedAt: null,
      },
    ],
    courses: [
      {
        id: 'course-db',
        name: '数据库',
        teacher: '王老师',
        color: '#3b82f6',
        defaultLocation: 'A-301',
        semesterId: 'semester-1',
        createdAt: iso('2026-05-11'),
        updatedAt: iso('2026-05-11'),
        deletedAt: null,
        schedule: [
          {
            id: 'schedule-db',
            dayOfWeek: 3,
            startTime: '08:00',
            endTime: '09:35',
            weekType: 'all',
            startWeek: 1,
            endWeek: 18,
          },
        ],
      },
      {
        id: 'course-en',
        name: '大学英语',
        teacher: '李老师',
        color: '#10b981',
        defaultLocation: 'B-201',
        semesterId: 'semester-1',
        createdAt: iso('2026-05-11'),
        updatedAt: iso('2026-05-11'),
        deletedAt: null,
        schedule: [
          {
            id: 'schedule-en',
            dayOfWeek: 5,
            startTime: '10:00',
            endTime: '11:35',
            weekType: 'all',
            startWeek: 1,
            endWeek: 18,
          },
        ],
      },
    ],
  });

  it('answers next-Friday course questions with that day’s courses (Q12)', () => {
    // ACTIVE_DATE 2026-05-24（周日）：下周五 = 2026-05-29，大学英语在周五。
    const result = resolveAIAssistantQuery({
      text: '下周五有什么课？',
      snapshot: createCourseSnapshot(),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('course');
    expect(result?.date).toBe('2026-05-29');
    expect(result?.answer).toContain('2026-05-29');
    expect(result?.answer).toContain('大学英语');
    expect(result?.answer).toContain('10:00-11:35');
    expect(result?.answer).not.toContain('数据库');
  });

  it('answers bare today course questions with today’s list', () => {
    // ACTIVE_DATE 2026-05-24 是周日：没有课要如实说明，而不是答成其他日子。
    const result = resolveAIAssistantQuery({
      text: '今天有什么课',
      snapshot: createCourseSnapshot(),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('course');
    expect(result?.date).toBe(ACTIVE_DATE);
    expect(result?.answer).toContain('没有课程安排');
  });

  it('applies courseExceptions (cancel) for the queried day', () => {
    const snapshot = createCourseSnapshot();
    snapshot.courseExceptions = [
      {
        id: 'exception-1',
        courseId: 'course-en',
        originalDate: '2026-05-29',
        type: 'cancel',
        reason: '教师外出开会',
        createdAt: iso('2026-05-25'),
        updatedAt: iso('2026-05-25'),
        deletedAt: null,
      },
    ];

    const result = resolveAIAssistantQuery({
      text: '下周五有什么课？',
      snapshot,
      activeDate: ACTIVE_DATE,
    });

    expect(result?.answer).toContain('大学英语');
    expect(result?.answer).toContain('停课');
    expect(result?.answer).toContain('教师外出开会');
  });

  it('aggregates today focus minutes from focusLogs (Q10)', () => {
    const snapshot = createSnapshot({
      focusLogs: [
        {
          id: 'focus-1',
          date: ACTIVE_DATE,
          startTime: '14:00',
          endTime: '16:00',
          duration: 120,
          tag: '学习',
          createdAt: iso(ACTIVE_DATE),
          updatedAt: iso(ACTIVE_DATE),
          deletedAt: null,
        },
      ],
    });

    const result = resolveAIAssistantQuery({
      text: '我今天专注了多长时间？',
      snapshot,
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('focus');
    expect(result?.date).toBe(ACTIVE_DATE);
    expect(result?.answer).toContain('120 分钟');
    expect(result?.answer).toContain('14:00-16:00 学习');
  });

  it('reports focus questions honestly when no logs exist for the day', () => {
    const result = resolveAIAssistantQuery({
      text: '我今天专注了多长时间？',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('focus');
    expect(result?.answer).toContain('没有专注记录');
  });

  it('answers anchored sleep-quality questions with the single day (昨晚睡得踏实吗)', () => {
    const result = resolveAIAssistantQuery({
      text: '昨晚睡得踏实吗',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('sleep');
    expect(result?.date).toBe(YESTERDAY);
    expect(result?.answer).toContain('23:00 入睡');
    expect(result?.answer).toContain('4/5');
  });

  it('answers unanchored sleep-quality questions with 7-day per-day quality and average', () => {
    const result = resolveAIAssistantQuery({
      text: '睡得踏实吗',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('sleep');
    expect(result?.answer).toContain('近 7 天');
    expect(result?.answer).toContain('05-23 4分');
    expect(result?.answer).toContain('平均质量 4.0 / 5');
  });

  it('summarizes this-week diet records without leaking last week (Q15)', () => {
    // ACTIVE_DATE 2026-05-24（周日）：本周 = 2026-05-18 ~ 2026-05-24。
    const diet = (id: string, date: string, name: string) => ({
      id,
      date,
      time: '12:00',
      type: 'lunch' as const,
      name,
      tags: [],
      createdAt: iso(date),
      updatedAt: iso(date),
      deletedAt: null,
    });
    const result = resolveAIAssistantQuery({
      text: '这周我都吃了些什么？',
      snapshot: createSnapshot({
        dietRecords: [
          diet('diet-this-1', '2026-05-24', '鸡胸肉沙拉'),
          diet('diet-this-2', '2026-05-19', '番茄牛肉面'),
          diet('diet-last', '2026-05-13', '麻辣香锅'),
        ],
      }),
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('diet');
    expect(result?.answer).toContain('2026-05-18 至 2026-05-24');
    expect(result?.answer).toContain('鸡胸肉沙拉');
    expect(result?.answer).toContain('番茄牛肉面');
    expect(result?.answer).not.toContain('麻辣香锅');
  });
});

describe('recurring task and habit queries (第二轮包 1)', () => {
  const iso = (date: string) => `${date}T08:00:00.000Z`;

  it('includes today recurring occurrences in what-tasks-today answers (能力#1)', () => {
    // 周期任务自身没有 planDate（靠 recurringRule + startDate 展开当天 occurrence），
    // 旧的 planDate === activeDate 精确匹配会漏掉它、误答「没有任务」。
    const base = createSnapshot();
    const result = resolveAIAssistantQuery({
      text: '今天有什么任务？',
      snapshot: {
        ...base,
        tasks: [
          ...base.tasks,
          {
            id: 'task-recurring',
            title: '每日复盘',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-05-20T08:00:00.000Z',
            updatedAt: '2026-05-20T08:00:00.000Z',
            dateMode: 'recurring',
            startDate: '2026-05-20',
            recurringRule: { frequency: 'daily', interval: 1 },
          },
        ],
      },
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('tasks');
    expect(result?.answer).toContain('共 3 个任务');
    expect(result?.answer).toContain('[待办] 统计页导出');
    expect(result?.answer).toContain('[已完成] 已完成事项');
    expect(result?.answer).toContain('[待办] 每日复盘');
  });

  it('answers last check-in and recent coverage for a named habit (能力#5)', () => {
    const base = createSnapshot();
    const result = resolveAIAssistantQuery({
      text: '背单词习惯上次打卡是什么时候',
      snapshot: {
        ...base,
        habits: [
          {
            id: 'habit-words',
            title: '背单词',
            type: 'count',
            goal: 30,
            unit: '个',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: iso('2026-05-01'),
            deletedAt: null,
          },
        ],
        habitRecords: [
          {
            id: 'record-a',
            habitId: 'habit-words',
            date: '2026-05-22',
            value: 30,
            completed: true,
            createdAt: iso('2026-05-22'),
            deletedAt: null,
          },
          {
            id: 'record-b',
            habitId: 'habit-words',
            date: '2026-05-23',
            value: 30,
            completed: true,
            createdAt: iso('2026-05-23'),
            deletedAt: null,
          },
        ],
      },
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('habit');
    expect(result?.answer).toContain('背单词最近一次打卡是 2026-05-23');
    expect(result?.answer).toContain('已打卡 2 天');
    // 今天（05-24）还没过完，不计入缺失日。
    expect(result?.answer).toContain('未打卡：05-18、05-19、05-20、05-21');
  });

  it('answers aggregate check-in day counts for week-anchored habit questions', () => {
    // ACTIVE_DATE 2026-05-24（周日）：本周 = 2026-05-18 ~ 2026-05-24。
    const base = createSnapshot();
    const record = (id: string, habitId: string, date: string) => ({
      id,
      habitId,
      date,
      value: 1,
      completed: true,
      createdAt: iso(date),
      deletedAt: null as const,
    });
    const result = resolveAIAssistantQuery({
      text: '我这周打卡了几天',
      snapshot: {
        ...base,
        habits: [
          {
            id: 'habit-words',
            title: '背单词',
            type: 'count',
            goal: 30,
            unit: '个',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: iso('2026-05-01'),
            deletedAt: null,
          },
          {
            id: 'habit-run',
            title: '跑步',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: iso('2026-05-01'),
            deletedAt: null,
          },
        ],
        habitRecords: [
          record('record-1', 'habit-words', '2026-05-20'),
          record('record-2', 'habit-words', '2026-05-22'),
          record('record-3', 'habit-run', '2026-05-23'),
        ],
      },
      activeDate: ACTIVE_DATE,
    });

    expect(result?.topic).toBe('habit');
    expect(result?.answer).toContain('本周（2026-05-18 至 2026-05-24）已打卡 3 天');
    expect(result?.answer).toContain('最近一次打卡是 2026-05-23');
    expect(result?.answer).toContain('未打卡：05-18、05-19、05-21');
  });

  it('keeps check-in recording intents off the fact-query path (能力#5 反向)', () => {
    // 「帮我打卡」是录入/动作意图，不得被查询分支抢走。
    expect(resolveAIAssistantQuery({
      text: '帮我打卡背单词',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    })).toBeNull();
    expect(resolveAIAssistantQuery({
      text: '打卡运动 45 分钟',
      snapshot: createSnapshot(),
      activeDate: ACTIVE_DATE,
    })).toBeNull();
  });
});
