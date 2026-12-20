import http, {
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  BridgeScope,
  ExternalBridgeMode,
  ExternalClientId,
  ExternalRiskLevel,
  McpToolDomainGroup,
} from '../../src/shared/externalAgentTypes';
import {
  isAllowedByBridgeScope,
  matchToolDomainGroup,
  type ExternalBridgeExecutor,
} from './bridgeContract';
import {
  createBridgeAuthManager,
  isAllowedLoopbackHost,
  isForbiddenBrowserOrigin,
  narrowBridgeScope,
  type BridgeAuthManager,
  type BridgeAuthSuccess,
} from './bridgeAuth';
import {
  BRIDGE_PROTOCOL_VERSION,
  getBridgeDiscoveryPath,
  removeBridgeDiscoveryFile,
  writeBridgeDiscoveryFile,
} from './discovery';
import { isR3ForbiddenToolName, resolveInternalToolName } from './toolNaming';

const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

const R3_EXACT_TOOL_NAMES = new Set([
  'records.hard_delete',
  'tasks.hard_delete',
  'system.clear_all',
  'db.clear_all',
  'settings.api_key',
  'settings.privacy',
]);

const R0_READ_TOOL_SUFFIXES = [
  '.list',
  '.list_tree',
  '.list_commitments',
  '.get',
  '.get_public',
  '.get_live_snapshot',
  '.get_energy_budget',
  '.search',
  '.search_fulltext',
  '.search_history',
  '.read',
  '.read_range',
  '.read_note',
  '.search_notes',
  '.meta_get',
  '.audit_list',
  '.query',
  '.getDay',
  '.snapshot',
];

const R2_EXACT_TOOL_NAMES = new Set([
  'journal.replaceDay',
  'journal.update_meta',
  'weeklyReview.replace',
  'weeklyReview.softDelete',
  'semester.upsert',
  'tasks.batch_reschedule',
  'tasks.batch_update',
  'course.setException',
  'sleep.batch_upsert',
  'settings.update_public',
  'memory.consolidate',
  'memory.update',
]);

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const hasExplicitTierCFlagDeep = (value: unknown, depth = 0): boolean => {
  if (depth > 4 || !isPlainRecord(value)) {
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
    if (isPlainRecord(nested) && hasExplicitTierCFlagDeep(nested, depth + 1)) {
      return true;
    }
  }
  return false;
};

export function defaultClassifyToolRisk(
  toolName: string,
  args: Record<string, unknown> = {},
): ExternalRiskLevel {
  const normalized = toolName.trim();
  if (
    R3_EXACT_TOOL_NAMES.has(normalized) ||
    isR3ForbiddenToolName(normalized) ||
    hasExplicitTierCFlagDeep(args) ||
    /(hard_?delete|clear_?all|api_?key)/i.test(normalized)
  ) {
    return 'R3';
  }

  if (
    normalized.startsWith('context.') ||
    normalized.startsWith('patterns.') ||
    normalized === 'skills.list' ||
    normalized === 'web.search' ||
    R0_READ_TOOL_SUFFIXES.some((suffix) => normalized.endsWith(suffix))
  ) {
    return 'R0';
  }

  if (
    normalized.startsWith('notes.') ||
    R2_EXACT_TOOL_NAMES.has(normalized) ||
    normalized.includes('.batch_') ||
    normalized.includes('.replace') ||
    normalized.includes('.restore') ||
    normalized.includes('.soft_delete') ||
    normalized.endsWith('.softDelete') ||
    normalized.endsWith('.softDeleteIntake') ||
    normalized.endsWith('.delete') ||
    normalized.endsWith('.archive') ||
    normalized.startsWith('reflectionLetter.')
  ) {
    return 'R2';
  }

  return 'R1';
}

export interface BridgeMcpRequestContext {
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  allowedGroups?: McpToolDomainGroup[];
}

export type BridgeMcpHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  context: BridgeMcpRequestContext,
) => Promise<void> | void;

