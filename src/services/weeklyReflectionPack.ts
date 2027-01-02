import type { DBData, ReflectionLetter } from '../types';
import type {
  AIReflectionCoverage,
  AIReflectionLastWeek,
  AIReflectionLastWeekAudit,
  ReflectionPackDomain,
  WeeklyReflectionPack,
  WeeklyReflectionPackOptions,
} from '../types/ai';
import {
  summarizeSleepTrend,
  summarizeWaterTrend,
  summarizeDietTrend,
} from './wellnessTrends';
import { truncateUtf16Safe } from '../shared/textTruncate';
import { buildTaskRangeSummary } from './recurringTaskRangeSummary';
import { computeTaskCompletionStats, sumSafePositive, toSafePositiveNumber } from '../utils/numberSanitize';
import { diffCalendarDaysUtc, isValidCalendarDate } from '../utils/logicalDate';

export type {
  WeeklyReflectionPack,
  WeeklyReflectionPackOptions,
  ReflectionPackDomain,
};

const roundCoverage = (ratio: number): number =>
  Math.min(1, Math.max(0, Math.round(ratio * 100) / 100));

const countDistinctDaysInWeek = (dates: string[], weekStart: string, weekEnd: string): number =>
  new Set(
    dates.filter(
      (date) =>
        typeof date === 'string'
        && isValidCalendarDate(date)
        && date >= weekStart
        && date <= weekEnd,
    ),
  ).size;

// ---- 反思信统计数字回验层（评测线#8 防复发）----
// 只核对「频次/均值类 + 锚点词明确」的数字：pack 侧正则从本周汇总文本提取期望值，
// letter 侧正则从信件观察文本提取模型写的数字，两者不符才算差异。
// 白名单集中在此定义便于扩充；锚点在 pack 摘要中不存在时跳过（防误伤）。

interface ReflectionNumberClaim {
  /** 差异清单条目的人类可读名称。 */
  label: string;
  sourceSummary: 'sleepSummary' | 'waterSummary' | 'dietSummary';
  /** 从 weekPack 对应 summary 文本提取期望值（捕获组 1 = 数字）。 */
  packPattern: RegExp;
  /** 从信件观察文本提取模型写的数字（每个分支恰好 1 个捕获组）。 */
  letterPattern: RegExp;
}

const REFLECTION_NUMBER_CLAIMS: readonly ReflectionNumberClaim[] = [
  {
    label: '凌晨0点后入睡天数',
    sourceSummary: 'sleepSummary',
    packPattern: /凌晨\s*0\s*点后入睡\s*(\d+)\s*天/,
    letterPattern: /凌晨[^。；，,！!\n前]{0,12}?入睡[^。；，,！!\n]{0,8}?(\d+)\s*天|(?<!\d)0?[0-4][:：]\d{2}\s*(?:后|以后|之后|才)[^。；，,！!\n前]{0,6}?入睡[^。；，,！!\n]{0,8}?(\d+)\s*天/,
  },
  {
    label: '少于7小时天数',
    sourceSummary: 'sleepSummary',
    packPattern: /少于\s*7\s*小时\s*(\d+)\s*天/,
    letterPattern: /少于\s*7\s*小时[^。；，,！!\n]{0,8}?(\d+)\s*天/,
  },
  {
    label: '饮水达标天数',
    sourceSummary: 'waterSummary',
    packPattern: /达标\s*(\d+)\s*天/,
    letterPattern: /(?<![未没不无非])达标[^。；，,！!\n]{0,8}?(\d+)\s*天/,
  },
  {
    label: '平均饮水量',
    sourceSummary: 'waterSummary',
    packPattern: /平均摄入量\s*(\d+)\s*ml/,
    letterPattern: /(?:平均|日均)[^。；，,！!\n]{0,10}?(\d+)\s*(?:ml|毫升)/,
  },
  {
    label: '早餐记录天数',
    sourceSummary: 'dietSummary',
    packPattern: /早餐有记录\s*(\d+)\s*天/,
    letterPattern: /早餐[^。；，,！!\n]{0,10}?(\d+)\s*天/,
  },
  {
    label: '午餐记录天数',
    sourceSummary: 'dietSummary',
    packPattern: /午餐有记录\s*(\d+)\s*天/,
    letterPattern: /午餐[^。；，,！!\n]{0,10}?(\d+)\s*天/,
  },
  {
    label: '晚餐记录天数',
    sourceSummary: 'dietSummary',
    packPattern: /晚餐有记录\s*(\d+)\s*天/,
    letterPattern: /晚餐[^。；，,！!\n]{0,10}?(\d+)\s*天/,
  },
  {
    label: '加餐次数',
    sourceSummary: 'dietSummary',
    packPattern: /加餐\s*(\d+)\s*次/,
    letterPattern: /加餐[^。；，,！!\n]{0,8}?(\d+)\s*次/,
  },
];

