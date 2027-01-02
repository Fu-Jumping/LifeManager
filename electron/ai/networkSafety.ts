import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { pipeline, Readable } from 'node:stream';
import zlib from 'node:zlib';

const DEFAULT_MAX_ERROR_TEXT = 200;

export interface ResolvedHostAddress {
  address: string;
  family?: number;
}

export type HostLookupFn = (hostname: string) => Promise<readonly ResolvedHostAddress[]>;

const defaultLookupHost: HostLookupFn = async (hostname: string) =>
  dns.promises.lookup(hostname, { all: true, verbatim: true });

const normalizeHostCandidate = (hostname: string): string => {
  const lower = hostname.toLowerCase().trim();
  const unbracketed = lower.startsWith('[') && lower.endsWith(']')
    ? lower.slice(1, -1)
    : lower;
  return unbracketed.replace(/\.+$/, '').split('%')[0] ?? '';
};

const parseIpv4Octets = (ip: string): [number, number, number, number] | null => {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return null;
    }
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      return null;
    }
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
};

const expandIpv6Groups = (ip: string): number[] | null => {
  let working = ip.toLowerCase();
  // 处理 ::ffff:127.0.0.1 这类尾部嵌 IPv4 的 IPv6 地址。
  const lastColon = working.lastIndexOf(':');
  if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
    const ipv4 = parseIpv4Octets(working.slice(lastColon + 1));
    if (!ipv4) {
      return null;
    }
    const hi = ((ipv4[0] << 8) | ipv4[1]).toString(16);
    const lo = ((ipv4[2] << 8) | ipv4[3]).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = working.split('::');
  if (halves.length > 2) {
    return null;
  }
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) {
    return null;
  }

  const full = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (full.length !== 8) {
    return null;
  }

  const groups: number[] = [];
  for (const g of full) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) {
      return null;
    }
    groups.push(Number.parseInt(g, 16));
  }
  return groups;
};

const isBlockedIpv4Octets = (
  [a, b]: [number, number, number, number],
  options: { allowLoopback: boolean },
): boolean => {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 127) return !options.allowLoopback; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // link-local & cloud metadata
  if (a === 10) return true; // RFC1918
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // multicast & reserved
  return false;
};

const isCloudMetadataOrLinkLocalIpv4 = ([a, b, c, d]: [number, number, number, number]): boolean =>
  (a === 169 && b === 254)
  || a === 0
  || (a === 100 && b === 100 && c === 100 && d === 200);

const isAwsIpv6Imds = (groups: readonly number[]): boolean =>
  groups[0] === 0xfd00
  && groups[1] === 0x0ec2
  && groups[2] === 0
  && groups[3] === 0
  && groups[4] === 0
  && groups[5] === 0
  && groups[6] === 0
  && groups[7] === 0x0254;

const isIpv4MappedIpv6 = (groups: readonly number[]): boolean =>
  groups[0] === 0
  && groups[1] === 0
  && groups[2] === 0
  && groups[3] === 0
  && groups[4] === 0
  && groups[5] === 0xffff;

/** RFC 4291 已废弃的 IPv4-compatible IPv6（`::x.x.x.x`，排除未指定地址 `::` 与回环 `::1`）。 */
const isIpv4CompatibleIpv6 = (groups: readonly number[]): boolean =>
  groups[0] === 0
  && groups[1] === 0
  && groups[2] === 0
  && groups[3] === 0
  && groups[4] === 0
  && groups[5] === 0
  && !(groups[6] === 0 && (groups[7] === 0 || groups[7] === 1));

/** RFC 6052 NAT64 well-known prefix: `64:ff9b::/96`（尾部 32 位嵌 IPv4）。 */
const isNat64WellKnownIpv6 = (groups: readonly number[]): boolean =>
  groups[0] === 0x0064
  && groups[1] === 0xff9b
  && groups[2] === 0
  && groups[3] === 0
  && groups[4] === 0
  && groups[5] === 0;

