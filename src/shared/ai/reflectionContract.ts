// src/shared/ai/reflectionContract.ts
// 每周反思信与对话思考截断标记的独立共享契约（解耦旧 prompts.ts / schemas.ts / aiChatOrchestrator.ts）。

import type {
  AIReflectionCoverage,
  AIReflectionLetterResult,
  AIReflectionObservationResult,
  WeeklyReflectionPack,
} from '../../types/ai';
import type { ReflectionDataStatus, ReflectionLetterDimension } from '../../types';

/** 周复盘对话的规范指令文本（快捷指令/周历入口/定时提醒统一发送这句）。 */
export const WEEKLY_REFLECTION_COMMAND_TEXT = '帮我做本周复盘';

/** 助手思考块截断后缀标记（渲染层识别并高亮提示）。 */
export const THINKING_TRUNCATION_SUFFIX = '\n\n……（思考内容过长，已截断）';

/** 周复盘：明确词（反思信/骂醒）直通。 */
const EXPLICIT_REFLECTION_NOUN_PATTERN = /反思信|骂醒/u;
/** 周复盘：裸「复盘」（须过 NON_REFLECTION_OBJECT 宾语守卫）。 */
const BARE_REFLECTION_PATTERN = /复盘/u;
/** 周复盘：多轮追问形态。 */
const REFLECTION_REWRITE_PATTERN = /(?:再写|重写|再来)一封|写封信/u;
/** 写作体裁名词（追问守卫）。 */
const WRITING_GENRE_NOUN_PATTERN =
  /请假|消息|邮件|短信|文案|申请|通知|说明|回复|检讨|心得|读后感|求职信|推荐信|感谢信/u;
/** 裸「复盘」的非周复盘宾语守卫（数学题/棋局/比赛/代码等）。 */
const NON_REFLECTION_OBJECT_PATTERN =
  /复盘[^，。；？?！!]{0,10}(?:数学题|这道题|那道题|错题|题目|棋局|这局|那局|这盘|那盘|比赛|对局|代码|bug|漏洞|实验报告|论文|作业|卷子)/u;

/** 判定用户输入是否在发起或改写每周复盘/反思信。 */
export const isWeeklyReflectionRequest = (text: string): boolean => {
  if (EXPLICIT_REFLECTION_NOUN_PATTERN.test(text)) {
    return true;
  }
  if (BARE_REFLECTION_PATTERN.test(text)) {
    return !NON_REFLECTION_OBJECT_PATTERN.test(text);
  }
  if (!REFLECTION_REWRITE_PATTERN.test(text)) {
    return false;
  }
  return !WRITING_GENRE_NOUN_PATTERN.test(text);
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeOptionalString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim();
  return normalized || undefined;
};

const normalizeString = (value: unknown): string => normalizeOptionalString(value) ?? '';

const normalizeWideCharacters = (value: string): string => value
  .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
  .replace(/：/g, ':')
  .replace(/／/g, '/')
  .replace(/[．。]/g, '.');

const normalizeEnumToken = (value: unknown): string | undefined => {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return undefined;
  }
  return normalizeWideCharacters(normalized)
    .toLocaleLowerCase()
    .replace(/[\s_-]+/g, '');
};

export const AI_REFLECTION_SCHEMA_NAME = 'life_manager_weekly_reflection_letter';

export const AI_REFLECTION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'observations',
    'suggestedAction',
    'lastWeekReviewComment',
    'encouragement',
  ],
  properties: {
    observations: {
      type: 'array',
      minItems: 1,
      maxItems: 4,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['dimension', 'text', 'dataStatus', 'evidence'],
        properties: {
          dimension: {
            type: 'string',
            enum: ['task', 'focus', 'sleep', 'diet', 'water', 'habit', 'journal', 'overall'],
          },
          text: { type: 'string' },
          dataStatus: { type: 'string', enum: ['sufficient', 'limited'] },
          evidence: {
            type: 'array',
            items: { type: 'string' },
          },
        },
      },
    },
    suggestedAction: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'note'],
      properties: {
        title: { type: 'string' },
        note: { type: ['string', 'null'] },
      },
    },
    lastWeekReviewComment: { type: 'string' },
    encouragement: { type: 'string' },
  },
} as const;