const CLAIM_NEGATION_PREFIX_PATTERN = /(?:未|没(?:有)?|不|无|非|未曾|还没|并未|并没有|漏|缺)$/;
const CLAIM_NEGATION_GAP_PATTERN = /(?:未|没(?:有)?|不|漏|缺|无|非|未曾|还没|并未|并没有|少记|少打|少喝|少吃|少睡)/;

const isNegatedClaimMatch = (
  text: string,
  match: RegExpMatchArray,
  checkGapNegation: boolean,
): boolean => {
  const index = match.index ?? 0;
  const prefix = text.slice(Math.max(0, index - 4), index);
  if (CLAIM_NEGATION_PREFIX_PATTERN.test(prefix)) {
    return true;
  }
  if (!checkGapNegation) {
    return false;
  }
  const fullMatch = match[0];
  const captured = match.slice(1).find((group) => group !== undefined) ?? '';
  const digitPos = captured ? fullMatch.lastIndexOf(captured) : fullMatch.length;
  const gapText = fullMatch.slice(0, Math.max(0, digitPos))
    .replace(/不少于|至少/g, '');
  return CLAIM_NEGATION_GAP_PATTERN.test(gapText);
};

const extractFirstClaimNumber = (
  text: string,
  pattern: RegExp,
  options?: { filterNegation?: boolean },
): number | null => {
  const globalPattern = new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  );
  const filterNegation = options?.filterNegation === true;
  for (const match of text.matchAll(globalPattern)) {
    if (filterNegation && isNegatedClaimMatch(text, match, true)) {
      continue;
    }
    const captured = match.slice(1).find((group) => group !== undefined);
    if (captured === undefined) {
      continue;
    }
    const value = Number.parseInt(captured, 10);
    if (Number.isFinite(value)) {
      return value;
    }
  }
  return null;
};

/**
 * 对信件文本中白名单内的统计数字做 weekPack 重算核对。
 * 返回差异清单（每条「锚点名 + 信件数字 + 重算数字」）；相符或无可核对数字时为空。
 * 纯函数：weeklyReflectionPack 的导入面保持主进程可安全导入。
 */
export const verifyReflectionLetterNumbers = (
  letterText: string,
  weekPack: WeeklyReflectionPack,
): string[] => {
  const mismatches: string[] = [];
  for (const claim of REFLECTION_NUMBER_CLAIMS) {
    const expected = extractFirstClaimNumber(weekPack[claim.sourceSummary], claim.packPattern);
    if (expected === null) {
      // pack 摘要没有该锚点数据（如该维度无记录），无法核对，跳过防误伤。
      continue;
    }
    const actual = extractFirstClaimNumber(letterText, claim.letterPattern, {
      filterNegation: true,
    });
    if (actual === null || actual === expected) {
      continue;
    }
    mismatches.push(
      `${claim.label}：信件写 ${actual}，本周数据重算为 ${expected}`,
    );
  }
  return mismatches;
};

const resolveLastWeekReflection = (
  snapshot: DBData,
  weekStart: string,
): ReflectionLetter | undefined => {
  if (!isValidCalendarDate(weekStart)) {
    return undefined;
  }
  // 上一份复盘 = 窗口终点严格早于当前窗口起点的最近一封（窗口不重叠）；
  // 对自然周存量信与旧的 weekStart 比较等价，滚动窗口下可排除与本次窗口重叠的近期信。
  const activeLetters = (snapshot.reflectionLetters ?? []).filter(
    (letter) =>
      !letter.deletedAt
      && isValidCalendarDate(letter.weekStart)
      && isValidCalendarDate(letter.weekEnd)
      && letter.weekStart <= letter.weekEnd
      && letter.weekEnd < weekStart,
  );

  return activeLetters.reduce<ReflectionLetter | undefined>(
    (latest, letter) => (!latest || letter.weekEnd > latest.weekEnd ? letter : latest),
    undefined,
  );
};

