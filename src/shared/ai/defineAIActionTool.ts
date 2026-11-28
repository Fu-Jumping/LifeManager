import type { AIActionRiskLevel } from '../../types/ai';
import type {
  AIActionArgumentValidationContext,
  AIActionArgumentValidator,
} from './actionRegistryTypes';
/**
 * 统一工具合同（阶段 2，收敛 M8 的四份人工对齐事实来源）。
 *
 * 每个工具的 schema、参数校验、风险缺省、撤销能力、覆写形状元数据在此单一声明；
 * actionRegistry 的注册表是合同定义的投影，风险策略与执行器消费合同派生的信号——
 * 不再各自维护平行清单（此前 undoAvailable 硬编码、覆写形状只认动态旗标、
 * 校验与执行层再各抄一份宽容规则）。
 */
export type AIActionOverwriteShape =
  /** 参数不含整组替换语义（覆写旗标防御仍对所有工具生效）。 */
  | 'none'
  /** 集合字段显式提供（含空数组清空）即整组替换，按覆写形状升确认。 */
  | 'array-replace';

export interface AIActionToolDefinition {
  toolName: string;
  label: string;
  riskDefault: AIActionRiskLevel;
  argumentSchema: Record<string, unknown>;
  validateArguments?: AIActionArgumentValidator;
  /** 覆写形状元数据：风险策略据此识别「数组整体替换」这类静态形状。 */
  overwriteShape: AIActionOverwriteShape;
  /** 撤销能力声明：执行器全部非 blocked 工具分支构造 undoPayload，此处为唯一事实来源。 */
  undo: { available: boolean };
}

export const defineAIActionTool = (
  config: AIActionToolDefinition,
): AIActionToolDefinition => config;

/**
 * 「数组整体替换」语义的集合参数键（与 overwriteShape: 'array-replace' 的工具配合）。
 * 只收顶层集合键；嵌套数组（如 recurringRule.byDay）不在此列。
 */
export const ARRAY_REPLACE_ARGUMENT_KEYS: readonly string[] = ['schedule'];

export const isAIActionToolUndoable = (definition: AIActionToolDefinition | null): boolean =>
  definition?.undo.available === true;

export type { AIActionArgumentValidationContext, AIActionArgumentValidator };