/** RFC 8215 NAT64 local-use prefix: `64:ff9b:1::/48`。 */
const isNat64LocalUseIpv6 = (groups: readonly number[]): boolean =>
  groups[0] === 0x0064
  && groups[1] === 0xff9b
  && groups[2] === 0x0001;

/** RFC 3056 6to4 prefix: `2002::/16`（第 1、2 组 32 位嵌 IPv4）。 */
const is6to4Ipv6 = (groups: readonly number[]): boolean =>
  groups[0] === 0x2002;

/** RFC 4380 Teredo prefix: `2001:0000::/32`（第 2、3 组为 server IPv4，第 6、7 组按位取反为 client IPv4）。 */
const isTeredoIpv6 = (groups: readonly number[]): boolean =>
  groups[0] === 0x2001
  && groups[1] === 0x0000;

const extractIpv4FromGroups = (
  hiGroup: number,
  loGroup: number,
): [number, number, number, number] => [
  (hiGroup >> 8) & 0xff,
  hiGroup & 0xff,
  (loGroup >> 8) & 0xff,
  loGroup & 0xff,
];

const extractTrailingIpv4Octets = (groups: readonly number[]): [number, number, number, number] =>
  extractIpv4FromGroups(groups[6]!, groups[7]!);

const extract6to4Ipv4Octets = (groups: readonly number[]): [number, number, number, number] =>
  extractIpv4FromGroups(groups[1]!, groups[2]!);

const extractTeredoIpv4Candidates = (
  groups: readonly number[],
): [[number, number, number, number], [number, number, number, number]] => [
  extractIpv4FromGroups(groups[2]!, groups[3]!),
  extractIpv4FromGroups(~groups[6]! & 0xffff, ~groups[7]! & 0xffff),
];

const isDeprecatedOrBlockedTransitionIpv6Host = (hostname: string): boolean => {
  const host = normalizeHostCandidate(hostname);
  if (!host || net.isIP(host) !== 6) {
    return false;
  }
  const groups = expandIpv6Groups(host);
  if (!groups) {
    return false;
  }
  if (isIpv4CompatibleIpv6(groups) || isNat64LocalUseIpv6(groups) || isTeredoIpv6(groups)) {
    return true;
  }
  if (isNat64WellKnownIpv6(groups)) {
    return isBlockedIpv4Octets(extractTrailingIpv4Octets(groups), { allowLoopback: false });
  }
  if (is6to4Ipv6(groups)) {
    return isBlockedIpv4Octets(extract6to4Ipv4Octets(groups), { allowLoopback: false });
  }
  return false;
};

export const isLoopbackHost = (hostname: string): boolean => {
  const host = normalizeHostCandidate(hostname);
  if (!host) {
    return false;
  }
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true;
  }
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const octets = parseIpv4Octets(host);
    return octets !== null && octets[0] === 127;
  }
  if (ipVersion === 6) {
    const groups = expandIpv6Groups(host);
    if (!groups) {
      return false;
    }
    const isAllZeroExceptLast = groups.slice(0, 7).every((g) => g === 0);
    if (isAllZeroExceptLast && groups[7] === 1) {
      return true;
    }
    // ::ffff:127.x.x.x
    const isIpv4Mapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
    if (isIpv4Mapped) {
      return ((groups[6]! >> 8) & 0xff) === 127;
    }
  }
  return false;
};