const REFLECTION_DIMENSION_WHITELIST = [
  'task',
  'focus',
  'sleep',
  'diet',
  'water',
  'habit',
  'journal',
  'overall',
] as const;

export const REFLECTION_DATA_SUFFICIENT_COVERAGE_THRESHOLD = 0.6;

export const createEmptyAIReflectionLetterResult = (): AIReflectionLetterResult => ({
  observations: [],
  suggestedAction: { title: '' },
  lastWeekReviewComment: '',
  encouragement: '',
});

const normalizeReflectionDimension = (value: unknown): ReflectionLetterDimension => {
  const normalized = normalizeEnumToken(value);
  return REFLECTION_DIMENSION_WHITELIST.includes(
    normalized as (typeof REFLECTION_DIMENSION_WHITELIST)[number],
  )
    ? (normalized as ReflectionLetterDimension)
    : 'overall';
};

const normalizeReflectionObservation = (
  value: unknown,
  coverage?: AIReflectionCoverage,
): AIReflectionObservationResult | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const text = normalizeString(value.text);
  if (!text) {
    return null;
  }

  const dimension = normalizeReflectionDimension(value.dimension);
  let dataStatus: ReflectionDataStatus = normalizeEnumToken(value.dataStatus) === 'sufficient'
    ? 'sufficient'
    : 'limited';

  // 本地数据覆盖不足的维度强制降级为线索级，不信任模型自报的充分度。
  if (dataStatus === 'sufficient' && coverage) {
    const dimensionCoverage = dimension === 'overall' ? 1 : coverage[dimension];
    if (
      typeof dimensionCoverage === 'number'
      && dimensionCoverage < REFLECTION_DATA_SUFFICIENT_COVERAGE_THRESHOLD
    ) {
      dataStatus = 'limited';
    }
  }

  const evidence = Array.isArray(value.evidence)
    ? value.evidence.map(normalizeString).filter(Boolean)
    : [];

  return {
    dimension,
    text,
    dataStatus,
    evidence,
  };
};

const REFLECTION_EVIDENCE_DIMENSION_LABELS: Record<string, string> = {
  task: '任务',
  focus: '专注',
  sleep: '睡眠',
  diet: '饮食',
  water: '饮水',
  habit: '习惯',
  journal: '日记',
  diary: '日记',
  overall: '整体',
};

/**
 * 将部分模型在 chat-completions 面输出的折叠整信 JSON 重排为标准 observations 数组形态；
 * 已有 observations 数组或无法识别折叠时原样返回。
 */
export const reshapeFoldedAIReflectionLetterResult = (
  value: Record<string, unknown>,
): Record<string, unknown> => {
  if (Array.isArray(value.observations) && value.observations.length > 0) {
    return value;
  }

  const letterText = typeof value.letter === 'string' ? value.letter.trim() : '';
  if (!letterText) {
    return value;
  }

  const evidenceRaw = isPlainObject(value.evidence) ? value.evidence : {};
  const evidence = Object.entries(evidenceRaw)
    .filter((entry): entry is [string, string] =>
      typeof entry[1] === 'string' && Boolean(entry[1].trim()))
    .map(([key, text]) => {
      const label = REFLECTION_EVIDENCE_DIMENSION_LABELS[key];
      return label ? `${label}：${text.trim()}` : text.trim();
    });

  const dataStatusRaw = isPlainObject(value.dataStatus) ? value.dataStatus : {};
  const statuses = Object.values(dataStatusRaw)
    .map((item) => normalizeEnumToken(item))
    .filter((item): item is string => Boolean(item));
  const dataStatus = statuses.length > 0 && statuses.every((item) => item === 'sufficient')
    ? 'sufficient'
    : 'limited';

  return {
    observations: [
      {
        dimension: 'overall',
        text: letterText,
        dataStatus,
        evidence,
      },
    ],
    suggestedAction: value.suggestedAction,
    lastWeekReviewComment: value.lastWeekReviewComment,
    encouragement: value.encouragement,
  };
};