const resolveLastWeekTaskStatus = (
  snapshot: DBData,
  lastLetter: ReflectionLetter,
): AIReflectionLastWeek['taskStatus'] => {
  const confirmedTaskId =
    lastLetter.suggestedAction.confirmedTaskId
    ?? lastLetter.suggestedAction.previousConfirmedTaskId;
  if (!confirmedTaskId) {
    return 'missing';
  }

  const task = snapshot.tasks.find((item) => item.id === confirmedTaskId);
  if (!task || task.deletedAt) {
    return 'missing';
  }

  return task.status === 'completed' ? 'completed' : 'open';
};

const isTaskCreateRollbackPayload = (
  undoPayload: unknown,
  confirmedTaskId: string,
): boolean => {
  if (!undoPayload || typeof undoPayload !== 'object' || Array.isArray(undoPayload)) {
    return false;
  }

  const payload = undoPayload as Record<string, unknown>;
  return payload.kind === 'create-rollback'
    && payload.domain === 'task'
    && payload.recordId === confirmedTaskId;
};

const getEffectiveReflectionActionTitle = (
  action: ReflectionLetter['suggestedAction'],
): string => (
  action.status === 'rewritten' && action.rewrittenTitle
    ? action.rewrittenTitle
    : action.title
);

const resolveLastWeekAudit = (
  snapshot: DBData,
  lastLetter: ReflectionLetter,
): AIReflectionLastWeekAudit => {
  const actionTitle = getEffectiveReflectionActionTitle(lastLetter.suggestedAction);
  const actionStatus = lastLetter.suggestedAction.status;
  const directConfirmedTaskId = lastLetter.suggestedAction.confirmedTaskId;
  const previousConfirmedTaskId = lastLetter.suggestedAction.previousConfirmedTaskId;
  const confirmedTaskId = directConfirmedTaskId ?? previousConfirmedTaskId;
  const confirmed = directConfirmedTaskId
    ? (actionStatus === 'confirmed' || actionStatus === 'rewritten')
    : Boolean(previousConfirmedTaskId);

  if (!confirmed || !confirmedTaskId) {
    return {
      total: 1,
      confirmedCount: 0,
      completedCount: 0,
      notDoneItems: [actionTitle],
      aiUndoneItems: [],
    };
  }

  const task = snapshot.tasks.find((item) => item.id === confirmedTaskId);
  const resolvedTitle = !directConfirmedTaskId && task?.title?.trim()
    ? task.title.trim()
    : actionTitle;
  if (task && !task.deletedAt) {
    return {
      total: 1,
      confirmedCount: 1,
      completedCount: task.status === 'completed' ? 1 : 0,
      notDoneItems: task.status === 'completed' ? [] : [resolvedTitle],
      aiUndoneItems: [],
    };
  }

  const aiUndone = (snapshot.aiActionExecutions ?? []).some((execution) => (
    Boolean(execution.undoneAt)
    && !execution.clearedAt
    && isTaskCreateRollbackPayload(execution.undoPayload, confirmedTaskId)
  ));

  return {
    total: 1,
    confirmedCount: 1,
    completedCount: 0,
    notDoneItems: aiUndone ? [] : [resolvedTitle],
    aiUndoneItems: aiUndone ? [resolvedTitle] : [],
  };
};

const REFLECTION_EXCLUDED_DOMAIN_MARKER = '（本次复盘已按用户要求排除该维度）';

const ALL_REFLECTION_PACK_DOMAINS: readonly ReflectionPackDomain[] = [
  'task',
  'focus',
  'sleep',
  'diet',
  'water',
  'habit',
  'journal',
];

const REFLECTION_EXCLUSION_CUE_PATTERN =
  /(别提|别写|不要提|不要写|不要出现|别出现|不要包括|别包括|不要涉及|不要复盘|不提|排除|忽略|跳过)/g;

const REFLECTION_WHITELIST_PATTERN =
  /(?:只|仅)(?:看|写|提|复盘|分析|聊|保留|关注|统计)(?![了过完着])([^。！？；，,\n]+)/g;

