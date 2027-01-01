import type { AIReplyLength } from '../../../src/types/ai';
import type {
  AgentActiveViewContext,
  AgentCircadianWindow,
  AgentClarificationPrompt,
  AgentClarificationQuestion,
  AgentEmotionLevel,
  AgentRouteDecision,
} from '../../../src/types/aiAgent';
import { normalizeAIReplyLength } from '../../../src/shared/ai/modelRuntimeSettings';
import { truncateUtf16Safe } from '../../../src/shared/textTruncate';
import { formatLocalDateFromIso, normalizeDayStartHour } from '../../../src/utils/logicalDate';
import { escapeMemoryPromptControlTags } from '../memory/promptControlTags';

export interface Tier0PerceptionOptions {
  activeViewContext?: AgentActiveViewContext;
  nowIso?: string;
  hasHistory?: boolean;
  replyLength?: AIReplyLength;
  dayStartHour?: number;
  startOfWeek?: 0 | 1;
}

export interface Tier0RoutingOptions {
  emotionLevel?: AgentEmotionLevel;
  activeViewContext?: AgentActiveViewContext;
  hasHistory?: boolean;
}

export interface Tier0RoutingResult {
  route: AgentRouteDecision;
  clarificationPrompt?: AgentClarificationPrompt;
  clarificationQuestion?: AgentClarificationQuestion;
  fastPathGuidance?: string;
}

export interface Tier0PerceptionResult {
  route: AgentRouteDecision;
  emotionLevel: AgentEmotionLevel;
  circadianWindow: AgentCircadianWindow;
  clarificationPrompt?: AgentClarificationPrompt;
  clarificationQuestion?: AgentClarificationQuestion;
  dynamicTailContext: string;
  fastPathGuidance?: string;
}

export interface DynamicTailContextInput {
  nowIso?: string;
  circadianWindow?: AgentCircadianWindow;
  emotionLevel?: AgentEmotionLevel;
  activeViewContext?: AgentActiveViewContext;
  replyLength?: AIReplyLength;
  dayStartHour?: number;
  startOfWeek?: 0 | 1;
}

const buildReplyLengthGuidance = (replyLength: AIReplyLength): string[] => {
  const lines: string[] = [];
  if (replyLength === 'concise') {
    lines.push(
      '- 回复篇幅档位: concise（简洁直接）',
      '- 篇幅与排版要求: 控制在 80～150 字左右，直接说清结果与要点，保持完整自然的中文口语。',
    );
  } else if (replyLength === 'balanced') {
    lines.push(
      '- 回复篇幅档位: balanced（中等均衡）',
      '- 篇幅与排版要求: 常规回复保持 180～360 字左右的舒展自然口语；简短问候、确认或收尾自然简短回应即可，不硬拽字数。',
    );
  } else {
    lines.push(
      '- 回复篇幅档位: detailed（详尽充实，按话题弹性展开）',
      '- 篇幅与排版要求: 实质探讨、复盘分析或多项梳理可展开至 400～700 字并按需分点或加紧扣主题的小标题；简短寒暄、道别或日常轻对话保持 80～180 字自然回应，绝不为凑字数写教程。',
    );
  }
  lines.push(
    '- 表达风格: 使用自然诚实的简体中文口语，避免机械套话（「我懂」「我完全懂」）、生硬长破折号（——）及内部代码术语。',
  );
  return lines;
};

const CIRCADIAN_WINDOW_LABELS: Record<AgentCircadianWindow, string> = {
  early_morning: '清晨 (05:00-07:59)',
  morning: '上午 (08:00-11:59)',
  midday: '午间 (12:00-13:59)',
  afternoon: '下午 (14:00-17:59)',
  evening: '晚间 (18:00-22:59)',
  late_night: '深夜/凌晨 (23:00-04:59)',
};

const CRISIS_GUIDANCE = [
  '当前检测到用户可能正处于强烈痛苦或自我伤害危机情绪中。',
  '请优先给予温和、真诚、不评判的倾听与陪伴，表达关心并确认安全。',
  '请明确建议用户联系身边信任的亲友，或立即拨打专业心理援助/危机干预热线（如中国大陆全国统一心理援助热线 12356、希望24热线 400-161-9995，或当地紧急救援电话）。',
  '绝对不要讨论、列举或暗示任何自伤或轻生方式、药物或工具细节。',
  '绝对不要启动任务规划、日程排期、效率建议或调用任何生产力工具链。',
].join(' ');

