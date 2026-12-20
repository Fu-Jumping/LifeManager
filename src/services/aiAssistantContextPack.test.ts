import { describe, expect, it } from 'vitest';
import {
  buildAIAssistantContextPack,
  searchAIAssistantContextPack,
} from './aiAssistantContextPack';
import { resolveRecallDateRange } from '../shared/ai/recallDateRange';
import type { AIMemoryCard } from '../types/ai';
import type { DBData } from '../types';

const createSnapshot = (): DBData => ({
  tasks: [
    {
      id: 'task-1',
      title: 'Review course notes at night',
      status: 'todo',
      scene: 'study',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-04-17T09:00:00.000Z',
      updatedAt: '2026-04-18T08:00:00.000Z',
      planDate: '2026-04-18',
    },
  ],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-04-18': {
      date: '2026-04-18',
      lifeLog: 'After 11pm I no longer want to do difficult work.',
      updatedAt: '2026-04-18T08:30:00.000Z',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [
    {
      id: 'review-1',
      startDate: '2026-04-13',
      endDate: '2026-04-19',
      content: 'Course progress was okay this week, but late-night focus dropped a lot.',
      nextWeekPlan: 'Break course work down on Monday first.',
      createdAt: '2026-04-18T08:00:00.000Z',
      updatedAt: '2026-04-18T08:00:00.000Z',
      deletedAt: null,
    },
  ],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
});