const REFLECTION_SCOPE_RESET_PATTERN =
  /(?:但是|不过|可是|而是|只要|但|而|另外|顺便|顺带|(?:，|,)\s*(?=(?:正常(?:写|看|提|复盘|分析|保留)?|照常|保留|只(?:看|写|提|复盘|分析|聊|保留|关注|统计)|仅(?:看|写|提|复盘|分析|聊|保留|关注|统计)|重点(?:看|写|提|复盘|分析)|可以(?:提|写|聊|复盘)|多聊聊|聊聊|分析一下|帮我看)))/;

// 饮食排除按拍板规则连带饮水（同域）；其余维度一一对应。
const REFLECTION_DOMAIN_KEYWORDS: {
  domain: ReflectionPackDomain;
  aliases: ReflectionPackDomain[];
  keywords: string[];
}[] = [
  {
    domain: 'diet',
    aliases: ['water'],
    keywords: [
      '饮食', '吃饭', '三餐', '早饭', '早餐', '午饭', '午餐', '晚饭', '晚餐',
      '宵夜', '加餐', '夜宵', '热量', '卡路里', '忌口', '食堂', '外卖',
    ],
  },
  {
    domain: 'water',
    aliases: [],
    keywords: ['饮水', '喝水', '补水', '喝了多少水', '水分'],
  },
  {
    domain: 'sleep',
    aliases: [],
    keywords: ['睡眠', '睡觉', '入睡', '早睡', '熬夜', '起床', '午睡', '作息', '失眠', '晚睡'],
  },
  {
    domain: 'focus',
    aliases: [],
    keywords: ['专注', '番茄钟', '番茄', '心流', '沉浸'],
  },
  {
    domain: 'habit',
    aliases: [],
    keywords: ['习惯', '打卡'],
  },
  {
    domain: 'task',
    aliases: [],
    keywords: ['任务', '待办', '清单', '逾期', '截止', '完成率'],
  },
  {
    domain: 'journal',
    aliases: [],
    keywords: ['日记', '随笔', '今日记录', '每日总结', '复盘笔记'],
  },
];

const findMentionedReflectionDomains = (
  text: string,
  includeAliases: boolean,
): ReflectionPackDomain[] => {
  const matched = new Set<ReflectionPackDomain>();
  for (const entry of REFLECTION_DOMAIN_KEYWORDS) {
    if (!entry.keywords.some((keyword) => text.includes(keyword))) continue;
    matched.add(entry.domain);
    if (includeAliases) {
      for (const alias of entry.aliases) matched.add(alias);
    }
  }
  return [...matched];
};

const textMentionsAnyExcludedDomain = (
  text: string,
  excludedSet: ReadonlySet<ReflectionPackDomain>,
): boolean => {
  if (!text || excludedSet.size === 0) return false;
  for (const entry of REFLECTION_DOMAIN_KEYWORDS) {
    if (!excludedSet.has(entry.domain)) continue;
    if (entry.keywords.some((keyword) => text.includes(keyword))) return true;
    for (const alias of entry.aliases) {
      const aliasEntry = REFLECTION_DOMAIN_KEYWORDS.find((item) => item.domain === alias);
      if (aliasEntry?.keywords.some((keyword) => text.includes(keyword))) return true;
    }
  }
  return false;
};

