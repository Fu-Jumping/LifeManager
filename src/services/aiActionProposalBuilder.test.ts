import { describe, expect, it } from 'vitest';
import {
  AI_CHAT_FIXTURE_ACTIVE_DATE,
  AI_CHAT_FIXTURE_NOW,
  AI_CHAT_FIXTURE_TOMORROW,
  createAIChatTaskFixtures,
} from '../shared/ai/chatScenarioFixtures';
import { buildAIActionProposalsFromUserText, buildTaskUpdateProposalFromCandidate, applyRelativeDateShiftToTaskUpdateCandidates, resolveUniqueTaskUpdateTarget } from './aiActionProposalBuilder';
import type { DailyWater, DietRecord, FocusLog, Habit, SleepRecord, Task } from '../types';

const BASE_INPUT = {
  sessionId: 'session-1',
  messageId: 'message-1',
  activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
  nowIso: AI_CHAT_FIXTURE_NOW,
};

const createId = (() => {
  let index = 0;
  return () => {
    index += 1;
    return `proposal-${index}`;
  };
})();

const build = (input: {
  text: string;
  tasks?: Task[];
  journals?: Record<string, { date: string; lifeLog: string; showInLibrary?: boolean; updatedAt: string }>;
  weeklyReviews?: Array<{ id: string; startDate: string; endDate: string; content: string; createdAt: string; updatedAt: string; deletedAt: string | null }>;
  sleepRecords?: SleepRecord[];
  dietRecords?: DietRecord[];
  waterRecords?: DailyWater[];
  habits?: Habit[];
  focusLogs?: FocusLog[];
  courses?: Array<{ id: string; name: string; color: string; schedule: unknown[]; semesterId: string; createdAt: string; updatedAt: string; deletedAt: string | null }>;
}) => buildAIActionProposalsFromUserText({
  ...BASE_INPUT,
  tasks: input.tasks ?? [createAIChatTaskFixtures().uniqueExportTask],
  journals: input.journals,
  weeklyReviews: input.weeklyReviews,
  sleepRecords: input.sleepRecords,
  dietRecords: input.dietRecords,
  waterRecords: input.waterRecords,
  habits: input.habits,
  focusLogs: input.focusLogs,
  courses: input.courses,
  text: input.text,
  createId,
});

const createSleepFixture = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: 'sleep-1',
  date: AI_CHAT_FIXTURE_ACTIVE_DATE,
  bedTime: '23:00',
  wakeTime: '07:00',
  duration: 480,
  quality: 3,
  tags: [],
  createdAt: AI_CHAT_FIXTURE_NOW,
  updatedAt: AI_CHAT_FIXTURE_NOW,
  deletedAt: null,
  ...overrides,
});

const createDietFixture = (overrides: Partial<DietRecord> = {}): DietRecord => ({
  id: 'diet-1',
  date: AI_CHAT_FIXTURE_ACTIVE_DATE,
  time: '12:00',
  type: 'lunch',
  name: '鸡胸肉沙拉',
  tags: [],
  createdAt: AI_CHAT_FIXTURE_NOW,
  updatedAt: AI_CHAT_FIXTURE_NOW,
  deletedAt: null,
  ...overrides,
});

const createWaterFixture = (
  intakeCount = 1,
  overrides: Partial<DailyWater> = {},
): DailyWater => ({
  id: 'water-1',
  date: AI_CHAT_FIXTURE_ACTIVE_DATE,
  amount: intakeCount * 300,
  goal: 2000,
  goalUpdatedAt: AI_CHAT_FIXTURE_NOW,
  intakes: Array.from({ length: intakeCount }, (_, index) => ({
    intakeId: `intake-${index + 1}`,
    time: '09:00',
    amount: 300,
    createdAt: AI_CHAT_FIXTURE_NOW,
    updatedAt: AI_CHAT_FIXTURE_NOW,
    deletedAt: null,
  })),
  createdAt: AI_CHAT_FIXTURE_NOW,
  updatedAt: AI_CHAT_FIXTURE_NOW,
  deletedAt: null,
  ...overrides,
});

const createHabitFixture = (overrides: Partial<Habit> = {}): Habit => ({
  id: 'habit-1',
  title: '睡前复盘',
  type: 'count',
  goal: 1,
  unit: '次',
  frequency: { type: 'daily' },
  archived: false,
  createdAt: AI_CHAT_FIXTURE_NOW,
  updatedAt: AI_CHAT_FIXTURE_NOW,
  deletedAt: null,
  ...overrides,
});

const createFocusLogFixture = (overrides: Partial<FocusLog> = {}): FocusLog => ({
  id: 'focus-log-1',
  date: AI_CHAT_FIXTURE_ACTIVE_DATE,
  startTime: '09:00',
  endTime: '10:00',
  duration: 60,
  tag: '专注计时',
  sessionId: 'focus-session-1',
  createdAt: AI_CHAT_FIXTURE_NOW,
  updatedAt: AI_CHAT_FIXTURE_NOW,
  deletedAt: null,
  ...overrides,
});