export const isPrivateOrRestrictedHost = (hostname: string): boolean => {
  const host = normalizeHostCandidate(hostname);
  if (!host) {
    return true;
  }
  if (
    host === 'localhost'
    || host.endsWith('.localhost')
    || host === 'metadata.google.internal'
    || host.endsWith('.metadata.google.internal')
    || host === 'metadata.goog'
    || host.endsWith('.metadata.goog')
    || host.endsWith('.internal')
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const octets = parseIpv4Octets(host);
    return octets ? isBlockedIpv4Octets(octets, { allowLoopback: false }) : true;
  }
  if (ipVersion === 6) {
    const groups = expandIpv6Groups(host);
    if (!groups) {
      return true;
    }
    if (groups.every((g) => g === 0)) return true; // ::
    if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true; // ::1
    if ((groups[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((groups[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA (含 fd00:ec2::254)
    if (groups[0] === 0xff00 || (groups[0]! & 0xff00) === 0xff00) return true; // multicast
    if (isIpv4MappedIpv6(groups) || isIpv4CompatibleIpv6(groups) || isNat64WellKnownIpv6(groups)) {
      return isBlockedIpv4Octets(extractTrailingIpv4Octets(groups), { allowLoopback: false });
    }
    if (isNat64LocalUseIpv6(groups) || isTeredoIpv6(groups)) {
      return true;
    }
    if (is6to4Ipv6(groups)) {
      return isBlockedIpv4Octets(extract6to4Ipv4Octets(groups), { allowLoopback: false });
    }
    return false;
  }

  return false;
};

export const isCloudMetadataOrLinkLocalHost = (hostname: string): boolean => {
  const host = normalizeHostCandidate(hostname);
  if (!host) {
    return true;
  }
  if (
    host === 'metadata.google.internal'
    || host.endsWith('.metadata.google.internal')
    || host === 'metadata.goog'
    || host.endsWith('.metadata.goog')
    || host === '169.254.169.254'
    || host === '100.100.100.200'
    || host === '0.0.0.0'
  ) {
    return true;
  }
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const octets = parseIpv4Octets(host);
    return octets ? isCloudMetadataOrLinkLocalIpv4(octets) : false;
  }
  if (ipVersion === 6) {
    const groups = expandIpv6Groups(host);
    if (!groups) {
      return false;
    }
    if (groups.every((g) => g === 0)) return true; // ::
    if ((groups[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10
    if (isAwsIpv6Imds(groups)) return true; // AWS IPv6 IMDS fd00:ec2::254
    if (isIpv4MappedIpv6(groups) || isIpv4CompatibleIpv6(groups) || isNat64WellKnownIpv6(groups)) {
      return isCloudMetadataOrLinkLocalIpv4(extractTrailingIpv4Octets(groups));
    }
    if (isNat64LocalUseIpv6(groups)) {
      return true;
    }
    if (is6to4Ipv6(groups)) {
      return isCloudMetadataOrLinkLocalIpv4(extract6to4Ipv4Octets(groups));
    }
    if (isTeredoIpv6(groups)) {
      const [serverIpv4, clientIpv4] = extractTeredoIpv4Candidates(groups);
      return isCloudMetadataOrLinkLocalIpv4(serverIpv4) || isCloudMetadataOrLinkLocalIpv4(clientIpv4);
    }
  }
  return false;
};

/**
 * 校验 AI 服务商 baseUrl：
 * 允许 https 以及本地回环 http（兼容 Ollama / LM Studio），
 * 拦截危险协议、内嵌账密、非回环明文 http、废弃的 IPv4-compatible IPv6，以及链路本地/云元数据地址。
 */
export const validateAiProviderBaseUrl = (rawUrl: unknown): string => {
  if (typeof rawUrl !== 'string') {
    throw new Error('请填写有效的 AI 服务地址');
  }
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('请填写有效的 AI 服务地址');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('AI 服务地址格式不正确，请输入完整的 http/https 网址');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('AI 服务地址仅支持 http 或 https 网址');
  }
  if (parsed.username || parsed.password) {
    throw new Error('AI 服务地址不支持在网址中内嵌账号或密码');
  }
  if (
    !parsed.hostname
    || isCloudMetadataOrLinkLocalHost(parsed.hostname)
    || isDeprecatedOrBlockedTransitionIpv6Host(parsed.hostname)
  ) {
    throw new Error('AI 服务地址不允许指向链路本地、系统元数据或受限/过渡 IPv6 地址');
  }
  if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
    throw new Error('远程 AI 服务地址必须使用 https，仅本地回环地址（localhost / 127.0.0.1 / [::1]）允许使用 http');
  }
  return trimmed;
};

export const redactSecretFromError = (
  raw: string,
  secrets: readonly (string | null | undefined)[],
): string => {
  let result = raw;
  for (const secret of secrets) {
    if (typeof secret !== 'string') continue;
    const trimmed = secret.trim();
    if (trimmed.length >= 4) {
      result = result.split(trimmed).join('[REDACTED]');
    }
  }
  result = result.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]');
  result = result.replace(/([?&](?:api[_-]?key|key|token)=)[^&\s"'<>]+/gi, '$1[REDACTED]');
  return result;
};

export const formatSafeErrorSnippet = (
  raw: string,
  secrets: readonly (string | null | undefined)[] = [],
  maxLength = DEFAULT_MAX_ERROR_TEXT,
): string => {
  const redacted = redactSecretFromError(raw, secrets).trim();
  if (redacted.length <= maxLength) {
    return redacted;
  }
  let cut = maxLength;
  const code = redacted.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    cut -= 1;
  }
  return `${redacted.slice(0, cut)}…`;
};

export const readBoundedText = async (
  response: Pick<Response, 'body' | 'text' | 'headers'>,
  maxBytes: number,
): Promise<string> => {
  const contentLengthHeader = response.headers?.get?.('content-length');
  if (contentLengthHeader) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      void response.body?.cancel?.().catch(() => undefined);
      throw new Error(`服务端返回内容过大（超过 ${Math.round(maxBytes / 1024)} KB 上限）`);
    }
  }

  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`服务端返回内容过大（超过 ${Math.round(maxBytes / 1024)} KB 上限）`);
    }
    return text;
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`服务端返回内容过大（超过 ${Math.round(maxBytes / 1024)} KB 上限）`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock?.();
  }
  return Buffer.concat(chunks, totalBytes).toString('utf8');
};

export const readBoundedJson = async (
  response: Pick<Response, 'body' | 'text' | 'headers'>,
  maxBytes: number,
): Promise<unknown> => {
  const raw = await readBoundedText(response, maxBytes);
  return JSON.parse(raw) as unknown;
};

export const isRedirectStatus = (status: number): boolean =>
  status >= 300 && status < 400;

const isMulticastIp = (ip: string): boolean => {
  const version = net.isIP(ip);
  if (version === 4) {
    const octets = parseIpv4Octets(ip);
    return octets !== null && octets[0] >= 224;
  }
  if (version === 6) {
    const groups = expandIpv6Groups(ip);
    return groups !== null && (groups[0]! & 0xff00) === 0xff00;
  }
  return false;
};

/**
 * 明确标识本机 / 局域网 / Tailscale 的主机名（仅 `ai-provider` 模式允许解析到私网/loopback/CGNAT）：
 * - 调用前必须先通过 `isCloudMetadataOrLinkLocalHost` 校验，因此 `metadata.google.internal` 等云元数据域名一律先被拦截。
 */
export const isExplicitLocalOrLanHostname = (hostname: string): boolean => {
  const host = normalizeHostCandidate(hostname);
  if (!host || net.isIP(host) !== 0) {
    return false;
  }
  if (isCloudMetadataOrLinkLocalHost(host) || isDeprecatedOrBlockedTransitionIpv6Host(host)) {
    return false;
  }
  if (
    host === 'localhost'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.lan')
    || host.endsWith('.internal')
    || host.endsWith('.home.arpa')
    || host.endsWith('.ts.net')
  ) {
    return true;
  }
  return !host.includes('.');
};

const createAbortError = (message = 'DNS lookup aborted'): Error => {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
};

const createTimeoutError = (message = 'DNS lookup timed out'): Error => {
  const error = new Error(message);
  error.name = 'TimeoutError';
  return error;
};

const racePromiseWithTimeoutAndSignal = <T>(
  promise: Promise<T>,
  options: { timeoutMs?: number; signal?: AbortSignal; label?: string },
): Promise<T> => {
  const { timeoutMs, signal, label = 'operation' } = options;
  if (signal?.aborted) {
    return Promise.reject(createAbortError(`${label} aborted`));
  }
  const hasTimeout = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0;
  if (!hasTimeout && !signal) {
    return promise;
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createAbortError(`${label} aborted`));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    if (hasTimeout) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(createTimeoutError(`${label} timed out`));
      }, timeoutMs);
    }
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
};

