import { describe, expect, it } from 'vitest';
import {
  AI_CHAT_FIXTURE_ACTIVE_DATE,
  AI_CHAT_FIXTURE_NOW,
  AI_CHAT_FIXTURE_TOMORROW,
  createAIChatTaskFixtures,
} from '../shared/ai/chatScenarioFixtures';
import { buildAIActionProposalsFromUserText } from './aiActionProposalBuilder';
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
  sleepRecords?: SleepRecord[];
  dietRecords?: DietRecord[];
  waterRecords?: DailyWater[];
  habits?: Habit[];
  focusLogs?: FocusLog[];
}) => buildAIActionProposalsFromUserText({
  ...BASE_INPUT,
  tasks: input.tasks ?? [createAIChatTaskFixtures().uniqueExportTask],
  sleepRecords: input.sleepRecords,
  dietRecords: input.dietRecords,
  waterRecords: input.waterRecords,
  habits: input.habits,
  focusLogs: input.focusLogs,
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
});