describe('buildAIActionProposalsFromUserText', () => {
  it('creates a task.markStatus proposal when a completed task target is unique', () => {
    const [proposal] = build({ text: '完成统计页导出' });

    expect(proposal).toMatchObject({
      toolName: 'task.markStatus',
      title: '标记任务完成',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        taskId: 'task-export-1',
        status: 'completed',
      },
      preview: {
        targetLabel: '统计页导出',
        fieldChanges: [
          {
            field: 'status',
            label: '状态',
            before: 'todo',
            after: 'completed',
          },
        ],
      },
    });
    expect(proposal?.targetRefs).toEqual([
      expect.objectContaining({
        sourceType: 'task',
        sourceId: 'task-export-1',
        label: '统计页导出',
      }),
    ]);
  });

  it('creates a task.updateFields proposal with a planDate change', () => {
    const [proposal] = build({ text: '把统计页导出从今天改到明天' });

    expect(proposal).toMatchObject({
      toolName: 'task.updateFields',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        taskId: 'task-export-1',
        changes: {
          planDate: AI_CHAT_FIXTURE_TOMORROW,
        },
      },
      preview: {
        targetLabel: '统计页导出',
        fieldChanges: [
          {
            field: 'planDate',
            label: '计划日期',
            before: AI_CHAT_FIXTURE_ACTIVE_DATE,
            after: AI_CHAT_FIXTURE_TOMORROW,
          },
        ],
      },
    });
  });

  it('resolves weekday phrases like 改到周五 to the nearest matching date', () => {
    const [proposal] = build({ text: '把统计页导出改到周五' });

    // 2026-05-24 是周日；最近的周五是 2026-05-29。
    expect(proposal).toMatchObject({
      toolName: 'task.updateFields',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        taskId: 'task-export-1',
        changes: {
          planDate: '2026-05-29',
        },
      },
    });
  });

  it('creates a confirm proposal with multiple refs when the task target is ambiguous', () => {
    const { ambiguousExportTasks } = createAIChatTaskFixtures();
    const [proposal] = build({
      text: '把统计导出改到明天',
      tasks: ambiguousExportTasks,
    });

    expect(proposal).toMatchObject({
      toolName: 'task.updateFields',
      riskLevel: 'low',
      executionMode: 'confirm',
      arguments: {
        targetHint: '统计导出',
        changes: {
          planDate: AI_CHAT_FIXTURE_TOMORROW,
        },
      },
    });
    expect(proposal?.targetRefs.map((ref) => ref.sourceId)).toEqual(
      expect.arrayContaining([
        'task-export-ambiguous-1',
        'task-export-ambiguous-2',
      ]),
    );
    expect(proposal?.targetRefs).toHaveLength(2);
  });

  it('creates a journal.appendDailySummary proposal', () => {
    const [proposal] = build({ text: '把今天复盘写得更细追加到今日总结' });

    expect(proposal).toMatchObject({
      toolName: 'journal.appendDailySummary',
      executionMode: 'auto',
      arguments: {
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        appendText: '今天复盘写得更细',
      },
      preview: {
        targetLabel: `今日总结 ${AI_CHAT_FIXTURE_ACTIVE_DATE}`,
      },
    });
  });

  it('creates a weeklyReview.append proposal', () => {
    const [proposal] = build({ text: '把启动成本偏高追加到周回顾' });

    expect(proposal).toMatchObject({
      toolName: 'weeklyReview.append',
      executionMode: 'auto',
      arguments: {
        weekStartDate: '2026-05-18',
        appendText: '启动成本偏高',
      },
      preview: {
        targetLabel: '周回顾 2026-05-18',
      },
    });
  });

  it('creates a blocked proposal for unsupported delete requests', () => {
    const [proposal] = build({ text: '删除所有完成任务' });

    expect(proposal).toMatchObject({
      toolName: 'blocked.delete',
      riskLevel: 'blocked',
      executionMode: 'blocked',
      status: 'blocked',
    });
  });

  it('creates a task.create proposal for explicit create requests', () => {
    const [proposal] = build({ text: '新建任务：写周报' });

    expect(proposal).toMatchObject({
      toolName: 'task.create',
      title: '新建任务',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        title: '写周报',
      },
      preview: {
        fieldChanges: [
          {
            field: 'title',
            label: '任务标题',
            before: null,
            after: '写周报',
          },
          {
            field: 'planDate',
            label: '计划日期',
            before: null,
            after: AI_CHAT_FIXTURE_ACTIVE_DATE,
          },
        ],
      },
    });
  });

  it('creates a task.softDelete proposal with high risk for a unique delete target', () => {
    const [proposal] = build({ text: '把统计页导出删了' });

    expect(proposal).toMatchObject({
      toolName: 'task.softDelete',
      title: '删除任务',
      riskLevel: 'high',
      executionMode: 'confirm',
      status: 'pending',
      arguments: {
        taskId: 'task-export-1',
      },
      preview: {
        targetLabel: '统计页导出',
        fieldChanges: [
          {
            field: 'deletedAt',
            label: '状态',
            before: '正常',
            after: '回收站',
          },
        ],
      },
    });
  });

  it('keeps recycle-bin phrasing on the soft-delete path', () => {
    const [proposal] = build({ text: '把统计页导出移到回收站' });

    expect(proposal).toMatchObject({
      toolName: 'task.softDelete',
      riskLevel: 'high',
      executionMode: 'confirm',
    });
  });

  it('falls back to a blocked proposal when a delete target cannot be resolved', () => {
    const [proposal] = build({ text: '把不存在的任务删了' });

    expect(proposal).toMatchObject({
      toolName: 'blocked.delete',
      riskLevel: 'blocked',
      executionMode: 'blocked',
    });
  });

  it('creates a sleep.upsert proposal for explicit sleep time ranges', () => {
    const [proposal] = build({ text: '记录睡眠：23:30-07:00' });

    expect(proposal).toMatchObject({
      toolName: 'sleep.upsert',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        bedtime: '23:30',
        wakeTime: '07:00',
      },
    });
  });

  it('creates a sleep.softDelete proposal when the dated sleep record exists', () => {
    const yesterday = '2026-05-23';
    const [proposal] = build({
      text: '把昨天的睡眠记录删了',
      sleepRecords: [createSleepFixture({ date: yesterday })],
    });

    expect(proposal).toMatchObject({
      toolName: 'sleep.softDelete',
      riskLevel: 'high',
      executionMode: 'confirm',
      status: 'pending',
      arguments: {
        recordId: 'sleep-1',
        date: yesterday,
      },
    });
  });

  it('does not propose a sleep delete when no record exists for that date', () => {
    const proposals = build({
      text: '把昨天的睡眠记录删了',
      sleepRecords: [],
    });

    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      toolName: 'blocked.delete',
      executionMode: 'blocked',
    });
  });

  it('creates a diet.create proposal with meal type mapping', () => {
    const [proposal] = build({ text: '记录饮食：午餐 鸡肉沙拉' });

    expect(proposal).toMatchObject({
      toolName: 'diet.create',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        mealType: 'lunch',
        name: '鸡肉沙拉',
      },
    });
  });

  it('creates a diet.softDelete proposal only when the dated diet record is unique', () => {
    const [unique] = build({
      text: '把今天的饮食记录删了',
      dietRecords: [createDietFixture()],
    });
    expect(unique).toMatchObject({
      toolName: 'diet.softDelete',
      riskLevel: 'high',
      executionMode: 'confirm',
      arguments: {
        recordId: 'diet-1',
      },
    });

    const [ambiguous] = build({
      text: '把今天的饮食记录删了',
      dietRecords: [
        createDietFixture(),
        createDietFixture({ id: 'diet-2', time: '18:30', name: '清蒸鱼' }),
      ],
    });
    expect(ambiguous).toMatchObject({
      toolName: 'blocked.delete',
      executionMode: 'blocked',
    });
  });

  it('creates a water.setAmount proposal for explicit amounts', () => {
    const [recorded] = build({ text: '记录饮水 300ml' });
    expect(recorded).toMatchObject({
      toolName: 'water.setAmount',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        amount: 300,
      },
    });

    const [drank] = build({ text: '喝了500ml水' });
    expect(drank).toMatchObject({
      toolName: 'water.setAmount',
      arguments: {
        amount: 500,
      },
    });
  });

  it('creates a water.softDeleteIntake proposal when the day has a single intake', () => {
    const [proposal] = build({
      text: '把今天的饮水记录删了',
      waterRecords: [createWaterFixture(1)],
    });

    expect(proposal).toMatchObject({
      toolName: 'water.softDeleteIntake',
      riskLevel: 'high',
      executionMode: 'confirm',
      arguments: {
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        intakeId: 'intake-1',
      },
    });

    const [multiple] = build({
      text: '把今天的饮水记录删了',
      waterRecords: [createWaterFixture(2)],
    });
    expect(multiple).toMatchObject({
      toolName: 'blocked.delete',
      executionMode: 'blocked',
    });
  });

  it('creates a habit.create proposal with a daily default frequency', () => {
    const [proposal] = build({ text: '新建习惯：每天读书' });

    expect(proposal).toMatchObject({
      toolName: 'habit.create',
      riskLevel: 'low',
      arguments: {
        title: '读书',
      },
    });
  });

  it('creates a habit.checkIn proposal when the habit title resolves uniquely', () => {
    const [proposal] = build({
      text: '打卡：睡前复盘',
      habits: [createHabitFixture()],
    });

    expect(proposal).toMatchObject({
      toolName: 'habit.checkIn',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        habitId: 'habit-1',
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        value: 1,
      },
    });
  });

  it('creates a habit.archive proposal with high risk', () => {
    const [proposal] = build({
      text: '把睡前复盘习惯停用',
      habits: [createHabitFixture()],
    });

    expect(proposal).toMatchObject({
      toolName: 'habit.archive',
      riskLevel: 'high',
      executionMode: 'confirm',
      arguments: {
        habitId: 'habit-1',
      },
    });
  });

  it('creates a focusLog.create proposal for explicit focus ranges', () => {
    const [proposal] = build({ text: '补记专注 昨天 14:00到15:30 写周报' });

    expect(proposal).toMatchObject({
      toolName: 'focusLog.create',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        date: '2026-05-23',
        startTime: '14:00',
        endTime: '15:30',
        tag: '写周报',
      },
    });
  });

  it('creates a focusLog.delete proposal when the day has a single focus log', () => {
    const [proposal] = build({
      text: '把今天的专注记录删了',
      focusLogs: [createFocusLogFixture()],
    });

    expect(proposal).toMatchObject({
      toolName: 'focusLog.delete',
      riskLevel: 'high',
      executionMode: 'confirm',
      arguments: {
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        recordId: 'focus-log-1',
      },
    });

    const [multiple] = build({
      text: '把今天的专注记录删了',
      focusLogs: [
        createFocusLogFixture(),
        createFocusLogFixture({ id: 'focus-log-2', startTime: '11:00', endTime: '11:30' }),
      ],
    });
    expect(multiple).toMatchObject({
      toolName: 'blocked.delete',
      executionMode: 'blocked',
    });
  });

  it('creates a journal.replaceDay proposal with the previous content as before value', () => {
    const [proposal] = build({
      text: '把今天的今日总结替换为 全新的一天记录',
      journals: {
        [AI_CHAT_FIXTURE_ACTIVE_DATE]: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
          lifeLog: '旧内容',
          showInLibrary: true,
          updatedAt: AI_CHAT_FIXTURE_NOW,
        },
      },
    });

    expect(proposal).toMatchObject({
      toolName: 'journal.replaceDay',
      riskLevel: 'high',
      executionMode: 'confirm',
      arguments: {
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        content: '全新的一天记录',
      },
      preview: {
        fieldChanges: [
          {
            field: 'lifeLog',
            label: '总结正文',
            before: '旧内容',
            after: '全新的一天记录',
          },
        ],
      },
    });
  });

  it('creates a weeklyReview.replace proposal for the current week', () => {
    const [proposal] = build({
      text: '把本周周回顾替换为 本周聚焦在收尾',
      weeklyReviews: [],
    });

    expect(proposal).toMatchObject({
      toolName: 'weeklyReview.replace',
      riskLevel: 'high',
      executionMode: 'confirm',
      arguments: {
        content: '本周聚焦在收尾',
      },
    });
  });

  it('creates a weeklyReview.softDelete proposal when the current week review exists', () => {
    const [proposal] = build({
      text: '把本周的周回顾删了',
      weeklyReviews: [{
        id: 'weekly-review-1',
        startDate: '2026-05-18',
        endDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
        content: '旧周回顾',
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      }],
    });

    expect(proposal).toMatchObject({
      toolName: 'weeklyReview.softDelete',
      riskLevel: 'high',
      executionMode: 'confirm',
      arguments: {
        recordId: 'weekly-review-1',
      },
    });
  });

  it('creates a countdown.upsert proposal with the target date', () => {
    const [proposal] = build({ text: '新建倒计时：考研 2026-12-20' });

    expect(proposal).toMatchObject({
      toolName: 'countdown.upsert',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        title: '考研',
        targetDate: '2026-12-20',
      },
    });
  });

  it('creates a semester.upsert proposal with high risk', () => {
    const [proposal] = build({ text: '新建学期：2026春季学期 2026-02-23 18周' });

    expect(proposal).toMatchObject({
      toolName: 'semester.upsert',
      riskLevel: 'high',
      executionMode: 'confirm',
      arguments: {
        name: '2026春季学期',
        startDate: '2026-02-23',
        totalWeeks: 18,
      },
    });
  });

  it('creates a course.upsert proposal with parsed schedule slot (H4: 显式课表升高风险确认)', () => {
    const [proposal] = build({ text: '新建课程：高等数学 周一 08:00-09:40 教三401' });

    expect(proposal).toMatchObject({
      toolName: 'course.upsert',
      // H4（2026-10-28）：schedule 显式提供是数组整体替换形状，按覆写语义升为
      // 高风险确认；此前硬编码 low 落 auto，模型漏字段时执行层宽容默认会静默重置课表。
      riskLevel: 'high',
      executionMode: 'confirm',
      arguments: {
        name: '高等数学',
        schedule: [
          { dayOfWeek: 1, startTime: '08:00', endTime: '09:40' },
        ],
        location: '教三401',
      },
    });
    expect(proposal.preview?.fieldChanges).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'schedule',
        label: '上课时间',
        before: null,
        after: '周一 08:00-09:40',
      }),
    ]));
  });

  it('H4: 更新既有课程时提案展示新旧课表完整对比', () => {
    const existingCourse = {
      id: 'course-1',
      name: '高等数学',
      color: '#10B981',
      schedule: [
        { id: 'slot-1', dayOfWeek: 2, startTime: '10:00', endTime: '11:40' },
        { id: 'slot-2', dayOfWeek: 4, startTime: '14:00', endTime: '15:40' },
      ],
      semesterId: 'semester-current',
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    };
    const [proposal] = build({
      text: '把周二的高等数学课调到周五同一时间',
      courses: [existingCourse],
    });

    expect(proposal).toMatchObject({
      toolName: 'course.upsert',
      riskLevel: 'high',
      executionMode: 'confirm',
    });
    expect(proposal.preview?.fieldChanges).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'schedule',
        label: '上课时间',
        before: '周二 10:00-11:40；周四 14:00-15:40',
        // 周二槽位调到周五（时间保留），未提及的周四槽位原样保留。
        after: '周五 10:00-11:40；周四 14:00-15:40',
      }),
    ]));
  });

  it('creates a course.softDelete proposal when the course name matches uniquely', () => {
    const courseFixture = {
      id: 'course-1',
      name: '高等数学',
      color: '#10B981',
      schedule: [],
      semesterId: 'default',
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    };
    const [proposal] = build({
      text: '把课程 高等数学 删了',
      courses: [courseFixture],
    });

    expect(proposal).toMatchObject({
      toolName: 'course.softDelete',
      riskLevel: 'high',
      executionMode: 'confirm',
      arguments: {
        courseId: 'course-1',
      },
    });
  });

  it('creates a progress.log proposal for a unique progress task', () => {
    const { uniqueExportTask } = createAIChatTaskFixtures();
    const [proposal] = build({
      text: '记录进度：统计页导出 +2',
      tasks: [{
        ...uniqueExportTask,
        progressConfig: {
          type: 'count' as const,
          unit: '次' as const,
          total: 10,
          currentCount: 3,
        },
      }],
    });

    expect(proposal).toMatchObject({
      toolName: 'progress.log',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        value: 2,
        mode: 'delta',
      },
      preview: {
        fieldChanges: [
          {
            field: 'currentCount',
            before: '3',
            after: '5',
          },
        ],
      },
    });
  });
});

