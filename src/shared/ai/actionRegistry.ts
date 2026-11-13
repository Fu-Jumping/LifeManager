import { defineAIActionTool, type AIActionToolDefinition } from './defineAIActionTool';
import type {
  AIActionArgumentValidationContext,
  AIActionArgumentValidator,
} from './actionRegistryTypes';

export type { AIActionArgumentValidationContext, AIActionArgumentValidator };
export type { AIActionOverwriteShape } from './defineAIActionTool';

// 阶段 2（统一工具合同）：注册表条目即合同定义——schema、校验、风险缺省、
// 撤销能力与覆写形状在此单一声明；风险策略与执行器消费合同派生的信号。
export type AIActionDefinition = AIActionToolDefinition;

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

// 周期任务字段（能力#6）：dateMode 仅开放数据模型里可安全写入的三态，
// recurringRule 与 Task['recurringRule'] 的对象形状对齐。
// 2026-11-11 R2：新增 'range'——有限跨天任务（「11月12日到15日」「连续四天」）。
const AI_ACTION_DATE_MODES: readonly string[] = ['single', 'recurring', 'range'];

const RECURRING_FREQUENCIES: readonly string[] = ['daily', 'weekly', 'monthly', 'yearly'];

const hasValidDateMode = (args: Record<string, unknown>, key: string): boolean => {
  const value = args[key];
  if (value === undefined) {
    return true;
  }
  return typeof value === 'string' && AI_ACTION_DATE_MODES.includes(value);
};

const hasValidRecurringRule = (args: Record<string, unknown>, key: string): boolean => {
  const value = args[key];
  if (value === undefined) {
    return true;
  }
  if (!isRecord(value)) {
    return false;
  }
  const frequency = value.frequency;
  const interval = value.interval;
  return typeof frequency === 'string'
    && RECURRING_FREQUENCIES.includes(frequency)
    && typeof interval === 'number'
    && Number.isInteger(interval)
    && interval > 0;
};

const ISO_DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

// 有限区间字段（R2）：起止日期必须成对出现且为 ISO 日期，endDate 不早于 startDate
//（ISO 字典序即时间序，无需再解析）。缺省视为未使用区间。
const hasValidDateRangeFields = (args: Record<string, unknown>): boolean => {
  const startDate = args.startDate;
  const endDate = args.endDate;
  if (startDate === undefined && endDate === undefined) {
    return true;
  }
  if (typeof startDate !== 'string' || typeof endDate !== 'string') {
    return false;
  }
  if (!ISO_DATE_KEY_PATTERN.test(startDate) || !ISO_DATE_KEY_PATTERN.test(endDate)) {
    return false;
  }
  return endDate >= startDate;
};

const hasValidRecurringTaskFields = (args: Record<string, unknown>): boolean => {
  if (!hasValidDateMode(args, 'dateMode') || !hasValidRecurringRule(args, 'recurringRule')) {
    return false;
  }
  if (!hasValidDateRangeFields(args)) {
    return false;
  }
  // range 必须自带起止日期，否则落库会退化成单日任务。
  if (args.dateMode === 'range') {
    return typeof args.startDate === 'string' && typeof args.endDate === 'string';
  }
  // 周期模式不得混入区间字段，避免「既周期又有限期」的二义落库。
  if (args.dateMode === 'recurring') {
    return args.startDate === undefined && args.endDate === undefined;
  }
  return true;
};

const COURSE_EXCEPTION_ACTIONS: readonly string[] = ['cancel', 'modify', 'note'];

// 课程节次 weekType 与 src/types/index.ts 的 CourseSchedule['weekType'] 对齐。
const COURSE_WEEK_TYPES: readonly string[] = ['all', 'odd', 'even'];

const isValidCourseTime = (value: unknown): value is string =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

