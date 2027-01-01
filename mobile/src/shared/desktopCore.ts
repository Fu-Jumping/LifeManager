/**
 * 桌面端纯 TypeScript 核心逻辑统一桥接层（M0 冻结，供 A/B 双轨共用）。
 * 严禁引入任何 Electron、Node.js 或浏览器 DOM 依赖；所有导出均指向根仓纯 TS 唯一真源。
 */

export {
  APP_BACKUP_FILENAME_PREFIX,
  APP_BRAND_EN_NAME,
  APP_BRAND_NAME,
  APP_BRAND_SUBTITLE,
  APP_GITHUB_REPO_URL,
  APP_OFFICIAL_WEBSITE_URL,
  buildBackupExportBaseName,
  buildDailySummaryExportFileName,
  buildStatisticsExportFileName,
  buildWeeklyReviewExportFileName,
  STATISTICS_RANGE_EXPORT_LABELS,
} from '@desktop-core/shared/brand';

export type {
  AppSettings,
  AppSettingsPatch,
  ColorModePreference,
  Countdown,
  Course,
  CourseException,
  CourseSchedule,
  DailyJournal,
  DailyStat,
  DailySummarySections,
  DailyWater,
  DateMode,
  DBData,
  DeviceSettings,
  DietFavorite,
  DietFeeling,
  DietRecord,
  FocusLog,
  FoodSource,
  Habit,
  HabitFrequency,
  HabitRecord,
  HabitType,
  MealType,
  NormalizedSettings,
  PomodoroSettings,
  ProgressRecord,
  ProjectKind,
  ProjectMeta,
  ProjectStatus,
  ProjectTask,
  ReflectionLetter,
  ResolvedColorMode,
  ResolvedThemeMode,
  Semester,
  SleepNapSession,
  SleepQuality,
  SleepRecord,
  Task,
  TaskOccurrenceRecord,
  TaskQuadrant,
  TaskScene,
  TaskStatus,
  UserSettings,
  WaterIntake,
  WeeklyReview,
} from '@desktop-core/types/index';

export type {
  AgentActiveViewContext,
  AgentCircadianWindow,
  AgentClarificationPrompt,
  AgentEmotionLevel,
  AgentExpectedVersion,
  AgentPendingActionDraft,
  AgentPendingRunSummary,
  AgentRouteDecision,
  AgentRunError,
  AgentRunInput,
  AgentRunResult,
  AgentRunStatus,
  AgentToolRiskTier,
  AgentToolTraceItem,
  AgentUndoInput,
  AgentUndoResult,
  AgentUsageSummary,
} from '@desktop-core/types/aiAgent';

export type {
  AgentMemoryCenterSnapshot,
  MemoryAuthority,
  MemoryEvidenceRef,
  MemoryItemView,
  MemoryStatus,
  MemoryType,
  PrivacyLevel,
  ProfileAuthority,
  ProfileFieldUpsertRequest,
  ProfileRevisionProposalView,
  SoftCommitmentSummary,
  UserProfileFieldView,
} from '@desktop-core/types/aiMemory';

export type {
  AIChatStreamEvent,
  AIChatStreamEventKind,
} from '@desktop-core/types/aiStream';

export type {
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
  AIMemoryCard,
  AIReplyLength,
} from '@desktop-core/types/ai';

export type {
  AIProviderKind,
  AIProviderPreset,
  AISecretStatus,
} from '@desktop-core/shared/ai/providerTypes';

export {
  BACKUP_FORMAT_VERSION,
  type BackupExportResult,
  type BackupInspectionResult,
  type BackupManifest,
  type BackupRestoreResult,
  type BackupSummaryCounts,
} from '@desktop-core/types/backup';

export {
  DEFAULT_DAILY_SUMMARY_SECTIONS,
  DEFAULT_DEVICE_SETTINGS,
  DEFAULT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  normalizeSettings,
} from '@desktop-core/shared/settings';

export {
  compareIsoTimestamps,
  findActiveHabitRecord,
  isActiveFocusLog,
  isActiveHabit,
  isActiveHabitRecord,
  isActiveSyncEntity,
  isSoftDeleted,
} from '@desktop-core/utils/syncFilters';

export {
  mergeWaterRecords,
  normalizeDailyWaterRecord,
  resolvePositiveWaterGoal,
} from '@desktop-core/commands/waterModel';

export {
  getQuadrantLabel,
  getSceneLabel,
  getStatusLabel,
  TASK_QUADRANTS,
  TASK_SCENES,
  TASK_STATUSES,
} from '@desktop-core/utils/constants';

export {
  buildDailySummaryDisplayFocusLogs,
  buildDailySummaryPayload,
  buildMonthlySummaryPayload,
  buildRangeSummaryPayload,
  buildSummaryExportPayload,
  buildWeeklySummaryPayload,
  enumerateCalendarDates,
  formatDailySummaryDurationText,
  getDailyQuoteForDate,
  getTomorrowPlanTasks,
  resolveDailySummaryLogicalDate,
  resolveSummaryExportWindow,
  shiftCalendarDate,
  type DailySummaryExportPayload,
  type MonthlySummaryExportPayload,
  type RangeSummaryExportPayload,
  type SummaryExportPayload,
  type SummaryExportTemplate,
  type WeeklySummaryExportPayload,
} from '@desktop-core/shared/summaryAggregation';

export {
  getProjectKind,
  getProjectStatus,
  isProjectTask,
  PROJECT_KIND_META,
  PROJECT_STATUS_META,
} from '@desktop-core/services/projectRules';

export { resolveTasksForDate } from '@desktop-core/services/recurringTasks';

export {
  dedupeSleepRecordsByDate,
  findWaterRecordForDate,
} from '@desktop-core/services/wellnessTrends';

export {
  FIGMA_ICON_REGISTRY,
  type FigmaIconEntry,
} from '@desktop-core/assets/figma-icons/iconRegistry';