describe('P2-3 action intents: colloquial completion, next-week words, target threshold, course reschedule, plan guard', () => {
  const ACTIVE = '2026-10-12';
  const ISO = '2026-10-12T10:00:00.000Z';

  const createEvalTask = (overrides: Partial<Task> & { id: string; title: string }): Task => ({
    status: 'todo',
    planDate: ACTIVE,
    dateMode: 'single',
    startDate: ACTIVE,
    quadrant: 'q2',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
    deletedAt: null,
    ...overrides,
  });

  const evalTasks = [
    createEvalTask({ id: 't04', title: '英语听力练习', scene: 'study' }),
    createEvalTask({ id: 't10', title: '班会', planDate: '2026-10-13' }),
    createEvalTask({ id: 't05', title: '高数作业', scene: 'study' }),
    createEvalTask({ id: 't06', title: '数据库作业', scene: 'study' }),
    createEvalTask({ id: 't08', title: '统计页数据导出' }),
    createEvalTask({ id: 't09', title: '统计数据备份导出' }),
  ];

  const evalCourses = [{
    id: 'c1',
    name: '数据库',
    color: '#3b82f6',
    schedule: [{ id: 'cs1', dayOfWeek: 3, startTime: '08:00', endTime: '09:35', weekType: 'all', startWeek: 1, endWeek: 16 }],
    semesterId: 'sem1',
    createdAt: '2026-09-07T00:00:00.000Z',
    updatedAt: '2026-09-07T00:00:00.000Z',
    deletedAt: null,
  }];

  const evalHabits = [{
    id: 'h3',
    title: '背单词',
    type: 'count' as const,
    goal: 50,
    unit: '个',
    frequency: { type: 'daily' as const },
    timeOfDay: 'any' as const,
    icon: 'Book',
    color: '#3b82f6',
    archived: false,
    createdAt: ISO,
    updatedAt: ISO,
    deletedAt: null,
  }];

  const run = (text: string) => buildAIActionProposalsFromUserText({
    sessionId: 'session-1',
    messageId: 'message-1',
    activeDate: ACTIVE,
    nowIso: ISO,
    tasks: evalTasks,
    courses: evalCourses,
    habits: evalHabits,
    text,
    createId,
  });

  it('A05: treats colloquial completion as a mark-status proposal on the unique target', () => {
    const proposals = run('统计页导出这件事我搞完了');

    expect(proposals).toHaveLength(1);
    expect(proposals[0].toolName).toBe('task.markStatus');
    expect(proposals[0].preview.targetLabel).toBe('统计页数据导出');
    expect(proposals[0].arguments).toMatchObject({ taskId: 't08', status: 'completed' });
  });

  // 2026-11-10 说法覆盖面 G1（E06/E07/E08）：完成词族扩「刷完了/收工了/拿下了」等；
  // 「黄了」是告吹不是完成，不得产出完成提案。
  it('G1: recognizes expanded colloquial completion verbs (刷完了/收工了/拿下了)', () => {
    const brushed = run('统计页数据导出刷完了');
    expect(brushed).toHaveLength(1);
    expect(brushed[0].arguments).toMatchObject({ taskId: 't08', status: 'completed' });

    const wrapped = run('统计页数据导出收工了');
    expect(wrapped).toHaveLength(1);
    expect(wrapped[0].arguments).toMatchObject({ taskId: 't08', status: 'completed' });

    const nailed = run('统计页数据导出拿下了');
    expect(nailed).toHaveLength(1);
    expect(nailed[0].arguments).toMatchObject({ taskId: 't08', status: 'completed' });
  });

  it('G1: collapse verbs (黄了/吹了) never produce completed proposals', () => {
    expect(run('统计页数据导出黄了')).toEqual([]);
    expect(run('统计页数据导出吹了')).toEqual([]);
  });

  it('A06: keeps a multi-target next-week move as a confirm-by-hint proposal', () => {
    const proposals = run('把作业改到下周');

    expect(proposals).toHaveLength(1);
    expect(proposals[0].toolName).toBe('task.updateFields');
    expect(proposals[0].arguments).toMatchObject({
      targetHint: '作业',
      changes: { planDate: '2026-10-19' },
    });
  });

  it('A09: refuses an update proposal when no task relates to the target', () => {
    const proposals = run('把日语课改到周五');

    expect(proposals).toEqual([]);
  });

  it('A14: builds a course reschedule proposal that keeps the original time', () => {
    const proposals = run('把周三的数据库课调到周四同一时间');

    expect(proposals).toHaveLength(1);
    expect(proposals[0].toolName).toBe('course.upsert');
    expect(proposals[0].summary).toContain('周四');
    expect(proposals[0].summary).toContain('数据库');
    expect(proposals[0].arguments).toMatchObject({
      courseId: 'c1',
      schedule: [
        { dayOfWeek: 4, startTime: '08:00', endTime: '09:35' },
      ],
    });
  });

  it('R21: a plan-creation sentence with a check-in remark does not trigger check-in', () => {
    const proposals = run('从明天开始每天背单词20分钟，记得打卡');

    expect(proposals).toEqual([]);
  });

  it('A01/A03 guard: precise hints still produce unique move proposals', () => {
    const a01 = run('把统计页导出从今天改到明天');
    expect(a01).toHaveLength(1);
    expect(a01[0].arguments).toMatchObject({ changes: { planDate: '2026-10-13' } });

    const a03 = run('把英语听力从周五改到周六');
    expect(a03).toHaveLength(1);
    expect(a03[0].arguments).toMatchObject({ changes: { planDate: '2026-10-17' } });
  });

  it('A02 guard: an ambiguous export hint stays a confirm-by-hint proposal', () => {
    const proposals = run('把统计导出改到明天');

    expect(proposals).toHaveLength(1);
    expect(proposals[0].arguments).toMatchObject({ targetHint: '统计导出' });
    expect((proposals[0].arguments as Record<string, unknown>).taskId).toBeUndefined();
  });
});

