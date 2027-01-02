import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  EXTERNAL_CLIENT_IDS,
  type BridgeClientPolicy,
  type BridgeScope,
  type ExternalClientId,
  type ExternalRiskLevel,
  type McpToolDomainGroup,
} from '../../src/shared/externalAgentTypes';
import {
  classifyExternalRisk,
  classifyExternalToolAccess,
  inferExternalTargetCount,
  type ExternalToolAccessProfile,
} from './riskEngine';
import type { AgentRegisteredTool, AgentToolBus, AgentToolDefinition } from '../ai/tools/toolContract';
import {
  isAllowedByBridgeScope,
  isToolAllowedByGroups,
  matchToolDomainGroup,
  type ExternalBridgeExecutor,
} from './bridgeContract';
import {
  isInternalOnlyToolName,
  isMcpBatchMetaToolName,
  resolveInternalToolName,
  toExternalMcpToolName,
} from './toolNaming';
import {
  intersectAllowedGroups,
  narrowBridgeScope,
  narrowExportScope,
  normalizeKnownClientId,
} from './bridgeAuth';
import { redactBridgeStatusSnapshot } from './statusRedaction';

export const MCP_PROTOCOL_VERSION = '2025-11-25';

export const SUPPORTED_MCP_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;

const SUPPORTED_MCP_PROTOCOL_VERSION_SET: ReadonlySet<string> = new Set(
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
);

export const negotiateMcpProtocolVersion = (requested?: unknown): string => {
  if (typeof requested === 'string') {
    const trimmed = requested.trim();
    if (SUPPORTED_MCP_PROTOCOL_VERSION_SET.has(trimmed)) {
      return trimmed;
    }
  }
  return MCP_PROTOCOL_VERSION;
};

const VALID_DOMAIN_GROUPS: ReadonlySet<McpToolDomainGroup> = new Set([
  'all',
  'core',
  'notes',
  'wellness',
  'focus',
  'memory',
  'system',
]);

const VALID_SCOPES: ReadonlySet<BridgeScope> = new Set([
  'read',
  'write_r1',
  'write_r2_trusted_snapshot',
]);

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

interface McpSessionRecord {
  sessionId: string;
  group: McpToolDomainGroup;
  clientId: ExternalClientId | string;
  /** 创建会话时的已鉴权主体标识，防止跨客户端劫持会话。 */
  principalClientId: string;
  /** 初始化阶段协商后的 MCP 版本号。 */
  protocolVersion: string;
  /** 会话初始化时客户端请求头显式传入的作用域上限（undefined 表示未收窄，由服务端实时策略决定）。 */
  requestedScope: BridgeScope | undefined;
  scope: BridgeScope;
  /** 会话初始化时的导图权限上限（undefined 表示由服务端实时策略决定，false 表示已收窄禁止）。 */
  requestedAllowExport: boolean | undefined;
  allowExport: boolean;
  initialized: boolean;
  createdAt: string;
  lastActiveAtMs: number;
  sseStreams: Set<ServerResponse>;
}

const MAX_MCP_SESSIONS = 128;
const MAX_JSONRPC_BATCH = 50;
const MCP_SESSION_IDLE_TTL_MS = 30 * 60 * 1000;
const MAX_GLOBAL_SSE_STREAMS = 16;
const MAX_CLIENT_SSE_STREAMS = 4;
const MAX_SSE_STREAM_TTL_MS = 30 * 60 * 1000;

export interface McpServerDeps {
  executor: ExternalBridgeExecutor;
  toolBus?: Pick<AgentToolBus, 'listDefinitions' | 'getTool'>;
  listToolDefinitions?: () => AgentToolDefinition[];
  getTool?: (name: string) => AgentRegisteredTool | undefined;
  defaultClientId?: ExternalClientId | string;
  defaultScope?: BridgeScope;
  defaultGroup?: McpToolDomainGroup;
  now?: () => string;
  createSessionId?: () => string;
  heartbeatIntervalMs?: number;
  /** 可选客户端策略查询器：当 master 令牌在 initialize 声明已知客户端时复核启停与作用域。 */
  resolveClientPolicy?: (clientId: ExternalClientId) => BridgeClientPolicy | undefined;
}

export interface McpRequestOverrides {
  clientId?: ExternalClientId | string;
  scope?: BridgeScope;
  allowExport?: boolean;
  group?: McpToolDomainGroup;
  allowedGroups?: readonly McpToolDomainGroup[];
  tokenType?: 'master' | 'scoped';
}

export interface McpHttpHandler {
  handleHttpRequest: (
    req: IncomingMessage,
    res: ServerResponse,
    overrides?: McpRequestOverrides,
  ) => Promise<void>;
  close: () => void;
  getActiveSessionCount: () => number;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const hasAnyAllowedGroup = (allowedGroups: readonly string[] | undefined): boolean =>
  allowedGroups === undefined || allowedGroups.length > 0;

const intersectDomainGroups = (
  left: McpToolDomainGroup,
  right: McpToolDomainGroup,
): McpToolDomainGroup | null => {
  if (left === 'all') return right;
  if (right === 'all') return left;
  return left === right ? left : null;
};

const normalizeGroup = (raw: unknown, fallback: McpToolDomainGroup): McpToolDomainGroup | null => {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim() as McpToolDomainGroup;
  return VALID_DOMAIN_GROUPS.has(trimmed) ? trimmed : null;
};

const BRIDGE_SCOPE_RANK: Record<BridgeScope, number> = {
  read: 0,
  write_r1: 1,
  write_r2_trusted_snapshot: 2,
};

const intersectBridgeScope = (left: BridgeScope, right: BridgeScope): BridgeScope =>
  BRIDGE_SCOPE_RANK[left] <= BRIDGE_SCOPE_RANK[right] ? left : right;

const normalizeScope = (raw: unknown, fallback: BridgeScope): BridgeScope => {
  if (raw === undefined || raw === null) {
    return fallback;
  }
  if (typeof raw !== 'string') {
    return 'read';
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return fallback;
  }
  return VALID_SCOPES.has(trimmed as BridgeScope) ? (trimmed as BridgeScope) : 'read';
};

const normalizeClientId = (raw: unknown, fallback: ExternalClientId | string): string => {
  if (typeof raw === 'string' && raw.trim()) {
    return normalizeKnownClientId(raw);
  }
  return fallback;
};

const isValidRpcId = (value: unknown): value is string | number =>
  typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));

const getHeaderString = (req: IncomingMessage, name: string): string | undefined => {
  const val = req.headers[name.toLowerCase()];
  if (Array.isArray(val)) {
    return val[0];
  }
  return typeof val === 'string' ? val : undefined;
};

const getStrictScopeHeaderRaw = (
  req: IncomingMessage,
  name: string,
): string | undefined => {
  const raw = req.headers[name.toLowerCase()];
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    return typeof raw === 'string' ? raw : 'read';
  }
  if (raw.length === 0) {
    return undefined;
  }
  let strictest: BridgeScope = 'write_r2_trusted_snapshot';
  let hasNonEmpty = false;
  for (const item of raw) {
    if (typeof item !== 'string') {
      return 'read';
    }
    const trimmed = item.trim();
    if (!trimmed) {
      continue;
    }
    hasNonEmpty = true;
    strictest = narrowBridgeScope(strictest, trimmed);
  }
  return hasNonEmpty ? strictest : undefined;
};

const narrowExportScopeHeader = (
  granted: boolean,
  requestedHeader: string | string[] | undefined,
): boolean => {
  if (granted !== true) {
    return false;
  }
  if (Array.isArray(requestedHeader)) {
    for (const item of requestedHeader) {
      if (!narrowExportScope(true, item)) {
        return false;
      }
    }
    return true;
  }
  return narrowExportScope(true, requestedHeader);
};

const MAX_MCP_BODY_BYTES = 2 * 1024 * 1024;
const MCP_BODY_READ_TIMEOUT_MS = 15_000;

class McpRequestBodyTooLargeError extends Error {
  constructor() {
    super('MCP 请求体超过最大限制（2 MiB）');
    this.name = 'McpRequestBodyTooLargeError';
  }
}

