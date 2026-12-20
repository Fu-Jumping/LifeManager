import type {
  AIAssistantContextEvidence,
  AIAssistantContextPack,
  AIAssistantCitation,
  AIAssistantRecallConfidence,
  AIAssistantRecallDominantSource,
  AIAssistantEntrySource,
  AIAssistantRecallResult,
  AIMemoryCard,
  AIMemoryEvidenceSourceType,
} from '../types/ai';
import type { DBData, Task } from '../types';
import { isCourseVisibleInSemester } from '../shared/courseVisibility';
import { resolveSemesterWeekNumber } from '../utils/semesterWeek';
import type { RecallDateRange } from '../shared/ai/recallDateRange';
import type { AIAssistantNoteEvidenceInput } from '../types/ai';
import {
  buildWellnessTrendWindow,
  summarizeDietTrend,
  summarizeSleepTrend,
  summarizeWaterTrend,
} from './wellnessTrends';
import { getTaskDateRangeViews } from './recurringTaskRangeSummary';
import { formatLocalDateFromIso } from '../utils/logicalDate';

const takeNonDeletedMemories = (cards: AIMemoryCard[]): AIMemoryCard[] =>
  cards.filter((card) => !card.deletedAt);

const tokenizeQuery = (value: string): string[] => {
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return [];
  }

  const tokens = new Set<string>([normalized]);
  normalized
    .split(/[\s,.;:!?/\\|()[\]{}-]+/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2)
    .forEach((item) => tokens.add(item));

  if (!normalized.includes(' ')) {
    for (let index = 0; index < normalized.length - 1; index += 1) {
      tokens.add(normalized.slice(index, index + 2));
    }
  }

  return [...tokens];
};

const parseSortableDate = (value?: string): number => {
  if (!value) {
    return 0;
  }

  const match = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    return 0;
  }

  return Number(`${match[1]}${match[2]}${match[3]}`);
};

const ACADEMIC_TASK_HINT_PATTERN = /课程|作业|考试|测验|复习|预习|实验|论文|课堂|导师|老师|quiz|exam|homework|assignment|course|lecture|review|notes|lab|paper|thesis|study/i;

const normalizeText = (value?: string | null): string => value?.trim().toLowerCase() ?? '';

const resolveTaskDate = (
  task: DBData['tasks'][number],
  dayStartHour?: number,
): string =>
  task.planDate
  ?? task.startDate
  ?? formatLocalDateFromIso(task.updatedAt, dayStartHour);

const isStudyTask = (task: DBData['tasks'][number]): boolean =>
  task.scene === 'study'
  || ACADEMIC_TASK_HINT_PATTERN.test(`${task.title} ${task.description ?? ''}`);

// AI-11：明确区分「无学期上下文 (null)」与「开课前 (0)」，避免开课前误放行全学期课表。
const getSemesterWeekByDate = (
  activeDate: string | undefined,
  semester: DBData['semesters'][number] | undefined,
  startOfWeek: 0 | 1 = 1,
): number | null => {
  if (!activeDate || !semester) {
    return null;
  }

  const week = resolveSemesterWeekNumber(semester.startDate, activeDate, startOfWeek);
  if (week === null) {
    return null;
  }
  return week < 1 ? 0 : week;
};

const getCurrentSemester = (
  semesters: DBData['semesters'],
  activeDate: string | undefined,
  startOfWeek: 0 | 1 = 1,
): DBData['semesters'][number] | undefined => {
  const activeSemesters = semesters.filter((semester) => !semester.deletedAt);
  const currentFlagged = activeSemesters.find((semester) => semester.isCurrent);
  if (currentFlagged) {
    const flaggedWeek = getSemesterWeekByDate(activeDate, currentFlagged, startOfWeek);
    if (flaggedWeek !== null && flaggedWeek >= 1 && flaggedWeek <= currentFlagged.totalWeeks) {
      return currentFlagged;
    }
  }
  const matchingSemester = activeSemesters.find((semester) => {
    const week = getSemesterWeekByDate(activeDate, semester, startOfWeek);
    return week !== null && week >= 1 && week <= semester.totalWeeks;
  });
  if (matchingSemester) {
    return matchingSemester;
  }

  return currentFlagged ?? activeSemesters[0];
};

const isCourseScheduleActiveInWeek = (
  schedule: DBData['courses'][number]['schedule'][number],
  currentWeekNumber: number | null,
): boolean => {
  if (currentWeekNumber === null) {
    return true;
  }
  if (currentWeekNumber <= 0) {
    return false;
  }

  if (currentWeekNumber < schedule.startWeek || currentWeekNumber > schedule.endWeek) {
    return false;
  }

  if (schedule.weekType === 'odd' && currentWeekNumber % 2 === 0) {
    return false;
  }

  if (schedule.weekType === 'even' && currentWeekNumber % 2 !== 0) {
    return false;
  }

  return true;
};

const formatWeekdayLabel = (dayOfWeek: number): string => {
  switch (dayOfWeek) {
    case 1:
      return '周一';
    case 2:
      return '周二';
    case 3:
      return '周三';
    case 4:
      return '周四';
    case 5:
      return '周五';
    case 6:
      return '周六';
    case 7:
      return '周日';
    default:
      return `周${dayOfWeek}`;
  }
};

const MEAL_TYPE_LABELS: Record<string, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '加餐',
};

const formatMealTypeLabel = (type: string): string => MEAL_TYPE_LABELS[type] ?? type;

// 能力#8：饮食证据摘要补餐次/时间/花费，统一中文；时间/花费缺失时省略片段，菜名必含。
const buildDietEvidenceSummary = (record: DBData['dietRecords'][number]): string => {
  const costPart = typeof record.cost === 'number' ? `（花费 ${record.cost} 元）` : '';
  return [formatMealTypeLabel(record.type), record.time, record.name]
    .filter(Boolean)
    .join(' ') + costPart;
};

const buildCourseScheduleDigest = (
  course: DBData['courses'][number],
  currentWeekNumber: number | null,
): string => {
  if (currentWeekNumber === 0) {
    return '尚未开课';
  }
  const relevantSchedules = course.schedule.filter((schedule) =>
    isCourseScheduleActiveInWeek(schedule, currentWeekNumber));
  const schedules = (relevantSchedules.length > 0 ? relevantSchedules : course.schedule)
    .slice(0, 2)
    .map((schedule) => [
      formatWeekdayLabel(schedule.dayOfWeek),
      `${schedule.startTime}-${schedule.endTime}`,
      schedule.location ?? course.defaultLocation ?? '',
    ].filter(Boolean).join(' '))
    .join('；');

  return schedules || '课表待补充';
};

const getCourseKeywords = (
  course: DBData['courses'][number],
): string[] => [
  course.name,
  course.teacher ?? '',
].map((item) => normalizeText(item))
  .filter((item) => item.length >= 2);