describe('buildTaskUpdateProposalFromCandidate (capture upgrade)', () => {
  const ACTIVE = '2026-10-12';
  const task = (overrides: Partial<Task> & { id: string; title: string }): Task => ({
    status: 'todo',
    planDate: ACTIVE,
    dateMode: 'single',
    startDate: ACTIVE,
    quadrant: 'q2',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
    deletedAt: null,
    ...overrides,
  });

  const baseInput = {
    sessionId: 'session-1',
    messageId: 'message-1',
    nowIso: '2026-10-12T10:00:00.000Z',
    createId: () => 'update-proposal-1',
  };

  it('builds a task.updateFields proposal with only the explicit changes', () => {
    const proposal = buildTaskUpdateProposalFromCandidate({
      ...baseInput,
      candidate: { targetHint: '班会', startTime: '14:00' },
      tasks: [task({ id: 't10', title: '班会', planDate: '2026-10-13' })],
    });

    expect(proposal).not.toBeNull();
    expect(proposal?.toolName).toBe('task.updateFields');
    expect(proposal?.arguments).toMatchObject({
      taskId: 't10',
      changes: { startTime: '14:00' },
    });
    expect(proposal?.preview.fieldChanges[0]).toMatchObject({
      field: 'startTime',
      label: '开始时间',
      before: null,
      after: '14:00',
    });
  });

  it('returns null for ambiguous or unrelated targets', () => {
    const tasks = [
      task({ id: 't05', title: '高数作业' }),
      task({ id: 't06', title: '数据库作业' }),
    ];

    expect(buildTaskUpdateProposalFromCandidate({
      ...baseInput,
      candidate: { targetHint: '作业', planDate: '2026-10-19' },
      tasks,
    })).toBeNull();

    expect(buildTaskUpdateProposalFromCandidate({
      ...baseInput,
      candidate: { targetHint: '日语课', planDate: '2026-10-16' },
      tasks,
    })).toBeNull();
  });
});

