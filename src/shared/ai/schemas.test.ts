import { describe, expect, it } from 'vitest';
import {
  AI_ASSISTANT_COACH_JSON_SCHEMA,
  AI_ASSISTANT_PARSE_JSON_SCHEMA,
  normalizeAIAssistantCoachResult,
  normalizeAIAssistantParsePayload,
} from './schemas';

describe('normalizeAIAssistantParsePayload', () => {
  it('keeps supported fields and drops invalid entries', () => {
    const normalized = normalizeAIAssistantParsePayload({
      clarifications: [' needs clarification ', '', 3],
      clarificationQuestions: [
        {
          id: ' scheduling ',
          question: ' 这是安排在今天还是明天？ ',
          selectionMode: 'single',
          options: [
            {
              id: 'today',
              label: ' 今天 ',
              contextAppend: ' 这件事安排在今天处理。 ',
            },
            {
              id: 'tomorrow',
              label: ' 明天 ',
              contextAppend: ' 这件事安排在明天处理。 ',
            },
            {
              id: 'bad-empty',
              label: ' ',
              contextAppend: 'ignored',
            },
            {
              id: 'today',
              label: '重复 today',
              contextAppend: 'duplicate',
            },
          ],
        },
        {
          id: ' too-many-options ',
          question: ' 选择更接近的一项 ',
          selectionMode: 'multiple',
          options: [
            { id: '1', label: '选项 1', contextAppend: '上下文 1' },
            { id: '2', label: '选项 2', contextAppend: '上下文 2' },
            { id: '3', label: '选项 3', contextAppend: '上下文 3' },
            { id: '4', label: '选项 4', contextAppend: '上下文 4' },
            { id: '5', label: '选项 5', contextAppend: '上下文 5' },
          ],
        },
        {
          id: 'invalid-question',
          question: ' 只有一个有效选项，应该被丢弃 ',
          selectionMode: 'single',
          options: [
            { id: 'kept', label: '保留', contextAppend: '保留' },
            { id: 'bad', label: '', contextAppend: 'bad' },
          ],
        },
      ],
      tasks: [
        {
          title: ' Fix export regression ',
          scene: 'study',
          isDailyPlan: true,
          estimatedMinutes: 45,
        },
        {
          title: '   ',
          isDailyPlan: true,
        },
      ],
      taskUpdates: [
        {
          targetHint: ' mentor follow-up ',
          planDate: ' 2026-04-19 ',
        },
        {
          targetHint: ' ',
          description: 'bad',
        },
      ],
      dailySummaryDraft: {
        appendText: ' Wrapped sync and AI assistant today. ',
      },
      tomorrowPlanDraft: {
        appendText: ' ',
      },
      weeklyReviewDraft: {
        contentAppend: ' This week moved faster than expected. ',
      },
      sleepCandidate: {
        bedtime: '01:00',
      },
      dietCandidates: [
        {
          itemsText: ' noodles and eggs ',
          mealType: 'lunch',
        },
        {
          itemsText: '',
        },
      ],
      waterCandidate: {
        goal: 2000,
        intakes: [
          {
            amount: 300,
            time: '14:00',
          },
          {
            amount: 0,
          },
        ],
      },
      memoryDrafts: [
        {
          kind: 'stable_constraint',
          title: ' no heavy work after 11pm ',
          summary: ' Late-night energy drops quickly after 23:00. ',
          confidence: 0.82,
          riskLevel: 'low',
          sourceRefs: [
            {
              sourceType: 'journal',
              sourceId: '2026-04-18:lifeLog',
              label: '2026-04-18 life log',
              excerpt: ' after 11pm I do not want to handle hard work ',
            },
          ],
        },
        {
          kind: 'unknown',
          title: '',
          summary: '',
        },
      ],
      unclassifiedText: ' remaining text ',
    });

    expect(normalized).toEqual({
      clarifications: ['needs clarification'],
      clarificationQuestions: [
        {
          id: 'scheduling',
          question: '这是安排在今天还是明天？',
          selectionMode: 'single',
          options: [
            {
              id: 'today',
              label: '今天',
              contextAppend: '这件事安排在今天处理。',
            },
            {
              id: 'tomorrow',
              label: '明天',
              contextAppend: '这件事安排在明天处理。',
            },
          ],
        },
        {
          id: 'too-many-options',
          question: '选择更接近的一项',
          selectionMode: 'multiple',
          options: [
            { id: '1', label: '选项 1', contextAppend: '上下文 1' },
            { id: '2', label: '选项 2', contextAppend: '上下文 2' },
            { id: '3', label: '选项 3', contextAppend: '上下文 3' },
            { id: '4', label: '选项 4', contextAppend: '上下文 4' },
          ],
        },
      ],
      tasks: [
        {
          title: 'Fix export regression',
          scene: 'study',
          isDailyPlan: true,
          estimatedMinutes: 45,
        },
      ],
      taskUpdates: [
        {
          targetHint: 'mentor follow-up',
          planDate: '2026-04-19',
        },
      ],
      dailySummaryDraft: {
        appendText: 'Wrapped sync and AI assistant today.',
      },
      tomorrowPlanDraft: null,
      weeklyReviewDraft: {
        contentAppend: 'This week moved faster than expected.',
      },
      sleepCandidate: {
        bedtime: '01:00',
      },
      dietCandidates: [
        {
          itemsText: 'noodles and eggs',
          mealType: 'lunch',
        },
      ],
      waterCandidate: {
        goal: 2000,
        intakes: [
          {
            amount: 300,
            time: '14:00',
          },
        ],
      },
      memoryDrafts: [
        {
          kind: 'stable_constraint',
          title: 'no heavy work after 11pm',
          summary: 'Late-night energy drops quickly after 23:00.',
          confidence: 0.82,
          riskLevel: 'low',
          sourceRefs: [
            {
              sourceType: 'journal',
              sourceId: '2026-04-18:lifeLog',
              label: '2026-04-18 life log',
              excerpt: 'after 11pm I do not want to handle hard work',
            },
          ],
        },
      ],
      unclassifiedText: 'remaining text',
    });
  });

  it('returns the empty payload for non-object values', () => {
    expect(normalizeAIAssistantParsePayload('bad')).toEqual({
      clarifications: [],
      clarificationQuestions: [],
      tasks: [],
      taskUpdates: [],
      dailySummaryDraft: null,
      tomorrowPlanDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: null,
      dietCandidates: [],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    });
  });

  it('declares the locked top-level AI parse schema keys', () => {
    expect(AI_ASSISTANT_PARSE_JSON_SCHEMA.required).toEqual([
      'clarifications',
      'clarificationQuestions',
      'tasks',
      'taskUpdates',
      'dailySummaryDraft',
      'tomorrowPlanDraft',
      'weeklyReviewDraft',
      'sleepCandidate',
      'dietCandidates',
      'waterCandidate',
      'memoryDrafts',
      'unclassifiedText',
    ]);
  });

  it('drops invalid clarification questions and keeps [] when the field is missing', () => {
    expect(
      normalizeAIAssistantParsePayload({
        clarifications: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
        tomorrowPlanDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        dietCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      }).clarificationQuestions,
    ).toEqual([]);

    expect(
      normalizeAIAssistantParsePayload({
        clarifications: [],
        clarificationQuestions: [
          {
            id: 'bad-mode',
            question: 'bad mode',
            selectionMode: 'whatever',
            options: [
              { id: 'a', label: 'A', contextAppend: 'A' },
              { id: 'b', label: 'B', contextAppend: 'B' },
            ],
          },
          {
            id: 'duplicate-options',
            question: 'duplicate options',
            selectionMode: 'single',
            options: [
              { id: 'same', label: 'A', contextAppend: 'A' },
              { id: 'same', label: 'B', contextAppend: 'B' },
              { id: 'empty-context', label: 'C', contextAppend: '' },
            ],
          },
        ],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
        tomorrowPlanDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        dietCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      }).clarificationQuestions,
    ).toEqual([]);
  });

  it('deduplicates clarification questions by id before keeping the first two', () => {
    expect(
      normalizeAIAssistantParsePayload({
        clarifications: [],
        clarificationQuestions: [
          {
            id: 'schedule-day',
            question: '这是今天还是明天？',
            selectionMode: 'single',
            options: [
              { id: 'today', label: '今天', contextAppend: '安排在今天。' },
              { id: 'tomorrow', label: '明天', contextAppend: '安排在明天。' },
            ],
          },
          {
            id: 'schedule-day',
            question: '重复题目，应该被丢弃',
            selectionMode: 'single',
            options: [
              { id: 'same-day', label: '同一天', contextAppend: '重复。' },
              { id: 'other-day', label: '另一天', contextAppend: '重复。' },
            ],
          },
          {
            id: 'task-kind',
            question: '这是新任务还是调整？',
            selectionMode: 'multiple',
            options: [
              { id: 'new-task', label: '新任务', contextAppend: '按新任务处理。' },
              { id: 'task-update', label: '任务调整', contextAppend: '按任务更新处理。' },
            ],
          },
        ],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
        tomorrowPlanDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        dietCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      }).clarificationQuestions,
    ).toEqual([
      {
        id: 'schedule-day',
        question: '这是今天还是明天？',
        selectionMode: 'single',
        options: [
          { id: 'today', label: '今天', contextAppend: '安排在今天。' },
          { id: 'tomorrow', label: '明天', contextAppend: '安排在明天。' },
        ],
      },
      {
        id: 'task-kind',
        question: '这是新任务还是调整？',
        selectionMode: 'multiple',
        options: [
          { id: 'new-task', label: '新任务', contextAppend: '按新任务处理。' },
          { id: 'task-update', label: '任务调整', contextAppend: '按任务更新处理。' },
        ],
      },
    ]);
  });

  it('normalizes academic coach results and drops invalid coach items', () => {
    const normalized = normalizeAIAssistantCoachResult({
      summary: ' 先补高数，再处理英语阅读。 ',
      suggestions: [' 先完成高数第 3 章 ', '', 3],
      clarifications: [' 这周英语作业截止时间是？ ', null],
      taskCandidates: [
        {
          title: ' 高数第 3 章复习 ',
          scene: 'study',
          estimatedMinutes: 90,
          isDailyPlan: false,
        },
        {
          title: ' ',
          isDailyPlan: false,
        },
      ],
      taskUpdates: [
        {
          targetHint: ' 英语阅读 ',
          estimatedMinutes: 45,
        },
        {
          targetHint: ' ',
          description: 'bad',
        },
      ],
      memoryDrafts: [
        {
          kind: 'academic_context',
          title: ' 高数是当前重点课程 ',
          summary: ' 本周需要优先补高数复习进度。 ',
          confidence: 0.88,
          riskLevel: 'low',
          sourceRefs: [
            {
              sourceType: 'course',
              sourceId: 'course-1',
              label: '高等数学',
            },
          ],
        },
        {
          kind: 'unknown',
          title: '',
          summary: '',
        },
      ],
    });

    expect(normalized).toEqual({
      summary: '先补高数，再处理英语阅读。',
      suggestions: ['先完成高数第 3 章'],
      clarifications: ['这周英语作业截止时间是？'],
      taskCandidates: [
        {
          title: '高数第 3 章复习',
          scene: 'study',
          estimatedMinutes: 90,
          isDailyPlan: false,
        },
      ],
      taskUpdates: [
        {
          targetHint: '英语阅读',
          estimatedMinutes: 45,
        },
      ],
      memoryDrafts: [
        {
          kind: 'academic_context',
          title: '高数是当前重点课程',
          summary: '本周需要优先补高数复习进度。',
          confidence: 0.88,
          riskLevel: 'low',
          sourceRefs: [
            {
              sourceType: 'course',
              sourceId: 'course-1',
              label: '高等数学',
            },
          ],
        },
      ],
    });
  });

  it('declares the locked top-level AI coach schema keys', () => {
    expect(AI_ASSISTANT_COACH_JSON_SCHEMA.required).toEqual([
      'summary',
      'suggestions',
      'clarifications',
      'taskCandidates',
      'taskUpdates',
      'memoryDrafts',
    ]);
  });
});
