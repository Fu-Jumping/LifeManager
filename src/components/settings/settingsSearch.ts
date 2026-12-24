import type { FigmaIconName } from '../design-system';

export const USER_OPTIONS_SECTION_KEYS = [
  'profile',
  'display',
  'schedule',
  'focus',
  'ai',
  'data',
  'about',
] as const;

export type UserOptionsSectionKey = typeof USER_OPTIONS_SECTION_KEYS[number];

export interface UserOptionsNavItemMeta {
  key: UserOptionsSectionKey;
  label: string;
  icon: FigmaIconName;
  keywords: string;
}

export const USER_OPTIONS_NAV_GROUPS: ReadonlyArray<ReadonlyArray<UserOptionsNavItemMeta>> = [
  [
    {
      key: 'profile',
      label: '通用',
      icon: 'tweaks',
      keywords: '通用 基础设置 个人资料 头像 昵称 签名 问候语 语气 称呼 深夜 专注鼓励 关闭 窗口 托盘 退出 开屏 动画 提示音 音量 试听',
    },
    {
      key: 'display',
      label: '外观',
      icon: 'palette',
      keywords: '外观 显示设置 深色 浅色 暖炭 昼夜自动 跟随系统 主题色 强调色 晨雾 朝阳 晴空 翠叶 暮光 沃土 流转 缩放 比例 每日总结 板块',
    },
    {
      key: 'schedule',
      label: '时间与日程',
      icon: 'calendar',
      keywords: '时间 日程 周历 显示范围 每周起始日 周一 周日 新的一天 换日 凌晨 熬夜 时间制 24小时 12小时 日期格式 日期顺序 分隔符',
    },
    {
      key: 'focus',
      label: '专注与提醒',
      icon: 'clock-circle',
      keywords: '专注 提醒 默认时长 番茄钟 循环 轮数 组数 间隔休息 长休息 手动补录 每日总结提醒 久坐提醒 每周复盘 周复盘 周日',
    },
  ],
  [
    {
      key: 'ai',
      label: 'AI 助手',
      icon: 'sparkle',
      keywords: 'AI 助手 模型 服务商 提供商 Base URL 接口地址 DeepSeek OpenAI Gemini Qwen Kimi 硅基流动 智谱 中转 API Key 密钥 测试连接 流式输出 健康记录 回复篇幅 联网搜索 Tavily 外部桌面 协同 MCP Antigravity Claude Codex WorkBuddy Z Code',
    },
  ],
  [
    {
      key: 'data',
      label: '数据与备份',
      icon: 'database',
      keywords: '数据 备份 概览 导出目录 导出 zip JSON 导入 恢复 危险区域 清除 删除 重置',
    },
    {
      key: 'about',
      label: '关于',
      icon: 'info',
      keywords: '关于 版本 LifeManager 版权 理念 快捷键 Ctrl Esc 键盘',
    },
  ],
];

export const isUserOptionsSectionKey = (tab: string): tab is UserOptionsSectionKey =>
  USER_OPTIONS_SECTION_KEYS.includes(tab as UserOptionsSectionKey);

export const normalizeUserOptionsTab = (tab?: string): UserOptionsSectionKey => {
  if (tab === 'general') {
    return 'profile';
  }
  if (tab === 'notifications') {
    return 'focus';
  }
  if (
    tab === 'companion'
    || tab === 'appearance'
    || tab === 'daily-summary'
    || tab === 'sync'
  ) {
    return 'display';
  }
  return tab && isUserOptionsSectionKey(tab) ? tab : 'profile';
};

export interface SettingsSearchItemSpec {
  id: string;
  section: UserOptionsSectionKey;
  group: string;
  keywords: string;
}