describe('aiAssistantContextPack', () => {
  it('includes active memories in the context summary and evidence set', () => {
    const memories: AIMemoryCard[] = [
      {
        id: 'memory-active-1',
        kind: 'stable_constraint',
        status: 'active',
        title: 'No heavy work after 11pm',
        summary: 'After 23:00, the user is better suited for light tasks.',
        confidence: 0.9,
        riskLevel: 'low',
        sourceRefs: [],
        createdAt: '2026-04-18T09:00:00.000Z',
        updatedAt: '2026-04-18T09:00:00.000Z',
        deletedAt: null,
        lastConfirmedAt: '2026-04-18T09:00:00.000Z',
        lastUsedAt: null,
      },
      {
        id: 'memory-pending-1',
        kind: 'routine',
        status: 'pending',
        title: 'Monday weekly planning',
        summary: 'Awaiting confirmation.',
        confidence: 0.6,
        riskLevel: 'medium',
        sourceRefs: [],
        createdAt: '2026-04-18T09:00:00.000Z',
        updatedAt: '2026-04-18T09:00:00.000Z',
        deletedAt: null,
        lastConfirmedAt: null,
        lastUsedAt: null,
      },
    ];

    const pack = buildAIAssistantContextPack(createSnapshot(), {
      source: 'daily-summary',
      activeDate: '2026-04-18',
      memories,
    });

    expect(pack.activeMemories.map((item) => item.id)).toEqual(['memory-active-1']);
    expect(pack.summary).toContain('No heavy work after 11pm');
    expect(pack.evidence.some((item) => item.id === 'memory:memory-active-1')).toBe(true);
    expect(pack.evidence.some((item) => item.id === 'journal:2026-04-18:lifeLog')).toBe(true);
    expect(pack.evidence.some((item) => item.id === 'weekly-review:review-1')).toBe(true);
  });

  it('uses resolved recurring occurrences as task evidence instead of exposing the recurring rule task as a dated task', () => {
    const snapshot = createSnapshot();
    snapshot.tasks = [
      {
        id: 'recurring-study',
        title: 'Daily course review',
        status: 'todo',
        scene: 'study',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-16T09:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
        dateMode: 'recurring',
        startDate: '2026-04-16',
        recurringRule: {
          frequency: 'daily',
          interval: 1,
        },
      },
    ];
    snapshot.taskOccurrences = [
      {
        id: 'recurring-study:2026-04-18',
        taskId: 'recurring-study',
        occurrenceDate: '2026-04-18',
        statusOverride: 'completed',
        createdAt: '2026-04-18T08:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'daily-summary',
      activeDate: '2026-04-18',
      memories: [],
    });

    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'task:recurring-study:2026-04-18',
        sourceType: 'task',
        title: 'Daily course review',
        summary: expect.stringContaining('completed'),
        date: '2026-04-18',
      }),
    ]));
    expect(pack.evidence.some((item) => item.id === 'task:recurring-study')).toBe(false);
  });

  it('prefers active memory evidence when searching recall context', () => {
    const pack = buildAIAssistantContextPack(createSnapshot(), {
      source: 'task-manager',
      activeDate: '2026-04-18',
      memories: [
        {
          id: 'memory-active-1',
          kind: 'stable_constraint',
          status: 'active',
          title: 'No heavy work after 11pm',
          summary: 'After 23:00, the user is better suited for light tasks.',
          confidence: 0.9,
          riskLevel: 'low',
          sourceRefs: [],
          createdAt: '2026-04-18T09:00:00.000Z',
          updatedAt: '2026-04-18T09:00:00.000Z',
          deletedAt: null,
          lastConfirmedAt: '2026-04-18T09:00:00.000Z',
          lastUsedAt: null,
        },
      ],
    });

    const result = searchAIAssistantContextPack(pack, 'night heavy work');

    expect(result.matchedEvidence[0]?.id).toBe('memory:memory-active-1');
    expect(result.summary).toMatchObject({
      confidence: 'high',
      dominantSource: 'mixed',
      confirmedMemoryCount: 1,
    });
    expect(result.summary.rationale).toContain('以下回答同时参考了已确认记忆与历史记录');
    expect(result.answer).toContain('结论：');
    expect(result.answer).toContain('已确认记忆 + 历史记录共同支撑');
    expect(result.answer).toContain('依据分层：');
    expect(result.answer).toContain('No heavy work after 11pm');
    expect(result.citations[0]?.evidenceId).toBe('memory:memory-active-1');
  });

  it('includes course evidence so recall can answer course-related queries', () => {
    const snapshot = createSnapshot();
    snapshot.semesters = [
      {
        id: 'semester-1',
        name: '2026 春季学期',
        startDate: '2026-02-23',
        totalWeeks: 18,
        isCurrent: true,
        createdAt: '2026-02-20T08:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
        deletedAt: null,
      },
    ];
    snapshot.courses = [
      {
        id: 'course-1',
        name: '高等数学',
        teacher: '王老师',
        color: '#1677ff',
        defaultLocation: 'A-301',
        semesterId: 'semester-1',
        createdAt: '2026-02-20T08:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
        deletedAt: null,
        schedule: [
          {
            id: 'schedule-1',
            dayOfWeek: 1,
            startTime: '08:00',
            endTime: '09:40',
            location: 'A-301',
            weekType: 'all',
            startWeek: 1,
            endWeek: 18,
          },
        ],
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'calendar',
      activeDate: '2026-04-18',
      memories: [],
    });

    const result = searchAIAssistantContextPack(pack, '高等数学 王老师 A-301');

    expect(result.matchedEvidence[0]?.id).toBe('course:course-1');
    expect(result.summary).toMatchObject({
      confidence: 'low',
      dominantSource: 'history-only',
      confirmedMemoryCount: 0,
    });
    expect(result.summary.rationale).toContain('当前没有命中已确认记忆');
    expect(result.answer).toContain('结论：');
    expect(result.answer).toContain('仅基于历史记录推断');
    expect(result.answer).toContain('高等数学');
    expect(result.citations[0]?.evidenceId).toBe('course:course-1');
  });

  it('adds academic overview and course focus summaries for coach-style study context', () => {
    const snapshot = createSnapshot();
    snapshot.semesters = [
      {
        id: 'semester-1',
        name: '2026 春季学期',
        startDate: '2026-02-23',
        totalWeeks: 18,
        isCurrent: true,
        createdAt: '2026-02-20T08:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
        deletedAt: null,
      },
    ];
    snapshot.courses = [
      {
        id: 'course-1',
        name: '高等数学',
        teacher: '王老师',
        color: '#1677ff',
        defaultLocation: 'A-301',
        semesterId: 'semester-1',
        createdAt: '2026-02-20T08:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
        deletedAt: null,
        schedule: [
          {
            id: 'schedule-1',
            dayOfWeek: 1,
            startTime: '08:00',
            endTime: '09:40',
            location: 'A-301',
            weekType: 'all',
            startWeek: 1,
            endWeek: 18,
          },
        ],
      },
    ];
    snapshot.tasks = [
      {
        id: 'task-study-1',
        title: '复习高等数学第 3 章',
        description: '整理高数错题并补公式',
        status: 'todo',
        scene: 'study',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-17T09:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
        planDate: '2026-04-20',
      },
      {
        id: 'task-study-2',
        title: '准备高等数学周五测验提醒',
        status: 'todo',
        scene: 'study',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-17T10:00:00.000Z',
        updatedAt: '2026-04-18T09:00:00.000Z',
        planDate: '2026-04-24',
      },
    ];
    snapshot.weeklyReviews = [
      {
        id: 'review-1',
        startDate: '2026-04-13',
        endDate: '2026-04-19',
        content: '这周高等数学推进偏慢，需要补整理错题。',
        nextWeekPlan: '下周先补高数第 3 章，再准备周五测验。',
        createdAt: '2026-04-18T08:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
        deletedAt: null,
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'calendar',
      activeDate: '2026-04-19',
      memories: [],
    });

    expect(pack.summary).toContain('academic overview:');
    expect(pack.summary).toContain('高等数学');
    expect(pack.summary).toContain('open study tasks 2');
    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceType: 'systemSummary',
        title: '学业概览',
      }),
      expect.objectContaining({
        sourceType: 'systemSummary',
        title: '近期学习任务重点',
      }),
      expect.objectContaining({
        sourceType: 'systemSummary',
        title: '高等数学 推进线索',
      }),
    ]));
  });

  it('prefers stronger phrase matches over weak partial hits', () => {
    const snapshot = createSnapshot();
    snapshot.tasks = [
      {
        id: 'task-strong',
        title: 'Course review Monday checklist',
        status: 'todo',
        scene: 'study',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-16T08:00:00.000Z',
        updatedAt: '2026-04-16T08:00:00.000Z',
        planDate: '2026-04-16',
      },
      {
        id: 'task-weak',
        title: 'Course arrangement',
        status: 'todo',
        scene: 'study',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-18T08:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
        planDate: '2026-04-18',
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'task-manager',
      activeDate: '2026-04-14',
      memories: [],
    });

    const result = searchAIAssistantContextPack(pack, 'course review monday');

    expect(result.matchedEvidence[0]?.id).toBe('task:task-strong');
    expect(result.citations[0]?.evidenceId).toBe('task:task-strong');
  });

  it('prefers newer evidence when match strength is otherwise similar', () => {
    const snapshot = createSnapshot();
    snapshot.journals = {
      '2026-04-16': {
        date: '2026-04-16',
        lifeLog: 'Course review focused on algebra and weekly exercises.',
        updatedAt: '2026-04-16T08:30:00.000Z',
      },
      '2026-04-18': {
        date: '2026-04-18',
        lifeLog: 'Course review focused on algebra and weekly exercises.',
        updatedAt: '2026-04-18T08:30:00.000Z',
      },
    };

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'daily-summary',
      activeDate: '2026-04-18',
      memories: [],
    });

    const result = searchAIAssistantContextPack(pack, 'course review algebra');

    expect(result.matchedEvidence[0]?.id).toBe('journal:2026-04-18:lifeLog');
    expect(result.matchedEvidence[1]?.id).toBe('journal:2026-04-16:lifeLog');
  });

  it('applies source priority after text score ties', () => {
    const result = searchAIAssistantContextPack(
      {
        source: 'ai-assistant',
        summary: '',
        activeMemories: [],
        evidence: [
          {
            id: 'memory:1',
            sourceType: 'memory',
            sourceId: 'memory-1',
            title: 'algebra evidence',
            summary: 'algebra evidence',
            date: '2026-04-18',
          },
          {
            id: 'weekly-review:1',
            sourceType: 'weeklyReview',
            sourceId: 'review-1',
            title: 'algebra evidence',
            summary: 'algebra evidence',
            date: '2026-04-18',
          },
          {
            id: 'course:1',
            sourceType: 'course',
            sourceId: 'course-1',
            title: 'algebra evidence',
            summary: 'algebra evidence',
            date: '2026-04-18',
          },
          {
            id: 'task:1',
            sourceType: 'task',
            sourceId: 'task-1',
            title: 'algebra evidence',
            summary: 'algebra evidence',
            date: '2026-04-18',
          },
          {
            id: 'journal:1',
            sourceType: 'journal',
            sourceId: 'journal-1',
            title: 'algebra evidence',
            summary: 'algebra evidence',
            date: '2026-04-18',
          },
          {
            id: 'sleep:1',
            sourceType: 'sleepRecord',
            sourceId: 'sleep-1',
            title: 'algebra evidence',
            summary: 'algebra evidence',
            date: '2026-04-18',
          },
          {
            id: 'water:1',
            sourceType: 'waterRecord',
            sourceId: 'water-1',
            title: 'algebra evidence',
            summary: 'algebra evidence',
            date: '2026-04-18',
          },
          {
            id: 'system:1',
            sourceType: 'systemSummary',
            sourceId: 'system-1',
            title: 'algebra evidence',
            summary: 'algebra evidence',
            date: '2026-04-18',
          },
        ],
      },
      'algebra evidence',
    );

    expect(result.matchedEvidence.map((item) => item.id)).toEqual([
      'memory:1',
      'weekly-review:1',
      'course:1',
      'task:1',
      'journal:1',
    ]);
  });

  it('returns confirmed-memory template when only active memory evidence matches', () => {
    const result = searchAIAssistantContextPack(
      {
        source: 'ai-assistant',
        summary: '',
        activeMemories: [],
        evidence: [
          {
            id: 'memory:1',
            sourceType: 'memory',
            sourceId: 'memory-1',
            title: 'No heavy work after 11pm',
            summary: 'After 23:00, the user is better suited for light tasks.',
            date: '2026-04-18',
          },
        ],
      },
      '11pm',
    );

    expect(result.summary.dominantSource).toBe('confirmed-memory');
    expect(result.answer).toContain('结论：');
    expect(result.answer).toContain('主要来自已确认记忆');
  });

  it('returns none template when no evidence can support the query', () => {
    const pack = buildAIAssistantContextPack(createSnapshot(), {
      source: 'daily-summary',
      activeDate: '2026-04-18',
      memories: [],
    });

    const result = searchAIAssistantContextPack(pack, 'completely unmatched query');

    expect(result.summary.dominantSource).toBe('none');
    expect(result.answer).toContain('没有足够依据');
    expect(result.citations).toEqual([]);
    expect(result.matchedEvidence).toEqual([]);
  });

  it('adds 7-day wellness trend summaries anchored by activeDate', () => {
    const snapshot = createSnapshot();
    snapshot.sleepRecords = [
      {
        id: 'sleep-outside-window',
        date: '2026-04-12',
        bedTime: '23:20',
        wakeTime: '07:40',
        duration: 500,
        quality: 5,
        tags: [],
        createdAt: '2026-04-12T08:00:00.000Z',
        updatedAt: '2026-04-12T08:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sleep-1',
        date: '2026-04-13',
        bedTime: '01:20',
        wakeTime: '07:50',
        duration: 390,
        quality: 3,
        tags: [],
        createdAt: '2026-04-13T08:00:00.000Z',
        updatedAt: '2026-04-13T08:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sleep-2',
        date: '2026-04-16',
        bedTime: '00:40',
        wakeTime: '08:10',
        duration: 450,
        quality: 4,
        tags: [],
        createdAt: '2026-04-16T08:00:00.000Z',
        updatedAt: '2026-04-16T08:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sleep-3',
        date: '2026-04-19',
        bedTime: '01:40',
        wakeTime: '07:40',
        duration: 360,
        quality: 2,
        tags: [],
        createdAt: '2026-04-19T08:00:00.000Z',
        updatedAt: '2026-04-19T08:00:00.000Z',
        deletedAt: null,
      },
    ];
    snapshot.waterRecords = [
      {
        id: 'water-1',
        date: '2026-04-13',
        amount: 1200,
        goal: 2000,
        goalUpdatedAt: '2026-04-13T08:00:00.000Z',
        createdAt: '2026-04-13T08:00:00.000Z',
        updatedAt: '2026-04-13T08:00:00.000Z',
        deletedAt: null,
        intakes: [],
      },
      {
        id: 'water-2',
        date: '2026-04-18',
        amount: 2100,
        goal: 2000,
        goalUpdatedAt: '2026-04-18T08:00:00.000Z',
        createdAt: '2026-04-18T08:00:00.000Z',
        updatedAt: '2026-04-18T08:00:00.000Z',
        deletedAt: null,
        intakes: [],
      },
      {
        id: 'water-3',
        date: '2026-04-19',
        amount: 1500,
        goal: 2000,
        goalUpdatedAt: '2026-04-19T08:00:00.000Z',
        createdAt: '2026-04-19T08:00:00.000Z',
        updatedAt: '2026-04-19T08:00:00.000Z',
        deletedAt: null,
        intakes: [],
      },
    ];
    snapshot.dietRecords = [
      {
        id: 'diet-1',
        date: '2026-04-13',
        time: '08:00',
        type: 'breakfast',
        name: '鸡蛋和牛奶',
        tags: [],
        createdAt: '2026-04-13T08:00:00.000Z',
        updatedAt: '2026-04-13T08:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'diet-2',
        date: '2026-04-13',
        time: '12:20',
        type: 'lunch',
        name: '米饭和鸡胸肉',
        tags: [],
        createdAt: '2026-04-13T12:20:00.000Z',
        updatedAt: '2026-04-13T12:20:00.000Z',
        deletedAt: null,
      },
      {
        id: 'diet-3',
        date: '2026-04-19',
        time: '16:30',
        type: 'snack',
        name: '香蕉和酸奶',
        tags: [],
        createdAt: '2026-04-19T16:30:00.000Z',
        updatedAt: '2026-04-19T16:30:00.000Z',
        deletedAt: null,
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'diet-record',
      activeDate: '2026-04-19',
      memories: [],
    });

    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceType: 'systemSummary',
        sourceId: 'wellness-sleep-trend',
        title: '近期睡眠趋势',
        date: '2026-04-19',
        summary: expect.stringContaining('平均睡眠时长'),
      }),
      expect.objectContaining({
        sourceType: 'systemSummary',
        sourceId: 'wellness-water-trend',
        title: '近期饮水趋势',
        date: '2026-04-19',
        summary: expect.stringContaining('平均摄入量'),
      }),
      expect.objectContaining({
        sourceType: 'systemSummary',
        sourceId: 'wellness-diet-overview',
        title: '近期饮食记录概览',
        date: '2026-04-19',
        summary: expect.stringContaining('最近 7 天总记录条数'),
      }),
    ]));
  });

  it('prefers wellness trend summaries for trend-style health queries', () => {
    const snapshot = createSnapshot();
    snapshot.sleepRecords = [
      {
        id: 'sleep-1',
        date: '2026-04-13',
        bedTime: '01:20',
        wakeTime: '07:50',
        duration: 390,
        quality: 3,
        tags: [],
        createdAt: '2026-04-13T08:00:00.000Z',
        updatedAt: '2026-04-13T08:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sleep-2',
        date: '2026-04-19',
        bedTime: '01:40',
        wakeTime: '07:40',
        duration: 360,
        quality: 2,
        tags: [],
        createdAt: '2026-04-19T08:00:00.000Z',
        updatedAt: '2026-04-19T08:00:00.000Z',
        deletedAt: null,
      },
    ];

    const result = searchAIAssistantContextPack(
      buildAIAssistantContextPack(snapshot, {
        source: 'diet-record',
        activeDate: '2026-04-19',
        memories: [],
      }),
      '最近这周睡眠怎么样',
    );

    expect(result.matchedEvidence[0]).toMatchObject({
      sourceType: 'systemSummary',
      sourceId: 'wellness-sleep-trend',
      title: '近期睡眠趋势',
    });
    expect(result.answer).toContain('近期睡眠趋势');
    expect(result.answer).toContain('仅基于历史记录推断');
  });

  it('prioritizes diet-record raw evidence around activeDate over newer unrelated health records', () => {
    const snapshot = createSnapshot();
    snapshot.dietRecords = [
      {
        id: 'diet-target',
        date: '2026-04-10',
        time: '19:00',
        type: 'dinner',
        name: '番茄面',
        tags: [],
        createdAt: '2026-04-10T19:00:00.000Z',
        updatedAt: '2026-04-10T19:00:00.000Z',
        deletedAt: null,
      },
      ...Array.from({ length: 12 }, (_, index) => ({
        id: `diet-new-${index}`,
        date: `2026-04-${String(11 + index).padStart(2, '0')}`,
        time: '12:00',
        type: 'lunch' as const,
        name: `无关午餐 ${index}`,
        tags: [],
        createdAt: `2026-04-${String(11 + index).padStart(2, '0')}T12:00:00.000Z`,
        updatedAt: `2026-04-${String(11 + index).padStart(2, '0')}T12:00:00.000Z`,
        deletedAt: null,
      })),
    ];

    const result = searchAIAssistantContextPack(
      buildAIAssistantContextPack(snapshot, {
        source: 'diet-record',
        activeDate: '2026-04-10',
        memories: [],
      }),
      '番茄面',
    );

    expect(result.matchedEvidence[0]).toMatchObject({
      sourceType: 'dietRecord',
      sourceId: 'diet-target',
      title: '2026-04-10 晚餐',
    });
  });
});