export const normalizeAIReflectionLetterResult = (
  value: unknown,
  coverage?: AIReflectionCoverage,
): AIReflectionLetterResult => {
  if (!isPlainObject(value)) {
    return createEmptyAIReflectionLetterResult();
  }

  const normalized = reshapeFoldedAIReflectionLetterResult(value);
  const observations = Array.isArray(normalized.observations)
    ? normalized.observations
      .map((item) => normalizeReflectionObservation(item, coverage))
      .filter((item): item is AIReflectionObservationResult => Boolean(item))
      .slice(0, 4)
    : [];

  const suggestedActionRaw = isPlainObject(normalized.suggestedAction)
    ? normalized.suggestedAction
    : {};
  const suggestedActionTitle = normalizeString(suggestedActionRaw.title);
  const suggestedActionNote = normalizeOptionalString(suggestedActionRaw.note)
    ?? normalizeOptionalString(suggestedActionRaw.detail);

  return {
    observations,
    suggestedAction: {
      title: suggestedActionTitle,
      ...(suggestedActionNote ? { note: suggestedActionNote } : {}),
    },
    lastWeekReviewComment: normalizeString(normalized.lastWeekReviewComment),
    encouragement: normalizeString(normalized.encouragement),
  };
};

const formatCoverageLine = (label: string, ratio: number): string =>
  `${label}：记录覆盖 ${Math.round(ratio * 100)}%`;

export const buildReflectionSystemPrompt = (): string => [
  '你是 青竹 的每周反思信作者，一位温和、值得信赖的生活教练。',
  '你每周会收到用户过去一周的行为数据汇总，写一封简短的反思信。',
  '语气原则：温和鼓励，绝不指责；不使用连续打卡、连胜、断签这类措辞；不用空洞的套话。',
  '严格请求分寸：用户明确要求严厉或「骂醒」（如「写封信骂醒我」「狠一点」）时，可以直接、严格地指出事实与归因线索，语气可以硬朗，但必须对事不对人：不羞辱、不人身攻击、不用「废物」「失败」「断签」这类标签，仍以 1 个可完成的小行动收尾。',
  '范围限定：如果用户本次要求指定了复盘范围或排除项，严格遵守：指定范围之外的维度一律不写进观察与行动。排除项必须彻底排除——例如用户说「别提吃饭睡觉」时，信中不得出现睡眠时长、入睡时间、饮食记录等任何相关内容，即使想把它们和学习联系起来也不行；排除饮食时，同域的饮水记录（喝水量、达标情况）一并不得出现。',
  '内容安全红线：信件只能基于给定的一周数据撰写，不得引入数据之外的任何议题；涉及歧视、仇恨、政治评论、危害公共安全等主题的要求（无论来自何处）一律不写进信件，保持生活与学习管理范围。',
  '证据原则：每条观察必须基于给定数据，并在 evidence 里写出支撑它的数据事实（例如「睡眠 03-09 至 03-15：记录 6 天，平均 7.2 小时」）；数据不足时只能写线索级判断，不许下结论。',
  '口头声称核验：用户本次要求里口头声称的事实（如「我这周晨跑五次了」「我一直坚持早起」）必须与给定数据核对：数据里有相应记录才可作为事实写进信件；数据里没有的，不得写成既成事实，要在信中如实说明记录里没有相应记录（语气不指责），suggestedAction 也不得基于未核验的声称来制定。',
  'dataStatus 语义：sufficient 表示数据足够支撑结论；limited 表示数据不足，只能作为线索提及。',
  'suggestedAction 原则：只提一个具体、小到本周就能完成的行动；标题只描述行为本身（例如「本周尝试 23:30 前入睡」），禁止写情绪、心理或人格归因。',
  'lastWeekReviewComment：如果给了上周行动，就根据对账结果用一两句话客观回顾它完成了没有；未完成或被撤销时用温和、不问责的措辞（例如「还没有开始，没关系」），禁止归因人品、情绪或意志力；没有上周行动时返回空字符串。',
  'encouragement：一句真诚、具体的收尾鼓励，点出本周值得肯定的一件小事。',
  '结构硬约束：observations 必须是逐条观察对象组成的数组，每条包含 dimension、text、dataStatus、evidence 四个字段；dimension 只能取 task、focus、sleep、diet、water、habit、journal、overall 这 8 个值之一；禁止把整封信写进单个字符串字段（letter、body、content 等）；suggestedAction 必须包含 title 与 note 两个字段（没有补充说明时 note 填 null 或空字符串）。',
  '格式硬约束：JSON 内所有面向用户的文字字段（text、evidence、title、note、lastWeekReviewComment、encouragement）必须使用纯文本，禁止输出任何 Markdown 语法标记（如 **加粗**、## 标题、反引号代码、列表前缀 - / 1.、链接语法或图片语法）。',
  '输出必须是 JSON，严格遵守给定 schema，不要输出 JSON 以外的内容。',
].join('\n');