export const SETTINGS_SEARCH_ITEMS: readonly SettingsSearchItemSpec[] = [
  // 通用
  { id: 'profile-info', section: 'profile', group: 'profile-card', keywords: '个人资料 头像 昵称 个性签名 签名 名字 称呼' },
  { id: 'greeting-tone', section: 'profile', group: 'greeting-card', keywords: '问候语 首页 语气 风格 温柔 克制 轻松 称呼' },
  { id: 'greeting-name-usage', section: 'profile', group: 'greeting-card', keywords: '问候语 称呼 频率 经常 自然 尽量少 名字' },
  { id: 'greeting-custom-name', section: 'profile', group: 'greeting-card', keywords: '自定义称呼 昵称 名字 别称 小满 问候语' },
  { id: 'greeting-late-night', section: 'profile', group: 'greeting-card', keywords: '深夜 关怀 休息 晚安 22点 问候语' },
  { id: 'greeting-focus-care', section: 'profile', group: 'greeting-card', keywords: '专注 鼓励 问候语 45分钟' },
  { id: 'app-close-action', section: 'profile', group: 'behavior-card', keywords: '关闭 主窗口 窗口 退出 托盘 最小化 后台 询问' },
  { id: 'app-splash', section: 'profile', group: 'behavior-card', keywords: '开屏 动画 启动 欢迎页' },
  { id: 'app-button-sfx', section: 'profile', group: 'behavior-card', keywords: '按钮 点击 提示音 音效 声音' },
  { id: 'app-focus-sfx', section: 'profile', group: 'behavior-card', keywords: '专注 计时 提示音 音效 结束 铃声' },
  { id: 'app-sound-volume', section: 'profile', group: 'behavior-card', keywords: '音量 声音 大小 试听 静音 提示音' },

  // 外观
  { id: 'mode-light', section: 'display', group: 'appearance-mode', keywords: '外观 模式 浅色纸面 明亮 白天' },
  { id: 'mode-dark', section: 'display', group: 'appearance-mode', keywords: '外观 模式 深色暖炭 夜间 暗色 黑夜 深色' },
  { id: 'mode-schedule', section: 'display', group: 'appearance-mode', keywords: '外观 模式 昼夜自动 定时 日夜 太阳 月亮 07:00 19:00' },
  { id: 'mode-system', section: 'display', group: 'appearance-mode', keywords: '外观 模式 跟随系统 自动 操作系统' },
  { id: 'theme-time-auto', section: 'display', group: 'theme-accent', keywords: '主题色 强调色 随一天时间流转 自动切换 流转 颜色' },
  { id: 'theme-daylight-rail', section: 'display', group: 'theme-accent', keywords: '主题色 强调色 晨雾 朝阳 晴空 翠叶 暮光 沃土 色卡 颜色 天色' },
  { id: 'ui-zoom', section: 'display', group: 'ui-zoom', keywords: '界面缩放 缩放 大小 比例 字体放大 90 100 110 120 ctrl' },
  { id: 'sum-sleep', section: 'display', group: 'daily-summary', keywords: '每日总结 板块 昨日睡眠 睡眠 显示 隐藏' },
  { id: 'sum-focus', section: 'display', group: 'daily-summary', keywords: '每日总结 板块 今日专注 专注 显示 隐藏' },
  { id: 'sum-diet', section: 'display', group: 'daily-summary', keywords: '每日总结 板块 今日饮食 饮食 饮水 显示 隐藏' },
  { id: 'sum-journal', section: 'display', group: 'daily-summary', keywords: '每日总结 板块 今日记录 日记 显示 隐藏' },
  { id: 'sum-tasks', section: 'display', group: 'daily-summary', keywords: '每日总结 板块 待办清单 任务 显示 隐藏' },
  { id: 'sum-progress', section: 'display', group: 'daily-summary', keywords: '每日总结 板块 项目进度 进度 显示 隐藏' },
  { id: 'sum-habits', section: 'display', group: 'daily-summary', keywords: '每日总结 板块 习惯打卡 习惯 显示 隐藏' },
  { id: 'sum-tomorrow', section: 'display', group: 'daily-summary', keywords: '每日总结 板块 明日计划 计划 显示 隐藏' },

  // 时间与日程
  { id: 'schedule-range', section: 'schedule', group: 'schedule-rules', keywords: '周历 显示范围 开始时间 结束时间 课表' },
  { id: 'schedule-week-start', section: 'schedule', group: 'schedule-rules', keywords: '每周起始日 周一 周日 星期 礼拜 周起始' },
  { id: 'schedule-day-start', section: 'schedule', group: 'schedule-rules', keywords: '新的一天 分界点 熬夜 凌晨 换日 昨天 归属 逻辑日期' },
  { id: 'schedule-time-format', section: 'schedule', group: 'date-format', keywords: '时间制 24小时 12小时 上午 下午 AM PM' },
  { id: 'schedule-date-format', section: 'schedule', group: 'date-format', keywords: '日期格式 日期顺序 年月日 月日年 日月年' },
  { id: 'schedule-date-sep', section: 'schedule', group: 'date-format', keywords: '日期分隔符 横杠 斜杠 点 分隔符' },

  // 专注与提醒
  { id: 'focus-duration', section: 'focus', group: 'focus-timer', keywords: '默认专注时长 时长 分钟 25 45 60 90 自定义 番茄' },
  { id: 'focus-manual', section: 'focus', group: 'focus-timer', keywords: '手动补录 补记 专注记录' },
  { id: 'focus-pomodoro', section: 'focus', group: 'focus-pomodoro', keywords: '番茄钟 循环 间隔休息 长休息 轮数 组数 自动下一段 持续循环' },
  { id: 'notify-daily-summary', section: 'focus', group: 'reminders', keywords: '每日总结 提醒 通知 时间 21点 晚上 定时' },
  { id: 'notify-focus-reminder', section: 'focus', group: 'reminders', keywords: '专注 休息 久坐 提醒 间隔 通知 60 90 120 分钟' },
  { id: 'notify-weekly-reflection', section: 'focus', group: 'reminders', keywords: '每周复盘 周复盘 周回顾 复盘 提醒 周五 周六 周日 周一' },

  // AI 助手
  { id: 'ai-provider', section: 'ai', group: 'ai-connection', keywords: 'AI 模型 服务商 提供商 接口地址 Base URL deepseek openai qwen kimi 硅基流动 智谱 azure gemini 中转' },
  { id: 'ai-key', section: 'ai', group: 'ai-connection', keywords: 'API Key 密钥 加密 保存 清除' },
  { id: 'ai-validate', section: 'ai', group: 'ai-connection', keywords: '测试连接 验证 状态 连接失败 正常 连接' },
  { id: 'ai-stream', section: 'ai', group: 'ai-chat', keywords: '流式输出 逐字 显示 回复' },
  { id: 'ai-wellness', section: 'ai', group: 'ai-chat', keywords: '健康记录 写入 权限 睡眠 饮食 饮水' },
  { id: 'ai-reply-length', section: 'ai', group: 'ai-chat', keywords: '回复篇幅 风格 简洁 中等 详尽' },
  { id: 'ai-web-search', section: 'ai', group: 'ai-web-search', keywords: '联网搜索 tavily 搜索 密钥 网页 接口地址' },
  { id: 'ai-external-agent', section: 'ai', group: 'ai-external-agent', keywords: '外部桌面 AI 协同 MCP 配置 Antigravity Claude Code Codex WorkBuddy Z Code 观战 审计 客户端' },

  // 数据与备份
  { id: 'data-overview', section: 'data', group: 'data-overview', keywords: '本机数据 概览 统计 任务 日记 习惯 专注' },
  { id: 'data-export-path', section: 'data', group: 'data-overview', keywords: '导出目录 默认 路径 恢复默认 文件夹' },
  { id: 'data-export', section: 'data', group: 'data-backup', keywords: '导出 备份包 zip JSON 纯数据 备份' },
  { id: 'data-import', section: 'data', group: 'data-backup', keywords: '导入 恢复 备份 还原' },
  { id: 'data-clear', section: 'data', group: 'data-danger', keywords: '危险 清除 清空 删除 所有数据 重置' },

  // 关于
  { id: 'about-info', section: 'about', group: 'about-info', keywords: '关于 版本 LifeManager 版权 理念 应用信息' },
  { id: 'about-shortcuts', section: 'about', group: 'about-shortcuts', keywords: '快捷键 键盘 Ctrl 缩放 Esc 打开设置 搜索' },
];

