import crypto from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import {
  EXTERNAL_CLIENT_IDS,
  type BridgeClientPolicy,
  type BridgeScope,
  type ExternalClientId,
  type McpToolDomainGroup,
} from '../../src/shared/externalAgentTypes';

const LOOPBACK_HOST_PATTERN =
  /^(127\.0\.0\.1|localhost|\[::1\])(?::([1-9]\d{0,4}))?$/;

const ALLOWED_LOOPBACK_ORIGIN_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

const EXTERNAL_CLIENT_ID_SET: ReadonlySet<string> = new Set(EXTERNAL_CLIENT_IDS);

const BRIDGE_SCOPE_RANK: Record<BridgeScope, number> = {
  read: 0,
  write_r1: 1,
  write_r2_trusted_snapshot: 2,
};

function isBridgeScope(value: string): value is BridgeScope {
  return Object.prototype.hasOwnProperty.call(BRIDGE_SCOPE_RANK, value);
}

/**
 * 单向收窄桥接作用域：只允许向更低权限降级，绝不允许提权；未知或非法请求值安全收窄为只读。
 */
export function narrowBridgeScope(
  granted: BridgeScope,
  requested?: BridgeScope | string | null,
): BridgeScope {
  const safeGranted: BridgeScope = isBridgeScope(granted) ? granted : 'read';
  if (requested === undefined || requested === null) {
    return safeGranted;
  }
  if (typeof requested !== 'string') {
    return 'read';
  }
  const normalized = requested.trim().toLowerCase();
  if (!normalized) {
    return safeGranted;
  }
  if (!isBridgeScope(normalized)) {
    return 'read';
  }
  return BRIDGE_SCOPE_RANK[normalized] < BRIDGE_SCOPE_RANK[safeGranted]
    ? normalized
    : safeGranted;
}

function readNormalizedHeaderValue(
  headerValue: string | string[] | undefined,
): string | undefined {
  if (typeof headerValue === 'string') {
    const trimmed = headerValue.trim().toLowerCase();
    return trimmed || undefined;
  }
  if (Array.isArray(headerValue)) {
    for (const item of headerValue) {
      if (typeof item === 'string') {
        const trimmed = item.trim().toLowerCase();
        if (trimmed) {
          return trimmed;
        }
      }
    }
  }
  return undefined;
}

/**
 * 按优先级解析请求声明的客户端标识：`claimedClientId` > `x-lm-client-id` > `x-lifemanager-client`。
 */
export function resolveClaimedClientId(
  headers: IncomingHttpHeaders,
  claimedClientId?: string,
): string {
  const direct = claimedClientId?.trim().toLowerCase();
  if (direct) {
    return direct;
  }
  const lmClientId = readNormalizedHeaderValue(headers['x-lm-client-id']);
  if (lmClientId) {
    return lmClientId;
  }
  const legacyClientId = readNormalizedHeaderValue(headers['x-lifemanager-client']);
  if (legacyClientId) {
    return legacyClientId;
  }
  return 'external';
}

export function isKnownExternalClientId(value: string): value is ExternalClientId {
  return EXTERNAL_CLIENT_ID_SET.has(value);
}