class McpRequestBodyTimeoutError extends Error {
  constructor() {
    super('MCP 请求体读取超时');
    this.name = 'McpRequestBodyTimeoutError';
  }
}

const readRequestBody = async (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;
    const bodyTimer = setTimeout(() => {
      if (settled) return;
      finishError(new McpRequestBodyTimeoutError());
      req.pause();
    }, MCP_BODY_READ_TIMEOUT_MS);
    bodyTimer.unref?.();

    const finishError = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(bodyTimer);
      chunks.length = 0;
      reject(error);
    };
    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      totalBytes += buf.length;
      if (totalBytes > MAX_MCP_BODY_BYTES) {
        req.pause();
        finishError(new McpRequestBodyTooLargeError());
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      clearTimeout(bodyTimer);
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('aborted', () => {
      finishError(new Error('MCP request aborted by client'));
    });
    req.on('close', () => {
      if (!settled && !req.complete) {
        finishError(new Error('MCP request connection closed prematurely'));
      }
    });
    req.on('error', (error) => {
      finishError(error instanceof Error ? error : new Error(String(error)));
    });
  });

const jsonRpcSuccess = (id: string | number | null, result: unknown) => ({
  jsonrpc: '2.0',
  id,
  result,
});

const jsonRpcError = (
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
) => ({
  jsonrpc: '2.0',
  id,
  error: {
    code,
    message,
    ...(data !== undefined ? { data } : {}),
  },
});

const sendJsonResponse = (
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
  headers: Record<string, string> = {},
): void => {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
    ...headers,
  });
  res.end(body);
};

const sendSseJsonResponse = (
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
  headers: Record<string, string> = {},
): void => {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.writeHead(statusCode, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
    ...headers,
  });
  res.write(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
  res.end();
};

const MCP_BATCH_META_TOOL_DEFS = [
  {
    name: 'batch_begin',
    description:
      '显式开启一个外部协同写入批次（申请独占写租约与操作前全量快照）。后续写入工具传入 _batchId 即可合并到同一批次，支持一次性整批撤销。',
    inputSchema: {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          description: '可选：本批次操作摘要，用于审计历史与顶部观战提示',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'batch_commit',
    description:
      '提交由 batch_begin 开启的写入批次，释放独占写租约并返回是否可一键撤销。',
    inputSchema: {
      type: 'object',
      properties: {
        batchId: {
          type: 'string',
          description: '由 batch_begin 返回的批次编号',
        },
      },
      required: ['batchId'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'batch_undo',
    description:
      '按 batchId 整批撤销指定外部协同写入批次，还原操作前数据库与文件快照。',
    inputSchema: {
      type: 'object',
      properties: {
        batchId: {
          type: 'string',
          description: '需要撤销的批次编号',
        },
        force: {
          type: 'boolean',
          description: '可选：为 true 时强制覆盖提交后已发生的手动修改',
        },
      },
      required: ['batchId'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
] as const;

const withControlArgsSchema = (
  schema: AgentToolDefinition['parameters'],
  includeBatchId: boolean,
): Record<string, unknown> => {
  const baseSchema = isPlainRecord(schema) ? schema : { type: 'object', properties: {} };
  const baseProps = isPlainRecord(baseSchema.properties) ? baseSchema.properties : {};
  return {
    ...baseSchema,
    properties: {
      ...baseProps,
      ...(includeBatchId
        ? {
            _batchId: {
              type: 'string',
              description:
                '可选：传入 batch_begin 返回的批次编号，将多次写入合并为同一可一键撤销批次',
            },
          }
        : {}),
      _dryRun: {
        type: 'boolean',
        description: '可选：为 true 时仅在沙箱预演并返回变更差异，不真实修改数据',
      },
    },
  };
};

const stripReservedControlArgs = (args: Record<string, unknown>): Record<string, unknown> => {
  if (!('_batchId' in args) && !('_dryRun' in args)) {
    return args;
  }
  const next = { ...args };
  delete next._batchId;
  delete next._dryRun;
  return next;
};

const buildPromptPayload = (name: string, args: Record<string, unknown>) => {
  const date = typeof args.date === 'string' && args.date.trim() ? args.date.trim() : '今日';
  const weekStart =
    typeof args.weekStart === 'string' && args.weekStart.trim() ? args.weekStart.trim() : '本周';

  switch (name) {
    case 'daily_planning':
      return {
        description: '基于青竹今日状态、待办任务与作息规划每日安排',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `请围绕「${date}」为我梳理每日规划：`,
                '1. 先调用 context_get_daily_snapshot 与 records_query（collection=tasks）读取当日任务、专注、睡眠与日程上下文；',
                '2. 如需调整任务日期或新建任务，可先传 _dryRun=true 预演确认差异；',
                '3. 多步写入可用 batch_begin / _batchId / batch_commit 合并为同一批次，写入后请告知 batchId 以便必要时用 batch_undo 整批撤销。',
              ].join('\n'),
            },
          },
        ],
      };
    case 'evening_review':
      return {
        description: '基于当日任务完成情况、专注时长、健康与饮食进行晚间复盘',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `请协助完成「${date}」晚间复盘：`,
                '1. 读取当日 context_get_daily_snapshot、focusLogs 与日记内容；',
                '2. 总结完成项、未完结事项的明日顺延建议及精力趋势；',
                '3. 经我确认后，使用 journal_appendDailySummary 或 journal_replaceDay 记录复盘。',
              ].join('\n'),
            },
          },
        ],
      };
    case 'weekly_reflection':
      return {
        description: '回顾整周多维记录并生成周反思摘要或一周回顾信',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `请围绕「${weekStart}」所在周开展周反思：`,
                '1. 汇总本周任务推进、专注时长、习惯打卡、睡眠节律与饮食记录；',
                '2. 对照既往周回顾与回顾信提炼一条下周可落地的小行动；',
                '3. 如需保存回顾，调用 weeklyReview_replace 或 reflectionLetter_generate_or_save。',
              ].join('\n'),
            },
          },
        ],
      };
    default:
      return null;
  }
};

/**
 * 原生实现 MCP 2025-11-25 Streamable HTTP + JSON-RPC 2.0 处理器（零外部重型 SDK）。
 */
