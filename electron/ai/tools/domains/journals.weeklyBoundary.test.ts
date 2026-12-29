// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mergeSettings } from '../../../../src/shared/settings';
import type { DBData } from '../../../../src/types';
import { createWriteTools } from '../writeTools';
import type { AgentToolContext } from '../toolContract';

const makeBaseDb = (startOfWeek: 0 | 1): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  countdowns: [],
  journals: {},
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  settings: mergeSettings({
    schedule: {
      startOfWeek,
      dayStartHour: 0,
    },
  }),
});

const createHarness = (startOfWeek: 0 | 1) => {
  let db = makeBaseDb(startOfWeek);
  let idSeq = 1;
  const tools = createWriteTools({
    getSnapshot: () => db,
    mutateDB: async (mutator) => {
      const draft = structuredClone(db);
      const { result } = mutator(draft);
      db = draft;
      return result;
    },
    now: () => '2026-12-10T12:00:00.000Z',
    createId: () => `wr-id-${idSeq++}`,
  });

  const getTool = (name: string) => {
    const found = tools.find((t) => t.definition.name === name);
    if (!found) {
      throw new Error(`Missing tool ${name}`);
    }
    return found;
  };

  const makeCtx = (overrides: Partial<AgentToolContext> = {}): AgentToolContext => ({
    runId: 'run-wr-boundary',
    sessionId: 'session-wr-boundary',
    nowIso: '2026-12-10T12:00:00.000Z',
    userInput: '写周回顾',
    bypassHitlWithSnapshot: true,
    ...overrides,
  });

  return { getTool, makeCtx, getDb: () => db };
};

describe('XV-02: weeklyReview.append & weeklyReview.replace natural week boundary alignment', () => {
  it('aligns Wednesday / partial dates to Monday~Sunday when startOfWeek = 1', async () => {
    const h = createHarness(1);

    // 2026-12-09 is Wednesday -> Mon 2026-12-07 ~ Sun 2026-12-13
    const appendMidWeek = await h.getTool('weeklyReview.append').execute(
      { weekStartDate: '2026-12-09', appendText: '周三记录的复盘段落。' },
      h.makeCtx({ currentToolCallId: 'c1' }),
    );
    expect(appendMidWeek.kind).toBe('ok');
    if (appendMidWeek.kind === 'ok') {
      expect(appendMidWeek.summary).toContain('2026-12-07 ~ 2026-12-13');
    }
    expect(h.getDb().weeklyReviews).toHaveLength(1);
    expect(h.getDb().weeklyReviews[0]).toMatchObject({
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      content: '周三记录的复盘段落。',
    });

    // Appending with only weekEndDate inside the same natural week hits the exact same record
    const appendByEnd = await h.getTool('weeklyReview.append').execute(
      { weekEndDate: '2026-12-11', appendText: '周五补充的总结。' },
      h.makeCtx({ currentToolCallId: 'c2' }),
    );
    expect(appendByEnd.kind).toBe('ok');
    expect(h.getDb().weeklyReviews).toHaveLength(1);
    expect(h.getDb().weeklyReviews[0]).toMatchObject({
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      content: '周三记录的复盘段落。\n\n周五补充的总结。',
    });

    // Replacing with Thursday weekStartDate normalizes and replaces the exact same Mon~Sun review
    const replaceMidWeek = await h.getTool('weeklyReview.replace').execute(
      { weekStartDate: '2026-12-10', content: '重构后的完整周复盘', nextWeekPlan: '保持早睡' },
      h.makeCtx({ currentToolCallId: 'c3' }),
    );
    expect(replaceMidWeek.kind).toBe('ok');
    if (replaceMidWeek.kind === 'ok') {
      expect(replaceMidWeek.summary).toContain('2026-12-07 ~ 2026-12-13');
    }
    expect(h.getDb().weeklyReviews).toHaveLength(1);
    expect(h.getDb().weeklyReviews[0]).toMatchObject({
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      content: '重构后的完整周复盘',
      nextWeekPlan: '保持早睡',
    });

    // Cross-week explicit range must be rejected with invalid_args
    const crossWeekAppend = await h.getTool('weeklyReview.append').execute(
      { weekStartDate: '2026-12-07', weekEndDate: '2026-12-15', appendText: '跨周' },
      h.makeCtx({ currentToolCallId: 'c4' }),
    );
    expect(crossWeekAppend).toMatchObject({
      kind: 'blocked',
      code: 'invalid_args',
    });

    const crossWeekReplace = await h.getTool('weeklyReview.replace').execute(
      { weekStartDate: '2026-12-07', weekEndDate: '2026-12-15', content: '跨周替换' },
      h.makeCtx({ currentToolCallId: 'c5' }),
    );
    expect(crossWeekReplace).toMatchObject({
      kind: 'blocked',
      code: 'invalid_args',
    });
  });

  it('aligns Wednesday / Sunday dates to Sunday~Saturday when startOfWeek = 0', async () => {
    const h = createHarness(0);

    // 2026-12-09 (Wednesday) under Sunday-start -> Sun 2026-12-06 ~ Sat 2026-12-12
    const appendSunStart = await h.getTool('weeklyReview.append').execute(
      { weekStartDate: '2026-12-09', appendText: '周日起始周的复盘。' },
      h.makeCtx({ currentToolCallId: 's1' }),
    );
    expect(appendSunStart.kind).toBe('ok');
    expect(h.getDb().weeklyReviews).toHaveLength(1);
    expect(h.getDb().weeklyReviews[0]).toMatchObject({
      startDate: '2026-12-06',
      endDate: '2026-12-12',
    });

    // Replacing by weekEndDate = 2026-12-12 updates the same Sunday~Saturday review
    const replaceByEnd = await h.getTool('weeklyReview.replace').execute(
      { weekEndDate: '2026-12-12', content: '更新后的周日起始周复盘。' },
      h.makeCtx({ currentToolCallId: 's2' }),
    );
    expect(replaceByEnd.kind).toBe('ok');
    expect(h.getDb().weeklyReviews).toHaveLength(1);
    expect(h.getDb().weeklyReviews[0]).toMatchObject({
      startDate: '2026-12-06',
      endDate: '2026-12-12',
      content: '更新后的周日起始周复盘。',
    });

    // 2026-12-13 is Sunday -> starts the NEXT week (2026-12-13 ~ 2026-12-19) under startOfWeek = 0
    const nextWeekAppend = await h.getTool('weeklyReview.append').execute(
      { weekStartDate: '2026-12-13', appendText: '新一周周日复盘。' },
      h.makeCtx({ currentToolCallId: 's3' }),
    );
    expect(nextWeekAppend.kind).toBe('ok');
    expect(h.getDb().weeklyReviews).toHaveLength(2);
    expect(h.getDb().weeklyReviews[1]).toMatchObject({
      startDate: '2026-12-13',
      endDate: '2026-12-19',
    });
  });
});
