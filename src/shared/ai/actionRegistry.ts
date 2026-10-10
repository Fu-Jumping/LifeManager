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
