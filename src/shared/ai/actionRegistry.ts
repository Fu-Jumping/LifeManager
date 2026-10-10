import type { AIActionRiskLevel } from '../../types/ai';

export interface AIActionArgumentValidationContext {
  targetRefs: unknown[];
}

export type AIActionArgumentValidator = (
  args: Record<string, unknown>,
  context: AIActionArgumentValidationContext,
) => boolean;

export interface AIActionDefinition {
  toolName: string;
  label: string;
  riskDefault: AIActionRiskLevel;
  requiresUndoForAuto: boolean;
  argumentSchema: Record<string, unknown>;
  validateArguments?: AIActionArgumentValidator;
}

const createObjectSchema = (
  required: string[],
  properties: Record<string, unknown>,
): Record<string, unknown> => ({
  type: 'object',
  required,
  properties,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const hasNonEmptyString = (
  value: unknown,
  key: string,
): boolean => {
  const property = isRecord(value) ? value[key] : undefined;
  return typeof property === 'string' && property.trim().length > 0;
};

const validators = {
  taskMarkStatus: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'taskId') && hasNonEmptyString(args, 'status'),
  taskUpdateFields: (
    args: Record<string, unknown>,
    context: AIActionArgumentValidationContext,
  ): boolean => {
    if (!isRecord(args.changes)) {
      return false;
    }

    if (hasNonEmptyString(args, 'taskId')) {
      return true;
    }

    return hasNonEmptyString(args, 'targetHint') && context.targetRefs.length > 1;
  },
  taskCreate: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'title'),
  taskSoftDelete: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'taskId'),
  sleepUpsert: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'bedtime') && hasNonEmptyString(args, 'wakeTime'),
  sleepSoftDelete: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'recordId') || hasNonEmptyString(args, 'date'),
  dietCreate: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'name'),
  dietSoftDelete: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'recordId'),
  waterSetAmount: (args: Record<string, unknown>): boolean => {
    const amount = args.amount;
    return typeof amount === 'number' && Number.isFinite(amount) && amount > 0;
  },
  waterSoftDeleteIntake: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'intakeId') || hasNonEmptyString(args, 'date'),
  habitCheckIn: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'habitId'),
  habitCreate: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'title'),
  habitArchive: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'habitId'),
  focusLogCreate: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'startTime') && hasNonEmptyString(args, 'endTime'),
  focusLogDelete: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'recordId') || hasNonEmptyString(args, 'date'),
  journalReplaceDay: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'content'),
  weeklyReviewReplace: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'content'),
  weeklyReviewSoftDelete: (): boolean => true,
  courseUpsert: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'name'),
  courseSoftDelete: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'courseId'),
  semesterUpsert: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'name')
    && hasNonEmptyString(args, 'startDate')
    && typeof args.totalWeeks === 'number'
    && args.totalWeeks > 0,
  semesterSoftDelete: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'semesterId'),
  countdownUpsert: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'title') && hasNonEmptyString(args, 'targetDate'),
  progressLog: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'taskId')
    && typeof args.value === 'number'
    && Number.isFinite(args.value),
  queryList: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'topic'),
  journalAppendDailySummary: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'appendText'),
  weeklyReviewAppend: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'appendText'),
} satisfies Record<string, AIActionArgumentValidator>;