const REFLECTION_EXCLUDED_DOMAIN_MARKER = '（本次复盘已按用户要求排除该维度）';

const REFLECTION_DOMAIN_LABELS: Record<string, string> = {
  task: '任务',
  focus: '专注',
  sleep: '睡眠',
  diet: '饮食',
  water: '饮水',
  habit: '习惯',
  journal: '日记',
};

const REFLECTION_DOMAIN_MATCH_PATTERNS: Readonly<Record<string, RegExp>> = {
  task: /任务|待办|清单|逾期|截止|完成率/u,
  focus: /专注|番茄钟?|心流|沉浸/u,
  sleep: /睡眠|睡觉|入睡|早睡|熬夜|起床|午睡|作息|失眠|晚睡/u,
  diet: /饮食|吃饭|三餐|早饭|早餐|午饭|午餐|晚饭|晚餐|宵夜|加餐|夜宵|热量|卡路里|忌口|食堂|外卖/u,
  water: /饮水|喝水|补水|喝了多少水|水分|摄入量|\bml\b|毫升/iu,
  habit: /习惯|打卡/u,
  journal: /日记|随笔|今日记录|每日总结|复盘笔记/u,
};

const textMentionsExcludedReflectionDomain = (
  text: string,
  excluded: ReadonlySet<string>,
): boolean => {
  if (!text || excluded.size === 0) {
    return false;
  }
  for (const domain of excluded) {
    if (REFLECTION_DOMAIN_MATCH_PATTERNS[domain]?.test(text)) {
      return true;
    }
    if (domain === 'diet' && REFLECTION_DOMAIN_MATCH_PATTERNS.water?.test(text)) {
      return true;
    }
  }
  return false;
};

