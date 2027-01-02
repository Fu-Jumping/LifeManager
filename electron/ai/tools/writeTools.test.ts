// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import { createHabitCommands } from '../../../src/commands/habits';
import { migrateLegacyTaskLogsToRecords } from '../../../src/services/progressRecords';
import { resolveTasksForDateRange } from '../../../src/services/recurringTasks';
import { mergeSettings } from '../../../src/shared/settings';
import type { AgentRegisteredTool, AgentToolContext } from './toolContract';
import { executeAgentUndoToken } from './agentUndo';
import { createWriteTools } from './writeTools';

const NOW_ISO = '2026-12-11T10:00:00.000Z';

const createSeedSnapshot = (): DBData => ({
  tasks: [
    {
      id: 'task-1',
      title: '完成线性代数作业',
      description: '第三章习题',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      planDate: '2026-12-11',
      startDate: '2026-12-11',
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 60,
      timeSpent: 0,
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-11T08:00:00.000Z',
    },
    {
      id: 'task-2',
      title: '整理实验数据',
      status: 'todo',
      scene: 'study',
      quadrant: 'q2',
      planDate: '2026-12-11',
      startDate: '2026-12-11',
      dateMode: 'single',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-11T08:30:00.000Z',
    },
    {
      id: 'task-progress-1',
      title: '刷完 100 道算法题',
      status: 'todo',
      scene: 'study',
      quadrant: 'q2',
      dateMode: 'progress',
      startDate: '2026-12-01',
      isDailyPlan: false,
      timeSpent: 0,
      progressConfig: {
        type: 'count',
        total: 100,
        unit: '题',
        currentCount: 20,
        logs: [],
      },
      projectMeta: {
        kind: 'continuous',
        status: 'in_progress',
        manualStatus: null,
      },
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
    },
  ],
  habits: [
    {
      id: 'habit-1',
      title: '英语阅读',
      type: 'time',
      goal: 30,
      unit: '分钟',
      frequency: { type: 'daily' },
      timeOfDay: 'morning',
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
      deletedAt: null,
    },
  ],
  habitRecords: [],
  focusLogs: [
    {
      id: 'focus-1',
      date: '2026-12-11',
      startTime: '08:00',
      endTime: '08:45',
      duration: 45,
      tag: '高数',
      createdAt: '2026-12-11T08:45:00.000Z',
      updatedAt: '2026-12-11T08:45:00.000Z',
      deletedAt: null,
    },
  ],
  progressRecords: [],
  countdowns: [
    {
      id: 'cd-1',
      title: '期末答辩',
      targetDate: '2026-12-28',
      category: 'study',
      createdAt: '2026-12-01T10:00:00.000Z',
    },
  ],
  journals: {
    '2026-12-11': {
      date: '2026-12-11',
      lifeLog: '早上精神不错，完成了第一节课复习。',
      showInLibrary: true,
      updatedAt: '2026-12-11T09:00:00.000Z',
    },
  },
  dailyStats: [],
  courses: [
    {
      id: 'course-1',
      name: '高等数学',
      teacher: '张老师',
      color: '#10b981',
      schedule: [
        {
          id: 'slot-1',
          dayOfWeek: 1,
          startTime: '08:00',
          endTime: '09:40',
          weekType: 'all',
          startWeek: 1,
          endWeek: 16,
        },
      ],
      semesterId: 'sem-1',
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      deletedAt: null,
    },
  ],
  courseExceptions: [],
  semesters: [
    {
      id: 'sem-1',
      name: '2026 秋季学期',
      startDate: '2026-09-07',
      totalWeeks: 18,
      isCurrent: true,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      deletedAt: null,
    },
  ],
  weeklyReviews: [
    {
      id: 'wr-1',
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      content: '周初计划推进稳定。',
      createdAt: '2026-12-07T10:00:00.000Z',
      updatedAt: '2026-12-10T18:00:00.000Z',
      deletedAt: null,
    },
  ],
  sleepRecords: [
    {
      id: 'sleep-existing',
      date: '2026-12-10',
      bedTime: '23:30',
      wakeTime: '07:00',
      duration: 450,
      quality: 4,
      tags: ['规律'],
      createdAt: '2026-12-10T07:10:00.000Z',
      updatedAt: '2026-12-10T07:10:00.000Z',
      deletedAt: null,
    },
  ],
  dietRecords: [
    {
      id: 'diet-1',
      date: '2026-12-11',
      time: '08:00',
      type: 'breakfast',
      name: '豆浆油条',
      tags: ['canteen'],
      feeling: 'perfect',
      cost: 8,
      createdAt: '2026-12-11T08:05:00.000Z',
      updatedAt: '2026-12-11T08:05:00.000Z',
      deletedAt: null,
    },
  ],
  waterRecords: [
    {
      id: 'water:2026-12-11',
      date: '2026-12-11',
      amount: 300,
      goal: 2200,
      goalUpdatedAt: '2026-12-11T00:00:00.000Z',
      intakes: [
        {
          intakeId: 'intake-existing-1',
          time: '08:30',
          amount: 300,
          createdAt: '2026-12-11T08:30:00.000Z',
          updatedAt: '2026-12-11T08:30:00.000Z',
          deletedAt: null,
        },
      ],
      createdAt: '2026-12-11T00:00:00.000Z',
      updatedAt: '2026-12-11T08:30:00.000Z',
      deletedAt: null,
    },
  ],
});

const setupHarness = (seed = createSeedSnapshot()) => {
  let liveDb = structuredClone(seed);
  let seq = 0;
  const mutateSpy = vi.fn(
    async (mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: unknown }) => {
      const draft = structuredClone(liveDb);
      const { changedKeys, result } = mutator(draft);
      if (changedKeys.length > 0) {
        liveDb = draft;
      }
      return result;
    },
  );

  const tools = createWriteTools({
    getSnapshot: () => structuredClone(liveDb),
    mutateDB: <T,>(mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T }) =>
      mutateSpy(mutator) as Promise<T>,
    createId: () => `gen-${++seq}`,
    now: () => NOW_ISO,
  });

  const getTool = (name: string): AgentRegisteredTool => {
    const tool = tools.find((item) => item.definition.name === name);
    if (!tool) {
      throw new Error(`Missing tool: ${name}`);
    }
    return tool;
  };

  return {
    tools,
    getTool,
    getDb: () => liveDb,
    setDb: (next: DBData) => {
      liveDb = next;
    },
    mutateSpy,
  };
};

const createCtx = (overrides: Partial<AgentToolContext> = {}): AgentToolContext => ({
  runId: 'run-1',
  sessionId: 'sess-1',
  nowIso: NOW_ISO,
  userInput: '帮我执行操作',
  activeViewContext: {
    route: 'daily-summary',
    selectedDate: '2026-12-11',
  },
  ...overrides,
});

