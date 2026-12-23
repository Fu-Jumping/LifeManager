import type { AgentEmotionLevel } from '../../../src/types/aiAgent';
import type { SkillCatalog } from './skillTypes';

export interface SuggestSkillsInput {
  input: string;
  emotionLevel: AgentEmotionLevel;
  catalog: SkillCatalog;
}

const OVERLAY_FORMAT_SKILL = 'output-formatting-aesthetics';
const OVERLAY_EMOTION_SKILL = 'emotional-support';
const SAVE_TO_NOTE_PREFIX_PATTERN =
  /^请将以下内容整理(?:为\s*Markdown\s*笔记|并存成一篇本地笔记)/u;

const EXPLICIT_NEUTRAL_SIMPLE_QUERY_PATTERN =
  /(?:(?:心态|心情)(?:很|挺|非常)?|(?:我现在)?(?:很|挺)?)(?:平和|平静).*?(?:查|看|列出|多少分钟|几项|有哪些)|(?:心态|心情)(?:很|挺|非常)?正常.*?(?:查|看|列出|多少分钟|几项|有哪些)/u;

interface PrimarySkillRule {
  name: string;
  matches: (text: string) => boolean;
}

const EXPLICIT_SAVE_AS_NOTE_PATTERN =
  /(?:存入笔记|存为笔记|存成(?:一篇)?(?:本地|Markdown\s*)?笔记)/iu;

const countLifeDomains = (text: string): number => {
  let count = 0;
  if (/(?:吃|午饭|晚饭|早饭|饮食|牛肉面|黄焖鸡|火锅|沙拉|花了\s*\d+\s*块)/u.test(text)) count += 1;
  if (/(?:喝水|饮水|\d+\s*ml|毫升|几杯水)/iu.test(text)) count += 1;
  if (/(?:昨晚.*睡|睡.*起|\d{1,2}[:：]\d{2}\s*睡)/u.test(text)) count += 1;
  if (/(?:待办|交.*周报|交.*作业|交.*报告|拿快递|买车票|任务)/u.test(text)) count += 1;
  if (/(?:日记|记进.*日记|补充进.*日记|记一笔|记下来)/u.test(text)) count += 1;
  if (/(?:习惯|背单词|打卡)/u.test(text)) count += 1;
  return count;
};