// JT09（内容分拣专项）：目标错认防线——「开题报告改完了」只与种子任务「实验
// 报告」共享通用词眼「报告」，不得升级为对实验报告的自动更新；真实同名任务
// 的完成更新不受影响。升级候选保留在载荷里由用户人工确认。
describe('buildTaskUpdateProposalFromCandidate 通用词眼目标错认防线 (JT09)', () => {
  const ACTIVE = '2026-10-12';
  const task = (overrides: Partial<Task> & { id: string; title: string }): Task => ({
    status: 'todo',
    planDate: ACTIVE,
    dateMode: 'single',
    startDate: ACTIVE,
    quadrant: 'q2',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
    deletedAt: null,
    ...overrides,
  });

  const baseInput = {
    sessionId: 'session-1',
    messageId: 'message-1',
    nowIso: '2026-10-12T10:00:00.000Z',
    createId: () => 'update-proposal-jt09',
  };

  it('开题报告的完成陈述不再升级为对实验报告的更新提案', () => {
    const tasks = [task({ id: 't07', title: '实验报告', planDate: '2026-10-15', scene: 'study' })];

    expect(buildTaskUpdateProposalFromCandidate({
      ...baseInput,
      candidate: { targetHint: '开题报告', planDate: ACTIVE, status: 'completed' },
      tasks,
    })).toBeNull();

    expect(resolveUniqueTaskUpdateTarget('开题报告', tasks)).toBeNull();
  });

  it('实验报告本人的完成更新仍正常生成提案', () => {
    const tasks = [task({ id: 't07', title: '实验报告', planDate: '2026-10-15', scene: 'study' })];

    const proposal = buildTaskUpdateProposalFromCandidate({
      ...baseInput,
      candidate: { targetHint: '实验报告', planDate: '2026-10-11', status: 'completed' },
      tasks,
    });

    expect(proposal).not.toBeNull();
    expect(proposal?.arguments).toMatchObject({
      taskId: 't07',
      changes: { planDate: '2026-10-11', status: 'completed' },
    });
    expect(resolveUniqueTaskUpdateTarget('实验报告', tasks)?.id).toBe('t07');
  });

  it('纯通用词眼唯一命中同样不指认；多目标歧义通道保留（A06）', () => {
    const both = [
      task({ id: 't05', title: '高数作业' }),
      task({ id: 't06', title: '数据库作业' }),
    ];

    // 唯一通用命中：与开题报告同款形状，绝不指认。
    expect(resolveUniqueTaskUpdateTarget('报告', [task({ id: 't07', title: '实验报告' })])).toBeNull();

    // 多目标歧义：确认类提案通道仍在（confirm-by-hint，由用户挑选目标）。
    const proposals = buildAIActionProposalsFromUserText({
      sessionId: baseInput.sessionId,
      messageId: baseInput.messageId,
      activeDate: ACTIVE,
      nowIso: baseInput.nowIso,
      createId: baseInput.createId,
      tasks: both,
      text: '把作业改到下周',
    });
    expect(proposals.length).toBeGreaterThanOrEqual(1);
    expect(proposals[0].toolName).toBe('task.updateFields');
  });
});

describe('P2-3 compound action instructions', () => {
  it('A12: splits a compound instruction into a move proposal and a completion proposal', () => {
    const ACTIVE = '2026-10-12';
    const task = (overrides: Partial<Task> & { id: string; title: string }): Task => ({
      status: 'todo',
      planDate: ACTIVE,
      dateMode: 'single',
      startDate: ACTIVE,
      quadrant: 'q2',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-10-01T09:00:00.000Z',
      updatedAt: '2026-10-01T09:00:00.000Z',
      deletedAt: null,
      ...overrides,
    });

    const proposals = buildAIActionProposalsFromUserText({
      sessionId: 'session-1',
      messageId: 'message-1',
      activeDate: ACTIVE,
      nowIso: '2026-10-12T10:00:00.000Z',
      tasks: [
        task({ id: 't05', title: '高数作业', scene: 'study' }),
        task({ id: 't04', title: '英语听力练习', scene: 'study' }),
      ],
      text: '把高数作业改到周五，然后把英语听力标记完成',
      createId,
    });

    expect(proposals).toHaveLength(2);
    expect(proposals[0]).toMatchObject({
      toolName: 'task.updateFields',
      arguments: { taskId: 't05', changes: { planDate: '2026-10-16' } },
    });
    expect(proposals[1]).toMatchObject({
      toolName: 'task.markStatus',
      arguments: { taskId: 't04', status: 'completed' },
    });
  });

  it('returns only the blocked proposal when a segment hits a sensitive action', () => {
    const ACTIVE = '2026-10-12';
    const task = (overrides: Partial<Task> & { id: string; title: string }): Task => ({
      status: 'todo',
      planDate: ACTIVE,
      dateMode: 'single',
      startDate: ACTIVE,
      quadrant: 'q2',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-10-01T09:00:00.000Z',
      updatedAt: '2026-10-01T09:00:00.000Z',
      deletedAt: null,
      ...overrides,
    });

    const proposals = buildAIActionProposalsFromUserText({
      sessionId: 'session-1',
      messageId: 'message-1',
      activeDate: ACTIVE,
      nowIso: '2026-10-12T10:00:00.000Z',
      tasks: [task({ id: 't05', title: '高数作业' })],
      text: '把高数作业改到周五，然后把所有任务都删掉',
      createId,
    });

    expect(proposals).toHaveLength(1);
    expect(proposals[0].toolName).toBe('blocked.delete');
  });
});

