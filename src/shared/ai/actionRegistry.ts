import type { AIActionRiskLevel } from '../../types/ai';

export interface AIActionDefinition {
  toolName: string;
  label: string;
  riskDefault: AIActionRiskLevel;
  requiresUndoForAuto: boolean;
  argumentSchema: Record<string, unknown>;
}

const createObjectSchema = (
  required: string[],
  properties: Record<string, unknown>,
): Record<string, unknown> => ({
  type: 'object',
  required,
  properties,
});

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
