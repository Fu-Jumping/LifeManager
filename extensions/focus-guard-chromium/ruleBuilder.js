/**
 * 纯函数：把 LifeManager 主程序返回的专注锁定规则转换为 Chrome MV3 declarativeNetRequest 会话规则。
 * 优先级设计：
 * - 100: 本地回环地址（127.0.0.1 / localhost）永远放行
 * - 50:  学习例外放行路径（高于黑名单与白名单拦截）
 * - 20:  白名单模式下的允许网站
 * - 10:  黑名单模式下的拦截网站
 * - 1:   白名单模式下的全站兜底拦截
 */

export const normalizePattern = (raw) => {
  if (typeof raw !== 'string') return '';
  let value = raw.trim().toLowerCase();
  if (!value) return '';
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  value = value.replace(/^www\./, '');
  value = value.replace(/#.*$/, '');
  value = value.replace(/\?.*$/, '');
  value = value.replace(/\/+$/, '');
  return value;
};

export const buildUrlFilter = (rawPattern) => {
  const normalized = normalizePattern(rawPattern);
  if (!normalized) return null;
  if (normalized.includes('/')) {
    return `||${normalized}`;
  }
  return `||${normalized}^`;
};

const createRedirectUrl = (blockedPageUrl, params) => {
  const url = new URL(blockedPageUrl);
  for (const [key, value] of Object.entries(params)) {
    if (value) {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
};

export const buildSessionRules = (state, blockedPageUrl) => {
  if (!state || !state.enforcing || state.mode === 'off') {
    return [];
  }

  const listMode = state.siteListMode === 'whitelist' ? 'whitelist' : 'blacklist';
  const enabledRules = Array.isArray(state.siteRules)
    ? state.siteRules.filter((item) => item && item.enabled !== false && normalizePattern(item.pattern))
    : [];
  const enabledExceptions = Array.isArray(state.siteAllowExceptions)
    ? state.siteAllowExceptions.filter((item) => item && item.enabled !== false && normalizePattern(item.pattern))
    : [];

  // 安全防线：名单为空时不生效，避免白名单空表导致全网断网
  if (enabledRules.length === 0) {
    return [];
  }

  const rules = [];
  let nextId = 1;
  const focusLabel = typeof state.focusLabel === 'string' && state.focusLabel.trim()
    ? state.focusLabel.trim()
    : '专注进行中';

  // 1. 本地开发服务与主软件桥接地址永久放行
  for (const localFilter of ['||127.0.0.1', '||localhost']) {
    rules.push({
      id: nextId++,
      priority: 100,
      action: { type: 'allow' },
      condition: {
        urlFilter: localFilter,
        resourceTypes: ['main_frame'],
      },
    });
  }

  // 2. 学习例外路径（最高业务优先级，允许在拦截整站的同时放行指定课程/文档页）
  for (const exception of enabledExceptions) {
    const urlFilter = buildUrlFilter(exception.pattern);
    if (!urlFilter) continue;
    rules.push({
      id: nextId++,
      priority: 50,
      action: { type: 'allow' },
      condition: {
        urlFilter,
        resourceTypes: ['main_frame'],
      },
    });
  }

  if (listMode === 'blacklist') {
    for (const rule of enabledRules) {
      const normalized = normalizePattern(rule.pattern);
      const urlFilter = buildUrlFilter(normalized);
      if (!urlFilter) continue;
      rules.push({
        id: nextId++,
        priority: 10,
        action: {
          type: 'redirect',
          redirect: {
            url: createRedirectUrl(blockedPageUrl, {
              mode: 'blacklist',
              rule: rule.label || normalized,
              label: focusLabel,
            }),
          },
        },
        condition: {
          urlFilter,
          resourceTypes: ['main_frame'],
        },
      });
    }
    return rules;
  }

  // 白名单模式：放行名单内站点 + 其余 http/https 主文档页面重定向到专注提示页
  for (const rule of enabledRules) {
    const urlFilter = buildUrlFilter(rule.pattern);
    if (!urlFilter) continue;
    rules.push({
      id: nextId++,
      priority: 20,
      action: { type: 'allow' },
      condition: {
        urlFilter,
        resourceTypes: ['main_frame'],
      },
    });
  }

  rules.push({
    id: nextId++,
    priority: 1,
    action: {
      type: 'redirect',
      redirect: {
        url: createRedirectUrl(blockedPageUrl, {
          mode: 'whitelist',
          label: focusLabel,
        }),
      },
    },
    condition: {
      urlFilter: '|http',
      resourceTypes: ['main_frame'],
    },
  });

  return rules;
};