const findRelatedStudyTasks = (
  course: DBData['courses'][number],
  tasks: DBData['tasks'],
  activeCourseCount: number,
): DBData['tasks'] => {
  const studyTasks = tasks.filter((task) =>
    !task.deletedAt
    && task.status !== 'completed'
    && isStudyTask(task));
  const keywords = getCourseKeywords(course);
  const matches = studyTasks.filter((task) => {
    const haystack = normalizeText(`${task.title} ${task.description ?? ''}`);
    return keywords.some((keyword) => haystack.includes(keyword));
  });

  if (matches.length > 0) {
    return matches.slice(0, 3);
  }

  if (activeCourseCount === 1) {
    return studyTasks.slice(0, 3);
  }

  return [];
};

const findCourseReviewHighlights = (
  course: DBData['courses'][number],
  reviews: DBData['weeklyReviews'],
): string[] => {
  const keywords = getCourseKeywords(course);

  return reviews
    .filter((review) => !review.deletedAt)
    .map((review) => {
      const reviewText = `${review.content}\n${review.nextWeekPlan}`;
      const haystack = normalizeText(reviewText);
      if (!keywords.some((keyword) => haystack.includes(keyword))) {
        return '';
      }

      const preferredText = review.nextWeekPlan?.trim() || review.content.trim();
      return preferredText.slice(0, 120);
    })
    .filter(Boolean)
    .slice(0, 2);
};

const buildAcademicContextSupport = (
  snapshot: DBData,
  activeDate: string | undefined,
): {
  summaryLines: string[];
  evidence: AIAssistantContextEvidence[];
} => {
  const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
  const currentSemester = getCurrentSemester(snapshot.semesters, activeDate, startOfWeek);
  const currentWeekNumber = getSemesterWeekByDate(activeDate, currentSemester, startOfWeek);
  const activeCourses = snapshot.courses
    .filter((course) => isCourseVisibleInSemester(course, currentSemester, snapshot.semesters));
  const dayStartHour = snapshot.settings?.schedule?.dayStartHour;
  const openStudyTasks = snapshot.tasks
    .filter((task) =>
      !task.deletedAt
      && task.status !== 'completed'
      && isStudyTask(task))
    .slice()
    .sort((left, right) => {
      const dateDiff = parseSortableDate(resolveTaskDate(left, dayStartHour))
        - parseSortableDate(resolveTaskDate(right, dayStartHour));
      if (dateDiff !== 0) {
        return dateDiff;
      }

      return right.updatedAt.localeCompare(left.updatedAt);
    });
  const overdueStudyTasks = activeDate
    ? openStudyTasks.filter((task) => resolveTaskDate(task, dayStartHour) < activeDate)
    : [];
  const upcomingStudyTasks = activeDate
    ? openStudyTasks.filter((task) => resolveTaskDate(task, dayStartHour) >= activeDate)
    : openStudyTasks;
  const summaryLines: string[] = [];
  const evidence: AIAssistantContextEvidence[] = [];
  const academicOverview = [
    currentSemester
      ? `semester ${currentSemester.name}${currentWeekNumber !== null && currentWeekNumber > 0 ? ` week ${currentWeekNumber}` : ''}`
      : 'semester unset',
    `courses ${activeCourses.length}`,
    `open study tasks ${openStudyTasks.length}`,
    overdueStudyTasks.length > 0 ? `overdue ${overdueStudyTasks.length}` : 'overdue 0',
  ].join(' | ');

  summaryLines.push(`academic overview: ${academicOverview}`);
  evidence.push({
    id: 'system:academic-overview',
    sourceType: 'systemSummary',
    sourceId: 'academic-overview',
    title: '学业概览',
    summary: academicOverview,
    ...(activeDate ? { date: activeDate } : {}),
  });

  const studyTaskFocusSummary = [
    upcomingStudyTasks.length > 0
      ? `近期任务 ${upcomingStudyTasks.slice(0, 3).map((task) => task.title).join(' / ')}`
      : '',
    overdueStudyTasks.length > 0
      ? `逾期任务 ${overdueStudyTasks.slice(0, 2).map((task) => task.title).join(' / ')}`
      : '',
  ].filter(Boolean).join(' | ');
  if (studyTaskFocusSummary) {
    summaryLines.push(`study task focus: ${studyTaskFocusSummary}`);
    evidence.push({
      id: 'system:study-task-focus',
      sourceType: 'systemSummary',
      sourceId: 'study-task-focus',
      title: '近期学习任务重点',
      summary: studyTaskFocusSummary,
      ...(activeDate ? { date: activeDate } : {}),
      excerpt: upcomingStudyTasks.slice(0, 3).map((task) => task.title).join('；') || undefined,
    });
  }

  activeCourses
    .map((course) => {
      const relatedTasks = findRelatedStudyTasks(course, snapshot.tasks, activeCourses.length);
      const reviewHighlights = findCourseReviewHighlights(course, snapshot.weeklyReviews);
      const scheduleDigest = buildCourseScheduleDigest(course, currentWeekNumber);
      const courseFocus = [
        `本周课表 ${scheduleDigest}`,
        relatedTasks.length > 0
          ? `关联任务 ${relatedTasks.map((task) => task.title).join(' / ')}`
          : '',
        reviewHighlights.length > 0
          ? `周回顾 ${reviewHighlights.join(' / ')}`
          : '',
      ].filter(Boolean).join(' | ');

      return {
        course,
        courseFocus,
        relatedTaskCount: relatedTasks.length,
        reviewCount: reviewHighlights.length,
      };
    })
    .sort((left, right) => {
      const relevanceDiff =
        (right.relatedTaskCount * 2 + right.reviewCount)
        - (left.relatedTaskCount * 2 + left.reviewCount);
      if (relevanceDiff !== 0) {
        return relevanceDiff;
      }

      return right.course.updatedAt.localeCompare(left.course.updatedAt);
    })
    .slice(0, 3)
    .forEach(({ course, courseFocus }) => {
      if (!courseFocus) {
        return;
      }

      summaryLines.push(`course focus: ${course.name} -> ${courseFocus}`);
      evidence.push({
        id: `system:course-focus:${course.id}`,
        sourceType: 'systemSummary',
        sourceId: `course-focus:${course.id}`,
        title: `${course.name} 推进线索`,
        summary: courseFocus,
        date: formatLocalDateFromIso(course.updatedAt, dayStartHour),
      });
    });

  return {
    summaryLines,
    evidence,
  };
};

const prioritizeHealthRecords = <T extends { date: string }>(
  records: T[],
  activeDate: string | undefined,
  limit: number,
  compare: (left: T, right: T) => number,
): T[] => {
  const sortedRecords = records
    .slice()
    .sort(compare);

  if (!activeDate) {
    return sortedRecords.slice(0, limit);
  }

  const window = buildWellnessTrendWindow(activeDate);
  const inWindow = sortedRecords.filter((record) =>
    record.date >= window.startDate && record.date <= window.endDate);
  const outsideWindow = sortedRecords.filter((record) =>
    record.date < window.startDate || record.date > window.endDate);

  return [...inWindow, ...outsideWindow].slice(0, limit);
};