describe('searchAIAssistantContextPack with dateRange', () => {
  // 2026-10-12 是周一：上上周为 2026-09-28 ~ 10-04，上周为 2026-10-05 ~ 10-11。
  const ACTIVE_DATE = '2026-10-12';
  const iso = (date: string) => `${date}T08:00:00.000Z`;

  const createRecallSnapshot = (): DBData => {
    const snapshot = createSnapshot();
    snapshot.journals = {
      '2026-09-30': {
        date: '2026-09-30',
        lifeLog: '上上周爬了长城，晚上吃了烤鸭。',
        updatedAt: iso('2026-09-30'),
      },
      '2026-10-07': {
        date: '2026-10-07',
        lifeLog: '上周去了西湖，吃了醋鱼。',
        updatedAt: iso('2026-10-07'),
      },
    };
    snapshot.weeklyReviews = [
      {
        id: 'review-last-week',
        startDate: '2026-10-05',
        endDate: '2026-10-11',
        content: '上周我干了这些事：去了西湖，还补了周报。',
        nextWeekPlan: '',
        createdAt: iso('2026-10-11'),
        updatedAt: iso('2026-10-11'),
        deletedAt: null,
      },
    ];
    snapshot.dietRecords = [
      {
        id: 'diet-week-before-last',
        date: '2026-09-30',
        time: '18:30',
        type: 'dinner',
        name: '北京烤鸭',
        tags: [],
        createdAt: iso('2026-09-30'),
        updatedAt: iso('2026-09-30'),
        deletedAt: null,
      },
      {
        id: 'diet-last-week',
        date: '2026-10-07',
        time: '12:00',
        type: 'lunch',
        name: '西湖醋鱼',
        tags: [],
        createdAt: iso('2026-10-07'),
        updatedAt: iso('2026-10-07'),
        deletedAt: null,
      },
    ];
    return snapshot;
  };

  it('restricts recall answers to the resolved week range and labels the answer (Q02)', () => {
    const query = '上上周我干了啥';
    const pack = buildAIAssistantContextPack(createRecallSnapshot(), {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE,
      memories: [],
    });
    const dateRange = resolveRecallDateRange(query, ACTIVE_DATE);
    expect(dateRange).toEqual({ label: '上上周', start: '2026-09-28', end: '2026-10-04' });

    // 不带区间时，含「上周」字样的上周周回顾是最高分命中——这正是要修的误引。
    const unscoped = searchAIAssistantContextPack(pack, query);
    expect(unscoped.matchedEvidence[0]?.id).toBe('weekly-review:review-last-week');

    const result = searchAIAssistantContextPack(pack, query, { dateRange: dateRange ?? undefined });

    expect(result.answer.startsWith('上上周（2026-09-28 至 2026-10-04）：')).toBe(true);
    expect(result.answer).toContain('长城');
    expect(result.answer).not.toContain('西湖');
    expect(result.citations.length).toBeGreaterThan(0);
    result.citations.forEach((citation) => {
      expect(citation.date).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
      if (citation.date) {
        expect(citation.date >= '2026-09-28').toBe(true);
        expect(citation.date <= '2026-10-04').toBe(true);
      }
    });
    result.matchedEvidence.forEach((item) => {
      expect([
        'journal',
        'weeklyReview',
        'task',
        'sleepRecord',
        'dietRecord',
        'waterRecord',
        'habit',
      ]).toContain(item.sourceType);
    });
  });

  it('answers honestly with no citations when the week range has no local records', () => {
    const pack = buildAIAssistantContextPack(createRecallSnapshot(), {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE,
      memories: [],
    });

    const result = searchAIAssistantContextPack(pack, '上上周我干了啥', {
      dateRange: { label: '上上周', start: '2026-09-21', end: '2026-09-27' },
    });

    expect(result.answer).toBe('上上周（2026-09-21 至 2026-09-27）没有找到本地记录。');
    expect(result.citations).toEqual([]);
    expect(result.matchedEvidence).toEqual([]);
    expect(result.summary.citationCount).toBe(0);
  });

  it('excludes trend summaries and memory evidence from range-scoped recall', () => {
    const result = searchAIAssistantContextPack(
      {
        source: 'ai-assistant',
        summary: '',
        activeMemories: [],
        evidence: [
          {
            id: 'system:wellness-sleep-trend',
            sourceType: 'systemSummary',
            sourceId: 'wellness-sleep-trend',
            title: '近期睡眠趋势',
            summary: '上上周平均睡眠 8 小时。',
            date: '2026-09-30',
          },
          {
            id: 'memory:1',
            sourceType: 'memory',
            sourceId: 'memory-1',
            title: '上上周的长期约定',
            summary: '上上周开始每周三跑步。',
            date: '2026-09-30',
          },
          {
            id: 'journal:2026-09-30:lifeLog',
            sourceType: 'journal',
            sourceId: '2026-09-30:lifeLog',
            title: '2026-09-30 life log',
            summary: '上上周爬了长城。',
            date: '2026-09-30',
          },
        ],
      },
      '上上周',
      { dateRange: { label: '上上周', start: '2026-09-28', end: '2026-10-04' } },
    );

    expect(result.matchedEvidence.map((item) => item.id)).toEqual(['journal:2026-09-30:lifeLog']);
    expect(result.answer.startsWith('上上周（2026-09-28 至 2026-10-04）：')).toBe(true);
  });


  it('cites in-range evidence even when it shares no query token', () => {
    // 「上上周我干了啥」与区间内记录无词面交集——宽召回语义下仍应引用区间内证据。
    const query = '上上周我干了啥';
    const pack = buildAIAssistantContextPack(createRecallSnapshot(), {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE,
      memories: [],
    });

    const result = searchAIAssistantContextPack(
      pack,
      query,
      { dateRange: { label: '上上周', start: '2026-09-28', end: '2026-10-04' } },
    );

    expect(result.citations.length).toBeGreaterThan(0);
    expect(result.answer).toContain('上上周（2026-09-28 至 2026-10-04）');
    for (const citation of result.citations) {
      expect(citation.date && citation.date >= '2026-09-28' && citation.date <= '2026-10-04').toBe(true);
    }
  });

  it('range-scoped recall scans the full snapshot, not just the recent-N evidence pool', () => {
    // 13 条近期任务把「近 12 条任务」证据池挤满，一条 09-30 的老任务不在 pack
    // 证据里——区间直查必须仍然能召回它。
    const snapshot = createRecallSnapshot();
    snapshot.tasks = [
      ...Array.from({ length: 13 }, (_, index) => ({
        id: `task-recent-${index}`,
        title: `近期任务 ${index}`,
        status: 'todo' as const,
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso('2026-10-12'),
        updatedAt: `2026-10-11T${String(23 - index).padStart(2, '0')}:00:00.000Z`,
        planDate: '2026-10-12',
      })),
      {
        id: 'task-old-range',
        title: '上上周清理车库',
        status: 'completed' as const,
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso('2026-09-01'),
        updatedAt: iso('2026-09-01'),
        planDate: '2026-09-30',
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE,
      memories: [],
    });
    expect(pack.evidence.some((item) => item.id === 'task:task-old-range')).toBe(false);

    const result = searchAIAssistantContextPack(pack, '上上周我干了啥', {
      dateRange: { label: '上上周', start: '2026-09-28', end: '2026-10-04' },
    });

    expect(result.matchedEvidence.some((item) => item.id === 'task:task-old-range')).toBe(true);
    expect(result.answer).toContain('上上周清理车库');
  });

  it('brings per-record habit check-ins into range recall (能力#5)', () => {
    const snapshot = createRecallSnapshot();
    snapshot.habits = [
      {
        id: 'habit-run',
        title: '跑步',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: iso('2026-10-01'),
        deletedAt: null,
      },
    ];
    snapshot.habitRecords = [
      {
        id: 'record-run-last-week',
        habitId: 'habit-run',
        date: '2026-10-07',
        value: 1,
        completed: true,
        createdAt: iso('2026-10-07'),
        deletedAt: null,
      },
      {
        // 2026-09-30 在近 7 天证据窗（10-06 ~ 10-12）之外：只能靠区间直查召回。
        id: 'record-run-week-before',
        habitId: 'habit-run',
        date: '2026-09-30',
        value: 1,
        completed: true,
        createdAt: iso('2026-09-30'),
        deletedAt: null,
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE,
      memories: [],
    });

    const lastWeek = searchAIAssistantContextPack(pack, '上周我打卡了吗', {
      dateRange: { label: '上周', start: '2026-10-05', end: '2026-10-11' },
    });
    expect(lastWeek.matchedEvidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'habit-record:record-run-last-week',
        sourceType: 'habit',
        date: '2026-10-07',
        summary: expect.stringContaining('跑步'),
      }),
    ]));

    const weekBefore = searchAIAssistantContextPack(pack, '上上周我打卡了吗', {
      dateRange: { label: '上上周', start: '2026-09-28', end: '2026-10-04' },
    });
    expect(weekBefore.matchedEvidence.some(
      (item) => item.id === 'habit-record:record-run-week-before',
    )).toBe(true);

    // 既有「上上周我干了啥」区间直查行为不回退。
    const digest = searchAIAssistantContextPack(pack, '上上周我干了啥', {
      dateRange: { label: '上上周', start: '2026-09-28', end: '2026-10-04' },
    });
    expect(digest.answer.startsWith('上上周（2026-09-28 至 2026-10-04）：')).toBe(true);
    expect(digest.answer).toContain('长城');
  });
});

