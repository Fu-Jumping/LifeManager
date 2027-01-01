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
      keywords: '专注 提醒 默认时长 番茄钟 循环 轮数 组数 间隔休息 长休息 手动补录 专注锁定 锁机 离屏锁屏 工作防分心 黑名单 白名单 紧急解锁 提前解锁 解锁记录 冷静 长按 浏览器插件 每日总结提醒 久坐提醒 每周复盘 周复盘 周日',
    },
  ],
  [
    {
      key: 'ai',
      label: 'AI 助手',
      icon: 'sparkle',
      keywords: 'AI 助手 模型 模型接入 对话体验 权限 服务商 提供商 Base URL 接口地址 DeepSeek OpenAI Gemini Qwen Kimi 硅基流动 智谱 中转 API Key 密钥 测试连接 连接测试 流式输出 逐字显示 健康记录 回复篇幅 联网搜索 Tavily 外部桌面 协同 MCP Antigravity Claude Codex WorkBuddy Z Code',
    },
  ],
  [
    {
      key: 'data',
      label: '数据与备份',
      icon: 'database',
      keywords: '数据 备份 概览 导出目录 导出 zip JSON 导入 恢复 危险区域 清除 删除 重置 手机 同步 Wi-Fi wifi 局域网 扫码 二维码 配对码 已配对 Android iOS',
    },
    {
      key: 'about',
      label: '关于',
      icon: 'info',
      keywords: '关于 版本 检查更新 更新 青竹 Qingzhu qingzhuapp.cn 官网 官方网站 LifeManager 版权 理念 快捷键 Ctrl Cmd Esc Space 键盘 Fu-Jumping GitHub 仓库 源码',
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
  { id: 'profile-info', section: 'profile', group: 'profile-card', keywords: '通用 个人资料 头像 更换头像 昵称 个性签名 签名 名字 称呼' },
  { id: 'greeting-tone', section: 'profile', group: 'greeting-card', keywords: '通用 首页问候语 问候语 首页 语气 语气风格 风格 温柔 克制 轻松 称呼' },
  { id: 'greeting-name-usage', section: 'profile', group: 'greeting-card', keywords: '通用 首页问候语 问候语 称呼频率 称呼 频率 经常 自然 尽量少 名字' },
  { id: 'greeting-custom-name', section: 'profile', group: 'greeting-card', keywords: '通用 首页问候语 使用自定义称呼 自定义称呼 自定义名称 昵称 名字 别称 小满 问候语' },
  { id: 'greeting-late-night', section: 'profile', group: 'greeting-card', keywords: '通用 首页问候语 深夜关怀语 深夜 关怀 休息 晚安 22点 22:00 问候语' },
  { id: 'greeting-focus-care', section: 'profile', group: 'greeting-card', keywords: '通用 首页问候语 专注鼓励语 专注 鼓励 问候语 45分钟' },
  { id: 'app-close-action', section: 'profile', group: 'behavior-card', keywords: '通用 应用行为与声音 关闭主窗口时 关闭 主窗口 窗口 退出 每次询问 隐藏到托盘 直接退出 托盘 最小化 后台 询问' },
  { id: 'app-splash', section: 'profile', group: 'behavior-card', keywords: '通用 应用行为与声音 启动开屏动画 开屏 动画 启动 欢迎页' },
  { id: 'app-button-sfx', section: 'profile', group: 'behavior-card', keywords: '通用 应用行为与声音 按钮点击提示音 按钮 点击 提示音 音效 声音' },
  { id: 'app-focus-sfx', section: 'profile', group: 'behavior-card', keywords: '通用 应用行为与声音 专注计时提示音 专注 计时 提示音 音效 结束 铃声' },
  { id: 'app-sound-volume', section: 'profile', group: 'behavior-card', keywords: '通用 应用行为与声音 提示音音量 音量 声音 大小 试听 静音 提示音' },

  // 外观
  { id: 'mode-light', section: 'display', group: 'appearance-mode', keywords: '外观 外观模式 模式 浅色纸面 明亮 白天' },
  { id: 'mode-dark', section: 'display', group: 'appearance-mode', keywords: '外观 外观模式 模式 深色暖炭 夜间 暗色 黑夜 深色' },
  { id: 'mode-schedule', section: 'display', group: 'appearance-mode', keywords: '外观 外观模式 模式 昼夜自动 定时 日夜 太阳 月亮 07:00 19:00' },
  { id: 'mode-system', section: 'display', group: 'appearance-mode', keywords: '外观 外观模式 模式 跟随系统 自动 操作系统' },
  { id: 'theme-time-auto', section: 'display', group: 'theme-accent', keywords: '外观 主题强调色 主题色 强调色 随一天时间流转 自动切换 流转 颜色' },
  { id: 'theme-daylight-rail', section: 'display', group: 'theme-accent', keywords: '外观 主题强调色 主题色 强调色 晨雾 朝阳 晴空 翠叶 暮光 沃土 色卡 颜色 天色' },
  { id: 'ui-zoom', section: 'display', group: 'ui-zoom', keywords: '外观 界面缩放 显示比例 缩放 大小 比例 字体放大 放大 缩小 恢复默认 50% 50 90 100 110% 110 120 200% 200 ctrl' },
  { id: 'sum-sleep', section: 'display', group: 'daily-summary', keywords: '外观 每日总结显示板块 每日总结 板块 昨日睡眠 睡眠 显示 隐藏' },
  { id: 'sum-focus', section: 'display', group: 'daily-summary', keywords: '外观 每日总结显示板块 每日总结 板块 今日专注 专注 显示 隐藏' },
  { id: 'sum-diet', section: 'display', group: 'daily-summary', keywords: '外观 每日总结显示板块 每日总结 板块 今日饮食 饮食 饮水 显示 隐藏' },
  { id: 'sum-journal', section: 'display', group: 'daily-summary', keywords: '外观 每日总结显示板块 每日总结 板块 今日记录 日记 显示 隐藏' },
  { id: 'sum-tasks', section: 'display', group: 'daily-summary', keywords: '外观 每日总结显示板块 每日总结 板块 待办清单 任务 显示 隐藏' },
  { id: 'sum-progress', section: 'display', group: 'daily-summary', keywords: '外观 每日总结显示板块 每日总结 板块 项目进度 进度 显示 隐藏' },
  { id: 'sum-habits', section: 'display', group: 'daily-summary', keywords: '外观 每日总结显示板块 每日总结 板块 习惯打卡 习惯 显示 隐藏' },
  { id: 'sum-tomorrow', section: 'display', group: 'daily-summary', keywords: '外观 每日总结显示板块 每日总结 板块 明日计划 计划 显示 隐藏' },

  // 时间与日程
  { id: 'schedule-range', section: 'schedule', group: 'schedule-rules', keywords: '时间与日程 日程与换日规则 时间 日程 周历显示范围 周历 显示范围 开始时间 结束时间 课表' },
  { id: 'schedule-week-start', section: 'schedule', group: 'schedule-rules', keywords: '时间与日程 日程与换日规则 每周起始日 周一 周日 星期 礼拜 周起始' },
  { id: 'schedule-day-start', section: 'schedule', group: 'schedule-rules', keywords: '时间与日程 日程与换日规则 新的一天 分界点 熬夜 凌晨 换日 昨天 归属 逻辑日期' },
  { id: 'schedule-time-format', section: 'schedule', group: 'date-format', keywords: '时间与日程 日期与时间格式 时间制 24小时制 12小时制 24小时 12小时 上午 下午 AM PM' },
  { id: 'schedule-date-format', section: 'schedule', group: 'date-format', keywords: '时间与日程 日期与时间格式 日期格式 日期顺序 年月日 中文年月日 月日年 日月年 YYYY-MM-DD MM/DD/YYYY DD.MM.YYYY' },
  { id: 'schedule-date-sep', section: 'schedule', group: 'date-format', keywords: '时间与日程 日期与时间格式 日期分隔符 横杠 斜杠 点 分隔符 - / .' },

  // 专注与提醒
  { id: 'focus-duration', section: 'focus', group: 'focus-timer', keywords: '专注与提醒 专注计时 默认专注时长 自定义时长 时长 分钟 25 45 60 90 自定义 番茄' },
  { id: 'focus-manual', section: 'focus', group: 'focus-timer', keywords: '专注与提醒 专注计时 允许手动补录专注记录 手动补录 补记 专注记录' },
  { id: 'focus-pomodoro', section: 'focus', group: 'focus-pomodoro', keywords: '专注与提醒 番茄钟循环 启用间隔休息与多轮循环 番茄钟 循环 倒计时 单轮 间隔短休息 间隔休息 短休息 组末长休息 长休息 跳过长休 每组专注轮数 轮数 重复组数 组数 自动进入下一段 自动下一段 持续循环' },
  { id: 'notify-daily-summary', section: 'focus', group: 'reminders', keywords: '专注与提醒 定时提醒 每日总结提醒 每日总结 提醒 通知 时间 21点 21:00 晚上 定时' },
  { id: 'notify-focus-reminder', section: 'focus', group: 'reminders', keywords: '专注与提醒 定时提醒 专注久坐提醒 专注 休息 久坐 提醒 提醒间隔 间隔 通知 60 90 120 分钟' },
  { id: 'notify-weekly-reflection', section: 'focus', group: 'reminders', keywords: '专注与提醒 定时提醒 每周复盘提醒 每周复盘 周复盘 周回顾 复盘 提醒 每周五 每周六 每周日 每周一 周五 周六 周日 周一' },

  // AI 助手
  { id: 'ai-provider', section: 'ai', group: 'ai-connection', keywords: 'AI 助手 模型接入 模型连接 模型 服务商 提供商 接口地址 Base URL 深度求索 deepseek openai gemini 通义千问 qwen dashscope kimi moonshot 硅基流动 siliconflow 智谱 zhipu glm azure 中转接口 new-api 自定义兼容接口 拉取列表 可用模型' },
  { id: 'ai-key', section: 'ai', group: 'ai-connection', keywords: 'AI 助手 模型接入 模型连接 接口密钥 API Key 密钥 加密 保存 清除' },
  { id: 'ai-validate', section: 'ai', group: 'ai-connection', keywords: 'AI 助手 模型接入 模型连接 连接测试 测试连接 验证 状态 连接失败 正常 连接' },
  { id: 'ai-stream', section: 'ai', group: 'ai-chat', keywords: 'AI 助手 对话体验与权限 对话体验 对话与记忆 流式输出 逐字显示回复 逐字显示 逐字 显示 回复' },
  { id: 'ai-wellness', section: 'ai', group: 'ai-chat', keywords: 'AI 助手 对话体验与权限 对话体验 对话与记忆 健康记录 写入 权限 睡眠 饮食 饮水' },
  { id: 'ai-auto-low-risk', section: 'ai', group: 'ai-chat', keywords: 'AI 助手 对话体验与权限 对话体验 对话与记忆 自动执行 低风险 修改 权限' },
  { id: 'ai-local-read', section: 'ai', group: 'ai-chat', keywords: 'AI 助手 对话体验与权限 对话体验 对话与记忆 读取 本机记录 数据 权限' },
  { id: 'ai-notes-readonly', section: 'ai', group: 'ai-chat', keywords: 'AI 助手 对话体验与权限 对话体验 对话与记忆 笔记 只读 保护 权限' },
  { id: 'ai-outbound-policy', section: 'ai', group: 'ai-chat', keywords: 'AI 助手 对话体验与权限 对话体验 对话与记忆 联网 外发 策略 隐私 仅本地 仅搜索词 发前确认' },
  { id: 'ai-memory-center', section: 'ai', group: 'ai-chat', keywords: 'AI 助手 对话体验与权限 对话体验 对话与记忆 打开记忆中心 记忆中心 个人画像 记忆 管理' },
  { id: 'ai-reply-length', section: 'ai', group: 'ai-chat', keywords: 'AI 助手 对话体验与权限 对话体验 对话与记忆 回复篇幅 风格 简洁 中等 详尽' },
  { id: 'ai-web-search', section: 'ai', group: 'ai-web-search', keywords: 'AI 助手 联网搜索 tavily 搜索 密钥 网页 接口地址' },
  { id: 'ai-external-agent', section: 'ai', group: 'ai-external-agent', keywords: 'AI 助手 外部桌面 AI 协同 外部桌面 MCP 配置 Antigravity Claude Code Codex WorkBuddy Z Code 观战 审计 客户端' },

  // 数据与备份
  { id: 'data-overview', section: 'data', group: 'data-overview', keywords: '数据与备份 本机数据与导出位置 本机数据概览 本机数据 概览 统计 任务 日记 习惯 专注' },
  { id: 'data-export-path', section: 'data', group: 'data-overview', keywords: '数据与备份 本机数据与导出位置 默认导出目录 导出目录 默认 路径 选择目录 恢复默认 文件夹' },
  { id: 'data-mobile-sync-toggle', section: 'data', group: 'data-mobile-sync', keywords: '数据与备份 手机同 Wi-Fi 同步 手机 同步 Wi-Fi wifi 无线 局域网 扫码 二维码 配对码 地址 已配对 Android iOS 断开设备' },
  { id: 'data-mobile-sync-apikey', section: 'data', group: 'data-mobile-sync', keywords: '数据与备份 手机同 Wi-Fi 同步 wifi 同步桌面 AI 密钥 加密 传输 API Key 密钥 手机' },
  { id: 'data-export', section: 'data', group: 'data-backup', keywords: '数据与备份 备份与恢复 导出本地备份 导出完整备份 导出备份包 导出 zip JSON 纯数据 备份' },
  { id: 'data-import', section: 'data', group: 'data-backup', keywords: '数据与备份 备份与恢复 导入备份恢复 选择备份文件 选择文件 导入 恢复 备份 还原 .zip' },
  { id: 'data-clear', section: 'data', group: 'data-danger', keywords: '数据与备份 危险区域 清除所有本地数据 清除所有数据 危险 清除 清空 删除 所有数据 重置' },

  // 专注锁定
  { id: 'focus-lock-mode', section: 'focus', group: 'focus-lock', keywords: '专注 专注锁定 锁机 默认锁定模式 离屏锁屏 工作防分心 锁定' },
  { id: 'focus-lock-unlock', section: 'focus', group: 'focus-lock', keywords: '专注 专注锁定 紧急解锁 提前解锁 解锁记录 最近提前解锁记录 冷静 倒计时 放弃原因 长按 5秒 60秒 反悔期 安全阀' },
  { id: 'focus-lock-break', section: 'focus', group: 'focus-lock', keywords: '专注 专注锁定 番茄钟 休息 暂时解锁 短休 长休' },
  { id: 'focus-lock-apps', section: 'focus', group: 'focus-lock', keywords: '专注 专注锁定 桌面软件 拦截 黑名单 白名单 微信 QQ Steam 最小化 遮罩' },
  { id: 'focus-lock-sites', section: 'focus', group: 'focus-lock', keywords: '专注 专注锁定 网站 拦截 黑名单 白名单 B站 微博 小红书 抖音 知乎 学习例外 路径' },
  { id: 'focus-lock-extension', section: 'focus', group: 'focus-lock', keywords: '专注 专注锁定 浏览器 小插件 伴侣插件 Chrome Edge 配对码 导出 无痕' },

  // 关于
  { id: 'about-info', section: 'about', group: 'about-info', keywords: '关于 应用信息 版本 检查更新 更新 青竹 Qingzhu qingzhuapp.cn 官网 官方网站 LifeManager 版权 理念 应用信息 Fu-Jumping GitHub 仓库 源码' },
  { id: 'about-shortcuts', section: 'about', group: 'about-shortcuts', keywords: '关于 常用快捷键 查看全部常用快捷键 打开设置中心 搜索设置项 放大 缩小 恢复默认缩放 搜索笔记 日记 搜索历史对话 历史对话 新建对话 开始 暂停专注 关闭当前弹窗 快捷键 键盘 Ctrl Cmd Shift Space 缩放 Esc 打开设置 搜索 110% / 逗号 , + - 0 F K N' },
  { id: 'about-reset-defaults', section: 'about', group: 'about-reset', keywords: '关于 偏好重置 恢复默认 恢复默认设置 重置偏好 默认设置' },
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
