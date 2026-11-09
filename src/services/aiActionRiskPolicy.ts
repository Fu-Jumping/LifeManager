import { getAIActionDefinition } from '../shared/ai/actionRegistry';
import { ARRAY_REPLACE_ARGUMENT_KEYS } from '../shared/ai/defineAIActionTool';
import { parseDateKey } from '../shared/ai/datePhraseLexicon';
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
  /**
   * 显式强制 confirm 理由（如打卡缺数值）。提供时低风险决策不再落 auto，
   * 保证「缺数值必须确认」这类 builder 层治理不会被低风险自动执行穿透。
   */
  forceConfirmReason?: string;
  /**
   * 当前日期锚点（YYYY-MM-DD，包2 G4 过去日期防线）。提供且合法时：
   * task.updateFields 将计划日期改到过去 → confirm（A08 口径：改期到过去
   * 不得静默执行）。缺省时规则跳过（旧调用方 / 无锚点场景行为不变）。
   */
  activeDate?: string;
}

type RiskOrderedLevel = Exclude<AIActionRiskLevel, 'blocked'>;

const RISK_ORDER: Record<RiskOrderedLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

const HIGH_CONFIDENCE_THRESHOLD = 0.85;

// 永久阻断关键词只覆盖硬边界动作族（硬删/清空/批量/同步/账号/Key/设置）。
// 软删除等已显式注册的动作不再按 delete 关键词一刀切，风险由注册表 riskDefault 决定。
const BLOCKED_TOOL_KEYWORDS = [
  'harddelete',
  'permanently',
  'clear',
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

// 阶段 2（统一工具合同）：数组整体替换语义由合同 overwriteShape 元数据声明
// （当前唯一 'array-replace' 工具是 course.upsert）；覆写旗标（overwrite:true /
// mode:'overwrite'）是模型可能注入的动态形状，作为防御对所有工具保持运行时检查。
const hasOverwriteShape = (
  args: unknown,
  definition: { overwriteShape?: string } | null,
): boolean => {
  if (!isRecord(args)) {
    return false;
  }

  if (args.overwrite === true || args.mode === 'overwrite') {
    return true;
  }

  const changes = args.changes;
  if (isRecord(changes)
    && (changes.overwrite === true || changes.mode === 'overwrite')) {
    return true;
  }

  return definition?.overwriteShape === 'array-replace'
    && ARRAY_REPLACE_ARGUMENT_KEYS.some((key) => Array.isArray(args[key]));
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

// 包2 G4：task.updateFields 的 changes.planDate 是否指向锚点之前的日期。
// 仅认合法 ISO 日期；参数形状异常一律视为不触发（交由参数合同校验负责）。
const isPastDatePlanChange = (
  toolName: string,
  args: unknown,
  activeDate: string,
): boolean => {
  if (toolName !== 'task.updateFields' || !isRecord(args) || !isRecord(args.changes)) {
    return false;
  }
  const planDate = args.changes.planDate;
  if (typeof planDate !== 'string' || !parseDateKey(planDate.trim()) || !parseDateKey(activeDate)) {
    return false;
  }
  return planDate.trim() < activeDate;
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
    && (!isRecord(proposal.arguments)
      || (
        definition.validateArguments
        && !definition.validateArguments(proposal.arguments, {
          targetRefs: proposal.targetRefs,
        }))
    )
  ) {
    return createDecision('blocked', 'blocked', '动作参数不符合本地工具合同');
  }

  if (hasBulkArguments(proposal.arguments)) {
    return createDecision('blocked', 'blocked', '批量目标动作默认阻断');
  }

  const argumentRisk: AIActionRiskLevel = hasOverwriteShape(proposal.arguments, definition)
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

  // 包2 G4 过去日期防线：改期目标在过去语义低置信（可能是补记，也可能是理解
  // 错误），一律升级为确认，不做自动执行。锚点缺省时跳过（向后兼容）。
  if (options.activeDate && isPastDatePlanChange(proposal.toolName, proposal.arguments, options.activeDate)) {
    return createDecision('low', 'confirm', '目标日期在过去，需要用户确认');
  }

  if (!options.undoAvailable) {
    return createDecision('low', 'confirm', '缺少撤销能力，需要用户确认');
  }

  // M7（2026-10-28 高危速修）：删除恒假死分支 requiresUndoForAuto && !undoAvailable——
  // 上方 !undoAvailable 已单独成立同语义防线；调用点传入真实撤销信号后，该防线
  // 就是「自动执行仅限可撤销」的实际执行者。

  if (options.forceConfirmReason) {
    return createDecision('low', 'confirm', options.forceConfirmReason);
  }

  return createDecision('low', 'auto', '低风险、高置信度且可撤销');
};