describe('context pack evidence expansion and sleep-quality hints', () => {
  const iso = (date: string) => `${date}T08:00:00.000Z`;

  it('routes 睡得踏实 questions to the sleep trend card instead of the diet overview (Q11)', () => {
    const snapshot = createSnapshot();
    snapshot.sleepRecords = [
      {
        id: 'sleep-1',
        date: '2026-10-11',
        bedTime: '23:20',
        wakeTime: '06:50',
        duration: 450,
        quality: 4,
        tags: [],
        createdAt: iso('2026-10-11'),
        updatedAt: iso('2026-10-11'),
        deletedAt: null,
      },
      {
        id: 'sleep-2',
        date: '2026-10-10',
        bedTime: '22:50',
        wakeTime: '06:40',
        duration: 470,
        quality: 5,
        tags: [],
        createdAt: iso('2026-10-10'),
        updatedAt: iso('2026-10-10'),
        deletedAt: null,
      },
      {
        id: 'sleep-3',
        date: '2026-10-09',
        bedTime: '00:30',
        wakeTime: '07:30',
        duration: 420,
        quality: 3,
        tags: [],
        createdAt: iso('2026-10-09'),
        updatedAt: iso('2026-10-09'),
        deletedAt: null,
      },
    ];
    snapshot.dietRecords = [
      {
        id: 'diet-1',
        date: '2026-10-11',
        time: '12:00',
        type: 'lunch',
        name: '食堂套餐',
        tags: [],
        createdAt: iso('2026-10-11'),
        updatedAt: iso('2026-10-11'),
        deletedAt: null,
      },
    ];

    const result = searchAIAssistantContextPack(
      buildAIAssistantContextPack(snapshot, {
        source: 'ai-assistant',
        activeDate: '2026-10-12',
        memories: [],
      }),
      '最近哪几天我睡得比较踏实',
    );

    expect(result.matchedEvidence[0]).toMatchObject({
      sourceType: 'systemSummary',
      sourceId: 'wellness-sleep-trend',
    });
    expect(result.matchedEvidence[0]?.id).not.toBe('system:wellness-diet-overview');
    // 逐日质量随趋势卡进入依据，模型能引用真实高分日（10-10 质量最佳）。
    expect(result.matchedEvidence[0]?.summary).toContain('10-09 3分');
    expect(result.matchedEvidence[0]?.summary).toContain('10-10 5分');
  });

  it('expands evidence with habits, focus aggregation, countdowns and project progress', () => {
    const snapshot = createSnapshot();
    snapshot.habits = [
      {
        id: 'habit-run',
        title: '跑步',
        type: 'time',
        goal: 30,
        unit: '分钟',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: iso('2026-10-01'),
        deletedAt: null,
      },
      {
        id: 'habit-archived',
        title: '已归档习惯',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: true,
        createdAt: iso('2026-10-01'),
        deletedAt: null,
      },
    ];
    snapshot.habitRecords = [
      {
        id: 'record-1',
        habitId: 'habit-run',
        date: '2026-10-11',
        value: 30,
        completed: true,
        createdAt: iso('2026-10-11'),
        deletedAt: null,
      },
    ];
    snapshot.focusLogs = [
      {
        id: 'focus-1',
        date: '2026-10-12',
        startTime: '14:00',
        endTime: '16:00',
        duration: 120,
        tag: '学习',
        createdAt: iso('2026-10-12'),
        updatedAt: iso('2026-10-12'),
        deletedAt: null,
      },
    ];
    snapshot.countdowns = [
      {
        id: 'countdown-1',
        title: '期末考试',
        targetDate: '2026-10-19',
        category: 'exam',
        createdAt: iso('2026-10-01'),
      },
    ];
    snapshot.tasks = [
      {
        id: 'task-progress',
        title: '毕业论文',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        progressConfig: {
          type: 'count',
          total: 100,
          unit: '页',
          currentCount: 42,
        },
        createdAt: iso('2026-10-01'),
        updatedAt: iso('2026-10-12'),
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'daily-summary',
      activeDate: '2026-10-12',
      memories: [],
    });

    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'habit:habit-run',
        sourceType: 'habit',
        summary: expect.stringContaining('近 7 天打卡 1 次'),
      }),
      expect.objectContaining({
        id: 'focus:last-7-days',
        sourceType: 'focus',
        summary: expect.stringContaining('总专注 120 分钟'),
      }),
      expect.objectContaining({
        id: 'countdown:countdown-1',
        sourceType: 'countdown',
        summary: expect.stringContaining('还剩 7 天'),
      }),
    ]));
    expect(pack.evidence.some((item) => item.id === 'habit:habit-archived')).toBe(false);
    expect(pack.summary).toContain('project progress: 毕业论文 42/100页');
  });

  it('keeps expired countdowns in evidence with an explicit 已到期 label (能力#7)', () => {
    const snapshot = createSnapshot();
    snapshot.countdowns = [
      {
        id: 'countdown-past',
        title: '期中考试',
        targetDate: '2026-10-10',
        category: 'exam',
        createdAt: iso('2026-10-01'),
      },
      {
        id: 'countdown-future',
        title: '期末考试',
        targetDate: '2026-10-19',
        category: 'exam',
        createdAt: iso('2026-10-01'),
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'daily-summary',
      activeDate: '2026-10-12',
      memories: [],
    });

    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'countdown:countdown-past',
        sourceType: 'countdown',
        summary: expect.stringContaining('已于 2026-10-10 到期（2 天前）'),
      }),
      expect.objectContaining({
        id: 'countdown:countdown-future',
        sourceType: 'countdown',
        summary: expect.stringContaining('还剩 7 天'),
      }),
    ]));
  });

  it('summarizes diet evidence with meal, time and cost in Chinese (能力#8)', () => {
    const snapshot = createSnapshot();
    snapshot.dietRecords = [
      {
        id: 'diet-cost',
        date: '2026-10-12',
        time: '12:20',
        type: 'lunch',
        name: '麻辣香锅',
        cost: 22,
        tags: [],
        createdAt: iso('2026-10-12'),
        updatedAt: iso('2026-10-12'),
        deletedAt: null,
      },
      {
        id: 'diet-no-cost',
        date: '2026-10-12',
        time: '08:00',
        type: 'breakfast',
        name: '豆浆油条',
        tags: [],
        createdAt: iso('2026-10-12'),
        updatedAt: iso('2026-10-12'),
        deletedAt: null,
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'diet-record',
      activeDate: '2026-10-12',
      memories: [],
    });

    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'diet:diet-cost',
        sourceType: 'dietRecord',
        title: '2026-10-12 午餐',
        summary: '午餐 12:20 麻辣香锅（花费 22 元）',
        date: '2026-10-12',
      }),
      expect.objectContaining({
        id: 'diet:diet-no-cost',
        summary: '早餐 08:00 豆浆油条',
      }),
    ]));
  });

  it('expands habit evidence with per-record check-ins carrying real dates (能力#5 证据侧)', () => {
    const snapshot = createSnapshot();
    snapshot.habits = [
      {
        id: 'habit-words',
        title: '背单词',
        type: 'count',
        goal: 30,
        unit: '个',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: iso('2026-10-01'),
        deletedAt: null,
      },
    ];
    snapshot.habitRecords = [
      {
        id: 'record-words-1',
        habitId: 'habit-words',
        date: '2026-10-11',
        value: 30,
        completed: true,
        createdAt: iso('2026-10-11'),
        deletedAt: null,
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'daily-summary',
      activeDate: '2026-10-12',
      memories: [],
    });

    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'habit-record:record-words-1',
        sourceType: 'habit',
        date: '2026-10-11',
        title: '2026-10-11 背单词打卡',
        summary: '背单词 打卡 30个',
      }),
    ]));
  });

  it('renders dated evidence titles and summaries in Chinese (能力#12)', () => {
    const snapshot = createSnapshot();
    snapshot.journals = {
      '2026-10-12': {
        date: '2026-10-12',
        lifeLog: '晚上散了很久的步。',
        updatedAt: iso('2026-10-12'),
      },
    };
    snapshot.tasks = [
      {
        id: 'task-zh',
        title: '整理错题',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso('2026-10-12'),
        updatedAt: iso('2026-10-12'),
        planDate: '2026-10-12',
      },
    ];
    snapshot.sleepRecords = [
      {
        id: 'sleep-zh',
        date: '2026-10-11',
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 480,
        quality: 4,
        tags: [],
        createdAt: iso('2026-10-11'),
        updatedAt: iso('2026-10-11'),
        deletedAt: null,
      },
    ];
    snapshot.waterRecords = [
      {
        id: 'water-zh',
        date: '2026-10-12',
        amount: 1500,
        goal: 2000,
        goalUpdatedAt: iso('2026-10-12'),
        intakes: [],
        createdAt: iso('2026-10-12'),
        updatedAt: iso('2026-10-12'),
        deletedAt: null,
      },
    ];
    snapshot.weeklyReviews = [
      {
        id: 'review-zh',
        startDate: '2026-10-05',
        endDate: '2026-10-11',
        content: '推进正常。',
        nextWeekPlan: '',
        createdAt: iso('2026-10-11'),
        updatedAt: iso('2026-10-11'),
        deletedAt: null,
      },
    ];
    snapshot.semesters = [
      {
        id: 'semester-zh',
        name: '2026 秋季学期',
        startDate: '2026-09-07',
        totalWeeks: 18,
        isCurrent: true,
        createdAt: iso('2026-09-07'),
        updatedAt: iso('2026-09-07'),
        deletedAt: null,
      },
    ];
    snapshot.courses = [
      {
        id: 'course-zh',
        name: '高等数学',
        teacher: '王老师',
        color: '#1677ff',
        defaultLocation: 'A-301',
        semesterId: 'semester-zh',
        createdAt: iso('2026-09-07'),
        updatedAt: iso('2026-10-12'),
        deletedAt: null,
        schedule: [
          {
            id: 'schedule-zh',
            dayOfWeek: 1,
            startTime: '08:00',
            endTime: '09:40',
            weekType: 'all',
            startWeek: 1,
            endWeek: 18,
          },
        ],
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'daily-summary',
      activeDate: '2026-10-12',
      memories: [],
    });

    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'journal:2026-10-12:lifeLog',
        title: '2026-10-12 日记',
      }),
      expect.objectContaining({
        id: 'task:task-zh',
        summary: expect.stringContaining('计划 2026-10-12'),
      }),
      expect.objectContaining({
        id: 'sleep:sleep-zh',
        title: '2026-10-11 睡眠',
        summary: '23:00 - 07:00，时长 480 分钟，自评 4/5',
      }),
      expect.objectContaining({
        id: 'water:water-zh',
        title: '2026-10-12 饮水',
        summary: '目标 2000ml，已记录 1500ml',
      }),
      expect.objectContaining({
        id: 'weekly-review:review-zh',
        title: '2026-10-05 ~ 2026-10-11 周回顾',
      }),
      expect.objectContaining({
        id: 'course:course-zh',
        summary: expect.stringContaining('教师 王老师'),
      }),
      expect.objectContaining({
        id: 'course:course-zh',
        summary: expect.stringContaining('周一 08:00-09:40'),
      }),
    ]));
  });
});

