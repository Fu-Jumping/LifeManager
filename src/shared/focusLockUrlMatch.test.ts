import { describe, expect, it } from 'vitest';
import { evaluateFocusLockUrl } from './focusLockUrlMatch';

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
    expect(evaluateFocusLockUrl('https://docs.python.org/3/', settings).blocked).toBe(false);
  });

  it('supports whitelist mode with empty whitelist safeguard and always allows localhost / browser internal URLs', () => {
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
    expect(evaluateFocusLockUrl('chrome://extensions/', activeWhitelist).blocked).toBe(false);
  });
});
