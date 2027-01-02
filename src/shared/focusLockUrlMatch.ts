import {
  isAllowedSiteHostname,
  normalizeSitePattern,
  type FocusLockSettings,
  type FocusLockSiteRule,
} from './focusLockTypes';

export interface ParsedSitePattern {
  host: string;
  port: string;
  pathPrefix: string;
  query: string;
}

const ASCII_PRINTABLE_RE = /^[\x21-\x7E]+$/;
const DNR_RESERVED_RE = /[|^*]/;
const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

const canonicalizePercentHex = (value: string): string =>
  value.replace(/%[0-9a-fA-F]{2}/g, (match) => match.toUpperCase());

const decodeEncodedPathSeparatorsAndDots = (rawPathname: string): string => {
  let value = rawPathname;
  for (let i = 0; i < 64; i += 1) {
    const next = value
      .replace(/%25(?=(?:25)*(?:2e|2f|5c))/gi, '%')
      .replace(/%2f/gi, '/')
      .replace(/%5c/gi, '/')
      .replace(/%2e/gi, '.');
    if (next === value) {
      break;
    }
    value = next;
  }
  return value;
};

const normalizePathnameForMatch = (rawPathname: string): string => {
  const decoded = decodeEncodedPathSeparatorsAndDots(rawPathname);
  const collapsed = canonicalizePercentHex(decoded).replace(/\/{2,}/g, '/');
  const segments = collapsed.split('/');
  const resolved: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }
  return resolved.length > 0 ? `/${resolved.join('/')}` : '/';
};

const hasEncodedTraversalOrSlash = (rawPathname: string): boolean => {
  const decoded = decodeEncodedPathSeparatorsAndDots(rawPathname);
  return (
    /%(?:2f|5c)/i.test(rawPathname)
    || /%25(?:25)*(?:2e|2f|5c)/i.test(rawPathname)
    || (/%2e/i.test(rawPathname) && /(?:^|\/)\.\.(?:\/|$)/.test(decoded))
  );
};

const stripTrailingRootDot = (hostname: string): string => {
  const lower = hostname.toLowerCase();
  if (lower.endsWith('.') && !lower.endsWith('..') && !lower.startsWith('[')) {
    return lower.slice(0, -1);
  }
  return lower;
};

const stripLeadingWww = (hostname: string): string => {
  const lower = hostname.toLowerCase();
  if (lower.startsWith('www.') && lower.indexOf('.', 4) !== -1) {
    return lower.slice(4);
  }
  return lower;
};

const extractExplicitPort = (normalizedPattern: string): string => {
  const authorityEnd = normalizedPattern.search(/[/?]/);
  const authority = authorityEnd === -1 ? normalizedPattern : normalizedPattern.slice(0, authorityEnd);
  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']');
    if (closeIdx === -1) return '';
    const suffix = authority.slice(closeIdx + 1);
    return suffix.startsWith(':') ? suffix.slice(1) : '';
  }
  const colonIdx = authority.lastIndexOf(':');
  if (colonIdx === -1) return '';
  return authority.slice(colonIdx + 1);
};

export const parseSitePattern = (rawPattern: string): ParsedSitePattern | null => {
  const normalized = normalizeSitePattern(rawPattern);
  if (!normalized) return null;

  let parsed: URL;
  try {
    parsed = new URL(`https://${normalized}`);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password) {
    return null;
  }

  const host = stripLeadingWww(parsed.hostname);
  if (!isAllowedSiteHostname(host)) {
    return null;
  }

  // WHATWG URL 会剥离 https 默认端口 443，显式回填以避免 example.com:443 退化为全端口通配
  const port = parsed.port || extractExplicitPort(normalized);
  const query = canonicalizePercentHex(parsed.search === '?' ? '' : parsed.search);
  const rawPathname = normalizePathnameForMatch(parsed.pathname);
  const strippedPath = rawPathname.replace(/\/+$/, '');
  const pathPrefix = query ? (strippedPath || '/') : strippedPath;

  const reconstructed = `${host}${port ? `:${port}` : ''}${pathPrefix}${query}`;
  if (!ASCII_PRINTABLE_RE.test(reconstructed) || DNR_RESERVED_RE.test(reconstructed)) {
    return null;
  }

  return { host, port, pathPrefix, query };
};

const matchesHost = (targetHost: string, ruleHost: string): boolean => {
  if (!targetHost || !ruleHost) return false;
  if (IPV4_LITERAL_RE.test(ruleHost) || ruleHost.startsWith('[')) {
    return targetHost === ruleHost;
  }
  return targetHost === ruleHost || targetHost.endsWith(`.${ruleHost}`);
};

