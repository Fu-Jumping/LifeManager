type DailySummaryAIDietHighlight =
  | string
  | {
    title?: string | null;
    meta?: string[];
  };

export interface DailySummaryAIContextSummaryInput {
  currentDate: string;
  todayTaskTotal: number;
  todayTaskCompleted: number;
  tomorrowTaskCount: number;
  sleepSummary?: {
    bedTime?: string | null;
    wakeTime?: string | null;
    durationMinutes?: number | null;
    qualityLabel?: string | null;
    highlights?: string[];
  } | null;
  dietSummary?: {
    mealCount?: number | null;
    highlights?: DailySummaryAIDietHighlight[];
  } | null;
  waterSummary?: {
    totalAmount?: number | null;
    goalAmount?: number | null;
    intakeCount?: number | null;
  } | null;
  focusSummary?: {
    totalMinutes?: number | null;
    sessionCount?: number | null;
    highlights?: string[];
  } | null;
  habitSummary?: {
    completedCount?: number | null;
    dueCount?: number | null;
    pendingTitles?: string[];
  } | null;
  projectProgressSummary?: {
    activeCount?: number | null;
    completedCount?: number | null;
    highlights?: string[];
  } | null;
  lifeLogText?: string | null;
}

export interface TaskManagerAIContextSummaryInput {
  activeViewLabel: string;
  visibleTaskCount: number;
  openTaskCount: number;
  overdueTaskCount: number;
  studyTaskCount?: number;
  upcomingAcademicDeadlines?: string[];
  highlightedTaskTitles: string[];
}

export interface CalendarAIContextSummaryInput {
  weekStart: string;
  weekEnd: string;
  semesterName?: string | null;
  currentWeekNumber?: number | null;
  weeklyCourseCount: number;
  weeklyTaskCount: number;
  studyTaskCount?: number;
  upcomingAcademicDeadlines?: string[];
  hasWeeklyReview: boolean;
}

export interface HealthRecordAIContextSummaryInput {
  selectedDate: string;
  activeSection: 'sleep' | 'diet';
}

const getTrimmedLength = (value?: string | null): number => value?.trim().length ?? 0;
const isPositiveNumber = (value?: number | null): value is number => typeof value === 'number' && value > 0;
const isNonNegativeNumber = (value?: number | null): value is number => typeof value === 'number' && value >= 0;
const normalizeSummaryItems = (items?: string[]): string[] =>
  (items ?? [])
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
const normalizeDietHighlights = (
  items?: DailySummaryAIDietHighlight[],
): string[] =>
  (items ?? [])
    .map((item) => {
      if (typeof item === 'string') {
        return item.trim();
      }

      const title = item.title?.trim() ?? '';
      if (!title) {
        return '';
      }

      const meta = normalizeSummaryItems(item.meta);
      return meta.length > 0 ? `${title}（${meta.join(' / ')}）` : title;
    })
    .filter((item) => item.length > 0);

const buildDailySummarySleepPart = (
  sleepSummary?: DailySummaryAIContextSummaryInput['sleepSummary'],
): string => {
  if (!sleepSummary) {
    return '睡眠暂无记录';
  }

  const fragments = [];
  const hasTimeRange = sleepSummary.bedTime?.trim() && sleepSummary.wakeTime?.trim();

  if (hasTimeRange) {
    fragments.push(`${sleepSummary.bedTime!.trim()}-${sleepSummary.wakeTime!.trim()}`);
  }
  if (isPositiveNumber(sleepSummary.durationMinutes)) {
    fragments.push(`${sleepSummary.durationMinutes} 分钟`);
  }
  if (sleepSummary.qualityLabel?.trim()) {
    fragments.push(`质量${sleepSummary.qualityLabel.trim()}`);
  }
  fragments.push(...normalizeSummaryItems(sleepSummary.highlights));

  return fragments.length > 0 ? `睡眠：${fragments.join('，')}` : '睡眠暂无记录';
};