// 2026-11-17 历史材料读取轮（FM5）：区间直查补专注与周回顾。
describe('context pack range scan covers focus logs and weekly reviews（FM5）', () => {
  const iso = (date: string) => `${date}T08:00:00.000Z`;
  const ACTIVE_DATE = '2026-10-12';

  it('上周专注时长问句经区间直查命中专注记录（基线 RM22 落兜底）', () => {
    const snapshot = createSnapshot();
    snapshot.focusLogs = [
      {
        id: 'focus-w1008',
        date: '2026-10-08',
        startTime: '19:00',
        endTime: '21:00',
        duration: 120,
        tag: '学习',
        content: '考研数学基础讲义',
        createdAt: iso('2026-10-08'),
        deletedAt: null,
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE,
      memories: [],
    });

    const lastWeek = searchAIAssistantContextPack(pack, '我上周专注了多久', {
      dateRange: { label: '上周', start: '2026-10-05', end: '2026-10-11' },
    });
    expect(lastWeek.matchedEvidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'focus:focus-w1008',
        sourceType: 'focus',
        date: '2026-10-08',
        summary: expect.stringContaining('120 分钟'),
      }),
    ]));
    expect(lastWeek.answer).not.toContain('没有找到本地记录');
  });

  it('上月的周回顾经区间直查命中跨月边界的回顾（基线 RM44 落兜底）', () => {
    const snapshot = createSnapshot();
    snapshot.weeklyReviews = [
      {
        id: 'wr-sep3',
        startDate: '2026-09-21',
        endDate: '2026-09-27',
        content: '本周完成数据库实验二和机器学习论文精读。',
        createdAt: iso('2026-09-27'),
        updatedAt: iso('2026-09-27'),
        deletedAt: null,
      },
      {
        // 跨月边界：结束日在十月，但与九月区间有重叠。
        id: 'wr-sep4',
        startDate: '2026-09-28',
        endDate: '2026-10-04',
        content: '国庆假期，出行安排顺利。',
        createdAt: iso('2026-10-04'),
        updatedAt: iso('2026-10-04'),
        deletedAt: null,
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE,
      memories: [],
    });

    const lastMonth = searchAIAssistantContextPack(pack, '上个月的周回顾写了什么', {
      dateRange: { label: '上月', start: '2026-09-01', end: '2026-09-30' },
    });
    const reviewIds = lastMonth.matchedEvidence
      .filter((item) => item.sourceType === 'weeklyReview')
      .map((item) => item.id);
    expect(reviewIds).toContain('weekly-review:wr-sep3');
    expect(reviewIds).toContain('weekly-review:wr-sep4');
  });

  it('倒计时证据摘要带「倒计时」标签词，回看检索可命中（基线 RM24 空答）', () => {
    const snapshot = createSnapshot();
    snapshot.countdowns = [
      {
        id: 'cd-kaoyan',
        title: '考研报名截止',
        targetDate: '2026-11-01',
        category: '考试',
        createdAt: iso('2026-09-15'),
      },
    ];

    const pack = buildAIAssistantContextPack(snapshot, {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE,
      memories: [],
    });

    const result = searchAIAssistantContextPack(pack, '我有哪些倒计时');
    expect(result.matchedEvidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'countdown:cd-kaoyan',
        summary: expect.stringContaining('倒计时'),
      }),
    ]));
    expect(result.answer).not.toContain('没有足够依据');
  });
});