const DEFAULT_PROXY_RESOLVE_TIMEOUT_MS = 500;

export const shouldBypassProxyForHost = (
  url: URL,
  noProxyValue?: string,
): boolean => {
  if (!noProxyValue || !noProxyValue.trim()) {
    return false;
  }
  const hostname = normalizeHostCandidate(url.hostname);
  if (!hostname) {
    return false;
  }
  const effectivePort = url.port || (url.protocol === 'https:' ? '443' : '80');
  const entries = noProxyValue
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  for (const rawEntry of entries) {
    if (rawEntry === '*') {
      return true;
    }
    let entryHost = rawEntry;
    let entryPort = '';
    if (rawEntry.startsWith('[')) {
      const closing = rawEntry.indexOf(']');
      if (closing !== -1) {
        entryHost = rawEntry.slice(1, closing);
        const rest = rawEntry.slice(closing + 1);
        if (rest.startsWith(':')) {
          entryPort = rest.slice(1);
        }
      }
    } else {
      const colonIdx = rawEntry.lastIndexOf(':');
      if (colonIdx !== -1 && /^\d+$/.test(rawEntry.slice(colonIdx + 1))) {
        entryHost = rawEntry.slice(0, colonIdx);
        entryPort = rawEntry.slice(colonIdx + 1);
      }
    }
    if (entryPort && entryPort !== effectivePort) {
      continue;
    }
    const normalizedEntry = entryHost.replace(/^\*?\./, '').replace(/\.+$/, '');
    if (!normalizedEntry) {
      continue;
    }
    if (hostname === normalizedEntry || hostname.endsWith(`.${normalizedEntry}`)) {
      return true;
    }
  }
  return false;
};

