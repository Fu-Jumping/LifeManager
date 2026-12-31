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

const EXTERNAL_CLIENT_ID_SET: ReadonlySet<string> = new Set(EXTERNAL_CLIENT_IDS);

const VALID_MCP_DOMAIN_GROUPS: ReadonlySet<McpToolDomainGroup> = new Set([
  'all',
  'core',
  'notes',
  'wellness',
  'focus',
  'memory',
  'system',
]);

const SCOPED_TOKEN_HASH_PREFIX = 'sha256v1:';

const hashScopedToken = (rawToken: string): string => {
  if (rawToken.startsWith(SCOPED_TOKEN_HASH_PREFIX)) {
    return rawToken;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = crypto.createHash('sha256').update(`${salt}:${rawToken}`, 'utf8').digest('hex');
  return `${SCOPED_TOKEN_HASH_PREFIX}${salt}:${digest}`;
};

const verifyStoredScopedToken = (provided: string, stored: string): boolean => {
  if (!stored.startsWith(SCOPED_TOKEN_HASH_PREFIX)) {
    return verifyBearerToken(provided, stored);
  }
  const parts = stored.slice(SCOPED_TOKEN_HASH_PREFIX.length).split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex || !/^[0-9a-f]{64}$/i.test(expectedHex)) return false;
  const actualBuf = crypto.createHash('sha256').update(`${salt}:${provided}`, 'utf8').digest();
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
};

const MAX_RETAINED_REVOKED_TOKENS = 64;

const BRIDGE_SCOPE_RANK: Record<BridgeScope, number> = {
  read: 0,
  write_r1: 1,
  write_r2_trusted_snapshot: 2,
};

function isBridgeScope(value: string): value is BridgeScope {
  return Object.prototype.hasOwnProperty.call(BRIDGE_SCOPE_RANK, value);
}

export function isExportScopeSugar(value: string | string[] | null | undefined): boolean {
  const normalized = readNormalizedHeaderValue(
    value === null ? undefined : value,
  );
  return normalized === 'export';
}

/**
 * 解析 HTTP 头 `X-LM-Export-Scope` 请求值：
 * - `'0' | 'false' | 'off' | 'deny' | 'no'` 表示显式收窄关闭导出；
 * - `'1' | 'true' | 'on' | 'allow' | 'yes' | 'export'` 表示请求使用导出（仍须服务端策略允许）；
 * - 缺省返回 `undefined`；无法识别的值 fail-closed 返回 `false`。
 */
export function parseExportScopeHeader(
  headerValue: string | string[] | null | undefined,
): boolean | undefined {
  if (headerValue === undefined || headerValue === null) {
    return undefined;
  }
  const normalized = readNormalizedHeaderValue(headerValue);
  if (!normalized) {
    return undefined;
  }
  if (
    normalized === '0'
    || normalized === 'false'
    || normalized === 'off'
    || normalized === 'deny'
    || normalized === 'no'
  ) {
    return false;
  }
  if (
    normalized === '1'
    || normalized === 'true'
    || normalized === 'on'
    || normalized === 'allow'
    || normalized === 'yes'
    || normalized === 'export'
  ) {
    return true;
  }
  return false;
}

/**
 * 单向收窄独立导图权限：只允许在服务端已授权时按请求头向下收窄为 `false`，绝不允许通过请求头提权。
 */
export function narrowExportScope(
  granted: boolean,
  requestedHeader?: string | string[] | null,
): boolean {
  if (granted !== true) {
    return false;
  }
  const parsed = parseExportScopeHeader(requestedHeader);
  if (parsed === false) {
    return false;
  }
  return true;
}

