import {
  normalizeSitePattern,
  type FocusLockSettings,
  type FocusLockSiteRule,
} from './focusLockTypes';

export interface ParsedSitePattern {
  host: string;
  pathPrefix: string;
}

export const parseSitePattern = (rawPattern: string): ParsedSitePattern | null => {
  const normalized = normalizeSitePattern(rawPattern);
  if (!normalized) return null;
  const slashIndex = normalized.indexOf('/');
  if (slashIndex === -1) {
    return { host: normalized, pathPrefix: '' };
  }
  const host = normalized.slice(0, slashIndex).trim();
  const pathPrefix = normalized.slice(slashIndex).replace(/\/+$/, '');
  if (!host) return null;
  return { host, pathPrefix };
};

const matchesHost = (targetHost: string, ruleHost: string): boolean => {
  if (!targetHost || !ruleHost) return false;
  return targetHost === ruleHost || targetHost.endsWith(`.${ruleHost}`);
};

const matchesPathPrefix = (targetPath: string, rulePathPrefix: string): boolean => {
  if (!rulePathPrefix) return true;
  const cleanTarget = targetPath.toLowerCase().replace(/\/+$/, '') || '/';
  const cleanRule = rulePathPrefix.toLowerCase().replace(/\/+$/, '');
  return cleanTarget === cleanRule || cleanTarget.startsWith(`${cleanRule}/`);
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

  const targetHost = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
  if (!matchesHost(targetHost, parsedRule.host)) {
    return false;
  }

  return matchesPathPrefix(parsedUrl.pathname, parsedRule.pathPrefix);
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

  const hostLower = parsedUrl.hostname.toLowerCase();
  if (hostLower === 'localhost' || hostLower === '127.0.0.1' || hostLower === '::1' || hostLower === '[::1]') {
    return { blocked: false };
  }

  const enabledExceptions = settings.siteAllowExceptions.filter((rule) => rule.enabled);
  const matchedException = enabledExceptions.find((rule) => doesUrlMatchSiteRule(rawUrl, rule.pattern));
  if (matchedException) {
    return { blocked: false, matchedException };
  }

  const enabledRules = settings.siteRules.filter((rule) => rule.enabled);
  const matchedRule = enabledRules.find((rule) => doesUrlMatchSiteRule(rawUrl, rule.pattern));

  if (settings.siteListMode === 'whitelist') {
    if (enabledRules.length === 0) {
      return { blocked: false };
    }
    return matchedRule ? { blocked: false, matchedRule } : { blocked: true };
  }

  return matchedRule ? { blocked: true, matchedRule } : { blocked: false };
};
