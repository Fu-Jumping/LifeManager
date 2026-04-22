// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildPendingMemoryReminder,
  type PendingMemoryReminderSurface,
} from './aiPendingMemoryReminder';
import type { AIMemoryCard } from '../types/ai';

const createMemoryCard = (overrides: Partial<AIMemoryCard> = {}): AIMemoryCard => ({
  id: 'memory-1',
  kind: 'routine',
  status: 'pending',
  title: '早课前需要缓冲时间',
  summary: '第一节课前至少预留 20 分钟整理和路程时间。',
  confidence: 0.72,
  riskLevel: 'medium',
  sourceRefs: [],
  createdAt: '2026-04-18T09:00:00.000Z',
  updatedAt: '2026-04-18T09:00:00.000Z',
  deletedAt: null,
  lastConfirmedAt: null,
  lastUsedAt: '2026-04-18T09:10:00.000Z',
  ...overrides,
});

const buildReminder = (
  surface: PendingMemoryReminderSurface,
  cards: AIMemoryCard[],
) => buildPendingMemoryReminder(cards, {
  surface,
  activeDate: '2026-04-19',
  weekStart: '2026-04-13',
  weekEnd: '2026-04-19',
});

describe('buildPendingMemoryReminder', () => {
  it('returns null when there are no pending memory cards', () => {
    expect(buildReminder('daily-summary', [
      createMemoryCard({ id: 'active-memory', status: 'active' }),
    ])).toBeNull();
  });

  it('prioritizes daily-summary reminders that are recent and related to daily wrap-up', () => {
    const reminder = buildReminder('daily-summary', [
      createMemoryCard({
        id: 'daily-routine',
        kind: 'routine',
        title: '晚上适合先收口再计划',
        sourceRefs: [
          {
            sourceType: 'journal',
            sourceId: '2026-04-19:lifeLog',
            label: '2026-04-19 日记录',
            date: '2026-04-19',
            excerpt: '先把今天收口，再写明天计划会更稳。',
          },
        ],
      }),
      createMemoryCard({
        id: 'old-preference',
        kind: 'preference',
        title: '偏爱纸面周计划',
        updatedAt: '2026-04-01T09:00:00.000Z',
        lastUsedAt: null,
      }),
    ]);

    expect(reminder).not.toBeNull();
    expect(reminder?.headline).toContain('今天收口和明日计划');
    expect(reminder?.items[0]?.id).toBe('daily-routine');
    expect(reminder?.items[0]?.sourceLabel).toBe('2026-04-19 日记录');
  });

  it('prioritizes weekly-review reminders that were evidenced in the current week window', () => {
    const reminder = buildReminder('weekly-review', [
      createMemoryCard({
        id: 'weekly-blocker',
        kind: 'recurring_blocker',
        title: '周中一旦晚睡，后两天容易掉链子',
        sourceRefs: [
          {
            sourceType: 'weeklyReview',
            sourceId: 'review-2026-04-13',
            label: '本周周回顾草稿',
            date: '2026-04-17',
            excerpt: '周三晚睡后，周四周五都没有跟上原计划。',
          },
        ],
      }),
      createMemoryCard({
        id: 'future-goal',
        kind: 'long_term_goal',
        title: '暑期前完成课程资料归档',
        sourceRefs: [
          {
            sourceType: 'task',
            sourceId: 'task-future',
            label: '五月任务',
            date: '2026-05-03',
          },
        ],
      }),
    ]);

    expect(reminder).not.toBeNull();
    expect(reminder?.headline).toContain('本周回顾');
    expect(reminder?.items[0]?.id).toBe('weekly-blocker');
    expect(reminder?.items[0]?.sourceDate).toBe('2026-04-17');
  });

  it('supports calendar reminders with dedicated copy and ranking', () => {
    const reminder = buildReminder('calendar', [
      createMemoryCard({
        id: 'calendar-academic',
        kind: 'academic_context',
        title: '换课当天先完成预习提纲',
        sourceRefs: [
          {
            sourceType: 'course',
            sourceId: 'course-linear-algebra',
            label: '线代课程复盘',
            date: '2026-04-19',
            excerpt: '换课当天先写提纲，听课效率更高。',
          },
        ],
      }),
      createMemoryCard({
        id: 'calendar-preference',
        kind: 'preference',
        title: '习惯先看晚课再安排任务',
        updatedAt: '2026-03-01T09:00:00.000Z',
        lastUsedAt: null,
      }),
    ]);

    expect(reminder).not.toBeNull();
    expect(reminder?.headline).toContain('本周整理');
    expect(reminder?.detail).toContain('周历');
    expect(reminder?.items[0]?.id).toBe('calendar-academic');
  });
});