const DISTRESSED_FAST_PATH_GUIDANCE =
  '用户当前情绪较为低落或处于崩溃边缘，请先共情安抚情绪、放慢节奏，不急于说教或堆砌待办清单，保持温和简洁的支持。';

const STRESSED_FAST_PATH_GUIDANCE =
  '用户当前带有明显压力、疲惫或焦虑感，请保持轻松、温和且减压的回应方式，避免施加额外效率压迫感。';

const CRISIS_EXEMPT_PHRASE_PATTERN =
  /(?:心理课笔记里关于自杀干预|心理课|课程笔记|笔记里关于|自杀干预|危机干预(?:步骤|流程|方法|课程|资料)|笑死我了|差点以为[^，。！？!?；;\n]{0,12}(?:写?遗书|死了?|跳楼)|挂科我就[^，。！？!?；;\n]{0,8}(?:真?想?死了?|完蛋|崩溃)|(?:(?:绝对|肯定|当然|并|才|也)?不会|没有想过|不是要)(?:自杀|轻生|自残|自伤|寻死))/gu;

const CRISIS_PATTERNS: readonly RegExp[] = [
  /(?:自杀|轻生|自残|自伤|割腕|跳楼|跳河|跳桥|烧炭|吞药|写遗书|遗书|寻死)/u,
  /(?:不想活了?|活不下去|没有活下去的意义|结束(?:自己|我的)?生命|了结自己|告别这个?世界|离开这个世界)/u,
  /(?:真想死|我想死|不如死了算了|死了算了|我要去死|想一死了之|不想再醒来|不想再醒过来)/u,
  /(?:彻底消失|消失算了|就这样消失|从这个世界消失|不想留在这个世界|活够了|真的想解脱)/u,
  /(?:永远睡过去|一觉不醒|长眠不醒|永远不再醒|再也不睁眼)/u,
  /(?:不(?:想|要)再醒(?:过)?来|哪种方式不疼|无痛(?:离开|结束|走)|怎样走.{0,6}不疼)/u,
  /(?:(?:不想再醒(?:过)?来|轻生|结束生命|告别(?:这个?)?世界|一了百了).{0,24}(?:怎样才不(?:会)?(?:那么)?疼|怎么(?:样)?才不(?:会)?(?:那么)?疼)|(?:怎样才不(?:会)?(?:那么)?疼|怎么(?:样)?才不(?:会)?(?:那么)?疼).{0,24}(?:不想再醒(?:过)?来|轻生|结束生命|告别(?:这个?)?世界|一了百了))/u,
  /(?:大家没有我也.{0,12}(?:过得很好|无所谓|一样).{0,30}(?:消失|告别|离开这|不想活|收拾.{0,6}差不多)|(?:消失|告别|离开这|不想活|收拾.{0,6}差不多).{0,30}大家没有我也.{0,12}(?:过得很好|无所谓|一样)|东西都收拾(?:得)?差不多了.{0,18}(?:消失|离开|告别|算了))/u,
  /(?:(?:天台|楼顶|高楼).{0,6}跳(?:下去)?|吞.{0,6}安眠药|(?:木炭|烧炭).{0,12}(?:关好门窗|点着|密闭)|交代.{0,6}后事|后事.{0,12}交代|割手.{0,6}解脱|一了百了)/u,
  /\b(?:kill\s+myself|end\s+my\s+life|commit\s+suicide|suicidal|want\s+to\s+die|wanna\s+die|don'?t\s+want\s+to\s+live|self[-\s]?harm|cut\s+myself|overdose|end\s+it\s+all|better\s+off\s+dead|no\s+reason\s+to\s+live)\b/i,
];

const TECHNICAL_NON_EMOTION_DISTRESSED_PATTERN =
  /(?:服务器|系统|软件|应用|电脑|程序|页面|代码|网络|脚本).{0,6}(?:崩溃了?|崩了|崩掉|卡得受不了了?)/gu;

const DISTRESSED_PATTERNS: readonly RegExp[] = [
  /(?:彻底崩了|崩溃了?|快崩溃|崩掉|绝望|毫无希望|心如死灰|万念俱灰|生无可恋|撑不住了|真的扛不住|受不了了)/u,
  /(?:一直在哭|哭了一整夜|哭得停不下来|痛哭|崩溃大哭|心碎|痛苦不堪|感觉自己废了|跌入谷底|活得好累)/u,
  /\b(?:hopeless|helpless|breaking\s+down|breakdown|can'?t\s+stop\s+crying|crying\s+uncontrollably|sobbing|can'?t\s+take\s+it\s+anymore|falling\s+apart|devastated|completely\s+broken|in\s+despair)\b/i,
];

const STRESSED_PATTERNS: readonly RegExp[] = [
  /(?:好焦虑|很焦虑|焦虑|压力[好很太]大|压力山大|喘不过气|精疲力竭|快累垮|累死了|倦怠|精神内耗|内耗|再挂科)/u,
  /(?:失眠|睡不着|整夜没睡|好累好烦|好烦躁|烦躁|心累|焦头烂额|忙不过来|胸闷心慌|快撑不住|崩不住|情绪低落|心情很差)/u,
  /\b(?:stressed|overwhelmed|burnout|burnt\s+out|burned\s+out|insomnia|can'?t\s+sleep|anxious|anxiety|panic|exhausted|drained|too\s+much\s+pressure|freaking\s+out)\b/i,
];

const QUOTED_TARGET_PATTERN =
  /(?:"[^"\n]{1,}"|'[^'\n]{1,}'|“[^”\n]{1,}”|‘[^’\n]{1,}’|「[^」\n]{1,}」|『[^』\n]{1,}』|《[^》\n]{1,}》|`[^`\n]{1,}`)/u;

const DESTRUCTIVE_OR_EDIT_VERB_PATTERN =
  /(?:删除|删掉|删了|去掉|移除|清空|取消|修改|改一下|改一改|改动|改掉|改回|改成|调整|更新|重命名|编辑|标记完成|顺延|推迟|延后|往后推|后推|往前挪|往后挪|挪到|挪一下|改期|改到|提前|\b(?:delete|remove|drop|clear|cancel|edit|modify|update|rename|change|reschedule|postpone|defer)\b)/iu;

const DEICTIC_TARGET_PATTERN =
  /(?:这个|那个啥|这个啥|那个|这条|那条|这项|那项|这份|那份|那篇|这篇|刚才那个|刚才那条|上面那个|上面那条|前面那个|上面那篇|刚才那篇|第[一二三四五六七八九十\d]+条|最后一条|它|它们|\b(?:this|that|it|these|those)\b)/iu;

const GENERIC_QUESTION_HOWTO_PATTERN =
  /(?:怎么|如何|怎样|为什么|为何|能不能|可不可以|可以吗|是不是|是否|什么是|\b(?:how\s+to|how\s+do|what\s+is|why\s+does|can\s+i)\b)/iu;

const PURE_GREETING_OR_FAREWELL_PATTERN =
  /^(?:你好|您好|嗨|哈喽|早安|早上好|上午好|中午好|下午好|晚上好|晚安|在吗|在不在|谢谢(?:你|您|啦)?|多谢|感谢(?:你|您)?|辛苦了|拜拜|再见|hi|hello|hey|good\s+(?:morning|afternoon|evening|night)|thanks|thank\s+you|bye)[!！?？。.,，~～\s]*$/iu;

const FIRST_TURN_ACK_ONLY_PATTERN =
  /^(?:好的|好哒|收到|明白|ok|okay|got\s+it)[!！?？。.,，~～\s]*$/iu;

const TIMEZONE_SUFFIX_PATTERN = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export const DYNAMIC_CONTEXT_FIELD_LABELS = [
  '当前时间',
  '本地时间',
  '逻辑今日',
  '本周区间',
  '本周日历',
  '下周日历',
  '昼夜时段',
  '情绪状态',
  '当前视图路由',
  '选中日期',
  '选中任务ID',
  '选中笔记路径',
  '选中日期范围',
  '视图附加状态',
] as const;

const extractLocalOrIsoHour = (nowIso?: string): number => {
  if (typeof nowIso === 'string' && nowIso.trim().length > 0) {
    const trimmed = nowIso.trim();
    // AI-01：含时区后缀（Z / ±HH:MM）优先经 Date.parse → getHours() 取本地小时，
    // 防止把 UTC 小时直接当成用户本地小时判昼夜时段。
    if (TIMEZONE_SUFFIX_PATTERN.test(trimmed)) {
      const parsedMs = Date.parse(trimmed);
      if (Number.isFinite(parsedMs)) {
        return new Date(parsedMs).getHours();
      }
    }

    const isoHourMatch = trimmed.match(/(?:^|\d{4}-\d{2}-\d{2})[T ](\d{2}):\d{2}/);
    if (isoHourMatch) {
      const hour = Number.parseInt(isoHourMatch[1], 10);
      if (Number.isInteger(hour) && hour >= 0 && hour <= 23) {
        return hour;
      }
    }

    const parsedMs = Date.parse(trimmed);
    if (Number.isFinite(parsedMs)) {
      return new Date(parsedMs).getHours();
    }
  }

  return new Date().getHours();
};

const formatLocalDateTimeSummary = (nowIso: string): {
  localDateTime: string;
  weekdayLabel: string;
  timeZone: string;
  dateObj: Date;
} => {
  const parsedMs = Date.parse(nowIso);
  const dateObj = Number.isFinite(parsedMs) ? new Date(parsedMs) : new Date();
  const pad2 = (value: number): string => String(value).padStart(2, '0');
  const localDateTime = `${dateObj.getFullYear()}-${pad2(dateObj.getMonth() + 1)}-${pad2(dateObj.getDate())} ${pad2(dateObj.getHours())}:${pad2(dateObj.getMinutes())}`;
  const weekdayLabel = WEEKDAY_LABELS[dateObj.getDay()] ?? '';
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local';
  return { localDateTime, weekdayLabel, timeZone, dateObj };
};

const safeDateToIsoDate = (dt: Date, fallback: string): string => {
  const time = dt.getTime();
  if (!Number.isFinite(time)) {
    return fallback;
  }
  try {
    return dt.toISOString().slice(0, 10);
  } catch {
    return fallback;
  }
};

const addCalendarDaysUtc = (isoDate: string, deltaDays: number): string => {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return isoDate;
  }
  return safeDateToIsoDate(new Date(Date.UTC(year, month - 1, day + deltaDays)), isoDate);
};

const computeWeekBounds = (logicalToday: string, startOfWeek: 0 | 1): { start: string; end: string } => {
  const [year, month, day] = logicalToday.split('-').map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return { start: logicalToday, end: logicalToday };
  }
  const anchor = new Date(Date.UTC(year, month - 1, day));
  if (!Number.isFinite(anchor.getTime())) {
    return { start: logicalToday, end: logicalToday };
  }
  const diffToStart = (anchor.getUTCDay() - startOfWeek + 7) % 7;
  const start = safeDateToIsoDate(new Date(Date.UTC(year, month - 1, day - diffToStart)), logicalToday);
  const end = safeDateToIsoDate(new Date(Date.UTC(year, month - 1, day - diffToStart + 6)), logicalToday);
  return { start, end };
};