const matchesPort = (parsedUrl: URL, rulePort: string): boolean => {
  if (!rulePort) return true;
  const targetPort = parsedUrl.port || (parsedUrl.protocol === 'https:' ? '443' : '80');
  return targetPort === rulePort;
};

const matchesPathAndQuery = (
  parsedUrl: URL,
  rulePathPrefix: string,
  ruleQuery: string,
): boolean => {
  const cleanTargetPath = normalizePathnameForMatch(parsedUrl.pathname).replace(/\/+$/, '') || '/';

  if (ruleQuery) {
    const cleanRulePath = rulePathPrefix.replace(/\/+$/, '') || '/';
    if (cleanTargetPath !== cleanRulePath) {
      return false;
    }

    const ruleParams = new URLSearchParams(ruleQuery);
    const targetParams = new URLSearchParams(parsedUrl.search);
    const groupedRuleParams = new Map<string, string[]>();

    for (const [key, value] of ruleParams.entries()) {
      const existing = groupedRuleParams.get(key);
      if (existing) {
        existing.push(value);
      } else {
        groupedRuleParams.set(key, [value]);
      }
    }

    for (const [key, expectedValues] of groupedRuleParams.entries()) {
      const actualValues = targetParams.getAll(key);
      if (actualValues.length !== expectedValues.length) {
        return false;
      }
      for (let i = 0; i < expectedValues.length; i += 1) {
        if (actualValues[i] !== expectedValues[i]) {
          return false;
        }
      }
    }

    return true;
  }

  if (!rulePathPrefix) {
    return true;
  }

  const cleanRulePath = rulePathPrefix.replace(/\/+$/, '') || '/';
  return cleanTargetPath === cleanRulePath || cleanTargetPath.startsWith(`${cleanRulePath}/`);
};

export const doesUrlMatchSiteRule = (rawUrl: string, rulePattern: string): boolean => {
  const parsedRule = parseSitePattern(rulePattern);
  if (!parsedRule) return false;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return false;
  }

  const targetHost = stripLeadingWww(stripTrailingRootDot(parsedUrl.hostname));
  if (!matchesHost(targetHost, parsedRule.host)) {
    return false;
  }

  if (!matchesPort(parsedUrl, parsedRule.port)) {
    return false;
  }

  return matchesPathAndQuery(parsedUrl, parsedRule.pathPrefix, parsedRule.query);
};

export interface UrlMatchDecision {
  blocked: boolean;
  matchedRule?: FocusLockSiteRule;
  matchedException?: FocusLockSiteRule;
}

/**
 * 纯函数：判断给定 URL 在当前网站规则下是否应被拦截。
 * - 非 http/https（如 chrome://、edge://、file://、chrome-extension://、localhost）永远放行；
 * - 学习例外规则（siteAllowExceptions）优先级最高，命中即放行；
 * - blacklist：命中任一启用规则即拦；
 * - whitelist：仅当启用白名单非空且未命中任何规则时拦截。
 */
export const evaluateFocusLockUrl = (
  rawUrl: string,
  settings: Pick<FocusLockSettings, 'siteListMode' | 'siteRules' | 'siteAllowExceptions'>,
): UrlMatchDecision => {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return { blocked: false };
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return { blocked: false };
  }

  const hostLower = stripTrailingRootDot(parsedUrl.hostname);
  if (hostLower === 'localhost' || hostLower === '127.0.0.1' || hostLower === '::1' || hostLower === '[::1]') {
    return { blocked: false };
  }

  const enabledExceptions = settings.siteAllowExceptions.filter(
    (rule) => rule.enabled && parseSitePattern(rule.pattern) !== null,
  );
  const allowExceptionBlockedByEncoding = hasEncodedTraversalOrSlash(parsedUrl.pathname);
  const matchedException = allowExceptionBlockedByEncoding
    ? undefined
    : enabledExceptions.find((rule) => doesUrlMatchSiteRule(rawUrl, rule.pattern));
  if (matchedException) {
    return { blocked: false, matchedException };
  }

  const enabledRules = settings.siteRules.filter(
    (rule) => rule.enabled && parseSitePattern(rule.pattern) !== null,
  );
  const matchedRule = enabledRules.find((rule) => doesUrlMatchSiteRule(rawUrl, rule.pattern));

  if (settings.siteListMode === 'whitelist') {
    if (enabledRules.length === 0) {
      return { blocked: false };
    }
    return matchedRule ? { blocked: false, matchedRule } : { blocked: true };
  }

  return matchedRule ? { blocked: true, matchedRule } : { blocked: false };
};
