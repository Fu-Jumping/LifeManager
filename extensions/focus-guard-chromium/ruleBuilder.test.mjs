// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildSessionRules,
  buildUrlFilter,
  doesUrlMatchPattern,
  evaluateUrlAgainstLockState,
  normalizePattern,
} from './ruleBuilder.js';

const BLOCKED_URL = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/blocked.html';
const ASCII_ONLY_RE = /^[\x21-\x7E]+$/;

describe('focus-guard-chromium ruleBuilder', () => {
  it('buildUrlFilter 正确保留路径大小写与查询参数，并统一附加 ^ 边界符', () => {
    expect(buildUrlFilter('https://www.bilibili.com/')).toBe('||bilibili.com^');
    expect(buildUrlFilter('bilibili.com/video/BV1xx')).toBe('||bilibili.com/video/BV1xx^');
    expect(buildUrlFilter('https://www.youtube.com/watch?v=AbCdEf')).toBe('||youtube.com/watch?v=AbCdEf^');
    expect(buildUrlFilter('example.com/study/')).toBe('||example.com/study^');
    expect(buildUrlFilter('   ')).toBeNull();
  });

  it('中文路径、中文域名转纯 ASCII，拒绝非法 DNR 保留符 | / ^ / * 与控制字符', () => {
    expect(buildUrlFilter('zh.wikipedia.org/wiki/高等数学')).toBe(
      '||zh.wikipedia.org/wiki/%E9%AB%98%E7%AD%89%E6%95%B0%E5%AD%A6^',
    );
    expect(buildUrlFilter('zh.wikipedia.org/wiki/%e9%ab%98%e7%ad%89%e6%95%b0%e5%ad%a6')).toBe(
      '||zh.wikipedia.org/wiki/%E9%AB%98%E7%AD%89%E6%95%B0%E5%AD%A6^',
    );

    const idnFilter = buildUrlFilter('https://例子.测试/学习?q=高数');
    expect(idnFilter).toBe('||xn--fsqu00a.xn--0zwm56d/%E5%AD%A6%E4%B9%A0?q=%E9%AB%98%E6%95%B0^');
    expect(ASCII_ONLY_RE.test(idnFilter)).toBe(true);

    expect(normalizePattern('evil.com|other.com')).toBe('');
    expect(buildUrlFilter('evil.com|other.com')).toBeNull();
    expect(buildUrlFilter('evil.com/*')).toBeNull();
    expect(buildUrlFilter('evil.com^foo')).toBeNull();
    expect(buildUrlFilter('evil.com/path with space')).toBeNull();
    expect(buildUrlFilter('evil.com/\u0007bell')).toBeNull();
    expect(buildUrlFilter('user:pass@evil.com')).toBeNull();

    // LM-011: preserve www.com and reject bare TLDs / empty labels in extension rule builder
    expect(buildUrlFilter('www.com')).toBe('||www.com^');
    expect(buildUrlFilter('https://www.com:8080/a')).toBe('||www.com:8080/a^');
    expect(normalizePattern('com')).toBe('');
    expect(normalizePattern('cn')).toBe('');
    expect(normalizePattern('a..b.com')).toBe('');
    expect(buildUrlFilter('org')).toBeNull();
    expect(buildUrlFilter('localhost:5173')).toBe('||localhost:5173^');
    expect(buildUrlFilter('127.0.0.1:4190')).toBe('||127.0.0.1:4190^');
    expect(buildUrlFilter('[::1]:5173')).toBe('||[::1]:5173^');
    expect(buildUrlFilter('example.com:0')).toBeNull();
    expect(buildUrlFilter('example.com:99999')).toBeNull();
    expect(buildUrlFilter('https://example.com:443/study')).toBe('||example.com/study^');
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

  it('黑名单模式支持学习例外、YouTube 查询参数、中文 URL、跳过脏规则，并在重定向 URL 附加倒计时参数', () => {
    const rules = buildSessionRules(
      {
        enforcing: true,
        mode: 'work-focus',
        focusLabel: '刷高数网课',
        remainingSeconds: 1495,
        displayTime: '24:55',
        siteListMode: 'blacklist',
        siteRules: [
          { pattern: 'bilibili.com', label: 'B 站', enabled: true },
          { pattern: 'youtube.com', label: 'YouTube', enabled: true },
          { pattern: 'zh.wikipedia.org/wiki/电子游戏', enabled: true },
          { pattern: 'bad|pattern.com', enabled: true },
        ],
        siteAllowExceptions: [
          { pattern: 'bilibili.com/video/BV1xx', enabled: true },
          { pattern: 'https://www.youtube.com/watch?v=AbCdEf', enabled: true },
          { pattern: 'zh.wikipedia.org/wiki/高等数学', enabled: true },
        ],
      },
      BLOCKED_URL,
    );

    // 全部 DNR urlFilter 必须 100% 纯 ASCII，且无脏规则混入
    for (const rule of rules) {
      expect(ASCII_ONLY_RE.test(rule.condition.urlFilter)).toBe(true);
      expect(rule.condition.urlFilter).not.toContain('bad|pattern');
    }

    const allowBili = rules.find((r) => r.condition.urlFilter === '||bilibili.com/video/BV1xx^');
    const allowYt = rules.find((r) => r.condition.urlFilter === '||youtube.com/watch?v=AbCdEf^');
    const allowWiki = rules.find(
      (r) => r.condition.urlFilter === '||zh.wikipedia.org/wiki/%E9%AB%98%E7%AD%89%E6%95%B0%E5%AD%A6^',
    );
    const blockBili = rules.find((r) => r.condition.urlFilter === '||bilibili.com^');

    expect(allowBili?.action.type).toBe('allow');
    expect(allowBili?.condition.isUrlFilterCaseSensitive).toBe(true);
    expect(allowYt?.action.type).toBe('allow');
    expect(allowYt?.condition.isUrlFilterCaseSensitive).toBe(true);
    expect(allowWiki?.action.type).toBe('allow');

    expect(blockBili?.action.type).toBe('redirect');
    expect(blockBili?.condition.isUrlFilterCaseSensitive).toBe(false);
    expect(allowBili.priority).toBeGreaterThan(blockBili.priority);

    const redirectUrl = new URL(blockBili.action.redirect.url);
    expect(redirectUrl.searchParams.get('mode')).toBe('blacklist');
    expect(redirectUrl.searchParams.get('rule')).toBe('B 站');
    expect(redirectUrl.searchParams.get('label')).toBe('刷高数网课');
    expect(redirectUrl.searchParams.get('remainingSeconds')).toBe('1495');
    expect(redirectUrl.searchParams.get('displayTime')).toBe('24:55');
  });

  it('本地放行规则带 ^ 边界符且包含 [::1]，防止 localhost.evil.com 绕过，并支持 remainingSeconds=0', () => {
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
        remainingSeconds: 0,
        displayTime: '00:00',
        siteListMode: 'whitelist',
        siteRules: [{ pattern: 'docs.python.org', enabled: true }],
      },
      BLOCKED_URL,
    );

    const allow127 = rules.find((r) => r.condition.urlFilter === '||127.0.0.1^');
    const allowLocalhost = rules.find((r) => r.condition.urlFilter === '||localhost^');
    const allowIpv6 = rules.find((r) => r.condition.urlFilter === '||[::1]^');
    const allowSite = rules.find((r) => r.condition.urlFilter === '||docs.python.org^');
    const catchAll = rules.find((r) => r.condition.urlFilter === '|http');

    expect(allow127?.action.type).toBe('allow');
    expect(allowLocalhost?.action.type).toBe('allow');
    expect(allowIpv6?.action.type).toBe('allow');
    expect(rules.some((r) => r.condition.urlFilter === '||localhost')).toBe(false);
    expect(allowSite?.action.type).toBe('allow');
    expect(catchAll?.action.type).toBe('redirect');
    expect(allowSite.priority).toBeGreaterThan(catchAll.priority);
    expect(allowLocalhost.priority).toBeGreaterThan(allowSite.priority);

    const catchAllRedirect = new URL(catchAll.action.redirect.url);
    expect(catchAllRedirect.searchParams.get('remainingSeconds')).toBe('0');
    expect(catchAllRedirect.searchParams.get('displayTime')).toBe('00:00');
  });

  it('evaluateUrlAgainstLockState 正确处理 SPA 站内跳转、YouTube 参数、中文路径、路径边界与本机豁免', () => {
    const state = {
      enforcing: true,
      mode: 'work-focus',
      siteListMode: 'blacklist',
      siteRules: [
        { pattern: 'bilibili.com', label: 'B 站', enabled: true },
        { pattern: 'youtube.com', label: 'YouTube', enabled: true },
        { pattern: 'example.com', label: '示例站', enabled: true },
        { pattern: 'zh.wikipedia.org', label: '维基百科', enabled: true },
      ],
      siteAllowExceptions: [
        { pattern: 'bilibili.com/video/BV1study', enabled: true },
        { pattern: 'youtube.com/watch?v=AbCdEf', enabled: true },
        { pattern: 'example.com/study', enabled: true },
        { pattern: 'zh.wikipedia.org/wiki/高等数学', enabled: true },
      ],
    };

    // 非 enforcing 时放行
    expect(evaluateUrlAgainstLockState('https://www.bilibili.com/', { ...state, enforcing: false }).blocked).toBe(false);

    // B 站学习例外放行，站内 SPA 跳转到推荐视频或首页则拦截
    expect(evaluateUrlAgainstLockState('https://www.bilibili.com/video/BV1study?p=3', state).blocked).toBe(false);
    expect(evaluateUrlAgainstLockState('https://www.bilibili.com/video/BV1game', state).blocked).toBe(true);
    expect(evaluateUrlAgainstLockState('https://www.bilibili.com/video/bv1study', state).blocked).toBe(true);
    expect(evaluateUrlAgainstLockState('https://www.bilibili.com/', state).blocked).toBe(true);

    // YouTube 单视频查询参数例外
    expect(evaluateUrlAgainstLockState('https://www.youtube.com/watch?v=AbCdEf&t=30', state).blocked).toBe(false);
    expect(evaluateUrlAgainstLockState('https://www.youtube.com/watch?v=Other99', state).blocked).toBe(true);
    expect(evaluateUrlAgainstLockState('https://www.youtube.com/watch?v=Other99&v=AbCdEf', state).blocked).toBe(true);

    // 路径段边界：example.com/study 不误放 study-games
    expect(evaluateUrlAgainstLockState('https://example.com/study/ch1', state).blocked).toBe(false);
    expect(evaluateUrlAgainstLockState('https://example.com/study-games', state).blocked).toBe(true);

    // 中文路径编码/解码一致
    expect(evaluateUrlAgainstLockState('https://zh.wikipedia.org/wiki/高等数学', state).blocked).toBe(false);
    expect(
      evaluateUrlAgainstLockState('https://zh.wikipedia.org/wiki/%E9%AB%98%E7%AD%89%E6%95%B0%E5%AD%A6', state).blocked,
    ).toBe(false);
    expect(
      evaluateUrlAgainstLockState('https://zh.wikipedia.org/wiki/%E9%AB%98%E7%AD%89%E6%95%B0%E5%AD%A6%E4%B8%8A', state).blocked,
    ).toBe(true);

    // 白名单模式 + 本机豁免边界（localhost.evil.com 不可绕过）
    const wlState = {
      enforcing: true,
      mode: 'work-focus',
      siteListMode: 'whitelist',
      siteRules: [{ pattern: 'docs.python.org', enabled: true }],
      siteAllowExceptions: [],
    };
    expect(evaluateUrlAgainstLockState('http://127.0.0.1:47831/', wlState).blocked).toBe(false);
    expect(evaluateUrlAgainstLockState('http://localhost:5173/', wlState).blocked).toBe(false);
    expect(evaluateUrlAgainstLockState('http://[::1]:5173/', wlState).blocked).toBe(false);
    expect(evaluateUrlAgainstLockState('https://localhost.evil.com/', wlState).blocked).toBe(true);
    expect(evaluateUrlAgainstLockState('chrome://extensions/', wlState).blocked).toBe(false);

    // 显式 :443 端口规则在 JS 匹配中精确限定 443 端口，不误匹配 HTTP 或其他端口
    expect(doesUrlMatchPattern('https://example.com/study', 'example.com:443/study')).toBe(true);
    expect(doesUrlMatchPattern('http://example.com/study', 'example.com:443/study')).toBe(false);
    expect(doesUrlMatchPattern('http://example.com:8080/study', 'example.com:443/study')).toBe(false);
  });

  it('LM-062: truncates redirect URL label and rule params to 64 code points', () => {
    const longLabel = '标'.repeat(300);
    const longRule = 'bilibili.com/' + 'x'.repeat(200);
    const rules = buildSessionRules(
      {
        enforcing: true,
        mode: 'work-focus',
        focusLabel: longLabel,
        siteListMode: 'blacklist',
        siteRules: [{ pattern: longRule, label: longLabel, enabled: true }],
        siteAllowExceptions: [],
      },
      'chrome-extension://test-id/blocked.html',
    );
    const redirectRule = rules.find((rule) => rule.action.type === 'redirect');
    expect(redirectRule).toBeTruthy();
    const redirectUrl = new URL(redirectRule.action.redirect.url);
    expect(Array.from(redirectUrl.searchParams.get('label') || '').length).toBe(64);
    expect(Array.from(redirectUrl.searchParams.get('rule') || '').length).toBe(64);
  });

  it('显式默认端口 :443 与 :80 使用端口精确 regexFilter，避免 DNR 与 JS 匹配口径分叉，同时拦截末尾根点 FQDN 与非法 IP 字面量', () => {
    // 1. 非法 IPv4 八位组、超长/残缺纯数字主机名与非法 IPv6 拒绝，合法 IPv6 规范化
    expect(buildUrlFilter('999.999.999.999')).toBeNull();
    expect(buildUrlFilter('01.02.03.04')).toBeNull();
    expect(buildUrlFilter('127.0.0.1000')).toBeNull();
    expect(buildUrlFilter('192.168.1.9999')).toBeNull();
    expect(buildUrlFilter('1.2')).toBeNull();
    expect(buildUrlFilter('1.2.3.4.5')).toBeNull();
    expect(buildUrlFilter('[not-ipv6]')).toBeNull();
    expect(buildUrlFilter('[2001:0db8::1]:8443/app')).toBe('||[2001:db8::1]:8443/app^');

    // 2. 末尾根点 FQDN（https://bilibili.com./）不可绕过黑名单与本机豁免
    const fqdnState = {
      enforcing: true,
      mode: 'work-focus',
      siteListMode: 'blacklist',
      siteRules: [{ pattern: 'bilibili.com', label: 'B 站', enabled: true }],
      siteAllowExceptions: [{ pattern: 'bilibili.com/video/BV1study', enabled: true }],
    };
    expect(evaluateUrlAgainstLockState('https://bilibili.com./', fqdnState).blocked).toBe(true);
    expect(evaluateUrlAgainstLockState('https://www.bilibili.com./video/BV1study?p=1', fqdnState).blocked).toBe(false);
    expect(
      evaluateUrlAgainstLockState('http://localhost.:5173/', {
        ...fqdnState,
        siteListMode: 'whitelist',
        siteRules: [{ pattern: 'docs.python.org', enabled: true }],
        siteAllowExceptions: [],
      }).blocked,
    ).toBe(false);

    // 3. :443 与 :80 生成纯 ASCII RE2 regexFilter，精确限定端口，不误拦也不误放行其他端口
    const rules = buildSessionRules(
      {
        enforcing: true,
        mode: 'work-focus',
        siteListMode: 'blacklist',
        siteRules: [
          { pattern: 'example.com:443/study', label: 'HTTPS学习', enabled: true },
          { pattern: 'http://intranet.example.com:80/feed', label: 'HTTP信息流', enabled: true },
        ],
        siteAllowExceptions: [
          { pattern: 'example.com:443/study/allow', enabled: true },
        ],
      },
      BLOCKED_URL,
    );

    const block443 = rules.find((r) => r.priority === 10 && r.condition.regexFilter?.includes(':443'));
    const block80 = rules.find((r) => r.priority === 10 && r.condition.regexFilter?.includes(':80'));
    const allow443 = rules.find((r) => r.priority === 50 && r.condition.regexFilter?.includes(':443'));

    expect(block443).toBeTruthy();
    expect(block80).toBeTruthy();
    expect(allow443).toBeTruthy();
    expect(ASCII_ONLY_RE.test(block443.condition.regexFilter)).toBe(true);
    expect(ASCII_ONLY_RE.test(block80.condition.regexFilter)).toBe(true);
    expect(ASCII_ONLY_RE.test(allow443.condition.regexFilter)).toBe(true);
    expect(block443.condition.urlFilter).toBeUndefined();
    expect(block80.condition.urlFilter).toBeUndefined();

    const re443 = new RegExp(block443.condition.regexFilter);
    expect(re443.test('https://example.com/study')).toBe(true);
    expect(re443.test('https://www.example.com/study/ch1')).toBe(true);
    expect(re443.test('https://example.com:443/study')).toBe(true);
    expect(re443.test('https://example.com./study')).toBe(true);
    expect(re443.test('https://www.example.com.:443/study')).toBe(true);
    expect(re443.test('https://example.com../study')).toBe(false);
    expect(re443.test('https://example.com.evil.com/study')).toBe(false);
    expect(re443.test('http://example.com/study')).toBe(false);
    expect(re443.test('https://example.com:8080/study')).toBe(false);
    expect(re443.test('http://example.com:8080/study')).toBe(false);
    expect(re443.test('https://example.com/study-games')).toBe(false);

    const re80 = new RegExp(block80.condition.regexFilter);
    expect(re80.test('http://intranet.example.com/feed')).toBe(true);
    expect(re80.test('http://sub.intranet.example.com/feed/1')).toBe(true);
    expect(re80.test('http://intranet.example.com:80/feed')).toBe(true);
    expect(re80.test('http://intranet.example.com./feed')).toBe(true);
    expect(re80.test('https://intranet.example.com/feed')).toBe(false);
    expect(re80.test('http://intranet.example.com:8080/feed')).toBe(false);

    const reAllow443 = new RegExp(allow443.condition.regexFilter);
    expect(reAllow443.test('https://example.com/study/allow')).toBe(true);
    expect(reAllow443.test('http://example.com:8080/study/allow')).toBe(false);
  });

  it('强制去重并遵守 DNR 会话规则与正则规则上限；白名单超限时安全省略兜底拦截防止误锁白名单站点', () => {
    // 1. 黑名单模式：去重重复站点、优先保留学习例外，且绝不超出 maxSessionRules / maxRegexRules
    const blacklistRules = buildSessionRules(
      {
        enforcing: true,
        mode: 'work-focus',
        focusMode: 'stopwatch',
        focusStatus: 'running',
        siteListMode: 'blacklist',
        siteAllowExceptions: [
          { pattern: 'bilibili.com/video/BV1a', enabled: true },
          { pattern: 'https://www.bilibili.com/video/BV1a/', enabled: true },
        ],
        siteRules: [
          { pattern: 'example1.com:443', enabled: true },
          { pattern: 'example2.com:443', enabled: true },
          { pattern: 'example3.com:443', enabled: true },
          { pattern: 'bilibili.com', enabled: true },
          { pattern: 'https://www.bilibili.com/', enabled: true },
          { pattern: 'weibo.com', enabled: true },
        ],
      },
      BLOCKED_URL,
      { maxSessionRules: 7, maxRegexRules: 2 },
    );
    expect(blacklistRules.length).toBeLessThanOrEqual(7);
    const regexCount = blacklistRules.filter((r) => Boolean(r.condition.regexFilter)).length;
    expect(regexCount).toBeLessThanOrEqual(2);
    expect(blacklistRules.filter((r) => r.priority === 50)).toHaveLength(1);
    const biliRedirects = blacklistRules.filter((r) => r.condition.urlFilter === '||bilibili.com^');
    expect(biliRedirects).toHaveLength(1);
    const redirectUrl = new URL(biliRedirects[0].action.redirect.url);
    expect(redirectUrl.searchParams.get('focusMode')).toBe('stopwatch');
    expect(redirectUrl.searchParams.get('focusStatus')).toBe('running');

    // 2. 白名单模式：若因超限截断了放行规则，则绝不下发 |http 兜底拦截避免误锁白名单站点
    const truncatedWhitelist = buildSessionRules(
      {
        enforcing: true,
        mode: 'work-focus',
        siteListMode: 'whitelist',
        siteRules: [
          { pattern: 'site1.example.com', enabled: true },
          { pattern: 'site2.example.com', enabled: true },
          { pattern: 'site3.example.com', enabled: true },
        ],
      },
      BLOCKED_URL,
      { maxSessionRules: 5, maxRegexRules: 10 },
    );
    expect(truncatedWhitelist.length).toBeLessThanOrEqual(5);
    expect(truncatedWhitelist.some((r) => r.condition.urlFilter === '|http')).toBe(false);
  });

  it('G3-06: 折叠连续斜杠并拦截编码路径穿越或编码斜杠绕过学习例外', () => {
    const state = {
      enforcing: true,
      mode: 'work-focus',
      siteListMode: 'blacklist',
      siteRules: [
        { pattern: 'bilibili.com/video/BV1xx', label: '娱乐视频', enabled: true },
        { pattern: 'youtube.com/watch?v=BadVid', label: '娱乐YouTube', enabled: true },
        { pattern: 'bilibili.com', label: 'B 站', enabled: true },
      ],
      siteAllowExceptions: [
        { pattern: 'bilibili.com/video/BV1study', enabled: true },
      ],
    };

    expect(evaluateUrlAgainstLockState('https://bilibili.com//video/BV1xx', state).blocked).toBe(true);
    expect(evaluateUrlAgainstLockState('https://youtube.com//watch?v=BadVid', state).blocked).toBe(true);
    expect(evaluateUrlAgainstLockState('https://bilibili.com/video/BV1study/%2e%2e/BV1game', state).blocked).toBe(true);
    expect(evaluateUrlAgainstLockState('https://bilibili.com/video/BV1study/..%2FBV1game', state).blocked).toBe(true);
    expect(evaluateUrlAgainstLockState('https://bilibili.com/video/BV1study%5C..%5CBV1game', state).blocked).toBe(true);
    expect(evaluateUrlAgainstLockState('https://bilibili.com/video/BV1study/%252e%252e/BV1game', state).blocked).toBe(true);
    expect(evaluateUrlAgainstLockState('https://bilibili.com/video/BV1study/part1', state).blocked).toBe(false);
  });
});