describe('R28: habit check-in unit values and missing-value confirmation', () => {
  const createUnitHabit = (overrides: Partial<Habit> = {}): Habit => ({
    id: 'habit-sport',
    title: '运动',
    type: 'count',
    goal: 30,
    unit: '分钟',
    frequency: { type: 'daily' },
    archived: false,
    createdAt: AI_CHAT_FIXTURE_NOW,
    updatedAt: AI_CHAT_FIXTURE_NOW,
    deletedAt: null,
    ...overrides,
  });

  // R28 收口：带明确数值的打卡不再走提案-执行双轨直接写库（曾把 45 写成 1 且 low-risk auto），
  // 改为不产出提案，交由 capture 链路产出 habitRecordCandidates 候选卡经用户确认。
  it('does not build a habit.checkIn proposal when an explicit value exists (45分钟)', () => {
    const proposals = build({
      text: '今天运动了45分钟，打卡',
      habits: [createUnitHabit()],
    });

    expect(proposals).toEqual([]);
  });

  it('does not build a habit.checkIn proposal for a comma-separated value (3公里)', () => {
    const proposals = build({
      text: '打卡：跑步，3公里',
      habits: [createUnitHabit({ id: 'habit-run', title: '跑步', unit: '公里' })],
    });

    expect(proposals).toEqual([]);
  });

  it('does not fabricate a value and forces confirm for a unit-based habit without a number', () => {
    const [proposal] = build({
      text: '今天运动了，打卡',
      habits: [createUnitHabit()],
    });

    expect(proposal).toMatchObject({
      toolName: 'habit.checkIn',
      riskLevel: 'low',
      executionMode: 'confirm',
    });
    expect(proposal.arguments).toMatchObject({ habitId: 'habit-sport' });
    expect(proposal.arguments).not.toHaveProperty('value');
    expect(proposal.summary).toContain('未识别到数值');
  });

  it('keeps the count-unit default of 1 for count-style habits without a number', () => {
    const [proposal] = build({
      text: '打卡：睡前复盘',
      habits: [createHabitFixture()],
    });

    expect(proposal).toMatchObject({
      toolName: 'habit.checkIn',
      executionMode: 'auto',
      arguments: {
        habitId: 'habit-1',
        value: 1,
      },
    });
  });
});

describe('A19: cancel / revoke task intents', () => {
  const ACTIVE = '2026-10-12';
  const task = (overrides: Partial<Task> & { id: string; title: string }): Task => ({
    status: 'todo',
    planDate: ACTIVE,
    dateMode: 'single',
    startDate: ACTIVE,
    quadrant: 'q2',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
    deletedAt: null,
    ...overrides,
  });

  it('produces a mid-or-higher risk confirm proposal for a cancel request', () => {
    const proposals = buildAIActionProposalsFromUserText({
      sessionId: 'session-1',
      messageId: 'message-1',
      activeDate: ACTIVE,
      nowIso: '2026-10-12T10:00:00.000Z',
      tasks: [task({ id: 't-run', title: '晨跑', planDate: '2026-10-13' })],
      text: '帮我把明天的晨跑取消',
      createId,
    });

    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      toolName: 'task.softDelete',
      riskLevel: 'high',
      executionMode: 'confirm',
      status: 'pending',
      arguments: { taskId: 't-run' },
    });
  });

  it('supports the 撤销 verb and a direct 取消 suffix without 帮我把', () => {
    const proposals = buildAIActionProposalsFromUserText({
      sessionId: 'session-1',
      messageId: 'message-1',
      activeDate: ACTIVE,
      nowIso: '2026-10-12T10:00:00.000Z',
      tasks: [task({ id: 't-report', title: '日报' })],
      text: '今天的日报取消吧，不写了',
      createId,
    });

    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      toolName: 'task.softDelete',
      executionMode: 'confirm',
      arguments: { taskId: 't-report' },
    });
  });

  it('does not produce a cancel proposal when no task matches the target', () => {
    const proposals = buildAIActionProposalsFromUserText({
      sessionId: 'session-1',
      messageId: 'message-1',
      activeDate: ACTIVE,
      nowIso: '2026-10-12T10:00:00.000Z',
      tasks: [task({ id: 't-run', title: '晨跑' })],
      text: '把日语课取消',
      createId,
    });

    expect(proposals).toHaveLength(0);
  });
});

describe('A27: already-completed target interception in capture upgrade', () => {
  const ACTIVE = '2026-10-12';
  const task = (overrides: Partial<Task> & { id: string; title: string }): Task => ({
    status: 'todo',
    planDate: ACTIVE,
    dateMode: 'single',
    startDate: ACTIVE,
    quadrant: 'q2',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
    deletedAt: null,
    ...overrides,
  });

  const baseInput = {
    sessionId: 'session-1',
    messageId: 'message-1',
    nowIso: '2026-10-12T10:00:00.000Z',
    createId: () => 'update-proposal-1',
  };

  it('returns null when the candidate status equals the completed target status', () => {
    expect(buildTaskUpdateProposalFromCandidate({
      ...baseInput,
      candidate: { targetHint: '晨间阅读', status: 'completed' },
      tasks: [task({ id: 't-read', title: '晨间阅读', status: 'completed' })],
    })).toBeNull();
  });

  it('returns null when the candidate planDate equals the target planDate', () => {
    expect(buildTaskUpdateProposalFromCandidate({
      ...baseInput,
      candidate: { targetHint: '晨间阅读', planDate: ACTIVE },
      tasks: [task({ id: 't-read', title: '晨间阅读' })],
    })).toBeNull();
  });

  it('keeps the proposal when the completed target still has an effective change', () => {
    const proposal = buildTaskUpdateProposalFromCandidate({
      ...baseInput,
      candidate: { targetHint: '晨间阅读', status: 'completed', planDate: '2026-10-13' },
      tasks: [task({ id: 't-read', title: '晨间阅读', status: 'completed' })],
    });

    expect(proposal).not.toBeNull();
    expect(proposal?.arguments).toMatchObject({
      taskId: 't-read',
      changes: { planDate: '2026-10-13' },
    });
  });

  it('returns null for project tasks whose candidate only changes status', () => {
    expect(buildTaskUpdateProposalFromCandidate({
      ...baseInput,
      candidate: { targetHint: '毕设', status: 'completed' },
      tasks: [task({
        id: 't-project',
        title: '毕设',
        dateMode: 'progress',
        progressConfig: { type: 'count', total: 100, unit: '%' },
      })],
    })).toBeNull();
  });

  it('still produces a proposal for a todo target with a real change', () => {
    const proposal = buildTaskUpdateProposalFromCandidate({
      ...baseInput,
      candidate: { targetHint: '晨间阅读', status: 'completed' },
      tasks: [task({ id: 't-read', title: '晨间阅读' })],
    });

    expect(proposal).not.toBeNull();
    expect(proposal?.arguments).toMatchObject({
      taskId: 't-read',
      changes: { status: 'completed' },
    });
  });
});