export const hasEnvironmentProxyForUrl = (
  rawUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean => {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const noProxy = env.NO_PROXY ?? env.no_proxy ?? '';
  if (shouldBypassProxyForHost(parsed, noProxy)) {
    return false;
  }
  const protocolProxy = parsed.protocol === 'https:'
    ? (env.HTTPS_PROXY ?? env.https_proxy)
    : (env.HTTP_PROXY ?? env.http_proxy);
  const allProxy = env.ALL_PROXY ?? env.all_proxy;
  return Boolean((protocolProxy && protocolProxy.trim()) || (allProxy && allProxy.trim()));
};

const parsePacDirectives = (pacResult: string): string[] =>
  pacResult
    .split(';')
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean);

const isNonDirectPacProxy = (pacResult: string): boolean => {
  const directives = parsePacDirectives(pacResult);
  return directives.some((part) => part !== 'DIRECT' && !part.startsWith('DIRECT '));
};

const isExplicitDirectPac = (pacResult: string): boolean => {
  const directives = parsePacDirectives(pacResult);
  return directives.length > 0 && directives.every((part) => part === 'DIRECT' || part.startsWith('DIRECT '));
};

export interface ProxyResolutionResult {
  useProxy: boolean;
  netFetch?: typeof fetch;
}

