/**
 * 纯函数：把 LifeManager 主程序返回的专注锁定规则转换为 Chrome MV3 declarativeNetRequest 会话规则，
 * 并提供与桌面端 `src/shared/focusLockUrlMatch.ts` 口径一致的 URL 匹配函数用于 SPA 路由与已开标签页拦截。
 * 优先级设计：
 * - 100: 本地回环地址（127.0.0.1 / localhost / [::1]）永远放行
 * - 50:  学习例外放行路径（高于黑名单与白名单拦截）
 * - 20:  白名单模式下的允许网站
 * - 10:  黑名单模式下的拦截网站
 * - 1:   白名单模式下的全站兜底拦截
 */

const SITE_PATTERN_ILLEGAL_RE = /[|^*\s]/;
const ASCII_PRINTABLE_RE = /^[\x21-\x7E]+$/;
const DNR_RESERVED_RE = /[|^*]/;
const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const ALL_NUMERIC_HOST_RE = /^\d+(?:\.\d+)*$/;
const PORT_SUFFIX_RE = /^:([1-9]\d{0,4})$/;
const LOCAL_ALLOW_FILTERS = ['||127.0.0.1^', '||localhost^', '||[::1]^'];
export const DEFAULT_MAX_SESSION_RULES = 5000;
export const DEFAULT_MAX_REGEX_RULES = 1000;

const isValidPortSuffix = (portSuffix) => {
  if (!portSuffix) return true;
  const match = PORT_SUFFIX_RE.exec(portSuffix);
  if (!match) return false;
  const portNum = Number(match[1]);
  return Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535;
};

const hasControlChar = (value) => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
};

const canonicalizePercentHex = (value) =>
  value.replace(/%[0-9a-fA-F]{2}/g, (match) => match.toUpperCase());