/**
 * 单向收窄桥接作用域：只允许向更低权限降级，绝不允许提权；
 * 传入 `export` 语法糖或其他未知值时安全收窄为只读 `read`（绝不授予写库权限）。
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

const KNOWN_CLIENT_ALIASES: Readonly<Record<string, ExternalClientId>> = {
  antigravity: 'antigravity',
  googleantigravity: 'antigravity',
  codex: 'codex',
  openaicodex: 'codex',
  codexcli: 'codex',
  codexdesktop: 'codex',
  codexapp: 'codex',
  claude: 'claude',
  claudecode: 'claude',
  claudedesktop: 'claude',
  claudecowork: 'claude',
  anthropicclaude: 'claude',
  workbuddy: 'workbuddy',
  tencentworkbuddy: 'workbuddy',
  zcode: 'zcode',
  zhipuzcode: 'zcode',
};

/**
 * 仅按受控精确别名表规范化已知客户端 ID（杜绝任意子串吞并导致的串户吊销或借名提权）。
 * 未命中白名单的自定义标识保持原样小写返回，不与内置客户端策略表碰撞。
 */
export function normalizeKnownClientId(rawClientId: string): string {
  if (typeof rawClientId !== 'string') {
    return '';
  }
  const trimmed = rawClientId.trim();
  if (!trimmed) {
    return '';
  }
  const lower = trimmed.toLowerCase();
  const compact = lower.replace(/[\s_-]+/g, '');
  if (Object.prototype.hasOwnProperty.call(KNOWN_CLIENT_ALIASES, compact)) {
    return KNOWN_CLIENT_ALIASES[compact]!;
  }
  return lower;
}

/**
 * 按优先级解析请求声明的客户端标识：`claimedClientId` > `x-lm-client-id` > `x-lifemanager-client`。
 */
export function resolveClaimedClientId(
  headers: IncomingHttpHeaders,
  claimedClientId?: string,
): string {
  const direct = claimedClientId?.trim();
  if (direct) {
    return normalizeKnownClientId(direct);
  }
  const lmClientId = readNormalizedHeaderValue(headers['x-lm-client-id']);
  if (lmClientId) {
    return normalizeKnownClientId(lmClientId);
  }
  const legacyClientId = readNormalizedHeaderValue(headers['x-lifemanager-client']);
  if (legacyClientId) {
    return normalizeKnownClientId(legacyClientId);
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
  let parsed: URL | null = null;
  try {
    parsed = new URL(trimmed);
  } catch {
    parsed = null;
  }
  if (parsed && (parsed.username || parsed.password)) {
    return true;
  }
  if (!extraAllowedOrigins || extraAllowedOrigins.length === 0) {
    return true;
  }
  if (extraAllowedOrigins.includes(trimmed)) {
    return false;
  }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
    return true;
  }
  for (const entry of extraAllowedOrigins) {
    if (typeof entry !== 'string') {
      continue;
    }
    const trimmedEntry = entry.trim();
    if (!trimmedEntry) {
      continue;
    }
    if (trimmedEntry === trimmed) {
      return false;
    }
    try {
      const entryUrl = new URL(trimmedEntry);
      if (
        (entryUrl.protocol === 'http:' || entryUrl.protocol === 'https:')
        && !entryUrl.username
        && !entryUrl.password
        && entryUrl.origin === parsed.origin
      ) {
        return false;
      }
    } catch {
      // Ignore malformed entries in extraAllowedOrigins.
    }
  }
  return true;
}

/**
 * 合并两组允许的工具域分组（求交集）；任一侧未限制或包含 'all' 时返回另一侧限制。
 */
export function intersectAllowedGroups(
  left?: readonly McpToolDomainGroup[],
  right?: readonly McpToolDomainGroup[],
): McpToolDomainGroup[] | undefined {
  if (left === undefined || left.includes('all')) {
    return right !== undefined ? [...right] : undefined;
  }
  if (right === undefined || right.includes('all')) {
    return [...left];
  }
  const rightSet = new Set(right);
  return left.filter((group) => rightSet.has(group));
}

