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
      title: '2026-04-10 dinner',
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
});