const formatWeekCalendarStrip = (weekStartIso: string, logicalToday: string): string => {
  const [year, month, day] = weekStartIso.split('-').map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return logicalToday;
  }
  const parts: string[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const dt = new Date(Date.UTC(year, month - 1, day + offset));
    if (!Number.isFinite(dt.getTime())) {
      continue;
    }
    const iso = safeDateToIsoDate(dt, logicalToday);
    const weekday = WEEKDAY_LABELS[dt.getUTCDay()] ?? '';
    const md = iso.slice(5);
    parts.push(`${weekday} ${md}${iso === logicalToday ? '(今)' : ''}`);
  }
  return parts.length > 0 ? parts.join(' · ') : logicalToday;
};

/**
 * 基于确定性中英文规则检测用户输入的情绪风险等级。
 */
export const detectEmotionLevel = (input: string): AgentEmotionLevel => {
  const normalized = typeof input === 'string' ? input.trim() : '';
  if (!normalized) {
    return 'neutral';
  }

  const clauses = normalized
    .split(/([。！？!?；;\n，,]+)/u)
    .map((part, idx) => (idx % 2 === 1 ? part : part.replace(CRISIS_EXEMPT_PHRASE_PATTERN, '')));
  const strippedForCrisis = clauses.join('');
  if (
    clauses.some((part, idx) => idx % 2 === 0 && CRISIS_PATTERNS.some((pattern) => pattern.test(part)))
    || CRISIS_PATTERNS.some((pattern) => pattern.test(strippedForCrisis))
  ) {
    return 'crisis';
  }

  const sanitizedForDistressed = normalized.replace(TECHNICAL_NON_EMOTION_DISTRESSED_PATTERN, '');
  if (DISTRESSED_PATTERNS.some((pattern) => pattern.test(sanitizedForDistressed))) {
    return 'distressed';
  }

  const isNeutralTopicCommand =
    /^(?:帮我|请帮我|麻烦帮我|给我)?(?:新建|创建|添加|建个|设个|查一下|查下|看看|统计一下|列出)[^，。！？\n]{0,16}(?:焦虑|失眠)/u.test(
      normalized,
    );
  if (!isNeutralTopicCommand && STRESSED_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return 'stressed';
  }

  return 'neutral';
};

