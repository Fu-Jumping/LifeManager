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
  ExternalBridgeStatusSnapshot,
  ExternalClientId,
  ExternalRiskLevel,
  McpToolDomainGroup,
} from '../../src/shared/externalAgentTypes';
import type { AgentActiveViewContext } from '../../src/types/aiAgent';
import {
  isAllowedByBridgeScope,
  isToolAllowedByGroups,
  matchToolDomainGroup,
  type ExternalBridgeExecutor,
} from './bridgeContract';
import {
  createBridgeAuthManager,
  extractBearerToken,
  intersectAllowedGroups,
  isAllowedLoopbackHost,
  isForbiddenBrowserOrigin,
  narrowBridgeScope,
  narrowExportScope,
  type BridgeAuthManager,
  type BridgeAuthSuccess,
} from './bridgeAuth';
import type {
  FocusLockBridgeStatePayload,
  FocusLockExtensionHeartbeatInput,
} from '../focusLockdown/coordinator';
import type { FocusLockExtensionStatus } from '../../src/shared/focusLockTypes';
import {
  BRIDGE_PROTOCOL_VERSION,
  getBridgeDiscoveryPath,
  removeBridgeDiscoveryFile,
  writeBridgeDiscoveryFile,
} from './discovery';
import { isInternalOnlyToolName, resolveInternalToolName } from './toolNaming';
import { classifyExternalRisk, classifyExternalToolAccess } from './riskEngine';
import { redactBridgeStatusSnapshot } from './statusRedaction';

const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

export const defaultClassifyToolRisk = (
  toolName: string,
  args: Record<string, unknown> = {},
): ExternalRiskLevel => classifyExternalRisk({ toolName, args });

export interface BridgeMcpRequestContext {
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  allowExport?: boolean;
  allowedGroups?: McpToolDomainGroup[];
  tokenType?: 'master' | 'scoped';
}

export type BridgeMcpHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  context: BridgeMcpRequestContext,
) => Promise<void> | void;

export interface FocusLockBridgeHandlers {
  validateToken: (token: string) => boolean;
  getState: () => FocusLockBridgeStatePayload;
  recordHeartbeat: (input?: FocusLockExtensionHeartbeatInput) => FocusLockExtensionStatus;
}

export interface ExternalBridgeServerDeps {
  userDataDir?: string;
  discoveryPath?: string;
  port?: number;
  preferredPorts?: readonly number[];
  bodyReadTimeoutMs?: number;
  mode?: ExternalBridgeMode;
  authManager?: BridgeAuthManager;
  masterToken?: string;
  defaultScope?: BridgeScope;
  executor: ExternalBridgeExecutor;
  mcpHandler?: BridgeMcpHandler;
  focusLockBridge?: FocusLockBridgeHandlers;
  classifyToolRisk?: (
    toolName: string,
    args: Record<string, unknown>,
  ) => ExternalRiskLevel;
  isInternalOnlyTool?: (toolName: string) => boolean;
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

const JSON_BODY_READ_TIMEOUT_MS = 15_000;
const CONNECTION_CLOSE_DESTROY_FALLBACK_MS = 500;

async function readJsonBody(
  req: IncomingMessage,
  timeoutMs: number = JSON_BODY_READ_TIMEOUT_MS,
): Promise<Record<string, unknown>> {
  const raw = await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const cleanup = () => {
      clearTimeout(bodyTimer);
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.off('aborted', onAborted);
      req.off('close', onClose);
    };

    const fail = (error: unknown) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error);
    };

    const onData = (chunk: Buffer | string) => {
      if (settled) {
        return;
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        req.pause();
        fail(
          new HttpRequestBodyError(
            413,
            'PAYLOAD_TOO_LARGE',
            'Request body exceeds maximum allowed size.',
          ),
        );
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks).toString('utf8').trim());
    };

    const onError = (error: Error) => {
      fail(error);
    };

    const onAborted = () => {
      fail(
        new HttpRequestBodyError(
          400,
          'REQUEST_ABORTED',
          'Request body was aborted before completion.',
        ),
      );
    };

    const onClose = () => {
      if (!settled && !req.complete) {
        fail(
          new HttpRequestBodyError(
            400,
            'REQUEST_ABORTED',
            'Request connection closed before body completed.',
          ),
        );
      }
    };

    const bodyTimer = setTimeout(() => {
      req.pause();
      fail(
        new HttpRequestBodyError(
          408,
          'REQUEST_TIMEOUT',
          'Request body read timed out.',
        ),
      );
    }, timeoutMs);
    bodyTimer.unref?.();

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);
    req.on('close', onClose);
  });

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
  if (res.writableEnded || res.destroyed) {
    return;
  }
  if (res.headersSent) {
    res.end();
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
    const trimmed = origin.trim();
    let normalizedOrigin = trimmed;
    try {
      const parsed = new URL(trimmed);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:')
        && parsed.origin !== 'null'
      ) {
        normalizedOrigin = parsed.origin;
      }
    } catch {
      normalizedOrigin = trimmed;
    }
    res.setHeader('Access-Control-Allow-Origin', normalizedOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Lifemanager-Client, X-LM-Client-Id, X-LM-Scope, X-LM-Export-Scope, X-LM-Request-Id, Mcp-Session-Id, MCP-Protocol-Version',
    );
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Mcp-Session-Id, MCP-Protocol-Version',
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  }
}

