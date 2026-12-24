import net from 'node:net';

const DEFAULT_MAX_ERROR_TEXT = 200;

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

const extractTrailingIpv4Octets = (groups: readonly number[]): [number, number, number, number] => [
  (groups[6]! >> 8) & 0xff,
  groups[6]! & 0xff,
  (groups[7]! >> 8) & 0xff,
  groups[7]! & 0xff,
];

const isDeprecatedIpv4CompatibleIpv6Host = (hostname: string): boolean => {
  const host = normalizeHostCandidate(hostname);
  if (!host || net.isIP(host) !== 6) {
    return false;
  }
  const groups = expandIpv6Groups(host);
  return groups ? isIpv4CompatibleIpv6(groups) : false;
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
    if (isIpv4MappedIpv6(groups) || isIpv4CompatibleIpv6(groups)) {
      return isBlockedIpv4Octets(extractTrailingIpv4Octets(groups), { allowLoopback: false });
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
    if (isIpv4MappedIpv6(groups) || isIpv4CompatibleIpv6(groups)) {
      return isCloudMetadataOrLinkLocalIpv4(extractTrailingIpv4Octets(groups));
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
    || isDeprecatedIpv4CompatibleIpv6Host(parsed.hostname)
  ) {
    throw new Error('AI 服务地址不允许指向链路本地、系统元数据或已废弃的兼容 IPv6 地址');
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
