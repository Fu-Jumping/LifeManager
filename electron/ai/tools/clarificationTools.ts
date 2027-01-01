import type {
  AgentClarificationActionKind,
  AgentClarificationOption,
  AgentClarificationQuestion,
} from '../../../src/types/aiAgent';
import type {
  AgentRegisteredTool,
  AgentToolContext,
  AgentToolExecutionOutcome,
  AgentToolValidationResult,
} from './toolContract';

export const ASK_CLARIFICATION_TOOL_NAME = 'ui.ask_clarification';

const MAX_QUESTION_LENGTH = 200;
const MAX_OPTIONS_COUNT = 6;
const MAX_OPTION_LABEL_LENGTH = 80;
const MAX_OPTION_ID_LENGTH = 64;
const MAX_CONTEXT_APPEND_LENGTH = 240;

const VALID_ACTION_KINDS = new Set<AgentClarificationActionKind>([
  'send',
  'focus-input',
  'cancel-local',
]);

const ALLOWED_OPTION_KEYS = new Set(['id', 'label', 'contextAppend', 'actionKind']);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeClarificationArgs = (args: Record<string, unknown>): AgentToolValidationResult => {
  if (typeof args.question !== 'string') {
    return { ok: false, error: 'question 必须是非空短问句' };
  }
  const question = args.question.trim();
  if (!question) {
    return { ok: false, error: 'question 不能为空' };
  }
  if (question.length > MAX_QUESTION_LENGTH) {
    return { ok: false, error: `question 长度不能超过 ${MAX_QUESTION_LENGTH} 个字符` };
  }

  if (!Array.isArray(args.options) || args.options.length < 1 || args.options.length > MAX_OPTIONS_COUNT) {
    return { ok: false, error: `options 必须是 1 到 ${MAX_OPTIONS_COUNT} 项的数组` };
  }

  const usedIds = new Set<string>();
  const normalizedOptions: AgentClarificationOption[] = [];
  for (let index = 0; index < args.options.length; index += 1) {
    const rawOpt = args.options[index];
    if (!isPlainObject(rawOpt)) {
      return { ok: false, error: `options[${index}] 必须是包含 label 的对象` };
    }
    const unknownOptionKeys = Object.keys(rawOpt).filter(
      (key) => rawOpt[key] !== undefined && !ALLOWED_OPTION_KEYS.has(key),
    );
    if (unknownOptionKeys.length > 0) {
      return {
        ok: false,
        error: `options[${index}] 包含不支持的字段（${unknownOptionKeys.join('、')}）`,
      };
    }

    if (typeof rawOpt.label !== 'string') {
      return { ok: false, error: `options[${index}].label 必须是非空字符串` };
    }
    const label = rawOpt.label.trim();
    if (!label) {
      return { ok: false, error: `options[${index}].label 不能为空` };
    }
    if (label.length > MAX_OPTION_LABEL_LENGTH) {
      return {
        ok: false,
        error: `options[${index}].label 长度不能超过 ${MAX_OPTION_LABEL_LENGTH} 个字符`,
      };
    }

    let baseId = `opt_${index + 1}`;
    if (rawOpt.id !== undefined) {
      if (typeof rawOpt.id !== 'string' || !rawOpt.id.trim()) {
        return { ok: false, error: `options[${index}].id 必须是非空字符串` };
      }
      baseId = rawOpt.id.trim();
      if (baseId.length > MAX_OPTION_ID_LENGTH) {
        return {
          ok: false,
          error: `options[${index}].id 长度不能超过 ${MAX_OPTION_ID_LENGTH} 个字符`,
        };
      }
    }
    let id = baseId;
    if (usedIds.has(id)) {
      id = `${baseId}_${index + 1}`;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${baseId}_${index + 1}_${suffix}`;
        suffix += 1;
      }
    }
    usedIds.add(id);

    let contextAppend: string | undefined;
    if (rawOpt.contextAppend !== undefined) {
      if (typeof rawOpt.contextAppend !== 'string') {
        return { ok: false, error: `options[${index}].contextAppend 必须是字符串` };
      }
      const trimmedContext = rawOpt.contextAppend.trim();
      if (trimmedContext.length > MAX_CONTEXT_APPEND_LENGTH) {
        return {
          ok: false,
          error: `options[${index}].contextAppend 长度不能超过 ${MAX_CONTEXT_APPEND_LENGTH} 个字符`,
        };
      }
      if (trimmedContext) {
        contextAppend = trimmedContext;
      }
    }

    let actionKind: AgentClarificationActionKind = 'send';
    if (rawOpt.actionKind !== undefined) {
      if (
        typeof rawOpt.actionKind !== 'string'
        || !VALID_ACTION_KINDS.has(rawOpt.actionKind as AgentClarificationActionKind)
      ) {
        return {
          ok: false,
          error: `options[${index}].actionKind 必须是 send、focus-input 或 cancel-local`,
        };
      }
      actionKind = rawOpt.actionKind as AgentClarificationActionKind;
    }

    normalizedOptions.push({
      id,
      label,
      ...(contextAppend ? { contextAppend } : {}),
      actionKind,
    });
  }

  let selectionMode: 'single' | 'multi' = 'single';
  if (args.selectionMode !== undefined) {
    if (args.selectionMode !== 'single' && args.selectionMode !== 'multi') {
      return { ok: false, error: 'selectionMode 必须是 single 或 multi' };
    }
    selectionMode = args.selectionMode;
  }

  let allowFreeform = true;
  if (args.allowFreeform !== undefined) {
    if (typeof args.allowFreeform !== 'boolean') {
      return { ok: false, error: 'allowFreeform 必须是布尔值' };
    }
    allowFreeform = args.allowFreeform;
  }

  return {
    ok: true,
    normalized: {
      question,
      options: normalizedOptions,
      selectionMode,
      allowFreeform,
    },
  };
};

/**
 * 内部 UI 提问元工具（`ui.ask_clarification`）：
 * 仅面向内置助手暴露（`internalOnly: true`），外部 MCP / CLI 列表自动隐藏；
 * 调用后立即暂停当前推理循环并返回结构化澄清提问卡，不再多跑一轮模型。
 */
export const createClarificationTools = (): AgentRegisteredTool[] => {
  const askClarificationTool: AgentRegisteredTool = {
    definition: {
      name: ASK_CLARIFICATION_TOOL_NAME,
      description: '缺关键参数、重名多候选或需用户从2-4个方案择一时弹出提问卡。闲聊或目标明确勿调。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['question', 'options'],
        properties: {
          question: {
            type: 'string',
            description: '简短明确的中文问句',
          },
          options: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_OPTIONS_COUNT,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['label'],
              properties: {
                id: { type: 'string' },
                label: { type: 'string' },
                contextAppend: { type: 'string' },
                actionKind: {
                  type: 'string',
                  enum: ['send', 'focus-input', 'cancel-local'],
                },
              },
            },
          },
          selectionMode: {
            type: 'string',
            enum: ['single', 'multi'],
          },
          allowFreeform: {
            type: 'boolean',
          },
        },
      },
    },
    // AgentToolRiskTier 仅支持 'read' | 'tier_a' | 'tier_b' | 'tier_c'；提问卡不修改任何本机数据，归类为只读元工具。
    riskTier: 'read',
    readOnly: true,
    internalOnly: true,
    operation: 'read',
    validateArgs: normalizeClarificationArgs,
    execute: async (
      args: Record<string, unknown>,
      ctx: AgentToolContext,
    ): Promise<AgentToolExecutionOutcome> => {
      if (ctx.signal?.aborted) {
        return {
          kind: 'blocked',
          code: 'error',
          message: '调用已取消（运行已中止）',
          recoverable: false,
        };
      }

      const questionText = args.question as string;
      const options = args.options as AgentClarificationOption[];
      const selectionMode = args.selectionMode as 'single' | 'multi';
      const allowFreeform = args.allowFreeform as boolean;
      const callSuffix = ctx.currentToolCallId?.trim() || '1';
      const normalizedQuestion: AgentClarificationQuestion = {
        id: `clarify_${ctx.runId}_${callSuffix}`,
        question: questionText,
        selectionMode,
        allowFreeform,
        options,
      };

      return {
        kind: 'clarify',
        prompt: questionText,
        question: normalizedQuestion,
      };
    },
  };

  return [askClarificationTool];
};