const isValidCourseScheduleSlots = (args: Record<string, unknown>): boolean => {
  if (args.schedule === undefined) {
    return true;
  }
  if (!Array.isArray(args.schedule)) {
    return false;
  }

  return args.schedule.every((slot) => {
    if (!isRecord(slot)) {
      return false;
    }
    const {
      location,
      weekType,
      startWeek,
      endWeek,
      dayOfWeek,
      startTime,
      endTime,
    } = slot;
    // H4（2026-10-28 高危速修）：槽位核心字段必填且合法——此前 dayOfWeek/时间缺省
    // 直接放行，执行层以 1/'08:00'/'09:40' 宽容默认补齐，模型漏字段会静默重置
    // 上课时间。startTime >= endTime 的倒挂区间同样拒绝。
    if (!(typeof dayOfWeek === 'number' && Number.isInteger(dayOfWeek)
      && dayOfWeek >= 1 && dayOfWeek <= 7)) {
      return false;
    }
    if (!isValidCourseTime(startTime) || !isValidCourseTime(endTime)) {
      return false;
    }
    if (startTime >= endTime) {
      return false;
    }
    if (location !== undefined && typeof location !== 'string') {
      return false;
    }
    if (weekType !== undefined
      && !(typeof weekType === 'string' && COURSE_WEEK_TYPES.includes(weekType))) {
      return false;
    }
    if (startWeek !== undefined
      && !(typeof startWeek === 'number' && Number.isInteger(startWeek) && startWeek > 0)) {
      return false;
    }
    if (endWeek !== undefined
      && !(typeof endWeek === 'number' && Number.isInteger(endWeek) && endWeek > 0)) {
      return false;
    }
    return true;
  });
};

const isValidHabitFrequency = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false;
  }
  const type = value.type;
  if (typeof type !== 'string') {
    return false;
  }
  const hasValidDays = Array.isArray(value.days)
    && value.days.length > 0
    && value.days.every((day) => typeof day === 'number' && Number.isInteger(day) && day >= 0);
  const hasValidInterval = typeof value.interval === 'number'
    && Number.isInteger(value.interval)
    && value.interval > 0;

  if (type === 'daily') {
    return true;
  }
  if (type === 'weekly' || type === 'monthly') {
    return hasValidDays;
  }
  if (type === 'custom') {
    return hasValidInterval;
  }
  return false;
};

// 习惯类型 / 时段与候选合同（src/types/ai.ts AIAssistantHabitCandidate）对齐。
const HABIT_TYPES: readonly string[] = ['count', 'boolean', 'time'];

const HABIT_TIME_OF_DAY: readonly string[] = ['morning', 'afternoon', 'evening', 'any'];

const isValidHabitCreateFields = (args: Record<string, unknown>): boolean => {
  if (args.type !== undefined
    && !(typeof args.type === 'string' && HABIT_TYPES.includes(args.type))) {
    return false;
  }
  if (args.goal !== undefined
    && !(typeof args.goal === 'number' && Number.isFinite(args.goal) && args.goal > 0)) {
    return false;
  }
  if (args.unit !== undefined && typeof args.unit !== 'string') {
    return false;
  }
  if (args.timeOfDay !== undefined
    && !(typeof args.timeOfDay === 'string' && HABIT_TIME_OF_DAY.includes(args.timeOfDay))) {
    return false;
  }
  if (args.frequency !== undefined && !isValidHabitFrequency(args.frequency)) {
    return false;
  }
  return true;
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

    if (!hasValidRecurringTaskFields(args.changes)) {
      return false;
    }

    if (hasNonEmptyString(args, 'taskId')) {
      return true;
    }

    return hasNonEmptyString(args, 'targetHint') && context.targetRefs.length > 1;
  },
  taskCreate: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'title') && hasValidRecurringTaskFields(args),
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
    hasNonEmptyString(args, 'title') && isValidHabitCreateFields(args),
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
    hasNonEmptyString(args, 'name') && isValidCourseScheduleSlots(args),
  courseSoftDelete: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'courseId'),
  semesterUpsert: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'name')
    && hasNonEmptyString(args, 'startDate')
    && typeof args.totalWeeks === 'number'
    && args.totalWeeks > 0,
  countdownUpsert: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'title') && hasNonEmptyString(args, 'targetDate'),
  countdownSoftDelete: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'countdownId'),
  courseSetException: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'courseId')
    && hasNonEmptyString(args, 'date')
    && typeof args.action === 'string'
    && COURSE_EXCEPTION_ACTIONS.includes(args.action),
  progressLog: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'taskId')
    && typeof args.value === 'number'
    && Number.isFinite(args.value),
  journalAppendDailySummary: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'appendText'),
  weeklyReviewAppend: (args: Record<string, unknown>): boolean =>
    hasNonEmptyString(args, 'appendText'),
} satisfies Record<string, AIActionArgumentValidator>;

