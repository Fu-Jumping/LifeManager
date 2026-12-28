import type { BridgeScope, ExternalRiskLevel } from '../../src/shared/externalAgentTypes';
import type { AgentToolRiskTier } from '../../src/types/aiAgent';
import {
  classifyWriteRisk,
  hasExplicitTierCFlagDeep as hasExplicitTierCFlagDeepCore,
} from '../ai/tools/riskPolicy';
import { isAllowedByBridgeScope } from './bridgeContract';

export interface ClassifyExternalRiskInput {
  toolName: string;
  args?: Record<string, unknown>;
  readOnly?: boolean;
  riskTier?: AgentToolRiskTier;
  overwritesExisting?: boolean;
  targetCount?: number;
  isProactiveSuggestion?: boolean;
}

export type ExternalRiskErrorCode = 'R3_FORBIDDEN' | 'SCOPE_INSUFFICIENT';

export class ExternalRiskError extends Error {
  readonly code: ExternalRiskErrorCode;
  readonly statusCode: number;
  readonly riskLevel: ExternalRiskLevel;
  readonly scope: BridgeScope;

  constructor(
    code: ExternalRiskErrorCode,
    riskLevel: ExternalRiskLevel,
    scope: BridgeScope,
    message: string,
  ) {
    super(message);
    this.name = 'ExternalRiskError';
    this.code = code;
    this.statusCode = 403;
    this.riskLevel = riskLevel;
    this.scope = scope;
  }
}

export const hasExplicitTierCFlagDeep = (
  value: unknown,
  _depth = 0,
  _visited = new WeakSet<object>(),
  maxDepth = 12,
): boolean => hasExplicitTierCFlagDeepCore(value, Math.max(0, maxDepth - _depth));

export const inferExternalTargetCount = (
  args?: Record<string, unknown>,
  explicitTargetCount?: number,
): number | undefined => {
  if (
    typeof explicitTargetCount === 'number'
    && Number.isFinite(explicitTargetCount)
    && explicitTargetCount >= 0
  ) {
    return Math.floor(explicitTargetCount);
  }
  if (!args) {
    return undefined;
  }
  let hasArray = false;
  let maxArrayLen = 0;
  for (const key of ['taskIds', 'items', 'records', 'entries'] as const) {
    const val = args[key];
    if (Array.isArray(val)) {
      hasArray = true;
      if (val.length > maxArrayLen) {
        maxArrayLen = val.length;
      }
    }
  }
  const validArgsTargetCount =
    typeof args.targetCount === 'number'
    && Number.isFinite(args.targetCount)
    && args.targetCount >= 0
      ? Math.floor(args.targetCount)
      : undefined;
  if (hasArray && validArgsTargetCount !== undefined) {
    return Math.max(maxArrayLen, validArgsTargetCount);
  }
  if (hasArray) {
    return maxArrayLen;
  }
  return validArgsTargetCount;
};

const DYNAMIC_OVERWRITE_CAPABLE_TOOLS = new Set([
  'sleep.upsert',
  'sleep.batch_upsert',
  'course.upsert',
  'countdown.upsert',
  'dietFavorite.upsert',
  'reflectionLetter.generate_or_save',
]);

/**
 * 将外部桌面客户端的工具调用分级为 R0–R3（唯一权威外部风险分类入口，严格委托 `riskPolicy.ts`）。
 *
 * 铁律：R3（tier_c 工具、敏感关键字或 hardDelete/clearAll/modifySecrets 参数标记）
 * 具有最高优先级，即使工具声明了 readOnly 也绝不可豁免。
 * 对于可能覆写已有记录的动态 upsert 工具，外部调用若未显式证明 `overwritesExisting === false`，
 * 一律按保守 R2 归类，防止 `write_r1` 令牌绕过覆写门禁。
 */
export const classifyExternalRisk = (
  input: ClassifyExternalRiskInput,
): ExternalRiskLevel => {
  const targetCount = inferExternalTargetCount(input.args, input.targetCount);
  const conservativeOverwrite =
    input.overwritesExisting !== undefined
      ? input.overwritesExisting
      : DYNAMIC_OVERWRITE_CAPABLE_TOOLS.has(input.toolName);
  const writeTier = classifyWriteRisk({
    toolName: input.toolName,
    args: input.args,
    isProactiveSuggestion: input.isProactiveSuggestion,
    targetCount,
    overwritesExisting: conservativeOverwrite,
  });

  if (
    input.riskTier === 'tier_c'
    || writeTier === 'tier_c'
    || hasExplicitTierCFlagDeep(input.args)
  ) {
    return 'R3';
  }

  if (input.readOnly === true || input.riskTier === 'read' || writeTier === 'read') {
    return 'R0';
  }

  if (input.riskTier === 'tier_b' || writeTier === 'tier_b') {
    return 'R2';
  }

  if (writeTier === 'tier_a' || input.riskTier === 'tier_a') {
    return 'R1';
  }

  return 'R2';
};

/**
 * 校验当前客户端令牌作用域是否允许执行对应风险等级的调用；R3 永久硬阻断。
 */
export const assertScopeAllowsExecution = (
  riskLevel: ExternalRiskLevel,
  scope: BridgeScope,
): void => {
  if (riskLevel === 'R3') {
    throw new ExternalRiskError(
      'R3_FORBIDDEN',
      riskLevel,
      scope,
      'R3 高危操作（硬删除、清库或隐私密钥修改）已永久禁止对外部智能体开放',
    );
  }

  if (!isAllowedByBridgeScope(riskLevel, scope)) {
    throw new ExternalRiskError(
      'SCOPE_INSUFFICIENT',
      riskLevel,
      scope,
      `当前令牌作用域（${scope}）不足以执行 ${riskLevel} 级操作，请在应用内协同中心提升权限后重试`,
    );
  }
};
