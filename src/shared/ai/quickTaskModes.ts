import { resolveLogicalDate } from '../../utils/logicalDate';

export type AIQuickTaskModeId =
  | 'weekly-reflection'
  | 'academic-coaching'
  | 'quick-capture'
  | 'local-recall'
  | 'energy-planning'
  | 'daily-checkin'
  | 'notes-curator'
  | 'long-text-capture';

export type AIQuickTaskModeIcon =
  | 'moon'
  | 'book'
  | 'pen-line'
  | 'history'
  | 'calendar'
  | 'sun'
  | 'file-text'
  | 'clipboard';

export interface AIQuickTaskModeDefinition {
  id: AIQuickTaskModeId;
  label: string;
  description: string;
  icon: AIQuickTaskModeIcon;
  skillName: string;
  placement: 'welcome' | 'slash';
  placeholder: string;
  allowEmptySend: boolean;
  defaultPrompt?: string;
  keywords: readonly string[];
}

export interface AIQuickTaskModeSnapshot {
  id: AIQuickTaskModeId;
  label: string;
  skillName: string;
}

/**
 * AI 助手快捷模式单一真源（模块级常量，引用恒定以保持 ComposerBar memo 命中）。
 * - 前 4 项为欢迎页与 `+` 菜单高频核心模式；
 * - 全部 8 项在 `/` 快捷指令菜单开放。
 */
export const AI_QUICK_TASK_MODES: readonly AIQuickTaskModeDefinition[] = [
  {
    id: 'weekly-reflection',
    label: '本周复盘',
    description: '汇总近 7 天记录生成温和复盘',
    icon: 'moon',
    skillName: 'reflection-and-insights',
    placement: 'welcome',
    placeholder: '直接回车开始近 7 天复盘，或补充你想重点看的方面（如数学、睡眠、某段时间）…',
    allowEmptySend: true,
    defaultPrompt: '请帮我做一次本周复盘',
    keywords: ['复盘', '周报', '周复盘', '总结', '本周', 'weekly'],
  },
  {
    id: 'academic-coaching',
    label: '学业陪跑',
    description: '将学习任务拆成可推进小步骤',
    icon: 'book',
    skillName: 'planning-and-study',
    placement: 'welcome',
    placeholder: '输入科目、卡壳的题目、论文方向或备考目标，直接回车开始…',
    allowEmptySend: false,
    keywords: ['学习', '学业', '陪跑', '高数', '复习', '题目', '论文', '备考', 'study'],
  },
  {
    id: 'quick-capture',
    label: '快速记录',
    description: '聊天记下任务、睡眠、饮食与心情',
    icon: 'pen-line',
    skillName: 'capture-and-triage',
    placement: 'welcome',
    placeholder: '直接说出今天的饮食、饮水、睡眠、待办或心情，我会帮你分类整理…',
    allowEmptySend: false,
    keywords: ['记录', '随手记', '记账', '饮食', '睡眠', '喝水', '日记', '待办', 'capture'],
  },
  {
    id: 'local-recall',
    label: '本地回看',
    description: '仅基于本机记录回答过往情况',
    icon: 'history',
    skillName: 'local-recall',
    placement: 'welcome',
    placeholder: '直接回车回顾近 7 天任务与状态，或问具体记录（如“上周睡眠怎么样”）…',
    allowEmptySend: true,
    defaultPrompt: '请帮我回看最近 7 天的任务完成情况与记录状态',
    keywords: ['回看', '历史', '本地', '上周', '记录', '回顾', 'recall'],
  },
  {
    id: 'energy-planning',
    label: '精力排期',
    description: '结合课表与精力安排任务时间',
    icon: 'calendar',
    skillName: 'planning-and-study',
    placement: 'slash',
    placeholder: '直接回车按课表与精力安排今明两日，或补充要安排的任务与时间限制…',
    allowEmptySend: true,
    defaultPrompt: '请结合课表与精力状况，帮我梳理今明两日的任务排期',
    keywords: ['排期', '精力', '课表', '日程', '安排', '计划', 'plan'],
  },
  {
    id: 'daily-checkin',
    label: '晨起·睡前日结',
    description: '早间聚焦核心事或晚间收尾日结',
    icon: 'sun',
    skillName: 'capture-and-triage',
    placement: 'slash',
    placeholder: '直接回车开始今日起步或睡前日结，或补充今天的感受与待整理事项…',
    allowEmptySend: true,
    defaultPrompt: '请结合现在的时间和今日记录，帮我做一次今日起步或睡前日结',
    keywords: ['晨起', '睡前', '日结', '早安', '收尾', '今日', 'checkin'],
  },
  {
    id: 'notes-curator',
    label: '笔记整理',
    description: '检索本地笔记、梳理提纲并沉淀内容',
    icon: 'file-text',
    skillName: 'notes-knowledge-curator',
    placement: 'slash',
    placeholder: '输入要查找的笔记主题、想梳理的问题，或贴入待整理的片段…',
    allowEmptySend: false,
    keywords: ['笔记', '提纲', '总结', '整理', '文档', 'notes'],
  },
  {
    id: 'long-text-capture',
    label: '长文拆解',
    description: '从通知、纪要或课表中提取待办',
    icon: 'clipboard',
    skillName: 'capture-and-triage',
    placement: 'slash',
    placeholder: '粘贴通知、会议纪要、群接龙或课表文本，我会帮你拆成待办与安排…',
    allowEmptySend: false,
    keywords: ['长文', '拆解', '通知', '纪要', '接龙', '课表', '提取'],
  },
];

