import { freezeToolDefinitions } from '../toolSchemaFreeze';
import { formatToolDisplayName, toUserFriendlyErrorMessage } from '../../../src/shared/ai/userFacingCopy';
import { containsSensitiveCredential } from '../memory/memoryGuards';
import { classifyWriteRisk } from './riskPolicy';
import type {
  AgentRegisteredTool,
  AgentToolBus,
  AgentToolContext,
  AgentToolDefinition,
  AgentToolExecutionOutcome,
  AgentToolListOptions,
} from './toolContract';

const CREDENTIAL_GUARD_EXEMPT_ARG_KEYS = new Set<string>([
  'expectedContentHash',
  'oldText',
  'taskId',
  'recordId',
  'habitId',
  'courseId',
  'semesterId',
  'countdownId',
  'letterId',
  'memoryId',
  'trashId',
  'intakeId',
  'id',
]);

export const SENSITIVE_CREDENTIAL_BLOCK_MESSAGE =
  '出于隐私安全考虑，系统已拦截疑似密码、密钥或银行卡号等敏感凭证，不会保存到本地记录。';

const MAX_CREDENTIAL_SCAN_DEPTH = 12;

export const findSensitiveCredentialInArgs = (
  value: unknown,
  seen: Set<object> = new Set(),
  depth = 0,
): { matched: boolean; reason?: string } => {
  if (depth > MAX_CREDENTIAL_SCAN_DEPTH) {
    return { matched: false };
  }
  if (typeof value === 'string') {
    return containsSensitiveCredential(value);
  }
  if (value instanceof Uint8Array || ArrayBuffer.isView(value)) {
    const view = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const decoded = Buffer.from(view).toString('utf8');
    return containsSensitiveCredential(decoded);
  }
  if (value instanceof ArrayBuffer) {
    return containsSensitiveCredential(Buffer.from(value).toString('utf8'));
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return { matched: false };
    }
    seen.add(value);
    for (const item of value) {
      const hit = findSensitiveCredentialInArgs(item, seen, depth + 1);
      if (hit.matched) {
        return hit;
      }
    }
    return { matched: false };
  }
  if (value instanceof Map) {
    if (seen.has(value)) {
      return { matched: false };
    }
    seen.add(value);
    for (const [entryKey, entryValue] of value.entries()) {
      const keyHit = findSensitiveCredentialInArgs(entryKey, seen, depth + 1);
      if (keyHit.matched) return keyHit;
      const valHit = findSensitiveCredentialInArgs(entryValue, seen, depth + 1);
      if (valHit.matched) return valHit;
    }
    return { matched: false };
  }
  if (value instanceof Set) {
    if (seen.has(value)) {
      return { matched: false };
    }
    seen.add(value);
    for (const item of value.values()) {
      const hit = findSensitiveCredentialInArgs(item, seen, depth + 1);
      if (hit.matched) return hit;
    }
    return { matched: false };
  }
  if (typeof value === 'object' && value !== null) {
    if (seen.has(value)) {
      return { matched: false };
    }
    seen.add(value);
    for (const [key, entryValue] of Object.entries(value)) {
      const keyHit = containsSensitiveCredential(key);
      if (keyHit.matched) {
        return keyHit;
      }
      if (key === 'expectedVersions' && Array.isArray(entryValue)) {
        if (depth + 1 > MAX_CREDENTIAL_SCAN_DEPTH) {
          continue;
        }
        for (const evItem of entryValue) {
          if (isPlainObject(evItem)) {
            if (depth + 2 > MAX_CREDENTIAL_SCAN_DEPTH) {
              continue;
            }
            for (const [evKey, evVal] of Object.entries(evItem)) {
              const evKeyHit = containsSensitiveCredential(evKey);
              if (evKeyHit.matched) return evKeyHit;
              if (evKey === 'expectedContentHash' || evKey === 'entityId') {
                continue;
              }
              const evValHit = findSensitiveCredentialInArgs(evVal, seen, depth + 2);
              if (evValHit.matched) return evValHit;
            }
          } else {
            const evHit = findSensitiveCredentialInArgs(evItem, seen, depth + 1);
            if (evHit.matched) return evHit;
          }
        }
        continue;
      }
      if (CREDENTIAL_GUARD_EXEMPT_ARG_KEYS.has(key)) {
        continue;
      }
      const hit = findSensitiveCredentialInArgs(entryValue, seen, depth + 1);
      if (hit.matched) {
        return hit;
      }
    }
  }
  return { matched: false };
};

