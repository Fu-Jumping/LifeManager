import type { BridgeScope, ExternalRiskLevel } from '../../src/shared/externalAgentTypes';
import { classifyWriteRisk } from '../ai/tools/hitlGate';
import { isAllowedByBridgeScope } from './bridgeContract';

export interface ClassifyExternalRiskInput {
  toolName: string;
  args?: Record<string, unknown>;
  readOnly?: boolean;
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

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const hasExplicitTierCFlagDeep = (
  value: unknown,
  depth = 0,
  visited = new WeakSet<object>(),
  maxDepth = 12,
): boolean => {
  if (depth > maxDepth || !value || typeof value !== 'object') {
    return false;
  }
  if (visited.has(value)) {
    return false;
  }
  visited.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasExplicitTierCFlagDeep(item, depth + 1, visited, maxDepth)) {
        return true;
      }
    }
    return false;
  }

  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    value.hardDelete === true
    || value.clearAll === true
    || value.modifySecrets === true
  ) {
    return true;
  }
  for (const nested of Object.values(value)) {
    if (nested && typeof nested === 'object' && hasExplicitTierCFlagDeep(nested, depth + 1, visited, maxDepth)) {
      return true;
    }
  }
  return false;
};

/**
 * 将外部桌面客户端的工具调用分级为 R0–R3。
 *
 * 铁律：R3（tier_c 工具、敏感关键字或 hardDelete/clearAll/modifySecrets 参数标记）
 * 具有最高优先级，即使工具声明了 readOnly 也绝不可豁免。
 */
export const classifyExternalRisk = (
  input: ClassifyExternalRiskInput,
): ExternalRiskLevel => {
  const writeTier = classifyWriteRisk({
    toolName: input.toolName,
    args: input.args,
    isProactiveSuggestion: input.isProactiveSuggestion,
    targetCount: input.targetCount,
    overwritesExisting: input.overwritesExisting,
  });

  if (writeTier === 'tier_c' || hasExplicitTierCFlagDeep(input.args)) {
    return 'R3';
  }

  if (input.readOnly === true) {
    return 'R0';
  }

  if (writeTier === 'tier_a') {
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