const PRIMARY_SKILL_RULES: readonly PrimarySkillRule[] = [
  {
    name: 'quick-capture-organizer',
    matches: (text) =>
      /(?:通知|公告|会议纪要|课表文本|群接龙|入职须知|长通知)/u.test(text)
      && /(?:拆成|拆解|提取|整理|记成待办|转成待办)/u.test(text)
      && !EXPLICIT_SAVE_AS_NOTE_PATTERN.test(text),
  },
  {
    name: 'daily-checkin-and-closing',
    matches: (text) =>
      /(?:今天的?日结|做.*日结|睡前(?:日结|总结|复盘|整理|记一下|清单)|准备(?:做|写|记).*(?:日结|今日总结)|临睡前(?:日结|总结|复盘|整理|记一下)|今日总结|总结一下今天)/u.test(text)
      && !/(?:每周复盘|本周复盘|这周复盘|月度复盘|本月总结|月度总结)/u.test(text),
  },
  {
    name: 'brain-dump-triage',
    matches: (text) =>
      (/(?:卸载.*大脑|忙死啦|累坏了|脑子好乱|稀里糊涂)/u.test(text) && countLifeDomains(text) >= 2)
      || (countLifeDomains(text) >= 3 && !/(?:日结|复盘总结|周复盘|睡前(?:日结|总结|复盘|整理|记一下|清单)|临睡前|今日总结|总结一下今天|本月总结|月度复盘)/u.test(text)),
  },
  {
    name: 'periodic-reflection',
    matches: (text) =>
      /(?:本周复盘|这周复盘|每周复盘|周复盘|月度复盘|本月总结|月度总结|回顾信|每周信|周总结|下周.*行动建议)/u.test(text)
      && !/(?:原话事实|提到.*真实记录|查一下.*(?:历史日记|周复盘)里)/u.test(text)
      && !EXPLICIT_SAVE_AS_NOTE_PATTERN.test(text),
  },
  {
    name: 'diary-deep-analysis',
    matches: (text) =>
      /(?:历史日记|翻翻.*日记|过去.*日记|日记.*原话|日记.*原文|日记.*事实.*推测|原话事实和推测|什么时候定下)/u.test(
        text,
      ),
  },
  {
    name: 'notes-knowledge-curator',
    matches: (text) =>
      /(?:Notes|笔记工作区|笔记库|Markdown\s*笔记|本地笔记|存入笔记|存为笔记|写入.*笔记|追加.*笔记|存成(?:一篇)?(?:本地|Markdown\s*)?笔记|恢复.*笔记|笔记回收|\.md|开题提纲.*找出来)/iu.test(
        text,
      ),
  },
  {
    name: 'health-and-rhythm-detective',
    matches: (text) =>
      /(?:关联规律|相关性|睡眠.*情绪|喝水.*情绪|饮水.*情绪|样本天数|够不够下结论|规律.*样本|常吃.*收藏|饮食收藏|犯迷糊|睡不好|精神差|老犯困|下午犯困|和喝水.*有关|和睡.*有关|作息.*波动)/u.test(text),
  },
  {
    name: 'project-and-milestone-coaching',
    matches: (text) =>
      /(?:进度.*%|里程碑|倒推.*里程碑|倒排|断签|打卡情况|背单词习惯|进度型任务|进度项目|长期项目)/u.test(text),
  },
  {
    name: 'task-and-energy-planning',
    matches: (text) =>
      /(?:精力预算|精力余量|课表空档|课表占用|排期|调期减负|塞.*精读|重新排个时间表|重新安排.*日程|安排一下日程|重新规划.*日程|调整.*日程|回收站.*恢复|恢复.*删除.*任务)/u.test(text),
  },
  {
    name: 'focus-session-coach',
    matches: (text) =>
      /(?:番茄钟|最小启动切口|启动切口|拖延坐不住|一轮专注|专注微复盘|开始.*专注|暂停.*专注|继续.*专注|结束.*专注|停止.*专注|悬浮窗)/u.test(text),
  },
  {
    name: 'academic-coaching',
    matches: (text) =>
      /(?:中值定理|辅助函数|证明题|解题思路|主动回忆|复习法|推导|定积分|贝叶斯|期末.*复习计划|期中.*复习计划|考试.*复习计划|复习计划|备考计划|复习方案|论文.*大纲|论文.*拆解)/u.test(text),
  },
  {
    name: 'memory-and-profile-steward',
    matches: (text) =>
      /(?:个人画像|画像字段|长期记忆|目标起床时间画像|记住了.*哪些.*画像|可见的个人画像|饮食忌口|记得我.*(?:忌口|过敏|偏好|习惯)|你记住.*我(?:什么|哪些)|忘掉.*记忆|删除.*记忆|改.*陪伴.*(?:风格|称呼|语气)|应用设置|换日时刻|深色模式|浅色模式)/u.test(text),
  },
  {
    name: 'local-recall',
    matches: (text) =>
      /(?:本地回看|回看.*记录|仅基于本机|只看本地|上周.*完成.*怎么样|最近.*记录.*怎么样|本地记录.*怎么样)/u.test(text)
      && !/(?:新建|创建|修改|改期|顺延|删除|删掉|记一下|记一笔|补充进|写进|打卡|存入笔记|联网|实时|最新新闻)/u.test(text),
  },
];

const EXPLICIT_CAPTURE_ACTION_PATTERN =
  /(?:记一下|记一笔|记进|追加进|补记|打卡|写进日记|记到|记上|归档|改成.*温和约定)/u;

const WRITE_CAPABLE_PRIMARY_SKILLS = new Set<string>([
  'brain-dump-triage',
  'quick-capture-organizer',
  'daily-checkin-and-closing',
  'task-and-energy-planning',
  'project-and-milestone-coaching',
  'focus-session-coach',
  'academic-coaching',
  'notes-knowledge-curator',
  'periodic-reflection',
  'memory-and-profile-steward',
  'health-and-rhythm-detective',
]);

const CONCRETE_WRITE_OR_MUTATION_PATTERN =
  /(?:记一下|记一笔|记进|记到|记上|追加进|补记|补录|写进日记|补充进日记|打卡|归档|存入笔记|存为笔记|存成(?:一篇)?(?:本地|Markdown\s*)?笔记|写入.*笔记|追加.*笔记|保存.*笔记|新建|创建|添加|加上|建一个|建个|修改|改一下|改动|改掉|改成|改到|改期|调整|更新|重命名|移动|安排|排期|重新排|调期|顺延|推迟|延后|挪到|提前|删除|删掉|删了|移除|清空|撤销|恢复|忘掉|遗忘|标记完成|标为完成|标成已完成|开始.*专注|启动.*专注|暂停.*专注|继续.*专注|结束.*专注|停止.*专注|开一个.*番茄|开始计时|打开悬浮窗|关闭悬浮窗|加入.*收藏|停课|调课|设[为成]|换日|深色模式|浅色模式|拆成|拆解)/iu;

const CONCRETE_RECORD_CAPTURE_PATTERN =
  /(?:(?:刚|刚刚|刚才|中午|早上|晚上|今天|昨晚)?(?:喝了|饮水)\s*\d+\s*(?:ml|毫升)|(?:刚|刚刚|刚才|中午|早上|晚上|今天)?吃了.{1,16}|(?:昨晚|昨天晚上|今天凌晨)\s*\d{1,2}(?:[:：]\d{2}|点半?|点)\s*睡)/iu;