// 评测 F13 数据侧排除：用户在请求里否定某领域（如「别提我的饮食、饮水、睡眠」）或
// 用白名单限定（如「只复盘任务和专注」）时，反思周数据包不带被排除维度的真实数据进提示词。
// 仅在句末标点或转折/正向限定处重置否定作用域，避免逗号/顿号切碎多项排除列表。
export const detectReflectionExcludedDomains = (text: string): ReflectionPackDomain[] => {
  if (!text.trim()) return [];
  const excluded = new Set<ReflectionPackDomain>();
  const whitelisted = new Set<ReflectionPackDomain>();

  for (const sentence of text.split(/[。！？；\n]/)) {
    const trimmedSentence = sentence.trim();
    if (!trimmedSentence) continue;

    // 1) 正向白名单（「只复盘任务和专注」/「仅看睡眠」），跳过被否定前缀修饰的白名单（如「不要只复盘任务」）
    for (const match of trimmedSentence.matchAll(REFLECTION_WHITELIST_PATTERN)) {
      const matchIndex = match.index ?? 0;
      const beforeMatch = trimmedSentence.slice(Math.max(0, matchIndex - 4), matchIndex);
      if (/(?:不要|不必|不用|无需|不能|不可|并非|不是|别|勿|不)\s*$/.test(beforeMatch)) {
        continue;
      }
      const body = match[1] ?? '';
      const domains = findMentionedReflectionDomains(body, true);
      for (const domain of domains) whitelisted.add(domain);
    }

    // 2) 否定排除：按转折或正向重置词切段，保持顿号/逗号/和列举的否定作用域
    for (const clause of trimmedSentence.split(REFLECTION_SCOPE_RESET_PATTERN)) {
      const cueMatches = [...clause.matchAll(REFLECTION_EXCLUSION_CUE_PATTERN)];
      if (cueMatches.length === 0) continue;
      for (let i = 0; i < cueMatches.length; i += 1) {
        const currentCue = cueMatches[i];
        const start = (currentCue.index ?? 0) + currentCue[0].length;
        const end = i + 1 < cueMatches.length
          ? (cueMatches[i + 1].index ?? clause.length)
          : clause.length;
        const afterCue = clause.slice(start, end);
        const afterParts = afterCue.split(/[，,]/);
        const afterDomains = new Set<ReflectionPackDomain>();
        for (let partIndex = 0; partIndex < afterParts.length; partIndex += 1) {
          const part = afterParts[partIndex] ?? '';
          // G2-S-05: 逗号后的分句若不含否定词且含有保留/正向谓语（如「日记正常保留」），在此截断否定作用域。
          if (
            partIndex > 0
            && !/(?:别|不要|不提|不写|排除|忽略|跳过|不看|不聊|不分析|不涉及|不包括)/.test(part)
            && /(?:正常|照常|保留|照旧|继续(?:写|看|提|复盘|分析|保留)?|可以(?:提|写|聊|复盘|保留)|照样)/.test(part)
          ) {
            break;
          }
          for (const domain of findMentionedReflectionDomains(part, true)) {
            afterDomains.add(domain);
          }
        }
        if (afterDomains.size > 0) {
          for (const domain of afterDomains) excluded.add(domain);
          continue;
        }
        // 后置否定（如「日记先别写进去」「任务部分请忽略」「补水部分忽略」）只回看紧邻前一逗号分句
        const beforeCue = clause.slice(0, currentCue.index ?? 0);
        const lastCommaIdx = Math.max(beforeCue.lastIndexOf('，'), beforeCue.lastIndexOf(','));
        const localBefore = lastCommaIdx >= 0 ? beforeCue.slice(lastCommaIdx + 1) : beforeCue;
        for (const domain of findMentionedReflectionDomains(localBefore, true)) {
          excluded.add(domain);
        }
      }
    }
  }

  if (whitelisted.size > 0) {
    for (const domain of ALL_REFLECTION_PACK_DOMAINS) {
      if (!whitelisted.has(domain)) {
        excluded.add(domain);
      }
    }
  }

  return [...excluded];
};