export interface ExternalBridgeServerDeps {
  userDataDir?: string;
  discoveryPath?: string;
  port?: number;
  mode?: ExternalBridgeMode;
  authManager?: BridgeAuthManager;
  masterToken?: string;
  defaultScope?: BridgeScope;
  executor: ExternalBridgeExecutor;
  mcpHandler?: BridgeMcpHandler;
  classifyToolRisk?: (
    toolName: string,
    args: Record<string, unknown>,
  ) => ExternalRiskLevel;
  resolveToolName?: (rawToolName: string) => string;
  onActivity?: (info: {
    method: string;
    path: string;
    clientId?: string;
  }) => void;
  trustedOrigins?: readonly string[];
}

export interface StartedBridgeInfo {
  port: number;
  host: '127.0.0.1';
  baseUrl: string;
  token: string;
  discoveryPath: string;
  startedAt: string;
  mode: ExternalBridgeMode;
}

export interface ExternalBridgeServer {
  start: () => Promise<StartedBridgeInfo>;
  stop: () => Promise<void>;
  setMode: (mode: ExternalBridgeMode) => void;
  getMode: () => ExternalBridgeMode;
  getPort: () => number | null;
  getAuthManager: () => BridgeAuthManager;
}

class HttpRequestBodyError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;

  constructor(statusCode: number, errorCode: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
  }
}

async function readJsonBody(
  req: IncomingMessage,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      throw new HttpRequestBodyError(
        413,
        'PAYLOAD_TOO_LARGE',
        'Request body exceeds maximum allowed size.',
      );
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpRequestBodyError(
      400,
      'INVALID_JSON',
      'Request body must be valid JSON.',
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpRequestBodyError(
      400,
      'INVALID_BODY',
      'Request JSON body must be an object.',
    );
  }

  return parsed as Record<string, unknown>;
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
): void {
  if (res.writableEnded) {
    return;
  }
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function applyTrustedCorsHeaders(
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim()) {
    res.setHeader('Access-Control-Allow-Origin', origin.trim());
    res.setHeader('Vary', 'Origin');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Lifemanager-Client, X-LM-Client-Id, X-LM-Scope, Mcp-Session-Id',
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  }
}

function resolveEffectiveScope(
  grantedScope: BridgeScope,
  headers: IncomingHttpHeaders,
  bodyScope?: unknown,
): BridgeScope {
  let effective = grantedScope;
  const headerScope = headers['x-lm-scope'];
  if (Array.isArray(headerScope)) {
    for (const item of headerScope) {
      effective = narrowBridgeScope(effective, item);
    }
  } else if (headerScope !== undefined) {
    effective = narrowBridgeScope(effective, headerScope);
  }

  if (bodyScope !== undefined && bodyScope !== null) {
    effective = narrowBridgeScope(
      effective,
      typeof bodyScope === 'string' ? bodyScope : '__invalid_scope__',
    );
  }

  return effective;
}

function extractBodyContext(
  body: Record<string, unknown>,
): Record<string, unknown> | undefined {
  return body.context &&
    typeof body.context === 'object' &&
    !Array.isArray(body.context)
    ? (body.context as Record<string, unknown>)
    : undefined;
}

function isGroupAllowed(
  toolName: string,
  allowedGroups?: readonly McpToolDomainGroup[],
): boolean {
  if (allowedGroups === undefined || allowedGroups.includes('all')) {
    return true;
  }
  if (allowedGroups.length === 0) {
    return false;
  }
  return allowedGroups.some((group) => matchToolDomainGroup(toolName, group));
}

function mapExecutorErrorStatus(errorCode?: string): number {
  switch (errorCode) {
    case 'tier_c_forbidden':
    case 'R3_FORBIDDEN':
    case 'SCOPE_FORBIDDEN':
    case 'GROUP_FORBIDDEN':
    case 'tool_not_allowed':
    case 'path_denied':
    case 'permission_denied':
      return 403;
    case 'DIRTY_RENDERER_STATE':
    case 'LEASE_CONFLICT':
    case 'version_conflict':
    case 'conflict':
    case 'duplicate_idempotency':
      return 409;
    case 'invalid_args':
    case 'validation_error':
      return 400;
    case 'not_found':
      return 404;
    default:
      return 200;
  }
}