const buildDailySummaryDietPart = (
  dietSummary?: DailySummaryAIContextSummaryInput['dietSummary'],
): string => {
  if (!dietSummary) {
    return '饮食暂无记录';
  }

  const highlights = normalizeDietHighlights(dietSummary.highlights);
  const fragments = [];

  if (isPositiveNumber(dietSummary.mealCount)) {
    fragments.push(`已记录 ${dietSummary.mealCount} 餐`);
  }
  if (highlights.length > 0) {
    fragments.push(`重点：${highlights.join(' / ')}`);
  }

  return fragments.length > 0 ? `饮食：${fragments.join('，')}` : '饮食暂无记录';
};

const buildDailySummaryWaterPart = (
  waterSummary?: DailySummaryAIContextSummaryInput['waterSummary'],
): string => {
  if (!waterSummary) {
    return '饮水暂无记录';
  }

  const hasTotal = isPositiveNumber(waterSummary.totalAmount);
  const hasGoal = isPositiveNumber(waterSummary.goalAmount);
  const hasCount = isPositiveNumber(waterSummary.intakeCount);
  const fragments = [];

  if (hasTotal && hasGoal) {
    fragments.push(`${waterSummary.totalAmount}/${waterSummary.goalAmount} ml`);
  } else if (hasTotal) {
    fragments.push(`${waterSummary.totalAmount} ml`);
  } else if (hasGoal) {
    fragments.push(`目标 ${waterSummary.goalAmount} ml`);
  }

  if (hasCount) {
    fragments.push(`已记录 ${waterSummary.intakeCount} 次`);
  }

  return fragments.length > 0 ? `饮水：${fragments.join('，')}` : '饮水暂无记录';
};

const buildDailySummaryFocusPart = (
  focusSummary?: DailySummaryAIContextSummaryInput['focusSummary'],
): string => {
  if (!focusSummary) {
    return '专注暂无记录';
  }

  const highlights = normalizeSummaryItems(focusSummary.highlights);
  const fragments = [];

  if (isPositiveNumber(focusSummary.sessionCount)) {
    fragments.push(`${focusSummary.sessionCount} 次`);
  }
  if (isPositiveNumber(focusSummary.totalMinutes)) {
    fragments.push(`共 ${focusSummary.totalMinutes} 分钟`);
  }
  if (highlights.length > 0) {
    fragments.push(`重点：${highlights.join(' / ')}`);
  }

  return fragments.length > 0 ? `专注：${fragments.join('，')}` : '专注暂无记录';
};

const buildDailySummaryHabitPart = (
  habitSummary?: DailySummaryAIContextSummaryInput['habitSummary'],
): string => {
  if (!habitSummary) {
    return '习惯暂无打卡';
  }

  const pendingTitles = normalizeSummaryItems(habitSummary.pendingTitles);
  const fragments = [];

  if (isNonNegativeNumber(habitSummary.completedCount) && isPositiveNumber(habitSummary.dueCount)) {
    fragments.push(`完成 ${habitSummary.completedCount}/${habitSummary.dueCount} 项`);
  } else if (isPositiveNumber(habitSummary.completedCount)) {
    fragments.push(`已完成 ${habitSummary.completedCount} 项`);
  }
  if (pendingTitles.length > 0) {
    fragments.push(`待完成：${pendingTitles.join(' / ')}`);
  }

  return fragments.length > 0 ? `习惯：${fragments.join('，')}` : '习惯暂无打卡';
};

const buildDailySummaryProjectProgressPart = (
  projectProgressSummary?: DailySummaryAIContextSummaryInput['projectProgressSummary'],
): string => {
  if (!projectProgressSummary) {
    return '项目进度暂无进行中项目';
  }

  const highlights = normalizeSummaryItems(projectProgressSummary.highlights);
  const fragments = [];

  if (isPositiveNumber(projectProgressSummary.activeCount)) {
    fragments.push(`进行中 ${projectProgressSummary.activeCount} 项`);
  }
  if (isPositiveNumber(projectProgressSummary.completedCount)) {
    fragments.push(`已完成 ${projectProgressSummary.completedCount} 项`);
  }
  if (highlights.length > 0) {
    fragments.push(`重点：${highlights.join(' / ')}`);
  }

  return fragments.length > 0 ? `项目进度：${fragments.join('，')}` : '项目进度暂无进行中项目';
};

