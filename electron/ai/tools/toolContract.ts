import type {
  AgentActiveViewContext,
  AgentPendingActionDraft,
  AgentToolRiskTier,
} from '../../../src/types/aiAgent';
import type { AgentToolDefinition } from '../agentToolTypes';

export type { AgentToolDefinition };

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
}

export type AgentToolExecutionOutcome =
  | {
      kind: 'ok';
      data: unknown;
      summary: string;
      undoToken?: string;
      mutatedCollections?: string[];
    }
  | {
      kind: 'needs_approval';
      draft: AgentPendingActionDraft;
    }
  | {
      kind: 'blocked';
      code: AgentToolBlockedCode;
      message: string;
      recoverable?: boolean;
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
  /** 仅用于向后兼容的合法参数别名（不暴露在精简 Schema 中，但在注册表未知参数校验中放行）。 */
  acceptedArgAliases?: readonly string[];
  validateArgs?: (args: Record<string, unknown>) => AgentToolValidationResult;
  execute: (
    args: Record<string, unknown>,
    ctx: AgentToolContext,
  ) => Promise<AgentToolExecutionOutcome>;
}

export interface AgentToolBus {
  listDefinitions: (allowedTools?: ReadonlySet<string>) => AgentToolDefinition[];
  getTool: (name: string) => AgentRegisteredTool | undefined;
  executeToolCall: (
    call: { id: string; name: string; args: Record<string, unknown> },
    ctx: AgentToolContext,
  ) => Promise<AgentToolExecutionOutcome>;
}