const getSourcePriority = (evidence: AIAssistantContextEvidence): number => {
  switch (evidence.sourceType) {
    case 'memory':
      return 80;
    case 'weeklyReview':
      return 70;
    case 'course':
      return 60;
    case 'task':
      return 50;
    case 'journal':
      return 40;
    case 'systemSummary':
      return 20;
    case 'sleepRecord':
    case 'dietRecord':
    case 'waterRecord':
      return 30;
    default:
      return 10;
  }
};

const WELLNESS_TREND_QUERY_HINTS = {
  general: /最近|近期|这周|趋势|怎么样/i,
  // 「睡得踏实」「睡得好」「睡眠质量」都是睡眠趋势问法的口语形态——
  // 缺这些词时「哪几天睡得踏实」会错把饮食概览卡排到第一（Q11 错位根因）。
  sleep: /作息|睡眠|睡得|踏实|睡眠质量/i,
  water: /喝水|饮水|补水/i,
  diet: /饮食|吃|进食|早餐|午餐|晚餐|加餐/i,
};

const getWellnessTrendBoost = (
  evidence: AIAssistantContextEvidence,
  normalizedQuery: string,
): number => {
  if (evidence.sourceType !== 'systemSummary') {
    return 0;
  }

  const hasGeneralTrendIntent = WELLNESS_TREND_QUERY_HINTS.general.test(normalizedQuery);

  if (evidence.sourceId === 'wellness-sleep-trend' && WELLNESS_TREND_QUERY_HINTS.sleep.test(normalizedQuery)) {
    return hasGeneralTrendIntent ? 18 : 12;
  }

  if (evidence.sourceId === 'wellness-water-trend' && WELLNESS_TREND_QUERY_HINTS.water.test(normalizedQuery)) {
    return hasGeneralTrendIntent ? 18 : 12;
  }

  if (evidence.sourceId === 'wellness-diet-overview' && WELLNESS_TREND_QUERY_HINTS.diet.test(normalizedQuery)) {
    return hasGeneralTrendIntent ? 18 : 12;
  }

  if (
    hasGeneralTrendIntent
    && (
      evidence.sourceId === 'wellness-sleep-trend'
      || evidence.sourceId === 'wellness-water-trend'
      || evidence.sourceId === 'wellness-diet-overview'
    )
  ) {
    return 4;
  }

  return 0;
};

const scoreEvidence = (
  evidence: AIAssistantContextEvidence,
  normalizedQuery: string,
  queryTokens: string[],
): number => {
  const title = evidence.title.toLowerCase();
  const summary = evidence.summary.toLowerCase();
  const excerpt = evidence.excerpt?.toLowerCase() ?? '';
  const date = evidence.date?.toLowerCase() ?? '';

  let score = 0;
  if (normalizedQuery) {
    if (title.includes(normalizedQuery)) {
      score += 12;
    } else if (summary.includes(normalizedQuery) || excerpt.includes(normalizedQuery)) {
      score += 8;
    }
  }

  queryTokens.forEach((token) => {
    if (!token) {
      return;
    }

    const strongWeight = token.length >= 4 ? 5 : 2;
    if (title.includes(token)) {
      score += strongWeight + 3;
    }
    if (summary.includes(token)) {
      score += strongWeight;
    }
    if (excerpt.includes(token)) {
      score += token.length >= 4 ? 3 : 1;
    }
    if (date.includes(token)) {
      score += 2;
    }
  });

  score += getWellnessTrendBoost(evidence, normalizedQuery);

  return score;
};

const buildCitation = (evidence: AIAssistantContextEvidence): AIAssistantCitation => ({
  evidenceId: evidence.id,
  label: evidence.title,
  sourceType: evidence.sourceType,
  sourceId: evidence.sourceId,
  ...(evidence.date ? { date: evidence.date } : {}),
  ...(evidence.excerpt ? { excerpt: evidence.excerpt } : {}),
});

const getRecallConfidenceLabel = (
  confidence: AIAssistantRecallConfidence,
): string => {
  if (confidence === 'high') {
    return '高可信';
  }

  if (confidence === 'medium') {
    return '中可信';
  }

  return '低可信';
};

const getRecallDominantSourceLabel = (
  dominantSource: AIAssistantRecallDominantSource,
): string => {
  if (dominantSource === 'confirmed-memory') {
    return '已确认记忆';
  }

  if (dominantSource === 'history-only') {
    return '仅历史记录';
  }

  if (dominantSource === 'mixed') {
    return '已确认记忆 + 历史记录';
  }

  return '暂无依据';
};

const buildRecallSummary = (
  matchedEvidence: AIAssistantContextEvidence[],
  memoryEvidence: AIAssistantContextEvidence[],
  historyEvidence: AIAssistantContextEvidence[],
  citations: AIAssistantCitation[],
) => {
  const confirmedMemoryCount = memoryEvidence.length;
  const historyEvidenceCount = historyEvidence.length;
  const dominantSource: AIAssistantRecallDominantSource = matchedEvidence.length === 0
    ? 'none'
    : confirmedMemoryCount > 0 && historyEvidenceCount > 0
      ? 'mixed'
      : confirmedMemoryCount > 0
        ? 'confirmed-memory'
        : 'history-only';
  const confidence: AIAssistantRecallConfidence = dominantSource === 'mixed'
    ? 'high'
    : dominantSource === 'confirmed-memory'
      ? 'medium'
      : dominantSource === 'history-only'
        ? 'low'
        : 'low';

  const rationale = dominantSource === 'mixed'
    ? '以下回答同时参考了已确认记忆与历史记录；已确认记忆代表更稳定的长期事实，历史记录只作为补充推断。'
    : dominantSource === 'confirmed-memory'
      ? '以下回答主要依据已确认记忆，因此更接近你已经确认过的长期事实。'
      : dominantSource === 'history-only'
        ? '当前没有命中已确认记忆，以下回答仅基于历史记录推断。'
        : '当前没有命中可用于回答的已确认记忆或历史记录。';
  const boundaryHint = dominantSource === 'mixed'
    ? '可以把这次结果当作“已确认结论 + 历史补充”的组合回答；如果长期情况已经变化，仍应先更新记忆中心。'
    : dominantSource === 'confirmed-memory'
      ? '这次回答主要来自已确认记忆，可以优先作为稳定结论使用；如果你的习惯已经变化，应先修改对应记忆。'
      : dominantSource === 'history-only'
        ? '这次回答只是根据历史记录做的临时归纳，不应直接视为已确认的长期事实。'
        : '现在还没有足够依据形成可靠回看，需先补充相关记录或确认记忆。';

  return {
    confidence,
    confidenceLabel: getRecallConfidenceLabel(confidence),
    dominantSource,
    dominantSourceLabel: getRecallDominantSourceLabel(dominantSource),
    confirmedMemoryCount,
    historyEvidenceCount,
    citationCount: citations.length,
    rationale,
    boundaryHint,
  };
};