export const buildDailySummaryAIContextSummary = (
  input: DailySummaryAIContextSummaryInput,
): string => {
  const parts = [
    `当前日期：${input.currentDate}`,
    `今日任务完成 ${input.todayTaskCompleted}/${input.todayTaskTotal}`,
    `明日已排任务 ${input.tomorrowTaskCount} 项`,
    buildDailySummarySleepPart(input.sleepSummary),
    buildDailySummaryDietPart(input.dietSummary),
    buildDailySummaryWaterPart(input.waterSummary),
    buildDailySummaryFocusPart(input.focusSummary),
    buildDailySummaryHabitPart(input.habitSummary),
    buildDailySummaryProjectProgressPart(input.projectProgressSummary),
    getTrimmedLength(input.lifeLogText) > 0
      ? `今日记录已写 ${getTrimmedLength(input.lifeLogText)} 字`
      : '今日记录仍为空',
  ];

  return parts.join('；');
};

export const buildTaskManagerAIContextSummary = (
  input: TaskManagerAIContextSummaryInput,
): string => {
  const parts = [
    `当前视图：${input.activeViewLabel}`,
    `当前视图内任务 ${input.visibleTaskCount} 项`,
    `未完成任务 ${input.openTaskCount} 项`,
    input.overdueTaskCount > 0
      ? `逾期任务 ${input.overdueTaskCount} 项`
      : '当前没有逾期任务',
  ];
  const academicDeadlines = normalizeSummaryItems(input.upcomingAcademicDeadlines);

  if (typeof input.studyTaskCount === 'number') {
    parts.push(`学习任务 ${input.studyTaskCount} 项`);
  }
  if (academicDeadlines.length > 0) {
    parts.push(`近期考试/作业提醒：${academicDeadlines.join(' / ')}`);
  }

  if (input.highlightedTaskTitles.length > 0) {
    parts.push(`当前视图重点：${input.highlightedTaskTitles.join(' / ')}`);
  }

  return parts.join('；');
};

export const buildCalendarAIContextSummary = (
  input: CalendarAIContextSummaryInput,
): string => {
  const parts = [
    `当前周：${input.weekStart} 至 ${input.weekEnd}`,
    `学期：${input.semesterName?.trim() || '未设置'}`,
    typeof input.currentWeekNumber === 'number' && input.currentWeekNumber > 0
      ? `学期周次：第 ${input.currentWeekNumber} 周`
      : null,
    `本周课程 ${input.weeklyCourseCount} 门`,
    `本周任务 ${input.weeklyTaskCount} 项`,
    typeof input.studyTaskCount === 'number' ? `学业任务 ${input.studyTaskCount} 项` : null,
    normalizeSummaryItems(input.upcomingAcademicDeadlines).length > 0
      ? `近期考试/作业提醒：${normalizeSummaryItems(input.upcomingAcademicDeadlines).join(' / ')}`
      : null,
    input.hasWeeklyReview ? '本周周回顾已有记录' : '本周周回顾尚未开始',
  ].filter(Boolean);

  return parts.join('；');
};

export const buildHealthRecordAIContextSummary = (
  input: HealthRecordAIContextSummaryInput,
): string => {
  const sectionLabel = input.activeSection === 'sleep' ? '睡眠' : '饮食/饮水';
  const focusText = input.activeSection === 'sleep'
    ? '睡眠、午睡、恢复感和健康线索'
    : '饮食、饮水、感受和健康线索';

  return [
    `当前日期：${input.selectedDate}`,
    `当前健康板块：${sectionLabel}`,
    `可围绕${focusText}继续补记、回看或分析`,
  ].join('；');
};