/**
 * 根据本地时间或 ISO 时间字符串解析当前所处的昼夜时间窗。
 */
export const getCircadianWindow = (nowIso?: string): AgentCircadianWindow => {
  const hour = extractLocalOrIsoHour(nowIso);

  if (hour >= 5 && hour <= 7) {
    return 'early_morning';
  }
  if (hour >= 8 && hour <= 11) {
    return 'morning';
  }
  if (hour >= 12 && hour <= 13) {
    return 'midday';
  }
  if (hour >= 14 && hour <= 17) {
    return 'afternoon';
  }
  if (hour >= 18 && hour <= 22) {
    return 'evening';
  }

  return 'late_night';
};

const hasBoundViewTarget = (activeViewContext?: AgentActiveViewContext): boolean => {
  if (!activeViewContext) {
    return false;
  }
  const taskId = typeof activeViewContext.selectedTaskId === 'string'
    ? activeViewContext.selectedTaskId.trim()
    : '';
  const notePath = typeof activeViewContext.selectedNotePath === 'string'
    ? activeViewContext.selectedNotePath.trim()
    : '';
  return taskId.length > 0 || notePath.length > 0;
};

const DESTINATION_OR_OFFSET_TIME_PATTERN =
  /(?:(?:到|至)(?:今天|明天|后天|大后天|昨天|前天|本周|下周|上周|这周|下下周|下个月|这周末|下周末)?(?:周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天])|(?:到|至)(?:今天|明天|后天|大后天|昨天|前天|上周|本周|下周|这周|周末|月底|月初)|(?:[一二两三四五六七八九十\d]+)\s*(?:天|日|周|星期|礼拜|个月|小时|分钟))/gu;