export interface BridgeAuthSuccess {
  ok: true;
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  /** 独立总结图导出权限（仅当服务端客户端策略允许且未被请求头收窄时为 true）。 */
  allowExport: boolean;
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

export interface PersistedScopedTokenRecord {
  tokenId: string;
  token: string;
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  allowExport?: boolean;
  allowedGroups?: McpToolDomainGroup[];
  revoked: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface BridgeAuthManagerOptions {
  masterToken?: string;
  defaultScope?: BridgeScope;
  defaultAllowExport?: boolean;
  unknownMasterScope?: BridgeScope;
  initialPolicies?: Partial<Record<ExternalClientId, Partial<BridgeClientPolicy>>>;
  initialScopedTokens?: readonly PersistedScopedTokenRecord[];
  onScopedTokensChanged?: (tokens: PersistedScopedTokenRecord[]) => void;
  nowIso?: () => string;
}

interface ScopedTokenRecord {
  tokenId: string;
  token: string;
  clientId: ExternalClientId | string;
  scope: BridgeScope;
  allowExport?: boolean;
  allowedGroups?: McpToolDomainGroup[];
  revoked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BridgeAuthManager {
  getMasterToken: () => string;
  rotateMasterToken: () => string;
  getClientPolicies: () => Record<ExternalClientId, BridgeClientPolicy>;
  getClientPolicy: (clientId: ExternalClientId) => BridgeClientPolicy;
  updateClientPolicy: (
    clientId: ExternalClientId,
    patch: Partial<Pick<BridgeClientPolicy, 'enabled' | 'scope' | 'allowExport' | 'allowedGroups'>>,
  ) => BridgeClientPolicy;
  issueClientToken: (
    clientId: ExternalClientId | string,
    options?: {
      scope?: BridgeScope;
      allowExport?: boolean;
      allowedGroups?: McpToolDomainGroup[];
    },
  ) => { token: string; tokenId: string };
  rotateClientToken: (
    clientId: ExternalClientId | string,
    options?: {
      scope?: BridgeScope;
      allowExport?: boolean;
      allowedGroups?: McpToolDomainGroup[];
    },
  ) => { token: string; tokenId: string };
  revokeClientToken: (clientIdOrTokenId: string) => boolean;
  exportScopedTokens: () => PersistedScopedTokenRecord[];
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
  const defaultAllowExport = options.defaultAllowExport === true;
  const unknownMasterScope: BridgeScope =
    options.unknownMasterScope && isBridgeScope(options.unknownMasterScope)
      ? options.unknownMasterScope
      : 'read';
  const nowIso = options.nowIso ?? (() => new Date().toISOString());

  const policies = {} as Record<ExternalClientId, BridgeClientPolicy>;
  for (const clientId of EXTERNAL_CLIENT_IDS) {
    const init = options.initialPolicies?.[clientId];
    policies[clientId] = {
      clientId,
      enabled: init?.enabled ?? true,
      scope: init?.scope ?? defaultScope,
      allowExport: init?.allowExport ?? false,
      allowedGroups: init?.allowedGroups ? [...init.allowedGroups] : undefined,
      tokenId: init?.tokenId,
      updatedAt: init?.updatedAt ?? nowIso(),
    };
  }

  const scopedTokens = new Map<string, ScopedTokenRecord>();

  const cloneScopedTokenRecord = (record: ScopedTokenRecord): PersistedScopedTokenRecord => ({
    tokenId: record.tokenId,
    token: record.token,
    clientId: record.clientId,
    scope: record.scope,
    ...(record.allowExport !== undefined ? { allowExport: record.allowExport } : {}),
    ...(record.allowedGroups !== undefined ? { allowedGroups: [...record.allowedGroups] } : {}),
    revoked: record.revoked,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });

  const exportScopedTokens = (): PersistedScopedTokenRecord[] =>
    Array.from(scopedTokens.values(), cloneScopedTokenRecord);

  const notifyScopedTokensChanged = (): void => {
    options.onScopedTokensChanged?.(exportScopedTokens());
  };

  const pruneRevokedTokens = (): number => {
    const revokedIds: string[] = [];
    for (const [id, record] of scopedTokens.entries()) {
      if (record.revoked) {
        revokedIds.push(id);
      }
    }
    const excess = revokedIds.length - MAX_RETAINED_REVOKED_TOKENS;
    let removed = 0;
    for (let i = 0; i < excess; i += 1) {
      if (scopedTokens.delete(revokedIds[i]!)) {
        removed += 1;
      }
    }
    return removed;
  };

  if (Array.isArray(options.initialScopedTokens)) {
    let needsPersist = false;
    for (const item of options.initialScopedTokens) {
      if (!item || typeof item !== 'object') {
        needsPersist = true;
        continue;
      }
      const tokenId = typeof item.tokenId === 'string' ? item.tokenId.trim() : '';
      const token = typeof item.token === 'string' ? item.token.trim() : '';
      const rawClientId = typeof item.clientId === 'string' ? item.clientId.trim() : '';
      if (!tokenId || !token || !rawClientId) {
        needsPersist = true;
        continue;
      }
      if (typeof item.scope !== 'string' || !isBridgeScope(item.scope)) {
        needsPersist = true;
        continue;
      }
      if (!token.startsWith(SCOPED_TOKEN_HASH_PREFIX)) {
        needsPersist = true;
      }
      const resolvedClientId = normalizeKnownClientId(rawClientId);
      if (!resolvedClientId) {
        needsPersist = true;
        continue;
      }
      if (resolvedClientId !== rawClientId) {
        needsPersist = true;
      }
      let allowedGroups: McpToolDomainGroup[] | undefined;
      if (Array.isArray(item.allowedGroups)) {
        const filteredGroups = item.allowedGroups.filter(
          (group: unknown): group is McpToolDomainGroup =>
            typeof group === 'string' && VALID_MCP_DOMAIN_GROUPS.has(group as McpToolDomainGroup),
        );
        allowedGroups = filteredGroups;
        if (filteredGroups.length !== item.allowedGroups.length) {
          needsPersist = true;
        }
      }
      const timestamp = nowIso();
      const record: ScopedTokenRecord = {
        tokenId,
        // SEC-06: 仅在内存/落盘保存盐+SHA-256 哈希，透明迁移旧版明文令牌。
        token: hashScopedToken(token),
        clientId: resolvedClientId,
        scope: item.scope,
        ...(typeof item.allowExport === 'boolean' ? { allowExport: item.allowExport } : {}),
        allowedGroups,
        revoked: Boolean(item.revoked),
        createdAt: typeof item.createdAt === 'string' && item.createdAt ? item.createdAt : timestamp,
        updatedAt: typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : timestamp,
      };
      scopedTokens.set(tokenId, record);
      if (!record.revoked && isKnownExternalClientId(resolvedClientId)) {
        policies[resolvedClientId] = {
          ...policies[resolvedClientId],
          tokenId,
        };
      }
    }
    if (pruneRevokedTokens() > 0) {
      needsPersist = true;
    }
    if (needsPersist) {
      notifyScopedTokensChanged();
    }
  }

  const clonePolicy = (policy: BridgeClientPolicy): BridgeClientPolicy => ({
    ...policy,
    allowedGroups: policy.allowedGroups ? [...policy.allowedGroups] : undefined,
  });

  const issueClientTokenInternal = (
    rawClientId: ExternalClientId | string,
    issueOptions:
      | { scope?: BridgeScope; allowExport?: boolean; allowedGroups?: McpToolDomainGroup[] }
      | undefined,
    revokeAllForClient: boolean,
  ): { token: string; tokenId: string } => {
    if (typeof rawClientId !== 'string') {
      throw new Error('客户端标识无效');
    }
    const trimmedRaw = rawClientId.trim();
    if (!trimmedRaw || trimmedRaw.length > 64) {
      throw new Error('客户端标识无效');
    }
    if (issueOptions?.scope !== undefined) {
      if (typeof issueOptions.scope !== 'string' || !isBridgeScope(issueOptions.scope)) {
        throw new Error(`不支持的桥接作用域：${String(issueOptions.scope)}`);
      }
    }
    if (issueOptions?.allowExport !== undefined && typeof issueOptions.allowExport !== 'boolean') {
      throw new Error('令牌 allowExport 参数必须是布尔值');
    }
    let validatedIssueGroups: McpToolDomainGroup[] | undefined;
    if (issueOptions?.allowedGroups !== undefined) {
      if (!Array.isArray(issueOptions.allowedGroups) || issueOptions.allowedGroups.length > 32) {
        throw new Error('令牌 allowedGroups 参数无效');
      }
      validatedIssueGroups = [];
      for (const group of issueOptions.allowedGroups) {
        if (typeof group !== 'string' || !VALID_MCP_DOMAIN_GROUPS.has(group as McpToolDomainGroup)) {
          throw new Error(`不支持的工具分组：${String(group)}`);
        }
        validatedIssueGroups.push(group as McpToolDomainGroup);
      }
    }
    const clientId = normalizeKnownClientId(trimmedRaw);
    if (!clientId) {
      throw new Error('客户端标识无效');
    }
    const existingPolicy = isKnownExternalClientId(clientId)
      ? policies[clientId]
      : undefined;

    let fallbackActiveRecord: ScopedTokenRecord | undefined;
    for (const record of scopedTokens.values()) {
      if (normalizeKnownClientId(record.clientId) === clientId && !record.revoked) {
        fallbackActiveRecord = record;
        if (revokeAllForClient || isKnownExternalClientId(clientId)) {
          record.revoked = true;
          record.updatedAt = nowIso();
        }
      }
    }

    const token = generateBridgeToken();
    const tokenId = `tok_${crypto.randomBytes(8).toString('hex')}`;
    const scope =
      issueOptions?.scope
      ?? existingPolicy?.scope
      ?? fallbackActiveRecord?.scope
      ?? defaultScope;
    const allowExport =
      issueOptions?.allowExport
      ?? existingPolicy?.allowExport
      ?? fallbackActiveRecord?.allowExport
      ?? false;
    const allowedGroups =
      validatedIssueGroups !== undefined
        ? [...validatedIssueGroups]
        : existingPolicy?.allowedGroups
          ? [...existingPolicy.allowedGroups]
          : fallbackActiveRecord?.allowedGroups
            ? [...fallbackActiveRecord.allowedGroups]
            : undefined;
    const timestamp = nowIso();

    scopedTokens.set(tokenId, {
      tokenId,
      // SEC-06: 签发时返回一次明文给调用方，服务端仅保存加盐 SHA-256 哈希。
      token: hashScopedToken(token),
      clientId,
      scope,
      allowExport,
      allowedGroups,
      revoked: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    pruneRevokedTokens();

    if (isKnownExternalClientId(clientId) && existingPolicy) {
      policies[clientId] = {
        ...existingPolicy,
        scope,
        allowExport,
        allowedGroups,
        tokenId,
        updatedAt: timestamp,
      };
    }

    notifyScopedTokensChanged();
    return { token, tokenId };
  };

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
      if (patch.allowExport !== undefined && typeof patch.allowExport !== 'boolean') {
        throw new Error('策略 allowExport 字段必须是布尔值');
      }
      let nextAllowedGroups = existing.allowedGroups ? [...existing.allowedGroups] : undefined;
      if (patch.allowedGroups !== undefined) {
        if (!Array.isArray(patch.allowedGroups)) {
          throw new Error('策略 allowedGroups 字段必须是数组');
        }
        const validated: McpToolDomainGroup[] = [];
        for (const group of patch.allowedGroups) {
          if (typeof group !== 'string' || !VALID_MCP_DOMAIN_GROUPS.has(group as McpToolDomainGroup)) {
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
        allowExport: patch.allowExport ?? existing.allowExport ?? false,
        allowedGroups: nextAllowedGroups,
        updatedAt: nowIso(),
      };
      policies[clientId] = next;
      return clonePolicy(next);
    },

    issueClientToken: (clientId, issueOptions) =>
      issueClientTokenInternal(clientId, issueOptions, false),

    rotateClientToken: (clientId, issueOptions) =>
      issueClientTokenInternal(clientId, issueOptions, true),

    revokeClientToken: (clientIdOrTokenId) => {
      if (typeof clientIdOrTokenId !== 'string') {
        return false;
      }
      let revokedAny = false;
      const trimmedTarget = clientIdOrTokenId.trim();
      if (!trimmedTarget || trimmedTarget.length > 128) {
        return false;
      }
      const normalizedTarget = normalizeKnownClientId(trimmedTarget);
      const directRecord = scopedTokens.get(trimmedTarget);
      const timestamp = nowIso();

      if (directRecord && !directRecord.revoked) {
        directRecord.revoked = true;
        directRecord.updatedAt = timestamp;
        revokedAny = true;
        if (
          isKnownExternalClientId(directRecord.clientId) &&
          policies[directRecord.clientId].tokenId === directRecord.tokenId
        ) {
          policies[directRecord.clientId] = {
            ...policies[directRecord.clientId],
            tokenId: undefined,
            updatedAt: timestamp,
          };
        }
      }

      for (const record of scopedTokens.values()) {
        if (
          normalizedTarget !== ''
          && normalizeKnownClientId(record.clientId) === normalizedTarget
          && !record.revoked
        ) {
          record.revoked = true;
          record.updatedAt = timestamp;
          revokedAny = true;
        }
      }

      const policyTarget = isKnownExternalClientId(trimmedTarget)
        ? trimmedTarget
        : isKnownExternalClientId(normalizedTarget)
          ? normalizedTarget
          : null;
      if (policyTarget && policies[policyTarget].tokenId) {
        policies[policyTarget] = {
          ...policies[policyTarget],
          tokenId: undefined,
          updatedAt: timestamp,
        };
      }

      if (revokedAny) {
        notifyScopedTokensChanged();
      }

      return revokedAny;
    },

    exportScopedTokens,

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
        if (verifyStoredScopedToken(provided, record.token)) {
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
          const tokenAllowsExport =
            matchedScoped.allowExport === undefined ? true : matchedScoped.allowExport === true;
          const grantedExport = policy.allowExport === true && tokenAllowsExport;
          return {
            ok: true,
            clientId: matchedScoped.clientId,
            scope: narrowBridgeScope(matchedScoped.scope, policy.scope),
            allowExport: narrowExportScope(grantedExport, headers['x-lm-export-scope']),
            allowedGroups: effectiveAllowedGroups,
            tokenType: 'scoped',
            tokenId: matchedScoped.tokenId,
          };
        }

        const grantedScopedExport = matchedScoped.allowExport === true;
        return {
          ok: true,
          clientId: matchedScoped.clientId,
          scope: matchedScoped.scope,
          allowExport: narrowExportScope(grantedScopedExport, headers['x-lm-export-scope']),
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
            allowExport: narrowExportScope(policy.allowExport === true, headers['x-lm-export-scope']),
            allowedGroups: policy.allowedGroups,
            tokenType: 'master',
          };
        }

        if (clientId === 'lm-cli') {
          return {
            ok: true,
            clientId,
            scope: defaultScope,
            allowExport: narrowExportScope(defaultAllowExport, headers['x-lm-export-scope']),
            tokenType: 'master',
          };
        }

        return {
          ok: true,
          clientId,
          scope: unknownMasterScope,
          allowExport: false,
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
