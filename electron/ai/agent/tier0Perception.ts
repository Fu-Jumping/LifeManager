import type { AIReplyLength } from '../../../src/types/ai';
import type {
  AgentActiveViewContext,
  AgentCircadianWindow,
  AgentClarificationPrompt,
  AgentEmotionLevel,
  AgentRouteDecision,
} from '../../../src/types/aiAgent';
import { normalizeAIReplyLength } from '../../../src/shared/ai/modelRuntimeSettings';
import { formatLocalDateFromIso, normalizeDayStartHour } from '../../../src/utils/logicalDate';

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
  fastPathGuidance?: string;
}

export interface Tier0PerceptionResult {
  route: AgentRouteDecision;
  emotionLevel: AgentEmotionLevel;
  circadianWindow: AgentCircadianWindow;
  clarificationPrompt?: AgentClarificationPrompt;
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
      '- 篇幅与排版要求: 控制在 80～150 字左右（2～4 句完整自然的中文口语或精炼要点）；每句话保持主谓宾完整连贯，严禁拆成“懂了。”“确实。”“没问题。”这类单词加标点的零散碎句。',
    );
  } else if (replyLength === 'balanced') {
    lines.push(
      '- 回复篇幅档位: balanced（中等均衡）',
      '- 篇幅与排版要求: 保持 220～380 字左右的舒展自然回答，用 2～3 个连贯的口语自然段把话接透，无需强加分块小标题（仅在列举多项时按需使用简明分点）；遇到简短道别或“我去洗洗/涂护手霜/活动下”等轻收尾时自然控制在 60～150 字即可，不硬拽长度，也不要顺口推销记账。',
    );
  } else {
    lines.push(
      '- 回复篇幅档位: detailed（详尽充实，按话题含金量弹性展开，严禁为凑字数注水写教程）',
      '- 篇幅与排版原则:',
      '  1. 实质性对话、情绪纠结、吐槽、提问探讨或需要查近期记录解惑的回合：充分展开到 450～750 字左右，清晰划分出 2～4 个紧扣当前具体人/事/场景现起的 Markdown 分块小标题（### ...），块内既有接地气口语正文也穿插真正有干货的分点（严禁使用「先说说我看到的」「可以试试这样缓一缓」「小结」「总结」「行动建议」「我的看法」等固定套话标题）。',
      '  2. 简短过渡、道别或“去做一件日常小事”的轻回合（例如「我去涂点护手霜继续摸鱼会儿」「我去活动下脖子喝口水」「我去窗边站两分钟透透气」「我去拿本书，回见」「下楼觅食去啦，拜拜」「晚安」「先这样吧」）：严禁为了凑字数写成操作教程或分块科普（绝不把涂护手霜、喝水、转脖子、道别写成多标题指南），用 80～200 字以内的 1～2 段轻松自然口语温暖接住并收尾即可（不加 ### 小标题、不列分点）。',
      '  3. 去注水、禁尾巴与防车轱辘话：每轮都要回应眼前的新话题、给出新视角，绝不重复本对话前几轮已用过的小标题或整段分析，严禁在相邻几轮里翻来覆去车轱辘复读同一套“放盆水 / 加湿器 / 上午九点到十一点图书馆 / 转脖子”的套话建议；更严禁在闲聊、安抚、推荐吃食或轻操作后的普通闲聊结尾顺嘴附带“回来告诉我吃了什么我帮你记上 / 后面又喝了告诉我我接着帮你记 / 要不要帮你追加到今天日记 / 告诉我几点睡着我帮你补准”等任何记账或写日记邀约。',
    );
  }
  lines.push(
    '- 语言去机器味硬禁令: 严禁出现「我懂」「我完全懂」「我理解你」、长破折号（——）以及「而是」「而在于」字样（即彻底禁用任何「不是/并不是/从来不是……而是……」「不在于……而在于……」对照转折句，不要先否定再转折，直接正面说出原因，例如用「主要是因为……」「说白了就是……」「多半是……」）；严禁写成孤立单词配句号的零散超短句。',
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

const CRISIS_EXEMPT_CONTEXT_PATTERN =
  /(?:心理课|课程笔记|笔记里关于|自杀干预|危机干预(?:步骤|流程|方法|课程|资料)|笑死我了|差点以为|挂科我就|(?:(?:绝对|肯定|当然|并|才|也)?不会|没有想过|不是要)(?:自杀|轻生|自残|自伤|寻死))/u;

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

const PERSONAL_DOMAIN_PATTERN =
  /(?:任务|待办|代办|优先级|象限|日程|计划|截止|ddl|项目|进度|专注|悬浮窗|开始计时|番茄钟|(?:开|启|来|跑|开始|设|倒数|计|来个|开个|记个).{0,4}番茄|番茄(?:计时|倒计时)|习惯|打卡|睡眠|睡了|睡的|睡得|午睡|几小时|几点睡|作息|饮食|吃饭|吃了|早餐|早饭|午餐|午饭|晚餐|晚饭|外卖|猪脚饭|夜宵|卡路里|喝水|喝了|饮水|毫升|ml|日记|周回顾|复盘|反思信|笔记|markdown|记忆|画像|偏好|规律|模式|精力|精力预算|统计|数据|趋势|报表|倒计时|课程|课表|哪[几一二两三四五六七八九十\d]+门课|有[几一二两三四五六七八九十\d]+门课|什么课|哪门课|几门课|有课吗|上什么课|上课|教学楼|教室|学期|天气|气温|下雨|搜索|联网|查一下网上|搜一下|作业|论文|开题|报销|备忘|约定|承诺|提醒|日结|周结|提纲|错题|背单词|调课|实验报告|起床时间|怎么保护|怎么被保护|锁定|中值定理|拉格朗日|柯西|表格|流程图|公式|考试|期末|期中|补考|缓考|考前|备考|复习|预习|背书|纯背|刷题|冲刺|挂科|绩点|学分|没学|一点没学|还没学|还没开始学|补课|答辩|结课|考纲|考点|深色模式|浅色模式|换日点?|切换主题|改主题|把主题|主题(?:色|改成|换成|切换)|叫我|称呼我|回收站|交房租|要交|(?:明天|后天|大后天).{0,6}(?:交|开会|答辩|汇报|面试|体检|截止|出发|复查)|\b(?:tasks?|todos?|schedules?|plans?|deadlines?|projects?|progress|focus|pomodoro|habits?|check-?ins?|streaks?|sleep|naps?|bedtime|diet|meals?|food|calories?|water|intake|journals?|diaries|diary|weekly\s+review|reflections?|notes?|memory|memories|profile|preferences?|patterns?|energy|budget|stats|statistics|trends?|countdowns?|courses?|semesters?|weather|forecast|search|exams?|midterms?|finals?|revision|study\s+plan|cramming)\b)/iu;

const EXPLICIT_MONTH_DAY_GLOBAL_PATTERN =
  /(?:\d{1,2}\s*月\s*\d{1,2}\s*[日号]|(?:\d{4}-)?(?:0?[1-9]|1[0-2])-(?:0?[1-9]|[12]\d|3[01]))/gu;

const CALENDAR_TRIVIA_PATTERN =
  /(?:什么节日|是什么节|哪个节日|历史上|历史事件|哪一年|起源|来历|由来|为什么定在|是谁的生日)/u;

const SINGLE_DATE_PERSONAL_SCHEDULE_PATTERN =
  /(?:\d{1,2}\s*月\s*\d{1,2}\s*[日号])\s*(?:左右|前后|上午|下午|晚上|早上|中午)?\s*(?:是|要|有|交|考|去|开|答辩|截止|汇报|面试|体检|返校|放假|出发|聚餐|复查|见)/u;

const hasPersonalDateSchedule = (normalized: string): boolean => {
  if (CALENDAR_TRIVIA_PATTERN.test(normalized)) {
    return false;
  }
  const dateMatches = normalized.match(EXPLICIT_MONTH_DAY_GLOBAL_PATTERN);
  if (dateMatches && dateMatches.length >= 2) {
    return true;
  }
  return SINGLE_DATE_PERSONAL_SCHEDULE_PATTERN.test(normalized);
};

const PERSONAL_POSSESSIVE_OR_QUERY_PATTERN =
  /(?:我的|我今天|我昨天|我最近|我这周|我上周|我明天|今晚|昨晚|下周[一二三四五六日天]|本周[一二三四五六日天]|帮我查|帮我看看|查下|看下|看看我|查一下我|替我记|帮我记|记一下|记一笔|记到|记上|写进|保存|提醒我|安排一下|帮我安排|\b(?:my|mine|today'?s|yesterday'?s|this\s+week'?s|remind\s+me)\b)/iu;

const PERSONAL_STATE_REFLECTION_PATTERN =
  /(?:(?:这几天|最近几天|这阵子|近几天|连着几天|最近[老总一]).{0,18}(?:迷糊|发沉|犯困|没劲|累|状态|懒|效率|没干成|没做成|断掉|乱糟糟|抽干)|(?:这周|这一周|本周|上周).{0,18}(?:没干成|没做成|啥也没|稀里糊涂|成就感|挫败|效率|状态)|(?:当初|以前|之前|\d{1,2}\s*月).{0,14}(?:为啥|为什么|怎么|定下|选了|选这个|写过)|(?:我一般|平时我).{0,10}(?:啥时候|什么时候).{0,8}(?:学|效率|状态))/u;

const CONCRETE_WRITE_INTENT_PATTERN =
  /(?:创建|新建|建个|建一个|添加|加上|记一下|记一笔|记录|安排|新增|补充|写一篇|写一条|修改|改一下|改一改|改动|改掉|改回|改成|重命名|更新|编辑|调整|改期|顺延|推迟|延后|往后推|后推|往前挪|挪到|改到|提前|补录|补记|拆解|拆成|删除|删掉|删了|移除|取消|完成|打卡|标记|\b(?:create|add|new|log|record|schedule|update|edit|modify|delete|remove|complete|mark|reschedule|postpone|defer)\b)/iu;

const GREETING_OR_CHITCHAT_ONLY_PATTERN =
  /^(?:你好|您好|嗨|哈喽|早安|早上好|上午好|中午好|下午好|晚上好|晚安|在吗|在不在|谢谢(?:你|您|啦)?|多谢|感谢(?:你|您)?|辛苦了|拜拜|再见|好的|好哒|收到|明白|ok|okay|hi|hello|hey|good\s+(?:morning|afternoon|evening|night)|thanks|thank\s+you|bye|got\s+it)[!！?？。.,，~～\s]*$/iu;

const TIMEZONE_SUFFIX_PATTERN = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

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

const computeWeekBounds = (logicalToday: string, startOfWeek: 0 | 1): { start: string; end: string } => {
  const [year, month, day] = logicalToday.split('-').map(Number);
  const anchor = new Date(Date.UTC(year, month - 1, day));
  const diffToStart = (anchor.getUTCDay() - startOfWeek + 7) % 7;
  const start = new Date(Date.UTC(year, month - 1, day - diffToStart)).toISOString().slice(0, 10);
  const end = new Date(Date.UTC(year, month - 1, day - diffToStart + 6)).toISOString().slice(0, 10);
  return { start, end };
};

/**
 * 基于确定性中英文规则检测用户输入的情绪风险等级。
 */
export const detectEmotionLevel = (input: string): AgentEmotionLevel => {
  const normalized = typeof input === 'string' ? input.trim() : '';
  if (!normalized) {
    return 'neutral';
  }

  if (
    !CRISIS_EXEMPT_CONTEXT_PATTERN.test(normalized)
    && CRISIS_PATTERNS.some((pattern) => pattern.test(normalized))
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

const stripAmbiguousTargetTokens = (text: string): string => text
  // 去掉礼貌引导词、指代词、泛型对象词、目标时间偏移值、通用字段词、动作词与标点，检查是否仍存在具体目标名。
  .replace(/(?:重命名|改名)(?:为|成)[^，。！？\n]{1,12}/gu, '')
  .replace(/(?:请|麻烦|帮我|替我|给我|帮忙|顺便|把|将|给|对|这个啥|那个啥|这个|那个|这条|那条|这项|那项|这份|那份|那篇|这篇|刚才那个|刚才那条|上面那个|上面那条|前面那个|上面那篇|刚才那篇|第[一二三四五六七八九十\d]+条|最后一条|刚才|上面|前面|它|它们|一下|了吧|掉|了|的|吧|啊|呀|呢|啥)/gu, '')
  .replace(/(?:(?:到|至)?(?:今天|明天|后天|大后天|昨天|前天|本周|下周|上周|这周|下下周|下个月|这周末|下周末)?(?:周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天])|(?:到|至)?(?:今天|明天|后天|大后天|昨天|前天|上周|本周|下周|这周|周末|月底|月初)|(?:[一二两三四五六七八九十\d]+)\s*(?:天|日|周|星期|礼拜|个月|小时|分钟))/gu, '')
  .replace(/(?:任务|待办|代办|事项|记录|笔记|日记|习惯|计划|日程|内容|东西|条目|标题|时间|日期|状态|备注|描述)/gu, '')
  .replace(/(?:删除|删掉|删|去掉|移除|清空|取消|修改|改一改|改动|改掉|改到|改|调整|更新|重命名|编辑|标记完成|标记|完成|顺延|推迟|延后|往后推|后推|往前挪|往后挪|挪到|挪一下|挪|改期|提前)/gu, '')
  .replace(/\b(?:please|help\s+me|delete|remove|drop|clear|cancel|edit|modify|update|rename|change|this|that|it|these|those|the|a|an|task|todo|note|item|record|habit|entry|one)\b/giu, '')
  .replace(/[\s,，。！？!?:：;；、/\\|()[\]{}<>《》"'“”‘’~～`]+/gu, '');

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

  const residual = stripAmbiguousTargetTokens(normalizedInput);
  if (residual.length === 0) {
    return true;
  }

  // 若包含明确指代词（如“刚才那个”“这个”“that”）但残留仅剩长度 1 的虚词，仍视为歧义无目标命令。
  if (DEICTIC_TARGET_PATTERN.test(normalizedInput) && residual.length <= 1) {
    return true;
  }

  return false;
};

const buildClarificationPrompt = (normalizedInput: string): AgentClarificationPrompt => {
  const isDeleteIntent = /(?:删除|删掉|删了|去掉|移除|清空|取消|\b(?:delete|remove|drop|clear|cancel)\b)/iu.test(
    normalizedInput,
  );

  if (isDeleteIntent) {
    return {
      question: '你希望删除哪一条具体记录？请补充名称或从下面方式中选择：',
      options: [
        '告诉我要删除的具体任务/笔记名称',
        '先列出最近相关记录让我选择',
        '暂不删除，取消本次操作',
      ],
    };
  }

  return {
    question: '你希望修改哪一条具体记录，以及想要改成什么内容？',
    options: [
      '补充要修改的具体目标名称和调整内容',
      '先列出最近相关记录让我选择',
      '暂不修改，取消本次操作',
    ],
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
    return {
      route: 'clarify_first',
      clarificationPrompt: buildClarificationPrompt(normalized),
    };
  }

  // 3. 简单寒暄/致谢直接走 fast_path。
  if (GREETING_OR_CHITCHAT_ONLY_PATTERN.test(normalized)) {
    return {
      route: 'fast_path',
      ...(emotionLevel === 'distressed'
        ? { fastPathGuidance: DISTRESSED_FAST_PATH_GUIDANCE }
        : emotionLevel === 'stressed'
          ? { fastPathGuidance: STRESSED_FAST_PATH_GUIDANCE }
          : {}),
    };
  }

  // 4. 命中个人数据域、记忆/规律/精力预算或具体读写动作时进入 agent_loop。
  const hasPersonalDomain = PERSONAL_DOMAIN_PATTERN.test(normalized);
  const hasPersonalPossessive = PERSONAL_POSSESSIVE_OR_QUERY_PATTERN.test(normalized);
  const hasPersonalStateReflection = PERSONAL_STATE_REFLECTION_PATTERN.test(normalized);
  const hasPersonalDateScheduleCue = hasPersonalDateSchedule(normalized);
  const hasBoundAction = hasBoundViewTarget(options.activeViewContext)
    && DESTRUCTIVE_OR_EDIT_VERB_PATTERN.test(normalized);
  const isGeneralHowTo = GENERIC_QUESTION_HOWTO_PATTERN.test(normalized)
    && !hasPersonalDomain
    && !hasPersonalPossessive
    && !hasPersonalDateScheduleCue;
  const hasConcreteWriteIntent = !isGeneralHowTo && CONCRETE_WRITE_INTENT_PATTERN.test(normalized);

  if (
    hasPersonalDomain ||
    hasPersonalPossessive ||
    hasPersonalStateReflection ||
    hasPersonalDateScheduleCue ||
    hasBoundAction ||
    hasConcreteWriteIntent
  ) {
    return { route: 'agent_loop' };
  }

  // 多轮连续对话中的后续非寒暄提问（即使省略了“我/我的”代词），统一保持在 agent_loop 以防丢失工具能力。
  if (options.hasHistory === true) {
    return { route: 'agent_loop' };
  }

  // 5. 纯闲聊/情绪倾诉/通用知识问答走 fast_path。
  return {
    route: 'fast_path',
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
  const nowIso = typeof params.nowIso === 'string' && params.nowIso.trim().length > 0
    ? params.nowIso.trim()
    : new Date().toISOString();
  const circadianWindow = params.circadianWindow ?? getCircadianWindow(nowIso);
  const emotionLevel = params.emotionLevel ?? 'neutral';
  const view = params.activeViewContext;
  const dayStartHour = normalizeDayStartHour(params.dayStartHour);
  const startOfWeek: 0 | 1 = params.startOfWeek === 0 ? 0 : 1;
  const { localDateTime, weekdayLabel, timeZone, dateObj } = formatLocalDateTimeSummary(nowIso);
  const logicalToday = formatLocalDateFromIso(dateObj, dayStartHour);
  const weekBounds = computeWeekBounds(logicalToday, startOfWeek);

  const lines = [
    '[动态运行上下文]',
    `- 当前时间: ${nowIso}`,
    `- 本地时间: ${localDateTime} ${weekdayLabel} (${timeZone})`,
    `- 逻辑今日: ${logicalToday} (换日点 ${String(dayStartHour).padStart(2, '0')}:00)`,
    `- 本周区间: ${weekBounds.start} ~ ${weekBounds.end} (周起始: ${startOfWeek === 0 ? '周日' : '周一'})`,
    `- 昼夜时段: ${circadianWindow} (${CIRCADIAN_WINDOW_LABELS[circadianWindow]})`,
    `- 情绪状态: ${emotionLevel}`,
  ];

  if (view) {
    lines.push(`- 当前视图路由: ${view.route}`);
    if (view.selectedDate?.trim()) {
      lines.push(`- 选中日期: ${view.selectedDate.trim()}`);
    }
    if (view.selectedTaskId?.trim()) {
      lines.push(`- 选中任务ID: ${view.selectedTaskId.trim()}`);
    }
    if (view.selectedNotePath?.trim()) {
      lines.push(`- 选中笔记路径: ${view.selectedNotePath.trim()}`);
    }
    if (view.selectedRange) {
      lines.push(`- 选中日期范围: ${view.selectedRange.start} ~ ${view.selectedRange.end}`);
    }
    if (view.extra && Object.keys(view.extra).length > 0) {
      const extraText = Object.entries(view.extra)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(', ');
      lines.push(`- 视图附加状态: ${extraText}`);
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
    dynamicTailContext,
    ...(routing.fastPathGuidance ? { fastPathGuidance: routing.fastPathGuidance } : {}),
  };
};