const decodeEncodedPathSeparatorsAndDots = (rawPathname) => {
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

const normalizePathnameForMatch = (rawPathname) => {
  const decoded = decodeEncodedPathSeparatorsAndDots(rawPathname);
  const collapsed = canonicalizePercentHex(decoded).replace(/\/{2,}/g, '/');
  const segments = collapsed.split('/');
  const resolved = [];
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

const hasEncodedTraversalOrSlash = (rawPathname) => {
  const decoded = decodeEncodedPathSeparatorsAndDots(rawPathname);
  return (
    /%(?:2f|5c)/i.test(rawPathname)
    || /%25(?:25)*(?:2e|2f|5c)/i.test(rawPathname)
    || (/%2e/i.test(rawPathname) && /(?:^|\/)\.\.(?:\/|$)/.test(decoded))
  );
};

const stripTrailingRootDot = (hostname) => {
  const lower = hostname.toLowerCase();
  if (lower.endsWith('.') && !lower.endsWith('..') && !lower.startsWith('[')) {
    return lower.slice(0, -1);
  }
  return lower;
};

const stripLeadingWww = (hostname) => {
  const lower = hostname.toLowerCase();
  if (lower.startsWith('www.') && lower.indexOf('.', 4) !== -1) {
    return lower.slice(4);
  }
  return lower;
};

const splitHostAndPort = (rawHost) => {
  if (!rawHost) return null;
  if (rawHost.startsWith('[')) {
    const closeIdx = rawHost.indexOf(']');
    if (closeIdx === -1) return null;
    const hostname = rawHost.slice(0, closeIdx + 1);
    const portSuffix = rawHost.slice(closeIdx + 1);
    if (!isValidPortSuffix(portSuffix)) return null;
    return { hostname, portSuffix };
  }
  const colonIdx = rawHost.indexOf(':');
  if (colonIdx === -1) {
    return { hostname: rawHost, portSuffix: '' };
  }
  if (rawHost.indexOf(':', colonIdx + 1) !== -1) {
    return null;
  }
  const hostname = rawHost.slice(0, colonIdx);
  const portSuffix = rawHost.slice(colonIdx);
  if (!isValidPortSuffix(portSuffix)) return null;
  return { hostname, portSuffix };
};

const isValidIpv4Literal = (hostname) => {
  if (!IPV4_LITERAL_RE.test(hostname)) return false;
  return hostname.split('.').every((part) => {
    const num = Number(part);
    return Number.isInteger(num) && num >= 0 && num <= 255 && String(num) === part;
  });
};

const parseCanonicalIpv6Literal = (hostname) => {
  if (!hostname.startsWith('[') || !hostname.endsWith(']') || hostname.length <= 2) {
    return null;
  }
  try {
    const parsed = new URL(`https://${hostname}`);
    return parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
      ? parsed.hostname
      : null;
  } catch {
    return null;
  }
};

const isAllowedSiteHostname = (hostname) => {
  if (!hostname || hostname.startsWith('.') || hostname.endsWith('.')) {
    return false;
  }
  if (/[@\\/?#]/.test(hostname)) {
    return false;
  }
  if (hostname === 'localhost') {
    return true;
  }
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return parseCanonicalIpv6Literal(hostname) !== null;
  }
  if (IPV4_LITERAL_RE.test(hostname) || ALL_NUMERIC_HOST_RE.test(hostname)) {
    return isValidIpv4Literal(hostname);
  }
  const labels = hostname.split('.');
  return labels.length >= 2 && labels.every((label) => label.length > 0);
};

/**
 * 与 `src/shared/focusLockTypes.ts` 中的 `normalizeSitePattern` 对齐的基础预处理：
 * - 保留查询参数 `?v=...` 与路径/查询原始大小写
 * - 拒绝控制字符及非法 DNR 保留符 `|`、`^`、`*`、空白
 */
const preprocessRawPattern = (raw) => {
  if (typeof raw !== 'string') return '';
  let value = raw.trim();
  if (!value || hasControlChar(value)) return '';
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  value = value.replace(/#.*$/, '');
  if (!value || SITE_PATTERN_ILLEGAL_RE.test(value)) return '';

  const queryIndex = value.indexOf('?');
  const beforeQuery = queryIndex === -1 ? value : value.slice(0, queryIndex);
  const rawQuery = queryIndex === -1 ? '' : value.slice(queryIndex);

  const slashIndex = beforeQuery.indexOf('/');
  const rawHost = slashIndex === -1 ? beforeQuery : beforeQuery.slice(0, slashIndex);
  const rawPath = slashIndex === -1 ? '' : beforeQuery.slice(slashIndex);

  const hostParts = splitHostAndPort(rawHost.toLowerCase());
  if (!hostParts) {
    return '';
  }
  const rawHostname = stripLeadingWww(hostParts.hostname);
  const canonicalIpv6 = rawHostname.startsWith('[') ? parseCanonicalIpv6Literal(rawHostname) : null;
  const hostname = canonicalIpv6 ?? rawHostname;
  if (!isAllowedSiteHostname(hostname)) {
    return '';
  }
  const host = `${hostname}${hostParts.portSuffix}`;

  const cleanPath = rawPath.replace(/\/+$/, '');
  const query = rawQuery === '?' ? '' : rawQuery;

  if (query) {
    return `${host}${cleanPath || '/'}${query}`;
  }
  return `${host}${cleanPath}`;
};

const extractExplicitPort = (normalizedPattern) => {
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

export const parsePattern = (raw) => {
  const preprocessed = preprocessRawPattern(raw);
  if (!preprocessed) return null;

  let parsed;
  try {
    parsed = new URL(`https://${preprocessed}`);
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

  // WHATWG URL 会剥离 https 默认端口 443：port 保留显式 443 供 JS 精确匹配，
  // DNR urlFilter 仍保持省略默认 443（浏览器网络请求规范化 URL 不含 :443）避免误伤例外放行。
  const dnrPort = parsed.port || '';
  const port = dnrPort || extractExplicitPort(preprocessed);
  const query = canonicalizePercentHex(parsed.search === '?' ? '' : parsed.search);
  const rawPathname = normalizePathnameForMatch(parsed.pathname);
  const strippedPath = rawPathname.replace(/\/+$/, '');
  const pathPrefix = query ? (strippedPath || '/') : strippedPath;

  const normalized = `${host}${dnrPort ? `:${dnrPort}` : ''}${pathPrefix}${query}`;
  if (!ASCII_PRINTABLE_RE.test(normalized) || DNR_RESERVED_RE.test(normalized)) {
    return null;
  }

  return {
    host,
    port,
    pathPrefix,
    query,
    normalized,
    hasPathOrQuery: Boolean(pathPrefix || query),
  };
};

export const normalizePattern = (raw) => {
  const parsed = parsePattern(raw);
  return parsed ? parsed.normalized : '';
};

export const buildUrlFilter = (rawPattern) => {
  const parsed = parsePattern(rawPattern);
  if (!parsed) return null;
  const filter = `||${parsed.normalized}^`;
  if (!ASCII_PRINTABLE_RE.test(filter)) {
    return null;
  }
  return filter;
};

const matchesHost = (targetHost, ruleHost) => {
  if (!targetHost || !ruleHost) return false;
  if (IPV4_LITERAL_RE.test(ruleHost) || ruleHost.startsWith('[')) {
    return targetHost === ruleHost;
  }
  return targetHost === ruleHost || targetHost.endsWith(`.${ruleHost}`);
};

const matchesPort = (parsedUrl, rulePort) => {
  if (!rulePort) return true;
  const targetPort = parsedUrl.port || (parsedUrl.protocol === 'https:' ? '443' : '80');
  return targetPort === rulePort;
};

const matchesPathAndQuery = (parsedUrl, rulePathPrefix, ruleQuery) => {
  const cleanTargetPath = normalizePathnameForMatch(parsedUrl.pathname).replace(/\/+$/, '') || '/';

  if (ruleQuery) {
    const cleanRulePath = rulePathPrefix.replace(/\/+$/, '') || '/';
    if (cleanTargetPath !== cleanRulePath) {
      return false;
    }

    const ruleParams = new URLSearchParams(ruleQuery);
    const targetParams = new URLSearchParams(parsedUrl.search);
    const groupedRuleParams = new Map();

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

export const doesUrlMatchPattern = (rawUrl, rawPattern) => {
  const parsedRule = parsePattern(rawPattern);
  if (!parsedRule) return false;

  let parsedUrl;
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

export const evaluateUrlAgainstLockState = (rawUrl, state) => {
  if (!state || !state.enforcing || state.mode === 'off') {
    return { blocked: false };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return { blocked: false };
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return { blocked: false };
  }

  const hostLower = stripTrailingRootDot(parsedUrl.hostname);
  if (
    hostLower === 'localhost'
    || hostLower === '127.0.0.1'
    || hostLower === '::1'
    || hostLower === '[::1]'
  ) {
    return { blocked: false };
  }

  const enabledExceptions = Array.isArray(state.siteAllowExceptions)
    ? state.siteAllowExceptions.filter((item) => item && item.enabled !== false && parsePattern(item.pattern))
    : [];
  const allowExceptionBlockedByEncoding = hasEncodedTraversalOrSlash(parsedUrl.pathname);
  const matchedException = allowExceptionBlockedByEncoding
    ? undefined
    : enabledExceptions.find((item) => doesUrlMatchPattern(rawUrl, item.pattern));
  if (matchedException) {
    return { blocked: false, matchedException };
  }

  const enabledRules = Array.isArray(state.siteRules)
    ? state.siteRules.filter((item) => item && item.enabled !== false && parsePattern(item.pattern))
    : [];
  const matchedRule = enabledRules.find((item) => doesUrlMatchPattern(rawUrl, item.pattern));

  const listMode = state.siteListMode === 'whitelist' ? 'whitelist' : 'blacklist';
  if (listMode === 'whitelist') {
    if (enabledRules.length === 0) {
      return { blocked: false };
    }
    return matchedRule ? { blocked: false, matchedRule } : { blocked: true };
  }

  return matchedRule ? { blocked: true, matchedRule } : { blocked: false };
};

const MAX_REDIRECT_PARAM_LENGTH = 64;

const truncateRedirectParam = (value, maxLength = MAX_REDIRECT_PARAM_LENGTH) => {
  const str = String(value);
  const codePoints = Array.from(str);
  if (codePoints.length <= maxLength) {
    return str;
  }
  return codePoints.slice(0, maxLength).join('');
};

export const buildBlockedPageUrl = (blockedPageUrl, params = {}) => {
  const url = new URL(blockedPageUrl);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      const normalized = (key === 'label' || key === 'rule')
        ? truncateRedirectParam(value, MAX_REDIRECT_PARAM_LENGTH)
        : String(value);
      url.searchParams.set(key, normalized);
    }
  }
  return url.toString();
};

const extractCountdownParams = (state) => {
  const params = {};
  if (typeof state?.remainingSeconds === 'number' && Number.isFinite(state.remainingSeconds) && state.remainingSeconds >= 0) {
    params.remainingSeconds = Math.floor(state.remainingSeconds);
  }
  if (typeof state?.displayTime === 'string' && state.displayTime.trim()) {
    params.displayTime = state.displayTime.trim();
  }
  if (typeof state?.focusMode === 'string' && state.focusMode.trim()) {
    params.focusMode = state.focusMode.trim();
  }
  if (typeof state?.focusStatus === 'string' && state.focusStatus.trim()) {
    params.focusStatus = state.focusStatus.trim();
  }
  return params;
};

const escapeRegexLiteral = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 为显式默认端口（:443 / :80）构造纯 ASCII 的 RE2 兼容 regexFilter：
 * 浏览器网络请求会剥离默认端口（https://example.com/ 与 http://example.com/），
 * 若直接退化为 ||example.com^ 会误伤其他端口（如 :8080 / :80），而 ||example.com:80^ 又无法命中规范化 HTTP 请求。
 */
const buildDefaultPortRegexFilter = (parsed) => {
  const isIpLiteral = IPV4_LITERAL_RE.test(parsed.host) || parsed.host.startsWith('[');
  const escapedHost = escapeRegexLiteral(parsed.host);
  const hostExpr = isIpLiteral ? escapedHost : `(?:[^/?#@:]+\\.)?${escapedHost}\\.?`;
  const authorityExpr = parsed.port === '443'
    ? `^(?:https://${hostExpr}(?::443)?|http://${hostExpr}:443)`
    : `^(?:http://${hostExpr}(?::80)?|https://${hostExpr}:80)`;

  let pathAndQueryExpr;
  if (parsed.query) {
    const escapedPath = escapeRegexLiteral(parsed.pathPrefix || '/');
    const pathExpr = parsed.pathPrefix === '/' ? '/+' : `${escapedPath}/*`;
    pathAndQueryExpr = `${pathExpr}${escapeRegexLiteral(parsed.query)}(?:[&#]|$)`;
  } else if (parsed.pathPrefix) {
    pathAndQueryExpr = `${escapeRegexLiteral(parsed.pathPrefix)}(?:[/?#]|$)`;
  } else {
    pathAndQueryExpr = '(?:[/?#]|$)';
  }

  const regexFilter = `${authorityExpr}${pathAndQueryExpr}`;
  if (!ASCII_PRINTABLE_RE.test(regexFilter)) {
    return null;
  }
  return regexFilter;
};

const buildDnrRuleCondition = (parsed) => {
  if (parsed.port === '443' || parsed.port === '80') {
    const regexFilter = buildDefaultPortRegexFilter(parsed);
    if (!regexFilter) return null;
    return {
      regexFilter,
      isUrlFilterCaseSensitive: parsed.hasPathOrQuery,
      resourceTypes: ['main_frame'],
    };
  }
  const urlFilter = `||${parsed.normalized}^`;
  if (!ASCII_PRINTABLE_RE.test(urlFilter)) {
    return null;
  }
  return {
    urlFilter,
    isUrlFilterCaseSensitive: parsed.hasPathOrQuery,
    resourceTypes: ['main_frame'],
  };
};

const normalizeRuleLimit = (value, fallback) => (
  typeof value === 'number' && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : fallback
);

const getConditionDedupKey = (condition) => (
  condition.regexFilter
    ? `re:${condition.isUrlFilterCaseSensitive ? '1' : '0'}:${condition.regexFilter}`
    : `uf:${condition.isUrlFilterCaseSensitive ? '1' : '0'}:${condition.urlFilter}`
);

export const buildSessionRules = (state, blockedPageUrl, options = {}) => {
  if (!state || !state.enforcing || state.mode === 'off') {
    return [];
  }

  const maxSessionRules = normalizeRuleLimit(options.maxSessionRules, DEFAULT_MAX_SESSION_RULES);
  const maxRegexRules = normalizeRuleLimit(options.maxRegexRules, DEFAULT_MAX_REGEX_RULES);

  const listMode = state.siteListMode === 'whitelist' ? 'whitelist' : 'blacklist';
  const enabledRules = Array.isArray(state.siteRules)
    ? state.siteRules
        .filter((item) => item && item.enabled !== false)
        .map((item) => ({ item, parsed: parsePattern(item.pattern) }))
        .filter((entry) => entry.parsed !== null)
    : [];
  const enabledExceptions = Array.isArray(state.siteAllowExceptions)
    ? state.siteAllowExceptions
        .filter((item) => item && item.enabled !== false)
        .map((item) => ({ item, parsed: parsePattern(item.pattern) }))
        .filter((entry) => entry.parsed !== null)
    : [];

  // 安全防线：名单为空时不生效，避免白名单空表导致全网断网
  if (enabledRules.length === 0) {
    return [];
  }

  const rules = [];
  let nextId = 1;
  let regexRuleCount = 0;
  const focusLabel = typeof state.focusLabel === 'string' && state.focusLabel.trim()
    ? state.focusLabel.trim()
    : '专注进行中';
  const countdownParams = extractCountdownParams(state);

  const tryPushRule = (ruleWithoutId, reserveSlots = 0) => {
    if (rules.length + 1 + reserveSlots > maxSessionRules) {
      return false;
    }
    const isRegex = Boolean(ruleWithoutId.condition?.regexFilter);
    if (isRegex && regexRuleCount + 1 > maxRegexRules) {
      return false;
    }
    rules.push({
      id: nextId++,
      ...ruleWithoutId,
    });
    if (isRegex) {
      regexRuleCount += 1;
    }
    return true;
  };

  // 1. 本地开发服务与主软件桥接地址永久放行（带 `^` 边界符，防止 localhost.evil.com 绕过）
  for (const localFilter of LOCAL_ALLOW_FILTERS) {
    tryPushRule({
      priority: 100,
      action: { type: 'allow' },
      condition: {
        urlFilter: localFilter,
        isUrlFilterCaseSensitive: false,
        resourceTypes: ['main_frame'],
      },
    });
  }

  // 2. 学习例外路径（最高业务优先级，允许在拦截整站的同时放行指定课程/文档页）
  // 注意：Chrome MV3 DNR urlFilter 按字面子串匹配，对带多个查询参数的网址存在参数顺序敏感限制
  // （例如 ?a=1&v=AbCdEf 与 ?v=AbCdEf&a=1）；重排参数后的精确放行/拦截由 background.js 依赖
  // evaluateUrlAgainstLockState（基于 URLSearchParams 忽略参数顺序）扫描标签页与 SPA 路由兜底完成。
  const seenExceptionKeys = new Set();
  let droppedAllowRule = false;
  const whitelistReserve = listMode === 'whitelist' ? 1 : 0;

  for (const { parsed } of enabledExceptions) {
    const condition = buildDnrRuleCondition(parsed);
    if (!condition) continue;
    const dedupKey = getConditionDedupKey(condition);
    if (seenExceptionKeys.has(dedupKey)) continue;
    seenExceptionKeys.add(dedupKey);
    const pushed = tryPushRule(
      {
        priority: 50,
        action: { type: 'allow' },
        condition,
      },
      whitelistReserve,
    );
    if (!pushed) {
      droppedAllowRule = true;
    }
  }

  const seenSiteKeys = new Set();

  if (listMode === 'blacklist') {
    for (const { item, parsed } of enabledRules) {
      const condition = buildDnrRuleCondition(parsed);
      if (!condition) continue;
      const dedupKey = getConditionDedupKey(condition);
      if (seenSiteKeys.has(dedupKey)) continue;
      seenSiteKeys.add(dedupKey);
      const displayRule = (typeof item.label === 'string' && item.label.trim())
        || (typeof item.pattern === 'string' && item.pattern.trim())
        || parsed.normalized;
      tryPushRule({
        priority: 10,
        action: {
          type: 'redirect',
          redirect: {
            url: buildBlockedPageUrl(blockedPageUrl, {
              mode: 'blacklist',
              rule: displayRule,
              label: focusLabel,
              ...countdownParams,
            }),
          },
        },
        condition,
      });
    }
    return rules;
  }

  // 白名单模式：放行名单内站点 + 其余 http/https 主文档页面重定向到专注提示页
  for (const { parsed } of enabledRules) {
    const condition = buildDnrRuleCondition(parsed);
    if (!condition) continue;
    const dedupKey = getConditionDedupKey(condition);
    if (seenSiteKeys.has(dedupKey)) continue;
    seenSiteKeys.add(dedupKey);
    const pushed = tryPushRule(
      {
        priority: 20,
        action: { type: 'allow' },
        condition,
      },
      whitelistReserve,
    );
    if (!pushed) {
      droppedAllowRule = true;
    }
  }

  // 白名单防误锁安全阀：若因超出 Chrome DNR 会话规则或正则规则上限而被迫截断了任一条放行规则，
  // 绝不下发全站兜底重定向，避免把原本在白名单/学习例外内的站点误锁（由标签页评估兜底）。
  if (!droppedAllowRule) {
    tryPushRule({
      priority: 1,
      action: {
        type: 'redirect',
        redirect: {
          url: buildBlockedPageUrl(blockedPageUrl, {
            mode: 'whitelist',
            label: focusLabel,
            ...countdownParams,
          }),
        },
      },
      condition: {
        urlFilter: '|http',
        isUrlFilterCaseSensitive: false,
        resourceTypes: ['main_frame'],
      },
    });
  }

  return rules;
};