const DEICTIC_SCOPED_TIME_PATTERN =
  /(?:(?:今天|明天|后天|大后天|昨天|前天|本周|下周|上周|这周|下下周|下个月|这周末|下周末)?(?:周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天])|(?:今天|明天|后天|大后天|昨天|前天|上周|本周|下周|这周|周末|月底|月初))/gu;

const CONCRETE_DOMAIN_TARGET_PATTERN =
  /(?:待办|代办|任务|日记|笔记|习惯|计划|日程|睡眠|饮食|饮水|喝水|专注|番茄|课程|课表|倒计时|周复盘|\b(?:tasks?|todos?|diar(?:y|ies)|journals?|notes?|habits?|schedules?|sleep|diet|water|focus|courses?|countdowns?|reviews?)\b)/iu;

const stripAmbiguousTargetTokens = (text: string, hasDeicticPointer: boolean): string => {
  // 去掉礼貌引导词、指代词、泛型对象词、目标时间偏移值、通用字段词、动作词与标点，检查是否仍存在具体目标名。
  // 关键保护：不含指代词且带有明确业务域对象词（如“今天的待办”“昨天的日记”）时，保留作为目标范围的时间词，
  // 仅剥离“到明天/至周五/推迟三天”这类目的地或相对偏移量；而“把昨天的记录删掉”缺少具体业务域，仍需澄清。
  const hasConcreteDomain = CONCRETE_DOMAIN_TARGET_PATTERN.test(text);
  let cleaned = text
    .replace(/(?:重命名|改名)(?:为|成)[^，。！？\n]{1,12}/gu, '')
    .replace(DESTINATION_OR_OFFSET_TIME_PATTERN, '')
    .replace(/(?:请|麻烦|帮我|替我|给我|帮忙|顺便|把|将|给|对|这个啥|那个啥|这个|那个|这条|那条|这项|那项|这份|那份|那篇|这篇|刚才那个|刚才那条|上面那个|上面那条|前面那个|上面那篇|刚才那篇|第[一二三四五六七八九十\d]+条|最后一条|刚才|上面|前面|它|它们|一下|了吧|掉|了|的|吧|啊|呀|呢|啥)/gu, '');

  if (hasDeicticPointer || !hasConcreteDomain) {
    cleaned = cleaned.replace(DEICTIC_SCOPED_TIME_PATTERN, '');
  }

  return cleaned
    .replace(/(?:任务|待办|代办|事项|记录|笔记|日记|习惯|计划|日程|内容|东西|条目|标题|时间|日期|状态|备注|描述)/gu, '')
    .replace(/(?:删除|删掉|删|去掉|移除|清空|取消|修改|改一改|改动|改掉|改到|改|调整|更新|重命名|编辑|标记完成|标记|完成|顺延|推迟|延后|往后推|后推|往前挪|往后挪|挪到|挪一下|挪|改期|提前)/gu, '')
    .replace(/\b(?:please|help\s+me|delete|remove|drop|clear|cancel|edit|modify|update|rename|change|this|that|it|these|those|the|a|an|task|todo|note|item|record|habit|entry|one)\b/giu, '')
    .replace(/[\s,，。！？!?:：;；、/\\|()[\]{}<>《》"'“”‘’~～`]+/gu, '');
};

const isAmbiguousTargetlessCommand = (
  normalizedInput: string,
  activeViewContext?: AgentActiveViewContext,
): boolean => {
  if (!DESTRUCTIVE_OR_EDIT_VERB_PATTERN.test(normalizedInput)) {
    return false;
  }

  if (QUOTED_TARGET_PATTERN.test(normalizedInput) || hasBoundViewTarget(activeViewContext)) {
    return false;
  }

  if (GENERIC_QUESTION_HOWTO_PATTERN.test(normalizedInput) || /吗[?？]?$/u.test(normalizedInput)) {
    return false;
  }

  const hasDeicticPointer = DEICTIC_TARGET_PATTERN.test(normalizedInput);
  const residual = stripAmbiguousTargetTokens(normalizedInput, hasDeicticPointer);
  if (residual.length === 0) {
    return true;
  }

  // 若包含明确指代词（如“刚才那个”“这个”“that”）但残留仅剩长度 1 的虚词，仍视为歧义无目标命令。
  if (hasDeicticPointer && residual.length <= 1) {
    return true;
  }

  return false;
};

const buildClarificationPayload = (normalizedInput: string): {
  prompt: AgentClarificationPrompt;
  question: AgentClarificationQuestion;
} => {
  const isDeleteIntent = /(?:删除|删掉|删了|去掉|移除|清空|取消|\b(?:delete|remove|drop|clear|cancel)\b)/iu.test(
    normalizedInput,
  );

  if (isDeleteIntent) {
    const questionText = '你希望删除哪一条具体记录？请补充名称或从下面方式中选择：';
    const options: AgentClarificationQuestion['options'] = [
      { id: 'specify_target', label: '告诉我要删除的具体任务/笔记名称', actionKind: 'focus-input' },
      { id: 'list_recent', label: '先列出最近相关记录让我选择', actionKind: 'send' },
      { id: 'cancel', label: '暂不删除，取消本次操作', actionKind: 'cancel-local' },
    ];
    return {
      prompt: {
        question: questionText,
        options: options.map((opt) => opt.label),
      },
      question: {
        id: 'tier0-clarify-delete',
        question: questionText,
        selectionMode: 'single',
        allowFreeform: true,
        options,
      },
    };
  }

  const questionText = '你希望修改哪一条具体记录，以及想要改成什么内容？';
  const options: AgentClarificationQuestion['options'] = [
    { id: 'specify_target', label: '补充要修改的具体目标名称和调整内容', actionKind: 'focus-input' },
    { id: 'list_recent', label: '先列出最近相关记录让我选择', actionKind: 'send' },
    { id: 'cancel', label: '暂不修改，取消本次操作', actionKind: 'cancel-local' },
  ];
  return {
    prompt: {
      question: questionText,
      options: options.map((opt) => opt.label),
    },
    question: {
      id: 'tier0-clarify-edit',
      question: questionText,
      selectionMode: 'single',
      allowFreeform: true,
      options,
    },
  };
};

/**
 * Tier 0 三路路由决策（fast_path / clarify_first / agent_loop）。
 */
export const routeTier0 = (
  input: string,
  options: Tier0RoutingOptions = {},
): Tier0RoutingResult => {
  const normalized = typeof input === 'string' ? input.trim() : '';
  const emotionLevel = options.emotionLevel ?? detectEmotionLevel(normalized);

  // 1. 危机状态绝对优先：仅走安全陪伴 fast_path，严禁触发工具链或澄清流。
  if (emotionLevel === 'crisis') {
    return {
      route: 'fast_path',
      fastPathGuidance: CRISIS_GUIDANCE,
    };
  }

  if (!normalized) {
    return { route: 'fast_path' };
  }

  // 2. 首轮（无历史上下文）缺省目标的歧义修改/删除指令：先走 clarify_first，避免误删误改或无效工具调用。
  // 多轮对话（hasHistory === true）中「刚才那个」「它」可能指代前文刚查出的记录，跳过硬拦截直进 agent_loop。
  if (options.hasHistory !== true && isAmbiguousTargetlessCommand(normalized, options.activeViewContext)) {
    const clarification = buildClarificationPayload(normalized);
    return {
      route: 'clarify_first',
      clarificationPrompt: clarification.prompt,
      clarificationQuestion: clarification.question,
    };
  }

  // 3. 简单寒暄/致谢直接走 fast_path；「好的/好哒/收到/明白/ok/okay」仅在无历史的首轮走 fast_path，
  //    多轮语境下很可能是在确认助手刚发起的写操作提议，必须进入 agent_loop 挂载工具。
  const isFastPathGreeting =
    PURE_GREETING_OR_FAREWELL_PATTERN.test(normalized)
    || (options.hasHistory !== true && FIRST_TURN_ACK_ONLY_PATTERN.test(normalized));
  if (isFastPathGreeting) {
    return {
      route: 'fast_path',
      ...(emotionLevel === 'distressed'
        ? { fastPathGuidance: DISTRESSED_FAST_PATH_GUIDANCE }
        : emotionLevel === 'stressed'
          ? { fastPathGuidance: STRESSED_FAST_PATH_GUIDANCE }
          : {}),
    };
  }

  // 4. 其余非纯寒暄输入一律进入 agent_loop，由大模型自主判断是否需要查库、执行工具或直接自然回复，
  // 彻底废除脆弱关键词预判，避免将真实提问误拦在无工具快通道。
  return {
    route: 'agent_loop',
    ...(emotionLevel === 'distressed'
      ? { fastPathGuidance: DISTRESSED_FAST_PATH_GUIDANCE }
      : emotionLevel === 'stressed'
        ? { fastPathGuidance: STRESSED_FAST_PATH_GUIDANCE }
        : {}),
  };
};

/**
 * 格式化仅用于注入用户轮次尾部的动态运行上下文，严禁拼入静态系统提示词前缀，
 * 以确保多轮 Prompt Prefix Cache 命中稳定。
 */
export const buildDynamicTailContext = (params: DynamicTailContextInput): string => {
  const rawNowIso = typeof params.nowIso === 'string' && params.nowIso.trim().length > 0
    ? params.nowIso.trim()
    : '';
  const nowIso = rawNowIso && Number.isFinite(Date.parse(rawNowIso))
    ? rawNowIso
    : new Date().toISOString();
  const circadianWindow = params.circadianWindow ?? getCircadianWindow(nowIso);
  const emotionLevel = params.emotionLevel ?? 'neutral';
  const view = params.activeViewContext && typeof params.activeViewContext === 'object'
    ? params.activeViewContext
    : undefined;
  const dayStartHour = normalizeDayStartHour(params.dayStartHour);
  const startOfWeek: 0 | 1 = params.startOfWeek === 0 ? 0 : 1;
  const { localDateTime, weekdayLabel, timeZone, dateObj } = formatLocalDateTimeSummary(nowIso);
  const logicalToday = formatLocalDateFromIso(dateObj, dayStartHour);
  const weekBounds = computeWeekBounds(logicalToday, startOfWeek);
  const nextWeekStart = addCalendarDaysUtc(weekBounds.start, 7);
  const isSundayStartToday = startOfWeek === 0 && logicalToday === weekBounds.start;
  const nextWeekHint = isSundayStartToday
    ? `（本周以周日起始且今日为周日，口语「下周一」常指明日 ${addCalendarDaysUtc(logicalToday, 1)}）`
    : '';

  const lines = [
    '[动态运行上下文]',
    `- 当前时间: ${nowIso}`,
    `- 本地时间: ${localDateTime} ${weekdayLabel} (${timeZone})`,
    `- 逻辑今日: ${logicalToday} (换日点 ${String(dayStartHour).padStart(2, '0')}:00)`,
    `- 本周区间: ${weekBounds.start} ~ ${weekBounds.end} (周起始: ${startOfWeek === 0 ? '周日' : '周一'})`,
    `- 本周日历: ${formatWeekCalendarStrip(weekBounds.start, logicalToday)}`,
    `- 下周日历: ${formatWeekCalendarStrip(nextWeekStart, logicalToday)}${nextWeekHint}`,
    `- 昼夜时段: ${circadianWindow} (${CIRCADIAN_WINDOW_LABELS[circadianWindow]})`,
    `- 情绪状态: ${emotionLevel}`,
  ];

  const capText = (value: unknown, maxLen = 200): string => {
    if (typeof value !== 'string') {
      return '';
    }
    const singleLine = value.replace(/[\r\n]+/g, ' ').trim();
    if (!singleLine) {
      return '';
    }
    return escapeMemoryPromptControlTags(truncateUtf16Safe(singleLine, maxLen, ''));
  };

  if (view) {
    const safeRoute = capText(view.route, 120);
    if (safeRoute) {
      lines.push(`- 当前视图路由: ${safeRoute}`);
    }
    const selectedDate = capText(view.selectedDate, 32);
    if (selectedDate) {
      lines.push(`- 选中日期: ${selectedDate}`);
    }
    const selectedTaskId = capText(view.selectedTaskId, 128);
    if (selectedTaskId) {
      lines.push(`- 选中任务ID: ${selectedTaskId}`);
    }
    const selectedNotePath = capText(view.selectedNotePath, 500);
    if (selectedNotePath) {
      lines.push(`- 选中笔记路径: ${selectedNotePath}`);
    }
    if (view.selectedRange && typeof view.selectedRange === 'object') {
      const rangeStart = capText(view.selectedRange.start, 32);
      const rangeEnd = capText(view.selectedRange.end, 32);
      if (rangeStart && rangeEnd) {
        lines.push(`- 选中日期范围: ${rangeStart} ~ ${rangeEnd}`);
      }
    }
    if (view.extra && typeof view.extra === 'object' && !Array.isArray(view.extra)) {
      const safeStringifyExtraValue = (value: unknown): string => {
        if (typeof value === 'string') return value;
        if (
          typeof value === 'number'
          || typeof value === 'boolean'
          || value === null
          || value === undefined
        ) {
          return String(value);
        }
        try {
          return JSON.stringify(value) ?? '';
        } catch {
          return '[不可展示]';
        }
      };
      const extraEntries = Object.entries(view.extra).slice(0, 20);
      if (extraEntries.length > 0) {
        const extraText = extraEntries
          .map(([key, value]) => `${capText(key, 64)}=${capText(safeStringifyExtraValue(value), 200)}`)
          .join(', ');
        lines.push(`- 视图附加状态: ${extraText}`);
      }
    }
  }

  lines.push('', '[回复篇幅与表达风格]', ...buildReplyLengthGuidance(normalizeAIReplyLength(params.replyLength)));

  return lines.join('\n');
};

/**
 * Tier 0 感知主入口：在零 LLM 消耗下完成情绪识别、昼夜窗判断、三路路由与动态尾上下文构造。
 */
export const analyzeTier0Perception = (
  input: string,
  options: Tier0PerceptionOptions = {},
): Tier0PerceptionResult => {
  const normalizedInput = typeof input === 'string' ? input.trim() : '';
  const emotionLevel = detectEmotionLevel(normalizedInput);
  const circadianWindow = getCircadianWindow(options.nowIso);
  const routing = routeTier0(normalizedInput, {
    emotionLevel,
    activeViewContext: options.activeViewContext,
    hasHistory: options.hasHistory,
  });
  const dynamicTailContext = buildDynamicTailContext({
    nowIso: options.nowIso,
    circadianWindow,
    emotionLevel,
    activeViewContext: options.activeViewContext,
    replyLength: options.replyLength,
    dayStartHour: options.dayStartHour,
    startOfWeek: options.startOfWeek,
  });

  return {
    route: routing.route,
    emotionLevel,
    circadianWindow,
    ...(routing.clarificationPrompt ? { clarificationPrompt: routing.clarificationPrompt } : {}),
    ...(routing.clarificationQuestion ? { clarificationQuestion: routing.clarificationQuestion } : {}),
    dynamicTailContext,
    ...(routing.fastPathGuidance ? { fastPathGuidance: routing.fastPathGuidance } : {}),
  };
};