const buildRecallAnswer = (params: {
  matchedEvidence: AIAssistantContextEvidence[];
  memoryEvidence: AIAssistantContextEvidence[];
  historyEvidence: AIAssistantContextEvidence[];
  citations: AIAssistantCitation[];
  dominantSource: AIAssistantRecallDominantSource;
}): string => {
  if (params.matchedEvidence.length === 0) {
    return '没有足够依据：当前没有命中可用于回答的已确认记忆或历史记录。';
  }

  const top = params.matchedEvidence[0];
  const conclusion = `${top.title}：${top.summary}`;
  const supportLine = params.dominantSource === 'confirmed-memory'
    ? '这条结论主要来自已确认记忆。'
    : params.dominantSource === 'history-only'
      ? '这条结论仅基于历史记录推断。'
      : '这条结论由已确认记忆 + 历史记录共同支撑。';
  const layers = [
    params.memoryEvidence.length > 0
      ? `已确认记忆 ${params.memoryEvidence.slice(0, 2).map((item) => item.title).join('；')}`
      : null,
    params.historyEvidence.length > 0
      ? `历史记录 ${params.historyEvidence.slice(0, 3).map((item) => item.title).join('；')}`
      : null,
  ].filter(Boolean).join('；');
  const citationLine = params.citations.length > 0
    ? params.citations
      .slice(0, 3)
      .map((item, index) => `${index + 1}. ${item.label}`)
      .join('；')
    : '无';

  return [
    `结论：${conclusion}`,
    supportLine,
    `依据分层：${layers || '无'}`,
    `引用：${citationLine}`,
  ].join('\n');
};

// 区间直查的快照登记表：build 时记录生成该 pack 的 snapshot（弱引用、不延长生命周期），
// search 带 dateRange 时据此按 range.start/end 直查全库，绕过「近 12 条任务 / 10 条日记」
// 证据池——历史区间的记录如果没进证据池，区间召回会误报「没有找到本地记录」。
// pack 由测试手搓（不经 build）时查不到快照，自动回退为只过滤 pack 证据，行为与旧版一致。
const packSnapshotBySource = new WeakMap<AIAssistantContextPack, DBData>();

