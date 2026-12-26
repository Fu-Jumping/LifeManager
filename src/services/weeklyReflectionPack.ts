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
import { sumSafePositive, toSafePositiveNumber } from '../utils/numberSanitize';
import { isValidCalendarDate } from '../utils/logicalDate';

export type {
  WeeklyReflectionPack,
  WeeklyReflectionPackOptions,
  ReflectionPackDomain,
};

const roundCoverage = (ratio: number): number => Math.round(ratio * 100) / 100;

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
    letterPattern: /凌晨[^。；\n前]{0,12}?入睡[^。；\n]{0,8}?(\d+)\s*天|(?<!\d)0?[0-4][:：]\d{2}\s*(?:后|以后|之后|才)[^。；\n前]{0,6}?入睡[^。；\n]{0,8}?(\d+)\s*天/,
  },
  {
    label: '少于7小时天数',
    sourceSummary: 'sleepSummary',
    packPattern: /少于\s*7\s*小时\s*(\d+)\s*天/,
    letterPattern: /少于\s*7\s*小时[^。；\n]{0,8}?(\d+)\s*天/,
  },
  {
    label: '饮水达标天数',
    sourceSummary: 'waterSummary',
    packPattern: /达标\s*(\d+)\s*天/,
    letterPattern: /达标[^。；\n]{0,8}?(\d+)\s*天/,
  },
  {
    label: '平均饮水量',
    sourceSummary: 'waterSummary',
    packPattern: /平均摄入量\s*(\d+)\s*ml/,
    letterPattern: /(?:平均|日均)[^。；\n]{0,10}?(\d+)\s*(?:ml|毫升)/,
  },
  {
    label: '早餐记录天数',
    sourceSummary: 'dietSummary',
    packPattern: /早餐有记录\s*(\d+)\s*天/,
    letterPattern: /早餐[^。；\n]{0,10}?(\d+)\s*天/,
  },
  {
    label: '午餐记录天数',
    sourceSummary: 'dietSummary',
    packPattern: /午餐有记录\s*(\d+)\s*天/,
    letterPattern: /午餐[^。；\n]{0,10}?(\d+)\s*天/,
  },
  {
    label: '晚餐记录天数',
    sourceSummary: 'dietSummary',
    packPattern: /晚餐有记录\s*(\d+)\s*天/,
    letterPattern: /晚餐[^。；\n]{0,10}?(\d+)\s*天/,
  },
  {
    label: '加餐次数',
    sourceSummary: 'dietSummary',
    packPattern: /加餐\s*(\d+)\s*次/,
    letterPattern: /加餐[^。；\n]{0,8}?(\d+)\s*次/,
  },
];

