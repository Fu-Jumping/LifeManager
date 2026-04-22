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