// 2026-11-17 历史材料读取轮（F4）：笔记证据进入证据包。
describe('context pack consumes notes evidence（F4）', () => {
  const iso = (date: string) => `${date}T08:00:00.000Z`;
  const ACTIVE_DATE_NOTES = '2026-10-12';

  const createNotesSnapshot = () => {
    const snapshot = createSnapshot();
    snapshot.focusLogs = [];
    return snapshot;
  };

  it('笔记证据进入证据池且检索可命中（基线 RM66 缺口）', () => {
    const pack = buildAIAssistantContextPack(createNotesSnapshot(), {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE_NOTES,
      memories: [],
      notes: [
        { path: '学习/考研复习计划.md', title: '考研复习计划', excerpt: '数学一复习计划：每天三小时，十月下旬开始做真题。' },
      ],
    });

    const noteEvidence = pack.evidence.filter((item) => item.sourceType === 'note');
    expect(noteEvidence).toEqual([expect.objectContaining({
      id: 'note:学习/考研复习计划.md',
      title: '考研复习计划',
    })]);

    const result = searchAIAssistantContextPack(pack, '笔记里有没有考研复习计划');
    expect(result.matchedEvidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceType: 'note', title: '考研复习计划' }),
    ]));
  });

  it('笔记摘要行进入 summary；无笔记时为 none', () => {
    const withNotes = buildAIAssistantContextPack(createNotesSnapshot(), {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE_NOTES,
      memories: [],
      notes: [
        { path: 'a.md', title: 'a', excerpt: '内容', modifiedTime: `${iso('2026-10-01').slice(0, 10)}T08:00:00.000Z` },
      ],
    });
    expect(withNotes.summary).toContain('notes: 1 篇（a）');

    const withoutNotes = buildAIAssistantContextPack(createNotesSnapshot(), {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE_NOTES,
      memories: [],
    });
    expect(withoutNotes.summary).toContain('notes: none');
  });

  it('周/月区间过滤不含笔记（无日期语义不错归时段）', () => {
    const pack = buildAIAssistantContextPack(createNotesSnapshot(), {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE_NOTES,
      memories: [],
      notes: [
        { path: '灵感碎片.md', title: '灵感碎片', excerpt: '博客选题：数字极简主义' },
      ],
    });

    const ranged = searchAIAssistantContextPack(pack, '灵感碎片 数字极简主义', {
      dateRange: { label: '上周', start: '2026-10-05', end: '2026-10-11' },
    });
    // 区间召回语义下无区间内材料 → 诚实空答；笔记不被错归进时段。
    expect(ranged.answer).toContain('没有找到本地记录');
  });
});