export const resolveProxyConfigForUrl = async (
  rawUrl: string,
  options: {
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    electronResolveProxy?: (url: string) => Promise<string>;
    electronNetFetch?: typeof fetch;
  } = {},
): Promise<ProxyResolutionResult> => {
  const envHasProxy = hasEnvironmentProxyForUrl(rawUrl, options.env);

  if (options.electronResolveProxy) {
    try {
      const pac = await racePromiseWithTimeoutAndSignal(
        options.electronResolveProxy(rawUrl),
        { timeoutMs: DEFAULT_PROXY_RESOLVE_TIMEOUT_MS, signal: options.signal, label: 'proxy resolve' },
      );
      if (typeof pac === 'string' && isNonDirectPacProxy(pac)) {
        return { useProxy: true, ...(options.electronNetFetch ? { netFetch: options.electronNetFetch } : {}) };
      }
      if (typeof pac === 'string' && isExplicitDirectPac(pac)) {
        return { useProxy: false };
      }
      return { useProxy: envHasProxy, ...(envHasProxy && options.electronNetFetch ? { netFetch: options.electronNetFetch } : {}) };
    } catch {
      return { useProxy: envHasProxy, ...(envHasProxy && options.electronNetFetch ? { netFetch: options.electronNetFetch } : {}) };
    }
  }

  if (typeof process !== 'undefined' && typeof process.versions?.electron === 'string') {
    try {
      const electronModule = await import('electron');
      const resolveProxyFn = electronModule.session?.defaultSession?.resolveProxy;
      const netFetchFn = typeof electronModule.net?.fetch === 'function'
        ? electronModule.net.fetch.bind(electronModule.net) as typeof fetch
        : undefined;
      if (typeof resolveProxyFn === 'function') {
        const pac = await racePromiseWithTimeoutAndSignal(
          resolveProxyFn.call(electronModule.session.defaultSession, rawUrl),
          { timeoutMs: DEFAULT_PROXY_RESOLVE_TIMEOUT_MS, signal: options.signal, label: 'proxy resolve' },
        );
        if (typeof pac === 'string' && isNonDirectPacProxy(pac)) {
          return { useProxy: true, ...(netFetchFn ? { netFetch: netFetchFn } : {}) };
        }
        if (typeof pac === 'string' && isExplicitDirectPac(pac)) {
          return { useProxy: false };
        }
      }
      return { useProxy: envHasProxy, ...(envHasProxy && netFetchFn ? { netFetch: netFetchFn } : {}) };
    } catch {
      return { useProxy: envHasProxy };
    }
  }

  return { useProxy: envHasProxy };
};

/**
 * 异步 DNS 解析防 SSRF / DNS rebinding 校验：
 * - 字面量 IP 与 `localhost`（仅 `ai-provider` 模式允许）跳过 DNS 查询；
 * - 其他域名解析全部 A/AAAA 记录（支持超时与取消信号竞速）；
 * - 云元数据 / 链路本地 / 未指定 IP / 受限过渡 IPv6 无论模式与域名后缀一律拦截；
 * - `ai-provider` 模式下允许明确本机/LAN/Tailscale 域名后缀解析到私有/loopback/Tailscale IP；公网域名与 `web-search` 仍防私网/DNS 重绑定。
 */