function resolveStrictExportScope(
  granted: boolean,
  requestedHeader: string | string[] | undefined,
): boolean {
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

interface ValidatedToolBodyContext {
  clientId?: string;
  scope?: string;
  allowExport?: boolean;
  group?: string;
  batchId?: string;
  requestId?: string;
  dryRun?: boolean;
  activeViewContext?: AgentActiveViewContext;
}

function extractValidatedToolContext(
  rawContext: unknown,
): { ok: true; context: ValidatedToolBodyContext } | { ok: false; errorMessage: string } {
  if (rawContext === undefined) {
    return { ok: true, context: {} };
  }
  if (typeof rawContext !== 'object' || rawContext === null || Array.isArray(rawContext)) {
    return { ok: false, errorMessage: 'context must be a JSON object when provided.' };
  }
  const obj = rawContext as Record<string, unknown>;
  const validated: ValidatedToolBodyContext = {};

  if (obj.clientId !== undefined) {
    if (typeof obj.clientId !== 'string' || !obj.clientId.trim()) {
      return { ok: false, errorMessage: 'context.clientId must be a non-empty string.' };
    }
    validated.clientId = obj.clientId.trim();
  }
  if (obj.scope !== undefined) {
    if (typeof obj.scope !== 'string') {
      return { ok: false, errorMessage: 'context.scope must be a string.' };
    }
    validated.scope = obj.scope;
  }
  if (obj.allowExport !== undefined) {
    if (typeof obj.allowExport !== 'boolean') {
      return { ok: false, errorMessage: 'context.allowExport must be a boolean.' };
    }
    validated.allowExport = obj.allowExport;
  }
  if (obj.group !== undefined) {
    if (typeof obj.group !== 'string') {
      return { ok: false, errorMessage: 'context.group must be a string.' };
    }
    validated.group = obj.group;
  }
  if (obj.batchId !== undefined) {
    if (typeof obj.batchId !== 'string' || !obj.batchId.trim()) {
      return { ok: false, errorMessage: 'context.batchId must be a non-empty string.' };
    }
    validated.batchId = obj.batchId.trim();
  }
  if (obj.requestId !== undefined) {
    if (typeof obj.requestId !== 'string' || !obj.requestId.trim()) {
      return { ok: false, errorMessage: 'context.requestId must be a non-empty string.' };
    }
    validated.requestId = obj.requestId.trim();
  }
  if (obj.dryRun !== undefined) {
    if (typeof obj.dryRun !== 'boolean') {
      return { ok: false, errorMessage: 'context.dryRun must be a boolean.' };
    }
    validated.dryRun = obj.dryRun;
  }
  if (obj.activeViewContext !== undefined) {
    if (
      typeof obj.activeViewContext !== 'object' ||
      obj.activeViewContext === null ||
      Array.isArray(obj.activeViewContext)
    ) {
      return { ok: false, errorMessage: 'context.activeViewContext must be a JSON object.' };
    }
    validated.activeViewContext = obj.activeViewContext as AgentActiveViewContext;
  }
  if (obj.nowIso !== undefined && typeof obj.nowIso !== 'string') {
    return { ok: false, errorMessage: 'context.nowIso must be a string when provided.' };
  }
  // Never accept client-supplied nowIso or bypassHitlWithSnapshot from HTTP /v1/tools/call.

  return { ok: true, context: validated };
}

function mapExecutorErrorStatus(errorCode?: string): number {
  switch (errorCode) {
    case 'tier_c_forbidden':
    case 'R3_FORBIDDEN':
    case 'SCOPE_FORBIDDEN':
    case 'SCOPE_INSUFFICIENT':
    case 'EXPORT_SCOPE_REQUIRED':
    case 'GROUP_FORBIDDEN':
    case 'TOOL_FORBIDDEN':
    case 'CLIENT_MISMATCH':
    case 'CLIENT_DISABLED':
    case 'tool_not_allowed':
    case 'path_denied':
    case 'permission_denied':
    case 'RESTORE_PATH_UNSAFE':
      return 403;
    case 'DIRTY_RENDERER_STATE':
    case 'LEASE_BUSY':
    case 'LEASE_CONFLICT':
    case 'LEASE_NOT_ACTIVE':
    case 'BATCH_ALREADY_EXISTS':
    case 'BATCH_NOT_OPEN':
    case 'BATCH_ALREADY_UNDONE':
    case 'DEFERRED_FOCUS_CONFIRMATION_REQUIRED':
    case 'DEFERRED_WRITE_CANCELLED':
    case 'DEFERRED_WRITE_EXPIRED':
    case 'NO_DEFERRED_WRITE_PENDING':
    case 'FOCUS_LOCK_ACTIVE':
    case 'FOCUS_LOCKED':
    case 'needs_approval':
    case 'POST_BATCH_CONFLICT':
    case 'version_conflict':
    case 'conflict':
    case 'duplicate_idempotency':
      return 409;
    case 'INVALID_ARGS':
    case 'invalid_args':
    case 'validation_error':
      return 400;
    case 'BATCH_NOT_FOUND':
    case 'not_found':
      return 404;
    case 'TOOL_EXCEPTION':
    case 'COMMIT_FAILED':
    case 'ROLLBACK_FAILED':
    case 'UNDO_FAILED':
    case 'DRY_RUN_FAILED':
    case 'DRY_RUN_UNAVAILABLE':
    case 'SNAPSHOT_CORRUPTED':
    case 'SNAPSHOT_RESTORE_FAILED':
    case 'TOKEN_UNDO_FAILED':
    case 'UNDO_UNAVAILABLE':
    case 'TOOL_FAILED':
      return 500;
    default:
      return 500;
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
  const bodyReadTimeoutMs =
    typeof deps.bodyReadTimeoutMs === 'number' && deps.bodyReadTimeoutMs > 0
      ? deps.bodyReadTimeoutMs
      : JSON_BODY_READ_TIMEOUT_MS;

  const ensureBatchWriteAllowed = (
    res: ServerResponse,
    resolvedAuth: BridgeAuthSuccess,
    effectiveScope: BridgeScope,
    action: 'begin' | 'commit' | 'undo',
  ): boolean => {
    if (effectiveScope === 'read') {
      sendJson(res, 403, {
        ok: false,
        errorCode: 'SCOPE_FORBIDDEN',
        errorMessage: `Read-only scope cannot ${action} a write batch.`,
      });
      return false;
    }
    if (resolvedAuth.allowedGroups !== undefined && resolvedAuth.allowedGroups.length === 0) {
      sendJson(res, 403, {
        ok: false,
        errorCode: 'GROUP_FORBIDDEN',
        errorMessage: `Client "${resolvedAuth.clientId}" has no permitted tool groups to ${action} a write batch.`,
      });
      return false;
    }
    return true;
  };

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
    const mergedAllowedGroups = intersectAllowedGroups(
      baseAuth.allowedGroups,
      rechecked.allowedGroups,
    );
    if (baseAuth.clientId !== 'external') {
      return {
        ...baseAuth,
        scope: narrowedScope,
        allowExport: baseAuth.allowExport && rechecked.allowExport,
        allowedGroups: mergedAllowedGroups,
      };
    }
    return {
      ...rechecked,
      scope: narrowedScope,
      allowExport: rechecked.allowExport,
      allowedGroups: mergedAllowedGroups,
    };
  };

const CHROME_EXTENSION_ORIGIN_RE = /^chrome-extension:\/\/[a-p]{32}$/;
const FOCUS_LOCK_BRIDGE_HEADER = 'X-LifeManager-Bridge';
const FOCUS_LOCK_BRIDGE_HEADER_VALUE = 'focus-lock';

function matchChromeExtensionOrigin(
  originHeader: string | string[] | undefined,
): string | null {
  if (typeof originHeader !== 'string') return null;
  const trimmed = originHeader.trim();
  return CHROME_EXTENSION_ORIGIN_RE.test(trimmed) ? trimmed : null;
}

function isFocusLockExtensionPath(pathname: string): boolean {
  return (
    pathname === '/v1/focus-lock/ping'
    || pathname === '/v1/focus-lock/state'
    || pathname === '/v1/focus-lock/heartbeat'
  );
}

let boundFocusLockExtensionOrigin: string | null = null;
let boundFocusLockOriginToken: string | null = null;

function applyFocusLockCorsHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  extensionOrigin: string | null,
): void {
  if (extensionOrigin) {
    res.setHeader('Access-Control-Allow-Origin', extensionOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Expose-Headers', FOCUS_LOCK_BRIDGE_HEADER);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    return;
  }
  applyTrustedCorsHeaders(req, res);
  if (req.headers.origin) {
    res.setHeader(
      'Access-Control-Expose-Headers',
      `Mcp-Session-Id, MCP-Protocol-Version, ${FOCUS_LOCK_BRIDGE_HEADER}`,
    );
  }
}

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

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      sendJson(res, 400, {
        ok: false,
        errorCode: 'INVALID_URL',
        errorMessage: 'Malformed request URL.',
      });
      return;
    }
    const pathname = parsedUrl.pathname;
    const method = (req.method ?? 'GET').toUpperCase();

    // 浏览器伴侣插件独立只读/心跳通道：严格隔离独立配对码与 chrome-extension:// Origin，绝不触碰工具或 MCP 通道。
    if (deps.focusLockBridge && isFocusLockExtensionPath(pathname)) {
      const extOrigin = matchChromeExtensionOrigin(req.headers.origin);
      if (
        req.headers.origin !== undefined
        && !extOrigin
        && isForbiddenBrowserOrigin(req.headers.origin, deps.trustedOrigins)
      ) {
        sendJson(res, 403, {
          ok: false,
          errorCode: 'FORBIDDEN_ORIGIN',
          errorMessage: 'Origin header is not allowed on focus-lock extension endpoints.',
        });
        return;
      }

      res.setHeader(FOCUS_LOCK_BRIDGE_HEADER, FOCUS_LOCK_BRIDGE_HEADER_VALUE);
      applyFocusLockCorsHeaders(req, res, extOrigin);

      if (method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      // SEC-02: 无鉴权探针供扩展在发送 lmfg_ 配对码前确认桌面端身份头。
      if (method === 'GET' && pathname === '/v1/focus-lock/ping') {
        sendJson(res, 200, {
          ok: true,
          service: 'lifemanager-focus-lock',
        });
        return;
      }

      const providedToken = extractBearerToken(req.headers.authorization);
      if (!providedToken || !deps.focusLockBridge.validateToken(providedToken)) {
        sendJson(res, 401, {
          ok: false,
          errorCode: 'INVALID_TOKEN',
          errorMessage: 'Invalid focus-lock extension pairing token.',
        });
        return;
      }

      // SEC-09: 首次合法扩展配对时绑定单个 chrome-extension:// Origin；轮换配对码后允许重新绑定。
      if (extOrigin) {
        if (!boundFocusLockExtensionOrigin || boundFocusLockOriginToken !== providedToken) {
          boundFocusLockExtensionOrigin = extOrigin;
          boundFocusLockOriginToken = providedToken;
        } else if (boundFocusLockExtensionOrigin !== extOrigin) {
          sendJson(res, 403, {
            ok: false,
            errorCode: 'FORBIDDEN_ORIGIN',
            errorMessage: 'Origin does not match the paired focus-lock extension.',
          });
          return;
        }
      }

      if (method === 'GET' && pathname === '/v1/focus-lock/state') {
        sendJson(res, 200, {
          ok: true,
          state: deps.focusLockBridge.getState(),
        });
        return;
      }

      if (method === 'POST' && pathname === '/v1/focus-lock/heartbeat') {
        const body = await readJsonBody(req, bodyReadTimeoutMs);
        const status = deps.focusLockBridge.recordHeartbeat({
          extensionVersion: typeof body.extensionVersion === 'string' ? body.extensionVersion : undefined,
          incognitoAllowed: typeof body.incognitoAllowed === 'boolean' ? body.incognitoAllowed : null,
          activeRuleCount: typeof body.activeRuleCount === 'number' ? body.activeRuleCount : undefined,
        });
        sendJson(res, 200, {
          ok: true,
          status,
          state: deps.focusLockBridge.getState(),
        });
        return;
      }

      sendJson(res, 405, {
        ok: false,
        errorCode: 'METHOD_NOT_ALLOWED',
        errorMessage: `Method ${method} is not allowed on ${pathname}.`,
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

    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (method === 'GET' && pathname === '/health') {
      if (req.headers.authorization !== undefined) {
        const healthAuth = authManager.authenticateRequest(req.headers);
        if (!healthAuth.ok) {
          sendJson(res, healthAuth.statusCode, {
            ok: false,
            errorCode: healthAuth.errorCode,
            errorMessage: healthAuth.errorMessage,
          });
          return;
        }
      }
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
      const effectiveScope = resolveEffectiveScope(auth.scope, req.headers);
      const status = await deps.executor.getStatus();
      const clientPolicies =
        status.clientPolicies && Object.keys(status.clientPolicies).length > 0
          ? status.clientPolicies
          : authManager.getClientPolicies();
      const fullStatus: ExternalBridgeStatusSnapshot = {
        ...status,
        mode,
        host: '127.0.0.1',
        port: boundPort ?? status.port,
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        clientPolicies,
      };
      const shouldRedact =
        auth.tokenType === 'scoped'
        || effectiveScope === 'read'
        || auth.allowedGroups !== undefined;
      const effectiveAllowExport = resolveStrictExportScope(
        auth.allowExport,
        req.headers['x-lm-export-scope'],
      );
      sendJson(
        res,
        200,
        shouldRedact
          ? redactBridgeStatusSnapshot(fullStatus, {
              clientId: auth.clientId,
              effectiveScope,
              allowExport: effectiveAllowExport,
              allowedGroups: auth.allowedGroups,
            })
          : fullStatus,
      );
      return;
    }

    if (method === 'POST' && pathname === '/v1/tools/call') {
      const body = await readJsonBody(req, bodyReadTimeoutMs);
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

      const contextValidation = extractValidatedToolContext(body.context);
      if (!contextValidation.ok) {
        sendJson(res, 400, {
          ok: false,
          errorCode: 'INVALID_ARGS',
          errorMessage: contextValidation.errorMessage,
        });
        return;
      }
      const validatedContext = contextValidation.context;

      const resolvedAuth = recheckMasterClaimedClient(
        req,
        auth,
        validatedContext as Record<string, unknown>,
      );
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
        validatedContext.scope,
      );
      const effectiveAllowExport =
        resolveStrictExportScope(resolvedAuth.allowExport, req.headers['x-lm-export-scope'])
        && validatedContext.allowExport !== false;

      if (isInternalOnlyToolName(toolName) || deps.isInternalOnlyTool?.(toolName) === true) {
        sendJson(res, 403, {
          ok: false,
          toolName,
          riskLevel: 'R0',
          undoAvailable: false,
          errorCode: 'TOOL_FORBIDDEN',
          errorMessage: `Tool "${toolName}" is internal-only and not exposed to external clients.`,
        });
        return;
      }

      const riskLevel = classifyRisk(toolName, args);
      const isDryRun = validatedContext.dryRun === true;
      if (riskLevel === 'R3') {
        sendJson(res, 403, {
          ok: false,
          toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'R3_FORBIDDEN',
          errorMessage: `Tool "${toolName}" is permanently blocked by R3 policy.`,
        });
        return;
      }

      const requiresExportScope = classifyExternalToolAccess({ toolName, args }).requiresExportScope;
      if (requiresExportScope && !effectiveAllowExport) {
        sendJson(res, 403, {
          ok: false,
          toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'EXPORT_SCOPE_REQUIRED',
          errorMessage:
            '当前外部客户端未开启「允许导出总结图」权限（EXPORT_SCOPE_REQUIRED），请在应用内外部桌面 AI 协同中心显式开启后重试',
        });
        return;
      }

      const isReadDryRunWrite =
        isDryRun && effectiveScope === 'read' && (riskLevel === 'R1' || riskLevel === 'R2');
      if (isReadDryRunWrite || (!isDryRun && !isAllowedByBridgeScope(riskLevel, effectiveScope))) {
        sendJson(res, 403, {
          ok: false,
          toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: isReadDryRunWrite ? 'SCOPE_INSUFFICIENT' : 'SCOPE_FORBIDDEN',
          errorMessage: isReadDryRunWrite
            ? `Scope "${effectiveScope}" does not permit dry-run for ${riskLevel} tool "${toolName}".`
            : `Scope "${effectiveScope}" does not permit ${riskLevel} tool "${toolName}".`,
        });
        return;
      }

      if (!isToolAllowedByGroups(toolName, resolvedAuth.allowedGroups)) {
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

      const requestedGroup = validatedContext.group
        ? (validatedContext.group as McpToolDomainGroup)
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
          ...(validatedContext.batchId !== undefined
            ? { batchId: validatedContext.batchId }
            : {}),
          ...(validatedContext.requestId !== undefined
            ? { requestId: validatedContext.requestId }
            : {}),
          ...(validatedContext.dryRun !== undefined
            ? { dryRun: validatedContext.dryRun }
            : {}),
          ...(validatedContext.activeViewContext !== undefined
            ? { activeViewContext: validatedContext.activeViewContext }
            : {}),
          clientId: resolvedAuth.clientId,
          // Never allow request headers or body to escalate scope above token/policy scope.
          scope: effectiveScope,
          allowExport: effectiveAllowExport,
          ...(requestedGroup ? { group: requestedGroup } : {}),
          ...(resolvedAuth.allowedGroups !== undefined
            ? { allowedGroups: resolvedAuth.allowedGroups }
            : {}),
        },
      });

      const statusCode = response.ok
        ? 200
        : mapExecutorErrorStatus(response.errorCode);
      sendJson(res, statusCode, response);
      return;
    }

    if (method === 'POST' && pathname === '/v1/batch/begin') {
      const body = await readJsonBody(req, bodyReadTimeoutMs);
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

      if (!ensureBatchWriteAllowed(res, resolvedAuth, effectiveScope, 'begin')) {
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
      const body = await readJsonBody(req, bodyReadTimeoutMs);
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
      if (!ensureBatchWriteAllowed(res, resolvedAuth, effectiveScope, 'commit')) {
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
      const result = await deps.executor.commitBatch(batchId, {
        clientId: resolvedAuth.clientId,
      });
      sendJson(
        res,
        result.ok ? 200 : mapExecutorErrorStatus(result.errorCode),
        result,
      );
      return;
    }

    if (method === 'POST' && pathname === '/v1/batch/undo') {
      const body = await readJsonBody(req, bodyReadTimeoutMs);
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
      if (!ensureBatchWriteAllowed(res, resolvedAuth, effectiveScope, 'undo')) {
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
      const result = await deps.executor.undoBatch(batchId, {
        ...(body.force === true ? { force: true } : {}),
        clientId: resolvedAuth.clientId,
        scope: effectiveScope,
      });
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

      if (method === 'GET') {
        // SSE 长连接豁免请求体/空闲超时，防止正常事件流被误断。
        req.setTimeout(0);
        res.setTimeout(0);
      }

      await deps.mcpHandler(req, res, {
        clientId: auth.clientId,
        scope: effectiveScope,
        allowExport: auth.allowExport,
        allowedGroups: auth.allowedGroups,
        tokenType: auth.tokenType,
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
  let stopEpoch = 0;
  let startingServer: http.Server | null = null;
  let startPromise: Promise<StartedBridgeInfo> | null = null;
  let abortPendingListen: (() => void) | null = null;

  return {
    start: async () => {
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

      const callerEpoch = stopEpoch;

      while (startPromise && stopped) {
        await startPromise.catch(() => undefined);
      }

      if (stopEpoch !== callerEpoch) {
        throw new Error('External bridge server stopped before startup finished.');
      }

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

      if (startPromise) {
        return startPromise;
      }

      stopped = false;
      const myEpoch = callerEpoch;
      const isAbortedByStop = () => stopped || myEpoch !== stopEpoch;

      const pendingStart = (async (): Promise<StartedBridgeInfo> => {
        const server = http.createServer((req, res) => {
          void handleRequest(req, res).catch((err: unknown) => {
            if (err instanceof HttpRequestBodyError) {
              if (err.statusCode === 413 || err.statusCode === 408) {
                if (!res.headersSent) {
                  res.setHeader('Connection', 'close');
                }
                let destroyed = false;
                const destroyTimer = setTimeout(() => {
                  if (!destroyed) {
                    destroyed = true;
                    req.destroy();
                  }
                }, CONNECTION_CLOSE_DESTROY_FALLBACK_MS);
                destroyTimer.unref?.();
                const destroyAfterResponse = () => {
                  if (destroyed) {
                    return;
                  }
                  destroyed = true;
                  clearTimeout(destroyTimer);
                  res.off('finish', destroyAfterResponse);
                  res.off('close', destroyAfterResponse);
                  req.destroy();
                };
                res.once('finish', destroyAfterResponse);
                res.once('close', destroyAfterResponse);
              }
              sendJson(res, err.statusCode, {
                ok: false,
                errorCode: err.errorCode,
                errorMessage: err.message,
              });
              return;
            }
            console.error('[externalBridgeServer] Unhandled request error:', err);
            sendJson(res, 500, {
              ok: false,
              errorCode: 'INTERNAL_ERROR',
              errorMessage: 'Internal bridge server error.',
            });
          });
        });
        server.maxConnections = 64;
        server.headersTimeout = 15_000;
        server.requestTimeout = 60_000;
        server.keepAliveTimeout = 5_000;
        startingServer = server;

        const portsToTry: number[] = deps.port !== undefined
          ? [deps.port]
          : deps.preferredPorts && deps.preferredPorts.length > 0
            ? [...deps.preferredPorts, 0]
            : [0];

        const listenOnPort = (targetPort: number): Promise<void> =>
          new Promise<void>((resolve, reject) => {
            if (isAbortedByStop()) {
              reject(new Error('External bridge server stopped before startup finished.'));
              return;
            }
            const swallowLateError = () => undefined;
            function cleanup() {
              if (abortPendingListen === abortThisListen) {
                abortPendingListen = null;
              }
              server.off('error', onError);
              server.off('listening', onListening);
              server.off('close', onClose);
            }
            function onError(err: Error) {
              cleanup();
              reject(err);
            }
            function onListening() {
              cleanup();
              resolve();
            }
            function onClose() {
              cleanup();
              reject(new Error('External bridge server stopped before startup finished.'));
            }
            function abortThisListen() {
              cleanup();
              server.once('error', swallowLateError);
              reject(new Error('External bridge server stopped before startup finished.'));
            }
            abortPendingListen = abortThisListen;
            server.once('error', onError);
            server.once('listening', onListening);
            server.once('close', onClose);
            server.listen(targetPort, '127.0.0.1');
          });

        let bound = false;
        try {
          let lastError: unknown;
          for (const candidatePort of portsToTry) {
            if (isAbortedByStop()) {
              break;
            }
            try {
              await listenOnPort(candidatePort);
              bound = true;
              break;
            } catch (err) {
              lastError = err;
              if (isAbortedByStop()) {
                break;
              }
              const code = (err as NodeJS.ErrnoException | undefined)?.code;
              if (candidatePort !== 0 && (code === 'EADDRINUSE' || code === 'EACCES')) {
                continue;
              }
              throw err;
            }
          }
          if (isAbortedByStop()) {
            if (bound) {
              await new Promise<void>((resolve) => {
                server.closeAllConnections?.();
                server.close(() => resolve());
              });
            }
            throw new Error('External bridge server stopped before startup finished.');
          }
          if (!bound) {
            throw lastError ?? new Error('Failed to bind external bridge server port.');
          }
        } catch (error) {
          if (startingServer === server) {
            startingServer = null;
          }
          throw error;
        }

        if (startingServer === server) {
          startingServer = null;
        }

        if (isAbortedByStop()) {
          await new Promise<void>((resolve) => {
            server.closeAllConnections?.();
            server.close(() => resolve());
          });
          throw new Error('External bridge server stopped before startup finished.');
        }

        const address = server.address() as AddressInfo | null;
        if (!address || typeof address.port !== 'number') {
          await new Promise<void>((resolve) => {
            server.closeAllConnections?.();
            server.close(() => resolve());
          });
          throw new Error('Failed to bind external bridge server to 127.0.0.1.');
        }

        httpServer = server;
        boundPort = address.port;
        startedAt = new Date().toISOString();
        try {
          writeCurrentDiscovery();
        } catch (error) {
          httpServer = null;
          boundPort = null;
          startedAt = null;
          await new Promise<void>((resolve) => {
            server.closeAllConnections?.();
            server.close(() => resolve());
          });
          throw error;
        }

        return {
          port: boundPort,
          host: '127.0.0.1',
          baseUrl: `http://127.0.0.1:${boundPort}`,
          token: authManager.getMasterToken(),
          discoveryPath,
          startedAt,
          mode,
        };
      })().finally(() => {
        if (startPromise === pendingStart) {
          startPromise = null;
        }
      });

      startPromise = pendingStart;
      return pendingStart;
    },

    stop: async () => {
      stopped = true;
      stopEpoch += 1;
      const abortListen = abortPendingListen;
      abortPendingListen = null;
      abortListen?.();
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
      const prevMode = mode;
      mode = nextMode;
      try {
        writeCurrentDiscovery();
      } catch (error) {
        mode = prevMode;
        throw error;
      }
    },

    getMode: () => mode,

    getPort: () => boundPort,

    getAuthManager: () => authManager,
  };
}
