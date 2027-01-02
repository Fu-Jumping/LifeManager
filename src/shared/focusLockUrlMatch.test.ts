import { describe, expect, it } from 'vitest';
import { doesUrlMatchSiteRule, evaluateFocusLockUrl, parseSitePattern } from './focusLockUrlMatch';

describe('focusLockUrlMatch', () => {
  it('blocks blacklisted domain and subdomains while allowing explicit study subpath exceptions', () => {
    const settings = {
      siteListMode: 'blacklist' as const,
      siteRules: [{ id: 'bili', pattern: 'bilibili.com', enabled: true }],
      siteAllowExceptions: [{ id: 'course', pattern: 'bilibili.com/video/BV1study', enabled: true }],
    };

    expect(evaluateFocusLockUrl('https://www.bilibili.com/', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://live.bilibili.com/123', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://www.bilibili.com/video/BV1study?p=2', settings).blocked).toBe(false);
    expect(evaluateFocusLockUrl('https://www.bilibili.com/video/BV1study/part2', settings).blocked).toBe(false);
    // 大小写敏感与路径段边界：不同 BV 号或前缀拼接不得误放
    expect(evaluateFocusLockUrl('https://www.bilibili.com/video/bv1study', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://www.bilibili.com/video/BV1studyEXTRA', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://docs.python.org/3/', settings).blocked).toBe(false);
  });

  it('supports whitelist mode with empty whitelist safeguard and always allows loopback / browser internal URLs without spoof bypass', () => {
    const emptyWhitelist = {
      siteListMode: 'whitelist' as const,
      siteRules: [],
      siteAllowExceptions: [],
    };
    expect(evaluateFocusLockUrl('https://bilibili.com/', emptyWhitelist).blocked).toBe(false);

    const activeWhitelist = {
      siteListMode: 'whitelist' as const,
      siteRules: [{ id: 'mdn', pattern: 'developer.mozilla.org', enabled: true }],
      siteAllowExceptions: [],
    };

    expect(evaluateFocusLockUrl('https://developer.mozilla.org/zh-CN/docs/Web', activeWhitelist).blocked).toBe(false);
    expect(evaluateFocusLockUrl('https://www.weibo.com/', activeWhitelist).blocked).toBe(true);
    expect(evaluateFocusLockUrl('http://127.0.0.1:4190/index.html', activeWhitelist).blocked).toBe(false);
    expect(evaluateFocusLockUrl('http://localhost:5173/home', activeWhitelist).blocked).toBe(false);
    expect(evaluateFocusLockUrl('http://[::1]:5173/home', activeWhitelist).blocked).toBe(false);
    expect(evaluateFocusLockUrl('chrome://extensions/', activeWhitelist).blocked).toBe(false);

    // 防止 localhost.evil.com / 127.0.0.1.nip.io 伪装绕过白名单
    expect(evaluateFocusLockUrl('https://localhost.evil.com/', activeWhitelist).blocked).toBe(true);
    expect(evaluateFocusLockUrl('http://127.0.0.1.nip.io/', activeWhitelist).blocked).toBe(true);
  });

  it('handles non-ASCII Chinese paths, percent-encoding case, and Chinese IDN domains consistently', () => {
    const settings = {
      siteListMode: 'blacklist' as const,
      siteRules: [
        { id: 'wiki', pattern: 'zh.wikipedia.org', enabled: true },
        { id: 'idn', pattern: '例子.测试/娱乐', enabled: true },
      ],
      siteAllowExceptions: [
        { id: 'math', pattern: 'zh.wikipedia.org/wiki/高等数学', enabled: true },
      ],
    };

    // 原始中文、标准大写百分号编码、小写百分号编码与子路径均精确命中学习例外
    expect(evaluateFocusLockUrl('https://zh.wikipedia.org/wiki/高等数学', settings).blocked).toBe(false);
    expect(
      evaluateFocusLockUrl('https://zh.wikipedia.org/wiki/%E9%AB%98%E7%AD%89%E6%95%B0%E5%AD%A6', settings).blocked,
    ).toBe(false);
    expect(
      evaluateFocusLockUrl('https://zh.wikipedia.org/wiki/%e9%ab%98%e7%ad%89%e6%95%b0%e5%ad%a6?oldid=1', settings).blocked,
    ).toBe(false);
    expect(
      evaluateFocusLockUrl('https://zh.wikipedia.org/wiki/%E9%AB%98%E7%AD%89%E6%95%B0%E5%AD%A6/习题', settings).blocked,
    ).toBe(false);

    // 非路径段边界（“高等数学上”）与其他百科条目不得误放
    expect(
      evaluateFocusLockUrl('https://zh.wikipedia.org/wiki/%E9%AB%98%E7%AD%89%E6%95%B0%E5%AD%A6%E4%B8%8A', settings).blocked,
    ).toBe(true);
    expect(evaluateFocusLockUrl('https://zh.wikipedia.org/wiki/电子游戏', settings).blocked).toBe(true);

    // 中文域名 Punycode 规范化一致
    expect(evaluateFocusLockUrl('https://例子.测试/娱乐/视频', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://xn--fsqu00a.xn--0zwm56d/%E5%A8%B1%E4%B9%90', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://例子.测试/学习', settings).blocked).toBe(false);
  });

  it('enforces exact query parameter matching (e.g. YouTube ?v=...) and path segment boundaries', () => {
    const ytSettings = {
      siteListMode: 'blacklist' as const,
      siteRules: [{ id: 'yt', pattern: 'youtube.com', enabled: true }],
      siteAllowExceptions: [
        { id: 'lecture', pattern: 'https://www.youtube.com/watch?v=AbCdEf', enabled: true },
      ],
    };

    expect(evaluateFocusLockUrl('https://www.youtube.com/watch?v=AbCdEf', ytSettings).blocked).toBe(false);
    expect(evaluateFocusLockUrl('https://www.youtube.com/watch?v=AbCdEf&t=120s', ytSettings).blocked).toBe(false);
    expect(evaluateFocusLockUrl('https://www.youtube.com/watch?list=PL123&v=AbCdEf', ytSettings).blocked).toBe(false);

    // 其他视频、大小写不符、无参数、重复键走私、子路径篡改全部拦截
    expect(evaluateFocusLockUrl('https://www.youtube.com/watch?v=OtherVid', ytSettings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://www.youtube.com/watch?v=abcdef', ytSettings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://www.youtube.com/watch?v=AbCdEf99', ytSettings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://www.youtube.com/watch?v=OtherVid&v=AbCdEf', ytSettings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://www.youtube.com/watch', ytSettings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://www.youtube.com/watch/extra?v=AbCdEf', ytSettings).blocked).toBe(true);

    // 路径段边界：example.com/study 不得误放 example.com/study-games
    const pathSettings = {
      siteListMode: 'blacklist' as const,
      siteRules: [{ id: 'ex', pattern: 'example.com', enabled: true }],
      siteAllowExceptions: [{ id: 'study', pattern: 'example.com/study', enabled: true }],
    };
    expect(evaluateFocusLockUrl('https://example.com/study', pathSettings).blocked).toBe(false);
    expect(evaluateFocusLockUrl('https://example.com/study/', pathSettings).blocked).toBe(false);
    expect(evaluateFocusLockUrl('https://example.com/study/unit-1', pathSettings).blocked).toBe(false);
    expect(evaluateFocusLockUrl('https://example.com/study?tab=notes', pathSettings).blocked).toBe(false);
    expect(evaluateFocusLockUrl('https://example.com/study-games', pathSettings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://example.com/study2', pathSettings).blocked).toBe(true);

    // 中文查询参数匹配
    expect(
      doesUrlMatchSiteRule('https://www.zhihu.com/search?q=%E9%AB%98%E7%AD%89%E6%95%B0%E5%AD%A6&type=content', 'zhihu.com/search?q=高等数学'),
    ).toBe(true);
    expect(
      doesUrlMatchSiteRule('https://www.zhihu.com/search?q=%E6%B8%B8%E6%88%8F', 'zhihu.com/search?q=高等数学'),
    ).toBe(false);
  });

  it('supports explicit port rules and rejects illegal DNR patterns safely', () => {
    expect(doesUrlMatchSiteRule('https://example.com:8443/app', 'example.com:8443')).toBe(true);
    expect(doesUrlMatchSiteRule('https://example.com/app', 'example.com:8443')).toBe(false);

    // Explicit :443 port must remain pinned to port 443 instead of matching HTTP or arbitrary ports
    expect(parseSitePattern('example.com:443')).toMatchObject({ host: 'example.com', port: '443' });
    expect(doesUrlMatchSiteRule('https://example.com/app', 'example.com:443')).toBe(true);
    expect(doesUrlMatchSiteRule('http://example.com/app', 'example.com:443')).toBe(false);
    expect(doesUrlMatchSiteRule('http://example.com:8080/app', 'example.com:443')).toBe(false);
    expect(parseSitePattern('example.com:0')).toBeNull();
    expect(parseSitePattern('example.com:99999')).toBeNull();

    expect(parseSitePattern('evil.com|other.com')).toBeNull();
    expect(parseSitePattern('evil.com/*')).toBeNull();
    expect(parseSitePattern('evil.com^test')).toBeNull();
    expect(parseSitePattern('user:pass@evil.com')).toBeNull();
    expect(parseSitePattern('   ')).toBeNull();

    // LM-011: preserve www.com and reject bare TLDs
    expect(parseSitePattern('www.com')).toMatchObject({ host: 'www.com', port: '', pathPrefix: '', query: '' });
    expect(parseSitePattern('https://www.com:8080/a')).toMatchObject({ host: 'www.com', port: '8080', pathPrefix: '/a' });
    expect(parseSitePattern('com')).toBeNull();
    expect(parseSitePattern('cn')).toBeNull();
    expect(parseSitePattern('a..b')).toBeNull();
    expect(doesUrlMatchSiteRule('https://www.com:8080/a/b', 'www.com:8080/a')).toBe(true);
    expect(doesUrlMatchSiteRule('https://anything.com/', 'com')).toBe(false);

    // Trailing-dot FQDN must not bypass blacklist / whitelist / loopback matching
    const fqdnSettings = {
      siteListMode: 'blacklist' as const,
      siteRules: [{ id: 'bili', pattern: 'bilibili.com', enabled: true }],
      siteAllowExceptions: [{ id: 'course', pattern: 'bilibili.com/video/BV1study', enabled: true }],
    };
    expect(evaluateFocusLockUrl('https://bilibili.com./', fqdnSettings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://www.bilibili.com./video/BV1game', fqdnSettings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://www.bilibili.com./video/BV1study?p=1', fqdnSettings).blocked).toBe(false);
    expect(
      evaluateFocusLockUrl('http://localhost.:5173/', {
        siteListMode: 'whitelist',
        siteRules: [{ id: 'mdn', pattern: 'developer.mozilla.org', enabled: true }],
        siteAllowExceptions: [],
      }).blocked,
    ).toBe(false);
    expect(
      evaluateFocusLockUrl('https://localhost.evil.com./', {
        siteListMode: 'whitelist',
        siteRules: [{ id: 'mdn', pattern: 'developer.mozilla.org', enabled: true }],
        siteAllowExceptions: [],
      }).blocked,
    ).toBe(true);
  });

  it('G3-06: collapses repeated slashes and blocks encoded traversal / slash bypasses on allow exceptions', () => {
    const settings = {
      siteListMode: 'blacklist' as const,
      siteRules: [
        { id: 'bili-video', pattern: 'bilibili.com/video/BV1xx', enabled: true },
        { id: 'yt-watch', pattern: 'youtube.com/watch?v=BadVid', enabled: true },
        { id: 'bili', pattern: 'bilibili.com', enabled: true },
      ],
      siteAllowExceptions: [
        { id: 'course', pattern: 'bilibili.com/video/BV1study', enabled: true },
      ],
    };

    expect(evaluateFocusLockUrl('https://bilibili.com//video/BV1xx', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://youtube.com//watch?v=BadVid', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://bilibili.com/video/BV1study/%2e%2e/BV1game', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://bilibili.com/video/BV1study/..%2FBV1game', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://bilibili.com/video/BV1study%5C..%5CBV1game', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://bilibili.com/video/BV1study/%252e%252e/BV1game', settings).blocked).toBe(true);
    expect(evaluateFocusLockUrl('https://bilibili.com/video/BV1study/part1', settings).blocked).toBe(false);
  });
});