export const buildWeeklyReflectionPack = (
  snapshot: DBData,
  options: WeeklyReflectionPackOptions,
): WeeklyReflectionPack => {
  const { weekStart, weekEnd } = options;
  const includeJournalExcerpts = options.includeJournalExcerpts === true;
  const excludedDomains = Array.from(new Set(options.excludedDomains ?? []));
  const excludedSet = new Set<ReflectionPackDomain>(excludedDomains);
  const effectiveWaterExcluded = excludedSet.has('water') || excludedSet.has('diet');
  const hasValidWindow =
    isValidCalendarDate(weekStart)
    && isValidCalendarDate(weekEnd)
    && weekStart <= weekEnd;
  const windowSpanDays = hasValidWindow
    ? Math.max(1, (diffCalendarDaysUtc(weekStart, weekEnd) ?? 6) + 1)
    : 7;

  const rangeTasks = (!hasValidWindow || excludedSet.has('task'))
    ? { total: 0, completed: 0, skipped: 0 }
    : buildTaskRangeSummary(snapshot, { startDate: weekStart, endDate: weekEnd });
  const taskStats = computeTaskCompletionStats(rangeTasks);
  const taskCompletionRate = taskStats.completionRate;

  const weekFocusLogs = (!hasValidWindow || excludedSet.has('focus'))
    ? []
    : (snapshot.focusLogs ?? []).filter(
      (log) => !log.deletedAt
        && typeof log.date === 'string'
        && isValidCalendarDate(log.date)
        && log.date >= weekStart
        && log.date <= weekEnd
        && toSafePositiveNumber(log.duration) > 0,
    );
  const focusTotalMinutes = sumSafePositive(weekFocusLogs.map((log) => log.duration));
  const focusDays = new Set(weekFocusLogs.map((log) => log.date)).size;

  const activeHabitIds = new Set(
    (!hasValidWindow || excludedSet.has('habit'))
      ? []
      : (snapshot.habits ?? [])
        .filter((habit) => !habit.deletedAt && !habit.archived)
        .map((habit) => habit.id),
  );
  const weekHabitRecords = (!hasValidWindow || excludedSet.has('habit'))
    ? []
    : (snapshot.habitRecords ?? []).filter(
      (record) => !record.deletedAt
        && activeHabitIds.has(record.habitId)
        && record.completed
        && typeof record.date === 'string'
        && isValidCalendarDate(record.date)
        && record.date >= weekStart
        && record.date <= weekEnd,
    );
  const habitDays = new Set(weekHabitRecords.map((record) => record.date)).size;

  const journalEntries = (!hasValidWindow || excludedSet.has('journal'))
    ? []
    : Object.entries(snapshot.journals ?? {})
      .filter(
        ([date, journal]) =>
          isValidCalendarDate(date)
          && date >= weekStart
          && date <= weekEnd
          && journal !== null
          && typeof journal === 'object'
          && !Array.isArray(journal)
          && typeof journal.lifeLog === 'string'
          && journal.lifeLog.trim().length > 0,
      )
      .map(([date, journal]) => ({
        date,
        length: journal.lifeLog.length,
        ...(includeJournalExcerpts ? { excerpt: truncateUtf16Safe(journal.lifeLog, 120) } : {}),
      }))
      .sort((left, right) => left.date.localeCompare(right.date));

  const trendOptions = {
    startDate: weekStart,
    ...(snapshot.settings?.schedule?.dayStartHour !== undefined
      ? { dayStartHour: snapshot.settings.schedule.dayStartHour }
      : {}),
  };
  const sleepSummary = excludedSet.has('sleep')
    ? { summary: REFLECTION_EXCLUDED_DOMAIN_MARKER }
    : summarizeSleepTrend(hasValidWindow ? (snapshot.sleepRecords ?? []) : [], weekEnd, undefined, trendOptions);
  const waterSummary = effectiveWaterExcluded
    ? { summary: REFLECTION_EXCLUDED_DOMAIN_MARKER }
    : summarizeWaterTrend(hasValidWindow ? (snapshot.waterRecords ?? []) : [], weekEnd, undefined, trendOptions);
  const dietSummary = excludedSet.has('diet')
    ? { summary: REFLECTION_EXCLUDED_DOMAIN_MARKER }
    : summarizeDietTrend(hasValidWindow ? (snapshot.dietRecords ?? []) : [], weekEnd, undefined, trendOptions);

  const memoryCardTitles = (snapshot.aiMemoryCards ?? [])
    .filter((card) => card.status === 'active' && !card.deletedAt)
    .map((card) => card.title)
    .filter((title) => !textMentionsAnyExcludedDomain(title, excludedSet));

  const lastLetter = resolveLastWeekReflection(snapshot, weekStart);
  const rawLastWeekConfirmedTaskId = lastLetter
    ? (lastLetter.suggestedAction.confirmedTaskId ?? lastLetter.suggestedAction.previousConfirmedTaskId)
    : undefined;
  let lastWeek: AIReflectionLastWeek | null = lastLetter
    ? {
      letterId: lastLetter.id,
      actionTitle: getEffectiveReflectionActionTitle(lastLetter.suggestedAction),
      actionStatus: lastLetter.suggestedAction.status,
      ...(rawLastWeekConfirmedTaskId ? { confirmedTaskId: rawLastWeekConfirmedTaskId } : {}),
      taskStatus: resolveLastWeekTaskStatus(snapshot, lastLetter),
      audit: resolveLastWeekAudit(snapshot, lastLetter),
    }
    : null;
  if (lastWeek && excludedSet.size > 0) {
    if (textMentionsAnyExcludedDomain(lastWeek.actionTitle, excludedSet)) {
      lastWeek = null;
    } else {
      lastWeek = {
        ...lastWeek,
        audit: {
          ...lastWeek.audit,
          notDoneItems: lastWeek.audit.notDoneItems.filter(
            (item) => !textMentionsAnyExcludedDomain(item, excludedSet),
          ),
          aiUndoneItems: lastWeek.audit.aiUndoneItems.filter(
            (item) => !textMentionsAnyExcludedDomain(item, excludedSet),
          ),
        },
      };
    }
  }

  const coverage: AIReflectionCoverage = {
    task: (!hasValidWindow || excludedSet.has('task')) ? 0 : roundCoverage(rangeTasks.total > 0 ? 1 : 0),
    focus: (!hasValidWindow || excludedSet.has('focus')) ? 0 : roundCoverage(focusDays / windowSpanDays),
    sleep: (!hasValidWindow || excludedSet.has('sleep'))
      ? 0
      : roundCoverage(
        countDistinctDaysInWeek(
          (snapshot.sleepRecords ?? []).filter((record) => !record.deletedAt).map((record) => record.date),
          weekStart,
          weekEnd,
        ) / windowSpanDays,
      ),
    diet: (!hasValidWindow || excludedSet.has('diet'))
      ? 0
      : roundCoverage(
        countDistinctDaysInWeek(
          (snapshot.dietRecords ?? []).filter((record) => !record.deletedAt).map((record) => record.date),
          weekStart,
          weekEnd,
        ) / windowSpanDays,
      ),
    water: (!hasValidWindow || effectiveWaterExcluded)
      ? 0
      : roundCoverage(
        countDistinctDaysInWeek(
          (snapshot.waterRecords ?? [])
            .filter((record) => !record.deletedAt && Number.isFinite(record.amount) && record.amount > 0)
            .map((record) => record.date),
          weekStart,
          weekEnd,
        ) / windowSpanDays,
      ),
    habit: (!hasValidWindow || excludedSet.has('habit')) ? 0 : roundCoverage(habitDays / windowSpanDays),
    journal: (!hasValidWindow || excludedSet.has('journal')) ? 0 : roundCoverage(journalEntries.length / windowSpanDays),
  };

  const derivedFrom: string[] = [];
  if (!excludedSet.has('task')) {
    derivedFrom.push('tasks');
  }
  if (!excludedSet.has('focus') && focusDays > 0) {
    derivedFrom.push('focusLogs');
  }
  if (!excludedSet.has('sleep') && coverage.sleep > 0) {
    derivedFrom.push('sleepRecords');
  }
  if (!excludedSet.has('diet') && coverage.diet > 0) {
    derivedFrom.push('dietRecords');
  }
  if (!effectiveWaterExcluded && coverage.water > 0) {
    derivedFrom.push('waterRecords');
  }
  if (!excludedSet.has('habit') && coverage.habit > 0) {
    derivedFrom.push('habitRecords');
  }
  if (!excludedSet.has('journal') && journalEntries.length > 0) {
    derivedFrom.push('journals');
  }
  if (memoryCardTitles.length > 0) {
    derivedFrom.push('aiMemoryCards');
  }

  return {
    weekStart,
    weekEnd,
    coverage,
    derivedFrom,
    taskSummary: excludedSet.has('task')
      ? REFLECTION_EXCLUDED_DOMAIN_MARKER
      : `本周任务 ${taskStats.total} 项，完成 ${taskStats.completed} 项，跳过 ${taskStats.skipped} 项，完成率 ${taskCompletionRate}%`,
    focusSummary: excludedSet.has('focus')
      ? REFLECTION_EXCLUDED_DOMAIN_MARKER
      : focusTotalMinutes > 0
        ? `本周专注 ${focusTotalMinutes} 分钟（约 ${(focusTotalMinutes / 60).toFixed(1)} 小时），覆盖 ${focusDays} 天`
        : '本周没有专注记录',
    sleepSummary: sleepSummary.summary,
    dietSummary: dietSummary.summary,
    waterSummary: waterSummary.summary,
    habitSummary: excludedSet.has('habit')
      ? REFLECTION_EXCLUDED_DOMAIN_MARKER
      : weekHabitRecords.length > 0
        ? `本周习惯打卡 ${weekHabitRecords.length} 次，覆盖 ${habitDays} 天`
        : '本周没有习惯打卡记录',
    journalMeta: {
      count: journalEntries.length,
      entries: journalEntries,
    },
    memoryCardTitles,
    lastWeek,
    excludedDomains,
  };
};
