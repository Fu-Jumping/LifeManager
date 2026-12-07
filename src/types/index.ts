import type { TaskQuadrant, TaskScene, TaskStatus } from '../utils/constants';
import type {
  AIConnectionValidationResult,
  AIProviderPreset,
} from '../shared/ai/providerTypes';
import type {
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
  AIExternalToolConfig,
  AIMemoryCard,
  AIAssistantProfile,
} from './ai';

export type { TaskQuadrant, TaskScene, TaskStatus };

export type TaskType = 'study' | 'life' | 'habit';
export type DateMode = 'single' | 'range' | 'recurring' | 'progress';
export type ProjectKind = 'stage' | 'continuous';
export type ProjectStatus = 'not_started' | 'in_progress' | 'paused' | 'completed';
export type ProjectManualStatus = Exclude<ProjectStatus, 'in_progress' | 'completed'>;
export type ProgressUnitType = 'count' | 'minute' | 'day';

export interface ProjectMeta {
  kind: ProjectKind;
  status: ProjectStatus;
  manualStatus?: ProjectManualStatus | null;
  completedAt?: string;
  reopenedAt?: string;
  completionSource?: 'auto' | 'manual';
}

export interface ProgressRecord {
  id: string;
  taskId: string;
  date: string;
  unitType: ProgressUnitType;
  delta: number;
  note?: string;
  source?: 'manual' | 'detail' | 'daily' | 'manager' | 'focus' | 'import';
  revisedFromId?: string;
  createdAt: string;
  updatedAt?: string;
  deletedAt?: string;
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  scene?: TaskScene;
  quadrant?: TaskQuadrant;
  planDate?: string;
  dateMode?: DateMode;
  startDate?: string;
  endDate?: string;
  projectMeta?: ProjectMeta;
  recurringRule?: {
    frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
    interval: number;
    byDay?: number[];
    until?: string;
  };
  progressConfig?: {
    type: 'time' | 'count';
    total: number;
    unit: string;
    currentCount?: number;
    logs?: {
      date: string;
      value: number;
      absoluteValue: number;
      timestamp: number;
    }[];
  };
  occurrenceMeta?: {
    taskId: string;
    occurrenceDate: string;
    effectiveDate: string;
    source: 'resolved-recurring-occurrence';
  };
  // Legacy generated child-task field, retained for migration reads only.
  parentTaskId?: string;
  isDailyPlan: boolean;
  estimatedTime?: number;
  timeSpent: number;
  startTime?: string;
  endTime?: string;
  createdAt: string;
  updatedAt: string;
  color?: string;
  deletedAt?: string;
  archived?: boolean;
}

export type TaskOccurrenceStatusOverride = TaskStatus | 'skipped' | null;

