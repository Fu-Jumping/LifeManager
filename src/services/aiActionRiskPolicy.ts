import { getAIActionDefinition } from '../shared/ai/actionRegistry';
import type {
  AIActionExecutionMode,
  AIActionProposal,
  AIActionRiskLevel,
} from '../types/ai';

export interface AIActionRiskDecision {
  riskLevel: AIActionRiskLevel;
  executionMode: AIActionExecutionMode;
  reason: string;
}

export interface AIActionRiskDecisionOptions {
  undoAvailable?: boolean;
  externalDataUsed?: boolean;
}

type RiskOrderedLevel = Exclude<AIActionRiskLevel, 'blocked'>;

const RISK_ORDER: Record<RiskOrderedLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

const HIGH_CONFIDENCE_THRESHOLD = 0.85;

const BLOCKED_TOOL_KEYWORDS = [
  'delete',
  'remove',
  'bulk',
  'sync',
  'account',
  'apikey',
  'settings',
  'setting',
];

const hasBlockedToolKeyword = (toolName: string): boolean => {
  const normalized = toolName.toLowerCase().replace(/[-_.\s]/g, '');
  return BLOCKED_TOOL_KEYWORDS.some((keyword) => normalized.includes(keyword));
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const readRecordProperty = (
  value: unknown,
  key: string,
): unknown => (isRecord(value) ? value[key] : undefined);

const hasNonEmptyString = (
  value: unknown,
  key: string,
): boolean => {
  const property = readRecordProperty(value, key);
  return typeof property === 'string' && property.trim().length > 0;
};

const isMultiTargetArray = (value: unknown): boolean =>
  Array.isArray(value) && value.length > 1;

const hasBulkArguments = (args: unknown): boolean => {
  if (!isRecord(args)) {
    return false;
  }

  return [
    'ids',
    'taskIds',
    'targetIds',
    'targets',
  ].some((key) => isMultiTargetArray(args[key]));
};

const hasOverwriteShape = (args: unknown): boolean => {
  if (!isRecord(args)) {
    return false;
  }

  if (args.overwrite === true || args.mode === 'overwrite') {
    return true;
  }

  const changes = args.changes;
  return isRecord(changes)
    && (changes.overwrite === true || changes.mode === 'overwrite');
};

const hasValidArgumentsForTool = (
  toolName: string,
  args: unknown,
  targetRefs: Pick<AIActionProposal, 'targetRefs'>['targetRefs'],
): boolean => {
  if (!isRecord(args)) {
    return false;
  }

  if (toolName === 'task.markStatus') {
    return hasNonEmptyString(args, 'taskId') && hasNonEmptyString(args, 'status');
  }

  if (toolName === 'task.updateFields') {
    if (!isRecord(args.changes)) {
      return false;
    }

    if (hasNonEmptyString(args, 'taskId')) {
      return true;
    }

    return hasNonEmptyString(args, 'targetHint') && targetRefs.length > 1;
  }

  if (toolName === 'journal.appendDailySummary') {
    return hasNonEmptyString(args, 'appendText');
  }

  if (toolName === 'weeklyReview.append') {
    return hasNonEmptyString(args, 'appendText');
  }

  return true;
};

const maxRiskLevel = (
  proposalRisk: AIActionRiskLevel,
  defaultRisk: AIActionRiskLevel,
): AIActionRiskLevel => {
  if (proposalRisk === 'blocked' || defaultRisk === 'blocked') {
    return 'blocked';
  }

  return RISK_ORDER[proposalRisk] >= RISK_ORDER[defaultRisk]
    ? proposalRisk
    : defaultRisk;
};

const createDecision = (
  riskLevel: AIActionRiskLevel,
  executionMode: AIActionExecutionMode,
  reason: string,
): AIActionRiskDecision => ({
  riskLevel,
  executionMode,
  reason,
});

export const decideAIActionExecutionMode = (
  proposal: Pick<
    AIActionProposal,
    'toolName' | 'riskLevel' | 'confidence' | 'targetRefs'
  > & {
    arguments?: unknown;
  },
  options: AIActionRiskDecisionOptions = {},
): AIActionRiskDecision => {
  if (hasBlockedToolKeyword(proposal.toolName)) {
    return createDecision('blocked', 'blocked', '敏感工具名称默认阻断');
  }

  const definition = getAIActionDefinition(proposal.toolName);
  if (!definition) {
    return createDecision('blocked', 'blocked', '未注册工具默认阻断');
  }

  if (
    'arguments' in proposal
    && !hasValidArgumentsForTool(proposal.toolName, proposal.arguments, proposal.targetRefs)
  ) {
    return createDecision('blocked', 'blocked', '动作参数不符合本地工具合同');
  }

  if (hasBulkArguments(proposal.arguments)) {
    return createDecision('blocked', 'blocked', '批量目标动作默认阻断');
  }

  const argumentRisk: AIActionRiskLevel = hasOverwriteShape(proposal.arguments)
    ? 'high'
    : 'low';
  const riskLevel = maxRiskLevel(
    maxRiskLevel(proposal.riskLevel, definition.riskDefault),
    argumentRisk,
  );
  if (riskLevel === 'blocked') {
    return createDecision('blocked', 'blocked', '工具注册表要求阻断');
  }

  if (riskLevel === 'high') {
    return createDecision('high', 'confirm', '高风险动作需要用户确认');
  }

  if (riskLevel === 'medium') {
    return createDecision('medium', 'confirm', '中风险动作需要用户确认');
  }

  if (proposal.confidence < HIGH_CONFIDENCE_THRESHOLD) {
    return createDecision('low', 'confirm', '模型置信度不足，需要用户确认');
  }

  if (proposal.targetRefs.length > 1) {
    return createDecision('low', 'confirm', '命中多个目标，需要用户确认');
  }

  if (options.externalDataUsed) {
    return createDecision('low', 'confirm', '外部搜索结果参与写动作，需要用户确认');
  }

  if (!options.undoAvailable) {
    return createDecision('low', 'confirm', '缺少撤销能力，需要用户确认');
  }

  if (definition.requiresUndoForAuto && !options.undoAvailable) {
    return createDecision('low', 'confirm', '自动执行需要撤销能力');
  }

  return createDecision('low', 'auto', '低风险、高置信度且可撤销');
};
