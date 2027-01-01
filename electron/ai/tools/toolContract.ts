import type {
  AgentActiveViewContext,
  AgentClarificationQuestion,
  AgentExpectedVersion,
  AgentExportArtifact,
  AgentPendingActionDraft,
  AgentToolRiskTier,
} from '../../../src/types/aiAgent';
import type { AgentToolDefinition } from '../agentToolTypes';

export type { AgentToolDefinition };

export type AgentToolOperationKind =
  | 'read'
  | 'create'
  | 'update'
  | 'soft_delete'
  | 'overwrite'
  | 'batch'
  | 'control';

export type AgentToolBlockedCode =
  | 'tier_c_forbidden'
  | 'tool_not_allowed'
  | 'invalid_args'
  | 'version_conflict'
  | 'conflict'
  | 'duplicate_idempotency'
  | 'path_denied'
  | 'permission_denied'
  | 'validation_error'
  | 'not_found'
  | 'error';

export interface AgentToolContext {
  runId: string;
  sessionId: string;
  nowIso: string;
  signal?: AbortSignal;
  userInput: string;
  activeViewContext?: AgentActiveViewContext;
  allowedTools?: ReadonlySet<string>;
  approvedToolCallIds?: ReadonlySet<string>;
  approvedIdempotencyKeys?: ReadonlySet<string>;
  isProactiveSuggestion?: boolean;
  incognito?: boolean;
  /** 供当前调用内工具关联当前 toolCallId 生成确定性幂等键或审批草稿。 */
  currentToolCallId?: string;
  bypassHitlWithSnapshot?: boolean;
  externalClientId?: string;
  externalBatchId?: string;
  /** 外部调用方独立导图权限（export scope，正交于 DB 写权限）。 */
  externalAllowExport?: boolean;
  /** 审批恢复或并发保护时随上下文传入的乐观锁版本清单（取代闭包 Map）。 */
  expectedVersions?: readonly AgentExpectedVersion[];
  /** 调用级幂等键（取代闭包 Map）。 */
  idempotencyKey?: string;
  /** 审批恢复时随上下文回传的自定义乐观锁令牌（跨重启保留 Notes OCC）。 */
  customOccToken?: string;
  /** 可选由运行时透传的 `settings.ai.autoLowRiskWrites` 偏好（false 时将 Tier A 写操作升为 Tier B 确认）。 */
  autoLowRiskWrites?: boolean;
}

export type AgentToolExecutionOutcome =
  | {
      kind: 'ok';
      data: unknown;
      summary: string;
      undoToken?: string;
      mutatedCollections?: string[];
      exportArtifact?: AgentExportArtifact;
    }
  | {
      kind: 'needs_approval';
      draft: AgentPendingActionDraft;
    }
  | {
      kind: 'clarify';
      prompt: string;
      question: AgentClarificationQuestion;
    }
  | {
      kind: 'blocked';
      code: AgentToolBlockedCode;
      message: string;
      recoverable?: boolean;
      details?: Record<string, unknown>;
    };

export type AgentToolValidationResult =
  | {
      ok: true;
      normalized: Record<string, unknown>;
    }
  | {
      ok: false;
      error: string;
    };

export interface AgentRegisteredTool {
  definition: AgentToolDefinition;
  riskTier: AgentToolRiskTier;
  readOnly: boolean;
  /** 仅内部内置助手使用的元工具（例如 skills.* / tools.load_extra），外部 MCP 必须屏蔽。 */
  internalOnly?: boolean;
  /** 声明式操作类型，供单一权威风险引擎与读缓存精细失效复用。 */
  operation?: AgentToolOperationKind;
  /** 本工具读取的集合域，供写后精细失效只读缓存使用。 */
  readCollections?: readonly string[];
  /** 仅用于向后兼容的合法参数别名（不暴露在精简 Schema 中，但在注册表未知参数校验中放行）。 */
  acceptedArgAliases?: readonly string[];
  validateArgs?: (args: Record<string, unknown>) => AgentToolValidationResult;
  execute: (
    args: Record<string, unknown>,
    ctx: AgentToolContext,
  ) => Promise<AgentToolExecutionOutcome>;
}

export interface AgentToolListOptions {
  /** 为 true 时过滤掉 `internalOnly === true` 的内部元工具（供外部 MCP `tools/list` 使用）。 */
  excludeInternal?: boolean;
}

export interface AgentToolBus {
  listDefinitions: (
    allowedTools?: ReadonlySet<string>,
    options?: AgentToolListOptions,
  ) => AgentToolDefinition[];
  getTool: (name: string) => AgentRegisteredTool | undefined;
  executeToolCall: (
    call: { id: string; name: string; args: Record<string, unknown> },
    ctx: AgentToolContext,
  ) => Promise<AgentToolExecutionOutcome>;
}