export interface TaskOccurrenceRecord {
  id: string;
  taskId: string;
  occurrenceDate: string;
  effectiveDate?: string;
  statusOverride?: TaskOccurrenceStatusOverride;
  titleOverride?: string | null;
  descriptionOverride?: string | null;
  startTimeOverride?: string | null;
  endTimeOverride?: string | null;
  sceneOverride?: TaskScene | null;
  quadrantOverride?: TaskQuadrant | null;
  estimatedTimeOverride?: number | null;
  colorOverride?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

export type ProjectTask = Task & {
  dateMode: 'progress';
  progressConfig: NonNullable<Task['progressConfig']>;
};

export type HabitType = 'boolean' | 'count' | 'time';
export type HabitFrequency = 'daily' | 'weekly' | 'monthly' | 'custom';

export interface Habit {
  id: string;
  title: string;
  type: HabitType;
  goal: number;
  unit: string;
  frequency: {
    type: HabitFrequency;
    days?: number[];
    interval?: number;
  };
  timeOfDay?: 'morning' | 'afternoon' | 'evening' | 'any';
  icon?: string;
  color?: string;
  archived: boolean;
  createdAt: string;
  updatedAt?: string;
  deletedAt?: string | null;
}

export interface HabitRecord {
  id: string;
  habitId: string;
  date: string;
  value: number;
  completed: boolean;
  note?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
}

export interface FocusLog {
  id: string;
  taskId?: string;
  habitId?: string;
  sessionId?: string;
  date: string;
  startTime: string;
  endTime: string;
  duration: number;
  tag: string;
  content?: string;
  isConcurrent?: boolean;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
}

export interface Countdown {
  id: string;
  title: string;
  targetDate: string;
  category: string;
  color?: string;
  /** 一句话备忘（决策 P-2）：仅本地存储，不进同步域（SYNC_DOMAINS 不含 countdowns）。 */
  motto?: string;
  createdAt: string;
}

export interface DailyJournal {
  date: string;
  lifeLog: string;
  showInLibrary?: boolean;
  mood?: string;
  starred?: boolean;
  updatedAt?: string;
}

export interface DailyStat {
  date: string;
  focusDuration: number;
}

export interface CourseSchedule {
  id: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  location?: string;
  weekType: 'all' | 'odd' | 'even';
  startWeek: number;
  endWeek: number;
}

export interface Course {
  id: string;
  name: string;
  teacher?: string;
  color: string;
  defaultLocation?: string;
  schedule: CourseSchedule[];
  semesterId: string;
  note?: string;
  linkedTaskIds?: string[];
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface CourseException {
  id: string;
  courseId: string;
  originalDate: string;
  type: 'cancel' | 'modify' | 'note';
  newStartTime?: string;
  newEndTime?: string;
  newLocation?: string;
  reason?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface Semester {
  id: string;
  name: string;
  startDate: string;
  totalWeeks: number;
  isCurrent: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface WeeklyReview {
  id: string;
  startDate: string;
  endDate: string;
  content: string;
  nextWeekPlan?: string;
  statsSnapshot?: {
    totalFocusMinutes: number;
    completedTasks: number;
    completionRate: number;
  };
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export type ReflectionLetterDimension =
  | 'task'
  | 'focus'
  | 'sleep'
  | 'diet'
  | 'water'
  | 'habit'
  | 'journal'
  | 'overall';

export type ReflectionDataStatus = 'sufficient' | 'limited';

export interface ReflectionLetterObservation {
  dimension: ReflectionLetterDimension;
  text: string;
  dataStatus: ReflectionDataStatus;
  evidence: string[];
}

export type ReflectionLetterActionStatus =
  | 'suggested'
  | 'confirmed'
  | 'rejected'
  | 'rewritten';

export interface ReflectionLetterAction {
  title: string;
  note?: string;
  status: ReflectionLetterActionStatus;
  confirmedTaskId?: string;
  rewrittenTitle?: string;
  actionExecutionId?: string;
}

export interface AIReflectionOperationDigestItem {
  commandLabel: string;
  resultSummary: string;
  executedAt: string;
  executor: 'auto' | 'user-confirmed';
  undone: boolean;
}

export interface AIReflectionOperationDigest {
  weekStart: string;
  weekEnd: string;
  summary: string;
  items: AIReflectionOperationDigestItem[];
}

export interface ReflectionLetterLastWeekReview {
  lastLetterId: string;
  actionTitle: string;
  taskStatus: 'completed' | 'partial' | 'open' | 'missing';
  comment: string;
}

export interface ReflectionLetter {
  id: string;
  weekStart: string;
  weekEnd: string;
  generatedAt: string;
  providerModel?: string;
  observations: ReflectionLetterObservation[];
  suggestedAction: ReflectionLetterAction;
  lastWeekReview?: ReflectionLetterLastWeekReview;
  encouragement: string;
  privacyLevel: 'S1-local';
  derivedFrom: string[];
  aiOperationDigest?: AIReflectionOperationDigest;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export type SleepQuality = 1 | 2 | 3 | 4 | 5;

export type SleepRecordSource =
  | 'manual'
  | 'import-huawei'
  | 'import-xiaomi'
  | 'import-mapped'
  | 'sync';

export interface SleepNapSession {
  id: string;
  startTime: string;
  endTime: string;
  duration: number;
  note?: string;
  source?: SleepRecordSource;
}

export interface SleepRecord {
  id: string;
  date: string;
  bedTime: string;
  wakeTime: string;
  duration: number;
  quality: SleepQuality;
  tags: string[];
  memo?: string;
  sleepLatencyMinutes?: number;
  nightAwakenings?: number;
  wakeEnergy?: 1 | 2 | 3 | 4 | 5;
  naps?: SleepNapSession[];
  source?: SleepRecordSource;
  sourceUpdatedAt?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface DBData {
  tasks: Task[];
  taskOccurrences?: TaskOccurrenceRecord[];
  habits: Habit[];
  habitRecords: HabitRecord[];
  focusLogs: FocusLog[];
  progressRecords?: ProgressRecord[];
  countdowns: Countdown[];
  journals: { [date: string]: DailyJournal };
  dailyStats?: DailyStat[];
  courses: Course[];
  courseExceptions: CourseException[];
  semesters: Semester[];
  weeklyReviews: WeeklyReview[];
  sleepRecords: SleepRecord[];
  dietRecords: DietRecord[];
  dietFavorites?: DietFavorite[];
  waterRecords: DailyWater[];
  aiMemoryCards?: AIMemoryCard[];
  aiChatSessions?: AIChatSession[];
  aiChatMessages?: AIChatMessage[];
  aiActionProposals?: AIActionProposal[];
  aiActionExecutions?: AIActionExecution[];
  aiAssistantProfiles?: AIAssistantProfile[];
  aiExternalToolConfigs?: AIExternalToolConfig[];
  reflectionLetters?: ReflectionLetter[];
  settings?: AppSettings;
}

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type FoodSource =
  | 'canteen'
  | 'takeout'
  | 'homemade'
  | 'restaurant'
  | 'fruit'
  | 'snack'
  | 'drink'
  | 'other'
  | 'healthy'
  | 'unhealthy'
  | 'high-protein'
  | 'low-carb'
  | 'vegan'
  | 'spicy'
  | 'sweet'
  | 'salty'
  | 'greasy'
  | 'light';
export type DietFeeling = 'hungry' | 'perfect' | 'full' | 'stuffed' | 'greasy' | 'light';

export interface DietRecord {
  id: string;
  date: string;
  time: string;
  type: MealType;
  name: string;
  image?: string;
  icon?: string;
  icons?: string[];
  tags: FoodSource[];
  feeling?: DietFeeling;
  cost?: number;
  healthScore?: 1 | 2 | 3 | 4 | 5;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface DietFavorite {
  id: string;
  name: string;
  icons: string[];
  tags: FoodSource[];
  feeling?: DietFeeling;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  lastUsedAt?: string | null;
}

export interface WaterIntake {
  intakeId: string;
  time: string;
  amount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface DailyWater {
  id: string;
  date: string;
  amount: number;
  goal: number;
  goalUpdatedAt: string;
  intakes: WaterIntake[];
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface DailySummarySections {
  sleep: boolean;
  focus: boolean;
  diet: boolean;
  journal: boolean;
  tasks: boolean;
  projectProgress: boolean;
  habits: boolean;
  tomorrowTasks: boolean;
}

export type FocusClockDisplayMode = 'timer' | 'clock' | 'both';
export type FocusClockHourCycle = '24h' | '12h';
export type FocusTimeSize = 'compact' | 'normal' | 'large';
export type FocusFloatingLayoutPreset = 'compact' | 'standard' | 'bar';
export type FocusFloatingResponsiveLayout = 'standard' | 'bar' | 'stack';

export interface FocusFloatingWindowDelta {
  deltaX: number;
  deltaY: number;
}

export type FocusFloatingResizeEdge =
  | 'n'
  | 's'
  | 'e'
  | 'w'
  | 'ne'
  | 'nw'
  | 'se'
  | 'sw';

export interface FocusFloatingWindowResizeDelta extends FocusFloatingWindowDelta {
  edge: FocusFloatingResizeEdge;
}

export interface FocusDisplaySettings {
  clockMode: FocusClockDisplayMode;
  clockHourCycle: FocusClockHourCycle;
  showClockSeconds: boolean;
  fontFamily: string;
  timeSize: FocusTimeSize;
}

/** 周复盘定时提醒（设备级，不进同步）：仅周五/六/日/周一可选，每周最多一次应用内提示。 */
export type ReflectionScheduleWeekday = 'monday' | 'friday' | 'saturday' | 'sunday';

export interface WeeklyReflectionScheduleSettings {
  enabled: boolean;
  weekday: ReflectionScheduleWeekday;
  /** 最近一次提示的日期（YYYY-MM-DD），防止同一天重复提示。 */
  lastPromptedDate?: string | null;
}

export interface FocusFloatingDisplaySettings {
  layoutPreset: FocusFloatingLayoutPreset;
  showTargetName: boolean;
  width: number;
  height: number;
}

export interface FocusFloatingDebugSnapshot {
  displaySettings: FocusFloatingDisplaySettings;
  windowBounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
  contentBounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
  visible: boolean;
  destroyed: boolean;
  pendingProgrammaticResize: {
    bounds: {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    expiresAtMs: number;
  } | null;
  url: string | null;
}

export type ResolvedThemeMode = 'emerald' | 'sunrise' | 'sunset' | 'mist' | 'sky' | 'soil';
export type ColorModePreference = 'light' | 'dark' | 'schedule' | 'system';
export type ResolvedColorMode = 'light' | 'dark';
export type ThemeAccentPreference = 'manual' | 'time';

export interface StartupThemeSnapshot {
  userTheme: AppSettings['general']['theme'];
  theme: ResolvedThemeMode;
  backgroundColor: string;
  colorScheme: ResolvedColorMode;
  colorMode?: ResolvedColorMode;
  colorModePref?: ColorModePreference;
  themePref?: ThemeAccentPreference;
}

export interface StartupSnapshot extends StartupThemeSnapshot {
  showSplashScreen: boolean;
}

/** 番茄钟循环配置。整组作为单条 userSettings 路径参与跨设备同步。 */
export interface PomodoroSettings {
  enabled: boolean;
  rounds: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  sets: number;
  autoStartNext: boolean;
}

export interface AppSettings {
  general: {
    username: string;
    avatar?: string;
    theme: 'emerald' | 'sunrise' | 'sunset' | 'mist' | 'sky' | 'soil' | 'auto' | 'light' | 'dark' | 'system';
    signature?: string;
    exportPath?: string;
    greetings?: {
      morning?: string;
      afternoon?: string;
      evening?: string;
    };
  };
  companion: {
    useCustomName: boolean;
    customName?: string;
    tone: 'gentle' | 'calm' | 'light';
    nameUsage: 'balanced' | 'always' | 'minimal';
    lateNightCare: boolean;
    focusCare: boolean;
  };
  schedule: {
    startHour: number;
    endHour: number;
    startOfWeek: 1 | 0;
    dayStartHour: number;
    timeFormat: '12h' | '24h';
    dateFormat: 'YYYY-MM-DD' | 'YYYY年MM月DD日' | 'MM/DD/YYYY' | 'DD.MM.YYYY';
    dateSeparator: '-' | '/' | '.';
  };
  focus: {
    defaultDuration: number;
    allowManualEntry: boolean;
    pomodoro: PomodoroSettings;
    sounds: {
      enabled?: boolean;
      volume: number;
    };
    display: FocusDisplaySettings;
  };
  notifications: {
    dailySummary: {
      enabled: boolean;
      time: string;
    };
    focusReminder: {
      enabled: boolean;
      interval: number;
    };
  };
  interface: {
    showSplashScreen: boolean;
    buttonSfxEnabled?: boolean;
    closeAction: 'ask' | 'quit' | 'tray';
    colorModePref?: ColorModePreference;
    themeAccent?: ResolvedThemeMode;
    themeTimeAuto?: boolean;
    uiZoomFactor?: number;
  };
  diet: {
    dailyWaterGoal: number;
  };
  dailySummary: {
    sections: DailySummarySections;
  };
  sync: {
    serverBaseUrl?: string;
  };
  ai: {
    providerPreset: AIProviderPreset;
    baseUrl?: string;
    model?: string;
    enableStreaming: boolean;
    allowWellnessWrites: boolean;
    lastValidatedAt?: string | null;
    lastValidation?: AIConnectionValidationResult | null;
    weeklyReflectionSchedule?: WeeklyReflectionScheduleSettings;
  };
  syncMetadata?: UserSettingsSyncMetadata;
}

export type UserSettingsPath =
  | 'general.username'
  | 'general.avatar'
  | 'general.theme'
  | 'general.signature'
  | 'general.greetings'
  | 'companion.useCustomName'
  | 'companion.customName'
  | 'companion.tone'
  | 'companion.nameUsage'
  | 'companion.lateNightCare'
  | 'companion.focusCare'
  | 'schedule.startHour'
  | 'schedule.endHour'
  | 'schedule.startOfWeek'
  | 'schedule.dayStartHour'
  | 'schedule.timeFormat'
  | 'schedule.dateFormat'
  | 'schedule.dateSeparator'
  | 'focus.defaultDuration'
  | 'focus.allowManualEntry'
  | 'focus.pomodoro'
  | 'focus.sounds.enabled'
  | 'focus.display.clockMode'
  | 'focus.display.clockHourCycle'
  | 'focus.display.showClockSeconds'
  | 'focus.display.fontFamily'
  | 'focus.display.timeSize'
  | 'notifications.dailySummary.enabled'
  | 'notifications.dailySummary.time'
  | 'notifications.focusReminder.enabled'
  | 'notifications.focusReminder.interval'
  | 'diet.dailyWaterGoal'
  | 'dailySummary.sections.sleep'
  | 'dailySummary.sections.focus'
  | 'dailySummary.sections.diet'
  | 'dailySummary.sections.journal'
  | 'dailySummary.sections.tasks'
  | 'dailySummary.sections.projectProgress'
  | 'dailySummary.sections.habits'
  | 'dailySummary.sections.tomorrowTasks';

export type UserSettingsPathUpdatedAt = Record<UserSettingsPath, string | null>;
export type UserSettingsPathOperation = 'upsert' | 'delete';
export type UserSettingsPathOperations = Record<
  UserSettingsPath,
  UserSettingsPathOperation | null
>;

export interface UserSettingsSyncMetadata {
  userSettingsPathUpdatedAt: UserSettingsPathUpdatedAt;
  userSettingsPathOperations: UserSettingsPathOperations;
}

export interface UserSettingsSyncMetadataPatch {
  userSettingsPathUpdatedAt?: Partial<UserSettingsPathUpdatedAt>;
  userSettingsPathOperations?: Partial<UserSettingsPathOperations>;
}

export type AppSettingsPatch = {
  general?: Partial<AppSettings['general']>;
  companion?: Partial<AppSettings['companion']>;
  schedule?: Partial<AppSettings['schedule']>;
  focus?: Partial<Omit<AppSettings['focus'], 'sounds' | 'display' | 'pomodoro'>> & {
    pomodoro?: Partial<PomodoroSettings>;
    sounds?: Partial<AppSettings['focus']['sounds']>;
    display?: Partial<AppSettings['focus']['display']>;
  };
  notifications?: Partial<Omit<AppSettings['notifications'], 'dailySummary' | 'focusReminder'>> & {
    dailySummary?: Partial<AppSettings['notifications']['dailySummary']>;
    focusReminder?: Partial<AppSettings['notifications']['focusReminder']>;
  };
  interface?: Partial<AppSettings['interface']>;
  diet?: Partial<AppSettings['diet']>;
  dailySummary?: {
    sections?: Partial<AppSettings['dailySummary']['sections']>;
  };
  sync?: Partial<AppSettings['sync']>;
  ai?: Partial<AppSettings['ai']>;
  syncMetadata?: UserSettingsSyncMetadataPatch;
};

export type UserSettings = {
  general: Pick<AppSettings['general'], 'username' | 'avatar' | 'theme' | 'signature' | 'greetings'>;
  companion: AppSettings['companion'];
  schedule: AppSettings['schedule'];
  focus: {
    defaultDuration: AppSettings['focus']['defaultDuration'];
    allowManualEntry: AppSettings['focus']['allowManualEntry'];
    pomodoro: AppSettings['focus']['pomodoro'];
    sounds: Pick<AppSettings['focus']['sounds'], 'enabled'>;
    display: AppSettings['focus']['display'];
  };
  notifications: AppSettings['notifications'];
  diet: AppSettings['diet'];
  dailySummary: AppSettings['dailySummary'];
};

export type DeviceSettings = {
  general: Pick<AppSettings['general'], 'exportPath'>;
  focus: {
    sounds: Pick<AppSettings['focus']['sounds'], 'volume'>;
  };
  interface: AppSettings['interface'];
  sync: AppSettings['sync'];
  ai: AppSettings['ai'];
};

export interface UserSettingsEnvelope {
  values: UserSettings;
  metadata: UserSettingsSyncMetadata;
}

export interface NormalizedSettings {
  settings: AppSettings;
  userSettings: UserSettings;
  deviceSettings: DeviceSettings;
  userSettingsEnvelope: UserSettingsEnvelope;
}

export type SleepImportVendor = 'huawei' | 'xiaomi' | 'mapped';

export interface SleepImportRowDraft {
  date: string;
  bedTime: string;
  wakeTime: string;
  quality?: SleepQuality;
  memo?: string;
  sleepLatencyMinutes?: number;
  nightAwakenings?: number;
  wakeEnergy?: 1 | 2 | 3 | 4 | 5;
  source?: SleepRecordSource;
}

export interface SleepImportConflict {
  date: string;
  existingRecordId: string;
  reason: string;
}

export interface SleepImportBatchResult {
  created: number;
  updated: number;
  skipped: number;
  conflicts: SleepImportConflict[];
}