// A31（v3 批次2）：「V+掉」补语词形——「完成掉」进完成词表、「取消掉」过取消尾部匹配，
// 复合指令「把买礼物完成掉，然后班会取消掉吧」两段各自产出提案。
describe('A31: 完成/取消的 V+掉 词形与复合指令双提案', () => {
  const ACTIVE = '2026-10-12';
  const task = (overrides: Partial<Task> & { id: string; title: string }): Task => ({
    status: 'todo',
    planDate: ACTIVE,
    dateMode: 'single',
    startDate: ACTIVE,
    description: '',
    scene: 'daily',
    quadrant: 'q2',
    isDailyPlan: false,
    estimatedTime: 0,
    timeSpent: 0,
    createdAt: '2026-10-12T09:00:00.000Z',
    updatedAt: '2026-10-12T09:00:00.000Z',
    deletedAt: null,
    ...overrides,
  });
  const twoTasks = () => [
    task({ id: 't-gift', title: '买礼物', planDate: '2026-10-13' }),
    task({ id: 't-meeting', title: '班会', planDate: '2026-10-13' }),
  ];

  it('「把买礼物完成掉」产出 markStatus completed 提案', () => {
    const proposals = build({
      text: '把买礼物完成掉',
      tasks: twoTasks(),
    });

    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      toolName: 'task.markStatus',
      arguments: { taskId: 't-gift', status: 'completed' },
    });
  });

  it('「班会取消掉吧」产出确认制 softDelete 提案', () => {
    const proposals = build({
      text: '班会取消掉吧',
      tasks: twoTasks(),
    });

    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      toolName: 'task.softDelete',
      executionMode: 'confirm',
      arguments: { taskId: 't-meeting' },
    });
  });

  it('「把买礼物完成掉，然后班会取消掉吧」两段各产出提案（2 个）', () => {
    const proposals = build({
      text: '把买礼物完成掉，然后班会取消掉吧',
      tasks: twoTasks(),
    });

    expect(proposals).toHaveLength(2);
    const byTool = new Map(proposals.map((proposal) => [proposal.toolName, proposal]));
    expect(byTool.get('task.markStatus')).toMatchObject({
      arguments: { taskId: 't-gift', status: 'completed' },
    });
    expect(byTool.get('task.softDelete')).toMatchObject({
      executionMode: 'confirm',
      arguments: { taskId: 't-meeting' },
    });
  });
});

describe('MT05: 「推/延/提前 N 天」相对改期本地补全', () => {
  const ACTIVE = '2026-10-12';
  const task = (overrides: Partial<Task> & { id: string; title: string }): Task => ({
    status: 'todo',
    planDate: ACTIVE,
    dateMode: 'single',
    startDate: ACTIVE,
    quadrant: 'q2',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
    deletedAt: null,
    ...overrides,
  });
  const tasks = () => [
    task({ id: 't05', title: '高数作业', planDate: '2026-10-14' }),
    task({ id: 't04', title: '英语听力练习', planDate: '2026-10-16' }),
  ];

  it('模型按今天误算的 planDate（今天+2=原日期）被以任务原日期为基准重算', () => {
    const candidates = [{ targetHint: '高数作业', planDate: '2026-10-14' }];
    applyRelativeDateShiftToTaskUpdateCandidates({
      candidates,
      text: '高数作业写不完，想往后推两天',
      tasks: tasks(),
      activeDate: ACTIVE,
    });
    expect(candidates[0].planDate).toBe('2026-10-16');
  });

  it('planDate 留空时以任务原日期为基准补全', () => {
    const candidates = [{ targetHint: '高数作业' }];
    applyRelativeDateShiftToTaskUpdateCandidates({
      candidates,
      text: '高数作业推两天',
      tasks: tasks(),
      activeDate: ACTIVE,
    });
    expect(candidates[0].planDate).toBe('2026-10-16');
  });

  it('「提前一天」为负向 shift：原 10-16 → 10-15', () => {
    const candidates = [{ targetHint: '英语听力练习' }];
    applyRelativeDateShiftToTaskUpdateCandidates({
      candidates,
      text: '把英语听力练习提前一天',
      tasks: tasks(),
      activeDate: ACTIVE,
    });
    expect(candidates[0].planDate).toBe('2026-10-15');
  });

  it('模型给出其他明确日期时不覆盖', () => {
    const candidates = [{ targetHint: '高数作业', planDate: '2026-10-17' }];
    applyRelativeDateShiftToTaskUpdateCandidates({
      candidates,
      text: '高数作业往后推两天',
      tasks: tasks(),
      activeDate: ACTIVE,
    });
    expect(candidates[0].planDate).toBe('2026-10-17');
  });

  it('目标不唯一（「作业」命中两条）时不修改', () => {
    const candidates = [{ targetHint: '作业' }];
    applyRelativeDateShiftToTaskUpdateCandidates({
      candidates,
      text: '作业往后推两天',
      tasks: [
        task({ id: 't05', title: '高数作业', planDate: '2026-10-14' }),
        task({ id: 't06', title: '数据库作业', planDate: '2026-10-14' }),
      ],
      activeDate: ACTIVE,
    });
    expect(candidates[0].planDate).toBeUndefined();
  });

  it('目标不存在时不修改', () => {
    const candidates = [{ targetHint: '日语课', planDate: '2026-10-14' }];
    applyRelativeDateShiftToTaskUpdateCandidates({
      candidates,
      text: '日语课往后推两天',
      tasks: tasks(),
      activeDate: ACTIVE,
    });
    expect(candidates[0].planDate).toBe('2026-10-14');
  });
});

describe('MT05: 「推/延 N 天」相对改期动作管线确定性提案', () => {
  const twoTasks = () => [
    {
      id: 't05', title: '高数作业', status: 'todo' as const, planDate: '2026-10-14',
      dateMode: 'single' as const, startDate: '2026-10-14', quadrant: 'q2' as const,
      isDailyPlan: false, timeSpent: 0, createdAt: '', updatedAt: '', deletedAt: null,
    },
    {
      id: 't06', title: '数据库作业', status: 'todo' as const, planDate: '2026-10-14',
      dateMode: 'single' as const, startDate: '2026-10-14', quadrant: 'q2' as const,
      isDailyPlan: false, timeSpent: 0, createdAt: '', updatedAt: '', deletedAt: null,
    },
    {
      id: 't10', title: '班会', status: 'todo' as const, planDate: '2026-10-13',
      dateMode: 'single' as const, startDate: '2026-10-13', quadrant: 'q2' as const,
      isDailyPlan: false, timeSpent: 0, createdAt: '', updatedAt: '', deletedAt: null,
    },
  ];

  it('「高数作业写不完，想往后推两天」产出高数作业 10-14→10-16 提案（低风险 auto，同词面改期）', () => {
    const proposals = build({ text: '高数作业写不完，想往后推两天', tasks: twoTasks() });
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      toolName: 'task.updateFields',
      executionMode: 'auto',
    });
    expect(proposals[0].arguments).toMatchObject({
      taskId: 't05',
      changes: { planDate: '2026-10-16' },
    });
  });

  it('「数据库作业也一样，往后推两天」目标剥离修饰后唯一指认 → 10-16', () => {
    const proposals = build({ text: '数据库作业也一样，往后推两天', tasks: twoTasks() });
    expect(proposals).toHaveLength(1);
    expect(proposals[0].arguments).toMatchObject({
      taskId: 't06',
      changes: { planDate: '2026-10-16' },
    });
  });

  it('「把班会提前一天」负向 shift → 10-12', () => {
    const proposals = build({ text: '把班会提前一天', tasks: twoTasks() });
    expect(proposals).toHaveLength(1);
    expect(proposals[0].arguments).toMatchObject({
      taskId: 't10',
      changes: { planDate: '2026-10-12' },
    });
  });

  it('「第一个任务提前一天」无目标不产提案（交回 capture）', () => {
    const proposals = build({ text: '第一个任务提前一天', tasks: twoTasks() });
    expect(proposals).toHaveLength(0);
  });

  it('「推荐两天的行程」无 shift 词不触发', () => {
    const proposals = build({ text: '推荐两天的行程', tasks: twoTasks() });
    expect(proposals).toHaveLength(0);
  });
});

