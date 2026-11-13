import { describe, expect, it } from 'vitest';
import { AI_ACTION_REGISTRY } from './actionRegistry';
import {
  AI_ACTION_TASK_PATCH_KEYS,
  AI_ACTION_TASK_RECURRING_KEYS,
} from '../../services/aiActionExecutor';
import type { AIActionRiskLevel } from '../../types/ai';

const EXPECTED_ACTIVE_TOOLS = [
  'task.markStatus',
  'task.updateFields',
  'journal.appendDailySummary',
  'weeklyReview.append',
  'countdown.softDelete',
  'course.setException',
];

const EXPECTED_BLOCKED_TOOLS = [
  'blocked.sync',
  'blocked.account',
  'blocked.apiKey',
  'blocked.delete',
  'blocked.bulk',
  'blocked.settings',
];

const VALID_RISK_LEVELS: AIActionRiskLevel[] = ['low', 'medium', 'high', 'blocked'];

// 契约面：每个可执行工具的顶层参数集合，与 aiActionExecutor 对应执行分支
// 实际读取的参数一一对应。新增 schema 字段必须先有 executor 消费面。
const EXECUTOR_ARGUMENT_SURFACE: Record<string, ReadonlySet<string>> = {
  'task.markStatus': new Set(['taskId', 'status']),
  'task.updateFields': new Set(['taskId', 'targetHint', 'changes']),
  'task.create': new Set([
    'title',
    'description',
    'planDate',
    'estimatedTime',
    'startTime',
    'endTime',
    'quadrant',
    'scene',
    'dateMode',
    'recurringRule',
    // 2026-11-10 G3 立项①：候选确认的周期原短语（executor task.create 消费透传）。
    'recurringPhrase',
    // H5 审计化：候选卡确认的合成提案透传字段（executor task.create 消费）。
    'isDailyPlan',
    'color',
    'status',
    // 2026-11-11 R2：有限区间任务（executor task.create 消费 → 候选 dateRange）。
    'startDate',
    'endDate',
    'dateRangePhrase',
  ]),
  'task.softDelete': new Set(['taskId']),
  'sleep.upsert': new Set([
    'date',
    'bedtime',
    'wakeTime',
    'quality',
    'note',
    'tags',
    'sleepLatencyMinutes',
    'nightAwakenings',
    'wakeEnergy',
    'naps',
  ]),
  'sleep.softDelete': new Set(['date', 'recordId']),
  'diet.create': new Set(['date', 'time', 'mealType', 'name', 'cost', 'tags', 'feeling', 'icons']),
  'diet.softDelete': new Set(['recordId']),
  'water.setAmount': new Set(['date', 'amount', 'time']),
  'water.softDeleteIntake': new Set(['date', 'intakeId']),
  'habit.checkIn': new Set(['habitId', 'date', 'value', 'note']),
  'habit.create': new Set(['title', 'goal', 'unit', 'type', 'timeOfDay', 'frequency']),
  'habit.archive': new Set(['habitId']),
  'focusLog.create': new Set(['date', 'startTime', 'endTime', 'duration', 'tag', 'taskId', 'habitId']),
  'focusLog.delete': new Set(['date', 'recordId']),
  'journal.appendDailySummary': new Set(['date', 'appendText', 'showInLibrary']),
  'weeklyReview.append': new Set(['weekStartDate', 'appendText', 'targetSection']),
  'journal.replaceDay': new Set(['date', 'content', 'showInLibrary']),
  'weeklyReview.replace': new Set(['content', 'nextWeekPlan']),
  'weeklyReview.softDelete': new Set(['recordId']),
  'course.upsert': new Set(['courseId', 'name', 'teacher', 'location', 'color', 'schedule']),
  'course.softDelete': new Set(['courseId']),
  'course.setException': new Set([
    'courseId',
    'date',
    'action',
    'note',
    'newStartTime',
    'newEndTime',
    'newLocation',
  ]),
  'semester.upsert': new Set(['semesterId', 'name', 'startDate', 'totalWeeks', 'isCurrent']),
  'countdown.upsert': new Set(['countdownId', 'title', 'targetDate', 'category', 'color']),
  'countdown.softDelete': new Set(['countdownId']),
  'progress.log': new Set(['taskId', 'value', 'date', 'mode', 'note']),
};