const ACTION_REGISTRY_ENTRIES = {
  'task.markStatus': defineAIActionTool({
    toolName: 'task.markStatus',
    label: '标记任务状态',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['taskId', 'status'], {
      taskId: { type: 'string' },
      status: { type: 'string' },
    }),
    validateArguments: validators.taskMarkStatus,
  }),
  'task.updateFields': defineAIActionTool({
    toolName: 'task.updateFields',
    label: '修改任务字段',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['taskId', 'changes'], {
      taskId: { type: 'string' },
      targetHint: { type: 'string' },
      changes: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          planDate: { type: 'string' },
          estimatedTime: { type: 'number' },
          startTime: { type: 'string' },
          endTime: { type: 'string' },
          status: { type: 'string' },
          quadrant: { type: 'string' },
          scene: { type: 'string' },
          color: { type: 'string' },
          dateMode: { type: 'string', enum: ['single', 'recurring'] },
          recurringRule: {
            type: 'object',
            properties: {
              frequency: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'yearly'] },
              interval: { type: 'number' },
              byDay: { type: 'array', items: { type: 'number' } },
              until: { type: 'string' },
            },
            required: ['frequency', 'interval'],
          },
        },
      },
    }),
    validateArguments: validators.taskUpdateFields,
  }),
  'task.create': defineAIActionTool({
    toolName: 'task.create',
    label: '新建任务',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['title'], {
      title: { type: 'string' },
      description: { type: 'string' },
      planDate: { type: 'string' },
      estimatedTime: { type: 'number' },
      startTime: { type: 'string' },
      endTime: { type: 'string' },
      quadrant: { type: 'string' },
      scene: { type: 'string' },
      // H5 审计化：候选卡确认的合成提案透传每日计划归属与外观/状态编辑值。
      isDailyPlan: { type: 'boolean' },
      color: { type: 'string' },
      status: { type: 'string' },
      dateMode: { type: 'string', enum: ['single', 'recurring', 'range'] },
      // 2026-11-11 R2：有限区间任务的起止日期（本地词法换算结果，模型禁止自算）。
      startDate: { type: 'string' },
      endDate: { type: 'string' },
      dateRangePhrase: { type: 'string' },
      recurringRule: {
        type: 'object',
        properties: {
          frequency: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'yearly'] },
          interval: { type: 'number' },
          byDay: { type: 'array', items: { type: 'number' } },
          until: { type: 'string' },
        },
        required: ['frequency', 'interval'],
      },
      // 2026-11-10 G3 立项①：候选确认的周期原短语（审计摘要展示用，换算由本地词法负责）。
      recurringPhrase: { type: 'string' },
    }),
    validateArguments: validators.taskCreate,
  }),
  'task.softDelete': defineAIActionTool({
    toolName: 'task.softDelete',
    label: '删除任务（移入回收站）',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['taskId'], {
      taskId: { type: 'string' },
    }),
    validateArguments: validators.taskSoftDelete,
  }),
  'sleep.upsert': defineAIActionTool({
    toolName: 'sleep.upsert',
    label: '记录/更新睡眠',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['bedtime', 'wakeTime'], {
      date: { type: 'string' },
      bedtime: { type: 'string' },
      wakeTime: { type: 'string' },
      quality: { type: 'number' },
      note: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
      sleepLatencyMinutes: { type: 'number' },
      nightAwakenings: { type: 'number' },
      wakeEnergy: { type: 'number' },
      naps: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            startTime: { type: 'string' },
            endTime: { type: 'string' },
            duration: { type: 'number' },
            note: { type: 'string' },
          },
        },
      },
    }),
    validateArguments: validators.sleepUpsert,
  }),
  'sleep.softDelete': defineAIActionTool({
    toolName: 'sleep.softDelete',
    label: '删除睡眠记录',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema([], {
      date: { type: 'string' },
      recordId: { type: 'string' },
    }),
    validateArguments: validators.sleepSoftDelete,
  }),
  'diet.create': defineAIActionTool({
    toolName: 'diet.create',
    label: '记录饮食',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['name'], {
      date: { type: 'string' },
      time: { type: 'string' },
      mealType: { type: 'string' },
      name: { type: 'string' },
      cost: { type: 'number' },
      tags: { type: 'array', items: { type: 'string' } },
      feeling: {
        type: 'string',
        enum: ['hungry', 'perfect', 'full', 'stuffed', 'greasy', 'light'],
      },
      icons: { type: 'array', items: { type: 'string' } },
    }),
    validateArguments: validators.dietCreate,
  }),
  'diet.softDelete': defineAIActionTool({
    toolName: 'diet.softDelete',
    label: '删除饮食记录',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['recordId'], {
      recordId: { type: 'string' },
    }),
    validateArguments: validators.dietSoftDelete,
  }),
  'water.setAmount': defineAIActionTool({
    toolName: 'water.setAmount',
    label: '记录饮水',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['amount'], {
      date: { type: 'string' },
      amount: { type: 'number' },
      time: { type: 'string' },
    }),
    validateArguments: validators.waterSetAmount,
  }),
  'water.softDeleteIntake': defineAIActionTool({
    toolName: 'water.softDeleteIntake',
    label: '删除饮水记录',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema([], {
      date: { type: 'string' },
      intakeId: { type: 'string' },
    }),
    validateArguments: validators.waterSoftDeleteIntake,
  }),
  'habit.checkIn': defineAIActionTool({
    toolName: 'habit.checkIn',
    label: '习惯打卡',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['habitId'], {
      habitId: { type: 'string' },
      date: { type: 'string' },
      value: { type: 'number' },
      note: { type: 'string' },
    }),
    validateArguments: validators.habitCheckIn,
  }),
  'habit.create': defineAIActionTool({
    toolName: 'habit.create',
    label: '新建习惯',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['title'], {
      title: { type: 'string' },
      goal: { type: 'number' },
      unit: { type: 'string' },
      type: { type: 'string', enum: ['count', 'boolean', 'time'] },
      timeOfDay: { type: 'string', enum: ['morning', 'afternoon', 'evening', 'any'] },
      frequency: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'custom'] },
          days: { type: 'array', items: { type: 'number' } },
          interval: { type: 'number' },
        },
      },
    }),
    validateArguments: validators.habitCreate,
  }),
  'habit.archive': defineAIActionTool({
    toolName: 'habit.archive',
    label: '归档习惯',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['habitId'], {
      habitId: { type: 'string' },
    }),
    validateArguments: validators.habitArchive,
  }),
  'focusLog.create': defineAIActionTool({
    toolName: 'focusLog.create',
    label: '补记专注',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['startTime', 'endTime'], {
      date: { type: 'string' },
      startTime: { type: 'string' },
      endTime: { type: 'string' },
      duration: { type: 'number' },
      tag: { type: 'string' },
      taskId: { type: 'string' },
      habitId: { type: 'string' },
    }),
    validateArguments: validators.focusLogCreate,
  }),
  'focusLog.delete': defineAIActionTool({
    toolName: 'focusLog.delete',
    label: '删除专注记录',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema([], {
      date: { type: 'string' },
      recordId: { type: 'string' },
    }),
    validateArguments: validators.focusLogDelete,
  }),
  'journal.appendDailySummary': defineAIActionTool({
    toolName: 'journal.appendDailySummary',
    label: '追加每日总结',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['date', 'appendText'], {
      date: { type: 'string' },
      appendText: { type: 'string' },
      showInLibrary: { type: 'boolean' },
    }),
    validateArguments: validators.journalAppendDailySummary,
  }),
  'weeklyReview.append': defineAIActionTool({
    toolName: 'weeklyReview.append',
    label: '追加周回顾',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['weekStartDate', 'appendText'], {
      weekStartDate: { type: 'string' },
      appendText: { type: 'string' },
      targetSection: { type: 'string' },
    }),
    validateArguments: validators.weeklyReviewAppend,
  }),
  'journal.replaceDay': defineAIActionTool({
    toolName: 'journal.replaceDay',
    label: '覆写当日总结',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['content'], {
      date: { type: 'string' },
      content: { type: 'string' },
      showInLibrary: { type: 'boolean' },
    }),
    validateArguments: validators.journalReplaceDay,
  }),
  'weeklyReview.replace': defineAIActionTool({
    toolName: 'weeklyReview.replace',
    label: '覆写周回顾',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['content'], {
      content: { type: 'string' },
      nextWeekPlan: { type: 'string' },
    }),
    validateArguments: validators.weeklyReviewReplace,
  }),
  'weeklyReview.softDelete': defineAIActionTool({
    toolName: 'weeklyReview.softDelete',
    label: '删除周回顾',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema([], {
      recordId: { type: 'string' },
    }),
    validateArguments: validators.weeklyReviewSoftDelete,
  }),
  'course.upsert': defineAIActionTool({
    toolName: 'course.upsert',
    label: '新建/更新课程',
    riskDefault: 'low',
    overwriteShape: 'array-replace',
    undo: { available: true },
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
            location: { type: 'string' },
            weekType: { type: 'string', enum: ['all', 'odd', 'even'] },
            startWeek: { type: 'number' },
            endWeek: { type: 'number' },
          },
        },
      },
    }),
    validateArguments: validators.courseUpsert,
  }),
  'course.softDelete': defineAIActionTool({
    toolName: 'course.softDelete',
    label: '删除课程',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['courseId'], {
      courseId: { type: 'string' },
    }),
    validateArguments: validators.courseSoftDelete,
  }),
  'semester.upsert': defineAIActionTool({
    toolName: 'semester.upsert',
    label: '新建/更新学期',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['name', 'startDate', 'totalWeeks'], {
      semesterId: { type: 'string' },
      name: { type: 'string' },
      startDate: { type: 'string' },
      totalWeeks: { type: 'number' },
      isCurrent: { type: 'boolean' },
    }),
    validateArguments: validators.semesterUpsert,
  }),
  'countdown.upsert': defineAIActionTool({
    toolName: 'countdown.upsert',
    label: '新建/更新倒计时',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['title', 'targetDate'], {
      countdownId: { type: 'string' },
      title: { type: 'string' },
      targetDate: { type: 'string' },
      category: { type: 'string' },
      color: { type: 'string' },
    }),
    validateArguments: validators.countdownUpsert,
  }),
  'countdown.softDelete': defineAIActionTool({
    toolName: 'countdown.softDelete',
    label: '删除倒计时',
    riskDefault: 'high',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['countdownId'], {
      countdownId: { type: 'string' },
    }),
    validateArguments: validators.countdownSoftDelete,
  }),
  'course.setException': defineAIActionTool({
    toolName: 'course.setException',
    label: '单次调课/停课',
    riskDefault: 'medium',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['courseId', 'date', 'action'], {
      courseId: { type: 'string' },
      date: { type: 'string' },
      action: { type: 'string', enum: ['cancel', 'modify', 'note'] },
      note: { type: 'string' },
      newStartTime: { type: 'string' },
      newEndTime: { type: 'string' },
      newLocation: { type: 'string' },
    }),
    validateArguments: validators.courseSetException,
  }),
  'progress.log': defineAIActionTool({
    toolName: 'progress.log',
    label: '记录项目进度',
    riskDefault: 'low',
    overwriteShape: 'none',
    undo: { available: true },
    argumentSchema: createObjectSchema(['taskId', 'value'], {
      taskId: { type: 'string' },
      value: { type: 'number' },
      date: { type: 'string' },
      mode: { type: 'string' },
      note: { type: 'string' },
    }),
    validateArguments: validators.progressLog,
  }),
  'blocked.sync': defineAIActionTool({
    toolName: 'blocked.sync',
    label: '同步类敏感操作',
    riskDefault: 'blocked',
    overwriteShape: 'none',
    undo: { available: false },
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  }),
  'blocked.account': defineAIActionTool({
    toolName: 'blocked.account',
    label: '账号类敏感操作',
    riskDefault: 'blocked',
    overwriteShape: 'none',
    undo: { available: false },
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  }),
  'blocked.apiKey': defineAIActionTool({
    toolName: 'blocked.apiKey',
    label: 'API Key 类敏感操作',
    riskDefault: 'blocked',
    overwriteShape: 'none',
    undo: { available: false },
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  }),
  'blocked.delete': defineAIActionTool({
    toolName: 'blocked.delete',
    label: '删除类敏感操作',
    riskDefault: 'blocked',
    overwriteShape: 'none',
    undo: { available: false },
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  }),
  'blocked.bulk': defineAIActionTool({
    toolName: 'blocked.bulk',
    label: '批量类敏感操作',
    riskDefault: 'blocked',
    overwriteShape: 'none',
    undo: { available: false },
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  }),
  'blocked.settings': defineAIActionTool({
    toolName: 'blocked.settings',
    label: '设置类敏感操作',
    riskDefault: 'blocked',
    overwriteShape: 'none',
    undo: { available: false },
    argumentSchema: createObjectSchema(['reason'], {
      reason: { type: 'string' },
    }),
  }),
} satisfies Record<string, AIActionDefinition>;

export const AI_ACTION_REGISTRY: Readonly<Record<string, AIActionDefinition>> =
  ACTION_REGISTRY_ENTRIES;

export const getAIActionDefinition = (
  toolName: string,
): AIActionDefinition | null =>
  Object.prototype.hasOwnProperty.call(ACTION_REGISTRY_ENTRIES, toolName)
    ? AI_ACTION_REGISTRY[toolName]
    : null;