export const buildAIAssistantContextPack = (
  snapshot: DBData,
  options: {
    source: AIAssistantEntrySource;
    activeDate?: string;
    memories?: AIMemoryCard[];
    /** 笔记证据（2026-11-17 F4）：调用方异步取回后传入；构建函数保持纯函数。 */
    notes?: AIAssistantNoteEvidenceInput[];
  },
): AIAssistantContextPack => {
  const allMemories = takeNonDeletedMemories(options.memories ?? snapshot.aiMemoryCards ?? []);
  const activeMemories = allMemories.filter((card) => card.status === 'active');
  const evidence: AIAssistantContextEvidence[] = [];
  const activeSemesters = snapshot.semesters.filter((semester) => !semester.deletedAt);
  const semesterNameById = new Map(
    activeSemesters.map((semester) => [semester.id, semester.name]),
  );

  activeMemories.forEach((card) => {
    evidence.push({
      id: `memory:${card.id}`,
      sourceType: 'memory',
      sourceId: card.id,
      title: card.title,
      summary: card.summary,
      ...(card.lastConfirmedAt ? { date: formatLocalDateFromIso(card.lastConfirmedAt, snapshot.settings?.schedule?.dayStartHour) } : {}),
      ...(card.sourceRefs[0]?.excerpt ? { excerpt: card.sourceRefs[0].excerpt } : {}),
      memoryId: card.id,
    });
  });

  // 笔记证据（2026-11-17 F4）：无日期语义，不参与周/月区间过滤
  // （RECALL_DATED_SOURCE_TYPES 不含 note），全库检索与建议上下文可见。
  const noteEvidence = options.notes ?? [];
  noteEvidence.forEach((note) => {
    evidence.push({
      id: `note:${note.path}`,
      sourceType: 'note',
      sourceId: note.path,
      title: note.title,
      summary: note.excerpt,
      excerpt: note.excerpt,
      ...(note.modifiedTime ? { date: formatLocalDateFromIso(note.modifiedTime, snapshot.settings?.schedule?.dayStartHour) } : {}),
    });
  });

  const datedTaskEvidenceSource = options.activeDate
    ? getTaskDateRangeViews(snapshot, {
      startDate: options.activeDate,
      endDate: options.activeDate,
    })
    : [];
  const recentTaskEvidenceSource = snapshot.tasks.filter(
    (task) => !task.deletedAt && task.dateMode !== 'recurring',
  );
  const taskEvidenceSource = [...datedTaskEvidenceSource, ...recentTaskEvidenceSource].reduce<Task[]>(
    (items, task) => {
      if (items.some((existing) => existing.id === task.id)) {
        return items;
      }

      items.push(task);
      return items;
    },
    [],
  );

  taskEvidenceSource
    .slice()
    .sort((left, right) => {
      const studyDiff = Number(isStudyTask(right)) - Number(isStudyTask(left));
      if (studyDiff !== 0) {
        return studyDiff;
      }

      return right.updatedAt.localeCompare(left.updatedAt);
    })
    .slice(0, 12)
    .forEach((task) => {
      const taskDate = task.startDate || task.planDate;
      evidence.push({
        id: `task:${task.id}`,
        sourceType: 'task',
        sourceId: task.id,
        title: task.title,
        summary: [
          task.description,
          task.status,
          taskDate ? `计划 ${taskDate}` : '',
        ].filter(Boolean).join(' | '),
        ...(taskDate ? { date: taskDate } : {}),
      });
    });

  Object.values(snapshot.journals)
    .slice()
    .sort((left, right) => (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''))
    .slice(0, 10)
    .forEach((journal) => {
      if (journal.lifeLog?.trim()) {
        evidence.push({
          id: `journal:${journal.date}:lifeLog`,
          sourceType: 'journal',
          sourceId: `${journal.date}:lifeLog`,
          title: `${journal.date} 日记`,
          summary: journal.lifeLog.trim(),
          date: journal.date,
          excerpt: journal.lifeLog.trim().slice(0, 200),
        });
      }

    });

  snapshot.weeklyReviews
    .filter((review) => !review.deletedAt)
    .slice()
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 6)
    .forEach((review) => {
      evidence.push({
        id: `weekly-review:${review.id}`,
        sourceType: 'weeklyReview',
        sourceId: review.id,
        title: `${review.startDate} ~ ${review.endDate} 周回顾`,
        summary: [review.content, review.nextWeekPlan].filter(Boolean).join('\n\n'),
        date: review.endDate,
        excerpt: review.content.trim().slice(0, 200),
      });
    });

  snapshot.courses
    .filter((course) => !course.deletedAt)
    .slice()
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 10)
    .forEach((course) => {
      const scheduleSummary = course.schedule
        .slice(0, 3)
        .map((item) => [
          formatWeekdayLabel(item.dayOfWeek),
          `${item.startTime}-${item.endTime}`,
          item.location ?? course.defaultLocation ?? '',
        ].filter(Boolean).join(' '))
        .join('；');

      evidence.push({
        id: `course:${course.id}`,
        sourceType: 'course',
        sourceId: course.id,
        title: course.name,
        summary: [
          course.teacher ? `教师 ${course.teacher}` : '',
          course.defaultLocation ? `教室 ${course.defaultLocation}` : '',
          semesterNameById.get(course.semesterId)
            ? `学期 ${semesterNameById.get(course.semesterId)}`
            : '',
          scheduleSummary,
        ].filter(Boolean).join(' | '),
        date: formatLocalDateFromIso(course.updatedAt, snapshot.settings?.schedule?.dayStartHour),
        ...(course.defaultLocation
          ? { excerpt: `默认地点 ${course.defaultLocation}` }
          : {}),
      });
    });

  const academicSupport = buildAcademicContextSupport(snapshot, options.activeDate);
  evidence.push(...academicSupport.evidence);

  const sleepTrend = summarizeSleepTrend(snapshot.sleepRecords, options.activeDate);
  const waterTrend = summarizeWaterTrend(snapshot.waterRecords, options.activeDate);
  const dietTrend = summarizeDietTrend(snapshot.dietRecords, options.activeDate);

  evidence.push(
    {
      id: `system:${sleepTrend.sourceId}`,
      sourceType: 'systemSummary',
      sourceId: sleepTrend.sourceId,
      title: sleepTrend.title,
      summary: sleepTrend.summary,
      date: sleepTrend.date,
      excerpt: sleepTrend.excerpt,
    },
    {
      id: `system:${waterTrend.sourceId}`,
      sourceType: 'systemSummary',
      sourceId: waterTrend.sourceId,
      title: waterTrend.title,
      summary: waterTrend.summary,
      date: waterTrend.date,
      excerpt: waterTrend.excerpt,
    },
    {
      id: `system:${dietTrend.sourceId}`,
      sourceType: 'systemSummary',
      sourceId: dietTrend.sourceId,
      title: dietTrend.title,
      summary: dietTrend.summary,
      date: dietTrend.date,
      excerpt: dietTrend.excerpt,
    },
  );

  prioritizeHealthRecords(
    snapshot.sleepRecords.filter((record) => !record.deletedAt),
    options.activeDate,
    7,
    (left, right) => right.date.localeCompare(left.date),
  )
    .slice(0, 7)
    .forEach((record) => {
      evidence.push({
        id: `sleep:${record.id}`,
        sourceType: 'sleepRecord',
        sourceId: record.id,
        title: `${record.date} 睡眠`,
        summary: `${record.bedTime} - ${record.wakeTime}，时长 ${record.duration} 分钟，自评 ${record.quality}/5`,
        date: record.date,
        ...(record.memo?.trim() ? { excerpt: record.memo.trim().slice(0, 200) } : {}),
      });
    });

  prioritizeHealthRecords(
    snapshot.dietRecords.filter((record) => !record.deletedAt),
    options.activeDate,
    10,
    (left, right) => `${right.date} ${right.time}`.localeCompare(`${left.date} ${left.time}`),
  )
    .slice(0, 10)
    .forEach((record) => {
      evidence.push({
        id: `diet:${record.id}`,
        sourceType: 'dietRecord',
        sourceId: record.id,
        title: `${record.date} ${formatMealTypeLabel(record.type)}`,
        summary: buildDietEvidenceSummary(record),
        date: record.date,
      });
    });

  prioritizeHealthRecords(
    snapshot.waterRecords.filter((record) => !record.deletedAt),
    options.activeDate,
    7,
    (left, right) => right.date.localeCompare(left.date),
  )
    .slice(0, 7)
    .forEach((record) => {
      evidence.push({
        id: `water:${record.id}`,
        sourceType: 'waterRecord',
        sourceId: record.id,
        title: `${record.date} 饮水`,
        summary: `目标 ${record.goal}ml，已记录 ${record.amount}ml`,
        date: record.date,
      });
    });

  // 证据扩容：习惯 / 专注 / 倒计时 / 项目进度——全部使用既有
  // AIMemoryEvidenceSourceType，不新增证据联合类型。
  const wellnessWindow = buildWellnessTrendWindow(options.activeDate);

  snapshot.habits
    .filter((habit) => !habit.deletedAt && !habit.archived)
    .forEach((habit) => {
      const recentRecords = snapshot.habitRecords
        .filter((record) =>
          record.habitId === habit.id
          && !record.deletedAt
          && record.date >= wellnessWindow.startDate
          && record.date <= wellnessWindow.endDate)
        .slice()
        .sort((left, right) => right.date.localeCompare(left.date));
      const recentDates = recentRecords.slice(0, 3).map((record) => record.date).join('、');
      evidence.push({
        id: `habit:${habit.id}`,
        sourceType: 'habit',
        sourceId: habit.id,
        title: habit.title,
        summary: [
          `目标 ${habit.goal}${habit.unit}`,
          `近 7 天打卡 ${recentRecords.length} 次`,
          recentDates ? `最近：${recentDates}` : '',
        ].filter(Boolean).join(' | '),
        ...(recentRecords[0] ? { date: recentRecords[0].date } : {}),
      });
      // 能力#5 证据侧：逐条打卡记录单独成证（带真实业务日期），
      // 让「上周/上上周打卡了吗」类区间问句能按日定位到具体某天的打卡。
      recentRecords
        .slice(0, 10)
        .forEach((record) => {
          evidence.push({
            id: `habit-record:${record.id}`,
            sourceType: 'habit',
            sourceId: record.id,
            title: `${record.date} ${habit.title}打卡`,
            summary: `${habit.title} 打卡 ${record.value}${habit.unit}`,
            date: record.date,
          });
        });
    });

  const recentFocusLogs = snapshot.focusLogs
    .filter((log) =>
      !log.deletedAt
      && Number.isFinite(log.duration)
      && log.duration > 0
      && log.date >= wellnessWindow.startDate
      && log.date <= wellnessWindow.endDate)
    .slice()
    .sort((left, right) => left.date.localeCompare(right.date));
  if (recentFocusLogs.length > 0) {
    const focusMinutesByDate = new Map<string, number>();
    recentFocusLogs.forEach((log) => {
      focusMinutesByDate.set(log.date, (focusMinutesByDate.get(log.date) ?? 0) + log.duration);
    });
    const focusPerDay = [...focusMinutesByDate.entries()]
      .map(([date, minutes]) => `${date.slice(5)} ${Math.round(minutes)} 分钟`)
      .join('、');
    evidence.push({
      id: 'focus:last-7-days',
      sourceType: 'focus',
      sourceId: 'last-7-days',
      title: '近 7 天专注',
      summary: `总专注 ${Math.round(recentFocusLogs.reduce((sum, log) => sum + log.duration, 0))} 分钟（${recentFocusLogs.length} 段）；按日：${focusPerDay}`,
      date: wellnessWindow.endDate,
    });
  }

  const countdownReferenceDate = options.activeDate ?? wellnessWindow.endDate;
  // 能力#7：过期倒计时不再被 targetDate >= reference 过滤丢弃——回顾/建议链路
  // 需要「还有多久/是不是过了」两类事实；全部纳入，过期项显式标注到期信息。
  snapshot.countdowns
    .slice()
    .sort((left, right) => left.targetDate.localeCompare(right.targetDate))
    .forEach((countdown) => {
      const targetValue = Date.parse(`${countdown.targetDate}T00:00:00.000Z`);
      const referenceValue = Date.parse(`${countdownReferenceDate}T00:00:00.000Z`);
      const remainingDays = Number.isNaN(targetValue) || Number.isNaN(referenceValue)
        ? null
        : Math.round((targetValue - referenceValue) / (24 * 60 * 60 * 1000));
      const timingLabel = remainingDays === null
        ? ''
        : remainingDays >= 0
          ? `还剩 ${remainingDays} 天`
          : `已于 ${countdown.targetDate} 到期（${Math.abs(remainingDays)} 天前）`;
      evidence.push({
        id: `countdown:${countdown.id}`,
        sourceType: 'countdown',
        sourceId: countdown.id,
        title: countdown.title,
        // 「倒计时」标签词进摘要：回看问句「我有哪些倒计时」按 token 检索时
        // 命中证据（2026-11-17 FM5 附带，基线 RM24 因零命中空答）。
        summary: [
          '倒计时',
          countdown.category ? `分类 ${countdown.category}` : '',
          `目标日期 ${countdown.targetDate}`,
          timingLabel,
        ].filter(Boolean).join(' | '),
        date: countdown.targetDate,
      });
    });

  const progressTasks = snapshot.tasks
    .filter((task) =>
      !task.deletedAt
      && task.dateMode === 'progress'
      && task.progressConfig);
  const progressDigest = progressTasks.length > 0
    ? progressTasks.map((task) => {
      const config = task.progressConfig;
      const lastLogValue = config?.logs?.length
        ? config.logs[config.logs.length - 1].absoluteValue
        : undefined;
      const current = config?.currentCount ?? lastLogValue ?? 0;
      return `${task.title} ${current}/${config?.total ?? 0}${config?.unit ?? ''}`;
    }).join('；')
    : 'none';

  const summaryParts = [
    `source=${options.source}`,
    options.activeDate ? `date=${options.activeDate}` : null,
    activeMemories.length > 0
      ? `active memories: ${activeMemories.map((item) => item.title).join('; ')}`
      : 'active memories: none',
    ...academicSupport.summaryLines,
    `wellness sleep: ${sleepTrend.summary}`,
    `wellness water: ${waterTrend.summary}`,
    `wellness diet: ${dietTrend.summary}`,
    `project progress: ${progressDigest}`,
    noteEvidence.length > 0
      ? `notes: ${noteEvidence.length} 篇（${noteEvidence.slice(0, 5).map((note) => note.title).join('、')}）`
      : 'notes: none',
    `recent evidence count: ${evidence.length}`,
  ].filter(Boolean);

  const pack: AIAssistantContextPack = {
    source: options.source,
    ...(options.activeDate ? { activeDate: options.activeDate } : {}),
    summary: summaryParts.join('\n'),
    activeMemories,
    evidence,
  };
  // 记录构建时的快照，供区间召回按 range.start/end 直查全库（search 侧读取）。
  packSnapshotBySource.set(pack, snapshot);
  return pack;
};

