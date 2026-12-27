import { describe, expect, it } from 'vitest';
import { buildSessionRules, buildUrlFilter } from './ruleBuilder.js';

const BLOCKED_URL = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/blocked.html';

describe('focus-guard-chromium ruleBuilder', () => {
  it('buildUrlFilter 正确区分整站域名与带子路径前缀', () => {
    expect(buildUrlFilter('https://www.bilibili.com/')).toBe('||bilibili.com^');
    expect(buildUrlFilter('bilibili.com/video/BV1xx')).toBe('||bilibili.com/video/bv1xx');
    expect(buildUrlFilter('   ')).toBeNull();
  });

  it('未处于强制锁定状态时返回空规则数组，确保自动放行', () => {
    const rules = buildSessionRules(
      {
        enforcing: false,
        mode: 'work-focus',
        siteListMode: 'blacklist',
        siteRules: [{ pattern: 'bilibili.com', enabled: true }],
      },
      BLOCKED_URL,
    );
    expect(rules).toEqual([]);
  });

  it('黑名单模式支持学习例外路径且例外优先级高于拦截规则', () => {
    const rules = buildSessionRules(
      {
        enforcing: true,
        mode: 'work-focus',
        focusLabel: '刷高数网课',
        siteListMode: 'blacklist',
        siteRules: [{ pattern: 'bilibili.com', label: 'B 站', enabled: true }],
        siteAllowExceptions: [{ pattern: 'bilibili.com/video/BV1xx', enabled: true }],
      },
      BLOCKED_URL,
    );

    const allowException = rules.find((r) => r.condition.urlFilter === '||bilibili.com/video/bv1xx');
    const blockRule = rules.find((r) => r.condition.urlFilter === '||bilibili.com^');

    expect(allowException).toBeTruthy();
    expect(allowException.action.type).toBe('allow');
    expect(blockRule).toBeTruthy();
    expect(blockRule.action.type).toBe('redirect');
    expect(allowException.priority).toBeGreaterThan(blockRule.priority);
  });

  it('白名单模式放行名单内网站与本机回环地址，名单为空时不拦截全网', () => {
    const emptyWhitelist = buildSessionRules(
      {
        enforcing: true,
        mode: 'work-focus',
        siteListMode: 'whitelist',
        siteRules: [],
      },
      BLOCKED_URL,
    );
    expect(emptyWhitelist).toEqual([]);

    const rules = buildSessionRules(
      {
        enforcing: true,
        mode: 'work-focus',
        siteListMode: 'whitelist',
        siteRules: [{ pattern: 'docs.python.org', enabled: true }],
      },
      BLOCKED_URL,
    );

    const allowSite = rules.find((r) => r.condition.urlFilter === '||docs.python.org^');
    const allowLocalhost = rules.find((r) => r.condition.urlFilter === '||localhost');
    const catchAll = rules.find((r) => r.condition.urlFilter === '|http');

    expect(allowSite?.action.type).toBe('allow');
    expect(allowLocalhost?.action.type).toBe('allow');
    expect(catchAll?.action.type).toBe('redirect');
    expect(allowSite.priority).toBeGreaterThan(catchAll.priority);
    expect(allowLocalhost.priority).toBeGreaterThan(allowSite.priority);
  });
});