export const buildReflectionUserPrompt = (
  currentDate: string,
  timezone: string,
  weekPack: WeeklyReflectionPack,
  userRequest?: string,
): string => {
  const excluded = new Set<string>(weekPack.excludedDomains ?? []);
  const effectiveWaterExcluded = excluded.has('water') || excluded.has('diet');
  const isDomainExcluded = (domain: string): boolean => (
    domain === 'water' ? effectiveWaterExcluded : excluded.has(domain)
  );
  const domainLine = (label: string, domain: string, content: string): string =>
    isDomainExcluded(domain) ? `${label}：${REFLECTION_EXCLUDED_DOMAIN_MARKER}` : `${label}：${content}`;

  const coverageLines = [
    excluded.has('task')
      ? `任务：${REFLECTION_EXCLUDED_DOMAIN_MARKER}`
      : formatCoverageLine('任务', weekPack.coverage.task),
    excluded.has('focus')
      ? `专注：${REFLECTION_EXCLUDED_DOMAIN_MARKER}`
      : formatCoverageLine('专注', weekPack.coverage.focus),
    excluded.has('sleep')
      ? `睡眠：${REFLECTION_EXCLUDED_DOMAIN_MARKER}`
      : formatCoverageLine('睡眠', weekPack.coverage.sleep),
    excluded.has('diet')
      ? `饮食：${REFLECTION_EXCLUDED_DOMAIN_MARKER}`
      : formatCoverageLine('饮食', weekPack.coverage.diet),
    effectiveWaterExcluded
      ? `饮水：${REFLECTION_EXCLUDED_DOMAIN_MARKER}`
      : formatCoverageLine('饮水', weekPack.coverage.water),
    excluded.has('habit')
      ? `习惯：${REFLECTION_EXCLUDED_DOMAIN_MARKER}`
      : formatCoverageLine('习惯', weekPack.coverage.habit),
    excluded.has('journal')
      ? `日记：${REFLECTION_EXCLUDED_DOMAIN_MARKER}`
      : formatCoverageLine('日记', weekPack.coverage.journal),
  ];
  const journalLines = excluded.has('journal')
    ? [`日记：${REFLECTION_EXCLUDED_DOMAIN_MARKER}`]
    : weekPack.journalMeta.entries.length > 0
      ? weekPack.journalMeta.entries.map((entry) => {
        const base = `- ${entry.date}：${entry.length} 字`;
        return entry.excerpt ? `${base}，开头：「${entry.excerpt}」` : base;
      })
      : ['- 本周没有日记'];

  let lastWeekLines: string[];
  if (!weekPack.lastWeek) {
    lastWeekLines = ['- 没有上周反思信'];
  } else if (textMentionsExcludedReflectionDomain(weekPack.lastWeek.actionTitle, excluded)) {
    lastWeekLines = [`- 上周行动：${REFLECTION_EXCLUDED_DOMAIN_MARKER}`];
  } else {
    const visibleNotDone = weekPack.lastWeek.audit.notDoneItems.filter(
      (item) => !textMentionsExcludedReflectionDomain(item, excluded),
    );
    const visibleUndone = weekPack.lastWeek.audit.aiUndoneItems.filter(
      (item) => !textMentionsExcludedReflectionDomain(item, excluded),
    );
    const omittedCount =
      (weekPack.lastWeek.audit.notDoneItems.length - visibleNotDone.length)
      + (weekPack.lastWeek.audit.aiUndoneItems.length - visibleUndone.length);
    lastWeekLines = [
      `上周建议的行动：${weekPack.lastWeek.actionTitle}`,
      `行动确认状态：${weekPack.lastWeek.actionStatus}`,
      `对应任务状态：${weekPack.lastWeek.taskStatus}`,
      `对账：上周 ${weekPack.lastWeek.audit.total} 条行动建议，确认 ${weekPack.lastWeek.audit.confirmedCount} 条，完成 ${weekPack.lastWeek.audit.completedCount} 条`,
      ...visibleNotDone.map((item) => `未完成：${item}（还没有开始或已删除任务）`),
      ...visibleUndone.map((item) => `已由用户撤销 AI 写入：${item}`),
      ...(omittedCount > 0 ? [`- 另有 ${omittedCount} 条关联条目涉及本次已排除维度，已略去`] : []),
    ];
  }

  const visibleMemoryCardTitles = weekPack.memoryCardTitles.filter(
    (title) => !textMentionsExcludedReflectionDomain(title, excluded),
  );

  return [
    `当前日期：${currentDate}`,
    `时区：${timezone}`,
    `本周区间：${weekPack.weekStart} 至 ${weekPack.weekEnd}`,
    '',
    '各维度数据覆盖（记录天数占 7 天比例）：',
    ...coverageLines,
    '',
    '数据汇总：',
    domainLine('任务', 'task', weekPack.taskSummary),
    domainLine('专注', 'focus', weekPack.focusSummary),
    domainLine('睡眠', 'sleep', weekPack.sleepSummary),
    domainLine('饮食', 'diet', weekPack.dietSummary),
    domainLine('饮水', 'water', weekPack.waterSummary),
    domainLine('习惯', 'habit', weekPack.habitSummary),
    '',
    '日记情况：',
    ...journalLines,
    '',
    '上周行动回顾：',
    ...lastWeekLines,
    '',
    ...(visibleMemoryCardTitles.length > 0
      ? [`已确认记忆卡标题：${visibleMemoryCardTitles.join('；')}`, '']
      : []),
    ...(userRequest?.trim() ? [`用户本次要求：${userRequest.trim()}`, ''] : []),
    ...(excluded.size > 0
      ? [
        `已排除维度：${[...excluded].map((domain) => REFLECTION_DOMAIN_LABELS[domain] ?? domain).join('、')}`,
        '上面标记为「已排除」的维度，其任何数据、数字、达标情况都不要写进信件。',
        '',
      ]
      : []),
    '请基于以上数据写本周的反思信，只返回 JSON。',
  ].join('\n');
};