// 区间回答只认「能按日定位的原始记录」；systemSummary 趋势只覆盖近 7 天、
// course/memory 没有稳定业务日期，混进历史区间等于变相编造，一律排除。
// habitRecord 有稳定的业务日期（record.date），符合该口径，逐条进入区间召回。
const RECALL_DATED_SOURCE_TYPES: readonly AIMemoryEvidenceSourceType[] = [
  'journal',
  'weeklyReview',
  'task',
  'sleepRecord',
  'dietRecord',
  'waterRecord',
  'habit',
];

const isEvidenceWithinDateRange = (
  evidence: AIAssistantContextEvidence,
  range: RecallDateRange,
): boolean => {
  if (!RECALL_DATED_SOURCE_TYPES.includes(evidence.sourceType)) {
    return false;
  }

  const date = evidence.date;
  return typeof date === 'string'
    && /^\d{4}-\d{2}-\d{2}$/u.test(date)
    && date >= range.start
    && date <= range.end;
};

const buildRangeScanEvidence = (
  snapshot: DBData,
  range: RecallDateRange,
): AIAssistantContextEvidence[] => {
  const datedItems: { date: string; endDate?: string; build: () => AIAssistantContextEvidence }[] = [];
  const habitById = new Map(
    snapshot.habits
      .filter((habit) => !habit.deletedAt && !habit.archived)
      .map((habit) => [habit.id, habit]),
  );

  getTaskDateRangeViews(snapshot, { startDate: range.start, endDate: range.end }).forEach((task) => {
    const taskDate = task.startDate || task.planDate;
    if (!taskDate) {
      return;
    }
    const taskEndDate = task.endDate && task.dateMode === 'range' && task.endDate >= taskDate
      ? task.endDate
      : taskDate;

    datedItems.push({
      date: taskDate,
      endDate: taskEndDate,
      build: () => ({
        id: `task:${task.id}`,
        sourceType: 'task',
        sourceId: task.id,
        title: task.title,
        summary: [task.description, task.status, `计划 ${taskDate}`].filter(Boolean).join(' | '),
        date: taskDate,
      }),
    });
  });

  Object.values(snapshot.journals).forEach((journal) => {
    const lifeLog = journal.lifeLog?.trim();
    if (!lifeLog || journal.date < range.start || journal.date > range.end) {
      return;
    }

    datedItems.push({
      date: journal.date,
      build: () => ({
        id: `journal:${journal.date}:lifeLog`,
        sourceType: 'journal',
        sourceId: `${journal.date}:lifeLog`,
        title: `${journal.date} 日记`,
        summary: lifeLog,
        date: journal.date,
        excerpt: lifeLog.slice(0, 200),
      }),
    });
  });

  snapshot.dietRecords
    .filter((record) => !record.deletedAt)
    .forEach((record) => {
      datedItems.push({
        date: record.date,
        build: () => ({
          id: `diet:${record.id}`,
          sourceType: 'dietRecord',
          sourceId: record.id,
          title: `${record.date} ${formatMealTypeLabel(record.type)}`,
          summary: buildDietEvidenceSummary(record),
          date: record.date,
        }),
      });
    });

  snapshot.sleepRecords
    .filter((record) => !record.deletedAt)
    .forEach((record) => {
      datedItems.push({
        date: record.date,
        build: () => ({
          id: `sleep:${record.id}`,
          sourceType: 'sleepRecord',
          sourceId: record.id,
          title: `${record.date} 睡眠`,
          summary: `${record.bedTime} - ${record.wakeTime}，时长 ${record.duration} 分钟，自评 ${record.quality}/5`,
          date: record.date,
        }),
      });
    });

  snapshot.waterRecords
    .filter((record) => !record.deletedAt)
    .forEach((record) => {
      datedItems.push({
        date: record.date,
        build: () => ({
          id: `water:${record.id}`,
          sourceType: 'waterRecord',
          sourceId: record.id,
          title: `${record.date} 饮水`,
          summary: `目标 ${record.goal}ml，已记录 ${record.amount}ml`,
          date: record.date,
        }),
      });
    });

  snapshot.habitRecords
    .filter((record) => !record.deletedAt && habitById.has(record.habitId))
    .forEach((record) => {
      const habit = habitById.get(record.habitId)!;
      datedItems.push({
        date: record.date,
        build: () => ({
          id: `habit-record:${record.id}`,
          sourceType: 'habit',
          sourceId: record.id,
          title: `${record.date} ${habit.title}打卡`,
          summary: `${habit.title} 打卡 ${record.value}${habit.unit}`,
          date: record.date,
        }),
      });
    });

  // 2026-11-17 历史材料读取轮（FM5）：专注与周回顾补入区间直查——
  // 此前「我上周专注了多久」「上个月的周回顾写了什么」在区间召回下读不到。
  snapshot.focusLogs
    .filter((log) => !log.deletedAt)
    .forEach((log) => {
      datedItems.push({
        date: log.date,
        build: () => ({
          id: `focus:${log.id}`,
          sourceType: 'focus',
          sourceId: log.id,
          title: `${log.date} 专注`,
          summary: [
            log.tag,
            `${log.duration} 分钟`,
            log.startTime && log.endTime ? `${log.startTime}-${log.endTime}` : '',
            log.content,
          ].filter(Boolean).join(' | '),
          date: log.date,
        }),
      });
    });

  snapshot.weeklyReviews
    .filter((review) => !review.deletedAt)
    // 周回顾按「与区间有重叠」取，而非只看单日——跨月边界的周回顾
    // （09-28～10-04 对「上个月」问句）同样属于该时段的回顾材料。
    .filter((review) => review.startDate <= range.end && review.endDate >= range.start)
    .forEach((review) => {
      datedItems.push({
        date: review.startDate,
        endDate: review.endDate,
        build: () => ({
          id: `weekly-review:${review.id}`,
          sourceType: 'weeklyReview',
          sourceId: review.id,
          title: `${review.startDate} ~ ${review.endDate} 周回顾`,
          summary: [review.content, review.nextWeekPlan].filter(Boolean).join('\n\n'),
          date: review.startDate,
        }),
      });
    });

  // 区间明细直查（2026-11-17 2.1.41 修复 A 二版 + AI-11 重叠过滤）：
  // 按 [date, endDate ?? date] 与查询区间重叠过滤，避免跨月周回顾/区间任务被误删。
  return datedItems
    .filter((item) => (item.endDate ?? item.date) >= range.start && item.date <= range.end)
    .sort((left, right) => left.date.localeCompare(right.date))
    .map((item) => item.build());
};