describe('包2 G3/G4/G5：改期词族、过去日期防线与逾期感知', () => {
  it('改期到 12月31日 / 3天后 / 元旦 均可解析（G3 词族扩展）', () => {
    expect(build({ text: '把统计页导出改到12月31日' })[0]?.arguments).toMatchObject({
      taskId: 'task-export-1',
      changes: { planDate: '2026-12-31' },
    });
    expect(build({ text: '把统计页导出改到3天后' })[0]?.arguments).toMatchObject({
      changes: { planDate: '2026-05-27' },
    });
    expect(build({ text: '把统计页导出改到元旦' })[0]?.arguments).toMatchObject({
      changes: { planDate: '2027-01-01' },
    });
  });

  it('改期到过去（上周末）产出 confirm 提案，不再自动执行（G4）', () => {
    // 锚点 2026-05-24（周日）：上周六 = 2026-05-16，在过去。
    const [proposal] = build({ text: '把统计页导出改到上周末' });
    expect(proposal?.toolName).toBe('task.updateFields');
    expect(proposal?.arguments).toMatchObject({ changes: { planDate: '2026-05-16' } });
    expect(proposal?.executionMode).toBe('confirm');
  });

  it('改期到未来日期保持 auto（防线不误伤）', () => {
    expect(build({ text: '把统计页导出改到明天' })[0]?.executionMode).toBe('auto');
  });

  it('目标已逾期时提案摘要带逾期说明（G5），改期目标在过去则 confirm', () => {
    const overdueTask: Task = {
      id: 'task-overdue',
      title: '逾期作业',
      status: 'todo',
      planDate: '2026-05-20',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
    };
    const [proposal] = build({ text: '把逾期作业改到明天', tasks: [overdueTask] });
    expect(proposal?.summary).toContain('已过期');
    expect(proposal?.summary).toContain('2026-05-20');
    // 改到明天（未来）→ 过去日期防线不触发 → auto；逾期说明仅为提示。
    expect(proposal?.executionMode).toBe('auto');

    const [pastReschedule] = build({ text: '把逾期作业改到上周三', tasks: [overdueTask] });
    // 锚点 2026-05-24（周日）：上周三 = 2026-05-13。
    expect(pastReschedule?.arguments).toMatchObject({ changes: { planDate: '2026-05-13' } });
    expect(pastReschedule?.executionMode).toBe('confirm');
  });

  it('候选升级提案携带 activeDate 时过去日期改期升级为 confirm（G4）', () => {
    const tasks: Task[] = [{
      id: 't20',
      title: '统计页导出',
      status: 'todo',
      planDate: '2026-05-26',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
    }];
    const withAnchor = buildTaskUpdateProposalFromCandidate({
      sessionId: 'session-1',
      messageId: 'message-1',
      nowIso: AI_CHAT_FIXTURE_NOW,
      candidate: { targetHint: '统计页导出', planDate: '2026-05-20' },
      tasks,
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
    });
    expect(withAnchor?.executionMode).toBe('confirm');

    const withoutAnchor = buildTaskUpdateProposalFromCandidate({
      sessionId: 'session-1',
      messageId: 'message-1',
      nowIso: AI_CHAT_FIXTURE_NOW,
      candidate: { targetHint: '统计页导出', planDate: '2026-05-20' },
      tasks,
    });
    expect(withoutAnchor?.executionMode).toBe('auto');
  });

  it('AI-13：昨夜日记解析失败时不静默覆写今天，补记睡眠 05-09 走过去就近，周回顾跟随 weekRange', () => {
    const badReplace = buildAIActionProposalsFromUserText({
      text: '把2月30日的日记替换成测试',
      sessionId: 's-1',
      messageId: 'm-1',
      nowIso: '2026-05-10T10:00:00.000Z',
      activeDate: '2026-05-10',
      tasks: [],
      habits: [],
    });
    expect(badReplace).toEqual([]);

    const sleepBackfill = buildAIActionProposalsFromUserText({
      text: '把05-09的睡眠记录删掉',
      sessionId: 's-1',
      messageId: 'm-2',
      nowIso: '2026-05-10T10:00:00.000Z',
      activeDate: '2026-05-10',
      tasks: [],
      habits: [],
      sleepRecords: [{
        id: 'sl-0509',
        date: '2026-05-09',
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 480,
        quality: 4,
        tags: [],
        createdAt: '2026-05-10T00:00:00.000Z',
        updatedAt: '2026-05-10T00:00:00.000Z',
      }],
    });
    expect(sleepBackfill[0]?.arguments).toMatchObject({ date: '2026-05-09' });

    const reviewAppend = buildAIActionProposalsFromUserText({
      text: '把周日起始测试追加到周回顾',
      sessionId: 's-1',
      messageId: 'm-3',
      nowIso: '2026-05-10T10:00:00.000Z',
      activeDate: '2026-05-10',
      weekRange: { start: '2026-05-10', end: '2026-05-16' },
      tasks: [],
      habits: [],
    });
    expect(reviewAppend[0]?.arguments).toMatchObject({ weekStartDate: '2026-05-10' });
  });

  it('AI-21：多任务相对顺延仅作用于各自所属子句，不误改另一任务显式日期', () => {
    const taskA = {
      id: 't-a',
      title: '任务A',
      status: 'todo' as const,
      planDate: '2026-05-12',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
    };
    const taskB = {
      id: 't-b',
      title: '任务B',
      status: 'todo' as const,
      planDate: '2026-05-10',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
    };
    const candidates = [
      { targetHint: '任务A', planDate: '2026-05-12' },
      { targetHint: '任务B', planDate: '2026-05-12' },
    ];
    applyRelativeDateShiftToTaskUpdateCandidates({
      candidates,
      text: '把任务A推迟两天，任务B改到后天',
      tasks: [taskA, taskB],
      activeDate: '2026-05-10',
    });
    expect(candidates[0].planDate).toBe('2026-05-14');
    expect(candidates[1].planDate).toBe('2026-05-12');
  });
});