const EXPLICIT_NO_COMFORT_PATTERN =
  /(?:不要|不用|别)(?:安慰|哄我|共情)/u;

const PURE_TEXT_ONLY_PATTERN =
  /纯文字(?:播报|回复|说明|列|报)|不要(?:任何)?富文本/u;

const REQUESTED_TABLE_PATTERN =
  /(?:Markdown\s*表格|表格对比|精简表格|一张.*表格)/iu;
const REQUESTED_DIAGRAM_PATTERN = /(?:Mermaid|流程图)/iu;
const REQUESTED_FORMULA_PATTERN = /(?:KaTeX|高斯积分|求根公式|公式展示)/iu;

const NEGATED_TABLE_PATTERN =
  /(?:千万别|不要|别|不用|禁止|无需|不需要|勿)(?:再)?(?:给我)?(?:用|画|列|生成|输出|加|给|整|做)?(?:任何|那些.{0,6})?(?:(?:流程图|Mermaid|图表|公式|KaTeX)[和或、])?(?:Markdown\s*)?表格/iu;
const NEGATED_DIAGRAM_PATTERN =
  /(?:千万别|不要|别|不用|禁止|无需|不需要|勿)(?:再)?(?:给我)?(?:用|画|列|生成|输出|加|给|整|做)?(?:任何|那些.{0,6})?(?:(?:Markdown\s*)?表格[和或、]|(?:公式|KaTeX)[和或、])?(?:Mermaid\s*)?(?:流程图|Mermaid|图表)/iu;
const NEGATED_FORMULA_PATTERN =
  /(?:千万别|不要|别|不用|禁止|无需|不需要|勿)(?:再)?(?:给我)?(?:用|画|列|生成|输出|加|给|整|做)?(?:任何|那些.{0,6})?(?:(?:Markdown\s*)?表格[和或、]|(?:流程图|Mermaid|图表)[和或、])?(?:KaTeX\s*)?(?:公式|KaTeX)/iu;

const wantsRichFormattingOverlay = (text: string): boolean => {
  if (SAVE_TO_NOTE_PREFIX_PATTERN.test(text) || PURE_TEXT_ONLY_PATTERN.test(text)) {
    return false;
  }
  const requestedTable = REQUESTED_TABLE_PATTERN.test(text) && !NEGATED_TABLE_PATTERN.test(text);
  const requestedDiagram = REQUESTED_DIAGRAM_PATTERN.test(text) && !NEGATED_DIAGRAM_PATTERN.test(text);
  const requestedFormula = REQUESTED_FORMULA_PATTERN.test(text) && !NEGATED_FORMULA_PATTERN.test(text);
  return requestedTable || requestedDiagram || requestedFormula;
};

const wantsSoftEmotionalOverlay = (
  text: string,
  primarySkill?: string,
): boolean => {
  if (
    (primarySkill !== undefined && WRITE_CAPABLE_PRIMARY_SKILLS.has(primarySkill))
    || EXPLICIT_CAPTURE_ACTION_PATTERN.test(text)
    || CONCRETE_WRITE_OR_MUTATION_PATTERN.test(text)
    || CONCRETE_RECORD_CAPTURE_PATTERN.test(text)
    || EXPLICIT_NO_COMFORT_PATTERN.test(text)
  ) {
    return false;
  }
  return /(?:不想被催|好累|心好累|焦虑|崩溃|扛不住|哭了|委屈|说说话|陪我聊)/u.test(text)
    && !EXPLICIT_NEUTRAL_SIMPLE_QUERY_PATTERN.test(text)
    && !/(?:记一下|记一笔|补充进日记|精力预算|课表|排期|日结|复盘)/u.test(text);
};

/**
 * 零 LLM 消耗的轻量技能提示路由器（仅用于用户轮次尾部动态提示，绝不修改静态 systemPrompt）。
 * 严格遵守单轮最多 1 primary + 1 overlay、crisis 零技能、distressed 禁排版的护栏规则。
 */