const findUnknownTopLevelArgKeys = (
  definition: AgentToolDefinition,
  rawArgs: Record<string, unknown>,
  acceptedArgAliases?: readonly string[],
): { unknownKeys: string[]; supportedKeys: string[] } => {
  const params = definition.parameters;
  if (!isPlainObject(params) || params.additionalProperties === true || !isPlainObject(params.properties)) {
    return { unknownKeys: [], supportedKeys: [] };
  }

  const supportedKeys = Object.keys(params.properties);
  const allowedKeys = new Set<string>(supportedKeys);
  if (acceptedArgAliases) {
    for (const alias of acceptedArgAliases) {
      allowedKeys.add(alias);
    }
  }

  const unknownKeys = Object.keys(rawArgs).filter(
    (key) => rawArgs[key] !== undefined && !allowedKeys.has(key),
  );
  return { unknownKeys, supportedKeys };
};

const compareLexicographical = (left: string, right: string): number => {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const buildAbortedOutcome = (): AgentToolExecutionOutcome => ({
  kind: 'blocked',
  code: 'error',
  message: '调用已取消（运行已中止）',
  recoverable: false,
});

/**
 * 创建 AI Agent 统一工具注册中心与执行总线。
 *
 * 设计要点：
 * - 构造期按 `definition.name` 字典升序规范化并冻结工具定义，保证多轮 Prompt 前缀缓存字节级稳定；
 * - 严格拒绝重名工具注册；
 * - 对外暴露清单默认屏蔽 `tier_c`，并在 `executeToolCall` 内按中止信号 -> 存在性 -> 授权白名单 ->
 *   Tier C 禁令 -> 参数校验的顺序执行强门禁。
 */
export const createAgentToolRegistry = (
  tools: readonly AgentRegisteredTool[],
): AgentToolBus => {
  const toolMap = new Map<string, AgentRegisteredTool>();
  const sortedTools: AgentRegisteredTool[] = [];

  for (const tool of tools) {
    const rawName = tool?.definition?.name;
    if (typeof rawName !== 'string' || rawName.trim().length === 0) {
      throw new Error('工具注册失败：definition.name 必须是非空字符串');
    }
    const name = rawName.trim();
    if (name !== rawName) {
      throw new Error(`工具注册失败：工具名「${rawName}」不能包含首尾空白`);
    }
    if (toolMap.has(name)) {
      throw new Error(`工具注册失败：检测到重复工具名「${name}」`);
    }

    const frozenDefinition = freezeToolDefinitions([tool.definition]).tools[0];
    const registered: AgentRegisteredTool = {
      ...tool,
      definition: frozenDefinition,
    };

    toolMap.set(name, registered);
    sortedTools.push(registered);
  }

  sortedTools.sort((left, right) =>
    compareLexicographical(left.definition.name, right.definition.name),
  );

  const listDefinitions = (
    allowedTools?: ReadonlySet<string>,
    options?: AgentToolListOptions,
  ): AgentToolDefinition[] =>
    sortedTools
      .filter((tool) => {
        if (tool.riskTier === 'tier_c') {
          return false;
        }
        if (options?.excludeInternal === true && tool.internalOnly === true) {
          return false;
        }
        if (allowedTools !== undefined && !allowedTools.has(tool.definition.name)) {
          return false;
        }
        return true;
      })
      .map((tool) => tool.definition);

  const getTool = (name: string): AgentRegisteredTool | undefined => toolMap.get(name);

  const executeToolCall = async (
    call: { id: string; name: string; args: Record<string, unknown> },
    ctx: AgentToolContext,
  ): Promise<AgentToolExecutionOutcome> => {
    if (ctx.signal?.aborted) {
      return buildAbortedOutcome();
    }

    const tool = toolMap.get(call.name);
    if (!tool) {
      return {
        kind: 'blocked',
        code: 'not_found',
        message: `暂不支持该项操作（${formatToolDisplayName(call.name)}）`,
        recoverable: true,
      };
    }

    if (ctx.allowedTools !== undefined && !ctx.allowedTools.has(call.name)) {
      return {
        kind: 'blocked',
        code: 'tool_not_allowed',
        message: `当前对话状态下暂不允许执行「${formatToolDisplayName(call.name)}」`,
        recoverable: false,
      };
    }

    if (tool.riskTier === 'tier_c') {
      return {
        kind: 'blocked',
        code: 'tier_c_forbidden',
        message: '出于数据与隐私安全考虑，助手不允许执行这项高风险操作',
        recoverable: false,
      };
    }

    if (call.args !== undefined && !isPlainObject(call.args)) {
      return {
        kind: 'blocked',
        code: 'invalid_args',
        message: '操作参数格式有误，请重试',
        recoverable: true,
      };
    }

    try {
      const rawArgs = call.args ?? {};
      if (classifyWriteRisk({ toolName: call.name, args: rawArgs }) === 'tier_c') {
        return {
          kind: 'blocked',
          code: 'tier_c_forbidden',
          message: '出于数据与隐私安全考虑，助手不允许执行这项高风险操作',
          recoverable: false,
        };
      }

      const { unknownKeys, supportedKeys } = findUnknownTopLevelArgKeys(
        tool.definition,
        rawArgs,
        tool.acceptedArgAliases,
      );

      let normalizedArgs: Record<string, unknown> = rawArgs;
      if (tool.validateArgs) {
        const validation = tool.validateArgs(rawArgs);
        if (!validation.ok) {
          const message = unknownKeys.length > 0
            ? `${validation.error}（同时包含不支持的字段：${unknownKeys.join('、')}）`
            : validation.error;
          return {
            kind: 'blocked',
            code: 'invalid_args',
            message,
            recoverable: true,
          };
        }
        normalizedArgs = validation.normalized;
      }

      if (unknownKeys.length > 0) {
        const message = supportedKeys.length > 0
          ? `操作参数包含不支持的字段（${unknownKeys.join('、')}），请改用受支持的参数：${supportedKeys.join('、')}`
          : `操作参数包含不支持的字段（${unknownKeys.join('、')}），该操作无需传入额外字段`;
        return {
          kind: 'blocked',
          code: 'invalid_args',
          message,
          recoverable: true,
        };
      }

      if (!tool.readOnly) {
        const credentialCheck = findSensitiveCredentialInArgs(normalizedArgs);
        if (credentialCheck.matched) {
          return {
            kind: 'blocked',
            code: 'permission_denied',
            message: SENSITIVE_CREDENTIAL_BLOCK_MESSAGE,
            recoverable: false,
          };
        }
      }

      const toolCtx: AgentToolContext = {
        ...ctx,
        currentToolCallId: call.id,
      };

      const outcome = await tool.execute(normalizedArgs, toolCtx);
      const isCommittedWriteOutcome =
        outcome.kind === 'ok'
        && (
          !tool.readOnly
          || Boolean(outcome.undoToken)
          || (Array.isArray(outcome.mutatedCollections) && outcome.mutatedCollections.length > 0)
        );
      if (ctx.signal?.aborted && !isCommittedWriteOutcome) {
        return buildAbortedOutcome();
      }
      return outcome;
    } catch (error) {
      if (ctx.signal?.aborted) {
        return buildAbortedOutcome();
      }
      return {
        kind: 'blocked',
        code: 'error',
        message: toUserFriendlyErrorMessage(error, `「${formatToolDisplayName(call.name)}」执行失败，请稍后重试`),
        recoverable: true,
      };
    }
  };

  return {
    listDefinitions,
    getTool,
    executeToolCall,
  };
};
