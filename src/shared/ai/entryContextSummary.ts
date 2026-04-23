export interface DailySummaryAIContextSummaryInput {
  currentDate: string;
  todayTaskTotal: number;
  todayTaskCompleted: number;
  tomorrowTaskCount: number;
  lifeLogText?: string | null;
  tomorrowPlanText?: string | null;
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

const getTrimmedLength = (value?: string | null): number => value?.trim().length ?? 0;
const normalizeSummaryItems = (items?: string[]): string[] =>
  (items ?? [])
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

export const buildDailySummaryAIContextSummary = (
  input: DailySummaryAIContextSummaryInput,
): string => {
  const parts = [
    `当前日期：${input.currentDate}`,
    `今日任务完成 ${input.todayTaskCompleted}/${input.todayTaskTotal}`,
    `明日已排任务 ${input.tomorrowTaskCount} 项`,
    getTrimmedLength(input.lifeLogText) > 0
      ? `今日记录已写 ${getTrimmedLength(input.lifeLogText)} 字`
      : '今日记录仍为空',
    getTrimmedLength(input.tomorrowPlanText) > 0
      ? `明日计划草稿已写 ${getTrimmedLength(input.tomorrowPlanText)} 字`
      : '明日计划草稿仍为空',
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
    input.currentWeekNumber ? `学期周次：第 ${input.currentWeekNumber} 周` : null,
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
