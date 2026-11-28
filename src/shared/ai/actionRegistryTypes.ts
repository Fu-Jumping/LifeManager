/** 工具参数校验器类型（自 actionRegistry 抽出，供统一工具合同与注册表共享，避免循环依赖）。 */
export interface AIActionArgumentValidationContext {
  targetRefs: unknown[];
}

export type AIActionArgumentValidator = (
  args: Record<string, unknown>,
  context: AIActionArgumentValidationContext,
) => boolean;
