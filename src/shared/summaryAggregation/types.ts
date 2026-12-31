import type {
  DailySummarySections,
  DailyWater,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  ProjectStatus,
  SleepRecord,
  Task,
} from '../../types';

export type SummaryExportTemplate = 'daily' | 'weekly' | 'monthly' | 'range';
export type WeeklyHabitDayState = 'done' | 'missed' | 'not_due';

export interface SummaryExportWindowResult {
  allowed: boolean;
  template: SummaryExportTemplate;
  startDate: string;
  endDate: string;
  effectiveEndDate: string;
  fileNameToken: string;
  warningMessage?: string;
  noticeMessage?: string;
  restrictionHint?: string;
  suggestedFallback?: {
    template: 'range';
    startDate: string;
    endDate: string;
  };
}

export interface ResolveSummaryExportWindowInput {
  template: SummaryExportTemplate;
  date?: string;
  startDate?: string;
  endDate?: string;
  now?: Date | string;
  logicalToday?: string;
  dayStartHour?: number;
  startOfWeek?: 0 | 1;
}

export interface BuildSummaryExportPayloadInput {
  template: SummaryExportTemplate;
  date?: string;
  startDate?: string;
  endDate?: string;
}

export interface SummaryAggregationOptions {
  nowIso?: string;
  logicalToday?: string;
  dayStartHour?: number;
  startOfWeek?: 0 | 1;
  /** 仅前端预览/手写草稿场景可选覆盖，主进程 AI 场景不传。 */
  overrides?: {
    reviewContent?: string;
    nextWeekPlan?: string;
    journalLifeLog?: string;
    allowSnapshotFallback?: boolean;
  };
}

export type SummaryDailyDisplayFocusLog = FocusLog & {
  sessionStartTime?: string;
  sessionEndTime?: string;
};

export interface WeeklyAiReflectionSummary {
  observations: Array<{
    dimension: string;
    status: string;
    text: string;
    evidence?: string;
  }>;
  action?: string;
  actionAccepted?: boolean;
  encouragement?: string;
  windowStart?: string;
  windowEnd?: string;
  isExactMatch?: boolean;
}

export type SummaryProgressTask = Task & {
  trend?: number[];
  metricsScope?: 'as_of' | 'current';
  historicalStatus?: ProjectStatus;
};

export interface SummarySleepInfluence {
  positive: Array<{ name: string; impact: number }>;
  negative: Array<{ name: string; impact: number }>;
}

export interface SummarySleepStats {
  avgDuration: number;
  avgQuality: number | null;
  totalRecords: number;
  influence?: SummarySleepInfluence;
}

export interface SummaryDietStats {
  totalWater: number;
  avgWater: number;
  totalMeals: number;
  takeoutRate: number;
  totalCost: number;
}

export interface SummaryPeriodStats {
  totalFocus: number;
  avgFocus: number;
  completionRate: string;
  completionDetail?: string;
  elapsedDays?: number;
}

export interface SummaryDailyFocusPoint {
  date: string;
  value: number;
  label: string;
}

export interface SummaryTagDistributionItem {
  name: string;
  value: number;
}

export interface SummaryHabitItem {
  id: string;
  title: string;
  completedDays: number;
  dueDays?: number;
  goal: number;
  unit: string;
  color?: string;
  dailyChecks?: boolean[];
  dailyStates?: WeeklyHabitDayState[];
  totalDays?: number;
}

export interface DailySummaryExportPayload {
  date: string;
  stats: {
    focus: string;
    words: number;
    completion: string;
    tomorrow: number;
  };
  focusLogs: SummaryDailyDisplayFocusLog[];
  tasks: Task[];
  habits: Habit[];
  habitRecords: HabitRecord[];
  habitStreaks: Record<string, number>;
  journal: string;
  tomorrowTasks: Task[];
  username: string;
  sleep?: SleepRecord;
  previousSleep?: SleepRecord;
  dietRecords: DietRecord[];
  waterRecord?: DailyWater;
  sectionVisibility: DailySummarySections;
  dayStartHour: number;
  dailyQuote: string;
  mediaPaths: string[];
}

export interface WeeklySummaryExportPayload {
  startDate: string;
  endDate: string;
  effectiveEndDate: string;
  dayStartHour: number;
  startOfWeek: 0 | 1;
  logicalToday: string;
  username: string;
  stats: SummaryPeriodStats;
  dailyFocus: SummaryDailyFocusPoint[];
  tagDistribution: SummaryTagDistributionItem[];
  habits: SummaryHabitItem[];
  sleepStats?: SummarySleepStats;
  dietStats?: SummaryDietStats;
  reviewContent: string;
  nextWeekPlan: string;
  progressTasks: SummaryProgressTask[];
  activeProjectCount: number;
  aiReflection?: WeeklyAiReflectionSummary;
  usedSnapshotFallback: boolean;
  mediaPaths: string[];
}

export interface MonthlySummaryExportPayload {
  startDate: string;
  endDate: string;
  effectiveEndDate: string;
  dayStartHour: number;
  startOfWeek: 0 | 1;
  logicalToday: string;
  username: string;
  stats: SummaryPeriodStats;
  dailyFocus: SummaryDailyFocusPoint[];
  tagDistribution: SummaryTagDistributionItem[];
  habits: SummaryHabitItem[];
  sleepStats?: SummarySleepStats;
  dietStats?: SummaryDietStats;
  progressTasks: SummaryProgressTask[];
  activeProjectCount: number;
}

export interface RangeSummaryExportPayload {
  startDate: string;
  endDate: string;
  effectiveEndDate: string;
  dayStartHour: number;
  startOfWeek: 0 | 1;
  logicalToday: string;
  username: string;
  stats: SummaryPeriodStats;
  dailyFocus: SummaryDailyFocusPoint[];
  tagDistribution: SummaryTagDistributionItem[];
  habits: SummaryHabitItem[];
  sleepStats?: SummarySleepStats;
  dietStats?: SummaryDietStats;
  progressTasks: SummaryProgressTask[];
  activeProjectCount: number;
  rangeTruncated?: boolean;
  aggregationGranularity?: 'day' | 'month';
  rangeWarning?: string;
}

export type SummaryExportPayload =
  | { template: 'daily'; window: SummaryExportWindowResult; payload: DailySummaryExportPayload }
  | { template: 'weekly'; window: SummaryExportWindowResult; payload: WeeklySummaryExportPayload }
  | { template: 'monthly'; window: SummaryExportWindowResult; payload: MonthlySummaryExportPayload }
  | { template: 'range'; window: SummaryExportWindowResult; payload: RangeSummaryExportPayload };