// 区间总览（2026-11-17 2.1.41 修复 A）：统计类提问（多少条/花了多少/平均怎样）
// 由一条全量聚合证据直接回答——汇总遍历无截断，统计完整性不再受明细采样上限
// 影响。0 值类别不列，避免总览行稀释有效信息。
export const buildRangeOverviewEvidence = (
  snapshot: DBData,
  range: RecallDateRange,
): AIAssistantContextEvidence => {
  const inRange = (date: string | undefined): boolean =>
    typeof date === 'string' && date >= range.start && date <= range.end;

  const journalCount = Object.values(snapshot.journals)
    .filter((journal) => inRange(journal.date) && journal.lifeLog?.trim()).length;
  const rangeTasks = getTaskDateRangeViews(snapshot, { startDate: range.start, endDate: range.end });
  const taskDone = rangeTasks.filter((task) => task.status === 'completed').length;
  const rangeDiet = snapshot.dietRecords.filter((record) => !record.deletedAt && inRange(record.date));
  const dietCost = rangeDiet.reduce((sum, record) => sum + (typeof record.cost === 'number' ? record.cost : 0), 0);
  const sleepDays = snapshot.sleepRecords.filter((record) => !record.deletedAt && inRange(record.date)).length;
  const activeHabitIds = new Set(
    snapshot.habits
      .filter((habit) => !habit.deletedAt && !habit.archived)
      .map((habit) => habit.id),
  );
  const waterDays = snapshot.waterRecords.filter((record) => !record.deletedAt && inRange(record.date)).length;
  const habitCount = snapshot.habitRecords.filter(
    (record) => !record.deletedAt && activeHabitIds.has(record.habitId) && inRange(record.date),
  ).length;
  const rangeFocus = snapshot.focusLogs.filter((log) => !log.deletedAt && inRange(log.date));
  const focusMinutes = rangeFocus.reduce((sum, log) => sum + (Number.isFinite(log.duration) ? log.duration : 0), 0);
  const reviewCount = snapshot.weeklyReviews
    .filter((review) => !review.deletedAt && review.startDate <= range.end && review.endDate >= range.start)
    .length;

  const parts = [
    journalCount > 0 ? `日记 ${journalCount} 篇` : '',
    rangeTasks.length > 0 ? `任务 ${rangeTasks.length} 条（完成 ${taskDone}）` : '',
    rangeDiet.length > 0 ? `饮食 ${rangeDiet.length} 条${dietCost > 0 ? `，花费合计 ${dietCost} 元` : ''}` : '',
    sleepDays > 0 ? `睡眠 ${sleepDays} 天` : '',
    waterDays > 0 ? `饮水 ${waterDays} 天` : '',
    habitCount > 0 ? `习惯打卡 ${habitCount} 次` : '',
    rangeFocus.length > 0 ? `专注 ${rangeFocus.length} 次共 ${Math.round(focusMinutes)} 分钟` : '',
    reviewCount > 0 ? `周回顾 ${reviewCount} 篇` : '',
  ].filter(Boolean);

  return {
    id: `overview:${range.start}:${range.end}`,
    sourceType: 'systemSummary',
    sourceId: `overview:${range.start}:${range.end}`,
    title: `${range.label}（${range.start} 至 ${range.end}）总览`,
    summary: parts.length > 0
      ? `该区间全部记录统计（完整数字，非部分明细）：${parts.join('；')}`
      : '该区间没有找到本地记录',
    date: range.start,
  };
};