const extractFirstClaimNumber = (text: string, pattern: RegExp): number | null => {
  const globalPattern = new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  );
  for (const match of text.matchAll(globalPattern)) {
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
    const actual = extractFirstClaimNumber(letterText, claim.letterPattern);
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
  // 上一份复盘 = 窗口终点严格早于当前窗口起点的最近一封（窗口不重叠）；
  // 对自然周存量信与旧的 weekStart 比较等价，滚动窗口下可排除与本次窗口重叠的近期信。
  const activeLetters = (snapshot.reflectionLetters ?? []).filter(
    (letter) => !letter.deletedAt && letter.weekEnd < weekStart,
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
  const confirmedTaskId = lastLetter.suggestedAction.confirmedTaskId;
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
  const confirmedTaskId = lastLetter.suggestedAction.confirmedTaskId;
  const confirmed = (actionStatus === 'confirmed' || actionStatus === 'rewritten')
    && Boolean(confirmedTaskId);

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
  if (task && !task.deletedAt) {
    return {
      total: 1,
      confirmedCount: 1,
      completedCount: task.status === 'completed' ? 1 : 0,
      notDoneItems: task.status === 'completed' ? [] : [actionTitle],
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
    notDoneItems: aiUndone ? [] : [actionTitle],
    aiUndoneItems: aiUndone ? [actionTitle] : [],
  };
};

const REFLECTION_EXCLUSION_CUE_PATTERN =
  /(别提|别写|不要提|不要写|不要出现|别出现|不要包括|别包括|不要涉及|不要复盘|不提|排除|忽略|跳过)/;

// 饮食排除按拍板规则连带饮水（同域）；其余维度一一对应。
const REFLECTION_DOMAIN_KEYWORDS: {
  domain: ReflectionPackDomain;
  aliases: ReflectionPackDomain[];
  keywords: string[];
}[] = [
  { domain: 'diet', aliases: ['water'], keywords: ['饮食', '吃饭', '三餐'] },
  { domain: 'water', aliases: [], keywords: ['饮水', '喝水', '补水'] },
  { domain: 'sleep', aliases: [], keywords: ['睡眠', '睡觉', '入睡'] },
  { domain: 'focus', aliases: [], keywords: ['专注'] },
  { domain: 'habit', aliases: [], keywords: ['习惯', '打卡'] },
  { domain: 'task', aliases: [], keywords: ['任务'] },
  { domain: 'journal', aliases: [], keywords: ['日记'] },
];

// 评测 F13 数据侧排除：用户在请求里否定某领域（如「别提我的饮食」）时，
// 反思周数据包不带该维度的真实数据进提示词。按子句（句读切分）同现匹配
// 否定线索词与领域词；误判方向保守——漏判只是维持现状，不会误删数据。
export const detectReflectionExcludedDomains = (text: string): ReflectionPackDomain[] => {
  if (!text.trim()) return [];
  const excluded = new Set<ReflectionPackDomain>();
  for (const clause of text.split(/[。！？；，、\n]/)) {
    if (!REFLECTION_EXCLUSION_CUE_PATTERN.test(clause)) continue;
    for (const entry of REFLECTION_DOMAIN_KEYWORDS) {
      if (!entry.keywords.some((keyword) => clause.includes(keyword))) continue;
      excluded.add(entry.domain);
      for (const alias of entry.aliases) excluded.add(alias);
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
  const excludedDomains = options.excludedDomains ?? [];

  const rangeTasks = buildTaskRangeSummary(snapshot, { startDate: weekStart, endDate: weekEnd });
  const taskCompletionRate = rangeTasks.total > 0
    ? Math.round((rangeTasks.completed / rangeTasks.total) * 100)
    : 0;

  const weekFocusLogs = (snapshot.focusLogs ?? []).filter(
    (log) => !log.deletedAt
      && log.date >= weekStart
      && log.date <= weekEnd
      && toSafePositiveNumber(log.duration) > 0,
  );
  const focusTotalMinutes = sumSafePositive(weekFocusLogs.map((log) => log.duration));
  const focusDays = new Set(weekFocusLogs.map((log) => log.date)).size;

  const activeHabitIds = new Set(
    (snapshot.habits ?? [])
      .filter((habit) => !habit.deletedAt && !habit.archived)
      .map((habit) => habit.id),
  );
  const weekHabitRecords = (snapshot.habitRecords ?? []).filter(
    (record) => !record.deletedAt
      && activeHabitIds.has(record.habitId)
      && record.completed
      && record.date >= weekStart
      && record.date <= weekEnd,
  );
  const habitDays = new Set(weekHabitRecords.map((record) => record.date)).size;

  const journalEntries = Object.entries(snapshot.journals ?? {})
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
  const sleepSummary = summarizeSleepTrend(snapshot.sleepRecords ?? [], weekEnd, undefined, trendOptions);
  const waterSummary = summarizeWaterTrend(snapshot.waterRecords ?? [], weekEnd, undefined, trendOptions);
  const dietSummary = summarizeDietTrend(snapshot.dietRecords ?? [], weekEnd, undefined, trendOptions);

  const memoryCardTitles = (snapshot.aiMemoryCards ?? [])
    .filter((card) => card.status === 'active' && !card.deletedAt)
    .map((card) => card.title);

  const lastLetter = resolveLastWeekReflection(snapshot, weekStart);
  const lastWeek: AIReflectionLastWeek | null = lastLetter
    ? {
      letterId: lastLetter.id,
      actionTitle: getEffectiveReflectionActionTitle(lastLetter.suggestedAction),
      actionStatus: lastLetter.suggestedAction.status,
      ...(lastLetter.suggestedAction.confirmedTaskId
        ? { confirmedTaskId: lastLetter.suggestedAction.confirmedTaskId }
        : {}),
      taskStatus: resolveLastWeekTaskStatus(snapshot, lastLetter),
      audit: resolveLastWeekAudit(snapshot, lastLetter),
    }
    : null;

  const coverage: AIReflectionCoverage = {
    task: roundCoverage(rangeTasks.total > 0 ? 1 : 0),
    focus: roundCoverage(focusDays / 7),
    sleep: roundCoverage(
      countDistinctDaysInWeek(
        (snapshot.sleepRecords ?? []).filter((record) => !record.deletedAt).map((record) => record.date),
        weekStart,
        weekEnd,
      ) / 7,
    ),
    diet: roundCoverage(
      countDistinctDaysInWeek(
        (snapshot.dietRecords ?? []).filter((record) => !record.deletedAt).map((record) => record.date),
        weekStart,
        weekEnd,
      ) / 7,
    ),
    water: roundCoverage(
      countDistinctDaysInWeek(
        (snapshot.waterRecords ?? [])
          .filter((record) => !record.deletedAt && Number.isFinite(record.amount) && record.amount > 0)
          .map((record) => record.date),
        weekStart,
        weekEnd,
      ) / 7,
    ),
    habit: roundCoverage(habitDays / 7),
    journal: roundCoverage(journalEntries.length / 7),
  };

  const derivedFrom = ['tasks'];
  if (focusDays > 0) {
    derivedFrom.push('focusLogs');
  }
  if (coverage.sleep > 0) {
    derivedFrom.push('sleepRecords');
  }
  if (coverage.diet > 0) {
    derivedFrom.push('dietRecords');
  }
  if (coverage.water > 0) {
    derivedFrom.push('waterRecords');
  }
  if (coverage.habit > 0) {
    derivedFrom.push('habitRecords');
  }
  if (journalEntries.length > 0) {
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
    taskSummary: `本周任务 ${rangeTasks.total} 项，完成 ${rangeTasks.completed} 项，跳过 ${rangeTasks.skipped} 项，完成率 ${taskCompletionRate}%`,
    focusSummary: focusTotalMinutes > 0
      ? `本周专注 ${focusTotalMinutes} 分钟（约 ${(focusTotalMinutes / 60).toFixed(1)} 小时），覆盖 ${focusDays} 天`
      : '本周没有专注记录',
    sleepSummary: sleepSummary.summary,
    dietSummary: dietSummary.summary,
    waterSummary: waterSummary.summary,
    habitSummary: weekHabitRecords.length > 0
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
