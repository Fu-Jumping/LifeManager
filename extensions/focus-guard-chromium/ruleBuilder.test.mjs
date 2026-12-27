import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSessionRules, buildUrlFilter } from './ruleBuilder.js';

const BLOCKED_URL = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/blocked.html';

test('buildUrlFilter 正确区分整站域名与带子路径前缀', () => {
  assert.equal(buildUrlFilter('https://www.bilibili.com/'), '||bilibili.com^');
  assert.equal(buildUrlFilter('bilibili.com/video/BV1xx'), '||bilibili.com/video/bv1xx');
  assert.equal(buildUrlFilter('   '), null);
});

test('未处于强制锁定状态时返回空规则数组，确保自动放行', () => {
  const rules = buildSessionRules(
    {
      enforcing: false,
      mode: 'work-focus',
      siteListMode: 'blacklist',
      siteRules: [{ pattern: 'bilibili.com', enabled: true }],
    },
    BLOCKED_URL,
  );
  assert.deepEqual(rules, []);
});

test('黑名单模式支持学习例外路径且例外优先级高于拦截规则', () => {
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

  assert.ok(allowException, '应生成学习例外放行规则');
  assert.equal(allowException.action.type, 'allow');
  assert.ok(blockRule, '应生成黑名单拦截规则');
  assert.equal(blockRule.action.type, 'redirect');
  assert.ok(allowException.priority > blockRule.priority, '学习例外优先级必须高于拦截规则');
});

test('白名单模式放行名单内网站与本机回环地址，名单为空时不拦截全网', () => {
  const emptyWhitelist = buildSessionRules(
    {
      enforcing: true,
      mode: 'work-focus',
      siteListMode: 'whitelist',
      siteRules: [],
    },
    BLOCKED_URL,
  );
  assert.deepEqual(emptyWhitelist, []);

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

  assert.equal(allowSite?.action.type, 'allow');
  assert.equal(allowLocalhost?.action.type, 'allow');
  assert.equal(catchAll?.action.type, 'redirect');
  assert.ok(allowSite.priority > catchAll.priority);
  assert.ok(allowLocalhost.priority > allowSite.priority);
});