// 统计类问句词面（2026-11-17 2.1.41 修复 A）：命中时区间检索才注入全量总览行
// ——统计完整性由总览承担；明细问句不注入，保持既有「结论=最命中明细」的答案
// 形态与空区间诚实话术（总览抢结论位/污染空区间话术是首版教训）。
const RANGE_OVERVIEW_QUERY_PATTERN = /多少条|多少篇|多少次|多少天|一共|总共|合计|几次|几篇|几天|多少/u;

// 区间明细的每来源类型配额（打分后按分数取 top；周回顾低频不设限）。
const PER_SOURCE_MATCH_QUOTA = 8;

export const searchAIAssistantContextPack = (
  pack: AIAssistantContextPack,
  query: string,
  options?: { dateRange?: RecallDateRange },
): AIAssistantRecallResult => {
  const normalizedQuery = query.trim();
  const queryTokens = tokenizeQuery(normalizedQuery);

  const rankedEvidence = pack.evidence
    .map((item) => ({
      ...item,
      score: scoreEvidence(item, normalizedQuery.toLowerCase(), queryTokens),
    }))
    .filter((item) => (item.score ?? 0) > 0)
    .sort((left, right) => {
      const scoreDiff = (right.score ?? 0) - (left.score ?? 0);
      if (scoreDiff !== 0) {
        return scoreDiff;
      }

      const priorityDiff = getSourcePriority(right) - getSourcePriority(left);
      if (priorityDiff !== 0) {
        return priorityDiff;
      }

      const recencyDiff = parseSortableDate(right.date) - parseSortableDate(left.date);
      if (recencyDiff !== 0) {
        return recencyDiff;
      }

      return left.title.localeCompare(right.title);
    });

  const dateRange = options?.dateRange;
  // 区间查询是宽召回语义（「上上周我干了啥」问的是那段时间，不依赖词面命中）：
  // 候选直接取区间内可按日定位的证据，token 分数只用于区间内排序；
  // 区间内一条都没有时才走「没有找到本地记录」的诚实回答。
  // 带 dateRange 且能拿到构建快照时，额外按区间直查全库（tasks/journals/diet/sleep/water，
  // 上限 40 条升序），突破「近 N 条」证据池限制；pack 手搓（无快照）时仅过滤 pack 证据。
  const rangeCandidates = dateRange
    ? (() => {
      const snapshot = packSnapshotBySource.get(pack);
      const directEvidence = snapshot ? buildRangeScanEvidence(snapshot, dateRange) : [];
      const merged = new Map<string, AIAssistantContextEvidence>();
      pack.evidence
        .filter((item) => isEvidenceWithinDateRange(item, dateRange))
        .forEach((item) => {
          if (!merged.has(item.id)) {
            merged.set(item.id, item);
          }
        });
      directEvidence.forEach((item) => {
        if (!merged.has(item.id)) {
          merged.set(item.id, item);
        }
      });
      const candidates = [...merged.values()];
      // 区间总览（2.1.41 修复 A）：仅统计类提问注入全量聚合行。
      if (snapshot && RANGE_OVERVIEW_QUERY_PATTERN.test(normalizedQuery)) {
        const overview = buildRangeOverviewEvidence(snapshot, dateRange);
        if (!candidates.some((item) => item.id === overview.id)) {
          candidates.unshift(overview);
        }
      }
      return candidates;
    })()
    : null;
  const rankedInRange = rangeCandidates
    ? rangeCandidates
      .map((item) => ({
        ...item,
        score: scoreEvidence(item, normalizedQuery.toLowerCase(), queryTokens),
      }))
      .sort((left, right) => {
        const scoreDiff = (right.score ?? 0) - (left.score ?? 0);
        if (scoreDiff !== 0) {
          return scoreDiff;
        }

        const priorityDiff = getSourcePriority(right) - getSourcePriority(left);
        if (priorityDiff !== 0) {
          return priorityDiff;
        }

        const recencyDiff = parseSortableDate(right.date) - parseSortableDate(left.date);
        if (recencyDiff !== 0) {
          return recencyDiff;
        }

        return left.title.localeCompare(right.title);
      })
    : rankedEvidence;
  // 区间明细配额（2.1.41 修复 A 二版）：打分后每来源类型按分数取 top——
  // token 强命中的具体记录必然入选，配额只控制答案的明细容量（每类 8）。
  const applyPerSourceQuota = (
    ranked: AIAssistantContextEvidence[],
  ): AIAssistantContextEvidence[] => {
    const counted = new Map<string, number>();
    const picked: AIAssistantContextEvidence[] = [];
    for (const item of ranked) {
      const used = counted.get(item.sourceType) ?? 0;
      if (item.sourceType !== 'weeklyReview' && used >= PER_SOURCE_MATCH_QUOTA) {
        continue;
      }
      counted.set(item.sourceType, used + 1);
      picked.push(item);
    }
    return picked;
  };
  const quotaRanked = dateRange ? applyPerSourceQuota(rankedInRange) : rankedInRange;

  // 区间统计问句下总览行固定占首席（统计由它直接回答），其余席位给打分明细。
  const overviewWanted = Boolean(
    dateRange && RANGE_OVERVIEW_QUERY_PATTERN.test(normalizedQuery),
  );
  const overviewId = overviewWanted && dateRange
    ? `overview:${dateRange.start}:${dateRange.end}`
    : null;
  const rankedWithoutOverview = overviewId
    ? quotaRanked.filter((item) => item.id !== overviewId)
    : quotaRanked;
  const overviewEvidence = overviewId
    ? quotaRanked.find((item) => item.id === overviewId)
    : undefined;
  const matchedEvidence = overviewEvidence
    ? [overviewEvidence, ...rankedWithoutOverview.slice(0, 4)]
    : quotaRanked.slice(0, 5);

  const memoryEvidence = matchedEvidence.filter((item) => item.sourceType === 'memory');
  const historyEvidence = matchedEvidence.filter((item) => item.sourceType !== 'memory');
  const citations = matchedEvidence.map((item) => buildCitation(item));
  const summary = buildRecallSummary(
    matchedEvidence,
    memoryEvidence,
    historyEvidence,
    citations,
  );

  const recallAnswer = buildRecallAnswer({
    matchedEvidence,
    memoryEvidence,
    historyEvidence,
    citations,
    dominantSource: summary.dominantSource,
  });
  // 区间回答必须显式标注周区间；区间内没有证据时给诚实话术，不拿区间外高分证据硬凑。
  const answer = dateRange
    ? matchedEvidence.length > 0
      ? `${dateRange.label}（${dateRange.start} 至 ${dateRange.end}）：${recallAnswer}`
      : `${dateRange.label}（${dateRange.start} 至 ${dateRange.end}）没有找到本地记录。`
    : recallAnswer;

  return {
    query: normalizedQuery,
    answer,
    summary,
    citations,
    matchedEvidence,
  };
};