export const WELCOME_QUICK_TASK_MODES: readonly AIQuickTaskModeDefinition[] =
  AI_QUICK_TASK_MODES.filter((mode) => mode.placement === 'welcome');

export const COMPOSER_TOOLS_QUICK_MODES: readonly AIQuickTaskModeDefinition[] =
  WELCOME_QUICK_TASK_MODES;

const MODE_BY_ID = new Map<AIQuickTaskModeId, AIQuickTaskModeDefinition>(
  AI_QUICK_TASK_MODES.map((mode) => [mode.id, mode]),
);

const MODE_BY_LABEL = new Map<string, AIQuickTaskModeDefinition>(
  AI_QUICK_TASK_MODES.map((mode) => [mode.label, mode]),
);

export const getQuickTaskModeById = (
  id?: string | null,
): AIQuickTaskModeDefinition | null => {
  if (!id) {
    return null;
  }
  return MODE_BY_ID.get(id as AIQuickTaskModeId) ?? null;
};

export const getQuickTaskModeByLabel = (
  label?: string | null,
): AIQuickTaskModeDefinition | null => {
  if (!label) {
    return null;
  }
  return MODE_BY_LABEL.get(label.trim()) ?? null;
};

export const filterQuickTaskModes = (
  rawQuery: string,
  modes: readonly AIQuickTaskModeDefinition[] = AI_QUICK_TASK_MODES,
): readonly AIQuickTaskModeDefinition[] => {
  const query = rawQuery.replace(/^\/+/, '').trim().toLowerCase();
  if (!query) {
    return modes;
  }
  return modes.filter((mode) => (
    mode.label.toLowerCase().includes(query)
    || mode.description.toLowerCase().includes(query)
    || mode.id.toLowerCase().includes(query)
    || mode.keywords.some((kw) => kw.toLowerCase().includes(query))
  ));
};

export const toChatMessageQuickMode = (
  mode: AIQuickTaskModeDefinition,
): AIQuickTaskModeSnapshot => ({
  id: mode.id,
  label: mode.label,
  skillName: mode.skillName,
});

export interface TimeAwareWelcomeConfig {
  greeting: string;
  modes: readonly AIQuickTaskModeDefinition[];
}

const pickWelcomeModes = (
  ids: readonly AIQuickTaskModeId[],
): readonly AIQuickTaskModeDefinition[] =>
  ids
    .map((id) => MODE_BY_ID.get(id))
    .filter((mode): mode is AIQuickTaskModeDefinition => Boolean(mode));

/**
 * 按当前本地时段与工作日/周末，生成自然单行问候与场景优先的 4 张欢迎卡片。
 * 所有时段均保留「本周复盘」与「快速记录」，其余两项随晨间排期/晚间日结/午后陪跑动态切换。
 */
export const getTimeAwareWelcomeConfig = (
  now: Date = new Date(),
  dayStartHour = 0,
): TimeAwareWelcomeConfig => {
  const hour = now.getHours();
  const logicalDate = resolveLogicalDate(now, dayStartHour);
  const day = logicalDate.isValid() ? logicalDate.day() : now.getDay();
  const isWeekend = day === 0 || day === 6;

  if (hour >= 5 && hour < 12) {
    return {
      greeting: '早上好，今天想先推进哪件事？',
      modes: pickWelcomeModes(
        isWeekend
          ? ['weekly-reflection', 'energy-planning', 'quick-capture', 'local-recall']
          : ['energy-planning', 'quick-capture', 'academic-coaching', 'weekly-reflection'],
      ),
    };
  }

  if (hour >= 12 && hour < 14) {
    return {
      greeting: '中午好，需要记录或整理一下吗？',
      modes: pickWelcomeModes(
        isWeekend
          ? ['weekly-reflection', 'quick-capture', 'local-recall', 'academic-coaching']
          : ['quick-capture', 'energy-planning', 'academic-coaching', 'weekly-reflection'],
      ),
    };
  }

  if (hour >= 14 && hour < 18) {
    return {
      greeting: '下午好，接下来想推进什么？',
      modes: pickWelcomeModes(
        isWeekend
          ? ['weekly-reflection', 'quick-capture', 'local-recall', 'academic-coaching']
          : ['quick-capture', 'academic-coaching', 'local-recall', 'weekly-reflection'],
      ),
    };
  }

  if (hour >= 18 && hour < 22) {
    return {
      greeting: '晚上好，来收尾今天还是聊聊想法？',
      modes: pickWelcomeModes(
        isWeekend
          ? ['weekly-reflection', 'daily-checkin', 'quick-capture', 'local-recall']
          : ['daily-checkin', 'quick-capture', 'weekly-reflection', 'local-recall'],
      ),
    };
  }

  return {
    greeting: '夜深了，简单收个尾或记下想法吧。',
    modes: pickWelcomeModes(
      isWeekend
        ? ['weekly-reflection', 'daily-checkin', 'quick-capture', 'local-recall']
        : ['daily-checkin', 'weekly-reflection', 'local-recall', 'quick-capture'],
    ),
  };
};