export const resolveAndAssertSafeUrl = async (
  rawUrl: string,
  options: {
    mode: 'ai-provider' | 'web-search';
    lookupHost?: HostLookupFn;
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<readonly ResolvedHostAddress[]> => {
  const parsed = new URL(rawUrl);
  const host = normalizeHostCandidate(parsed.hostname);
  if (!host) {
    throw new Error(
      options.mode === 'web-search'
        ? '联网搜索地址无效，已拦截请求。'
        : 'AI 服务地址无效，已拦截请求。',
    );
  }

  if (options.mode === 'web-search') {
    if (isPrivateOrRestrictedHost(host)) {
      throw new Error('联网搜索地址不允许指向本机、内网或受限地址，已拦截请求。');
    }
  } else if (isCloudMetadataOrLinkLocalHost(host) || isDeprecatedOrBlockedTransitionIpv6Host(host)) {
    throw new Error('AI 服务地址不允许指向链路本地、系统元数据或受限/过渡 IPv6 地址');
  }

  if (net.isIP(host) !== 0) {
    return [];
  }

  if (host === 'localhost' || host.endsWith('.localhost')) {
    if (options.mode === 'web-search') {
      throw new Error('联网搜索地址不允许指向本机地址，已拦截请求。');
    }
    return [];
  }

  const lookup = options.lookupHost ?? defaultLookupHost;
  const records = await racePromiseWithTimeoutAndSignal(
    lookup(host),
    {
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      label: 'DNS lookup',
    },
  );
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(
      options.mode === 'web-search'
        ? '未能解析联网搜索服务域名地址，已拦截请求。'
        : '未能解析 AI 服务域名地址，已拦截请求。',
    );
  }

  const allowLocalOrLanIps =
    options.mode === 'ai-provider' && isExplicitLocalOrLanHostname(host);

  for (const record of records) {
    const address = typeof record?.address === 'string' ? record.address : '';
    if (
      !address
      || isCloudMetadataOrLinkLocalHost(address)
      || isDeprecatedOrBlockedTransitionIpv6Host(address)
      || isMulticastIp(address)
    ) {
      throw new Error(
        options.mode === 'web-search'
          ? '联网搜索域名解析到了链路本地、云元数据或受限 IP，已拦截请求。'
          : 'AI 服务域名解析到了链路本地、云元数据或受限 IP，已拦截请求。',
      );
    }
    if (!allowLocalOrLanIps && isPrivateOrRestrictedHost(address)) {
      throw new Error(
        options.mode === 'web-search'
          ? '联网搜索域名解析到了本机、内网或受限 IP，已拦截请求。'
          : 'AI 服务域名解析到了本机、内网或受限 IP，已拦截请求。',
      );
    }
  }

  return records;
};

/**
 * 零外部依赖的 DNS 固定请求器（LM-106）：
 * 将实际 TCP 连接目标固定为 `resolveAndAssertSafeUrl` 已校验通过的 IP，
 * 同时保留原始 Host 与 TLS SNI，防止 DNS 重绑定绕过前检。
 */
export const fetchWithPinnedDns = (
  rawUrl: string,
  init: {
    method: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
  pinnedAddresses: readonly ResolvedHostAddress[],
): Promise<Response> =>
  new Promise<Response>((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch (error) {
      reject(error);
      return;
    }

    const safeRecords: dns.LookupAddress[] = [];
    for (const record of pinnedAddresses) {
      const addr = typeof record?.address === 'string' ? record.address.trim() : '';
      const ipVersion = net.isIP(addr);
      if (ipVersion === 4 || ipVersion === 6) {
        safeRecords.push({ address: addr, family: ipVersion });
      }
    }
    if (safeRecords.length === 0) {
      reject(new Error('No validated IP addresses available for pinned request'));
      return;
    }

    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;
    const rawHost = parsed.hostname.replace(/^\[|\]$/g, '');
    const requestHeaders: Record<string, string> = { ...(init.headers ?? {}) };
    if (init.body !== undefined) {
      const hasContentLength = Object.keys(requestHeaders).some(
        (key) => key.toLowerCase() === 'content-length',
      );
      if (!hasContentLength) {
        requestHeaders['Content-Length'] = String(Buffer.byteLength(init.body, 'utf8'));
      }
    }

    const ipv4FallbackRecords = safeRecords.filter((item) => item.family === 4);
    const hasIpv6Primary = safeRecords[0]?.family === 6 && ipv4FallbackRecords.length > 0;
    const isConnectFallbackCode = (err: unknown): boolean => {
      const code = (err as { code?: unknown } | null)?.code;
      return typeof code === 'string'
        && (code === 'ECONNREFUSED' || code === 'ENETUNREACH' || code === 'EHOSTUNREACH' || code === 'ETIMEDOUT');
    };

    const runAttempt = (candidateRecords: readonly dns.LookupAddress[], allowIpv4Fallback: boolean): void => {
      const lookup = (
        _hostname: string,
        opts: { all?: boolean; family?: number },
        cb: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void,
      ): void => {
        const requestedFamily = opts?.family === 4 || opts?.family === 6 ? opts.family : 0;
        const filtered = requestedFamily
          ? candidateRecords.filter((item) => item.family === requestedFamily)
          : candidateRecords;
        if (filtered.length === 0) {
          const notFound = Object.assign(
            new Error(`No validated IPv${requestedFamily} address available for pinned request`),
            { code: 'ENOTFOUND' },
          ) as NodeJS.ErrnoException;
          cb(notFound, []);
          return;
        }
        if (opts?.all) {
          cb(null, [...filtered]);
          return;
        }
        const first = filtered[0]!;
        cb(null, first.address, first.family);
      };

      let settled = false;
      let req: http.ClientRequest;
      try {
        req = transport.request(
          {
            protocol: parsed.protocol,
            hostname: rawHost,
            port: parsed.port ? Number(parsed.port) : isHttps ? 443 : 80,
            path: `${parsed.pathname}${parsed.search}`,
            method: init.method,
            headers: requestHeaders,
            lookup: lookup as unknown as http.RequestOptions['lookup'],
            ...(isHttps && net.isIP(rawHost) === 0 ? { servername: rawHost } : {}),
            ...(init.signal ? { signal: init.signal } : {}),
          },
          (res) => {
            if (settled) {
              res.destroy();
              return;
            }
            settled = true;
            const responseHeaders = new Headers();
            for (const [key, value] of Object.entries(res.headers)) {
              if (Array.isArray(value)) {
                for (const item of value) {
                  responseHeaders.append(key, item);
                }
              } else if (typeof value === 'string') {
                responseHeaders.set(key, value);
              }
            }
            const status = res.statusCode ?? 500;
            const statusText = res.statusMessage ?? '';
            if (isRedirectStatus(status)) {
              res.destroy();
              resolve(new Response(null, { status, statusText, headers: responseHeaders }));
              return;
            }
            if (status === 204 || status === 205 || status === 304) {
              res.resume();
              resolve(new Response(null, { status, statusText, headers: responseHeaders }));
              return;
            }
            let responseStream: NodeJS.ReadableStream = res;
            const rawContentEncoding = responseHeaders.get('content-encoding');
            if (rawContentEncoding) {
              const encodings = rawContentEncoding
                .split(',')
                .map((item) => item.trim().toLowerCase())
                .filter((item) => item.length > 0 && item !== 'identity');
              let supported = true;
              const transforms: NodeJS.ReadWriteStream[] = [];
              for (const encoding of [...encodings].reverse()) {
                if (encoding === 'gzip' || encoding === 'x-gzip') {
                  transforms.push(zlib.createGunzip());
                } else if (encoding === 'deflate') {
                  transforms.push(zlib.createInflate());
                } else if (encoding === 'br') {
                  transforms.push(zlib.createBrotliDecompress());
                } else {
                  supported = false;
                  break;
                }
              }
              if (supported && transforms.length > 0) {
                const lastTransform = transforms[transforms.length - 1]!;
                pipeline([res, ...transforms], () => {
                  // Bidirectional error/close teardown is handled by node:stream pipeline.
                });
                responseStream = lastTransform;
                responseHeaders.delete('content-encoding');
                responseHeaders.delete('content-length');
              } else if (!supported) {
                for (const transform of transforms) {
                  (transform as { destroy?: () => void }).destroy?.();
                }
              }
            }
            const webStream = Readable.toWeb(responseStream as Readable) as ReadableStream<Uint8Array>;
            resolve(new Response(webStream, { status, statusText, headers: responseHeaders }));
          },
        );
      } catch (syncError) {
        if (!settled) {
          settled = true;
          reject(syncError);
        }
        return;
      }

      req.on('error', (error) => {
        if (settled) {
          return;
        }
        if (allowIpv4Fallback && !init.signal?.aborted && isConnectFallbackCode(error)) {
          settled = true;
          runAttempt(ipv4FallbackRecords, false);
          return;
        }
        settled = true;
        reject(error);
      });
      if (init.body !== undefined) {
        req.write(init.body);
      }
      req.end();
    };

    runAttempt(safeRecords, hasIpv6Primary);
  });