export function createExternalBridgeServer(
  deps: ExternalBridgeServerDeps,
): ExternalBridgeServer {
  const authManager =
    deps.authManager ??
    createBridgeAuthManager({
      masterToken: deps.masterToken,
      defaultScope: deps.defaultScope,
    });

  const classifyRisk = deps.classifyToolRisk ?? defaultClassifyToolRisk;
  const discoveryPath =
    deps.discoveryPath ?? getBridgeDiscoveryPath(deps.userDataDir);

  let mode: ExternalBridgeMode = deps.mode ?? 'headless';
  let httpServer: Server | null = null;
  let boundPort: number | null = null;
  let startedAt: string | null = null;

  const writeCurrentDiscovery = (): void => {
    if (boundPort === null || startedAt === null) {
      return;
    }
    writeBridgeDiscoveryFile(discoveryPath, {
      pid: process.pid,
      port: boundPort,
      host: '127.0.0.1',
      mode,
      token: authManager.getMasterToken(),
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      startedAt,
      ...(deps.userDataDir ? { userDataDir: deps.userDataDir } : {}),
    });
  };

  const recheckMasterClaimedClient = (
    req: IncomingMessage,
    baseAuth: BridgeAuthSuccess,
    bodyContext: Record<string, unknown> | undefined,
    fallbackClientId?: unknown,
  ): BridgeAuthSuccess | { statusCode: 401 | 403; errorCode: string; errorMessage: string } => {
    const rawClaimed =
      typeof bodyContext?.clientId === 'string'
        ? bodyContext.clientId
        : typeof fallbackClientId === 'string'
          ? fallbackClientId
          : '';
    const claimedClient = rawClaimed.trim().toLowerCase();
    if (!claimedClient || baseAuth.tokenType !== 'master') {
      return baseAuth;
    }
    const rechecked = authManager.authenticateRequest(req.headers, claimedClient);
    if (!rechecked.ok) {
      return rechecked;
    }
    const narrowedScope = narrowBridgeScope(baseAuth.scope, rechecked.scope);
    if (baseAuth.clientId !== 'external') {
      return {
        ...baseAuth,
        scope: narrowedScope,
      };
    }
    return {
      ...rechecked,
      scope: narrowedScope,
    };
  };

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    if (!isAllowedLoopbackHost(req.headers.host)) {
      sendJson(res, 403, {
        ok: false,
        errorCode: 'FORBIDDEN_HOST',
        errorMessage: 'Host header is not an allowed loopback address.',
      });
      return;
    }

    if (isForbiddenBrowserOrigin(req.headers.origin, deps.trustedOrigins)) {
      sendJson(res, 403, {
        ok: false,
        errorCode: 'FORBIDDEN_ORIGIN',
        errorMessage: 'Origin header is not in the trusted local whitelist.',
      });
      return;
    }

    applyTrustedCorsHeaders(req, res);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;
    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'GET' && pathname === '/health') {
      deps.onActivity?.({ method, path: pathname });
      sendJson(res, 200, {
        ok: true,
        status: 'ok',
        mode,
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        pid: process.pid,
      });
      return;
    }

    const auth = authManager.authenticateRequest(req.headers);
    if (!auth.ok) {
      sendJson(res, auth.statusCode, {
        ok: false,
        errorCode: auth.errorCode,
        errorMessage: auth.errorMessage,
      });
      return;
    }

    if (method === 'GET' && pathname === '/v1/status') {
      deps.onActivity?.({ method, path: pathname, clientId: auth.clientId });
      const status = await deps.executor.getStatus();
      const clientPolicies =
        status.clientPolicies && Object.keys(status.clientPolicies).length > 0
          ? status.clientPolicies
          : authManager.getClientPolicies();
      sendJson(res, 200, {
        ...status,
        mode,
        host: '127.0.0.1',
        port: boundPort ?? status.port,
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        clientPolicies,
      });
      return;
    }

    if (method === 'POST' && pathname === '/v1/tools/call') {
      const body = await readJsonBody(req);
      const rawToolName =
        typeof body.toolName === 'string' ? body.toolName.trim() : '';
      if (!rawToolName) {
        sendJson(res, 400, {
          ok: false,
          errorCode: 'INVALID_ARGS',
          errorMessage: 'toolName must be a non-empty string.',
        });
        return;
      }
      const toolName = deps.resolveToolName
        ? deps.resolveToolName(rawToolName)
        : resolveInternalToolName(rawToolName);

      if (
        body.args !== undefined &&
        (typeof body.args !== 'object' ||
          body.args === null ||
          Array.isArray(body.args))
      ) {
        sendJson(res, 400, {
          ok: false,
          errorCode: 'INVALID_ARGS',
          errorMessage: 'args must be a JSON object when provided.',
        });
        return;
      }
      const args = (body.args as Record<string, unknown> | undefined) ?? {};

      const bodyContext = extractBodyContext(body);

      const resolvedAuth = recheckMasterClaimedClient(req, auth, bodyContext);
      if ('errorCode' in resolvedAuth) {
        sendJson(res, resolvedAuth.statusCode, {
          ok: false,
          errorCode: resolvedAuth.errorCode,
          errorMessage: resolvedAuth.errorMessage,
        });
        return;
      }

      const effectiveScope = resolveEffectiveScope(
        resolvedAuth.scope,
        req.headers,
        bodyContext?.scope,
      );

      const riskLevel = classifyRisk(toolName, args);
      if (!isAllowedByBridgeScope(riskLevel, effectiveScope)) {
        sendJson(res, 403, {
          ok: false,
          toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: riskLevel === 'R3' ? 'R3_FORBIDDEN' : 'SCOPE_FORBIDDEN',
          errorMessage:
            riskLevel === 'R3'
              ? `Tool "${toolName}" is permanently blocked by R3 policy.`
              : `Scope "${effectiveScope}" does not permit ${riskLevel} tool "${toolName}".`,
        });
        return;
      }

      if (!isGroupAllowed(toolName, resolvedAuth.allowedGroups)) {
        sendJson(res, 403, {
          ok: false,
          toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'GROUP_FORBIDDEN',
          errorMessage: `Client "${resolvedAuth.clientId}" is not permitted to access tool "${toolName}".`,
        });
        return;
      }

      const requestedGroup =
        typeof bodyContext?.group === 'string'
          ? (bodyContext.group as McpToolDomainGroup)
          : undefined;
      if (requestedGroup && !matchToolDomainGroup(toolName, requestedGroup)) {
        sendJson(res, 403, {
          ok: false,
          toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'GROUP_FORBIDDEN',
          errorMessage: `Tool "${toolName}" is outside requested group "${requestedGroup}".`,
        });
        return;
      }

      deps.onActivity?.({
        method,
        path: pathname,
        clientId: resolvedAuth.clientId,
      });

      const response = await deps.executor.executeTool({
        toolName,
        args,
        context: {
          ...(bodyContext ?? {}),
          clientId: resolvedAuth.clientId,
          // Never allow request headers or body to escalate scope above token/policy scope.
          scope: effectiveScope,
          ...(requestedGroup ? { group: requestedGroup } : {}),
        },
      });

      const statusCode = response.ok
        ? 200
        : mapExecutorErrorStatus(response.errorCode);
      sendJson(res, statusCode, response);
      return;
    }

    if (method === 'POST' && pathname === '/v1/batch/begin') {
      const body = await readJsonBody(req);
      const bodyContext = extractBodyContext(body);

      const resolvedAuth = recheckMasterClaimedClient(req, auth, bodyContext, body.clientId);
      if ('errorCode' in resolvedAuth) {
        sendJson(res, resolvedAuth.statusCode, {
          ok: false,
          errorCode: resolvedAuth.errorCode,
          errorMessage: resolvedAuth.errorMessage,
        });
        return;
      }

      const effectiveScope = resolveEffectiveScope(
        resolvedAuth.scope,
        req.headers,
        bodyContext?.scope ?? body.scope,
      );

      if (effectiveScope === 'read') {
        sendJson(res, 403, {
          ok: false,
          errorCode: 'SCOPE_FORBIDDEN',
          errorMessage: 'Read-only scope cannot begin a write batch.',
        });
        return;
      }

      deps.onActivity?.({
        method,
        path: pathname,
        clientId: resolvedAuth.clientId,
      });

      const summary =
        typeof body.summary === 'string' ? body.summary : undefined;
      const result = await deps.executor.beginBatch({
        clientId: resolvedAuth.clientId,
        scope: effectiveScope,
        summary,
      });
      sendJson(
        res,
        result.ok ? 200 : mapExecutorErrorStatus(result.errorCode),
        result,
      );
      return;
    }

    if (method === 'POST' && pathname === '/v1/batch/commit') {
      const body = await readJsonBody(req);
      const bodyContext = extractBodyContext(body);
      const resolvedAuth = recheckMasterClaimedClient(req, auth, bodyContext, body.clientId);
      if ('errorCode' in resolvedAuth) {
        sendJson(res, resolvedAuth.statusCode, {
          ok: false,
          errorCode: resolvedAuth.errorCode,
          errorMessage: resolvedAuth.errorMessage,
        });
        return;
      }

      const effectiveScope = resolveEffectiveScope(
        resolvedAuth.scope,
        req.headers,
        bodyContext?.scope ?? body.scope,
      );
      if (effectiveScope === 'read') {
        sendJson(res, 403, {
          ok: false,
          errorCode: 'SCOPE_FORBIDDEN',
          errorMessage: 'Read-only scope cannot commit a write batch.',
        });
        return;
      }

      const batchId =
        typeof body.batchId === 'string' ? body.batchId.trim() : '';
      if (!batchId) {
        sendJson(res, 400, {
          ok: false,
          errorCode: 'INVALID_ARGS',
          errorMessage: 'batchId must be a non-empty string.',
        });
        return;
      }

      deps.onActivity?.({ method, path: pathname, clientId: resolvedAuth.clientId });
      const result = await deps.executor.commitBatch(batchId);
      sendJson(
        res,
        result.ok ? 200 : mapExecutorErrorStatus(result.errorCode),
        result,
      );
      return;
    }

    if (method === 'POST' && pathname === '/v1/batch/undo') {
      const body = await readJsonBody(req);
      const bodyContext = extractBodyContext(body);
      const resolvedAuth = recheckMasterClaimedClient(req, auth, bodyContext, body.clientId);
      if ('errorCode' in resolvedAuth) {
        sendJson(res, resolvedAuth.statusCode, {
          ok: false,
          errorCode: resolvedAuth.errorCode,
          errorMessage: resolvedAuth.errorMessage,
        });
        return;
      }

      const effectiveScope = resolveEffectiveScope(
        resolvedAuth.scope,
        req.headers,
        bodyContext?.scope ?? body.scope,
      );
      if (effectiveScope === 'read') {
        sendJson(res, 403, {
          ok: false,
          errorCode: 'SCOPE_FORBIDDEN',
          errorMessage: 'Read-only scope cannot undo a write batch.',
        });
        return;
      }

      const batchId =
        typeof body.batchId === 'string' ? body.batchId.trim() : '';
      if (!batchId) {
        sendJson(res, 400, {
          ok: false,
          errorCode: 'INVALID_ARGS',
          errorMessage: 'batchId must be a non-empty string.',
        });
        return;
      }

      deps.onActivity?.({ method, path: pathname, clientId: resolvedAuth.clientId });
      const result = await deps.executor.undoBatch(batchId);
      sendJson(
        res,
        result.ok ? 200 : mapExecutorErrorStatus(result.errorCode),
        result,
      );
      return;
    }

    if (pathname === '/mcp') {
      if (method !== 'POST' && method !== 'GET' && method !== 'DELETE') {
        sendJson(res, 405, {
          ok: false,
          errorCode: 'METHOD_NOT_ALLOWED',
          errorMessage: `Method ${method} is not allowed on /mcp.`,
        });
        return;
      }

      const requestedGroup = parsedUrl.searchParams.get('group');
      if (
        requestedGroup &&
        auth.allowedGroups !== undefined &&
        !auth.allowedGroups.includes('all') &&
        !auth.allowedGroups.includes(requestedGroup as McpToolDomainGroup)
      ) {
        sendJson(res, 403, {
          ok: false,
          errorCode: 'GROUP_FORBIDDEN',
          errorMessage: `Client "${auth.clientId}" is not allowed to query group "${requestedGroup}".`,
        });
        return;
      }

      deps.onActivity?.({ method, path: pathname, clientId: auth.clientId });

      if (!deps.mcpHandler) {
        sendJson(res, 501, {
          ok: false,
          errorCode: 'MCP_NOT_CONFIGURED',
          errorMessage: 'MCP handler is not attached to this bridge server.',
        });
        return;
      }

      const effectiveScope = resolveEffectiveScope(auth.scope, req.headers);

      await deps.mcpHandler(req, res, {
        clientId: auth.clientId,
        scope: effectiveScope,
        allowedGroups: auth.allowedGroups,
      });
      return;
    }

    sendJson(res, 404, {
      ok: false,
      errorCode: 'NOT_FOUND',
      errorMessage: `Route ${method} ${pathname} not found.`,
    });
  };

  let stopped = false;
  let startingServer: http.Server | null = null;

  return {
    start: async () => {
      stopped = false;
      if (httpServer && boundPort !== null && startedAt !== null) {
        return {
          port: boundPort,
          host: '127.0.0.1',
          baseUrl: `http://127.0.0.1:${boundPort}`,
          token: authManager.getMasterToken(),
          discoveryPath,
          startedAt,
          mode,
        };
      }

      const server = http.createServer((req, res) => {
        void handleRequest(req, res).catch((err: unknown) => {
          if (err instanceof HttpRequestBodyError) {
            sendJson(res, err.statusCode, {
              ok: false,
              errorCode: err.errorCode,
              errorMessage: err.message,
            });
            return;
          }
          sendJson(res, 500, {
            ok: false,
            errorCode: 'INTERNAL_ERROR',
            errorMessage:
              err instanceof Error ? err.message : 'Internal bridge server error.',
          });
        });
      });
      startingServer = server;

      try {
        await new Promise<void>((resolve, reject) => {
          const onError = (err: Error) => {
            server.off('listening', onListening);
            reject(err);
          };
          const onListening = () => {
            server.off('error', onError);
            resolve();
          };
          server.once('error', onError);
          server.once('listening', onListening);
          server.listen(deps.port ?? 0, '127.0.0.1');
        });
      } catch (error) {
        if (startingServer === server) {
          startingServer = null;
        }
        throw error;
      }

      if (startingServer === server) {
        startingServer = null;
      }

      if (stopped) {
        await new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        });
        throw new Error('External bridge server stopped before startup finished.');
      }

      const address = server.address() as AddressInfo | null;
      if (!address || typeof address.port !== 'number') {
        server.close();
        throw new Error('Failed to bind external bridge server to 127.0.0.1.');
      }

      httpServer = server;
      boundPort = address.port;
      startedAt = new Date().toISOString();
      writeCurrentDiscovery();

      return {
        port: boundPort,
        host: '127.0.0.1',
        baseUrl: `http://127.0.0.1:${boundPort}`,
        token: authManager.getMasterToken(),
        discoveryPath,
        startedAt,
        mode,
      };
    },

    stop: async () => {
      stopped = true;
      const pendingServer = startingServer;
      startingServer = null;
      const serverToClose = httpServer;
      httpServer = null;
      boundPort = null;
      startedAt = null;

      removeBridgeDiscoveryFile(discoveryPath, process.pid);

      const closeTarget = serverToClose ?? pendingServer;
      if (!closeTarget) {
        return;
      }

      await new Promise<void>((resolve) => {
        closeTarget.closeAllConnections?.();
        closeTarget.close(() => resolve());
      });
    },

    setMode: (nextMode) => {
      mode = nextMode;
      writeCurrentDiscovery();
    },

    getMode: () => mode,

    getPort: () => boundPort,

    getAuthManager: () => authManager,
  };
}
