import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';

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
  result = result.replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]');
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

/**
 * 异步 DNS 解析防 SSRF / DNS rebinding 校验：
 * - 字面量 IP 与 `localhost`（仅 `ai-provider` 模式允许）跳过 DNS 查询；
 * - 其他域名解析全部 A/AAAA 记录，若任一记录落入回环、内网、链路本地、云元数据或受限 IPv6 过渡段则一律拦截。
 */
export const resolveAndAssertSafeUrl = async (
  rawUrl: string,
  options: {
    mode: 'ai-provider' | 'web-search';
    lookupHost?: HostLookupFn;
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
  const records = await lookup(host);
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(
      options.mode === 'web-search'
        ? '未能解析联网搜索服务域名地址，已拦截请求。'
        : '未能解析 AI 服务域名地址，已拦截请求。',
    );
  }

  for (const record of records) {
    const address = typeof record?.address === 'string' ? record.address : '';
    if (!address || isPrivateOrRestrictedHost(address)) {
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

    const lookup = (
      _hostname: string,
      opts: { all?: boolean; family?: number },
      cb: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void,
    ): void => {
      const requestedFamily = opts?.family === 4 || opts?.family === 6 ? opts.family : 0;
      const filtered = requestedFamily
        ? safeRecords.filter((item) => item.family === requestedFamily)
        : safeRecords;
      const chosen = filtered.length > 0 ? filtered : safeRecords;
      if (opts?.all) {
        cb(null, chosen);
        return;
      }
      const first = chosen[0]!;
      cb(null, first.address, first.family);
    };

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
          if (status === 204 || status === 205 || status === 304 || isRedirectStatus(status)) {
            res.resume();
            resolve(new Response(null, { status, statusText, headers: responseHeaders }));
            return;
          }
          const webStream = Readable.toWeb(res) as ReadableStream<Uint8Array>;
          resolve(new Response(webStream, { status, statusText, headers: responseHeaders }));
        },
      );
    } catch (syncError) {
      reject(syncError);
      return;
    }

    req.on('error', reject);
    if (init.body !== undefined) {
      req.write(init.body);
    }
    req.end();
  });