const ACTION_REGISTRY_ENTRIES = {
  'task.markStatus': {
    toolName: 'task.markStatus',
    label: '标记任务状态',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['taskId', 'status'], {
      taskId: { type: 'string' },
      status: { type: 'string' },
    }),
    validateArguments: validators.taskMarkStatus,
  },
  'task.updateFields': {
    toolName: 'task.updateFields',
    label: '修改任务字段',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['taskId', 'changes'], {
      taskId: { type: 'string' },
      changes: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          planDate: { type: 'string' },
          estimatedMinutes: { type: 'number' },
          startTime: { type: 'string' },
          endTime: { type: 'string' },
          status: { type: 'string' },
          quadrant: { type: 'string' },
          scene: { type: 'string' },
          color: { type: 'string' },
        },
      },
    }),
    validateArguments: validators.taskUpdateFields,
  },
  'task.create': {
    toolName: 'task.create',
    label: '新建任务',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['title'], {
      title: { type: 'string' },
      description: { type: 'string' },
      planDate: { type: 'string' },
      estimatedMinutes: { type: 'number' },
      startTime: { type: 'string' },
      endTime: { type: 'string' },
      quadrant: { type: 'string' },
      scene: { type: 'string' },
    }),
    validateArguments: validators.taskCreate,
  },
  'task.softDelete': {
    toolName: 'task.softDelete',
    label: '删除任务（移入回收站）',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['taskId'], {
      taskId: { type: 'string' },
    }),
    validateArguments: validators.taskSoftDelete,
  },
  'sleep.upsert': {
    toolName: 'sleep.upsert',
    label: '记录/更新睡眠',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['bedtime', 'wakeTime'], {
      date: { type: 'string' },
      bedtime: { type: 'string' },
      wakeTime: { type: 'string' },
      quality: { type: 'number' },
      note: { type: 'string' },
    }),
    validateArguments: validators.sleepUpsert,
  },
  'sleep.softDelete': {
    toolName: 'sleep.softDelete',
    label: '删除睡眠记录',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema([], {
      date: { type: 'string' },
      recordId: { type: 'string' },
    }),
    validateArguments: validators.sleepSoftDelete,
  },
  'diet.create': {
    toolName: 'diet.create',
    label: '记录饮食',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['name'], {
      date: { type: 'string' },
      time: { type: 'string' },
      mealType: { type: 'string' },
      name: { type: 'string' },
      cost: { type: 'number' },
    }),
    validateArguments: validators.dietCreate,
  },
  'diet.softDelete': {
    toolName: 'diet.softDelete',
    label: '删除饮食记录',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['recordId'], {
      recordId: { type: 'string' },
    }),
    validateArguments: validators.dietSoftDelete,
  },
  'water.setAmount': {
    toolName: 'water.setAmount',
    label: '记录饮水',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['amount'], {
      date: { type: 'string' },
      amount: { type: 'number' },
      time: { type: 'string' },
    }),
    validateArguments: validators.waterSetAmount,
  },
  'water.softDeleteIntake': {
    toolName: 'water.softDeleteIntake',
    label: '删除饮水记录',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema([], {
      date: { type: 'string' },
      intakeId: { type: 'string' },
    }),
    validateArguments: validators.waterSoftDeleteIntake,
  },
  'habit.checkIn': {
    toolName: 'habit.checkIn',
    label: '习惯打卡',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['habitId'], {
      habitId: { type: 'string' },
      date: { type: 'string' },
      value: { type: 'number' },
      note: { type: 'string' },
    }),
    validateArguments: validators.habitCheckIn,
  },
  'habit.create': {
    toolName: 'habit.create',
    label: '新建习惯',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['title'], {
      title: { type: 'string' },
      goal: { type: 'number' },
      unit: { type: 'string' },
    }),
    validateArguments: validators.habitCreate,
  },
  'habit.archive': {
    toolName: 'habit.archive',
    label: '归档习惯',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['habitId'], {
      habitId: { type: 'string' },
    }),
    validateArguments: validators.habitArchive,
  },
  'focusLog.create': {
    toolName: 'focusLog.create',
    label: '补记专注',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['startTime', 'endTime'], {
      date: { type: 'string' },
      startTime: { type: 'string' },
      endTime: { type: 'string' },
      duration: { type: 'number' },
      tag: { type: 'string' },
    }),
    validateArguments: validators.focusLogCreate,
  },
  'focusLog.delete': {
    toolName: 'focusLog.delete',
    label: '删除专注记录',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema([], {
      date: { type: 'string' },
      recordId: { type: 'string' },
    }),
    validateArguments: validators.focusLogDelete,
  },
  'journal.appendDailySummary': {
    toolName: 'journal.appendDailySummary',
    label: '追加每日总结',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['date', 'appendText'], {
      date: { type: 'string' },
      appendText: { type: 'string' },
      showInLibrary: { type: 'boolean' },
    }),
    validateArguments: validators.journalAppendDailySummary,
  },
  'weeklyReview.append': {
    toolName: 'weeklyReview.append',
    label: '追加周回顾',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['weekStartDate', 'appendText'], {
      weekStartDate: { type: 'string' },
      appendText: { type: 'string' },
      targetSection: { type: 'string' },
    }),
    validateArguments: validators.weeklyReviewAppend,
  },
  'journal.replaceDay': {
    toolName: 'journal.replaceDay',
    label: '覆写当日总结',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['content'], {
      date: { type: 'string' },
      content: { type: 'string' },
      showInLibrary: { type: 'boolean' },
    }),
    validateArguments: validators.journalReplaceDay,
  },
  'weeklyReview.replace': {
    toolName: 'weeklyReview.replace',
    label: '覆写周回顾',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['content'], {
      content: { type: 'string' },
      nextWeekPlan: { type: 'string' },
    }),
    validateArguments: validators.weeklyReviewReplace,
  },
  'weeklyReview.softDelete': {
    toolName: 'weeklyReview.softDelete',
    label: '删除周回顾',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema([], {
      recordId: { type: 'string' },
    }),
    validateArguments: validators.weeklyReviewSoftDelete,
  },
  'course.upsert': {
    toolName: 'course.upsert',
    label: '新建/更新课程',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['name'], {
      courseId: { type: 'string' },
      name: { type: 'string' },
      teacher: { type: 'string' },
      location: { type: 'string' },
      color: { type: 'string' },
      schedule: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            dayOfWeek: { type: 'number' },
            startTime: { type: 'string' },
            endTime: { type: 'string' },
          },
        },
      },
    }),
    validateArguments: validators.courseUpsert,
  },
  'course.softDelete': {
    toolName: 'course.softDelete',
    label: '删除课程',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['courseId'], {
      courseId: { type: 'string' },
    }),
    validateArguments: validators.courseSoftDelete,
  },
  'semester.upsert': {
    toolName: 'semester.upsert',
    label: '新建/更新学期',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['name', 'startDate', 'totalWeeks'], {
      semesterId: { type: 'string' },
      name: { type: 'string' },
      startDate: { type: 'string' },
      totalWeeks: { type: 'number' },
      isCurrent: { type: 'boolean' },
    }),
    validateArguments: validators.semesterUpsert,
  },
  'semester.softDelete': {
    toolName: 'semester.softDelete',
    label: '删除学期',
    riskDefault: 'high',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['semesterId'], {
      semesterId: { type: 'string' },
    }),
    validateArguments: validators.semesterSoftDelete,
  },
  'countdown.upsert': {
    toolName: 'countdown.upsert',
    label: '新建/更新倒计时',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['title', 'targetDate'], {
      countdownId: { type: 'string' },
      title: { type: 'string' },
      targetDate: { type: 'string' },
      category: { type: 'string' },
      color: { type: 'string' },
    }),
    validateArguments: validators.countdownUpsert,
  },
  'progress.log': {
    toolName: 'progress.log',
    label: '记录项目进度',
    riskDefault: 'low',
    requiresUndoForAuto: true,
    argumentSchema: createObjectSchema(['taskId', 'value'], {
      taskId: { type: 'string' },
      value: { type: 'number' },
      date: { type: 'string' },
      mode: { type: 'string' },
      note: { type: 'string' },
    }),
    validateArguments: validators.progressLog,
  },
  'query.list': {
    toolName: 'query.list',
    label: '只读查询本地记录',
    riskDefault: 'low',
    requiresUndoForAuto: false,
    argumentSchema: createObjectSchema(['topic'], {
      topic: { type: 'string' },
      date: { type: 'string' },
    }),
    validateArguments: validators.queryList,
  },
  'blocked.sync': {
    toolName: 'blocked.sync',
    label: '同步类敏感操作',
    riskDefault: 'blocked',
    requiresUndoForAuto: false,
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  },
  'blocked.account': {
    toolName: 'blocked.account',
    label: '账号类敏感操作',
    riskDefault: 'blocked',
    requiresUndoForAuto: false,
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  },
  'blocked.apiKey': {
    toolName: 'blocked.apiKey',
    label: 'API Key 类敏感操作',
    riskDefault: 'blocked',
    requiresUndoForAuto: false,
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  },
  'blocked.delete': {
    toolName: 'blocked.delete',
    label: '删除类敏感操作',
    riskDefault: 'blocked',
    requiresUndoForAuto: false,
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  },
  'blocked.bulk': {
    toolName: 'blocked.bulk',
    label: '批量类敏感操作',
    riskDefault: 'blocked',
    requiresUndoForAuto: false,
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  },
  'blocked.settings': {
    toolName: 'blocked.settings',
    label: '设置类敏感操作',
    riskDefault: 'blocked',
    requiresUndoForAuto: false,
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  },
} satisfies Record<string, AIActionDefinition>;

export const AI_ACTION_REGISTRY: Readonly<Record<string, AIActionDefinition>> =
  ACTION_REGISTRY_ENTRIES;

export const getAIActionDefinition = (
  toolName: string,
): AIActionDefinition | null =>
  Object.prototype.hasOwnProperty.call(ACTION_REGISTRY_ENTRIES, toolName)
    ? AI_ACTION_REGISTRY[toolName]
    : null;