export const normalizeSearchTokens = (query: string): string[] =>
  query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

export const matchesSettingsQuery = (query: string, keywords: string): boolean => {
  const tokens = normalizeSearchTokens(query);
  if (tokens.length === 0) {
    return true;
  }
  const haystack = keywords.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
};

export interface SettingsSearchMatchState {
  isSearching: boolean;
  query: string;
  matchedItemIds: Set<string>;
  matchedGroups: Set<string>;
  matchedSections: Set<UserOptionsSectionKey>;
  totalMatches: number;
  matchesItem: (itemId: string) => boolean;
  matchesGroup: (groupId: string) => boolean;
  matchesSection: (section: UserOptionsSectionKey) => boolean;
}

export const computeSettingsSearchState = (query: string): SettingsSearchMatchState => {
  const tokens = normalizeSearchTokens(query);
  const isSearching = tokens.length > 0;
  const matchedItemIds = new Set<string>();
  const matchedGroups = new Set<string>();
  const matchedSections = new Set<UserOptionsSectionKey>();

  if (!isSearching) {
    for (const item of SETTINGS_SEARCH_ITEMS) {
      matchedItemIds.add(item.id);
      matchedGroups.add(item.group);
      matchedSections.add(item.section);
    }
    return {
      isSearching: false,
      query,
      matchedItemIds,
      matchedGroups,
      matchedSections,
      totalMatches: SETTINGS_SEARCH_ITEMS.length,
      matchesItem: () => true,
      matchesGroup: () => true,
      matchesSection: () => true,
    };
  }

  for (const item of SETTINGS_SEARCH_ITEMS) {
    if (matchesSettingsQuery(query, item.keywords)) {
      matchedItemIds.add(item.id);
      matchedGroups.add(item.group);
      matchedSections.add(item.section);
    }
  }

  return {
    isSearching: true,
    query,
    matchedItemIds,
    matchedGroups,
    matchedSections,
    totalMatches: matchedItemIds.size,
    matchesItem: (itemId) => matchedItemIds.has(itemId),
    matchesGroup: (groupId) => matchedGroups.has(groupId),
    matchesSection: (section) => matchedSections.has(section),
  };
};