export const createMcpHttpHandler = (deps: McpServerDeps): McpHttpHandler => {
  const now = deps.now ?? (() => new Date().toISOString());
  const createSessionId = deps.createSessionId ?? (() => randomUUID());
  const defaultClientId = deps.defaultClientId ?? 'external-mcp';
  const defaultScope = deps.defaultScope ?? 'write_r2_trusted_snapshot';
  const defaultGroup = deps.defaultGroup ?? 'all';
  const heartbeatIntervalMs = deps.heartbeatIntervalMs ?? 15_000;

  const sessions = new Map<string, McpSessionRecord>();
  const activeSseStreams = new Set<ServerResponse>();
  const activeSseByClient = new Map<string, number>();
  const sseCleanups = new Map<ServerResponse, () => void>();
  const heartbeatTimers = new Set<ReturnType<typeof setInterval>>();

  const pruneIdleSessions = () => {
    const nowMs = Date.now();
    for (const [id, record] of Array.from(sessions.entries())) {
      if (record.sseStreams.size === 0 && nowMs - record.lastActiveAtMs > MCP_SESSION_IDLE_TTL_MS) {
        closeSession(id);
      }
    }
    while (sessions.size >= MAX_MCP_SESSIONS) {
      let oldestIdleId: string | null = null;
      let oldestIdleTime = Infinity;
      let oldestAnyId: string | null = null;
      let oldestAnyTime = Infinity;
      for (const [id, record] of sessions.entries()) {
        if (record.sseStreams.size === 0 && record.lastActiveAtMs < oldestIdleTime) {
          oldestIdleTime = record.lastActiveAtMs;
          oldestIdleId = id;
        }
        if (record.lastActiveAtMs < oldestAnyTime) {
          oldestAnyTime = record.lastActiveAtMs;
          oldestAnyId = id;
        }
      }
      const victimId = oldestIdleId ?? oldestAnyId;
      if (!victimId) break;
      closeSession(victimId);
    }
  };

  const getToolByName = (name: string): AgentRegisteredTool | undefined => {
    if (deps.toolBus) {
      return deps.toolBus.getTool(name);
    }
    return deps.getTool?.(name);
  };

  const isInternalOnlyTool = (name: string): boolean =>
    isInternalOnlyToolName(name) || getToolByName(name)?.internalOnly === true;

  const getPublicToolDefinitions = (): AgentToolDefinition[] => {
    const rawDefs = deps.toolBus
      ? deps.toolBus.listDefinitions(undefined, { excludeInternal: true })
      : deps.listToolDefinitions
        ? deps.listToolDefinitions()
        : [];
    return rawDefs.filter((def) => !isInternalOnlyTool(def.name));
  };

  const getAllKnownToolNames = (): string[] => {
    const defs = deps.toolBus
      ? deps.toolBus.listDefinitions()
      : deps.listToolDefinitions
        ? deps.listToolDefinitions()
        : [];
    return defs.map((def) => def.name);
  };

  const classifyExternalForMcp = (
    toolName: string,
    args: Record<string, unknown>,
  ): ExternalRiskLevel => {
    const tool = getToolByName(toolName);
    return classifyExternalRisk({
      toolName,
      args,
      readOnly: Boolean(tool && (tool.readOnly || tool.riskTier === 'read')),
      riskTier: tool?.riskTier,
      targetCount: inferExternalTargetCount(args),
    });
  };

  const classifyAccessForMcp = (
    toolName: string,
    args: Record<string, unknown>,
  ): ExternalToolAccessProfile => {
    const tool = getToolByName(toolName);
    return classifyExternalToolAccess({
      toolName,
      args,
      readOnly: Boolean(tool && (tool.readOnly || tool.riskTier === 'read')),
      riskTier: tool?.riskTier,
      targetCount: inferExternalTargetCount(args),
    });
  };

  const closeSession = (sessionId: string): boolean => {
    const session = sessions.get(sessionId);
    if (!session) {
      return false;
    }
    for (const stream of Array.from(session.sseStreams)) {
      const cleanup = sseCleanups.get(stream);
      if (cleanup) {
        cleanup();
      }
      if (!stream.writableEnded && !stream.destroyed) {
        try {
          stream.end();
        } catch {
          // Ignore stream end errors on already closing connections.
        }
      }
    }
    session.sseStreams.clear();
    sessions.delete(sessionId);
    return true;
  };

  const getLiveSession = (sessionId: string): McpSessionRecord | null => {
    const session = sessions.get(sessionId);
    if (!session) {
      return null;
    }
    if (
      session.sseStreams.size === 0
      && Date.now() - session.lastActiveAtMs > MCP_SESSION_IDLE_TTL_MS
    ) {
      closeSession(sessionId);
      return null;
    }
    return session;
  };

  const buildInvariantsDocument = () => ({
    protocolVersion: MCP_PROTOCOL_VERSION,
    dayStartHourRange: { min: 0, max: 12 },
    riskLevels: {
      R0: '只读查询，无需独占写租约',
      R1: '可逆单条写入，自动建立写租约并记录撤销凭证',
      R2: '高影响或批量写入，凭 write_r2_trusted_snapshot 作用域放行，强制操作前全量快照并支持整批一键撤销',
      R3: '永久禁区（records_hard_delete、tasks_hard_delete、system_clear_all、db_clear_all、settings_api_key、settings_privacy 等）',
    },
    batchTools: ['batch_begin', 'batch_commit', 'batch_undo'],
    exportScope: '总结图导出（summary_export_image）由独立 allowExport 开关控制，与 DB 写权限正交且不申请独占写租约',
    toolNaming: 'MCP 工具清单统一使用下划线命名（^[a-zA-Z0-9_-]{1,64}$）；调用同时兼容下划线名与历史点号名',
    domainGroups: ['all', 'core', 'notes', 'wellness', 'focus', 'memory', 'system'],
    privacyBoundary: '过滤 local_only 与 excluded_from_ai 记忆，严禁导出 safeStorage 加密密钥',
  });

  const handleSingleMessage = async (
    msg: JsonRpcRequest,
    context: {
      session: McpSessionRecord | null;
      queryGroup: McpToolDomainGroup;
      hasExplicitQueryGroup: boolean;
      clientId: string;
      scope: BridgeScope;
      scopeHeaderRaw?: string;
      allowExportOverride?: boolean;
      exportHeaderRaw?: string | string[];
      allowedGroups?: readonly McpToolDomainGroup[];
      tokenType?: 'master' | 'scoped';
      requestId?: string;
    },
  ): Promise<{ response: unknown | null; newSessionId?: string }> => {
    const resolveClientPolicyAccess = (
      targetClientId: string,
    ): { allowed: true; policy?: BridgeClientPolicy } | { allowed: false; message: string } => {
      if (
        typeof deps.resolveClientPolicy === 'function'
        && (EXTERNAL_CLIENT_IDS as readonly string[]).includes(targetClientId)
      ) {
        const policy = deps.resolveClientPolicy(targetClientId as ExternalClientId);
        if (policy && !policy.enabled) {
          return { allowed: false, message: `客户端 ${targetClientId} 已被禁用` };
        }
        return { allowed: true, policy };
      }
      return { allowed: true };
    };
    const hasIdProperty = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
    if (hasIdProperty && msg.id !== null && !isValidRpcId(msg.id)) {
      return {
        response: jsonRpcError(null, -32600, '无效的 JSON-RPC 2.0 请求 id'),
      };
    }
    const rpcId: string | number | null = isValidRpcId(msg.id) ? msg.id : null;
    const hasId = rpcId !== null;

    if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' || !msg.method.trim()) {
      return {
        response: jsonRpcError(rpcId, -32600, '无效的 JSON-RPC 2.0 请求'),
      };
    }

    if (msg.id === null) {
      return {
        response: jsonRpcError(null, -32600, 'JSON-RPC 2.0 请求 id 不能为 null'),
      };
    }

    const method = msg.method.trim();
    if (msg.params !== undefined && !isPlainRecord(msg.params)) {
      return {
        response: hasId ? jsonRpcError(rpcId, -32602, 'JSON-RPC params 必须是对象') : null,
      };
    }
    const params = msg.params ?? {};

    if (method === 'notifications/initialized' || method === 'initialized') {
      if (context.session) {
        context.session.initialized = true;
      }
      return { response: hasId ? jsonRpcSuccess(rpcId, {}) : null };
    }

    if (method.startsWith('notifications/')) {
      return {
        response: hasId ? jsonRpcError(rpcId, -32601, `不支持的通知请求方法: ${method}`) : null,
      };
    }

    if (!hasId) {
      return { response: null };
    }

    switch (method) {
      case 'initialize': {
        const sessionId = createSessionId();
        const clientInfo = isPlainRecord(params.clientInfo) ? params.clientInfo : {};
        const allowClientInfoResolution =
          (context.tokenType === 'master'
            && (context.clientId === 'master' || context.clientId === 'external'))
          || (context.tokenType === undefined && context.clientId === 'master');
        const effectiveClientId = allowClientInfoResolution
          ? normalizeClientId(clientInfo.name, context.clientId)
          : context.clientId;
        const requestedScope: BridgeScope | undefined =
          context.scopeHeaderRaw !== undefined
            ? normalizeScope(context.scopeHeaderRaw, 'read')
            : undefined;
        let sessionScope = context.scope;
        const policyAccess = resolveClientPolicyAccess(effectiveClientId);
        if (!policyAccess.allowed) {
          return {
            response: jsonRpcError(rpcId, -32003, policyAccess.message),
          };
        }
        if (policyAccess.policy) {
          sessionScope = intersectBridgeScope(sessionScope, policyAccess.policy.scope);
        }
        const resolveEffectiveAllowExport = (
          policy: BridgeClientPolicy | undefined,
          session: McpSessionRecord | null,
        ): boolean => {
          const policyAllows = policy ? policy.allowExport === true : undefined;
          let granted: boolean;
          if (context.allowExportOverride !== undefined && policyAllows !== undefined) {
            granted = context.allowExportOverride && policyAllows;
          } else if (context.allowExportOverride !== undefined) {
            granted = context.allowExportOverride;
          } else if (policyAllows !== undefined) {
            granted = policyAllows;
          } else {
            granted = false;
          }
          if (session?.requestedAllowExport === false) {
            granted = false;
          }
          return narrowExportScopeHeader(granted, context.exportHeaderRaw);
        };

        const sessionAllowExport = resolveEffectiveAllowExport(policyAccess.policy, null);
        const requestedAllowExport: boolean | undefined =
          narrowExportScopeHeader(true, context.exportHeaderRaw) === false
            ? false
            : undefined;
        const negotiatedVersion = negotiateMcpProtocolVersion(params.protocolVersion);
        const session: McpSessionRecord = {
          sessionId,
          group: context.queryGroup,
          clientId: effectiveClientId,
          principalClientId: context.clientId,
          protocolVersion: negotiatedVersion,
          requestedScope,
          scope: sessionScope,
          requestedAllowExport,
          allowExport: sessionAllowExport,
          initialized: false,
          createdAt: now(),
          lastActiveAtMs: Date.now(),
          sseStreams: new Set(),
        };
        pruneIdleSessions();
        sessions.set(sessionId, session);
        return {
          newSessionId: sessionId,
          response: jsonRpcSuccess(rpcId, {
            protocolVersion: negotiatedVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: {
              name: 'lifemanager-mcp',
              version: '1.0.0',
            },
            instructions:
              '青竹外部桌面协同 MCP 服务：支持按域分组、预演差异、操作前快照与整批一键撤销，R3 禁区永久阻断。',
          }),
        };
      }

      case 'ping':
        return { response: jsonRpcSuccess(rpcId, {}) };

      case 'tools/list': {
        const activeClientId = context.session?.clientId ?? context.clientId;
        let effectiveAllowedGroups = context.allowedGroups;
        const policyAccess = resolveClientPolicyAccess(activeClientId);
        if (!policyAccess.allowed) {
          return {
            response: jsonRpcError(rpcId, -32003, policyAccess.message),
          };
        }
        if (policyAccess.policy) {
          effectiveAllowedGroups = intersectAllowedGroups(
            effectiveAllowedGroups,
            policyAccess.policy.allowedGroups,
          );
        }

        const activeScope = intersectBridgeScope(
          context.session
            ? intersectBridgeScope(context.scope, context.session.requestedScope ?? 'write_r2_trusted_snapshot')
            : context.scope,
          policyAccess.policy?.scope ?? 'write_r2_trusted_snapshot',
        );

        const fallbackGroup = context.hasExplicitQueryGroup
          ? (context.session
              ? intersectDomainGroups(context.session.group, context.queryGroup)
              : context.queryGroup)
          : (context.session?.group ?? context.queryGroup);
        if (!fallbackGroup) {
          return {
            response: jsonRpcSuccess(rpcId, {
              tools: [],
            }),
          };
        }
        const requestedGroup = normalizeGroup(params.group, fallbackGroup);
        if (!requestedGroup) {
          return {
            response: jsonRpcError(rpcId, -32602, '无效的 tools/list 分组参数 group'),
          };
        }
        const effectiveListGroup = context.session
          ? intersectDomainGroups(context.session.group, requestedGroup)
          : requestedGroup;
        if (!effectiveListGroup) {
          return {
            response: jsonRpcSuccess(rpcId, {
              tools: [],
            }),
          };
        }

        const defs = getPublicToolDefinitions()
          .filter((def) => {
            const riskLevel = classifyExternalForMcp(def.name, {});
            if (riskLevel === 'R3') {
              return false;
            }
            return (
              isToolAllowedByGroups(def.name, effectiveAllowedGroups)
              && matchToolDomainGroup(def.name, effectiveListGroup)
            );
          })
          .map((def) => {
            const access = classifyAccessForMcp(def.name, {});
            const riskLevel = access.riskLevel;
            const isWriteTool = riskLevel === 'R1' || riskLevel === 'R2';
            if (access.requiresExportScope) {
              return {
                name: toExternalMcpToolName(def.name),
                description: def.description,
                inputSchema: withControlArgsSchema(def.parameters, false),
                annotations: {
                  readOnlyHint: false,
                  destructiveHint: false,
                  idempotentHint: false,
                  openWorldHint: false,
                },
              };
            }
            return {
              name: toExternalMcpToolName(def.name),
              description: def.description,
              inputSchema: isWriteTool
                ? withControlArgsSchema(def.parameters, true)
                : def.parameters,
              annotations: {
                readOnlyHint: riskLevel === 'R0',
                destructiveHint: riskLevel === 'R2',
                idempotentHint: riskLevel === 'R0',
                openWorldHint: def.name.startsWith('web.'),
              },
            };
          });

        const showBatchTools =
          activeScope !== 'read' && hasAnyAllowedGroup(effectiveAllowedGroups);
        return {
          response: jsonRpcSuccess(rpcId, {
            tools: showBatchTools ? [...defs, ...MCP_BATCH_META_TOOL_DEFS] : defs,
          }),
        };
      }

      case 'tools/call': {
        const rawToolName = typeof params.name === 'string' ? params.name.trim() : '';
        if (!rawToolName) {
          return {
            response: jsonRpcError(rpcId, -32602, 'tools/call 缺少非空工具名 name'),
          };
        }

        const rawArgs = params.arguments;
        if (rawArgs !== undefined && !isPlainRecord(rawArgs)) {
          return {
            response: jsonRpcError(rpcId, -32602, 'tools/call.arguments 必须是对象'),
          };
        }
        const args = (rawArgs ?? {}) as Record<string, unknown>;
        const meta = isPlainRecord(params._meta) ? params._meta : {};
        const activeClientId = context.session?.clientId ?? context.clientId;
        // 每次 tools/call 先与会话初始化请求作用域求交集，再实时复核客户端启停、策略作用域交集与权限组交集，
        // 避免省略 X-LM-Scope 静默提权，以及协同中心降权/禁用后活跃会话继续放行。
        let activeScope = context.session
          ? intersectBridgeScope(context.scope, context.session.requestedScope ?? 'write_r2_trusted_snapshot')
          : context.scope;
        let effectiveAllowedGroups = context.allowedGroups;
        const policyAccess = resolveClientPolicyAccess(activeClientId);
        if (!policyAccess.allowed) {
          const disabledPayload = {
            ok: false,
            toolName: rawToolName,
            mcpToolName: rawToolName,
            undoAvailable: false,
            errorCode: 'CLIENT_DISABLED',
            errorMessage: `客户端「${activeClientId}」已被禁用`,
          };
          return {
            response: jsonRpcSuccess(rpcId, {
              content: [{ type: 'text', text: JSON.stringify(disabledPayload, null, 2) }],
              structuredContent: disabledPayload,
              isError: true,
            }),
          };
        }
        if (policyAccess.policy) {
          activeScope = intersectBridgeScope(activeScope, policyAccess.policy.scope);
          effectiveAllowedGroups = intersectAllowedGroups(
            effectiveAllowedGroups,
            policyAccess.policy.allowedGroups,
          );
        }
        const policyAllowExport = policyAccess.policy
          ? policyAccess.policy.allowExport === true
          : undefined;
        let baseAllowExport: boolean;
        if (context.allowExportOverride !== undefined && policyAllowExport !== undefined) {
          baseAllowExport = context.allowExportOverride && policyAllowExport;
        } else if (context.allowExportOverride !== undefined) {
          baseAllowExport = context.allowExportOverride;
        } else if (policyAllowExport !== undefined) {
          baseAllowExport = policyAllowExport;
        } else {
          baseAllowExport = false;
        }
        if (context.session?.requestedAllowExport === false) {
          baseAllowExport = false;
        }
        const activeAllowExport = narrowExportScopeHeader(baseAllowExport, context.exportHeaderRaw);
        if (context.session) {
          context.session.scope = activeScope;
          context.session.allowExport = activeAllowExport;
        }
        const intersectedGroup =
          context.session && context.hasExplicitQueryGroup
            ? intersectDomainGroups(context.session.group, context.queryGroup)
            : (context.session?.group ?? context.queryGroup);

        if (isMcpBatchMetaToolName(rawToolName)) {
          if (!hasAnyAllowedGroup(effectiveAllowedGroups)) {
            const groupPayload = {
              ok: false,
              toolName: rawToolName,
              mcpToolName: rawToolName,
              riskLevel: 'R1',
              undoAvailable: false,
              errorCode: 'GROUP_FORBIDDEN',
              errorMessage: `当前客户端权限组为空，不允许执行批次控制工具「${rawToolName}」`,
            };
            return {
              response: jsonRpcSuccess(rpcId, {
                content: [{ type: 'text', text: JSON.stringify(groupPayload, null, 2) }],
                structuredContent: groupPayload,
                isError: true,
              }),
            };
          }
          if (activeScope === 'read') {
            const scopePayload = {
              ok: false,
              toolName: rawToolName,
              mcpToolName: rawToolName,
              riskLevel: 'R1',
              undoAvailable: false,
              errorCode: 'SCOPE_DENIED',
              errorMessage: `当前作用域「${activeScope}」不允许执行批次控制工具「${rawToolName}」`,
            };
            return {
              response: jsonRpcSuccess(rpcId, {
                content: [{ type: 'text', text: JSON.stringify(scopePayload, null, 2) }],
                structuredContent: scopePayload,
                isError: true,
              }),
            };
          }

          if (rawToolName === 'batch_begin') {
            const summary =
              typeof args.summary === 'string' && args.summary.trim()
                ? args.summary.trim()
                : undefined;
            const began = await deps.executor.beginBatch({
              clientId: activeClientId,
              scope: activeScope,
              summary,
            });
            const beginPayload = {
              ok: began.ok,
              toolName: rawToolName,
              mcpToolName: rawToolName,
              batchId: began.batchId,
              ...(began.record ? { record: began.record } : {}),
              ...(began.errorCode ? { errorCode: began.errorCode } : {}),
              ...(began.errorMessage ? { errorMessage: began.errorMessage } : {}),
            };
            return {
              response: jsonRpcSuccess(rpcId, {
                content: [{ type: 'text', text: JSON.stringify(beginPayload, null, 2) }],
                structuredContent: beginPayload,
                isError: !began.ok,
              }),
            };
          }

          const targetBatchId =
            typeof args.batchId === 'string' && args.batchId.trim() ? args.batchId.trim() : '';
          if (!targetBatchId) {
            const invalidPayload = {
              ok: false,
              toolName: rawToolName,
              mcpToolName: rawToolName,
              errorCode: 'INVALID_ARGS',
              errorMessage: `${rawToolName} 需要非空字符串参数 batchId`,
            };
            return {
              response: jsonRpcSuccess(rpcId, {
                content: [{ type: 'text', text: JSON.stringify(invalidPayload, null, 2) }],
                structuredContent: invalidPayload,
                isError: true,
              }),
            };
          }

          const batchResult =
            rawToolName === 'batch_commit'
              ? await deps.executor.commitBatch(targetBatchId, { clientId: activeClientId })
              : await deps.executor.undoBatch(targetBatchId, {
                  ...(args.force === true ? { force: true } : {}),
                  clientId: activeClientId,
                  scope: activeScope,
                });
          const batchWarnings = (batchResult as { warnings?: string[] }).warnings;
          const batchPayload = {
            ok: batchResult.ok,
            toolName: rawToolName,
            mcpToolName: rawToolName,
            batchId: batchResult.batchId || targetBatchId,
            undoAvailable: batchResult.record?.undoAvailable ?? false,
            ...(batchResult.conflict ? { conflict: true } : {}),
            ...(batchResult.record ? { record: batchResult.record } : {}),
            ...(Array.isArray(batchWarnings) && batchWarnings.length > 0
              ? { warnings: batchWarnings }
              : {}),
            ...(batchResult.errorCode ? { errorCode: batchResult.errorCode } : {}),
            ...(batchResult.errorMessage ? { errorMessage: batchResult.errorMessage } : {}),
          };
          return {
            response: jsonRpcSuccess(rpcId, {
              content: [{ type: 'text', text: JSON.stringify(batchPayload, null, 2) }],
              structuredContent: batchPayload,
              isError: !batchResult.ok,
            }),
          };
        }

        const toolName = resolveInternalToolName(
          rawToolName,
          getAllKnownToolNames(),
        );
        if (isInternalOnlyTool(toolName)) {
          const blockedPayload = {
            ok: false,
            toolName,
            mcpToolName: toExternalMcpToolName(toolName),
            riskLevel: 'R0' as ExternalRiskLevel,
            undoAvailable: false,
            errorCode: 'TOOL_FORBIDDEN',
            errorMessage: `工具「${toolName}」仅限内置 AI 助手内部使用，不对外部智能体开放。`,
          };
          return {
            response: jsonRpcSuccess(rpcId, {
              content: [{ type: 'text', text: JSON.stringify(blockedPayload, null, 2) }],
              structuredContent: blockedPayload,
              isError: true,
            }),
          };
        }

        const explicitBatchId =
          typeof params.batchId === 'string' && params.batchId.trim()
            ? params.batchId.trim()
            : typeof meta.batchId === 'string' && meta.batchId.trim()
              ? meta.batchId.trim()
              : typeof args._batchId === 'string' && args._batchId.trim()
                ? args._batchId.trim()
                : undefined;
        const dryRun =
          params.dryRun === true || meta.dryRun === true || args._dryRun === true;
        const cleanArgs = stripReservedControlArgs(args);

        const access = classifyAccessForMcp(toolName, cleanArgs);
        const riskLevel = access.riskLevel;
        if (riskLevel === 'R3') {
          const blockedPayload = {
            ok: false,
            toolName,
            mcpToolName: toExternalMcpToolName(toolName),
            riskLevel: 'R3',
            undoAvailable: false,
            errorCode: 'R3_FORBIDDEN',
            errorMessage: '出于数据与隐私安全考虑，外部助手永久禁止执行 R3 高危操作。',
          };
          return {
            response: jsonRpcSuccess(rpcId, {
              content: [{ type: 'text', text: JSON.stringify(blockedPayload, null, 2) }],
              structuredContent: blockedPayload,
              isError: true,
            }),
          };
        }

        if (access.requiresExportScope && !activeAllowExport) {
          const exportErrMsg =
            '当前外部客户端未开启「允许导出总结图」权限（EXPORT_SCOPE_REQUIRED），请在应用内外部桌面 AI 协同中心显式开启后重试';
          return {
            response: jsonRpcError(rpcId, -32003, exportErrMsg, {
              ok: false,
              toolName,
              mcpToolName: toExternalMcpToolName(toolName),
              riskLevel: 'R0',
              undoAvailable: false,
              errorCode: 'EXPORT_SCOPE_REQUIRED',
            }),
          };
        }

        const isReadDryRunWrite =
          dryRun && activeScope === 'read' && (riskLevel === 'R1' || riskLevel === 'R2');
        if (isReadDryRunWrite || (!dryRun && !isAllowedByBridgeScope(riskLevel, activeScope))) {
          const scopePayload = {
            ok: false,
            toolName,
            mcpToolName: toExternalMcpToolName(toolName),
            riskLevel,
            undoAvailable: false,
            errorCode: isReadDryRunWrite ? 'SCOPE_INSUFFICIENT' : 'SCOPE_DENIED',
            errorMessage: isReadDryRunWrite
              ? `当前作用域「${activeScope}」不允许对 ${riskLevel} 写工具「${toolName}」执行预演`
              : `当前作用域「${activeScope}」不允许执行 ${riskLevel} 工具「${toolName}」`,
          };
          return {
            response: jsonRpcSuccess(rpcId, {
              content: [{ type: 'text', text: JSON.stringify(scopePayload, null, 2) }],
              structuredContent: scopePayload,
              isError: true,
            }),
          };
        }

        if (!isToolAllowedByGroups(toolName, effectiveAllowedGroups)) {
          const groupPayload = {
            ok: false,
            toolName,
            mcpToolName: toExternalMcpToolName(toolName),
            riskLevel,
            undoAvailable: false,
            errorCode: 'GROUP_FORBIDDEN',
            errorMessage: `当前客户端权限组不允许访问工具「${toolName}」`,
          };
          return {
            response: jsonRpcSuccess(rpcId, {
              content: [{ type: 'text', text: JSON.stringify(groupPayload, null, 2) }],
              structuredContent: groupPayload,
              isError: true,
            }),
          };
        }

        if (!intersectedGroup) {
          const groupPayload = {
            ok: false,
            toolName,
            mcpToolName: toExternalMcpToolName(toolName),
            riskLevel,
            undoAvailable: false,
            errorCode: 'GROUP_FORBIDDEN',
            errorMessage: `请求分组「${context.queryGroup}」与会话分组「${context.session?.group ?? context.queryGroup}」无交集，已拒绝访问工具「${toolName}」`,
          };
          return {
            response: jsonRpcSuccess(rpcId, {
              content: [{ type: 'text', text: JSON.stringify(groupPayload, null, 2) }],
              structuredContent: groupPayload,
              isError: true,
            }),
          };
        }
        const activeGroup = intersectedGroup;

        if (!matchToolDomainGroup(toolName, activeGroup)) {
          const groupPayload = {
            ok: false,
            toolName,
            mcpToolName: toExternalMcpToolName(toolName),
            riskLevel,
            undoAvailable: false,
            errorCode: 'GROUP_FORBIDDEN',
            errorMessage: `工具「${toolName}」不在当前会话分组「${activeGroup}」内`,
          };
          return {
            response: jsonRpcSuccess(rpcId, {
              content: [{ type: 'text', text: JSON.stringify(groupPayload, null, 2) }],
              structuredContent: groupPayload,
              isError: true,
            }),
          };
        }

        const needsAutoBatch =
          !dryRun
          && !explicitBatchId
          && !access.requiresExportScope
          && deps.executor.handlesAutoBatch !== true
          && access.requiresWriteLease;
        let activeBatchId = explicitBatchId;
        let autoCreatedBatch = false;

        if (needsAutoBatch) {
          const began = await deps.executor.beginBatch({
            clientId: activeClientId,
            scope: activeScope,
            summary: `MCP ${toolName}`,
          });
          if (!began.ok) {
            const beginErrPayload = {
              ok: false,
              toolName,
              mcpToolName: toExternalMcpToolName(toolName),
              riskLevel,
              undoAvailable: false,
              errorCode: began.errorCode ?? 'LEASE_REJECTED',
              errorMessage: began.errorMessage ?? '无法申请外部写入租约',
            };
            return {
              response: jsonRpcSuccess(rpcId, {
                content: [{ type: 'text', text: JSON.stringify(beginErrPayload, null, 2) }],
                structuredContent: beginErrPayload,
                isError: true,
              }),
            };
          }
          activeBatchId = began.batchId;
          autoCreatedBatch = true;
        }

        let execRes: Awaited<ReturnType<typeof deps.executor.executeTool>>;
        try {
          execRes = await deps.executor.executeTool({
            toolName,
            args: cleanArgs,
            context: {
              clientId: activeClientId,
              scope: activeScope,
              allowExport: activeAllowExport,
              group: activeGroup,
              ...(effectiveAllowedGroups !== undefined
                ? { allowedGroups: effectiveAllowedGroups }
                : {}),
              dryRun,
              ...(activeBatchId ? { batchId: activeBatchId } : {}),
              ...(context.requestId ? { requestId: context.requestId } : {}),
              bypassHitlWithSnapshot:
                !dryRun && !access.requiresExportScope && (riskLevel === 'R1' || riskLevel === 'R2'),
              nowIso: now(),
            },
          });
        } catch (error) {
          if (autoCreatedBatch && activeBatchId) {
            await deps.executor.undoBatch(activeBatchId).catch(() => {});
          }
          const errMessage = error instanceof Error ? error.message : String(error);
          const excPayload = {
            ok: false,
            toolName,
            mcpToolName: toExternalMcpToolName(toolName),
            riskLevel,
            ...(activeBatchId ? { batchId: activeBatchId } : {}),
            undoAvailable: false,
            errorCode: 'TOOL_EXCEPTION',
            errorMessage: errMessage,
          };
          return {
            response: jsonRpcSuccess(rpcId, {
              content: [{ type: 'text', text: JSON.stringify(excPayload, null, 2) }],
              structuredContent: excPayload,
              isError: true,
            }),
          };
        }

        let finalOk = execRes.ok;
        let finalErrorCode = execRes.errorCode;
        let finalErrorMessage = execRes.errorMessage;
        let finalUndoAvailable = execRes.undoAvailable;
        let finalWarnings: string[] | undefined;
        const resolvedBatchId = activeBatchId ?? execRes.batchId;
        if (autoCreatedBatch && activeBatchId) {
          if (execRes.ok) {
            const committed = await deps.executor.commitBatch(activeBatchId, { clientId: activeClientId });
            const commitWarnings = (committed as { warnings?: string[] }).warnings;
            if (Array.isArray(commitWarnings) && commitWarnings.length > 0) {
              finalWarnings = commitWarnings;
            }
            if (!committed.ok) {
              finalOk = false;
              finalUndoAvailable = false;
              finalErrorCode = committed.errorCode ?? 'COMMIT_FAILED';
              finalErrorMessage = committed.errorMessage ?? '批次提交失败';
            } else if (committed.record) {
              finalUndoAvailable = committed.record.undoAvailable;
            }
          } else {
            await deps.executor.undoBatch(activeBatchId).catch(() => {});
            finalUndoAvailable = false;
          }
        }

        const structuredPayload = {
          ok: finalOk,
          toolName: execRes.toolName,
          mcpToolName: toExternalMcpToolName(execRes.toolName),
          riskLevel: execRes.riskLevel,
          ...(resolvedBatchId ? { batchId: resolvedBatchId } : {}),
          undoAvailable: finalUndoAvailable,
          ...(execRes.undoToken ? { undoToken: execRes.undoToken } : {}),
          ...(execRes.dryRunSummary ? { dryRunSummary: execRes.dryRunSummary } : {}),
          ...(execRes.outcome?.kind === 'ok'
            ? { summary: execRes.outcome.summary, data: execRes.outcome.data }
            : {}),
          ...(finalWarnings ? { warnings: finalWarnings } : {}),
          ...(finalErrorCode ? { errorCode: finalErrorCode } : {}),
          ...(finalErrorMessage ? { errorMessage: finalErrorMessage } : {}),
        };

        return {
          response: jsonRpcSuccess(rpcId, {
            content: [{ type: 'text', text: JSON.stringify(structuredPayload, null, 2) }],
            structuredContent: structuredPayload,
            isError: !finalOk,
          }),
        };
      }

      case 'resources/list': {
        const activeClientId = context.session?.clientId ?? context.clientId;
        const policyAccess = resolveClientPolicyAccess(activeClientId);
        if (!policyAccess.allowed) {
          return {
            response: jsonRpcError(rpcId, -32003, policyAccess.message),
          };
        }
        return {
          response: jsonRpcSuccess(rpcId, {
            resources: [
              {
                uri: 'lifemanager://schema/invariants',
                name: '青竹数据不变量与风险契约',
                description: '包含逻辑日切口径、R0–R3 风险分级与域分组契约',
                mimeType: 'application/json',
              },
              {
                uri: 'lifemanager://status/bridge',
                name: '青竹外部协同桥接状态',
                description: '实时返回桥接运行态、观战租约与近期可撤销批次摘要',
                mimeType: 'application/json',
              },
            ],
          }),
        };
      }

      case 'resources/read': {
        const activeClientId = context.session?.clientId ?? context.clientId;
        const policyAccess = resolveClientPolicyAccess(activeClientId);
        if (!policyAccess.allowed) {
          return {
            response: jsonRpcError(rpcId, -32003, policyAccess.message),
          };
        }
        const uri = typeof params.uri === 'string' ? params.uri.trim() : '';
        if (uri === 'lifemanager://schema/invariants') {
          return {
            response: jsonRpcSuccess(rpcId, {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  text: JSON.stringify(buildInvariantsDocument(), null, 2),
                },
              ],
            }),
          };
        }
        if (uri === 'lifemanager://status/bridge') {
          const status = await deps.executor.getStatus();
          const effectiveAllowedGroups = policyAccess.policy
            ? intersectAllowedGroups(context.allowedGroups, policyAccess.policy.allowedGroups)
            : context.allowedGroups;
          const activeScope = intersectBridgeScope(
            context.session
              ? intersectBridgeScope(context.scope, context.session.requestedScope ?? 'write_r2_trusted_snapshot')
              : context.scope,
            policyAccess.policy?.scope ?? 'write_r2_trusted_snapshot',
          );
          const activeAllowExport = narrowExportScopeHeader(
            policyAccess.policy
              ? (context.allowExportOverride !== undefined
                  ? context.allowExportOverride && policyAccess.policy.allowExport === true
                  : policyAccess.policy.allowExport === true)
              : context.allowExportOverride === true,
            context.exportHeaderRaw,
          );
          const redactedStatus = redactBridgeStatusSnapshot(status, {
            clientId: activeClientId,
            effectiveScope: activeScope,
            allowExport: context.session?.requestedAllowExport === false ? false : activeAllowExport,
            allowedGroups: effectiveAllowedGroups,
          });
          return {
            response: jsonRpcSuccess(rpcId, {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  text: JSON.stringify(redactedStatus, null, 2),
                },
              ],
            }),
          };
        }
        return {
          response: jsonRpcError(rpcId, -32002, `未找到资源: ${uri}`),
        };
      }

      case 'prompts/list': {
        const activeClientId = context.session?.clientId ?? context.clientId;
        const policyAccess = resolveClientPolicyAccess(activeClientId);
        if (!policyAccess.allowed) {
          return {
            response: jsonRpcError(rpcId, -32003, policyAccess.message),
          };
        }
        return {
          response: jsonRpcSuccess(rpcId, {
            prompts: [
              {
                name: 'daily_planning',
                description: '每日规划：读取当日全景快照并梳理任务优先级',
                arguments: [{ name: 'date', description: '目标日期 YYYY-MM-DD', required: false }],
              },
              {
                name: 'evening_review',
                description: '晚间复盘：总结今日执行、专注与作息并沉淀日记',
                arguments: [{ name: 'date', description: '复盘日期 YYYY-MM-DD', required: false }],
              },
              {
                name: 'weekly_reflection',
                description: '周反思：综合一周多维记录并输出下周小行动建议',
                arguments: [
                  { name: 'weekStart', description: '周起始日期 YYYY-MM-DD', required: false },
                ],
              },
            ],
          }),
        };
      }

      case 'prompts/get': {
        const activeClientId = context.session?.clientId ?? context.clientId;
        const policyAccess = resolveClientPolicyAccess(activeClientId);
        if (!policyAccess.allowed) {
          return {
            response: jsonRpcError(rpcId, -32003, policyAccess.message),
          };
        }
        const promptName = typeof params.name === 'string' ? params.name.trim() : '';
        if (params.arguments !== undefined && !isPlainRecord(params.arguments)) {
          return {
            response: jsonRpcError(rpcId, -32602, 'prompts/get.arguments 必须是对象'),
          };
        }
        const promptArgs = params.arguments ?? {};
        const payload = buildPromptPayload(promptName, promptArgs);
        if (!payload) {
          return {
            response: jsonRpcError(rpcId, -32602, `未知提示模板: ${promptName}`),
          };
        }
        return { response: jsonRpcSuccess(rpcId, payload) };
      }

      default:
        return {
          response: jsonRpcError(rpcId, -32601, `不支持的 MCP 方法: ${method}`),
        };
    }
  };

  const handleHttpRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
    overrides: McpRequestOverrides = {},
  ): Promise<void> => {
    let reqUrl: URL;
    try {
      reqUrl = new URL(req.url ?? '/mcp', 'http://127.0.0.1');
    } catch {
      sendJsonResponse(res, 400, jsonRpcError(null, -32600, '请求 URL 格式无效'));
      return;
    }
    const rawQueryGroup = reqUrl.searchParams.get('group');
    const hasExplicitQueryGroup = Boolean(overrides.group || (rawQueryGroup && rawQueryGroup.trim()));
    const queryGroup = normalizeGroup(
      overrides.group ?? rawQueryGroup ?? undefined,
      defaultGroup,
    );
    if (!queryGroup) {
      sendJsonResponse(res, 400, jsonRpcError(null, -32602, '无效的 group 查询参数'));
      return;
    }

    const sessionIdHeader = getHeaderString(req, 'mcp-session-id')?.trim();
    const requestIdHeader = getHeaderString(req, 'x-lm-request-id')?.trim() || undefined;
    const clientId = normalizeClientId(
      overrides.clientId ?? getHeaderString(req, 'x-lm-client-id'),
      defaultClientId,
    );
    const scopeHeaderRaw = getStrictScopeHeaderRaw(req, 'x-lm-scope');
    const scope = overrides.scope
      ? (scopeHeaderRaw !== undefined
          ? narrowBridgeScope(overrides.scope, scopeHeaderRaw)
          : normalizeScope(overrides.scope, defaultScope))
      : normalizeScope(scopeHeaderRaw, defaultScope);
    const exportHeaderRaw = req.headers['x-lm-export-scope'];

    if (req.method === 'DELETE') {
      const targetSession = sessionIdHeader ? getLiveSession(sessionIdHeader) : null;
      if (!sessionIdHeader || !targetSession) {
        sendJsonResponse(res, 404, { ok: false, error: 'MCP 会话不存在或已结束' });
        return;
      }
      if (targetSession.principalClientId !== clientId) {
        sendJsonResponse(res, 403, { ok: false, error: '无权结束其他客户端的 MCP 会话' });
        return;
      }
      closeSession(sessionIdHeader);
      sendJsonResponse(res, 200, { ok: true, terminated: true, sessionId: sessionIdHeader });
      return;
    }

    if (req.method === 'GET') {
      let session: McpSessionRecord | null = null;
      if (sessionIdHeader) {
        session = getLiveSession(sessionIdHeader);
        if (!session) {
          sendJsonResponse(res, 404, { ok: false, error: 'MCP 会话不存在或已结束' });
          return;
        }
        if (session.principalClientId !== clientId) {
          sendJsonResponse(res, 403, { ok: false, error: '无权访问其他客户端的 MCP 会话' });
          return;
        }
        if (
          typeof deps.resolveClientPolicy === 'function'
          && (EXTERNAL_CLIENT_IDS as readonly string[]).includes(session.clientId)
        ) {
          const policy = deps.resolveClientPolicy(session.clientId as ExternalClientId);
          if (policy && !policy.enabled) {
            sendJsonResponse(res, 403, { ok: false, error: `客户端 ${session.clientId} 已被禁用` });
            return;
          }
        }
      } else if (
        typeof deps.resolveClientPolicy === 'function'
        && (EXTERNAL_CLIENT_IDS as readonly string[]).includes(clientId)
      ) {
        const policy = deps.resolveClientPolicy(clientId as ExternalClientId);
        if (policy && !policy.enabled) {
          sendJsonResponse(res, 403, { ok: false, error: `客户端 ${clientId} 已被禁用` });
          return;
        }
      }

      if (activeSseStreams.size >= MAX_GLOBAL_SSE_STREAMS) {
        sendJsonResponse(res, 429, { ok: false, error: '当前 MCP SSE 连接数已达上限，请稍后再试' });
        return;
      }
      const clientSseKey = String(clientId);
      const activeForClient = activeSseByClient.get(clientSseKey) ?? 0;
      if (activeForClient >= MAX_CLIENT_SSE_STREAMS) {
        sendJsonResponse(res, 429, { ok: false, error: '当前客户端 SSE 连接数已达上限，请关闭多余连接后重试' });
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
        ...(session ? { 'Mcp-Session-Id': session.sessionId } : {}),
      });
      res.write(': connected\n\n');

      if (session) {
        session.lastActiveAtMs = Date.now();
        session.sseStreams.add(res);
      }
      activeSseStreams.add(res);
      activeSseByClient.set(clientSseKey, activeForClient + 1);

      let cleaned = false;
      let timer: ReturnType<typeof setInterval> | null = null;
      let ttlTimer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        sseCleanups.delete(res);
        if (timer) {
          clearInterval(timer);
          heartbeatTimers.delete(timer);
          timer = null;
        }
        if (ttlTimer) {
          clearTimeout(ttlTimer);
          ttlTimer = null;
        }
        session?.sseStreams.delete(res);
        activeSseStreams.delete(res);
        const remaining = (activeSseByClient.get(clientSseKey) ?? 1) - 1;
        if (remaining <= 0) {
          activeSseByClient.delete(clientSseKey);
        } else {
          activeSseByClient.set(clientSseKey, remaining);
        }
        req.off?.('close', cleanup);
        res.off?.('close', cleanup);
        res.off?.('finish', cleanup);
        res.off?.('error', cleanup);
      };
      sseCleanups.set(res, cleanup);

      ttlTimer = setTimeout(() => {
        cleanup();
        if (!res.writableEnded && !res.destroyed) {
          try {
            res.end();
          } catch {
            // Ignore stream end errors on TTL expiration.
          }
        }
      }, MAX_SSE_STREAM_TTL_MS);
      ttlTimer.unref?.();

      timer = setInterval(() => {
        if (res.writableEnded || res.destroyed) {
          cleanup();
          return;
        }
        try {
          res.write(': heartbeat\n\n');
        } catch {
          cleanup();
        }
      }, heartbeatIntervalMs);
      timer.unref?.();
      heartbeatTimers.add(timer);

      req.on('close', cleanup);
      res.on('close', cleanup);
      res.on('finish', cleanup);
      res.on('error', cleanup);
      return;
    }

    if (req.method !== 'POST') {
      sendJsonResponse(res, 405, { ok: false, error: '仅支持 POST / GET / DELETE /mcp' });
      return;
    }

    let rawBody: string;
    try {
      rawBody = await readRequestBody(req);
    } catch (error) {
      if (error instanceof McpRequestBodyTooLargeError || error instanceof McpRequestBodyTimeoutError) {
        const statusCode = error instanceof McpRequestBodyTooLargeError ? 413 : 408;
        const destroyTimer = setTimeout(() => {
          req.destroy();
        }, 1_000);
        destroyTimer.unref?.();
        const cleanupDestroy = () => {
          clearTimeout(destroyTimer);
          req.destroy();
        };
        res.once('finish', cleanupDestroy);
        res.once('close', cleanupDestroy);
        sendJsonResponse(res, statusCode, jsonRpcError(null, -32600, error.message), {
          Connection: 'close',
        });
        return;
      }
      sendJsonResponse(res, 400, jsonRpcError(null, -32700, '读取请求体失败'));
      return;
    }

    let parsed: unknown;
    try {
      const normalizedBody = rawBody.charCodeAt(0) === 0xfeff ? rawBody.slice(1) : rawBody;
      parsed = JSON.parse(normalizedBody);
    } catch {
      sendJsonResponse(res, 400, jsonRpcError(null, -32700, 'JSON 解析失败'));
      return;
    }

    let existingSession: McpSessionRecord | null = null;
    if (sessionIdHeader) {
      existingSession = getLiveSession(sessionIdHeader);
      if (!existingSession) {
        sendJsonResponse(res, 404, jsonRpcError(null, -32001, 'MCP 会话不存在或已失效'));
        return;
      }
      if (existingSession.principalClientId !== clientId) {
        sendJsonResponse(res, 403, jsonRpcError(null, -32003, '无权复用其他客户端的 MCP 会话'));
        return;
      }
      existingSession.lastActiveAtMs = Date.now();
    }

    const messages = Array.isArray(parsed) ? parsed : [parsed];
    if (messages.length === 0) {
      sendJsonResponse(res, 400, jsonRpcError(null, -32600, '空 JSON-RPC 批处理请求'));
      return;
    }
    if (messages.length > MAX_JSONRPC_BATCH) {
      sendJsonResponse(res, 400, jsonRpcError(null, -32600, `JSON-RPC 批处理请求数量超过上限（最多 ${MAX_JSONRPC_BATCH} 条）`));
      return;
    }

    const responses: unknown[] = [];
    let createdSessionId: string | undefined;
    let activeSession = existingSession;
    let rejectedInitMessage: string | null = null;

    for (const item of messages) {
      if (!isPlainRecord(item)) {
        responses.push(jsonRpcError(null, -32600, '无效的 JSON-RPC 2.0 请求'));
        continue;
      }
      const parsedItem = item as JsonRpcRequest;
      if (rejectedInitMessage && !activeSession) {
        const hasId = isValidRpcId(parsedItem.id);
        if (hasId) {
          responses.push(
            jsonRpcError(parsedItem.id as string | number, -32003, rejectedInitMessage),
          );
        }
        continue;
      }
      const outcome = await handleSingleMessage(
        parsedItem,
        {
          session: activeSession,
          queryGroup,
          hasExplicitQueryGroup,
          clientId,
          scope,
          ...(scopeHeaderRaw !== undefined ? { scopeHeaderRaw } : {}),
          ...(overrides.allowExport !== undefined
            ? { allowExportOverride: overrides.allowExport }
            : {}),
          ...(exportHeaderRaw !== undefined ? { exportHeaderRaw } : {}),
          allowedGroups: overrides.allowedGroups,
          ...(overrides.tokenType ? { tokenType: overrides.tokenType } : {}),
          ...(requestIdHeader ? { requestId: requestIdHeader } : {}),
        },
      );
      if (
        typeof parsedItem.method === 'string'
        && parsedItem.method.trim() === 'initialize'
        && !outcome.newSessionId
        && isPlainRecord(outcome.response)
        && isPlainRecord(outcome.response.error)
        && outcome.response.error.code === -32003
      ) {
        rejectedInitMessage =
          typeof outcome.response.error.message === 'string'
            ? outcome.response.error.message
            : '客户端已被禁用';
      }
      if (outcome.newSessionId) {
        createdSessionId = outcome.newSessionId;
        activeSession = sessions.get(outcome.newSessionId) ?? activeSession;
      }
      if (outcome.response !== null) {
        responses.push(outcome.response);
      }
    }

    const responseHeaders: Record<string, string> = {};
    if (createdSessionId) {
      responseHeaders['Mcp-Session-Id'] = createdSessionId;
    } else if (existingSession) {
      responseHeaders['Mcp-Session-Id'] = existingSession.sessionId;
    }
    if (activeSession?.protocolVersion) {
      responseHeaders['MCP-Protocol-Version'] = activeSession.protocolVersion;
    }

    if (responses.length === 0) {
      if (!res.writableEnded && !res.destroyed) {
        res.writeHead(202, {
          'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
          ...responseHeaders,
        });
        res.end();
      }
      return;
    }

    const bodyPayload = Array.isArray(parsed) ? responses : responses[0];
    const acceptHeader = getHeaderString(req, 'accept')?.toLowerCase() ?? '';
    const wantsSseOnly =
      reqUrl.searchParams.get('sse') === '1'
      || (acceptHeader.includes('text/event-stream') && !acceptHeader.includes('application/json'));

    if (wantsSseOnly) {
      sendSseJsonResponse(res, 200, bodyPayload, responseHeaders);
    } else {
      sendJsonResponse(res, 200, bodyPayload, responseHeaders);
    }
  };

  const close = () => {
    const streamsToEnd = new Set<ServerResponse>(activeSseStreams);
    for (const [stream, cleanup] of Array.from(sseCleanups.entries())) {
      streamsToEnd.add(stream);
      cleanup();
    }
    sseCleanups.clear();
    for (const timer of heartbeatTimers) {
      clearInterval(timer);
    }
    heartbeatTimers.clear();
    for (const sessionId of Array.from(sessions.keys())) {
      closeSession(sessionId);
    }
    for (const stream of streamsToEnd) {
      if (!stream.writableEnded && !stream.destroyed) {
        try {
          stream.end();
        } catch {
          // Ignore error during server shutdown.
        }
      }
    }
    activeSseStreams.clear();
    activeSseByClient.clear();
  };

  return {
    handleHttpRequest,
    close,
    getActiveSessionCount: () => sessions.size,
  };
};