// 2026-11-17 2.1.41 修复 A：区间总览行 + 配额采样。
describe('context pack range overview and quota sampling（2.1.41 A）', () => {
  const iso = (date: string) => `${date}T08:00:00.000Z`;
  const ACTIVE_DATE_A = '2026-10-12';

  const createOverviewSnapshot = () => {
    const snapshot = createSnapshot();
    snapshot.focusLogs = [];
    snapshot.dietRecords = Array.from({ length: 45 }, (_, i) => {
      const day = String((i % 30) + 1).padStart(2, '0');
      return {
        id: `diet-${i}`,
        date: `2026-09-${day}`,
        time: '12:00',
        type: 'lunch' as const,
        name: `餐${i}`,
        tags: [],
        cost: 10,
        createdAt: iso(`2026-09-${day}`),
        deletedAt: null,
      };
    });
    // 月末特色记录（升序第 42 条，旧 40 上限必截，采样后必须可见）。
    snapshot.dietRecords.push({
      id: 'diet-pizza',
      date: '2026-09-26',
      time: '18:00',
      type: 'dinner' as const,
      name: '披萨',
      tags: [],
      cost: 58,
      createdAt: iso('2026-09-26'),
      deletedAt: null,
    });
    return snapshot;
  };

  it('统计类问句注入总览行且占首席，答案含完整计数', () => {
    const pack = buildAIAssistantContextPack(createOverviewSnapshot(), {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE_A,
      memories: [],
    });

    const result = searchAIAssistantContextPack(pack, '上个月一共有多少条饮食记录', {
      dateRange: { label: '上月', start: '2026-09-01', end: '2026-09-30' },
    });
    expect(result.matchedEvidence[0]).toEqual(expect.objectContaining({
      id: 'overview:2026-09-01:2026-09-30',
      sourceType: 'systemSummary',
    }));
    expect(result.matchedEvidence[0].summary).toContain('饮食 46 条');
    expect(result.answer).toContain('饮食 46 条');
  });

  it('明细类问句不注入总览（答案形态与空区间话术保持原样）', () => {
    const pack = buildAIAssistantContextPack(createOverviewSnapshot(), {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE_A,
      memories: [],
    });

    const result = searchAIAssistantContextPack(pack, '上上周我干了啥', {
      dateRange: { label: '上上周', start: '2026-09-28', end: '2026-10-04' },
    });
    expect(result.matchedEvidence.some(
      (item) => item.id.startsWith('overview:'),
    )).toBe(false);
  });

  it('配额采样：超配额来源均匀取样且首尾必含（月末披萨可见）', () => {
    const pack = buildAIAssistantContextPack(createOverviewSnapshot(), {
      source: 'ai-assistant',
      activeDate: ACTIVE_DATE_A,
      memories: [],
    });

    const result = searchAIAssistantContextPack(pack, '上个月吃了什么', {
      dateRange: { label: '上月', start: '2026-09-01', end: '2026-09-30' },
    });
    // 明细问句答案形态保持（总览未注入，top-5 明细）；采样覆盖经披萨专属问句验证：
    // 这里以「披萨可见」为目标：给披萨专属问句，token 命中后应出现在 matchedEvidence）。
    const pizza = searchAIAssistantContextPack(pack, '披萨', {
      dateRange: { label: '上月', start: '2026-09-01', end: '2026-09-30' },
    });
    expect(pizza.matchedEvidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceType: 'dietRecord', summary: expect.stringContaining('披萨') }),
    ]));
  });

  it('AI-11：跨月周回顾按区间重叠保留在明细中，不被单点裁剪误删', () => {
    const base = createOverviewSnapshot();
    const pack = buildAIAssistantContextPack({
      ...base,
      weeklyReviews: [
        {
          id: 'wr-cross',
          startDate: '2026-09-28',
          endDate: '2026-10-04',
          content: '跨月周回顾内容',
          nextWeekPlan: '十月第一周计划',
          createdAt: '2026-10-04T12:00:00.000Z',
          updatedAt: '2026-10-04T12:00:00.000Z',
        },
      ],
    }, {
      source: 'ai-assistant',
      activeDate: '2026-11-05',
      memories: [],
    });

    const result = searchAIAssistantContextPack(pack, '跨月周回顾内容', {
      dateRange: { label: '上月', start: '2026-10-01', end: '2026-10-31' },
    });
    expect(result.matchedEvidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceType: 'weeklyReview', sourceId: 'wr-cross' }),
    ]));
  });
});