describe('writeTools', () => {
  it('registers all required domain write tools and Tier C guards with unique names', () => {
    const { tools } = setupHarness();
    const names = tools.map((t) => t.definition.name);
    expect(new Set(names).size).toBe(names.length);

    const expectedNames = [
      'task.create',
      'task.updateFields',
      'task.markStatus',
      'task.softDelete',
      'tasks.batch_reschedule',
      'tasks.batch_update',
      'sleep.upsert',
      'sleep.softDelete',
      'diet.create',
      'diet.softDelete',
      'water.setAmount',
      'water.softDeleteIntake',
      'habit.create',
      'habit.checkIn',
      'habit.archive',
      'focusLog.create',
      'focusLog.delete',
      'journal.appendDailySummary',
      'journal.replaceDay',
      'weeklyReview.append',
      'weeklyReview.replace',
      'weeklyReview.softDelete',
      'course.upsert',
      'course.softDelete',
      'course.setException',
      'semester.upsert',
      'countdown.upsert',
      'countdown.softDelete',
      'progress.log',
      'records.hard_delete',
      'system.clear_all',
      'settings.api_key',
      'settings.privacy',
    ];

    for (const name of expectedNames) {
      expect(names).toContain(name);
    }
    expect(tools.every((tool) => tool.readOnly === false)).toBe(true);
  });

  describe('Tier A domain writes', () => {
    it('creates tasks with exact fields including deletedAt: null, timeSpent: 0, range and recurring modes', async () => {
      const { getTool, getDb } = setupHarness();
      const taskCreate = getTool('task.create');

      const singleRes = await taskCreate.execute(
        {
          title: '购买教材',
          planDate: '2026-12-12',
          quadrant: 'q2',
          scene: 'study',
          isDailyPlan: true,
          estimatedTime: 30,
        },
        createCtx({ currentToolCallId: 'c-task-1' }),
      );

      expect(singleRes.kind).toBe('ok');
      if (singleRes.kind === 'ok') {
        expect(singleRes.mutatedCollections).toEqual(['tasks']);
        expect(singleRes.undoToken).toBeTruthy();
      }
      const created = getDb().tasks.find((t) => t.title === '购买教材');
      expect(created).toMatchObject({
        id: 'gen-1',
        title: '购买教材',
        planDate: '2026-12-12',
        startDate: '2026-12-12',
        dateMode: 'single',
        quadrant: 'q2',
        scene: 'study',
        status: 'todo',
        isDailyPlan: true,
        estimatedTime: 30,
        timeSpent: 0,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
        deletedAt: null,
      });

      const rangeRes = await taskCreate.execute(
        {
          title: '备考冲刺',
          dateMode: 'range',
          startDate: '2026-12-15',
          endDate: '2026-12-18',
        },
        createCtx({ currentToolCallId: 'c-task-2' }),
      );
      expect(rangeRes.kind).toBe('ok');
      const rangeTask = getDb().tasks.find((t) => t.title === '备考冲刺');
      expect(rangeTask).toMatchObject({
        dateMode: 'range',
        planDate: '2026-12-15',
        startDate: '2026-12-15',
        endDate: '2026-12-18',
        deletedAt: null,
      });
    });

    it('marks task status and allows minor single-field task.updateFields as Tier A, while elevating date/title edits to Tier B', async () => {
      const { getTool, getDb, mutateSpy } = setupHarness();

      const markRes = await getTool('task.markStatus').execute(
        { taskId: 'task-1', status: 'completed' },
        createCtx({ currentToolCallId: 'c-mark' }),
      );
      expect(markRes.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === 'task-1')?.status).toBe('completed');

      const minorUpdateRes = await getTool('task.updateFields').execute(
        { taskId: 'task-1', changes: { quadrant: 'q3', description: '改了备注' } },
        createCtx({ currentToolCallId: 'c-minor' }),
      );
      expect(minorUpdateRes.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === 'task-1')?.quadrant).toBe('q3');

      const callsBeforeTitleEdit = mutateSpy.mock.calls.length;
      const titlePauseRes = await getTool('task.updateFields').execute(
        { taskId: 'task-1', changes: { title: '重命名后的任务', planDate: '2026-12-15' } },
        createCtx({ currentToolCallId: 'c-rename' }),
      );
      expect(titlePauseRes.kind).toBe('needs_approval');
      expect(mutateSpy).toHaveBeenCalledTimes(callsBeforeTitleEdit);

      if (titlePauseRes.kind === 'needs_approval') {
        expect(titlePauseRes.draft.expectedVersions).toEqual([
          {
            collection: 'tasks',
            entityId: 'task-1',
            expectedUpdatedAt: NOW_ISO,
          },
        ]);

        const resumeRes = await getTool('task.updateFields').execute(
          { taskId: 'task-1', changes: { title: '重命名后的任务', planDate: '2026-12-15' } },
          createCtx({
            currentToolCallId: 'c-rename',
            approvedIdempotencyKeys: new Set([titlePauseRes.draft.idempotencyKey]),
          }),
        );
        expect(resumeRes.kind).toBe('ok');
        expect(getDb().tasks.find((t) => t.id === 'task-1')).toMatchObject({
          title: '重命名后的任务',
          planDate: '2026-12-15',
          startDate: '2026-12-15',
        });
      }
    });

    it('creates diet records, appends water intakes preserving goal & existing intakes, and logs focus with overnight wrap', async () => {
      const { getTool, getDb } = setupHarness();

      const dietRes = await getTool('diet.create').execute(
        {
          date: '2026-12-11',
          time: '12:15',
          type: 'lunch',
          name: '鸡胸肉沙拉',
          tags: ['canteen', 'healthy'],
          feeling: 'perfect',
          cost: 22,
        },
        createCtx({ currentToolCallId: 'c-diet' }),
      );
      expect(dietRes.kind).toBe('ok');
      const createdDiet = getDb().dietRecords.find((d) => d.name === '鸡胸肉沙拉');
      expect(createdDiet).toMatchObject({
        date: '2026-12-11',
        time: '12:15',
        type: 'lunch',
        tags: ['canteen', 'healthy'],
        feeling: 'perfect',
        cost: 22,
        deletedAt: null,
      });

      const waterRes = await getTool('water.setAmount').execute(
        { date: '2026-12-11', amount: 350, time: '14:00' },
        createCtx({ currentToolCallId: 'c-water' }),
      );
      expect(waterRes.kind).toBe('ok');
      const dayWater = getDb().waterRecords.find((w) => w.date === '2026-12-11');
      expect(dayWater?.goal).toBe(2200);
      expect(dayWater?.amount).toBe(650);
      expect(dayWater?.intakes.filter((i) => !i.deletedAt)).toHaveLength(2);

      const focusRes = await getTool('focusLog.create').execute(
        {
          date: '2026-12-10',
          startTime: '23:15',
          endTime: '00:30',
          tag: '论文精读',
          taskId: 'task-1',
        },
        createCtx({ currentToolCallId: 'c-focus' }),
      );
      expect(focusRes.kind).toBe('ok');
      const createdFocusSlices = getDb().focusLogs.filter((f) => f.tag === '论文精读' && !f.deletedAt);
      expect(createdFocusSlices).toHaveLength(2);
      expect(createdFocusSlices.reduce((sum, item) => sum + item.duration, 0)).toBe(75);
      expect(createdFocusSlices.every((item) => item.taskId === 'task-1' && item.deletedAt === null)).toBe(true);
      expect(getDb().tasks.find((t) => t.id === 'task-1')?.timeSpent).toBe(75);
    });

    it('rejects inverted focus time (15:00-14:00), same-clock sleep (00:00-00:00), invalid habit days, and supports habit.update frequency object + courseException.originalDate (AI-14/AI-15)', async () => {
      const { getTool, getDb } = setupHarness();
      const bypassCtx = createCtx({ bypassHitlWithSnapshot: true });

      const invertedFocus = await getTool('focusLog.create').execute(
        { date: '2026-12-10', startTime: '15:00', endTime: '14:00', tag: '倒挂测试' },
        bypassCtx,
      );
      expect(invertedFocus.kind).toBe('blocked');

      const zeroSleep = await getTool('sleep.upsert').execute(
        { date: '2026-12-10', bedTime: '23:00', wakeTime: '23:00' },
        bypassCtx,
      );
      expect(zeroSleep.kind).toBe('blocked');

      const badHabit = await getTool('habit.create').execute(
        { title: '非法习惯', frequency: { type: 'weekly', days: [99] } },
        bypassCtx,
      );
      expect(badHabit.kind).toBe('blocked');

      const habitUpdateRes = await getTool('habit.update').execute(
        {
          habitId: 'habit-1',
          goal: 45,
          frequency: { type: 'weekly', days: [1, 3, 5] },
        },
        bypassCtx,
      );
      expect(habitUpdateRes.kind).toBe('ok');
      expect(getDb().habits.find((h) => h.id === 'habit-1')).toMatchObject({
        goal: 45,
        frequency: { type: 'weekly', days: [1, 3, 5] },
      });

      const badRangeTask = await getTool('task.updateFields').execute(
        { taskId: 'task-1', changes: { endDate: '2026-12-01' } },
        bypassCtx,
      );
      expect(badRangeTask.kind).toBe('blocked');

      const normalizedRecurring = await getTool('task.create').execute(
        {
          title: '周日复盘',
          dateMode: 'recurring',
          planDate: '2026-12-13',
          recurringRule: { frequency: 'weekly', interval: 1, byDay: [7] },
        },
        bypassCtx,
      );
      expect(normalizedRecurring.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.title === '周日复盘')?.recurringRule?.byDay).toEqual([0]);
    });

    it('handles habit.create, habit.checkIn completion threshold, countdown.upsert, course.upsert, and progress.log', async () => {
      const { getTool, getDb } = setupHarness();

      const habitRes = await getTool('habit.create').execute(
        { title: '俯卧撑', type: 'count', goal: 30, unit: '个' },
        createCtx({ currentToolCallId: 'c-habit-create' }),
      );
      expect(habitRes.kind).toBe('ok');

      const checkInPartial = await getTool('habit.checkIn').execute(
        { habitId: 'habit-1', date: '2026-12-11', value: 20, note: '差一点' },
        createCtx({ currentToolCallId: 'c-checkin-1' }),
      );
      expect(checkInPartial.kind).toBe('ok');
      expect(getDb().habitRecords.find((r) => r.habitId === 'habit-1')).toMatchObject({
        value: 20,
        completed: false,
      });

      const checkInDone = await getTool('habit.checkIn').execute(
        { habitId: 'habit-1', date: '2026-12-11', value: 35 },
        createCtx({ currentToolCallId: 'c-checkin-2' }),
      );
      expect(checkInDone.kind).toBe('ok');
      expect(getDb().habitRecords.find((r) => r.habitId === 'habit-1')).toMatchObject({
        value: 35,
        completed: true,
      });

      const cdRes = await getTool('countdown.upsert').execute(
        { title: '寒假开始', targetDate: '2027-01-15', category: 'life' },
        createCtx({ currentToolCallId: 'c-cd' }),
      );
      expect(cdRes.kind).toBe('ok');
      expect(getDb().countdowns.some((c) => c.title === '寒假开始')).toBe(true);

      const courseRes = await getTool('course.upsert').execute(
        {
          name: '形式化方法',
          teacher: '李老师',
          schedule: [
            { dayOfWeek: 3, startTime: '10:00', endTime: '11:40', weekType: 'odd', startWeek: 1, endWeek: 16 },
          ],
        },
        createCtx({ currentToolCallId: 'c-course' }),
      );
      expect(courseRes.kind).toBe('ok');
      expect(getDb().courses.find((c) => c.name === '形式化方法')?.semesterId).toBe('sem-1');

      const progressRes = await getTool('progress.log').execute(
        { taskId: 'task-progress-1', value: 15, date: '2026-12-11', note: '完成动态规划专题' },
        createCtx({ currentToolCallId: 'c-progress' }),
      );
      expect(progressRes.kind).toBe('ok');
      if (progressRes.kind === 'ok') {
        expect(progressRes.mutatedCollections).toEqual(['progressRecords', 'tasks']);
      }
      const updatedProject = getDb().tasks.find((t) => t.id === 'task-progress-1');
      expect(updatedProject?.progressConfig?.currentCount).toBe(35);
      expect(updatedProject?.progressConfig?.logs ?? []).toHaveLength(0);
      expect(getDb().progressRecords).toHaveLength(1);
    });

    it('appends journal daily summary while preserving existing text and returning inverse undo metadata', async () => {
      const { getTool, getDb } = setupHarness();

      const res = await getTool('journal.appendDailySummary').execute(
        { date: '2026-12-11', appendText: '晚上完成了实验复盘。' },
        createCtx({ currentToolCallId: 'c-journal-append' }),
      );

      expect(res.kind).toBe('ok');
      expect(getDb().journals['2026-12-11'].lifeLog).toBe(
        '早上精神不错，完成了第一节课复习。\n\n晚上完成了实验复盘。',
      );
      if (res.kind === 'ok') {
        const undoMeta = JSON.parse(res.undoToken!) as {
          kind: string;
          previousLifeLog: string;
          appendText: string;
        };
        expect(undoMeta).toMatchObject({
          kind: 'journal.appendDailySummary',
          previousLifeLog: '早上精神不错，完成了第一节课复习。',
          appendText: '晚上完成了实验复盘。',
        });
      }
    });

    it('appends weekly review cleanly', async () => {
      const { getTool, getDb } = setupHarness();
      const res = await getTool('weeklyReview.append').execute(
        { weekStartDate: '2026-12-07', appendText: '周末补充了算法总结。' },
        createCtx({ currentToolCallId: 'c-wr-append' }),
      );
      expect(res.kind).toBe('ok');
      expect(getDb().weeklyReviews[0].content).toBe(
        '周初计划推进稳定。\n\n周末补充了算法总结。',
      );
    });
  });

  describe('sleep.upsert duration, quality clamp, and existing-date Tier B elevation', () => {
    it('calculates overnight duration and clamps quality 1..5 on a new date as Tier A', async () => {
      const { getTool, getDb } = setupHarness();
      const sleepUpsert = getTool('sleep.upsert');

      const res = await sleepUpsert.execute(
        { date: '2026-12-11', bedtime: '23:30', wakeTime: '07:00', quality: 9 },
        createCtx({ currentToolCallId: 'c-sleep-new' }),
      );
      expect(res.kind).toBe('ok');
      const saved = getDb().sleepRecords.find((r) => r.date === '2026-12-11');
      expect(saved).toMatchObject({
        duration: 450,
        quality: 5,
        deletedAt: null,
      });

      const resLowClamp = await sleepUpsert.execute(
        { date: '2026-12-12', bedTime: '01:00', wakeTime: '07:30', quality: -2 },
        createCtx({ currentToolCallId: 'c-sleep-new-2' }),
      );
      expect(resLowClamp.kind).toBe('ok');
      const savedLow = getDb().sleepRecords.find((r) => r.date === '2026-12-12');
      expect(savedLow).toMatchObject({
        duration: 390,
        quality: 1,
      });
    });

    it('elevates sleep.upsert on an existing active date to Tier B and enforces OCC on resume', async () => {
      const { getTool, getDb, mutateSpy } = setupHarness();
      const sleepUpsert = getTool('sleep.upsert');

      const pauseRes = await sleepUpsert.execute(
        { date: '2026-12-10', bedtime: '22:45', wakeTime: '06:45', quality: 5 },
        createCtx({ currentToolCallId: 'c-sleep-overwrite' }),
      );
      expect(pauseRes.kind).toBe('needs_approval');
      expect(mutateSpy).not.toHaveBeenCalled();

      if (pauseRes.kind === 'needs_approval') {
        expect(pauseRes.draft.expectedVersions).toEqual([
          {
            collection: 'sleepRecords',
            entityId: 'sleep-existing',
            date: '2026-12-10',
            expectedUpdatedAt: '2026-12-10T07:10:00.000Z',
          },
        ]);

        // Concurrent edit before approval arrives blocks with version_conflict
        const conflictHarness = setupHarness();
        const conflictSleep = conflictHarness.getTool('sleep.upsert');
        const conflictPause = await conflictSleep.execute(
          { date: '2026-12-10', bedtime: '22:45', wakeTime: '06:45', quality: 5 },
          createCtx({ currentToolCallId: 'c-sleep-occ' }),
        );
        expect(conflictPause.kind).toBe('needs_approval');
        conflictHarness.getDb().sleepRecords[0].updatedAt = '2026-12-10T09:00:00.000Z';
        const conflictOutcome = await conflictSleep.execute(
          { date: '2026-12-10', bedtime: '22:45', wakeTime: '06:45', quality: 5 },
          createCtx({
            currentToolCallId: 'c-sleep-occ',
            approvedToolCallIds: new Set(['c-sleep-occ']),
          }),
        );
        expect(conflictOutcome).toMatchObject({
          kind: 'blocked',
          code: 'version_conflict',
        });
        expect(conflictHarness.mutateSpy).not.toHaveBeenCalled();

        // Approve & execute without concurrent change
        const okRes = await sleepUpsert.execute(
          { date: '2026-12-10', bedtime: '22:45', wakeTime: '06:45', quality: 5 },
          createCtx({
            currentToolCallId: 'c-sleep-overwrite',
            approvedToolCallIds: new Set(['c-sleep-overwrite']),
          }),
        );
        expect(okRes.kind).toBe('ok');
        expect(getDb().sleepRecords.find((r) => r.id === 'sleep-existing')).toMatchObject({
          bedTime: '22:45',
          wakeTime: '06:45',
          duration: 480,
          quality: 5,
        });
      }
    });
  });

  describe('Proactive suggestion elevation & Tier B HITL gate', () => {
    it('pauses ANY proactive suggestion (even single task.create) and executes only after approval', async () => {
      const { getTool, getDb, mutateSpy } = setupHarness();
      const taskCreate = getTool('task.create');

      const pauseRes = await taskCreate.execute(
        { title: '主动建议：补充错题本', planDate: '2026-12-11' },
        createCtx({
          currentToolCallId: 'c-proactive-1',
          isProactiveSuggestion: true,
        }),
      );

      expect(pauseRes.kind).toBe('needs_approval');
      expect(mutateSpy).not.toHaveBeenCalled();
      expect(getDb().tasks.some((t) => t.title === '主动建议：补充错题本')).toBe(false);

      if (pauseRes.kind === 'needs_approval') {
        const resumeRes = await taskCreate.execute(
          { title: '主动建议：补充错题本', planDate: '2026-12-11' },
          createCtx({
            currentToolCallId: 'c-proactive-1',
            isProactiveSuggestion: true,
            approvedToolCallIds: new Set(['c-proactive-1']),
          }),
        );
        expect(resumeRes.kind).toBe('ok');
        expect(getDb().tasks.some((t) => t.title === '主动建议：补充错题本')).toBe(true);
      }
    });

    it('handles task.softDelete pause, soft-delete fields, OCC conflict blocking, and duplicate idempotency blocking', async () => {
      const { getTool, getDb, mutateSpy } = setupHarness();
      const softDelete = getTool('task.softDelete');

      const pauseRes = await softDelete.execute(
        { taskId: 'task-1' },
        createCtx({ currentToolCallId: 'c-del-1' }),
      );
      expect(pauseRes.kind).toBe('needs_approval');
      expect(mutateSpy).not.toHaveBeenCalled();

      // Simulate concurrent edit before approval arrives
      const harness2 = setupHarness();
      const sd2 = harness2.getTool('task.softDelete');
      const p2 = await sd2.execute(
        { taskId: 'task-1' },
        createCtx({ currentToolCallId: 'c-del-occ' }),
      );
      expect(p2.kind).toBe('needs_approval');
      harness2.getDb().tasks[0].updatedAt = '2026-12-11T09:59:00.000Z';

      const conflictRes = await sd2.execute(
        { taskId: 'task-1' },
        createCtx({
          currentToolCallId: 'c-del-occ',
          approvedToolCallIds: new Set(['c-del-occ']),
        }),
      );
      expect(conflictRes).toMatchObject({
        kind: 'blocked',
        code: 'version_conflict',
      });
      expect(harness2.mutateSpy).not.toHaveBeenCalled();

      // Clean approval path + duplicate replay protection
      const okRes = await softDelete.execute(
        { taskId: 'task-1' },
        createCtx({
          currentToolCallId: 'c-del-1',
          approvedToolCallIds: new Set(['c-del-1']),
        }),
      );
      expect(okRes.kind).toBe('ok');
      const softDeletedTask = getDb().tasks.find((t) => t.id === 'task-1');
      expect(softDeletedTask).toBeDefined();
      expect(softDeletedTask?.deletedAt).toBe(NOW_ISO);
      expect(softDeletedTask?.updatedAt).toBe(NOW_ISO);

      const replayRes = await softDelete.execute(
        { taskId: 'task-1' },
        createCtx({
          currentToolCallId: 'c-del-1',
          approvedToolCallIds: new Set(['c-del-1']),
        }),
      );
      expect(replayRes).toMatchObject({
        kind: 'blocked',
        code: 'duplicate_idempotency',
        recoverable: false,
      });
    });

    it('pauses tasks.batch_reschedule with expectedVersions for every task and blocks atomically if any task changed', async () => {
      const { getTool, getDb, mutateSpy } = setupHarness();
      const batchReschedule = getTool('tasks.batch_reschedule');
      const args = {
        items: [
          { taskId: 'task-1', planDate: '2026-12-14', startTime: '09:00', endTime: '10:30' },
          { taskId: 'task-2', planDate: '2026-12-15' },
        ],
      };

      const pauseRes = await batchReschedule.execute(
        args,
        createCtx({ currentToolCallId: 'c-batch-1' }),
      );
      expect(pauseRes.kind).toBe('needs_approval');
      expect(mutateSpy).not.toHaveBeenCalled();

      if (pauseRes.kind === 'needs_approval') {
        expect(pauseRes.draft.expectedVersions).toEqual([
          { collection: 'tasks', entityId: 'task-1', expectedUpdatedAt: '2026-12-11T08:00:00.000Z' },
          { collection: 'tasks', entityId: 'task-2', expectedUpdatedAt: '2026-12-11T08:30:00.000Z' },
        ]);

        // Modify ONLY task-2 concurrently -> entire batch must fail with version_conflict
        getDb().tasks[1].updatedAt = '2026-12-11T09:50:00.000Z';
        const conflictRes = await batchReschedule.execute(
          args,
          createCtx({
            currentToolCallId: 'c-batch-1',
            approvedIdempotencyKeys: new Set([pauseRes.draft.idempotencyKey]),
          }),
        );
        expect(conflictRes).toMatchObject({
          kind: 'blocked',
          code: 'version_conflict',
        });
        expect(mutateSpy).not.toHaveBeenCalled();
        expect(getDb().tasks[0].planDate).toBe('2026-12-11');
      }

      // Fresh batch reschedule succeeds atomically when versions match
      const freshHarness = setupHarness();
      const freshBatch = freshHarness.getTool('tasks.batch_reschedule');
      const p = await freshBatch.execute(args, createCtx({ currentToolCallId: 'c-batch-ok' }));
      expect(p.kind).toBe('needs_approval');
      const ok = await freshBatch.execute(
        args,
        createCtx({
          currentToolCallId: 'c-batch-ok',
          approvedToolCallIds: new Set(['c-batch-ok']),
        }),
      );
      expect(ok.kind).toBe('ok');
      expect(freshHarness.getDb().tasks[0]).toMatchObject({
        planDate: '2026-12-14',
        startTime: '09:00',
        endTime: '10:30',
        updatedAt: NOW_ISO,
      });
      expect(freshHarness.getDb().tasks[1]).toMatchObject({
        planDate: '2026-12-15',
        updatedAt: NOW_ISO,
      });
    });

    it('supports remaining Tier B tools (batch_update, soft deletes, archive, journal/weekly replace, course exception, semester)', async () => {
      const { getTool, getDb } = setupHarness();

      const approveAndRun = async (
        name: string,
        args: Record<string, unknown>,
        callId: string,
      ) => {
        const tool = getTool(name);
        const pause = await tool.execute(args, createCtx({ currentToolCallId: callId }));
        expect(pause.kind).toBe('needs_approval');
        const res = await tool.execute(
          args,
          createCtx({
            currentToolCallId: callId,
            approvedToolCallIds: new Set([callId]),
          }),
        );
        expect(res.kind).toBe('ok');
        return res;
      };

      await approveAndRun(
        'tasks.batch_update',
        {
          items: [
            { taskId: 'task-1', changes: { quadrant: 'q2' } },
            { taskId: 'task-2', changes: { status: 'in_review' } },
          ],
        },
        'c-bu',
      );
      expect(getDb().tasks[0].quadrant).toBe('q2');
      expect(getDb().tasks[1].status).toBe('in_review');

      await approveAndRun('journal.replaceDay', { date: '2026-12-11', content: '全新日记正文' }, 'c-jrep');
      expect(getDb().journals['2026-12-11'].lifeLog).toBe('全新日记正文');

      await approveAndRun('weeklyReview.replace', { weekStartDate: '2026-12-07', content: '全新周回顾' }, 'c-wrep');
      expect(getDb().weeklyReviews[0].content).toBe('全新周回顾');

      await approveAndRun(
        'course.setException',
        { courseId: 'course-1', date: '2026-12-14', action: 'cancel', reason: '教师出差' },
        'c-cexp',
      );
      expect(getDb().courseExceptions).toHaveLength(1);

      await approveAndRun(
        'semester.upsert',
        { name: '2027 春季学期', startDate: '2027-02-22', totalWeeks: 18, isCurrent: true },
        'c-sem',
      );
      expect(getDb().semesters.find((s) => s.id === 'sem-1')?.isCurrent).toBe(false);
      expect(getDb().semesters.find((s) => s.name === '2027 春季学期')?.isCurrent).toBe(true);

      await approveAndRun('sleep.softDelete', { recordId: 'sleep-existing' }, 'c-sdel');
      expect(getDb().sleepRecords[0].deletedAt).toBe(NOW_ISO);

      await approveAndRun('diet.softDelete', { recordId: 'diet-1' }, 'c-ddel');
      expect(getDb().dietRecords[0].deletedAt).toBe(NOW_ISO);

      await approveAndRun('water.softDeleteIntake', { date: '2026-12-11', intakeId: 'intake-existing-1' }, 'c-wdel');
      expect(getDb().waterRecords[0].intakes[0].deletedAt).toBe(NOW_ISO);
      expect(getDb().waterRecords[0].amount).toBe(0);

      await approveAndRun('habit.archive', { habitId: 'habit-1' }, 'c-harch');
      expect(getDb().habits[0].archived).toBe(true);
      expect(getDb().habits[0].deletedAt).toBe(NOW_ISO);

      await approveAndRun('focusLog.delete', { recordId: 'focus-1' }, 'c-fdel');
      expect(getDb().focusLogs[0].deletedAt).toBe(NOW_ISO);

      await approveAndRun('course.softDelete', { courseId: 'course-1' }, 'c-cdel');
      expect(getDb().courses[0].deletedAt).toBe(NOW_ISO);

      await approveAndRun('countdown.softDelete', { countdownId: 'cd-1' }, 'c-cddel');
      expect(getDb().countdowns[0].deletedAt).toBe(NOW_ISO);

      await approveAndRun('weeklyReview.softDelete', { recordId: 'wr-1' }, 'c-wrdel');
      expect(getDb().weeklyReviews[0].deletedAt).toBe(NOW_ISO);
    });

    it('preserves pause-time OCC check even when approved resume tweaks args via modifiedArgs', async () => {
      const { getTool, getDb, mutateSpy } = setupHarness();
      const updateTool = getTool('task.updateFields');

      const pauseRes = await updateTool.execute(
        { taskId: 'task-1', changes: { planDate: '2026-12-16' } },
        createCtx({ currentToolCallId: 'c-mod-occ' }),
      );
      expect(pauseRes.kind).toBe('needs_approval');

      // Concurrent edit happens before resume
      getDb().tasks[0].updatedAt = '2026-12-11T09:58:00.000Z';

      // User approves with tweaked planDate (2026-12-18) -> still blocked by pause-time OCC!
      const conflictRes = await updateTool.execute(
        { taskId: 'task-1', changes: { planDate: '2026-12-18' } },
        createCtx({
          currentToolCallId: 'c-mod-occ',
          approvedToolCallIds: new Set(['c-mod-occ']),
        }),
      );
      expect(conflictRes).toMatchObject({
        kind: 'blocked',
        code: 'version_conflict',
      });
      expect(mutateSpy).not.toHaveBeenCalled();
    });
  });

  describe('Tier C hard blocks & recoverable validation failures', () => {
    it('always blocks Tier C guard tools and Tier C arg flags regardless of approvals', async () => {
      const { getTool, mutateSpy } = setupHarness();
      const tierCNames = [
        'records.hard_delete',
        'system.clear_all',
        'settings.api_key',
        'settings.privacy',
      ];

      for (const name of tierCNames) {
        const tool = getTool(name);
        expect(tool.riskTier).toBe('tier_c');
        const outcome = await tool.execute(
          { reason: 'test' },
          createCtx({
            currentToolCallId: `c-${name}`,
            approvedToolCallIds: new Set([`c-${name}`]),
          }),
        );
        expect(outcome).toMatchObject({
          kind: 'blocked',
          code: 'tier_c_forbidden',
          recoverable: false,
        });
      }

      const flagBlocked = await getTool('task.softDelete').execute(
        { taskId: 'task-1', hardDelete: true },
        createCtx({ currentToolCallId: 'c-flag-block' }),
      );
      expect(flagBlocked).toMatchObject({
        kind: 'blocked',
        code: 'tier_c_forbidden',
        recoverable: false,
      });
      expect(mutateSpy).not.toHaveBeenCalled();
    });

    it('returns recoverable invalid_args and not_found without touching mutateDB', async () => {
      const { getTool, getDb, setDb, mutateSpy } = setupHarness();

      const badCases: Array<[string, Record<string, unknown>]> = [
        ['task.create', { title: '   ' }],
        ['task.create', { title: 'Test', planDate: '2026-02-30' }],
        ['task.create', { title: 'Range', dateMode: 'range', startDate: '2026-12-20', endDate: '2026-12-10' }],
        ['task.updateFields', { taskId: 'task-1', changes: {} }],
        ['task.markStatus', { taskId: 'task-1', status: 'nonexistent' }],
        ['tasks.batch_reschedule', { items: [] }],
        ['tasks.batch_reschedule', { items: [{ taskId: 'task-1', planDate: '2026-12-12' }, { taskId: 'task-1', planDate: '2026-12-13' }] }],
        ['sleep.upsert', { bedtime: '25:99', wakeTime: '07:00' }],
        ['water.setAmount', { amount: -100 }],
        ['diet.create', { name: '米饭', type: 'brunch' }],
        ['focusLog.create', { startTime: '09:00', endTime: '09:00' }],
        ['journal.appendDailySummary', { appendText: '' }],
        ['progress.log', { taskId: 'task-1', value: 1 }], // task-1 has no progressConfig
      ];

      for (const [toolName, args] of badCases) {
        const res = await getTool(toolName).execute(args, createCtx());
        expect(res).toMatchObject({
          kind: 'blocked',
          code: 'invalid_args',
          recoverable: true,
        });
      }

      const missingTarget = await getTool('task.softDelete').execute(
        { taskId: 'task-missing' },
        createCtx(),
      );
      expect(missingTarget).toMatchObject({
        kind: 'blocked',
        code: 'not_found',
        recoverable: true,
      });

      // course.upsert requires valid existing or target semesterId
      const missingSemCourse = await getTool('course.upsert').execute(
        { name: '操作系统', semesterId: 'sem-missing' },
        createCtx(),
      );
      expect(missingSemCourse).toMatchObject({
        kind: 'blocked',
        code: 'not_found',
        recoverable: true,
      });

      const emptySemDb = structuredClone(getDb());
      emptySemDb.semesters = [];
      setDb(emptySemDb);
      const noActiveSemCourse = await getTool('course.upsert').execute(
        { name: '操作系统' },
        createCtx(),
      );
      expect(noActiveSemCourse).toMatchObject({
        kind: 'blocked',
        code: 'not_found',
        recoverable: true,
      });

      const disallowed = await getTool('task.create').execute(
        { title: 'Blocked by allowlist' },
        createCtx({ allowedTools: new Set(['diet.create']) }),
      );
      expect(disallowed).toMatchObject({
        kind: 'blocked',
        code: 'tool_not_allowed',
        recoverable: false,
      });

      expect(mutateSpy).not.toHaveBeenCalled();
    });

    it('course.setException resolves courseName or name-in-courseId safely and blocks ambiguous or missing courses', async () => {
      const { getTool, getDb, setDb, mutateSpy } = setupHarness();

      const mathDb = structuredClone(getDb());
      mathDb.courses = [
        {
          ...mathDb.courses[0],
          id: 'course-math',
          name: '高等数学',
        },
      ];
      setDb(mathDb);

      const tool = getTool('course.setException');

      // 1) 传 courseName: '高等数学' -> 生成 Tier B 审批草稿并在批准后写入 courseExceptions
      const byNamePause = await tool.execute(
        { courseName: '高等数学', date: '2026-12-14', action: 'cancel', reason: '教师出差' },
        createCtx({ currentToolCallId: 'c-cexp-name' }),
      );
      expect(byNamePause.kind).toBe('needs_approval');
      if (byNamePause.kind === 'needs_approval') {
        expect(byNamePause.draft.expectedVersions).toEqual([
          { collection: 'courses', entityId: 'course-math', expectedUpdatedAt: '2026-09-01T00:00:00.000Z' },
        ]);
      }
      const byNameOk = await tool.execute(
        { courseName: '高等数学', date: '2026-12-14', action: 'cancel', reason: '教师出差' },
        createCtx({
          currentToolCallId: 'c-cexp-name',
          approvedToolCallIds: new Set(['c-cexp-name']),
        }),
      );
      expect(byNameOk.kind).toBe('ok');
      expect(getDb().courseExceptions).toHaveLength(1);
      expect(getDb().courseExceptions[0].courseId).toBe('course-math');

      // 2) 直接将课名 '高等数学' 误传入 courseId -> 同样解析到 course-math 并生成 Tier B 草稿，批准后写入
      const byIdAsNamePause = await tool.execute(
        { courseId: '高等数学', date: '2026-12-15', action: 'note', note: '调至周四' },
        createCtx({ currentToolCallId: 'c-cexp-idname' }),
      );
      expect(byIdAsNamePause.kind).toBe('needs_approval');
      if (byIdAsNamePause.kind === 'needs_approval') {
        expect(byIdAsNamePause.draft.expectedVersions).toEqual([
          { collection: 'courses', entityId: 'course-math', expectedUpdatedAt: '2026-09-01T00:00:00.000Z' },
        ]);
      }
      const byIdAsNameOk = await tool.execute(
        { courseId: '高等数学', date: '2026-12-15', action: 'note', note: '调至周四' },
        createCtx({
          currentToolCallId: 'c-cexp-idname',
          approvedToolCallIds: new Set(['c-cexp-idname']),
        }),
      );
      expect(byIdAsNameOk.kind).toBe('ok');
      expect(getDb().courseExceptions).toHaveLength(2);
      expect(getDb().courseExceptions[1].courseId).toBe('course-math');

      // 3) 库内同时存在「高等数学A」「高等数学B」，传模糊名称 '高等数学' -> 安全拦下并提示命中多门相似课程
      const mutateCountBeforeBlock = mutateSpy.mock.calls.length;
      const ambiguousDb = structuredClone(getDb());
      ambiguousDb.courses = [
        { ...mathDb.courses[0], id: 'course-math-a', name: '高等数学A' },
        { ...mathDb.courses[0], id: 'course-math-b', name: '高等数学B' },
      ];
      setDb(ambiguousDb);

      const ambiguousRes = await tool.execute(
        { courseName: '高等数学', date: '2026-12-16', action: 'cancel' },
        createCtx({ currentToolCallId: 'c-cexp-ambiguous' }),
      );
      expect(ambiguousRes).toMatchObject({
        kind: 'blocked',
        code: 'invalid_args',
        recoverable: true,
      });
      if (ambiguousRes.kind === 'blocked') {
        expect(ambiguousRes.message).toContain('命中多门相似课程');
        expect(ambiguousRes.message).toContain('高等数学A');
        expect(ambiguousRes.message).toContain('高等数学B');
        expect(ambiguousRes.message).toContain('records.query({ collection: "courses" })');
      }

      // 4) 传不存在的课名 -> 返回 not_found 且给出 records.query({ collection: "courses" }) 引导提示
      const notFoundRes = await tool.execute(
        { courseName: '量子力学', date: '2026-12-16', action: 'cancel' },
        createCtx({ currentToolCallId: 'c-cexp-notfound' }),
      );
      expect(notFoundRes).toMatchObject({
        kind: 'blocked',
        code: 'not_found',
        recoverable: true,
      });
      if (notFoundRes.kind === 'blocked') {
        expect(notFoundRes.message).toContain('未找到课程「量子力学」');
        expect(notFoundRes.message).toContain('records.query({ collection: "courses" })');
      }

      // 5) 既不传 courseId 也不传 courseName -> 参数校验失败
      const missingBothRes = await tool.execute(
        { date: '2026-12-16', action: 'cancel' },
        createCtx({ currentToolCallId: 'c-cexp-missing' }),
      );
      expect(missingBothRes).toMatchObject({
        kind: 'blocked',
        code: 'invalid_args',
        recoverable: true,
      });

      expect(mutateSpy).toHaveBeenCalledTimes(mutateCountBeforeBlock);
    });

    it('progress.log resolves project task via taskTitle or progressRecord id and rejects ambiguous/missing targets', async () => {
      const { getTool, getDb, setDb } = setupHarness();
      const seededDb = structuredClone(getDb());
      seededDb.tasks.push({
        id: 'task-proj-thesis',
        title: '毕业论文进度',
        status: 'todo',
        scene: 'study',
        quadrant: 'q1',
        planDate: '2026-12-11',
        startDate: '2026-11-15',
        endDate: '2026-12-28',
        dateMode: 'range',
        isDailyPlan: false,
        estimatedTime: 120,
        timeSpent: 0,
        progressConfig: {
          type: 'count',
          total: 100,
          unit: '%',
          currentCount: 45,
          logs: [],
        },
        createdAt: '2026-11-15T10:00:00.000Z',
        updatedAt: '2026-12-10T18:00:00.000Z',
        deletedAt: null,
      });
      seededDb.progressRecords.push({
        id: 'prog-thesis',
        taskId: 'task-proj-thesis',
        date: '2026-12-10',
        unitType: 'count',
        delta: 45,
        source: 'manual',
        createdAt: '2026-11-15T10:00:00.000Z',
        updatedAt: '2026-12-10T18:00:00.000Z',
        deletedAt: null,
      });
      setDb(seededDb);

      const tool = getTool('progress.log');

      // 1) 通过 progressRecord id ('prog-thesis') 反向定位父任务写入 60%
      const byRecordId = await tool.execute(
        { taskId: 'prog-thesis', value: 60, mode: 'absolute', date: '2026-12-11' },
        createCtx({ currentToolCallId: 'c-prog-1' }),
      );
      expect(byRecordId.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === 'task-proj-thesis')?.progressConfig?.currentCount).toBe(60);

      // 2) 通过 taskTitle 定位写入 75%
      const byTitle = await tool.execute(
        { taskTitle: '毕业论文进度', value: 75, mode: 'absolute', date: '2026-12-11' },
        createCtx({ currentToolCallId: 'c-prog-2' }),
      );
      expect(byTitle.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === 'task-proj-thesis')?.progressConfig?.currentCount).toBe(75);

      // 3) 不存在的项目返回 not_found
      const missingRes = await tool.execute(
        { taskTitle: '不存在的研究课题', value: 10, mode: 'absolute' },
        createCtx({ currentToolCallId: 'c-prog-3' }),
      );
      expect(missingRes).toMatchObject({ kind: 'blocked', code: 'not_found' });
    });

    it('water.softDeleteIntake resolves exact intakeId, single-intake day id fallback, and rejects multi-intake ambiguity', async () => {
      const { getTool, getDb, setDb } = setupHarness();
      const seededDb = structuredClone(getDb());
      seededDb.waterRecords = [
        {
          id: 'water-day-single',
          date: '2026-12-11',
          amount: 500,
          goal: 2000,
          intakes: [
            {
              intakeId: 'intake-500',
              amount: 500,
              time: '14:00',
              createdAt: '2026-12-11T14:00:00.000Z',
              updatedAt: '2026-12-11T14:00:00.000Z',
            },
          ],
          createdAt: '2026-12-11T14:00:00.000Z',
          updatedAt: '2026-12-11T14:00:00.000Z',
        },
        {
          id: 'water-day-multi',
          date: '2026-12-10',
          amount: 600,
          goal: 2000,
          intakes: [
            {
              intakeId: 'intake-a',
              amount: 300,
              time: '09:00',
              createdAt: '2026-12-10T09:00:00.000Z',
              updatedAt: '2026-12-10T09:00:00.000Z',
            },
            {
              intakeId: 'intake-b',
              amount: 300,
              time: '15:00',
              createdAt: '2026-12-10T15:00:00.000Z',
              updatedAt: '2026-12-10T15:00:00.000Z',
            },
          ],
          createdAt: '2026-12-10T09:00:00.000Z',
          updatedAt: '2026-12-10T15:00:00.000Z',
        },
      ];
      setDb(seededDb);

      const tool = getTool('water.softDeleteIntake');

      // 1) 传 day.id（单条明细日）允许安全定位删除
      const byDayIdDraft = await tool.execute(
        { date: '2026-12-11', intakeId: 'water-day-single' },
        createCtx({ currentToolCallId: 'c-water-day-single' }),
      );
      expect(byDayIdDraft.kind).toBe('needs_approval');
      const byDayIdApproved = await tool.execute(
        { date: '2026-12-11', intakeId: 'water-day-single' },
        createCtx({ currentToolCallId: 'c-water-day-single', approvedToolCallIds: new Set(['c-water-day-single']) }),
      );
      expect(byDayIdApproved.kind).toBe('ok');
      expect(getDb().waterRecords.find((r) => r.date === '2026-12-11')?.amount).toBe(0);

      // 2) 多条明细日传 day.id 仍拦截要求提供精确 intakeId
      const multiDayBlock = await tool.execute(
        { date: '2026-12-10', intakeId: 'water-day-multi' },
        createCtx({ currentToolCallId: 'c-water-day-multi' }),
      );
      expect(multiDayBlock).toMatchObject({ kind: 'blocked', code: 'invalid_args', recoverable: true });

      // 3) 传精确 intakeId 删除成功
      const exactApproved = await tool.execute(
        { date: '2026-12-10', intakeId: 'intake-a' },
        createCtx({ currentToolCallId: 'c-water-exact', approvedToolCallIds: new Set(['c-water-exact']) }),
      );
      expect(exactApproved.kind).toBe('ok');
      expect(getDb().waterRecords.find((r) => r.date === '2026-12-10')?.amount).toBe(300);
    });
  });

  describe('ISS-030 & ISS-031 guards against fabricated sleep/water numbers and duplicate diet logs', () => {
    it('blocks sleep.upsert and water.setAmount when user only gives vague duration or container words without explicit numbers', async () => {
      const { getTool } = setupHarness();
      const sleepUpsert = getTool('sleep.upsert');
      const waterSet = getTool('water.setAmount');

      const vagueSleep = await sleepUpsert.execute(
        { date: '2026-12-11', bedtime: '00:00', wakeTime: '07:00', quality: 3 },
        createCtx({ userInput: '昨晚睡了七个钟，帮我记下睡眠。' }),
      );
      expect(vagueSleep).toMatchObject({ kind: 'blocked', code: 'invalid_args', recoverable: false });

      const explicitSleep = await sleepUpsert.execute(
        { date: '2026-12-11', bedtime: '23:30', wakeTime: '06:30', quality: 3 },
        createCtx({ userInput: '昨晚23:30睡到06:30，大概7小时。' }),
      );
      expect(explicitSleep.kind).toBe('ok');

      const missingWakeSleep = await sleepUpsert.execute(
        { date: '2026-12-11', bedtime: '23:30', wakeTime: '07:00', quality: 2 },
        createCtx({ userInput: '其实十一点半就躺下了，在床上刷手机刷到快两点才真的迷迷糊糊睡着，今天起得也晚。' }),
      );
      expect(missingWakeSleep).toMatchObject({ kind: 'blocked', code: 'invalid_args', recoverable: false });

      const vagueWater = await waterSet.execute(
        { date: '2026-12-11', amount: 300 },
        createCtx({ userInput: '刚咕咚咕咚灌了一大杯温水，帮我记上。' }),
      );
      expect(vagueWater).toMatchObject({ kind: 'blocked', code: 'invalid_args', recoverable: false });

      const explicitWater = await waterSet.execute(
        { date: '2026-12-11', amount: 350 },
        createCtx({ userInput: '刚喝了一大杯 350ml 温水。' }),
      );
      expect(explicitWater.kind).toBe('ok');
    });

    it('blocks identical duplicate same-day diet.create unless user confirms repeat entry', async () => {
      const { getTool, getDb } = setupHarness();
      const seededDb = getDb();
      seededDb.dietRecords = [
        {
          id: 'diet-seed-1',
          date: '2026-12-10',
          time: '12:15',
          type: 'lunch',
          name: '食堂番茄牛肉面',
          tags: ['canteen'],
          feeling: 'perfect',
          cost: 18,
          createdAt: '2026-12-10T12:15:00.000Z',
          updatedAt: '2026-12-10T12:15:00.000Z',
          deletedAt: null,
        },
      ];

      const dietCreate = getTool('diet.create');
      const dupRes = await dietCreate.execute(
        { date: '2026-12-10', type: 'lunch', name: '食堂番茄牛肉面', cost: 18 },
        createCtx({ userInput: '帮我补记一下昨天 2026-12-10 中午吃的「食堂番茄牛肉面」花了 18 元。' }),
      );
      expect(dupRes).toMatchObject({ kind: 'blocked', code: 'invalid_args', recoverable: false });
      expect(getDb().dietRecords).toHaveLength(1);

      const confirmedDupRes = await dietCreate.execute(
        { date: '2026-12-10', type: 'lunch', name: '食堂番茄牛肉面', cost: 18 },
        createCtx({ userInput: '我确实昨天中午又吃了一碗，帮我再记一笔。' }),
      );
      expect(confirmedDupRes.kind).toBe('ok');
      expect(getDb().dietRecords).toHaveLength(2);
    });

    it('resolves logical date via dayStartHour when activeViewContext is omitted and triggers onJournalMutated', async () => {
      const seed = createSeedSnapshot();
      seed.settings = {
        schedule: {
          startHour: 8,
          endHour: 22,
          startOfWeek: 1,
          dayStartHour: 5,
          timeFormat: '24h',
          dateFormat: 'YYYY-MM-DD',
          dateSeparator: '-',
        },
      } as unknown as DBData['settings'];

      const onJournalMutated = vi.fn();
      let liveDb = structuredClone(seed);
      const tools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB: async (mutator) => {
          const draft = structuredClone(liveDb);
          const { changedKeys, result } = mutator(draft);
          if (changedKeys.length > 0) liveDb = draft;
          return result;
        },
        createId: () => 'gen-logical-1',
        now: () => '2026-12-18T03:00:00',
        onJournalMutated,
      });
      const getTool = (name: string) => tools.find((t) => t.definition.name === name)!;

      const lateNightCtx = createCtx({
        nowIso: '2026-12-18T03:00:00',
        activeViewContext: undefined,
        bypassHitlWithSnapshot: true,
      });

      const waterRes = await getTool('water.setAmount').execute({ amount: 250 }, lateNightCtx);
      expect(waterRes.kind).toBe('ok');
      expect(liveDb.waterRecords.some((r) => r.date === '2026-12-17')).toBe(true);

      const journalMetaRes = await getTool('journal.update_meta').execute(
        { mood: 'calm', starred: true, showInLibrary: true },
        lateNightCtx,
      );
      expect(journalMetaRes.kind).toBe('ok');
      expect(liveDb.journals['2026-12-17']).toMatchObject({
        date: '2026-12-17',
        mood: 'calm',
        starred: true,
        showInLibrary: true,
      });
      expect(onJournalMutated).toHaveBeenCalledWith(
        '2026-12-17',
        expect.objectContaining({ date: '2026-12-17', mood: 'calm' }),
      );
    });

    it('supports all 20 parity write tools and bypassHitlWithSnapshot while keeping Tier C blocked', async () => {
      const seed = createSeedSnapshot();
      seed.tasks.push(
        {
          id: 'task-deleted',
          title: '已删除任务',
          status: 'todo',
          dateMode: 'single',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: '2026-12-10T12:00:00.000Z',
        },
        {
          id: 'task-rec',
          title: '每周复盘',
          status: 'todo',
          dateMode: 'recurring',
          startDate: '2026-12-11',
          recurringRule: { frequency: 'weekly', interval: 1 },
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: null,
        },
        {
          id: 'task-proj',
          title: '毕业设计',
          status: 'todo',
          dateMode: 'progress',
          startDate: '2026-12-01',
          endDate: '2026-12-31',
          isDailyPlan: false,
          timeSpent: 0,
          progressConfig: {
            type: 'count',
            total: 10,
            currentCount: 2,
            unit: '章',
            logs: [],
          },
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: null,
        },
      );
      seed.progressRecords = [
        {
          id: 'pr-1',
          taskId: 'task-proj',
          date: '2026-12-10',
          unitType: 'count',
          delta: 2,
          source: 'manual',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: null,
        },
      ];
      seed.focusLogs = [
        {
          id: 'fl-1',
          sessionId: 'fs-1',
          date: '2026-12-11',
          startTime: '09:00',
          endTime: '09:30',
          duration: 30,
          tag: '学习',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: null,
        },
        {
          id: 'fl-del',
          sessionId: 'fs-del',
          date: '2026-12-10',
          startTime: '15:00',
          endTime: '15:25',
          duration: 25,
          tag: '阅读',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: '2026-12-10T16:00:00.000Z',
        },
      ];
      seed.habitRecords = [
        {
          id: 'hr-1',
          habitId: 'habit-1',
          date: '2026-12-11',
          value: 1,
          completed: true,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: null,
        },
      ];
      seed.waterRecords = [
        {
          id: 'w-2026-12-11',
          date: '2026-12-11',
          amount: 200,
          goal: 2000,
          goalUpdatedAt: NOW_ISO,
          intakes: [
            {
              intakeId: 'int-del',
              time: '09:00',
              amount: 300,
              createdAt: NOW_ISO,
              updatedAt: NOW_ISO,
              deletedAt: NOW_ISO,
            },
          ],
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ];
      seed.semesters = [
        {
          id: 'sem-1',
          name: '2026秋',
          startDate: '2026-09-01',
          totalWeeks: 20,
          isCurrent: true,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ];
      seed.courseExceptions = [
        {
          id: 'ce-1',
          courseId: 'course-1',
          date: '2026-12-11',
          action: 'cancel',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: null,
        },
      ];

      const generateReflectionLetter = vi.fn(async () => ({
        weekStart: '2026-12-07',
        weekEnd: '2026-12-13',
        observations: [{ dimension: 'focus', text: '本周专注连贯' }],
        suggestedAction: { title: '保持每日 2 个番茄', note: '从早上开始' },
        encouragement: '稳步推进中',
        derivedFrom: ['focus'],
      }));

      let liveDb = structuredClone(seed);
      let seq = 0;
      const tools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB: async (mutator) => {
          const draft = structuredClone(liveDb);
          const { changedKeys, result } = mutator(draft);
          if (changedKeys.length > 0) liveDb = draft;
          return result;
        },
        createId: () => `parity-${++seq}`,
        now: () => NOW_ISO,
        generateReflectionLetter,
      });
      const getTool = (name: string) => {
        const found = tools.find((t) => t.definition.name === name);
        if (!found) throw new Error(`Missing parity tool: ${name}`);
        return found;
      };

      const bypassCtx = createCtx({ bypassHitlWithSnapshot: true });

      // Tier B tool pauses without bypass, executes & returns undoToken with bypass
      const tierBDraft = await getTool('taskProgress.soft_delete').execute(
        { recordId: 'pr-1' },
        createCtx(),
      );
      expect(tierBDraft.kind).toBe('needs_approval');

      const tierCStillBlocked = await getTool('records.hard_delete').execute({}, bypassCtx);
      expect(tierCStillBlocked).toMatchObject({ kind: 'blocked', code: 'tier_c_forbidden' });

      const calls: Array<{ name: string; args: Record<string, unknown> }> = [
        { name: 'task.restore', args: { taskId: 'task-deleted' } },
        { name: 'taskOccurrence.upsert', args: { taskId: 'task-rec', date: '2026-12-11', status: 'completed' } },
        { name: 'taskProgress.set_status', args: { taskId: 'task-proj', status: 'paused', date: '2026-12-11' } },
        { name: 'taskProgress.soft_delete', args: { recordId: 'pr-1' } },
        { name: 'focusLog.replace', args: { recordId: 'fl-1', startTime: '09:00', endTime: '09:45', tag: '高数' } },
        { name: 'focusLog.restore', args: { recordId: 'fl-del' } },
        { name: 'habit.update', args: { habitId: 'habit-1', title: '每日喝水 2L', target: 2 } },
        { name: 'habitRecord.soft_delete', args: { recordId: 'hr-1' } },
        { name: 'dietFavorite.upsert', args: { name: '燕麦牛奶', icons: ['🥣'], tags: ['healthy'] } },
        { name: 'water.set_goal', args: { date: '2026-12-11', goal: 2200 } },
        { name: 'water.restore_intake', args: { date: '2026-12-11', intakeId: 'int-del' } },
        {
          name: 'sleep.batch_upsert',
          args: {
            records: [
              { date: '2026-12-09', bedTime: '23:30', wakeTime: '07:00', quality: 4 },
              { date: '2026-12-10', bedTime: '23:45', wakeTime: '07:15', quality: 4 },
            ],
          },
        },
        { name: 'semester.soft_delete', args: { semesterId: 'sem-1' } },
        { name: 'courseException.soft_delete', args: { exceptionId: 'ce-1' } },
        { name: 'reflectionLetter.generate_or_save', args: { weekStart: '2026-12-07' } },
      ];

      for (const item of calls) {
        const res = await getTool(item.name).execute(item.args, bypassCtx);
        expect(res.kind, `${item.name} should succeed`).toBe('ok');
        if (res.kind === 'ok') {
          expect(typeof res.undoToken, `${item.name} should emit undoToken`).toBe('string');
        }
      }

      const favId = liveDb.dietFavorites?.[0]?.id;
      expect(favId).toBeTruthy();
      const favDel = await getTool('dietFavorite.soft_delete').execute(
        { favoriteId: favId! },
        bypassCtx,
      );
      expect(favDel.kind).toBe('ok');

      const letterId = liveDb.reflectionLetters?.[0]?.id;
      expect(letterId).toBeTruthy();
      const letterAct = await getTool('reflectionLetter.act').execute(
        { letterId: letterId!, action: 'confirm', createTask: true },
        bypassCtx,
      );
      expect(letterAct.kind).toBe('ok');
      expect(liveDb.reflectionLetters?.[0]?.suggestedAction.status).toBe('confirmed');

      const letterDel = await getTool('reflectionLetter.soft_delete').execute(
        { letterId: letterId! },
        bypassCtx,
      );
      expect(letterDel.kind).toBe('ok');

      const sensitiveReject = await getTool('settings.update_public').execute(
        { patch: { ai: { apiKey: 'sk-123456' } } },
        bypassCtx,
      );
      expect(sensitiveReject).toMatchObject({ kind: 'blocked', code: 'permission_denied' });

      const invalidDayStartCases = [18, -1, 4.5, '4', true];
      for (const badHour of invalidDayStartCases) {
        const badRes = await getTool('settings.update_public').execute(
          { patch: { schedule: { dayStartHour: badHour } } },
          bypassCtx,
        );
        expect(badRes).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      }

      const publicSettingsOk = await getTool('settings.update_public').execute(
        { patch: { general: { username: '阿满' }, schedule: { dayStartHour: 12 } } },
        bypassCtx,
      );
      expect(publicSettingsOk.kind).toBe('ok');
      expect(liveDb.settings?.general.username).toBe('阿满');
      expect(liveDb.settings?.schedule.dayStartHour).toBe(12);
    });

    it('preserves untouched settings, redacts private fields in response, rejects non-finite numbers and expanded sensitive keys (K-1)', async () => {
      const seed = createSeedSnapshot();
      const baseSettings = mergeSettings(seed.settings);
      let liveDb: DBData = {
        ...structuredClone(seed),
        settings: {
          ...baseSettings,
          general: {
            ...baseSettings.general,
            username: '原昵称',
            avatar: 'data:image/png;base64,AAA',
            exportPath: 'D:\\secret\\export',
          },
          schedule: {
            ...baseSettings.schedule,
            dayStartHour: 2,
          },
          diet: {
            dailyWaterGoal: 2600,
          },
          ai: {
            ...baseSettings.ai,
            providerPreset: 'deepseek',
            baseUrl: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            enableStreaming: true,
            allowWellnessWrites: true,
            lastValidatedAt: '2026-12-10T00:00:00.000Z',
            lastValidation: {
              ok: true,
              readiness: 'green',
              testedAt: '2026-12-10T00:00:00.000Z',
              message: 'ok',
              warnings: [],
            },
          },
        },
      };
      const tools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB: async (mutator) => {
          const draft = structuredClone(liveDb);
          const { changedKeys, result } = mutator(draft);
          if (changedKeys.length > 0) liveDb = draft;
          return result;
        },
        createId: () => 'k1-id',
        now: () => NOW_ISO,
      });
      const getTool = (name: string) => {
        const found = tools.find((t) => t.definition.name === name);
        if (!found) throw new Error(`Missing tool: ${name}`);
        return found;
      };
      const bypassCtx = createCtx({ bypassHitlWithSnapshot: true });

      const partialRes = await getTool('settings.update_public').execute(
        { patch: { schedule: { dayStartHour: 4 } } },
        bypassCtx,
      );
      expect(partialRes.kind).toBe('ok');
      expect(liveDb.settings!.schedule.dayStartHour).toBe(4);
      expect(liveDb.settings!.general.username).toBe('原昵称');
      expect(liveDb.settings!.general.avatar).toBe('data:image/png;base64,AAA');
      expect(liveDb.settings!.general.exportPath).toBe('D:\\secret\\export');
      expect(liveDb.settings!.diet.dailyWaterGoal).toBe(2600);
      expect(liveDb.settings!.ai.providerPreset).toBe('deepseek');
      expect(liveDb.settings!.ai.baseUrl).toBe('https://api.deepseek.com/v1');
      expect(liveDb.settings!.ai.model).toBe('deepseek-chat');

      if (partialRes.kind !== 'ok') throw new Error('expected ok');
      const returnedSettings = (partialRes.data as { settings: Record<string, Record<string, unknown>> }).settings;
      expect('exportPath' in returnedSettings.general).toBe(false);
      expect('avatar' in returnedSettings.general).toBe(false);
      expect('baseUrl' in returnedSettings.ai).toBe(false);
      expect('providerPreset' in returnedSettings.ai).toBe(false);
      expect('model' in returnedSettings.ai).toBe(false);
      expect('lastValidatedAt' in returnedSettings.ai).toBe(false);
      expect('lastValidation' in returnedSettings.ai).toBe(false);

      const nanWater = await getTool('settings.update_public').execute(
        { patch: { diet: { dailyWaterGoal: Number.NaN } } },
        bypassCtx,
      );
      expect(nanWater).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      const infWater = await getTool('settings.update_public').execute(
        { patch: { diet: { dailyWaterGoal: Number.POSITIVE_INFINITY } } },
        bypassCtx,
      );
      expect(infWater).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      const badHour = await getTool('settings.update_public').execute(
        { patch: { schedule: { dayStartHour: 'not-a-number' } } },
        bypassCtx,
      );
      expect(badHour).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      expect(liveDb.settings!.diet.dailyWaterGoal).toBe(2600);
      expect(liveDb.settings!.schedule.dayStartHour).toBe(4);

      const avatarReject = await getTool('settings.update_public').execute(
        { patch: { general: { avatar: 'file:///tmp/x.png' } } },
        bypassCtx,
      );
      expect(avatarReject).toMatchObject({ kind: 'blocked', code: 'permission_denied' });

      const webSearchReject = await getTool('settings.update_public').execute(
        { patch: { webSearch: { tavilyApiKey: 'tvly-123' } } },
        bypassCtx,
      );
      expect(webSearchReject).toMatchObject({ kind: 'blocked', code: 'permission_denied' });
    });

    it('taskOccurrence.upsert writes canonical *Override fields compatible with resolveTasksForDateRange (L-1)', async () => {
      const seed = createSeedSnapshot();
      seed.tasks.push({
        id: 'task-rec-l1',
        title: '每日复盘',
        status: 'todo',
        dateMode: 'recurring',
        startDate: '2026-12-10',
        recurringRule: { frequency: 'daily', interval: 1 },
        isDailyPlan: true,
        timeSpent: 0,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });
      let liveDb = structuredClone(seed);
      const tools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB: async (mutator) => {
          const draft = structuredClone(liveDb);
          const { changedKeys, result } = mutator(draft);
          if (changedKeys.length > 0) liveDb = draft;
          return result;
        },
        createId: () => 'l1-id',
        now: () => NOW_ISO,
      });
      const upsertTool = tools.find((t) => t.definition.name === 'taskOccurrence.upsert');
      if (!upsertTool) throw new Error('Missing taskOccurrence.upsert');
      const bypassCtx = createCtx({ bypassHitlWithSnapshot: true });

      const skipRes = await upsertTool.execute(
        {
          taskId: 'task-rec-l1',
          date: '2026-12-11',
          effectiveDate: '2026-12-12',
          status: 'skipped',
          title: '单日跳过标题',
          startTime: '14:00',
          endTime: '15:00',
        },
        bypassCtx,
      );
      expect(skipRes.kind).toBe('ok');

      const doneRes = await upsertTool.execute(
        {
          taskId: 'task-rec-l1',
          date: '2026-12-10',
          status: 'completed',
          title: '已完成定制复盘',
          startTime: '09:30',
          endTime: '10:00',
        },
        bypassCtx,
      );
      expect(doneRes.kind).toBe('ok');

      const skipRec = (liveDb.taskOccurrences ?? []).find((o) => o.id === 'task-rec-l1:2026-12-11') as Record<string, unknown> | undefined;
      expect(skipRec).toBeDefined();
      expect(skipRec?.occurrenceDate).toBe('2026-12-11');
      expect(skipRec?.effectiveDate).toBe('2026-12-12');
      expect(skipRec?.statusOverride).toBe('skipped');
      expect(skipRec?.titleOverride).toBe('单日跳过标题');
      expect(skipRec?.startTimeOverride).toBe('14:00');
      expect(skipRec?.endTimeOverride).toBe('15:00');
      expect('date' in skipRec!).toBe(false);
      expect('status' in skipRec!).toBe(false);
      expect('title' in skipRec!).toBe(false);

      const resolved = resolveTasksForDateRange(liveDb, {
        startDate: '2026-12-10',
        endDate: '2026-12-12',
      });
      const recViews = resolved.filter((t) => t.occurrenceMeta?.taskId === 'task-rec-l1');
      expect(recViews.map((t) => t.occurrenceMeta?.occurrenceDate)).toEqual(['2026-12-10', '2026-12-12']);
      expect(recViews[0]).toMatchObject({
        status: 'completed',
        title: '已完成定制复盘',
        startTime: '09:30',
        endTime: '10:00',
      });
    });

    it('returns blocked code conflict when focusLog.create overlaps an existing non-concurrent focus log', async () => {
      const { getTool, getDb, setDb } = setupHarness();
      const seededDb = structuredClone(getDb());
      seededDb.focusLogs = [
        {
          id: 'focus-existing-1',
          date: '2026-12-11',
          startTime: '09:00',
          endTime: '10:00',
          duration: 60,
          tag: '深度写作',
        },
      ];
      setDb(seededDb);

      const focusCreate = getTool('focusLog.create');
      const res = await focusCreate.execute(
        {
          date: '2026-12-11',
          startTime: '09:30',
          endTime: '10:30',
          duration: 60,
          tag: '会议冲突测试',
        },
        createCtx({ bypassHitlWithSnapshot: true }),
      );
      expect(res).toMatchObject({ kind: 'blocked', code: 'conflict', recoverable: true });
    });

    it('ISS-060: creates stage/continuous/time progress tasks via task.create and rejects missing or conflicting progress config', async () => {
      const { getTool, getDb } = setupHarness();
      const taskCreate = getTool('task.create');

      // 1. 阶段型计数进度任务（带起止日期）
      const stageCountRes = await taskCreate.execute(
        {
          title: '分布式系统 · 第一轮精读',
          dateMode: 'progress',
          startDate: '2026-12-11',
          endDate: '2027-01-12',
          scene: 'study',
          quadrant: 'q1',
          progressConfig: {
            type: 'count',
            total: 8,
            unit: '章',
          },
        },
        createCtx({ currentToolCallId: 'c-prog-stage' }),
      );
      expect(stageCountRes.kind).toBe('ok');
      const stageTask = getDb().tasks.find((t) => t.title === '分布式系统 · 第一轮精读');
      expect(stageTask).toMatchObject({
        dateMode: 'progress',
        startDate: '2026-12-11',
        endDate: '2027-01-12',
        planDate: '2026-12-11',
        status: 'todo',
        progressConfig: {
          type: 'count',
          total: 8,
          unit: '章',
          currentCount: 0,
        },
        projectMeta: {
          kind: 'stage',
          status: 'in_progress',
          manualStatus: null,
        },
      });

      // 新建后的进度任务可直接记录进度与调整项目状态
      const logRes = await getTool('progress.log').execute(
        { taskId: stageTask!.id, value: 2, date: '2026-12-11', note: '看完前两章' },
        createCtx({ currentToolCallId: 'c-prog-stage-log' }),
      );
      expect(logRes.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === stageTask!.id)?.progressConfig?.currentCount).toBe(2);

      const statusRes = await getTool('taskProgress.set_status').execute(
        { taskId: stageTask!.id, status: 'paused', date: '2026-12-11' },
        createCtx({ currentToolCallId: 'c-prog-stage-status' }),
      );
      expect(statusRes.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === stageTask!.id)?.projectMeta?.status).toBe('paused');

      // 2. 持续型进度任务（省略 dateMode 仅传 progressConfig 自动归为 progress，未来 startDate 初始化为 not_started）
      const continuousRes = await taskCreate.execute(
        {
          title: '习概 · 背诵打卡',
          startDate: '2026-12-15',
          progressConfig: {
            type: 'time',
            total: 4,
            unit: '天',
          },
        },
        createCtx({ currentToolCallId: 'c-prog-cont' }),
      );
      expect(continuousRes.kind).toBe('ok');
      const contTask = getDb().tasks.find((t) => t.title === '习概 · 背诵打卡');
      expect(contTask).toMatchObject({
        dateMode: 'progress',
        startDate: '2026-12-15',
        planDate: '2026-12-15',
        progressConfig: {
          type: 'time',
          total: 4,
          unit: '天',
          currentCount: 0,
        },
        projectMeta: {
          kind: 'continuous',
          status: 'not_started',
          manualStatus: null,
        },
      });
      expect(contTask?.endDate).toBeUndefined();

      // 3. 时长型（小时）进度任务，默认 startDate 取逻辑今日
      const hourRes = await taskCreate.execute(
        {
          title: '深度学习实战项目',
          dateMode: 'progress',
          progressConfig: {
            type: 'time',
            total: 20,
            unit: '小时',
          },
        },
        createCtx({ currentToolCallId: 'c-prog-hour' }),
      );
      expect(hourRes.kind).toBe('ok');
      const hourTask = getDb().tasks.find((t) => t.title === '深度学习实战项目');
      expect(hourTask).toMatchObject({
        dateMode: 'progress',
        startDate: '2026-12-11',
        progressConfig: {
          type: 'time',
          total: 20,
          unit: '小时',
          currentCount: 0,
        },
        projectMeta: {
          kind: 'continuous',
          status: 'in_progress',
        },
      });

      // 4. 异常拦截：绝不静默降级创建普通任务
      const tasksCountBeforeErrors = getDb().tasks.length;
      const missingCfg = await taskCreate.execute(
        { title: '缺配置的进度任务', dateMode: 'progress', startDate: '2026-12-11' },
        createCtx({ currentToolCallId: 'c-prog-err-1' }),
      );
      expect(missingCfg.kind).toBe('blocked');

      const aliasWithoutCfg = await taskCreate.execute(
        { title: '错传别名字段', taskType: 'progress', startDate: '2026-12-11' },
        createCtx({ currentToolCallId: 'c-prog-err-2' }),
      );
      expect(aliasWithoutCfg.kind).toBe('blocked');

      const modeConflict = await taskCreate.execute(
        {
          title: '模式冲突任务',
          dateMode: 'range',
          startDate: '2026-12-11',
          endDate: '2026-12-20',
          progressConfig: { type: 'count', total: 5, unit: '章' },
        },
        createCtx({ currentToolCallId: 'c-prog-err-3' }),
      );
      expect(modeConflict.kind).toBe('blocked');

      const badTimeUnit = await taskCreate.execute(
        {
          title: '错误时长单位',
          dateMode: 'progress',
          progressConfig: { type: 'time', total: 5, unit: '章' },
        },
        createCtx({ currentToolCallId: 'c-prog-err-4' }),
      );
      expect(badTimeUnit.kind).toBe('blocked');

      const continuousWithEnd = await taskCreate.execute(
        {
          title: '持续型带结束日期冲突',
          dateMode: 'progress',
          projectKind: 'continuous',
          startDate: '2026-12-11',
          endDate: '2026-12-20',
          progressConfig: { type: 'count', total: 5, unit: '章' },
        },
        createCtx({ currentToolCallId: 'c-prog-err-5' }),
      );
      expect(continuousWithEnd.kind).toBe('blocked');

      expect(getDb().tasks).toHaveLength(tasksCountBeforeErrors);
    });

    it('ISS-060: converts existing range/single tasks into progress tasks in place via task.updateFields and tasks.batch_update, preserves logs/currentCount on edits, and clears project fields when leaving progress mode', async () => {
      const { getTool, getDb, setDb } = setupHarness();
      const seeded = structuredClone(getDb());
      seeded.tasks.push({
        id: 'task-range-exam',
        title: '习概 · 第一轮复习',
        status: 'todo',
        scene: 'study',
        quadrant: 'q1',
        planDate: '2026-12-11',
        startDate: '2026-12-11',
        endDate: '2026-12-28',
        dateMode: 'range',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-11T08:00:00.000Z',
      });
      setDb(seeded);

      const updateTool = getTool('task.updateFields');

      // 1. 原地将 range 任务升级为 progress（需走 Tier B 确认）
      const pauseRes = await updateTool.execute(
        {
          taskId: 'task-range-exam',
          changes: {
            dateMode: 'progress',
            progressConfig: { type: 'count', total: 8, unit: '块' },
          },
        },
        createCtx({ currentToolCallId: 'c-conv-1' }),
      );
      expect(pauseRes.kind).toBe('needs_approval');
      if (pauseRes.kind !== 'needs_approval') {
        throw new Error('expected needs_approval');
      }
      expect(pauseRes.draft.summary).toContain('进度配置');

      const approveRes = await updateTool.execute(
        {
          taskId: 'task-range-exam',
          changes: {
            dateMode: 'progress',
            progressConfig: { type: 'count', total: 8, unit: '块' },
          },
        },
        createCtx({
          currentToolCallId: 'c-conv-1',
          approvedIdempotencyKeys: new Set([pauseRes.draft.idempotencyKey]),
        }),
      );
      expect(approveRes.kind).toBe('ok');

      const converted = getDb().tasks.find((t) => t.id === 'task-range-exam');
      expect(converted).toMatchObject({
        dateMode: 'progress',
        startDate: '2026-12-11',
        endDate: '2026-12-28',
        progressConfig: {
          type: 'count',
          total: 8,
          unit: '块',
          currentCount: 0,
        },
        projectMeta: {
          kind: 'stage',
          status: 'in_progress',
          manualStatus: null,
        },
      });

      // 2. 转换后立即记进度，随后仅修改目标总量 8 -> 10 时保留原 currentCount 与 logs
      const logRes = await getTool('progress.log').execute(
        { taskId: 'task-range-exam', value: 3, date: '2026-12-11' },
        createCtx({ currentToolCallId: 'c-conv-log' }),
      );
      expect(logRes.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === 'task-range-exam')?.progressConfig?.currentCount).toBe(3);

      const retargetRes = await updateTool.execute(
        {
          taskId: 'task-range-exam',
          changes: {
            progressConfig: { type: 'count', total: 10, unit: '块' },
          },
        },
        createCtx({ currentToolCallId: 'c-conv-retarget', bypassHitlWithSnapshot: true }),
      );
      expect(retargetRes.kind).toBe('ok');
      const retargeted = getDb().tasks.find((t) => t.id === 'task-range-exam');
      expect(retargeted?.progressConfig?.total).toBe(10);
      expect(retargeted?.progressConfig?.currentCount).toBe(3);
      expect(retargeted?.progressConfig?.logs ?? []).toHaveLength(0);
      expect(getDb().progressRecords.filter((r) => r.taskId === 'task-range-exam')).toHaveLength(1);

      // 3. 切回普通 single 模式时自动清理 progressConfig 与 projectMeta
      const revertToSingle = await updateTool.execute(
        {
          taskId: 'task-range-exam',
          changes: {
            dateMode: 'single',
            planDate: '2026-12-12',
          },
        },
        createCtx({ currentToolCallId: 'c-conv-revert', bypassHitlWithSnapshot: true }),
      );
      expect(revertToSingle.kind).toBe('ok');
      const reverted = getDb().tasks.find((t) => t.id === 'task-range-exam');
      expect(reverted?.dateMode).toBe('single');
      expect(reverted?.progressConfig).toBeUndefined();
      expect(reverted?.projectMeta).toBeUndefined();

      // 4. 仅传 progressConfig 不传 dateMode 时，自动升级普通任务为 progress，不产生半残状态
      const autoUpgradeRes = await updateTool.execute(
        {
          taskId: 'task-2',
          changes: {
            progressConfig: { type: 'count', total: 5, unit: '组' },
          },
        },
        createCtx({ currentToolCallId: 'c-conv-auto', bypassHitlWithSnapshot: true }),
      );
      expect(autoUpgradeRes.kind).toBe('ok');
      const autoUpgraded = getDb().tasks.find((t) => t.id === 'task-2');
      expect(autoUpgraded?.dateMode).toBe('progress');
      expect(autoUpgraded?.progressConfig).toMatchObject({ type: 'count', total: 5, unit: '组', currentCount: 0 });
      expect(autoUpgraded?.projectMeta?.kind).toBe('continuous');

      // 5. tasks.batch_update 同样支持批量转为进度型并正确同步 projectMeta
      const batchRes = await getTool('tasks.batch_update').execute(
        {
          items: [
            {
              taskId: 'task-1',
              changes: {
                dateMode: 'progress',
                endDate: '2026-12-20',
                progressConfig: { type: 'count', total: 6, unit: '章' },
              },
            },
          ],
        },
        createCtx({ currentToolCallId: 'c-conv-batch', bypassHitlWithSnapshot: true }),
      );
      expect(batchRes.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === 'task-1')).toMatchObject({
        dateMode: 'progress',
        endDate: '2026-12-20',
        progressConfig: { type: 'count', total: 6, unit: '章', currentCount: 0 },
        projectMeta: { kind: 'stage', status: 'in_progress' },
      });
    });

    it('enforces Tier B confirmation for overwriting courses, archiving via habit.update, toggling allowWellnessWrites, and eliminates English enum leaks in summaries (Wave 1)', async () => {
      const { getTool } = setupHarness();

      // 1. course.upsert overwriting an existing course triggers Tier B confirmation
      const overwriteCourseRes = await getTool('course.upsert').execute(
        { courseId: 'course-1', name: '高等数学（进阶）' },
        createCtx({ currentToolCallId: 'c-w1-course-overwrite' }),
      );
      expect(overwriteCourseRes.kind).toBe('needs_approval');

      // 2. habit.update with archived: true triggers Tier B confirmation, while normal title edit stays Tier A
      const archiveViaUpdateRes = await getTool('habit.update').execute(
        { habitId: 'habit-1', archived: true },
        createCtx({ currentToolCallId: 'c-w1-habit-archive' }),
      );
      expect(archiveViaUpdateRes.kind).toBe('needs_approval');

      const renameHabitRes = await getTool('habit.update').execute(
        { habitId: 'habit-1', title: '每天喝温水' },
        createCtx({ currentToolCallId: 'c-w1-habit-rename' }),
      );
      expect(renameHabitRes.kind).toBe('ok');

      // 3. settings.update_public modifying ai.allowWellnessWrites triggers Tier B confirmation
      const wellnessToggleRes = await getTool('settings.update_public').execute(
        { patch: { ai: { allowWellnessWrites: false } } },
        createCtx({ currentToolCallId: 'c-w1-wellness-toggle' }),
      );
      expect(wellnessToggleRes.kind).toBe('needs_approval');

      // 4. Plain-Chinese summaries without English enum or section-key leaks
      const statusRes = await getTool('taskProgress.set_status').execute(
        { taskId: 'task-progress-1', status: 'paused', date: '2026-12-11' },
        createCtx({ currentToolCallId: 'c-w1-proj-status' }),
      );
      expect(statusRes.kind).toBe('ok');
      if (statusRes.kind === 'ok') {
        expect(statusRes.summary).toContain('已搁置');
        expect(statusRes.summary).not.toContain('paused');
      }

      const settingsRes = await getTool('settings.update_public').execute(
        { patch: { general: { username: '小满' }, schedule: { dayStartHour: 4 } } },
        createCtx({ currentToolCallId: 'c-w1-settings-summary' }),
      );
      expect(settingsRes.kind).toBe('ok');
      if (settingsRes.kind === 'ok') {
        expect(settingsRes.summary).toContain('基础资料');
        expect(settingsRes.summary).toContain('日程与换日');
        expect(settingsRes.summary).not.toMatch(/\b(general|schedule)\b/);
      }

      const saveLetterRes = await getTool('reflectionLetter.generate_or_save').execute(
        {
          weekStart: '2026-12-07',
          weekEnd: '2026-12-13',
          observations: [{ title: '专注稳步推进', detail: '本周专注 3 小时' }],
          suggestedAction: { title: '保持午后 25 分钟复习' },
          encouragement: '节奏很稳！',
        },
        createCtx({ currentToolCallId: 'c-w1-letter-save' }),
      );
      expect(saveLetterRes.kind).toBe('ok');
      const letterId = saveLetterRes.kind === 'ok'
        ? ((saveLetterRes.data as { letter: { id: string } }).letter.id)
        : '';
      const actRes = await getTool('reflectionLetter.act').execute(
        { letterId, action: 'confirm' },
        createCtx({ currentToolCallId: 'c-w1-letter-act' }),
      );
      expect(actRes.kind).toBe('ok');
      if (actRes.kind === 'ok') {
        expect(actRes.summary).toContain('已确认');
        expect(actRes.summary).not.toMatch(/\b(confirm|confirmed)\b/);
      }
    });

    it('Wave 2 (P0-01): routes recurring taskId:date across markStatus, updateFields, softDelete, batch_reschedule, and batch_update', async () => {
      const { getTool, getDb, setDb } = setupHarness();
      const seeded = structuredClone(getDb());
      seeded.tasks.push({
        id: 'task-rec-w2',
        title: '每日晨读英语',
        status: 'todo',
        scene: 'study',
        quadrant: 'q2',
        planDate: '2026-12-01',
        startDate: '2026-12-01',
        dateMode: 'recurring',
        recurringRule: { frequency: 'daily', interval: 1 },
        isDailyPlan: true,
        timeSpent: 0,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      });
      setDb(seeded);
      const bypass = createCtx({ bypassHitlWithSnapshot: true });

      // 1. task.markStatus on recurring occurrence
      const markRes = await getTool('task.markStatus').execute(
        { taskId: 'task-rec-w2:2026-12-11', status: 'completed' },
        createCtx({ currentToolCallId: 'w2-rec-mark' }),
      );
      expect(markRes.kind).toBe('ok');
      expect(
        getDb().taskOccurrences?.find((o) => o.id === 'task-rec-w2:2026-12-11')?.statusOverride,
      ).toBe('completed');
      expect(getDb().tasks.find((t) => t.id === 'task-rec-w2')?.status).toBe('todo');

      // 2. task.updateFields on recurring occurrence updates *Override fields & rejects series-only fields
      const badSeriesField = await getTool('task.updateFields').execute(
        { taskId: 'task-rec-w2:2026-12-12', changes: { dateMode: 'single' } },
        bypass,
      );
      expect(badSeriesField).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      const updRes = await getTool('task.updateFields').execute(
        {
          taskId: 'task-rec-w2:2026-12-12',
          changes: { title: '周六英语精读', planDate: '2026-12-13', startTime: '09:30' },
        },
        bypass,
      );
      expect(updRes.kind).toBe('ok');
      expect(getDb().taskOccurrences?.find((o) => o.id === 'task-rec-w2:2026-12-12')).toMatchObject({
        titleOverride: '周六英语精读',
        effectiveDate: '2026-12-13',
        startTimeOverride: '09:30',
      });

      // 3. task.softDelete on recurring occurrence marks statusOverride: 'skipped' without deleting parent task
      const skipRes = await getTool('task.softDelete').execute(
        { taskId: 'task-rec-w2:2026-12-14' },
        bypass,
      );
      expect(skipRes.kind).toBe('ok');
      expect(
        getDb().taskOccurrences?.find((o) => o.id === 'task-rec-w2:2026-12-14')?.statusOverride,
      ).toBe('skipped');
      expect(getDb().tasks.find((t) => t.id === 'task-rec-w2')?.deletedAt).toBeFalsy();

      // 4. tasks.batch_reschedule supports mixed normal task + recurring occurrence
      const batchResched = await getTool('tasks.batch_reschedule').execute(
        {
          items: [
            { taskId: 'task-1', planDate: '2026-12-16' },
            { taskId: 'task-rec-w2:2026-12-15', planDate: '2026-12-17', startTime: '10:00' },
          ],
        },
        bypass,
      );
      expect(batchResched.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === 'task-1')?.planDate).toBe('2026-12-16');
      expect(getDb().taskOccurrences?.find((o) => o.id === 'task-rec-w2:2026-12-15')).toMatchObject({
        effectiveDate: '2026-12-17',
        startTimeOverride: '10:00',
      });

      // 5. tasks.batch_update supports mixed normal task + recurring occurrence
      const batchUpd = await getTool('tasks.batch_update').execute(
        {
          items: [
            { taskId: 'task-2', changes: { quadrant: 'q1' } },
            { taskId: 'task-rec-w2:2026-12-16', changes: { quadrant: 'q1', description: '周中加练' } },
          ],
        },
        bypass,
      );
      expect(batchUpd.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === 'task-2')?.quadrant).toBe('q1');
      expect(getDb().taskOccurrences?.find((o) => o.id === 'task-rec-w2:2026-12-16')).toMatchObject({
        quadrantOverride: 'q1',
        descriptionOverride: '周中加练',
      });
    });

    it('Wave 2 (P0-03/P0-04): aligns settings.update_public with real AppSettings fields and allows habit.update unarchive + timeOfDay/icon', async () => {
      const { getTool, getDb, setDb } = setupHarness();
      const seeded = structuredClone(getDb());
      seeded.habits.push({
        id: 'habit-archived-1',
        title: '睡前拉伸',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        timeOfDay: 'evening',
        archived: true,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-05T00:00:00.000Z',
        deletedAt: null,
      });
      setDb(seeded);
      const bypass = createCtx({ bypassHitlWithSnapshot: true });

      // P0-03: settings.update_public real companion / schedule / interface fields
      const realSettingsRes = await getTool('settings.update_public').execute(
        {
          patch: {
            companion: {
              useCustomName: true,
              customName: '阿满',
              tone: 'calm',
              nameUsage: 'minimal',
              lateNightCare: false,
              focusCare: true,
            },
            schedule: {
              dateFormat: 'YYYY年MM月DD日',
              dateSeparator: '/',
            },
            interface: {
              colorModePref: 'schedule',
              buttonSfxEnabled: false,
              closeAction: 'tray',
            },
          },
        },
        bypass,
      );
      expect(realSettingsRes.kind).toBe('ok');
      expect(getDb().settings?.companion).toMatchObject({
        useCustomName: true,
        customName: '阿满',
        tone: 'calm',
        nameUsage: 'minimal',
        lateNightCare: false,
        focusCare: true,
      });
      expect(getDb().settings?.schedule).toMatchObject({
        dateFormat: 'YYYY年MM月DD日',
        dateSeparator: '/',
      });
      expect(getDb().settings?.interface).toMatchObject({
        colorModePref: 'schedule',
        buttonSfxEnabled: false,
        closeAction: 'tray',
      });

      // Fake legacy companion keys (enabled/name/persona) are rejected rather than written
      const fakeCompanionRes = await getTool('settings.update_public').execute(
        { patch: { companion: { enabled: true, persona: 'strict' } } },
        bypass,
      );
      expect(fakeCompanionRes).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      // P0-04: habit.update can unarchive an archived habit and update timeOfDay & icon
      const unarchiveRes = await getTool('habit.update').execute(
        { habitId: 'habit-archived-1', archived: false, timeOfDay: 'morning', icon: '🧘' },
        createCtx({ currentToolCallId: 'w2-habit-unarchive' }),
      );
      expect(unarchiveRes.kind).toBe('ok');
      expect(getDb().habits.find((h) => h.id === 'habit-archived-1')).toMatchObject({
        archived: false,
        timeOfDay: 'morning',
        icon: '🧘',
      });

      // Invalid habit type/timeOfDay rejected
      const badHabitType = await getTool('habit.update').execute(
        { habitId: 'habit-archived-1', type: 'invalid_type' },
        createCtx({ currentToolCallId: 'w2-habit-badtype' }),
      );
      expect(badHabitType).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
    });

    it('Wave 2 (P0-08): preserves existing fields on sleep.upsert & sleep.batch_upsert and allows metadata-only updates on recorded dates', async () => {
      const { getTool, getDb, setDb } = setupHarness();
      const seeded = structuredClone(getDb());
      seeded.sleepRecords = [
        {
          id: 'sleep-rich-1',
          date: '2026-12-11',
          bedTime: '23:15',
          wakeTime: '07:15',
          duration: 480,
          quality: 5,
          tags: ['深睡'],
          memo: '原备注',
          sleepLatencyMinutes: 12,
          nightAwakenings: 1,
          wakeEnergy: 4,
          naps: [],
          source: 'manual',
          createdAt: '2026-12-11T07:20:00.000Z',
          updatedAt: '2026-12-11T07:20:00.000Z',
          deletedAt: null,
        },
      ];
      setDb(seeded);
      const bypass = createCtx({
        bypassHitlWithSnapshot: true,
        userInput: '把昨晚睡眠备注改一下，加一条醒来很精神',
      });

      // 1. Metadata-only update without bedtime/wakeTime succeeds without tripping vague-clock guard and keeps quality/times/metrics intact
      const metaOnlyRes = await getTool('sleep.upsert').execute(
        { date: '2026-12-11', memo: '醒来很精神' },
        bypass,
      );
      expect(metaOnlyRes.kind).toBe('ok');
      expect(getDb().sleepRecords.find((r) => r.date === '2026-12-11')).toMatchObject({
        bedTime: '23:15',
        wakeTime: '07:15',
        quality: 5,
        memo: '醒来很精神',
        tags: ['深睡'],
        sleepLatencyMinutes: 12,
        nightAwakenings: 1,
        wakeEnergy: 4,
      });

      // 2. Creating a brand-new sleep date still requires both bedtime and wakeTime
      const missingTimesNew = await getTool('sleep.upsert').execute(
        { date: '2026-12-12', quality: 4 },
        bypass,
      );
      expect(missingTimesNew).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      // 3. sleep.batch_upsert preserves existing quality/tags/memo/latency/awakenings/wakeEnergy when omitted
      const batchSleepRes = await getTool('sleep.batch_upsert').execute(
        {
          records: [
            { date: '2026-12-11', bedTime: '23:00', wakeTime: '07:00' },
          ],
        },
        bypass,
      );
      expect(batchSleepRes.kind).toBe('ok');
      expect(getDb().sleepRecords.find((r) => r.date === '2026-12-11')).toMatchObject({
        bedTime: '23:00',
        wakeTime: '07:00',
        quality: 5,
        memo: '醒来很精神',
        tags: ['深睡'],
        sleepLatencyMinutes: 12,
        nightAwakenings: 1,
        wakeEnergy: 4,
      });
    });

    it('Wave 2 (P0-10): keeps progress status, hour summary, and initial baseline ProgressRecord consistent', async () => {
      const { getTool, getDb } = setupHarness();
      const bypass = createCtx({ bypassHitlWithSnapshot: true });

      // 1. task.create with initial currentCount > 0 writes baseline ProgressRecord so deleting a later log never wipes initial progress
      const createdProj = await getTool('task.create').execute(
        {
          title: '算法 100 题',
          dateMode: 'progress',
          startDate: '2026-12-11',
          progressConfig: { type: 'count', total: 100, unit: '题', currentCount: 20 },
        },
        createCtx({ currentToolCallId: 'w2-prog-init' }),
      );
      expect(createdProj.kind).toBe('ok');
      const createdId = createdProj.kind === 'ok'
        ? (createdProj.data as { task: { id: string } }).task.id
        : '';
      expect(getDb().progressRecords.some((r) => r.taskId === createdId && r.delta === 20)).toBe(true);

      const logMore = await getTool('progress.log').execute(
        { taskId: createdId, value: 5, date: '2026-12-11' },
        createCtx({ currentToolCallId: 'w2-prog-add' }),
      );
      expect(logMore.kind).toBe('ok');
      const addedRecId = logMore.kind === 'ok'
        ? (logMore.data as { record: { id: string } }).record.id
        : '';
      expect(getDb().tasks.find((t) => t.id === createdId)?.progressConfig?.currentCount).toBe(25);

      const delAdded = await getTool('taskProgress.soft_delete').execute(
        { recordId: addedRecId },
        bypass,
      );
      expect(delAdded.kind).toBe('ok');
      // Deleting the +5 log must recompute back to baseline 20, NOT 0!
      expect(getDb().tasks.find((t) => t.id === createdId)?.progressConfig?.currentCount).toBe(20);

      // 2. progress.log on hour-unit project displays hours (2/10小时), not minutes (120/10小时)
      const createdHours = await getTool('task.create').execute(
        {
          title: '英语听力精练',
          dateMode: 'progress',
          startDate: '2026-12-11',
          progressConfig: { type: 'time', total: 10, unit: '小时' },
        },
        createCtx({ currentToolCallId: 'w2-prog-hours' }),
      );
      expect(createdHours.kind).toBe('ok');
      const hoursId = createdHours.kind === 'ok'
        ? (createdHours.data as { task: { id: string } }).task.id
        : '';
      const logHours = await getTool('progress.log').execute(
        { taskId: hoursId, value: 2, date: '2026-12-11' },
        createCtx({ currentToolCallId: 'w2-prog-hours-log' }),
      );
      expect(logHours.kind).toBe('ok');
      if (logHours.kind === 'ok') {
        expect(logHours.summary).toContain('2/10小时');
        expect(logHours.summary).not.toContain('120/10小时');
      }

      // 3. task.markStatus on a progress task syncs projectMeta (status & completionSource)
      const markDone = await getTool('task.markStatus').execute(
        { taskId: createdId, status: 'completed' },
        createCtx({ currentToolCallId: 'w2-prog-mark-done' }),
      );
      expect(markDone.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === createdId)?.projectMeta?.status).toBe('completed');

      // 4. taskProgress.set_status blocks reopening a project whose progress already reached target
      const reachTarget = await getTool('progress.log').execute(
        { taskId: createdId, value: 100, mode: 'absolute', date: '2026-12-11' },
        createCtx({ currentToolCallId: 'w2-prog-reach' }),
      );
      expect(reachTarget.kind).toBe('ok');
      const illegalReopen = await getTool('taskProgress.set_status').execute(
        { taskId: createdId, status: 'in_progress', date: '2026-12-11' },
        createCtx({ currentToolCallId: 'w2-prog-reopen-block' }),
      );
      expect(illegalReopen).toMatchObject({ kind: 'blocked', code: 'conflict' });
    });

    it('Wave 2 (P0-11): splits cross-midnight focus logs via materializeFocusLogs and removes orphan slices on focusLog.replace', async () => {
      const { getTool, getDb } = setupHarness();
      const bypass = createCtx({ bypassHitlWithSnapshot: true });

      // 1. focusLog.create across midnight creates 2 slices sharing sessionId
      const crossCreate = await getTool('focusLog.create').execute(
        {
          date: '2026-12-10',
          startTime: '23:30',
          endTime: '00:30',
          tag: '深夜刷题',
          allowCrossMidnight: true,
        },
        createCtx({ currentToolCallId: 'w2-focus-cross' }),
      );
      expect(crossCreate.kind).toBe('ok');
      const createdSlices = getDb().focusLogs.filter((l) => !l.deletedAt && l.tag === '深夜刷题');
      expect(createdSlices).toHaveLength(2);
      expect(createdSlices[0].sessionId).toBeTruthy();
      expect(createdSlices[0].sessionId).toBe(createdSlices[1].sessionId);
      expect(createdSlices.reduce((s, l) => s + l.duration, 0)).toBe(60);

      // 2. Replacing that 2-slice cross-midnight session with a single daytime slice must soft-delete the 2nd slice (no orphan!)
      const replaceToSingle = await getTool('focusLog.replace').execute(
        {
          recordId: createdSlices[0].id,
          date: '2026-12-10',
          startTime: '21:00',
          endTime: '22:00',
          tag: '晚间刷题',
        },
        bypass,
      );
      expect(replaceToSingle.kind).toBe('ok');
      const activeAfterReplace = getDb().focusLogs.filter(
        (l) => !l.deletedAt && l.sessionId === createdSlices[0].sessionId,
      );
      expect(activeAfterReplace).toHaveLength(1);
      expect(activeAfterReplace[0]).toMatchObject({
        date: '2026-12-10',
        startTime: '21:00',
        endTime: '22:00',
        duration: 60,
        tag: '晚间刷题',
      });
    });

    it('RC-5: blocks swapped target entity IDs on approved Tier B resume while allowing same-target parameter edits and create-tool tweaks', async () => {
      const { getTool, getDb, mutateSpy } = setupHarness();

      // 1. task.softDelete paused on task-1, tampered to task-2 on resume -> blocked with version_conflict
      const delTool = getTool('task.softDelete');
      const delPause = await delTool.execute(
        { taskId: 'task-1' },
        createCtx({ currentToolCallId: 'c-swap-del' }),
      );
      expect(delPause.kind).toBe('needs_approval');

      const delSwapped = await delTool.execute(
        { taskId: 'task-2' },
        createCtx({
          currentToolCallId: 'c-swap-del',
          approvedToolCallIds: new Set(['c-swap-del']),
        }),
      );
      expect(delSwapped).toMatchObject({
        kind: 'blocked',
        code: 'version_conflict',
        recoverable: false,
      });
      expect(mutateSpy).not.toHaveBeenCalled();
      expect(getDb().tasks.find((t) => t.id === 'task-1')?.deletedAt).toBeUndefined();
      expect(getDb().tasks.find((t) => t.id === 'task-2')?.deletedAt).toBeUndefined();

      // 2. task.updateFields paused on task-1, tampered to task-2 (even with Tier A changes) -> blocked
      const updTool = getTool('task.updateFields');
      const updPause = await updTool.execute(
        { taskId: 'task-1', changes: { title: '新标题', planDate: '2026-12-15' } },
        createCtx({ currentToolCallId: 'c-swap-upd' }),
      );
      expect(updPause.kind).toBe('needs_approval');

      const updSwapped = await updTool.execute(
        { taskId: 'task-2', changes: { description: '尝试绕过换靶' } },
        createCtx({
          currentToolCallId: 'c-swap-upd',
          approvedToolCallIds: new Set(['c-swap-upd']),
        }),
      );
      expect(updSwapped).toMatchObject({
        kind: 'blocked',
        code: 'version_conflict',
        recoverable: false,
      });
      expect(mutateSpy).not.toHaveBeenCalled();

      // 3. Same target (task-1) with modified title/planDate/quadrant -> ALLOWED
      const updSameTarget = await updTool.execute(
        {
          taskId: 'task-1',
          changes: { title: '用户微调后的标题', planDate: '2026-12-18', quadrant: 'q2' },
        },
        createCtx({
          currentToolCallId: 'c-swap-upd',
          approvedToolCallIds: new Set(['c-swap-upd']),
        }),
      );
      expect(updSameTarget.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === 'task-1')).toMatchObject({
        title: '用户微调后的标题',
        planDate: '2026-12-18',
        quadrant: 'q2',
      });

      // 4. tasks.batch_reschedule paused on [task-1], tampered to inject task-2 -> blocked
      const batchTool = getTool('tasks.batch_reschedule');
      const batchPause = await batchTool.execute(
        { items: [{ taskId: 'task-1', planDate: '2026-12-19' }] },
        createCtx({ currentToolCallId: 'c-swap-batch' }),
      );
      expect(batchPause.kind).toBe('needs_approval');
      const batchInjected = await batchTool.execute(
        {
          items: [
            { taskId: 'task-1', planDate: '2026-12-19' },
            { taskId: 'task-2', planDate: '2026-12-19' },
          ],
        },
        createCtx({
          currentToolCallId: 'c-swap-batch',
          approvedToolCallIds: new Set(['c-swap-batch']),
        }),
      );
      expect(batchInjected).toMatchObject({
        kind: 'blocked',
        code: 'version_conflict',
        recoverable: false,
      });

      // 5. semester.upsert paused as NEW creation (expectedVersions: []), tampered to target existing sem-1 -> blocked
      const semTool = getTool('semester.upsert');
      const semPause = await semTool.execute(
        { name: '2027 春季学期', startDate: '2027-02-22', totalWeeks: 18 },
        createCtx({ currentToolCallId: 'c-swap-sem' }),
      );
      expect(semPause.kind).toBe('needs_approval');
      const semSwappedToExisting = await semTool.execute(
        { semesterId: 'sem-1', name: '篡改已有学期', startDate: '2026-09-07', totalWeeks: 18 },
        createCtx({
          currentToolCallId: 'c-swap-sem',
          approvedToolCallIds: new Set(['c-swap-sem']),
        }),
      );
      expect(semSwappedToExisting).toMatchObject({
        kind: 'blocked',
        code: 'version_conflict',
        recoverable: false,
      });

      // Tweaking fields while still creating a new semester -> ALLOWED
      const semCreateTweaked = await semTool.execute(
        { name: '2027 春季学期（微调）', startDate: '2027-02-22', totalWeeks: 20 },
        createCtx({
          currentToolCallId: 'c-swap-sem',
          approvedToolCallIds: new Set(['c-swap-sem']),
        }),
      );
      expect(semCreateTweaked.kind).toBe('ok');

      // 6. task.create paused as proactive suggestion -> tweaking title/planDate on resume is ALLOWED
      const createTool = getTool('task.create');
      const createPause = await createTool.execute(
        { title: '建议新建任务', planDate: '2026-12-12' },
        createCtx({ currentToolCallId: 'c-create-tweak', isProactiveSuggestion: true }),
      );
      expect(createPause.kind).toBe('needs_approval');
      const createApproved = await createTool.execute(
        { title: '用户修改后的新建任务', planDate: '2026-12-14', quadrant: 'q1' },
        createCtx({
          currentToolCallId: 'c-create-tweak',
          isProactiveSuggestion: true,
          approvedToolCallIds: new Set(['c-create-tweak']),
        }),
      );
      expect(createApproved.kind).toBe('ok');
      expect(getDb().tasks.some((t) => t.title === '用户修改后的新建任务')).toBe(true);
    });
  });

  describe('RC-6: sleep.upsert range/nap-only/percentage quality and diet calories support', () => {
    it('accepts clock range connectors (到/至/—/-) and supports nap-only creation with undoToken', async () => {
      const { getTool, getDb } = setupHarness();
      const sleepUpsert = getTool('sleep.upsert');

      // 1. 时段连接词「23:30 到 07:00」识别为明确起床时刻
      const rangeRes = await sleepUpsert.execute(
        { date: '2026-12-13', bedTime: '23:30', wakeTime: '07:00', quality: 4 },
        createCtx({
          currentToolCallId: 'c-sleep-range',
          userInput: '昨晚 23:30 到 07:00 睡了一觉，帮我记一下。',
        }),
      );
      expect(rangeRes.kind).toBe('ok');
      expect(getDb().sleepRecords.find((r) => r.date === '2026-12-13')).toMatchObject({
        bedTime: '23:30',
        wakeTime: '07:00',
        duration: 450,
        quality: 4,
      });

      // 2. 纯午睡新建（无夜间 bedTime/wakeTime，仅提供合法 naps）
      const napOnlyRes = await sleepUpsert.execute(
        {
          date: '2026-12-14',
          naps: [{ startTime: '13:10', endTime: '13:45', note: '教室小睡' }],
        },
        createCtx({
          currentToolCallId: 'c-sleep-nap-only',
          userInput: '今天下午午睡了 13:10 到 13:45，记一下。',
        }),
      );
      expect(napOnlyRes.kind).toBe('ok');
      if (napOnlyRes.kind === 'ok') {
        expect(napOnlyRes.undoToken).toBeTruthy();
        expect(napOnlyRes.summary).toContain('午睡');
      }
      const napSaved = getDb().sleepRecords.find((r) => r.date === '2026-12-14');
      expect(napSaved).toMatchObject({
        date: '2026-12-14',
        bedTime: '',
        wakeTime: '',
        duration: 0,
      });
      expect(napSaved?.naps).toHaveLength(1);
      expect(napSaved?.naps?.[0]).toMatchObject({
        startTime: '13:10',
        endTime: '13:45',
        duration: 35,
        note: '教室小睡',
      });
    });

    it('converts 20..100 percentage sleep quality to 1..5 stars and annotates memo/summary while preserving <=19 clamp', async () => {
      const { getTool, getDb } = setupHarness();
      const sleepUpsert = getTool('sleep.upsert');

      const cases: Array<{ date: string; raw: number; stars: number }> = [
        { date: '2026-12-15', raw: 92, stars: 5 },
        { date: '2026-12-16', raw: 82, stars: 4 },
        { date: '2026-12-17', raw: 65, stars: 3 },
        { date: '2026-12-18', raw: 45, stars: 2 },
        { date: '2026-12-19', raw: 25, stars: 1 },
      ];

      for (const item of cases) {
        const res = await sleepUpsert.execute(
          { date: item.date, bedTime: '23:00', wakeTime: '07:00', quality: item.raw },
          createCtx({ currentToolCallId: `c-sleep-pct-${item.raw}` }),
        );
        expect(res.kind).toBe('ok');
        if (res.kind === 'ok') {
          expect(res.summary).toContain(`${item.raw}/100`);
        }
        const saved = getDb().sleepRecords.find((r) => r.date === item.date);
        expect(saved?.quality).toBe(item.stars);
        expect(saved?.memo).toContain(`${item.raw}/100`);
      }

      // 保持 <=19 既有 clamp 零回归
      const smallOutOfRange = await sleepUpsert.execute(
        { date: '2026-12-20', bedTime: '23:00', wakeTime: '07:00', quality: 9 },
        createCtx({ currentToolCallId: 'c-sleep-clamp-9' }),
      );
      expect(smallOutOfRange.kind).toBe('ok');
      const saved9 = getDb().sleepRecords.find((r) => r.date === '2026-12-20');
      expect(saved9?.quality).toBe(5);
      expect(saved9?.memo).toBeUndefined();
    });

    it('supports optional non-negative integer calories in diet.create and diet.update', async () => {
      const { getTool, getDb } = setupHarness();
      const dietCreate = getTool('diet.create');
      const dietUpdate = getTool('diet.update');

      const badCreate = await dietCreate.execute(
        { date: '2026-12-11', type: 'lunch', name: '鸡胸肉沙拉', calories: -100 },
        createCtx({ currentToolCallId: 'c-diet-bad-cal' }),
      );
      expect(badCreate).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      const okCreate = await dietCreate.execute(
        { date: '2026-12-11', type: 'lunch', name: '鸡胸肉沙拉', cost: 26, calories: 420 },
        createCtx({ currentToolCallId: 'c-diet-cal-create' }),
      );
      expect(okCreate.kind).toBe('ok');
      const created = getDb().dietRecords.find((r) => r.name === '鸡胸肉沙拉');
      expect(created?.calories).toBe(420);

      const okUpdate = await dietUpdate.execute(
        { recordId: created!.id, calories: 480 },
        createCtx({ currentToolCallId: 'c-diet-cal-update' }),
      );
      expect(okUpdate.kind).toBe('ok');
      expect(getDb().dietRecords.find((r) => r.id === created!.id)?.calories).toBe(480);

      const clearCal = await dietUpdate.execute(
        { recordId: created!.id, calories: null },
        createCtx({ currentToolCallId: 'c-diet-cal-clear' }),
      );
      expect(clearCal.kind).toBe('ok');
      expect(getDb().dietRecords.find((r) => r.id === created!.id)?.calories).toBeUndefined();
    });

    it('BUG-02: hourly progress.log does not write deprecated progressConfig.logs (zero 60x inflation after migrateLegacyTaskLogsToRecords) and aligns habit.archive with archiveHabit', async () => {
      const { getTool, getDb } = setupHarness();

      // 1. Hourly progress project: log 2 hours -> 120 minutes in ProgressRecord, zero legacy logs
      const createdHours = await getTool('task.create').execute(
        {
          title: '算法刷题冲刺',
          dateMode: 'progress',
          startDate: '2026-12-11',
          progressConfig: { type: 'time', total: 20, unit: '小时' },
        },
        createCtx({ currentToolCallId: 'bug02-create-hours' }),
      );
      expect(createdHours.kind).toBe('ok');
      const hoursTaskId = createdHours.kind === 'ok'
        ? (createdHours.data as { task: { id: string } }).task.id
        : '';

      const logHours = await getTool('progress.log').execute(
        { taskId: hoursTaskId, value: 2, date: '2026-12-11', note: '完成两小时图论训练' },
        createCtx({ currentToolCallId: 'bug02-log-hours' }),
      );
      expect(logHours.kind).toBe('ok');

      const dbBeforeMigrate = getDb();
      const loggedTask = dbBeforeMigrate.tasks.find((t) => t.id === hoursTaskId);
      expect(loggedTask?.timeSpent).toBe(120);
      expect(loggedTask?.progressConfig?.currentCount).toBe(120);
      expect(loggedTask?.progressConfig?.logs ?? []).toHaveLength(0);
      const taskRecordsBefore = dbBeforeMigrate.progressRecords.filter((r) => r.taskId === hoursTaskId);
      expect(taskRecordsBefore).toHaveLength(1);
      expect(taskRecordsBefore[0]?.delta).toBe(120);
      expect(taskRecordsBefore[0]?.unitType).toBe('minute');

      // Run frontend legacy migration: must be a pure no-op (zero duplicates, zero 60x inflation)
      const migratedDb = migrateLegacyTaskLogsToRecords(dbBeforeMigrate);
      expect(migratedDb).toBe(dbBeforeMigrate);
      const taskRecordsAfter = migratedDb.progressRecords.filter((r) => r.taskId === hoursTaskId);
      expect(taskRecordsAfter).toHaveLength(1);
      expect(taskRecordsAfter.reduce((sum, r) => sum + r.delta, 0)).toBe(120);

      // 2. habit.archive matches src/commands/habits.ts archiveHabit archived & deletedAt semantics
      const initialHabit = structuredClone(getDb().habits[0]);
      const habitCommands = createHabitCommands({
        habitRepository: {
          readHabits: async () => [structuredClone(initialHabit)],
          writeHabits: async (habits) => habits,
          readHabitRecords: async () => [],
          writeHabitRecords: async (records) => records,
        },
      });
      const frontendArchive = await habitCommands.archiveHabit(initialHabit.id, NOW_ISO);

      const aiArchive = await getTool('habit.archive').execute(
        { habitId: initialHabit.id },
        createCtx({ currentToolCallId: 'bug02-habit-archive', bypassHitlWithSnapshot: true }),
      );
      expect(aiArchive.kind).toBe('ok');
      const aiArchivedHabit = getDb().habits.find((h) => h.id === initialHabit.id);
      expect(aiArchivedHabit).toEqual(frontendArchive.habit);
      expect(aiArchivedHabit?.archived).toBe(true);
      expect(aiArchivedHabit?.deletedAt).toBe(NOW_ISO);
    });

    it('BUG-01: settings.ai.allowWellnessWrites=false blocks all sleep.*, diet.*, dietFavorite.*, and water.* write tools with permission_denied', async () => {
      const { getTool, getDb, setDb, mutateSpy } = setupHarness();
      const seeded = structuredClone(getDb());
      seeded.settings = mergeSettings({ ai: { allowWellnessWrites: false } });
      setDb(seeded);

      const bypassCtx = createCtx({ bypassHitlWithSnapshot: true });
      const blockedWellnessCalls: Array<[string, Record<string, unknown>]> = [
        ['sleep.upsert', { date: '2026-12-12', bedTime: '23:00', wakeTime: '07:00' }],
        ['sleep.softDelete', { recordId: 'sleep-existing' }],
        ['sleep.batch_upsert', { items: [{ date: '2026-12-12', bedTime: '23:00', wakeTime: '07:00' }] }],
        ['diet.create', { date: '2026-12-11', type: 'lunch', name: '番茄炒蛋' }],
        ['diet.update', { recordId: 'diet-1', name: '牛肉面' }],
        ['diet.softDelete', { recordId: 'diet-1' }],
        ['dietFavorite.upsert', { name: '黑咖啡', defaultType: 'breakfast' }],
        ['dietFavorite.soft_delete', { favoriteId: 'fav-1' }],
        ['water.setAmount', { date: '2026-12-11', mode: 'add', amount: 250 }],
        ['water.softDeleteIntake', { date: '2026-12-11', intakeId: 'intake-existing-1' }],
        ['water.set_goal', { date: '2026-12-11', goal: 2200 }],
        ['water.restore_intake', { date: '2026-12-11', intakeId: 'intake-existing-1' }],
      ];

      for (const [toolName, args] of blockedWellnessCalls) {
        const res = await getTool(toolName).execute(args, bypassCtx);
        expect(res, `${toolName} should be blocked when allowWellnessWrites=false`).toMatchObject({
          kind: 'blocked',
          code: 'permission_denied',
          recoverable: false,
        });
      }
      expect(mutateSpy).not.toHaveBeenCalled();

      // Non-wellness write tool (task.create) remains unaffected
      const taskRes = await getTool('task.create').execute(
        { title: '整理健康饮食清单', planDate: '2026-12-11' },
        createCtx({ currentToolCallId: 'bug01-task-ok' }),
      );
      expect(taskRes.kind).toBe('ok');
    });

    it('BUG-03c: blocks nested Tier C flags and rejects unwhitelisted nested keys in settings.update_public', async () => {
      const { getTool, getDb, mutateSpy } = setupHarness();
      const bypass = createCtx({ bypassHitlWithSnapshot: true });

      // 1. Nested Tier C flag must be rejected as tier_c_forbidden
      const nestedTierC = await getTool('settings.update_public').execute(
        { patch: { focus: { clearAll: true } } },
        bypass,
      );
      expect(nestedTierC).toMatchObject({
        kind: 'blocked',
        code: 'tier_c_forbidden',
        recoverable: false,
      });

      // 2. Unwhitelisted nested keys across all nested sections must be rejected as invalid_args
      const unknownNestedPatches: Array<Record<string, unknown>> = [
        { unknownSection: { foo: 1 } },
        { general: { greetings: { midnight: '晚安' } } },
        { focus: { arbitraryFlag: true } },
        { focus: { sounds: { evilUrl: 'https://bad.example' } } },
        { focus: { pomodoro: { unknownField: 9 } } },
        { focus: { display: { injectedCss: 'red' } } },
        { notifications: { smsAlert: true } },
        { notifications: { dailySummary: { sound: 'chime' } } },
        { notifications: { focusReminder: { repeatForever: true } } },
        { dailySummary: { sections: { secretSection: true } } },
        { ai: { weeklyReflectionSchedule: { cron: '* * * * *' } } },
      ];
      for (const patch of unknownNestedPatches) {
        const res = await getTool('settings.update_public').execute({ patch }, bypass);
        expect(res, `patch ${JSON.stringify(patch)} must be rejected`).toMatchObject({
          kind: 'blocked',
          code: 'invalid_args',
        });
      }
      expect(mutateSpy).not.toHaveBeenCalled();

      // 3. Valid whitelisted nested keys succeed cleanly
      const validNested = await getTool('settings.update_public').execute(
        {
          patch: {
            general: { greetings: { morning: '早安，今天也稳步推进' } },
            focus: {
              defaultDuration: 45,
              allowManualEntry: true,
              sounds: { enabled: false, volume: 30 },
              pomodoro: { enabled: true, rounds: 4, shortBreakMinutes: 5 },
              display: { clockMode: 'both', clockHourCycle: '24h', showClockSeconds: true, timeSize: 'large' },
            },
            notifications: {
              dailySummary: { enabled: true, time: '21:30' },
              focusReminder: { enabled: true, interval: 90 },
            },
            dailySummary: { sections: { sleep: true, diet: false } },
            ai: { weeklyReflectionSchedule: { enabled: true, weekday: 'sunday', lastPromptedDate: '2026-12-06' } },
          },
        },
        bypass,
      );
      expect(validNested.kind).toBe('ok');
      expect(getDb().settings?.general.greetings?.morning).toBe('早安，今天也稳步推进');
      expect(getDb().settings?.focus.defaultDuration).toBe(45);
      expect(getDb().settings?.focus.sounds.volume).toBe(30);
      expect(getDb().settings?.notifications.dailySummary.time).toBe('21:30');
      expect(getDb().settings?.dailySummary.sections.diet).toBe(false);
      expect(getDb().settings?.ai.weeklyReflectionSchedule).toEqual({
        enabled: true,
        weekday: 'sunday',
        lastPromptedDate: '2026-12-06',
      });
    });

    it('Stage 2: accepts acceptedArgAliases through toolRegistry for all 7 slimmed alias-bearing DB tools while rejecting unknown keys', async () => {
      const { tools, getDb } = setupHarness();
      const { createAgentToolRegistry } = await import('./toolRegistry');
      const bus = createAgentToolRegistry(tools);
      const bypass = createCtx({ bypassHitlWithSnapshot: true });

      // 1. sleep.upsert aliases: bedtime + note
      const sleepRes = await bus.executeToolCall(
        {
          id: 'alias-sleep',
          name: 'sleep.upsert',
          args: { date: '2026-12-22', bedtime: '23:15', wakeTime: '07:05', note: '睡前读了会儿书' },
        },
        bypass,
      );
      expect(sleepRes.kind).toBe('ok');
      expect(getDb().sleepRecords.find((r) => r.date === '2026-12-22')).toMatchObject({
        bedTime: '23:15',
        memo: '睡前读了会儿书',
      });

      // 2. diet.create & diet.update alias: mealType
      const dietCreateRes = await bus.executeToolCall(
        {
          id: 'alias-diet-create',
          name: 'diet.create',
          args: { date: '2026-12-22', mealType: 'dinner', name: '牛肉番茄面' },
        },
        bypass,
      );
      expect(dietCreateRes.kind).toBe('ok');
      const createdDietId = getDb().dietRecords.find((r) => r.name === '牛肉番茄面')!.id;

      const dietUpdateRes = await bus.executeToolCall(
        {
          id: 'alias-diet-update',
          name: 'diet.update',
          args: { recordId: createdDietId, mealType: 'snack' },
        },
        bypass,
      );
      expect(dietUpdateRes.kind).toBe('ok');
      expect(getDb().dietRecords.find((r) => r.id === createdDietId)?.type).toBe('snack');

      // 3. habit.update alias: target
      const habitId = getDb().habits[0]!.id;
      const habitRes = await bus.executeToolCall(
        {
          id: 'alias-habit-update',
          name: 'habit.update',
          args: { habitId, target: 5 },
        },
        bypass,
      );
      expect(habitRes.kind).toBe('ok');
      expect(getDb().habits.find((h) => h.id === habitId)?.goal).toBe(5);

      // 4. weeklyReview.replace & weeklyReview.append aliases: startDate + endDate
      const reviewRes = await bus.executeToolCall(
        {
          id: 'alias-review',
          name: 'weeklyReview.replace',
          args: {
            startDate: '2026-12-07',
            endDate: '2026-12-13',
            content: '稳步完成阶段重构',
          },
        },
        bypass,
      );
      expect(reviewRes.kind).toBe('ok');
      expect(getDb().weeklyReviews.some((r) => r.startDate === '2026-12-07' && r.endDate === '2026-12-13')).toBe(true);

      // 5. course.upsert alias: location
      const semId = getDb().semesters[0]?.id;
      if (!semId) {
        getDb().semesters.push({
          id: 'sem-alias',
          name: '2026秋',
          startDate: '2026-09-01',
          totalWeeks: 18,
          isCurrent: true,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        });
      }
      const courseRes = await bus.executeToolCall(
        {
          id: 'alias-course-upsert',
          name: 'course.upsert',
          args: {
            name: '编译原理',
            location: '理教 203',
            semesterId: getDb().semesters[0]!.id,
            schedule: [{ dayOfWeek: 2, startTime: '10:00', endTime: '11:40', weekType: 'all', startWeek: 1, endWeek: 16 }],
          },
        },
        bypass,
      );
      expect(courseRes.kind).toBe('ok');
      const createdCourse = getDb().courses.find((c) => c.name === '编译原理');
      expect(createdCourse?.defaultLocation).toBe('理教 203');

      // 6. course.setException alias: type
      const excRes = await bus.executeToolCall(
        {
          id: 'alias-course-exc',
          name: 'course.setException',
          args: { courseId: createdCourse!.id, date: '2026-12-15', type: 'note', note: '带笔记本' },
        },
        bypass,
      );
      expect(excRes.kind).toBe('ok');

      // Unknown extra key is still strictly rejected by toolRegistry
      const badUnknown = await bus.executeToolCall(
        {
          id: 'alias-unknown-bad',
          name: 'sleep.upsert',
          args: { date: '2026-12-22', bedtime: '23:00', wakeTime: '07:00', bogusField: 123 },
        },
        bypass,
      );
      expect(badUnknown).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
    });

    it('Phase 2 regressions: AI-016/020/021/022/073/076/078/079/080/081/082/083/086/088/089/154/157', async () => {
      const db = createSeedSnapshot();
      db.settings = mergeSettings({
        schedule: { dayStartHour: 4, startHour: 8, endHour: 20, startOfWeek: 1 },
        diet: { dailyWaterGoal: 2000 },
      });
      db.tasks.push(
        {
          id: 'day-proj',
          title: '连续阅读 10 天',
          status: 'todo',
          dateMode: 'progress',
          startDate: '2026-12-01',
          isDailyPlan: true,
          timeSpent: 0,
          progressConfig: { type: 'time', total: 10, unit: '天', currentCount: 6, logs: [] },
          projectMeta: { kind: 'continuous', status: 'in_progress' },
          createdAt: '2026-12-01T08:00:00.000Z',
          updatedAt: '2026-12-06T08:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'rec-tpl',
          title: '每日晨跑',
          status: 'todo',
          dateMode: 'recurring',
          startDate: '2026-12-01',
          recurringRule: { frequency: 'daily', interval: 1 },
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: '2026-12-01T08:00:00.000Z',
          updatedAt: '2026-12-01T08:00:00.000Z',
          deletedAt: null,
        },
      );
      db.focusLogs = [
        {
          id: 'fl-pre',
          sessionId: 'sess-boundary',
          date: '2026-12-10',
          startTime: '23:00',
          endTime: '04:00',
          duration: 300,
          tag: '夜读',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: null,
        },
        {
          id: 'fl-post',
          sessionId: 'sess-boundary',
          date: '2026-12-11',
          startTime: '04:00',
          endTime: '05:00',
          duration: 60,
          tag: '夜读',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: null,
        },
      ];
      db.waterRecords = [
        {
          id: 'w-deleted',
          date: '2026-12-11',
          amount: 999,
          goal: 1500,
          goalUpdatedAt: NOW_ISO,
          intakes: [],
          deletedAt: '2026-12-11T05:00:00.000Z',
        },
      ];
      db.habits = [
        {
          id: 'hab-count',
          title: '俯卧撑',
          type: 'count',
          goal: 10,
          unit: '个',
          frequency: { type: 'daily' },
          timeOfDay: 'any',
          archived: false,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: null,
        },
      ];
      db.habitRecords = [
        {
          id: 'hr-today',
          habitId: 'hab-count',
          date: '2026-12-11',
          value: 6,
          completed: false,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: null,
        },
      ];
      db.semesters = [
        {
          id: 'sem-1',
          name: '2026 秋',
          startDate: '2026-09-07',
          totalWeeks: 16,
          isCurrent: true,
          createdAt: '2026-09-01T00:00:00.000Z',
          updatedAt: '2026-09-01T00:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'sem-2',
          name: '2026 春',
          startDate: '2026-03-02',
          totalWeeks: 16,
          isCurrent: false,
          createdAt: '2026-02-20T00:00:00.000Z',
          updatedAt: '2026-02-20T00:00:00.000Z',
          deletedAt: null,
        },
      ];
      db.dietFavorites = [
        { id: 'fav-1', name: '全麦面包', icons: ['🍞'], tags: ['healthy'], lastUsedAt: null, createdAt: NOW_ISO, updatedAt: NOW_ISO, deletedAt: null },
        { id: 'fav-2', name: '鸡胸肉', icons: ['🍗'], tags: ['healthy'], lastUsedAt: null, createdAt: NOW_ISO, updatedAt: NOW_ISO, deletedAt: null },
      ];
      db.reflectionLetters = [
        {
          id: 'let-prev',
          weekStart: '2026-11-30',
          weekEnd: '2026-12-06',
          generatedAt: '2026-12-06T20:00:00.000Z',
          observations: [],
          suggestedAction: { title: '早睡半小时', status: 'suggested' },
          encouragement: '加油',
          privacyLevel: 'S1-local',
          derivedFrom: [],
          createdAt: '2026-12-06T20:00:00.000Z',
          updatedAt: '2026-12-06T20:00:00.000Z',
          deletedAt: null,
        },
      ];

      let liveDb = structuredClone(db);
      let seq = 0;
      const capturedGenInputs: unknown[] = [];
      const tools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB: async (mutator) => {
          const draft = structuredClone(liveDb);
          const { changedKeys, result } = mutator(draft);
          if (changedKeys.length > 0) liveDb = draft;
          return result;
        },
        createId: () => `p2-${++seq}`,
        now: () => NOW_ISO,
        generateReflectionLetter: (async (input: unknown) => {
          capturedGenInputs.push(input);
          return {
            weekStart: '2026-12-07',
            weekEnd: '2026-12-13',
            observations: [{ dimension: 'focus', text: '稳步推进', dataStatus: 'sufficient', evidence: [] }],
            suggestedAction: { title: '继续保持' },
            lastWeekReviewComment: '上周早睡目标有了起色',
            encouragement: '真不错',
            derivedFrom: ['focus'],
          };
        }) as unknown as (input: { weekStart?: string; weekEnd?: string }) => Promise<unknown>,
      });
      const getTool = (name: string) => tools.find((t) => t.definition.name === name)!;
      const bypass = createCtx({ bypassHitlWithSnapshot: true, userInput: '写本周回顾信，别提我的饮食和睡眠' });

      // AI-016 / AI-086 / AI-088
      const genRes = await getTool('reflectionLetter.generate_or_save').execute(
        { weekStart: '2026-12-07' },
        bypass,
      );
      expect(genRes.kind).toBe('ok');
      expect(capturedGenInputs[0]).toMatchObject({
        weekStart: '2026-12-07',
        userRequest: '写本周回顾信，别提我的饮食和睡眠',
        excludedDomains: expect.arrayContaining(['diet', 'water', 'sleep']),
      });
      const savedLetter = liveDb.reflectionLetters?.find((l) => l.weekStart === '2026-12-07');
      expect(savedLetter?.lastWeekReview).toMatchObject({
        lastLetterId: 'let-prev',
        actionTitle: '早睡半小时',
        comment: '上周早睡目标有了起色',
      });

      // AI-020: historical day progress log uses logicalToday instead of truncating currentCount 6 -> 2
      const histLog = await getTool('progress.log').execute(
        { taskId: 'day-proj', value: 1, mode: 'delta', date: '2026-12-02' },
        bypass,
      );
      expect(histLog.kind).toBe('ok');
      expect(liveDb.tasks.find((t) => t.id === 'day-proj')?.progressConfig?.currentCount).toBe(7);
      const futureLog = await getTool('progress.log').execute(
        { taskId: 'day-proj', value: 1, mode: 'delta', date: '2026-12-20' },
        bypass,
      );
      expect(futureLog).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      // AI-021: dayStartHour=4 boundary edit keeps post-boundary sibling slice
      const editPre = await getTool('focusLog.replace').execute(
        { recordId: 'fl-pre', startTime: '23:30', endTime: '04:00' },
        bypass,
      );
      expect(editPre.kind).toBe('ok');
      expect(liveDb.focusLogs.find((f) => f.id === 'fl-post')?.deletedAt).toBeNull();

      // AI-022 / AI-073: water goal bounds & ignores soft-deleted record
      const badWaterGoal = await getTool('water.set_goal').execute({ date: '2026-12-11', goal: 8000 }, bypass);
      expect(badWaterGoal).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      const waterGoalOk = await getTool('water.set_goal').execute({ date: '2026-12-11', goal: 2200 }, bypass);
      expect(waterGoalOk.kind).toBe('ok');
      if (waterGoalOk.kind === 'ok') {
        expect(waterGoalOk.summary).toContain('2200ml');
      }

      // AI-076 / AI-079 / AI-154
      const tplDone = await getTool('task.markStatus').execute({ taskId: 'rec-tpl', status: 'completed' }, bypass);
      expect(tplDone).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      const projBlocked = await getTool('task.markStatus').execute({ taskId: 'day-proj', status: 'blocked' }, bypass);
      expect(projBlocked).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      const badRecErr = await getTool('task.create').execute(
        { title: '坏周期', dateMode: 'recurring', endDate: '2026-12-31', recurringRule: { frequency: 'daily', interval: 1 } },
        bypass,
      );
      expect(badRecErr.kind).toBe('blocked');
      if (badRecErr.kind === 'blocked') {
        expect(badRecErr.message).toContain('recurringRule.until');
        expect(badRecErr.message).not.toContain('untilDate');
      }

      // AI-078 / LM-056 (Q9): equal startTime/endTime rejected; overnight and 24:00 endTime allowed
      const badTaskTime = await getTool('task.create').execute(
        { title: '零时长任务', startTime: '16:00', endTime: '16:00' },
        bypass,
      );
      expect(badTaskTime).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      const overnightTaskTime = await getTool('task.create').execute(
        { title: '跨午夜任务', startTime: '23:30', endTime: '00:30' },
        bypass,
      );
      expect(overnightTaskTime.kind).toBe('ok');
      const end24TaskTime = await getTool('task.create').execute(
        { title: '晚间24点任务', startTime: '22:00', endTime: '24:00' },
        bypass,
      );
      expect(end24TaskTime.kind).toBe('ok');

      // AI-080: overlapping semester rejected; deleting current promotes remaining active
      const overlapSem = await getTool('semester.upsert').execute(
        { name: '重叠学期', startDate: '2026-10-01', totalWeeks: 8 },
        bypass,
      );
      expect(overlapSem).toMatchObject({ kind: 'blocked', code: 'conflict' });
      const delCurSem = await getTool('semester.soft_delete').execute({ semesterId: 'sem-1' }, bypass);
      expect(delCurSem.kind).toBe('ok');
      expect(liveDb.semesters.find((s) => s.id === 'sem-2')?.isCurrent).toBe(true);

      // AI-081: boolean habit forces goal=1; lowering count goal recomputes today's completed
      const boolHab = await getTool('habit.create').execute({ title: '喝早茶', type: 'boolean', goal: 5 }, bypass);
      expect(boolHab.kind).toBe('ok');
      expect(liveDb.habits.find((h) => h.title === '喝早茶')?.goal).toBe(1);
      const updHab = await getTool('habit.update').execute({ habitId: 'hab-count', goal: 5 }, bypass);
      expect(updHab.kind).toBe('ok');
      expect(liveDb.habitRecords.find((r) => r.id === 'hr-today')?.completed).toBe(true);

      // AI-082: theme rejects 'dark'; schedule endHour=0 & startHour>=endHour rejected
      const badTheme = await getTool('settings.update_public').execute({ patch: { general: { theme: 'dark' } } }, bypass);
      expect(badTheme).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      const badHour = await getTool('settings.update_public').execute({ patch: { schedule: { startHour: 22 } } }, bypass);
      expect(badHour).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      // AI-083: journal.replaceDay allows empty clear
      const clearJournal = await getTool('journal.replaceDay').execute({ date: '2026-12-11', content: '' }, bypass);
      expect(clearJournal.kind).toBe('ok');
      if (clearJournal.kind === 'ok') {
        expect(clearJournal.summary).toContain('清空');
      }

      // AI-089: dietFavorite rename duplicate blocked; sleep nightAwakenings cap enforced
      const dupFav = await getTool('dietFavorite.upsert').execute({ id: 'fav-2', name: '全麦面包' }, bypass);
      expect(dupFav).toMatchObject({ kind: 'blocked', code: 'conflict' });
      const badSleep = await getTool('sleep.upsert').execute(
        { date: '2026-12-10', bedTime: '23:00', wakeTime: '07:00', nightAwakenings: 500 },
        bypass,
      );
      expect(badSleep).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      // AI-157: countdown repeatYearly & all-day targetDate normalization
      const cdRes = await getTool('countdown.upsert').execute(
        { title: '生日', targetDate: '2026-12-31 14:30', isAllDay: true, repeatYearly: true },
        bypass,
      );
      expect(cdRes.kind).toBe('ok');
      const savedCd = liveDb.countdowns.find((c) => c.title === '生日');
      expect(savedCd?.targetDate).toBe('2026-12-31');
      expect(savedCd?.repeatYearly).toBe(true);

      // AI-085: verify toolMiddleware recursive credential guard across taskBatch/wellness/sleep/habits/calendar
      const fakeSecret = 'sk-' + 'abcdefghijklmnopqrstuvwxyz123456';
      const credChecks: Array<{ name: string; args: Record<string, unknown> }> = [
        { name: 'tasks.batch_update', args: { items: [{ taskId: 'task-1', changes: { title: `key=${fakeSecret}` } }] } },
        { name: 'diet.create', args: { name: `饭 ${fakeSecret}`, type: 'lunch' } },
        { name: 'sleep.upsert', args: { date: '2026-12-10', bedTime: '23:00', wakeTime: '07:00', tags: [fakeSecret] } },
        { name: 'habit.update', args: { habitId: 'hab-count', title: `习惯 ${fakeSecret}` } },
        { name: 'habit.checkIn', args: { habitId: 'hab-count', note: fakeSecret } },
        { name: 'course.upsert', args: { name: `课程 ${fakeSecret}`, semesterId: 'sem-2', schedule: [{ dayOfWeek: 1, startTime: '08:00', endTime: '09:40', weekType: 'all', startWeek: 1, endWeek: 16 }] } },
        { name: 'semester.upsert', args: { name: `学期 ${fakeSecret}`, startDate: '2027-03-01', totalWeeks: 16 } },
      ];
      for (const check of credChecks) {
        const res = await getTool(check.name).execute(check.args, bypass);
        expect(res, `${check.name} should block credential`).toMatchObject({ kind: 'blocked', code: 'permission_denied' });
      }
    });

    it('LM-041 & LM-007: taskProgress.soft_delete preserves unlogged baseline and tasks.restore reconciles undone count progress', async () => {
      const { getTool, getDb, setDb } = setupHarness();
      const bypass = createCtx({ autoApproveLowRisk: true });

      const nextDb = structuredClone(getDb());
      nextDb.tasks.push({
        id: 'proj-baseline',
        title: '带历史基线的计次项目',
        status: 'todo',
        dateMode: 'progress',
        startDate: '2026-12-01',
        progressConfig: { type: 'count', total: 100, unit: '页', currentCount: 55 },
        projectMeta: { kind: 'continuous', status: 'in_progress' },
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-10T08:00:00.000Z',
      });
      nextDb.progressRecords.push({
        id: 'pr-small-5',
        taskId: 'proj-baseline',
        date: '2026-12-10',
        unitType: 'count',
        delta: 5,
        source: 'manual',
        createdAt: '2026-12-10T07:00:00.000Z',
      });
      setDb(nextDb);

      // 删除 5 页记录 -> 应从 55 扣到 50，保留无流水的 50 页历史基线
      const delRes = await getTool('taskProgress.soft_delete').execute(
        { recordId: 'pr-small-5' },
        createCtx({ bypassHitlWithSnapshot: true }),
      );
      expect(delRes.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === 'proj-baseline')?.progressConfig?.currentCount).toBe(50);

      // 模拟回收站期间被撤销一笔计次记录后再恢复任务（删除时间设为 NOW_ISO 之后，与软删时间戳区分开）
      const trashedDb = structuredClone(getDb());
      const targetIdx = trashedDb.tasks.findIndex((t) => t.id === 'proj-baseline');
      trashedDb.tasks[targetIdx] = {
        ...trashedDb.tasks[targetIdx]!,
        deletedAt: '2026-12-11T10:05:00.000Z',
      };
      trashedDb.progressRecords.push({
        id: 'pr-trash-undo',
        taskId: 'proj-baseline',
        date: '2026-12-11',
        unitType: 'count',
        delta: 2,
        source: 'manual',
        createdAt: '2026-12-11T10:01:00.000Z',
        deletedAt: '2026-12-11T10:06:00.000Z',
      });
      setDb(trashedDb);

      const restoreRes = await getTool('task.restore').execute(
        { taskId: 'proj-baseline' },
        createCtx({ bypassHitlWithSnapshot: true }),
      );
      expect(restoreRes.kind).toBe('ok');
      expect(getDb().tasks.find((t) => t.id === 'proj-baseline')?.progressConfig?.currentCount).toBe(48);
    });

    it('LM-042: escalates duplicate-name countdown.upsert and dietFavorite.upsert overwrites to tier_b approval while keeping new inserts tier_a', async () => {
      const { getTool, getDb, setDb } = setupHarness();
      const autoCtx = createCtx({ autoApproveLowRisk: true });
      const seeded = structuredClone(getDb());
      seeded.countdowns.push({
        id: 'cd-existing',
        title: '期末考试',
        targetDate: '2026-12-30',
        isAllDay: true,
        category: 'Study',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      });
      seeded.dietFavorites = seeded.dietFavorites ?? [];
      seeded.dietFavorites.push({
        id: 'fav-existing',
        name: '全麦面包',
        icons: ['🍞'],
        tags: ['homemade'],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      });
      setDb(seeded);

      const newCd = await getTool('countdown.upsert').execute(
        { title: '全新倒计时', targetDate: '2027-02-01' },
        autoCtx,
      );
      expect(newCd.kind).toBe('ok');

      const overwriteCd = await getTool('countdown.upsert').execute(
        { title: '期末考试', targetDate: '2027-01-10' },
        autoCtx,
      );
      expect(overwriteCd).toMatchObject({
        kind: 'needs_approval',
        draft: { toolName: 'countdown.upsert', riskTier: 'tier_b' },
      });

      const newFav = await getTool('dietFavorite.upsert').execute(
        { name: '新收藏豆奶' },
        autoCtx,
      );
      expect(newFav.kind).toBe('ok');

      const overwriteFav = await getTool('dietFavorite.upsert').execute(
        { name: '全麦面包' },
        autoCtx,
      );
      expect(overwriteFav).toMatchObject({
        kind: 'needs_approval',
        draft: { toolName: 'dietFavorite.upsert', riskTier: 'tier_b' },
      });
    });

    it('LM-110/LM-113/LM-119/LM-120: enforces water >=1ml, diet allowDuplicate, task status/overnight Q9 rules, and strict sleep nap/memo/tags validation', async () => {
      let liveDb: DBData = {
        ...createSeedSnapshot(),
        tasks: [
          {
            id: 't-overnight',
            title: '夜间值班',
            quadrant: 'q2',
            scene: 'work',
            status: 'todo',
            dateMode: 'single',
            planDate: '2026-12-12',
            startTime: '22:00',
            endTime: '23:00',
            isDailyPlan: false,
            createdAt: NOW_ISO,
            updatedAt: NOW_ISO,
          },
        ],
        dietRecords: [
          {
            id: 'd-existing',
            date: '2026-12-12',
            time: '12:00',
            name: '牛肉面',
            type: 'lunch',
            tags: [],
            createdAt: NOW_ISO,
            updatedAt: NOW_ISO,
          },
        ],
      };
      let seq = 0;
      const tools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB: async (mutator) => {
          const draft = structuredClone(liveDb);
          const { changedKeys, result } = mutator(draft);
          if (changedKeys.length > 0) liveDb = draft;
          return result;
        },
        createId: () => `lm3c2-${++seq}`,
        now: () => NOW_ISO,
      });
      const getTool = (name: string) => tools.find((t) => t.definition.name === name)!;
      const bypass = createCtx({ bypassHitlWithSnapshot: true, userInput: '按指定参数执行' });

      // LM-110: reject water amount < 1 (e.g. 0.4 rounding to 0ml)
      const tinyWater = await getTool('water.setAmount').execute({ amount: 0.4, date: '2026-12-12' }, bypass);
      expect(tinyWater).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      // LM-120: diet.create blocks duplicate by default, allows explicit allowDuplicate: true
      const dupBlocked = await getTool('diet.create').execute({ name: '牛肉面', type: 'lunch', date: '2026-12-12' }, bypass);
      expect(dupBlocked).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      const dupAllowed = await getTool('diet.create').execute(
        { name: '牛肉面', type: 'lunch', date: '2026-12-12', allowDuplicate: true },
        bypass,
      );
      expect(dupAllowed.kind).toBe('ok');

      // LM-113: block recurring+completed and progress+blocked/in_review; allow overnight Q9 updateFields
      const recDone = await getTool('task.create').execute(
        {
          title: '每日打卡',
          dateMode: 'recurring',
          startDate: '2026-12-12',
          recurringRule: { type: 'daily', interval: 1 },
          status: 'completed',
        },
        bypass,
      );
      expect(recDone).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      const progBlocked = await getTool('task.create').execute(
        {
          title: '阅读进度',
          dateMode: 'progress',
          progressConfig: { type: 'pages', total: 100, unit: '页' },
          status: 'blocked',
        },
        bypass,
      );
      expect(progBlocked).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      const overnightUpd = await getTool('task.updateFields').execute(
        { taskId: 't-overnight', changes: { startTime: '23:00', endTime: '02:00' } },
        bypass,
      );
      expect(overnightUpd.kind).toBe('ok');

      // LM-119: reject reversed nap even with explicit duration, >200 char memo, and invalid tags in batch_upsert
      const revNap = await getTool('sleep.upsert').execute(
        { date: '2026-12-12', naps: [{ startTime: '14:00', endTime: '13:00', duration: 30 }] },
        bypass,
      );
      expect(revNap).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      const longMemo = await getTool('sleep.upsert').execute(
        { date: '2026-12-12', bedTime: '23:00', wakeTime: '07:00', memo: '长'.repeat(201) },
        bypass,
      );
      expect(longMemo).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      const badBatchTags = await getTool('sleep.batch_upsert').execute(
        { records: [{ date: '2026-12-12', bedTime: '23:00', wakeTime: '07:00', tags: [123] }] },
        bypass,
      );
      expect(badBatchTags).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
    });

    it('A-TL-03 / A-TL-04 / A-TL-08 / A-TL-12 / A-TL-13 / A-TL-16: batch guards, afterCommit preservation, reflectionLetter fresh snapshot/busy, and recurring OCC refs', async () => {
      // Seed with a recurring task and a range task
      const seed = createSeedSnapshot();
      seed.tasks.push(
        {
          id: 'rec-parent',
          title: '每天背单词',
          status: 'todo',
          dateMode: 'recurring',
          startDate: '2026-12-01',
          recurringRule: { frequency: 'daily', interval: 1 },
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 'range-1',
          title: '准备期末汇报',
          status: 'todo',
          dateMode: 'range',
          planDate: '2026-12-10',
          startDate: '2026-12-10',
          endDate: '2026-12-15',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      );
      let liveDb = structuredClone(seed);
      const mutateDB = async <T>(
        mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
      ): Promise<T> => {
        const draft = structuredClone(liveDb);
        const { changedKeys, result } = mutator(draft);
        if (changedKeys.length > 0) liveDb = draft;
        return result;
      };

      const tools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB,
        now: () => NOW_ISO,
        onJournalMutated: async () => {
          throw new Error('EBUSY mirror lock');
        },
        generateReflectionLetter: async () => {
          // Simulate a concurrent letter created while generation was in flight (A-TL-08)
          liveDb.reflectionLetters = [
            {
              id: 'rl-concurrent-1',
              weekStart: '2026-12-07',
              weekEnd: '2026-12-13',
              generatedAt: '2026-12-11T10:00:10.000Z',
              observations: [],
              suggestedAction: { title: '早睡', status: 'suggested' },
              encouragement: '并发创建',
              privacyLevel: 'S1-local',
              derivedFrom: [],
              createdAt: '2026-12-11T10:00:10.000Z',
              updatedAt: '2026-12-11T10:00:10.000Z',
              deletedAt: null,
            },
          ];
          return {
            weekStart: '2026-12-07',
            weekEnd: '2026-12-13',
            observations: [],
            suggestedAction: { title: '新建议' },
            encouragement: '新生成',
            derivedFrom: [],
          };
        },
      });
      const byName = new Map(tools.map((t) => [t.definition.name, t]));
      const autoCtx: AgentToolContext = {
        runId: 'run-atl',
        sessionId: 'sess-atl',
        nowIso: NOW_ISO,
        userInput: '批量与并发测试',
        autoLowRiskWrites: true,
      };

      // A-TL-04: afterCommit failure keeps kind: 'ok' and undoToken
      const jAppend = await byName.get('journal.appendDailySummary')!.execute(
        { date: '2026-12-11', appendText: '后置失败也保留撤销令牌' },
        autoCtx,
      );
      expect(jAppend.kind).toBe('ok');
      if (jAppend.kind === 'ok') {
        expect(jAppend.undoToken).toBeTruthy();
        expect(jAppend.summary).toContain('后续同步未完成');
      }

      // A-TL-03: batch_update rejects mixing recurring parent and child occurrence in same batch
      const mixedParentChild = await byName.get('tasks.batch_update')!.execute(
        {
          items: [
            { taskId: 'rec-parent', changes: { dateMode: 'single', planDate: '2026-12-11' } },
            { taskId: 'rec-parent:2026-12-11', changes: { status: 'completed' } },
          ],
        },
        { ...autoCtx, bypassHitlWithSnapshot: true },
      );
      expect(mixedParentChild).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      // A-TL-12: missing occurrenceId still captured in expectedVersions (taskOccurrences)
      const batchReschedDraft = await byName.get('tasks.batch_reschedule')!.execute(
        { items: [{ taskId: 'rec-parent:2026-12-11', planDate: '2026-12-12' }] },
        autoCtx,
      );
      expect(batchReschedDraft.kind).toBe('needs_approval');
      if (batchReschedDraft.kind === 'needs_approval') {
        expect(
          batchReschedDraft.draft.expectedVersions.some(
            (v) => v.collection === 'taskOccurrences' && v.entityId === 'rec-parent:2026-12-11',
          ),
        ).toBe(true);
      }

      // A-TL-13: >100 items rejected; range task cannot be rescheduled past endDate
      const tooMany = Array.from({ length: 101 }, (_, idx) => ({
        taskId: `t-${idx}`,
        planDate: '2026-12-12',
      }));
      expect(
        await byName.get('tasks.batch_reschedule')!.execute({ items: tooMany }, autoCtx),
      ).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
      expect(
        await byName.get('tasks.batch_reschedule')!.execute(
          { items: [{ taskId: 'range-1', planDate: '2026-12-20' }] },
          { ...autoCtx, bypassHitlWithSnapshot: true },
        ),
      ).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      // A-TL-08: reflectionLetter.generate_or_save re-reads snapshot after async generation and escalates to needs_approval
      const rlRes = await byName.get('reflectionLetter.generate_or_save')!.execute(
        { weekStart: '2026-12-07', weekEnd: '2026-12-13' },
        autoCtx,
      );
      expect(rlRes.kind).toBe('needs_approval');
      if (rlRes.kind === 'needs_approval') {
        expect(
          rlRes.draft.expectedVersions.some(
            (v) => v.collection === 'reflectionLetters' && v.entityId === 'rl-concurrent-1',
          ),
        ).toBe(true);
      }

      // A-TL-16: busy: true returns blocked conflict instead of unreachable branch
      const busyTools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB,
        now: () => NOW_ISO,
        generateReflectionLetter: async () => ({ busy: true }),
      });
      const busyRlTool = busyTools.find((t) => t.definition.name === 'reflectionLetter.generate_or_save')!;
      liveDb.reflectionLetters = [];
      const busyRes = await busyRlTool.execute(
        { weekStart: '2026-12-07', weekEnd: '2026-12-13' },
        autoCtx,
      );
      expect(busyRes).toMatchObject({ kind: 'blocked', code: 'conflict', recoverable: true });

      // Round 2: reflectionLetter.generate_or_save blocks explicit { ok: false } instead of saving fallback boilerplate
      const failTools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB,
        now: () => NOW_ISO,
        generateReflectionLetter: async () => ({
          ok: false,
          error: { message: '模型接口返回异常' },
        }),
      });
      const failRlTool = failTools.find((t) => t.definition.name === 'reflectionLetter.generate_or_save')!;
      const failRes = await failRlTool.execute(
        { weekStart: '2026-12-07', weekEnd: '2026-12-13' },
        autoCtx,
      );
      expect(failRes).toMatchObject({
        kind: 'blocked',
        code: 'error',
        message: '模型接口返回异常',
        recoverable: true,
      });
      expect(liveDb.reflectionLetters).toHaveLength(0);
    });

    it('Round 2 domain guards: rounds decimal habit check-ins, rejects bare monthly frequency, validates task mode transitions & progress bounds, and uses course semester totalWeeks', async () => {
      const liveDb = createSeedSnapshot();
      liveDb.habits = [
        {
          id: 'h-decimal',
          title: '每日喝水',
          type: 'count',
          goal: 1.6,
          unit: 'L',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ];
      liveDb.habitRecords = [
        {
          id: 'hr-decimal',
          habitId: 'h-decimal',
          date: '2026-12-11',
          value: 1.4,
          completed: false,
          createdAt: '2026-12-11T08:00:00.000Z',
          updatedAt: '2026-12-11T08:00:00.000Z',
        },
      ];
      liveDb.semesters = [
        {
          id: 'sem-cur',
          name: '2026秋',
          startDate: '2026-09-01',
          totalWeeks: 16,
          isCurrent: true,
          createdAt: '2026-08-20T00:00:00.000Z',
          updatedAt: '2026-08-20T00:00:00.000Z',
        },
        {
          id: 'sem-old',
          name: '2026春',
          startDate: '2026-02-20',
          totalWeeks: 20,
          isCurrent: false,
          createdAt: '2026-02-01T00:00:00.000Z',
          updatedAt: '2026-02-01T00:00:00.000Z',
        },
      ];
      liveDb.courses = [
        {
          id: 'course-old-sem',
          name: '数据结构',
          color: '#10b981',
          semesterId: 'sem-old',
          schedule: [{ id: 's1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', startWeek: 1, endWeek: 20, weekType: 'all' }],
          createdAt: '2026-02-01T00:00:00.000Z',
          updatedAt: '2026-02-01T00:00:00.000Z',
        },
      ];
      liveDb.tasks = [
        {
          id: 't-prog-time',
          title: '听写训练',
          status: 'todo',
          dateMode: 'progress',
          startDate: '2026-12-01',
          planDate: '2026-12-01',
          timeSpent: 120,
          progressConfig: { type: 'time', total: 300, unit: '分钟', currentCount: 120, logs: [] },
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 't-range',
          title: '跨天项目',
          status: 'todo',
          dateMode: 'range',
          startDate: '2026-12-10',
          endDate: '2026-12-15',
          planDate: '2026-12-10',
          timeSpent: 0,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ];
      const mutateDB = async <T,>(
        mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
      ): Promise<T> => {
        const draft = structuredClone(liveDb);
        const { result } = mutator(draft);
        Object.assign(liveDb, draft);
        return result;
      };
      const tools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB,
        now: () => NOW_ISO,
      });
      const autoCtx: AgentToolContext = {
        runId: 'run-r2',
        sessionId: 'sess-r2',
        nowIso: NOW_ISO,
        userInput: 'Round 2 领域工具测试',
        autoLowRiskWrites: true,
        allowWellnessWrites: true,
        approvedToolCallIds: new Set(['call-r2']),
        currentToolCallId: 'call-r2',
      };

      const checkInTool = tools.find((t) => t.definition.name === 'habit.checkIn')!;
      const decRes = await checkInTool.execute(
        { habitId: 'h-decimal', date: '2026-12-11', value: 0.2, mode: 'increment' },
        autoCtx,
      );
      expect(decRes.kind).toBe('ok');
      expect(liveDb.habitRecords?.[0]).toMatchObject({ value: 1.6, completed: true });

      const habitCreateTool = tools.find((t) => t.definition.name === 'habit.create')!;
      expect(habitCreateTool.validateArgs?.({ title: '月结', frequency: 'monthly' })).toMatchObject({ ok: false });

      const taskUpdateTool = tools.find((t) => t.definition.name === 'task.updateFields')!;
      expect(
        taskUpdateTool.validateArgs?.({
          taskId: 't-prog-time',
          changes: { progressConfig: { type: 'count', total: 1e300, unit: '章' } },
        }),
      ).toMatchObject({ ok: false });

      const invalidRecurring = await taskUpdateTool.execute(
        { taskId: 't-range', changes: { dateMode: 'recurring' } },
        autoCtx,
      );
      expect(invalidRecurring).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      const clearedRangeEnd = await taskUpdateTool.execute(
        { taskId: 't-range', changes: { endDate: null } },
        autoCtx,
      );
      expect(clearedRangeEnd).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

      const unitSwitchRes = await taskUpdateTool.execute(
        {
          taskId: 't-prog-time',
          changes: { progressConfig: { type: 'count', total: 10, unit: '章' } },
        },
        autoCtx,
      );
      expect(unitSwitchRes.kind).toBe('ok');
      const updatedProg = liveDb.tasks.find((t) => t.id === 't-prog-time')!;
      expect(updatedProg.progressConfig?.currentCount).toBe(0);
      expect(updatedProg.status).not.toBe('completed');

      const courseUpsertTool = tools.find((t) => t.definition.name === 'course.upsert')!;
      const courseRes = await courseUpsertTool.execute(
        {
          courseId: 'course-old-sem',
          name: '数据结构',
          schedule: [{ dayOfWeek: 1, startTime: '08:00', endTime: '09:40', startWeek: 18, weekType: 'all' }],
        },
        autoCtx,
      );
      expect(courseRes.kind).toBe('ok');
      expect(liveDb.courses?.find((c) => c.id === 'course-old-sem')?.schedule[0]?.endWeek).toBe(20);
    });

    it('Round 4: covers water.setAmount overwrite/new-day undo parity, reflectionLetter local-read privacy guard, semester.upsert demoted-current OCC, and focusLog schema parity', async () => {
      const liveDb = createSeedSnapshot();
      liveDb.waterRecords = [
        {
          id: 'water-2026-12-11',
          date: '2026-12-11',
          amount: 500,
          goal: 2000,
          goalUpdatedAt: '2026-12-11T09:00:00.000Z',
          intakes: [
            {
              intakeId: 'intake-existing',
              amount: 500,
              time: '09:00',
              createdAt: '2026-12-11T09:00:00.000Z',
              updatedAt: '2026-12-11T09:00:00.000Z',
            },
          ],
          createdAt: '2026-12-11T09:00:00.000Z',
          updatedAt: '2026-12-11T09:00:00.000Z',
        },
      ];
      liveDb.semesters = [
        {
          id: 'sem-cur',
          name: '2026秋季',
          startDate: '2026-09-01',
          totalWeeks: 16,
          isCurrent: true,
          createdAt: '2026-09-01T00:00:00.000Z',
          updatedAt: '2026-09-01T00:00:00.000Z',
        },
        {
          id: 'sem-other',
          name: '2027春季',
          startDate: '2027-02-20',
          totalWeeks: 16,
          isCurrent: false,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ];

      const mutateDB = async <T,>(
        mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
      ): Promise<T> => {
        const draft = structuredClone(liveDb);
        const { result } = mutator(draft);
        Object.assign(liveDb, draft);
        return result;
      };
      const tools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB,
        now: () => NOW_ISO,
      });
      const findTool = (name: string) => tools.find((t) => t.definition.name === name)!;

      // 1. focusLog.create schema omits scope while focusLog.replace retains scope
      const createProps = (findTool('focusLog.create').definition.parameters.properties ?? {}) as Record<string, unknown>;
      const replaceProps = (findTool('focusLog.replace').definition.parameters.properties ?? {}) as Record<string, unknown>;
      expect(createProps).not.toHaveProperty('scope');
      expect(replaceProps).toHaveProperty('scope');

      // 2. water.setAmount overwriting an existing intakeId requires approval and restores original amount/time on undo
      const unapprovedOverwrite = await findTool('water.setAmount').execute(
        { date: '2026-12-11', intakeId: 'intake-existing', amount: 800, time: '10:30' },
        {
          runId: 'run-r4-water',
          sessionId: 'sess-r4',
          nowIso: NOW_ISO,
          userInput: '改一下那次饮水记录',
          autoLowRiskWrites: true,
          currentToolCallId: 'call-water-ow',
        },
      );
      expect(unapprovedOverwrite.kind).toBe('needs_approval');
      if (unapprovedOverwrite.kind === 'needs_approval') {
        expect(unapprovedOverwrite.draft.expectedVersions).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ collection: 'waterRecords', entityId: 'water-2026-12-11', date: '2026-12-11' }),
          ]),
        );
      }

      const approvedOverwrite = await findTool('water.setAmount').execute(
        { date: '2026-12-11', intakeId: 'intake-existing', amount: 800, time: '10:30' },
        {
          runId: 'run-r4-water',
          sessionId: 'sess-r4',
          nowIso: NOW_ISO,
          userInput: '改一下那次饮水记录',
          autoLowRiskWrites: true,
          bypassHitlWithSnapshot: true,
          currentToolCallId: 'call-water-ow-ok',
        },
      );
      expect(approvedOverwrite.kind).toBe('ok');
      expect(liveDb.waterRecords?.[0]?.intakes).toHaveLength(1);
      expect(liveDb.waterRecords?.[0]?.amount).toBe(800);
      expect(liveDb.waterRecords?.[0]?.intakes?.[0]?.amount).toBe(800);
      if (approvedOverwrite.kind === 'ok') {
        expect(approvedOverwrite.undoToken).toBeTruthy();
        const undoRes = await executeAgentUndoToken(
          { undoToken: approvedOverwrite.undoToken! },
          { mutateDB, now: () => '2026-12-11T10:05:00.000Z' },
        );
        expect(undoRes.ok).toBe(true);
        expect(liveDb.waterRecords?.[0]?.amount).toBe(500);
        expect(liveDb.waterRecords?.[0]?.intakes?.[0]).toMatchObject({
          intakeId: 'intake-existing',
          amount: 500,
          time: '09:00',
        });
      }

      // 3. water.setAmount on a brand-new day removes the created DailyWater record cleanly on undo (no orphan)
      const newDayRes = await findTool('water.setAmount').execute(
        { date: '2026-12-12', amount: 300, time: '08:00' },
        {
          runId: 'run-r4-water',
          sessionId: 'sess-r4',
          nowIso: NOW_ISO,
          userInput: '明天早上喝水 300ml',
          autoLowRiskWrites: true,
          currentToolCallId: 'call-water-newday',
        },
      );
      expect(newDayRes.kind).toBe('ok');
      expect(liveDb.waterRecords?.some((w) => w.date === '2026-12-12')).toBe(true);
      if (newDayRes.kind === 'ok') {
        const undoNewDay = await executeAgentUndoToken(
          { undoToken: newDayRes.undoToken! },
          { mutateDB, now: () => '2026-12-11T10:06:00.000Z' },
        );
        expect(undoNewDay.ok).toBe(true);
        expect(liveDb.waterRecords?.some((w) => w.date === '2026-12-12' && !w.deletedAt)).toBe(false);
      }

      // 4. reflectionLetter.generate_or_save (auto-generate mode) enforces allowLocalRecordsRead & outboundPolicy='local-only'
      liveDb.settings = mergeSettings({ ai: { allowLocalRecordsRead: false } });
      const blockedNoRead = await findTool('reflectionLetter.generate_or_save').execute(
        { weekStart: '2026-12-07' },
        {
          runId: 'run-r4-letter',
          sessionId: 'sess-r4',
          nowIso: NOW_ISO,
          userInput: '生成本周回顾信',
          autoLowRiskWrites: true,
          bypassHitlWithSnapshot: true,
          currentToolCallId: 'call-letter-1',
        },
      );
      expect(blockedNoRead).toMatchObject({ kind: 'blocked', code: 'permission_denied' });

      liveDb.settings = mergeSettings({ ai: { allowLocalRecordsRead: true, outboundPolicy: 'local-only' } });
      const blockedLocalOnly = await findTool('reflectionLetter.generate_or_save').execute(
        { weekStart: '2026-12-07' },
        {
          runId: 'run-r4-letter',
          sessionId: 'sess-r4',
          nowIso: NOW_ISO,
          userInput: '生成本周回顾信',
          autoLowRiskWrites: true,
          bypassHitlWithSnapshot: true,
          currentToolCallId: 'call-letter-2',
        },
      );
      expect(blockedLocalOnly).toMatchObject({ kind: 'blocked', code: 'permission_denied' });

      // 5. semester.upsert promoting an existing semester captures demoted active semester as side_effect in expectedVersions
      //    and still blocks tampering the primary target to overwrite the demoted active semester
      liveDb.settings = mergeSettings({});
      const promotePending = await findTool('semester.upsert').execute(
        { semesterId: 'sem-other', name: '2027春季', startDate: '2027-02-20', totalWeeks: 16, isCurrent: true },
        {
          runId: 'run-r4-sem',
          sessionId: 'sess-r4',
          nowIso: NOW_ISO,
          userInput: '把2027春季设为当前学期',
          autoLowRiskWrites: false,
          currentToolCallId: 'call-sem-1',
        },
      );
      expect(promotePending.kind).toBe('needs_approval');
      if (promotePending.kind === 'needs_approval') {
        expect(promotePending.draft.expectedVersions).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ collection: 'semesters', entityId: 'sem-other' }),
            expect.objectContaining({ collection: 'semesters', entityId: 'sem-cur', role: 'side_effect' }),
          ]),
        );
        const swappedToDemoted = await findTool('semester.upsert').execute(
          { semesterId: 'sem-cur', name: '篡改原当前学期', startDate: '2026-09-07', totalWeeks: 16, isCurrent: true },
          {
            runId: 'run-r4-sem',
            sessionId: 'sess-r4',
            nowIso: NOW_ISO,
            userInput: '把2027春季设为当前学期',
            autoLowRiskWrites: false,
            currentToolCallId: 'call-sem-1',
            approvedToolCallIds: new Set(['call-sem-1']),
          },
        );
        expect(swappedToDemoted).toMatchObject({ kind: 'blocked', code: 'version_conflict' });
      }

      // 6. semester.upsert matched by name then modified on resume to drop versionRefs -> blocked as version_conflict,
      //    while side_effect-only drop (new semester unchecking isCurrent) still succeeds
      const nameMatchedPending = await findTool('semester.upsert').execute(
        { name: '2027春季', startDate: '2027-02-20', totalWeeks: 18, isCurrent: false },
        {
          runId: 'run-r4-sem-swap-empty',
          sessionId: 'sess-r4',
          nowIso: NOW_ISO,
          userInput: '修改2027春季周数',
          autoLowRiskWrites: false,
          currentToolCallId: 'call-sem-name-match',
        },
      );
      expect(nameMatchedPending.kind).toBe('needs_approval');
      if (nameMatchedPending.kind === 'needs_approval') {
        expect(nameMatchedPending.draft.expectedVersions).toEqual([
          expect.objectContaining({ collection: 'semesters', entityId: 'sem-other' }),
        ]);
        const droppedToCreatePath = await findTool('semester.upsert').execute(
          { name: '2027春季新版', startDate: '2028-09-01', totalWeeks: 18, isCurrent: false },
          {
            runId: 'run-r4-sem-swap-empty',
            sessionId: 'sess-r4',
            nowIso: NOW_ISO,
            userInput: '修改2027春季周数',
            autoLowRiskWrites: false,
            currentToolCallId: 'call-sem-name-match',
            approvedToolCallIds: new Set(['call-sem-name-match']),
          },
        );
        expect(droppedToCreatePath).toMatchObject({ kind: 'blocked', code: 'version_conflict' });
        expect(liveDb.semesters?.some((s) => s.name === '2027春季新版')).toBe(false);
      }

      const createCurrentPending = await findTool('semester.upsert').execute(
        { name: '2028春季', startDate: '2028-02-20', totalWeeks: 16, isCurrent: true },
        {
          runId: 'run-r4-sem-sideeffect-drop',
          sessionId: 'sess-r4',
          nowIso: NOW_ISO,
          userInput: '新建2028春季并设为当前学期',
          autoLowRiskWrites: false,
          currentToolCallId: 'call-sem-sideeffect-drop',
        },
      );
      expect(createCurrentPending.kind).toBe('needs_approval');
      if (createCurrentPending.kind === 'needs_approval') {
        expect(createCurrentPending.draft.expectedVersions).toEqual([
          expect.objectContaining({ collection: 'semesters', entityId: 'sem-cur', role: 'side_effect' }),
        ]);
        const uncheckedCurrentOnResume = await findTool('semester.upsert').execute(
          { name: '2028春季', startDate: '2028-02-20', totalWeeks: 16, isCurrent: false },
          {
            runId: 'run-r4-sem-sideeffect-drop',
            sessionId: 'sess-r4',
            nowIso: NOW_ISO,
            userInput: '新建2028春季并设为当前学期',
            autoLowRiskWrites: false,
            currentToolCallId: 'call-sem-sideeffect-drop',
            approvedToolCallIds: new Set(['call-sem-sideeffect-drop']),
          },
        );
        expect(uncheckedCurrentOnResume.kind).toBe('ok');
        expect(liveDb.semesters?.some((s) => s.name === '2028春季' && s.isCurrent === false)).toBe(true);
      }
    });

    it('R2-AI-07: distinguishes corrupt recurringRule.until (blocking completed occurrences too) from valid exceeded until', async () => {
      const liveDb = createSeedSnapshot();
      liveDb.tasks.push(
        {
          id: 'task-rec-corrupt',
          title: '损坏截止周期',
          status: 'todo',
          dateMode: 'recurring',
          startDate: '2026-12-10',
          recurringRule: { frequency: 'daily', interval: 1, until: '2026-02-30' },
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'task-rec-valid-until',
          title: '合法截止周期',
          status: 'todo',
          dateMode: 'recurring',
          startDate: '2026-12-10',
          recurringRule: { frequency: 'daily', interval: 1, until: '2026-12-15' },
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      );
      liveDb.taskOccurrences = [
        ...(liveDb.taskOccurrences ?? []),
        {
          id: 'task-rec-corrupt:2026-12-12',
          taskId: 'task-rec-corrupt',
          occurrenceDate: '2026-12-12',
          statusOverride: 'completed',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ];

      const tools = createWriteTools({
        getSnapshot: () => structuredClone(liveDb),
        mutateDB: async (mutator) => {
          const draft = structuredClone(liveDb);
          const { changedKeys, result } = mutator(draft);
          if (changedKeys.length > 0) Object.assign(liveDb, draft);
          return result;
        },
        now: () => NOW_ISO,
      });
      const findTool = (name: string) => {
        const found = tools.find((t) => t.definition.name === name);
        if (!found) throw new Error(`Missing tool ${name}`);
        return found;
      };
      const bypassCtx = createCtx({ bypassHitlWithSnapshot: true });
      const expectedCorruptMsg = '周期任务「损坏截止周期」的重复截止日期格式损坏，请先修复';

      // Completed occurrence is still blocked when recurringRule.until is corrupt across all 3 tools
      const corruptReschedule = await findTool('tasks.batch_reschedule').execute(
        { items: [{ taskId: 'task-rec-corrupt:2026-12-12', planDate: '2026-12-13' }] },
        bypassCtx,
      );
      expect(corruptReschedule).toEqual({
        kind: 'blocked',
        code: 'invalid_args',
        message: expectedCorruptMsg,
        recoverable: true,
      });

      const corruptUpdate = await findTool('tasks.batch_update').execute(
        { items: [{ taskId: 'task-rec-corrupt:2026-12-12', changes: { planDate: '2026-12-13' } }] },
        bypassCtx,
      );
      expect(corruptUpdate).toEqual({
        kind: 'blocked',
        code: 'invalid_args',
        message: expectedCorruptMsg,
        recoverable: true,
      });

      const corruptUpsert = await findTool('taskOccurrence.upsert').execute(
        { taskId: 'task-rec-corrupt', date: '2026-12-12', status: 'completed' },
        bypassCtx,
      );
      expect(corruptUpsert).toEqual({
        kind: 'blocked',
        code: 'invalid_args',
        message: expectedCorruptMsg,
        recoverable: true,
      });

      // Valid exceeded until preserves original messages
      const exceededReschedule = await findTool('tasks.batch_reschedule').execute(
        { items: [{ taskId: 'task-rec-valid-until:2026-12-12', planDate: '2026-12-20' }] },
        bypassCtx,
      );
      expect(exceededReschedule).toEqual({
        kind: 'blocked',
        code: 'invalid_args',
        message: '周期任务「合法截止周期」的重复截止日期为 2026-12-15，未完成单日实例不能改期到 2026-12-20',
        recoverable: true,
      });

      const exceededUpdate = await findTool('tasks.batch_update').execute(
        { items: [{ taskId: 'task-rec-valid-until:2026-12-12', changes: { planDate: '2026-12-20' } }] },
        bypassCtx,
      );
      expect(exceededUpdate).toEqual({
        kind: 'blocked',
        code: 'invalid_args',
        message: '周期任务「合法截止周期」的重复截止日期为 2026-12-15，未完成单日实例不能放到 2026-12-20',
        recoverable: true,
      });

      const exceededUpsert = await findTool('taskOccurrence.upsert').execute(
        { taskId: 'task-rec-valid-until', date: '2026-12-12', effectiveDate: '2026-12-20', status: 'todo' },
        bypassCtx,
      );
      expect(exceededUpsert).toEqual({
        kind: 'blocked',
        code: 'invalid_args',
        message: '周期任务「合法截止周期」的重复截止日期为 2026-12-15，未完成单日实例不能放到 2026-12-20',
        recoverable: true,
      });
    });
  });
});