export const suggestSkillsForTurn = ({
  input,
  emotionLevel,
  catalog,
}: SuggestSkillsInput): string[] => {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text) {
    return [];
  }

  if (emotionLevel === 'crisis') {
    return [];
  }

  if (SAVE_TO_NOTE_PREFIX_PATTERN.test(text)) {
    return catalog.byName.has('notes-knowledge-curator') ? ['notes-knowledge-curator'] : [];
  }

  const chosen: string[] = [];

  if (emotionLevel === 'distressed') {
    const hasExplicitMultiDomainCapture =
      EXPLICIT_CAPTURE_ACTION_PATTERN.test(text) && countLifeDomains(text) >= 2;
    if (hasExplicitMultiDomainCapture && catalog.byName.has('brain-dump-triage')) {
      chosen.push('brain-dump-triage');
      return chosen;
    }
    if (catalog.byName.has(OVERLAY_EMOTION_SKILL)) {
      chosen.push(OVERLAY_EMOTION_SKILL);
    }
    return chosen;
  }

  let primarySkill: string | undefined;
  for (const rule of PRIMARY_SKILL_RULES) {
    if (catalog.byName.has(rule.name) && rule.matches(text)) {
      primarySkill = rule.name;
      chosen.push(rule.name);
      break;
    }
  }

  if (wantsRichFormattingOverlay(text) && catalog.byName.has(OVERLAY_FORMAT_SKILL)) {
    chosen.push(OVERLAY_FORMAT_SKILL);
  } else if (wantsSoftEmotionalOverlay(text, primarySkill) && catalog.byName.has(OVERLAY_EMOTION_SKILL)) {
    chosen.push(OVERLAY_EMOTION_SKILL);
  }

  return chosen;
};

/**
 * 格式化紧邻用户最新输入的技能加载提示，仅作尾部动态注入以激活按需读取技能规程。
 */
export const formatSkillRoutingTailHint = (skillNames: readonly string[]): string => {
  if (!Array.isArray(skillNames) || skillNames.length === 0) {
    return '';
  }

  const quoted = skillNames.map((name) => `\`${name}\``).join('、');
  const calls = skillNames
    .map((name) => `\`skills.load({ name: "${name}" })\``)
    .join(' 和 ');

  return [
    '[技能路由提示]',
    `本轮需求匹配内置技能 ${quoted}。请在调用其他业务工具或输出正文之前，第一步先调用 ${calls} 读取完整执行规程并遵守其中的工作流程与安全约束，严禁跳过。`,
  ].join('\n');
};

export interface FormatExplicitSkillTailContextParams {
  skillName: string;
  skillTitle: string;
  modeLabel?: string;
  body: string;
  references: readonly string[];
  hasUserSupplement: boolean;
  readOnlyMode: boolean;
}

/**
 * 格式化用户显式选中快捷模式时的用户轮次尾部块（严禁修改静态 systemPrompt）。
 * 显式预加载并激活技能正文，明确用户补充内容优先级与只读模式边界。
 */
export const formatExplicitSkillTailContext = ({
  skillName,
  skillTitle,
  modeLabel,
  body,
  references,
  hasUserSupplement,
  readOnlyMode,
}: FormatExplicitSkillTailContextParams): string => {
  const displayMode = modeLabel?.trim() || skillTitle;
  const refHint = references.length > 0
    ? `如需读取该模式配套参考模板，可调用 \`skills.read_reference({ skillName: "${skillName}", fileName })\`（可用：${references.join(', ')}）。`
    : '本模式无额外参考模板。';
  const lines = [
    '[用户显式选择的快捷模式]',
    `- 模式名称：${displayMode}（对应已预激活技能 \`${skillName}\`，标题：${skillTitle}）`,
    `- 预激活状态：该技能规程与权限边界已在当前回合正式生效，本轮无需再重复调用 \`skills.load({ name: "${skillName}" })\`。${refHint}`,
  ];

  if (hasUserSupplement) {
    lines.push(
      '- 【补充内容优先原则】：用户在当前模式中补充了具体要求。用户补充的时间区间、关注主题、排除维度、目标对象或约束条件优先于技能默认范围与默认维度；严禁机械套用默认模板或硬提用户要求排除的内容。',
    );
    if (readOnlyMode) {
      lines.push(
        '- 【只读边界提示】：若用户补充内容顺带要求创建、修改、删除记录或联网搜索，请先高质量完成相关本地记录的只读回看与梳理，并在回复末尾用一句自然中文温和提示：当前处于只读不联网的本地回看模式，本轮没有改动你的记录也没有联网；该模式仅对本轮生效，下一句回到普通聊天直接告诉我即可执行。',
      );
    }
  } else {
    lines.push(
      '- 【默认启动说明】：用户未额外补充条件，直接按该模式默认方式启动；请严格按照下方规程的标准流程与默认时间范围完成处理。',
    );
  }

  if (readOnlyMode) {
    lines.push(
      '- 【权限约束】：当前模式严格只读且不联网，所有写入类与联网类工具已在运行期被当前模式主动禁用；严禁声称已修改数据或已联网查询。若用户要求联网查询，请明确说明是当前「本地回看」模式主动限制不联网（与联网开关是否打开无关），绝不要误导用户说「联网搜索未开启」。',
    );
  }

  const trimmedBody = body.trim();
  if (trimmedBody) {
    lines.push('', `[已加载技能规程：${skillName}]`, trimmedBody);
  }

  return lines.join('\n');
};