const getSchemaProperties = (
  argumentSchema: Record<string, unknown>,
): Record<string, unknown> => {
  const properties = (argumentSchema as { properties?: unknown }).properties;
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) {
    throw new Error('argument schema is missing properties');
  }
  return properties as Record<string, unknown>;
};

describe('AI_ACTION_REGISTRY', () => {
  it('includes the first executable LifeManager action tools', () => {
    expect(Object.keys(AI_ACTION_REGISTRY)).toEqual(
      expect.arrayContaining(EXPECTED_ACTIVE_TOOLS),
    );
  });

  it('includes blocked placeholders for sensitive action families', () => {
    expect(Object.keys(AI_ACTION_REGISTRY)).toEqual(
      expect.arrayContaining(EXPECTED_BLOCKED_TOOLS),
    );
    for (const toolName of EXPECTED_BLOCKED_TOOLS) {
      expect(AI_ACTION_REGISTRY[toolName]?.riskDefault).toBe('blocked');
    }
  });

  it('defines the minimum contract for every registered action', () => {
    for (const [toolName, definition] of Object.entries(AI_ACTION_REGISTRY)) {
      expect(definition.toolName).toBe(toolName);
      expect(definition.label.length).toBeGreaterThan(0);
      expect(VALID_RISK_LEVELS).toContain(definition.riskDefault);
      expect(definition.undo).toEqual({ available: expect.any(Boolean) });
      expect(['none', 'array-replace']).toContain(definition.overwriteShape);
      expect(definition.argumentSchema).toEqual(
        expect.objectContaining({
          type: 'object',
          required: expect.any(Array),
          properties: expect.any(Object),
        }),
      );
    }
  });

  it('keeps every executable argument schema within the executor write surface (contract)', () => {
    const undeclared: string[] = [];
    for (const [toolName, definition] of Object.entries(AI_ACTION_REGISTRY)) {
      // blocked.* 是占位工具，没有 executor 执行分支，不参与该契约。
      if (definition.riskDefault === 'blocked') {
        continue;
      }

      const surface = EXECUTOR_ARGUMENT_SURFACE[toolName];
      if (!surface) {
        undeclared.push(toolName);
        continue;
      }

      const properties = getSchemaProperties(definition.argumentSchema);
      for (const key of Object.keys(properties)) {
        expect(surface.has(key), `${toolName} schema field "${key}" has no executor consumer`).toBe(true);
      }

      if (toolName === 'task.updateFields') {
        const changesProperties = getSchemaProperties(
          properties.changes as Record<string, unknown>,
        );
        for (const key of Object.keys(changesProperties)) {
          expect(
            [...AI_ACTION_TASK_PATCH_KEYS, ...AI_ACTION_TASK_RECURRING_KEYS],
            `${toolName} changes field "${key}" is not in the executor task patch whitelist`,
          ).toContain(key);
        }
      }
    }

    expect(undeclared).toEqual([]);
  });

  it('pins task.create date fields against the recurring data model', () => {
    const createProperties = getSchemaProperties(
      AI_ACTION_REGISTRY['task.create'].argumentSchema,
    );
    expect(createProperties.dateMode).toMatchObject({
      type: 'string',
      enum: ['single', 'recurring', 'range'],
    });
    expect(createProperties.recurringRule).toMatchObject({ type: 'object' });

    const updateProperties = getSchemaProperties(
      AI_ACTION_REGISTRY['task.updateFields'].argumentSchema,
    );
    const updateChanges = getSchemaProperties(
      updateProperties.changes as Record<string, unknown>,
    );
    expect(updateChanges.dateMode).toMatchObject({
      type: 'string',
      enum: ['single', 'recurring'],
    });
    expect(updateChanges.recurringRule).toMatchObject({ type: 'object' });
  });

  // 2026-11-11 R2：有限区间任务（dateMode:'range'）在 task.create 层就要求
  // 「起止成对 + ISO 日期 + 不倒置」，否则落库会退化成单日任务。
  it('validates finite date ranges on task.create before they reach the command layer', () => {
    const validator = AI_ACTION_REGISTRY['task.create'].validateArguments;
    expect(validator).toBeDefined();
    if (!validator) {
      return;
    }

    const context = { targetRefs: [] };
    expect(validator({
      title: '去杭州出差',
      dateMode: 'range',
      startDate: '2026-11-12',
      endDate: '2026-11-15',
    }, context)).toBe(true);

    // 缺端点：range 语义不完整，必须拒绝。
    expect(validator({ title: '去杭州出差', dateMode: 'range' }, context)).toBe(false);
    expect(validator({
      title: '去杭州出差',
      dateMode: 'range',
      startDate: '2026-11-12',
    }, context)).toBe(false);

    // 非 ISO 起止（模型自算的中文日期）必须拒绝。
    expect(validator({
      title: '去杭州出差',
      dateMode: 'range',
      startDate: '11月12日',
      endDate: '11月15日',
    }, context)).toBe(false);

    // 端点倒置必须拒绝。
    expect(validator({
      title: '去杭州出差',
      dateMode: 'range',
      startDate: '2026-11-15',
      endDate: '2026-11-12',
    }, context)).toBe(false);

    // 周期与区间互斥：周期模式不得混入区间字段。
    expect(validator({
      title: '跑步',
      dateMode: 'recurring',
      recurringRule: { frequency: 'daily', interval: 1 },
      startDate: '2026-11-12',
      endDate: '2026-11-15',
    }, context)).toBe(false);

    // 单日任务与周期任务的既有路径不受影响。
    expect(validator({ title: '写周报' }, context)).toBe(true);
    expect(validator({
      title: '跑步',
      dateMode: 'recurring',
      recurringRule: { frequency: 'daily', interval: 1 },
    }, context)).toBe(true);
  });

  it('exposes the extended sleep and diet write surfaces', () => {
    const sleepProperties = getSchemaProperties(AI_ACTION_REGISTRY['sleep.upsert'].argumentSchema);
    for (const key of ['tags', 'sleepLatencyMinutes', 'nightAwakenings', 'wakeEnergy', 'naps']) {
      expect(sleepProperties).toHaveProperty(key);
    }

    const dietProperties = getSchemaProperties(AI_ACTION_REGISTRY['diet.create'].argumentSchema);
    for (const key of ['tags', 'feeling', 'icons']) {
      expect(dietProperties).toHaveProperty(key);
    }
    expect((dietProperties.feeling as { enum?: string[] }).enum).toEqual([
      'hungry',
      'perfect',
      'full',
      'stuffed',
      'greasy',
      'light',
    ]);
  });

  it('registers countdown soft delete as high-risk undoable action', () => {
    const definition = AI_ACTION_REGISTRY['countdown.softDelete'];
    expect(definition).toMatchObject({
      riskDefault: 'high',
      undo: { available: true }, overwriteShape: 'none',
    });
    expect(Object.keys(getSchemaProperties(definition.argumentSchema))).toEqual(['countdownId']);
  });

  it('registers course.setException as a confirmed medium-risk action', () => {
    const definition = AI_ACTION_REGISTRY['course.setException'];
    expect(definition).toMatchObject({
      riskDefault: 'medium',
      undo: { available: true }, overwriteShape: 'none',
    });
    const properties = getSchemaProperties(definition.argumentSchema);
    expect((properties.action as { enum?: string[] }).enum).toEqual(['cancel', 'modify', 'note']);
  });

  // 能力#2：课程节次工具字段面对齐 CourseSchedule 数据模型（教室 + 单双周 + 周区间）。
  it('exposes per-slot location and week-range fields on course.upsert schedule', () => {
    const properties = getSchemaProperties(AI_ACTION_REGISTRY['course.upsert'].argumentSchema);
    const schedule = properties.schedule as { items?: { properties?: Record<string, unknown> } };
    const slotProperties = schedule.items?.properties;
    expect(slotProperties).toBeDefined();
    expect(slotProperties?.location).toMatchObject({ type: 'string' });
    expect(slotProperties?.weekType).toMatchObject({
      type: 'string',
      enum: ['all', 'odd', 'even'],
    });
    expect(slotProperties?.startWeek).toMatchObject({ type: 'number' });
    expect(slotProperties?.endWeek).toMatchObject({ type: 'number' });
  });

  it('accepts a course.upsert schedule slot with location and week range, rejecting bad weekType', () => {
    const validator = AI_ACTION_REGISTRY['course.upsert'].validateArguments;
    expect(validator).toBeDefined();
    if (!validator) {
      return;
    }

    const context = { targetRefs: [] };
    expect(validator({
      name: '高等数学',
      schedule: [
        { dayOfWeek: 1, startTime: '08:00', endTime: '09:40', location: '教三 201', weekType: 'odd', startWeek: 1, endWeek: 8 },
      ],
    }, context)).toBe(true);
    // 全部新字段可缺省（缺省保持现默认 all/1/totalWeeks）。
    expect(validator({
      name: '高等数学',
      schedule: [{ dayOfWeek: 3, startTime: '14:00', endTime: '15:40' }],
    }, context)).toBe(true);
    expect(validator({
      name: '高等数学',
      schedule: [{ dayOfWeek: 1, weekType: 'sometimes' }],
    }, context)).toBe(false);
  });

  // 能力#3：习惯创建工具字段面对齐候选合同（类型 / 频率 / 时段），缺省保持 count/daily。
  it('exposes type, frequency and timeOfDay on habit.create', () => {
    const properties = getSchemaProperties(AI_ACTION_REGISTRY['habit.create'].argumentSchema);
    expect(properties.type).toMatchObject({
      type: 'string',
      enum: ['count', 'boolean', 'time'],
    });
    expect(properties.goal).toMatchObject({ type: 'number' });
    expect(properties.unit).toMatchObject({ type: 'string' });
    expect(properties.timeOfDay).toMatchObject({
      type: 'string',
      enum: ['morning', 'afternoon', 'evening', 'any'],
    });
    expect(properties.frequency).toMatchObject({ type: 'object' });
  });

  it('accepts habit.create frequency shapes and rejects incomplete ones', () => {
    const validator = AI_ACTION_REGISTRY['habit.create'].validateArguments;
    expect(validator).toBeDefined();
    if (!validator) {
      return;
    }

    const context = { targetRefs: [] };
    expect(validator({ title: '喝水' }, context)).toBe(true);
    expect(validator({
      title: '读书',
      type: 'time',
      goal: 30,
      unit: '分钟',
      timeOfDay: 'evening',
    }, context)).toBe(true);
    expect(validator({
      title: '健身',
      frequency: { type: 'weekly', days: [1, 3, 5] },
    }, context)).toBe(true);
    expect(validator({
      title: '复盘',
      frequency: { type: 'custom', interval: 2 },
    }, context)).toBe(true);
    // weekly 缺 days / custom 缺 interval 时拒绝（对齐候选侧 assertHabitFrequencyIsComplete）。
    expect(validator({ title: '健身', frequency: { type: 'weekly' } }, context)).toBe(false);
    expect(validator({ title: '复盘', frequency: { type: 'custom' } }, context)).toBe(false);
    expect(validator({
      title: '阅读',
      type: 'count',
      frequency: { type: 'unknown-shape' },
    }, context)).toBe(false);
  });
});
