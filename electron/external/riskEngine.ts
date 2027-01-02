import type { BridgeScope, ExternalRiskLevel } from '../../src/shared/externalAgentTypes';
import type { AgentToolRiskTier } from '../../src/types/aiAgent';
import {
  classifyWriteRisk,
  findSensitiveSettingsField,
  hasAiPermissionToggleMutation,
} from '../ai/tools/riskPolicy';
import { isAllowedByBridgeScope } from './bridgeContract';
import { resolveInternalToolName } from './toolNaming';

export interface ClassifyExternalRiskInput {
  toolName: string;
  args?: Record<string, unknown>;
  readOnly?: boolean;
  riskTier?: AgentToolRiskTier;
  overwritesExisting?: boolean;
  targetCount?: number;
  isProactiveSuggestion?: boolean;
}

export type ExternalRiskErrorCode =
  | 'R3_FORBIDDEN'
  | 'SCOPE_INSUFFICIENT'
  | 'EXPORT_SCOPE_REQUIRED';

export interface ExternalToolAccessProfile {
  riskLevel: ExternalRiskLevel;
  requiresExportScope: boolean;
  requiresWriteLease: boolean;
}

const EXPORT_ACTION_TOOLS = new Set<string>([
  'summary.export_image',
]);

const DYNAMIC_OVERWRITE_CAPABLE_TOOLS = new Set([
  'sleep.upsert',
  'sleep.batch_upsert',
  'course.upsert',
  'countdown.upsert',
  'dietFavorite.upsert',
  'reflectionLetter.generate_or_save',
]);

const KNOWN_RISK_TOOL_NAMES = [
  ...EXPORT_ACTION_TOOLS,
  'settings.update_public',
  ...DYNAMIC_OVERWRITE_CAPABLE_TOOLS,
] as const;

const normalizeRiskToolName = (toolName: string): string =>
  resolveInternalToolName(toolName.trim(), KNOWN_RISK_TOOL_NAMES);

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const hasExternalForbiddenSettingsMutation = (
  args?: Record<string, unknown>,
): boolean => {
  if (hasAiPermissionToggleMutation(args) || findSensitiveSettingsField(args) !== null) {
    return true;
  }
  if (!isPlainRecord(args)) {
    return false;
  }
  const candidates = isPlainRecord(args.patch) ? [args.patch, args] : [args];
  for (const candidate of candidates) {
    if (isPlainRecord(candidate.focus) && candidate.focus.lock !== undefined) {
      return true;
    }
    if (
      isPlainRecord(candidate.ai)
      && candidate.ai.externalFocusDeferralPolicy !== undefined
    ) {
      return true;
    }
  }
  return false;
};

/**
 * 判断工具是否为需要独立 `export` 权限（`allowExport`）控制的导出动作工具。
 */
export const isExportActionTool = (toolName: string): boolean =>
  EXPORT_ACTION_TOOLS.has(normalizeRiskToolName(toolName));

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

const scanExplicitTierCFlagDeep = (
  value: unknown,
  depth: number,
  visited: WeakSet<object>,
  maxDepth: number,
): boolean => {
  if (!value || typeof value !== 'object') {
    return false;
  }
  if (depth > maxDepth) {
    // 超过递归扫描深度上限时 fail-closed，避免深层嵌套绕过 R3 高危标记拦截。
    return true;
  }
  if (visited.has(value)) {
    return false;
  }
  visited.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      if (scanExplicitTierCFlagDeep(item, depth + 1, visited, maxDepth)) {
        return true;
      }
    }
    return false;
  }

  if (value instanceof Map) {
    for (const [key, entryValue] of value.entries()) {
      if (
        scanExplicitTierCFlagDeep(key, depth + 1, visited, maxDepth)
        || scanExplicitTierCFlagDeep(entryValue, depth + 1, visited, maxDepth)
      ) {
        return true;
      }
    }
    return false;
  }

  if (value instanceof Set) {
    for (const item of value.values()) {
      if (scanExplicitTierCFlagDeep(item, depth + 1, visited, maxDepth)) {
        return true;
      }
    }
    return false;
  }

  if (value instanceof Date || value instanceof RegExp) {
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
    if (
      nested
      && typeof nested === 'object'
      && scanExplicitTierCFlagDeep(nested, depth + 1, visited, maxDepth)
    ) {
      return true;
    }
  }

  return false;
};

export const hasExplicitTierCFlagDeep = (
  value: unknown,
  depth = 0,
  visited = new WeakSet<object>(),
  maxDepth = 12,
): boolean => scanExplicitTierCFlagDeep(value, depth, visited, maxDepth);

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
  const normalizedToolName = normalizeRiskToolName(input.toolName);
  const targetCount = inferExternalTargetCount(input.args, input.targetCount);
  const conservativeOverwrite =
    input.overwritesExisting !== undefined
      ? input.overwritesExisting
      : DYNAMIC_OVERWRITE_CAPABLE_TOOLS.has(normalizedToolName);
  const writeTier = classifyWriteRisk({
    toolName: normalizedToolName,
    args: input.args,
    isProactiveSuggestion: input.isProactiveSuggestion,
    targetCount,
    overwritesExisting: conservativeOverwrite,
  });

  if (
    input.riskTier === 'tier_c'
    || writeTier === 'tier_c'
    || hasExplicitTierCFlagDeep(input.args)
    || (
      normalizedToolName === 'settings.update_public'
      && hasExternalForbiddenSettingsMutation(input.args)
    )
  ) {
    return 'R3';
  }

  if (isExportActionTool(normalizedToolName)) {
    return 'R0';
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
 * 统一解析外部工具的访问剖面：
 * - `summary.export_image` 归类为 `{ riskLevel: 'R0', requiresExportScope: true, requiresWriteLease: false }`
 *   （正交于 DB 写权限，不锁定桌面端、不申请写租约，但必须显式开启 `allowExport`）；
 * - `summary.get_export_payload` 等只读工具归类为 `{ riskLevel: 'R0', requiresExportScope: false, requiresWriteLease: false }`；
 * - R1 / R2 写工具要求对应写作用域并申请独占写租约；
 * - R3 永久禁区。
 */
export const classifyExternalToolAccess = (
  input: ClassifyExternalRiskInput,
): ExternalToolAccessProfile => {
  const riskLevel = classifyExternalRisk(input);
  if (riskLevel === 'R3') {
    return {
      riskLevel: 'R3',
      requiresExportScope: false,
      requiresWriteLease: false,
    };
  }
  if (isExportActionTool(input.toolName)) {
    return {
      riskLevel: 'R0',
      requiresExportScope: true,
      requiresWriteLease: false,
    };
  }
  return {
    riskLevel,
    requiresExportScope: false,
    requiresWriteLease: riskLevel === 'R1' || riskLevel === 'R2',
  };
};

/**
 * 校验外部客户端是否已开启独立的总结图导出权限（`allowExport`）。
 */
export const assertExportScopeAllowed = (
  allowExport: boolean | undefined,
  scope: BridgeScope,
): void => {
  if (allowExport !== true) {
    throw new ExternalRiskError(
      'EXPORT_SCOPE_REQUIRED',
      'R0',
      scope,
      '当前外部客户端未开启「允许导出总结图」权限（EXPORT_SCOPE_REQUIRED），请在应用内外部桌面 AI 协同中心显式开启后重试',
    );
  }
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