export function generateBridgeToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function verifyBearerToken(
  providedToken: string | undefined | null,
  expectedToken: string,
): boolean {
  if (typeof providedToken !== 'string' || typeof expectedToken !== 'string') {
    return false;
  }
  if (providedToken.length === 0 || expectedToken.length === 0) {
    return false;
  }
  const providedBuf = Buffer.from(providedToken, 'utf8');
  const expectedBuf = Buffer.from(expectedToken, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export function extractBearerToken(
  authorizationHeader: string | string[] | undefined,
): string | null {
  if (typeof authorizationHeader !== 'string') {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  return match ? match[1] : null;
}

export function isAllowedLoopbackHost(
  hostHeader: string | string[] | undefined,
): boolean {
  if (typeof hostHeader !== 'string') {
    return false;
  }
  const normalized = hostHeader.trim().toLowerCase();
  if (!normalized) {
    return false;
  }
  const match = LOOPBACK_HOST_PATTERN.exec(normalized);
  if (!match) {
    return false;
  }
  if (match[2] !== undefined) {
    const port = Number(match[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return false;
    }
  }
  return true;
}

export function isForbiddenBrowserOrigin(
  originHeader: string | string[] | undefined,
  extraAllowedOrigins?: readonly string[],
): boolean {
  if (originHeader === undefined) {
    return false;
  }
  if (typeof originHeader !== 'string') {
    return true;
  }
  const trimmed = originHeader.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') {
    return true;
  }
  if (extraAllowedOrigins?.includes(trimmed)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return true;
  }
  if (parsed.username || parsed.password) {
    return true;
  }
  return !ALLOWED_LOOPBACK_ORIGIN_HOSTNAMES.has(parsed.hostname.toLowerCase());
}

export interface BridgeAuthSuccess {
  ok: true;
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  allowedGroups?: McpToolDomainGroup[];
  tokenType: 'master' | 'scoped';
  tokenId?: string;
}

export interface BridgeAuthFailure {
  ok: false;
  statusCode: 401 | 403;
  errorCode:
    | 'MISSING_TOKEN'
    | 'INVALID_TOKEN'
    | 'REVOKED_TOKEN'
    | 'CLIENT_DISABLED';
  errorMessage: string;
}

export type BridgeAuthResult = BridgeAuthSuccess | BridgeAuthFailure;

export interface BridgeAuthManagerOptions {
  masterToken?: string;
  defaultScope?: BridgeScope;
  initialPolicies?: Partial<Record<ExternalClientId, Partial<BridgeClientPolicy>>>;
  nowIso?: () => string;
}

interface ScopedTokenRecord {
  tokenId: string;
  token: string;
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  allowedGroups?: McpToolDomainGroup[];
  revoked: boolean;
}

export interface BridgeAuthManager {
  getMasterToken: () => string;
  rotateMasterToken: () => string;
  getClientPolicies: () => Record<ExternalClientId, BridgeClientPolicy>;
  getClientPolicy: (clientId: ExternalClientId) => BridgeClientPolicy;
  updateClientPolicy: (
    clientId: ExternalClientId,
    patch: Partial<Pick<BridgeClientPolicy, 'enabled' | 'scope' | 'allowedGroups'>>,
  ) => BridgeClientPolicy;
  issueClientToken: (
    clientId: ExternalClientId | string,
    options?: { scope?: BridgeScope; allowedGroups?: McpToolDomainGroup[] },
  ) => { token: string; tokenId: string };
  revokeClientToken: (clientIdOrTokenId: string) => boolean;
  authenticateRequest: (
    headers: IncomingHttpHeaders,
    claimedClientId?: string,
  ) => BridgeAuthResult;
}

export function createBridgeAuthManager(
  options: BridgeAuthManagerOptions = {},
): BridgeAuthManager {
  let masterToken = options.masterToken?.trim() || generateBridgeToken();
  const defaultScope: BridgeScope = options.defaultScope ?? 'write_r2_trusted_snapshot';
  const nowIso = options.nowIso ?? (() => new Date().toISOString());

  const policies = {} as Record<ExternalClientId, BridgeClientPolicy>;
  for (const clientId of EXTERNAL_CLIENT_IDS) {
    const init = options.initialPolicies?.[clientId];
    policies[clientId] = {
      clientId,
      enabled: init?.enabled ?? true,
      scope: init?.scope ?? defaultScope,
      allowedGroups: init?.allowedGroups ? [...init.allowedGroups] : undefined,
      tokenId: init?.tokenId,
      updatedAt: init?.updatedAt ?? nowIso(),
    };
  }

  const scopedTokens = new Map<string, ScopedTokenRecord>();

  const clonePolicy = (policy: BridgeClientPolicy): BridgeClientPolicy => ({
    ...policy,
    allowedGroups: policy.allowedGroups ? [...policy.allowedGroups] : undefined,
  });

  return {
    getMasterToken: () => masterToken,

    rotateMasterToken: () => {
      masterToken = generateBridgeToken();
      return masterToken;
    },

    getClientPolicies: () => {
      const snapshot = {} as Record<ExternalClientId, BridgeClientPolicy>;
      for (const clientId of EXTERNAL_CLIENT_IDS) {
        snapshot[clientId] = clonePolicy(policies[clientId]);
      }
      return snapshot;
    },

    getClientPolicy: (clientId) => {
      if (!isKnownExternalClientId(clientId)) {
        throw new Error(`未知的外部客户端标识：${String(clientId)}`);
      }
      return clonePolicy(policies[clientId]);
    },

    updateClientPolicy: (clientId, patch) => {
      if (!isKnownExternalClientId(clientId)) {
        throw new Error(`未知的外部客户端标识：${String(clientId)}`);
      }
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('客户端策略更新参数无效');
      }
      const existing = policies[clientId];
      if (patch.enabled !== undefined && typeof patch.enabled !== 'boolean') {
        throw new Error('策略 enabled 字段必须是布尔值');
      }
      if (patch.scope !== undefined && (typeof patch.scope !== 'string' || !isBridgeScope(patch.scope))) {
        throw new Error(`不支持的桥接作用域：${String(patch.scope)}`);
      }
      const VALID_GROUPS = new Set<McpToolDomainGroup>([
        'all',
        'core',
        'notes',
        'wellness',
        'focus',
        'memory',
        'system',
      ]);
      let nextAllowedGroups = existing.allowedGroups ? [...existing.allowedGroups] : undefined;
      if (patch.allowedGroups !== undefined) {
        if (!Array.isArray(patch.allowedGroups)) {
          throw new Error('策略 allowedGroups 字段必须是数组');
        }
        const validated: McpToolDomainGroup[] = [];
        for (const group of patch.allowedGroups) {
          if (typeof group !== 'string' || !VALID_GROUPS.has(group as McpToolDomainGroup)) {
            throw new Error(`不支持的工具分组：${String(group)}`);
          }
          validated.push(group as McpToolDomainGroup);
        }
        nextAllowedGroups = validated;
      }
      const next: BridgeClientPolicy = {
        ...existing,
        enabled: patch.enabled ?? existing.enabled,
        scope: patch.scope ?? existing.scope,
        allowedGroups: nextAllowedGroups,
        updatedAt: nowIso(),
      };
      policies[clientId] = next;
      return clonePolicy(next);
    },

    issueClientToken: (clientId, issueOptions) => {
      const token = generateBridgeToken();
      const tokenId = `tok_${crypto.randomBytes(8).toString('hex')}`;
      const existingPolicy = isKnownExternalClientId(clientId)
        ? policies[clientId]
        : undefined;
      if (isKnownExternalClientId(clientId)) {
        for (const record of scopedTokens.values()) {
          if (record.clientId === clientId && !record.revoked) {
            record.revoked = true;
          }
        }
      }
      const scope = issueOptions?.scope ?? existingPolicy?.scope ?? defaultScope;
      const allowedGroups =
        issueOptions?.allowedGroups !== undefined
          ? [...issueOptions.allowedGroups]
          : existingPolicy?.allowedGroups
            ? [...existingPolicy.allowedGroups]
            : undefined;

      scopedTokens.set(tokenId, {
        tokenId,
        token,
        clientId,
        scope,
        allowedGroups,
        revoked: false,
      });

      if (isKnownExternalClientId(clientId) && existingPolicy) {
        policies[clientId] = {
          ...existingPolicy,
          scope,
          allowedGroups,
          tokenId,
          updatedAt: nowIso(),
        };
      }

      return { token, tokenId };
    },

    revokeClientToken: (clientIdOrTokenId) => {
      let revokedAny = false;
      const directRecord = scopedTokens.get(clientIdOrTokenId);
      if (directRecord && !directRecord.revoked) {
        directRecord.revoked = true;
        revokedAny = true;
        if (
          isKnownExternalClientId(directRecord.clientId) &&
          policies[directRecord.clientId].tokenId === directRecord.tokenId
        ) {
          policies[directRecord.clientId] = {
            ...policies[directRecord.clientId],
            tokenId: undefined,
            updatedAt: nowIso(),
          };
        }
      }

      for (const record of scopedTokens.values()) {
        if (record.clientId === clientIdOrTokenId && !record.revoked) {
          record.revoked = true;
          revokedAny = true;
        }
      }

      if (isKnownExternalClientId(clientIdOrTokenId) && policies[clientIdOrTokenId].tokenId) {
        policies[clientIdOrTokenId] = {
          ...policies[clientIdOrTokenId],
          tokenId: undefined,
          updatedAt: nowIso(),
        };
      }

      return revokedAny;
    },

    authenticateRequest: (headers, claimedClientId) => {
      const provided = extractBearerToken(headers.authorization);
      if (!provided) {
        return {
          ok: false,
          statusCode: 401,
          errorCode: 'MISSING_TOKEN',
          errorMessage: 'Missing or malformed Bearer Authorization header.',
        };
      }

      const masterMatched = verifyBearerToken(provided, masterToken);
      let matchedScoped: ScopedTokenRecord | null = null;
      for (const record of scopedTokens.values()) {
        if (verifyBearerToken(provided, record.token)) {
          matchedScoped = record;
        }
      }

      if (matchedScoped) {
        if (matchedScoped.revoked) {
          return {
            ok: false,
            statusCode: 401,
            errorCode: 'REVOKED_TOKEN',
            errorMessage: 'Bridge client token has been revoked.',
          };
        }
        if (isKnownExternalClientId(matchedScoped.clientId)) {
          const policy = policies[matchedScoped.clientId];
          if (!policy.enabled) {
            return {
              ok: false,
              statusCode: 403,
              errorCode: 'CLIENT_DISABLED',
              errorMessage: `External client "${matchedScoped.clientId}" is disabled.`,
            };
          }
          const hasRestrictedPolicyGroups =
            Array.isArray(policy.allowedGroups)
            && !policy.allowedGroups.includes('all');
          const hasRestrictedTokenGroups =
            Array.isArray(matchedScoped.allowedGroups)
            && !matchedScoped.allowedGroups.includes('all');
          let effectiveAllowedGroups: McpToolDomainGroup[] | undefined;
          if (hasRestrictedPolicyGroups && hasRestrictedTokenGroups) {
            effectiveAllowedGroups = policy.allowedGroups!.filter((group) =>
              matchedScoped.allowedGroups!.includes(group),
            );
          } else if (hasRestrictedPolicyGroups) {
            effectiveAllowedGroups = [...policy.allowedGroups!];
          } else if (hasRestrictedTokenGroups) {
            effectiveAllowedGroups = [...matchedScoped.allowedGroups!];
          } else {
            effectiveAllowedGroups = policy.allowedGroups ?? matchedScoped.allowedGroups;
          }
          return {
            ok: true,
            clientId: matchedScoped.clientId,
            scope: narrowBridgeScope(matchedScoped.scope, policy.scope),
            allowedGroups: effectiveAllowedGroups,
            tokenType: 'scoped',
            tokenId: matchedScoped.tokenId,
          };
        }

        return {
          ok: true,
          clientId: matchedScoped.clientId,
          scope: matchedScoped.scope,
          allowedGroups: matchedScoped.allowedGroups,
          tokenType: 'scoped',
          tokenId: matchedScoped.tokenId,
        };
      }

      if (masterMatched) {
        const clientId = resolveClaimedClientId(headers, claimedClientId);
        if (isKnownExternalClientId(clientId)) {
          const policy = policies[clientId];
          if (!policy.enabled) {
            return {
              ok: false,
              statusCode: 403,
              errorCode: 'CLIENT_DISABLED',
              errorMessage: `External client "${clientId}" is disabled.`,
            };
          }
          return {
            ok: true,
            clientId,
            scope: policy.scope,
            allowedGroups: policy.allowedGroups,
            tokenType: 'master',
          };
        }

        return {
          ok: true,
          clientId,
          scope: defaultScope,
          tokenType: 'master',
        };
      }

      return {
        ok: false,
        statusCode: 401,
        errorCode: 'INVALID_TOKEN',
        errorMessage: 'Invalid bridge Bearer token.',
      };
    },
  };
}
