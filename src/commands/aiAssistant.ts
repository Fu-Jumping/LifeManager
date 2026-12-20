import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { formatLocalClockTime, isValidCalendarDate } from '../utils/logicalDate';
import type {
  AIAssistantDietCandidate,
  AIAssistantFocusCandidate,
  AIAssistantHabitCandidate,
  AIAssistantHabitRecordCandidate,
  AIAssistantProjectProgressCandidate,
  AIAssistantSleepCandidate,
  AIAssistantTaskCandidate,
  AIAssistantTaskUpdateCandidate,
  AIAssistantWaterCandidate,
  AIAssistantWeeklyReviewDraft,
} from '../types/ai';
import type {
  AppSettings,
  CourseException,
  DBData,
  DietRecord,
  DietFeeling,
  FoodSource,
  Habit,
  FocusLog,
  MealType,
  ProgressRecord,
  SleepNapSession,
  SleepQuality,
  Task,
  TaskScene,
} from '../types';
import {
  createJournalCommands,
  type JournalCommands,
} from './journals';
import {
  createTaskCommands,
  type SaveTaskResult,
  type TaskCommands,
} from './tasks';
import {
  createWeeklyReviewCommands,
  type SaveWeeklyReviewResult,
  type WeeklyReviewCommands,
} from './weeklyReviews';
import {
  createFocusCommands,
  type FocusCommands,
} from './focus';
import {
  createHabitCommands,
  type HabitCommands,
  type SaveHabitResult,
  type UpsertHabitRecordResult,
} from './habits';
import {
  createWellnessCommands,
  type AddWaterIntakeResult,
  type SaveDietRecordResult,
  type SaveSleepRecordResult,
  type SetWaterGoalResult,
  type WellnessCommands,
} from './wellness';
import {
  createTaskProgressCommands,
  type TaskProgressCommands,
} from './taskProgress';
import {
  saveCourseException as defaultSaveCourseException,
  type CalendarCommands,
  type SaveCourseExceptionResult,
} from './calendar';
import {
  journalRepository,
  type JournalRepository,
} from '../repositories/journalRepository';
import {
  wellnessRepository,
  type WellnessRepository,
} from '../repositories/wellnessRepository';
import {
  weeklyReviewRepository,
  type WeeklyReviewRepository,
} from '../repositories/weeklyReviewRepository';
import { getDB } from '../services/db';
import {
  buildFocusLogDraftFromForm,
  findFocusLogConflicts,
  isFocusLogDraftInFuture,
} from '../utils/focusLogForm';
import { isProjectTask } from '../services/projectRules';
import { readSettingsSnapshot } from '../services/settingsSnapshot';
import {
  getDefaultTaskColorFromSettings,
  getFallbackTaskQuadrant,
  getFallbackTaskScene,
  getFallbackTaskStatus,
  inferTaskSceneFromText,
  normalizeAIAssistantTaskScene,
} from '../shared/taskDefaults';
import { normalizeDateRange } from '../shared/ai/dateRangePhraseLexicon';

export interface AppendJournalDraftInput {
  date: string;
  appendText: string;
  showInLibrary?: boolean;
}

export interface ConfirmWeeklyReviewDraftInput {
  startDate: string;
  endDate: string;
  draft: AIAssistantWeeklyReviewDraft;
}

export interface ConfirmSleepCandidateOptions {
  defaultDate: string;
  nowIso?: string;
  defaultQuality?: SleepQuality;
}

export interface ConfirmDietCandidateOptions {
  defaultDate: string;
  nowIso?: string;
  defaultMealType?: MealType;
}

export interface ConfirmFocusCandidateOptions {
  defaultDate: string;
  nowIso?: string;
}

export interface ConfirmProjectProgressCandidateOptions {
  taskId: string;
  defaultDate: string;
  source: NonNullable<ProgressRecord['source']>;
  nowIso?: string;
}

export interface ConfirmWaterCandidateOptions {
  defaultDate: string;
  defaultGoal?: number;
  nowIso?: string;
}

export interface ConfirmFocusCandidateResult {
  focusLog: Omit<FocusLog, 'id'>;
  focusLogs: FocusLog[];
  tasks: DBData['tasks'];
  habits: DBData['habits'];
  habitRecords: DBData['habitRecords'];
}

export interface ConfirmHabitRecordCandidateOptions {
  defaultDate: string;
  nowIso?: string;
}

/** planDate 非 ISO 被拒写时的可读提示，随确认结果返回（能力#11 纵深防御）。 */
export type ConfirmTaskCandidateResult = SaveTaskResult & {
  planDateWarning?: string;
};

export interface ConfirmHabitCandidateOptions {
  defaultDate: string;
  nowIso?: string;
}

export interface ConfirmHabitCandidateResult {
  habitResult: SaveHabitResult;
  habitRecordResult?: UpsertHabitRecordResult;
  habits: Habit[];
}

export interface ConfirmWaterCandidateResult {
  date: string;
  appliedGoal: boolean;
  intakeCount: number;
  goalResult?: SetWaterGoalResult;
  intakeResults: AddWaterIntakeResult[];
}

export interface ConfirmProjectProgressCandidateResult {
  changed: boolean;
  task?: Task;
  tasks: Task[];
  reopened: boolean;
}

export interface ConfirmCourseExceptionInput {
  courseId: string;
  /** 单次例外生效的自然日（YYYY-MM-DD）。 */
  date: string;
  /** 对齐 CourseException.type：cancel=停课、modify=单次调课、note=仅备注。 */
  type: CourseException['type'];
  newStartTime?: string;
  newEndTime?: string;
  newLocation?: string;
  note?: string;
}

export interface ConfirmCourseExceptionResult extends SaveCourseExceptionResult {
  courseName: string;
}

export interface AIAssistantCommands {
  confirmTaskCandidate: (
    candidate: AIAssistantTaskCandidate,
    options: {
      defaultPlanDate?: string;
      nowIso?: string;
    },
  ) => Promise<ConfirmTaskCandidateResult>;
  confirmTaskUpdateCandidate: (
    candidate: AIAssistantTaskUpdateCandidate,
    options: {
      taskId: string;
      nowIso?: string;
    },
  ) => Promise<SaveTaskResult>;
  confirmProjectProgressCandidate: (
    candidate: AIAssistantProjectProgressCandidate,
    options: ConfirmProjectProgressCandidateOptions,
  ) => Promise<ConfirmProjectProgressCandidateResult>;
  appendDailySummaryDraft: (
    input: AppendJournalDraftInput,
  ) => ReturnType<JournalCommands['upsertJournalEntry']>;
  confirmWeeklyReviewDraft: (
    input: ConfirmWeeklyReviewDraftInput,
    nowIso?: string,
  ) => Promise<SaveWeeklyReviewResult>;
  confirmFocusCandidate: (
    candidate: AIAssistantFocusCandidate,
    options: ConfirmFocusCandidateOptions,
  ) => Promise<ConfirmFocusCandidateResult>;
  confirmSleepCandidate: (
    candidate: AIAssistantSleepCandidate,
    options: ConfirmSleepCandidateOptions,
  ) => Promise<SaveSleepRecordResult>;
  confirmHabitRecordCandidate: (
    candidate: AIAssistantHabitRecordCandidate,
    options: ConfirmHabitRecordCandidateOptions,
  ) => Promise<UpsertHabitRecordResult>;
  confirmHabitCandidate: (
    candidate: AIAssistantHabitCandidate,
    options: ConfirmHabitCandidateOptions,
  ) => Promise<ConfirmHabitCandidateResult>;
  confirmDietCandidate: (
    candidate: AIAssistantDietCandidate,
    options: ConfirmDietCandidateOptions,
  ) => Promise<SaveDietRecordResult>;
  confirmWaterCandidate: (
    candidate: AIAssistantWaterCandidate,
    options: ConfirmWaterCandidateOptions,
  ) => Promise<ConfirmWaterCandidateResult>;
  confirmCourseException: (
    input: ConfirmCourseExceptionInput,
    nowIso?: string,
  ) => Promise<ConfirmCourseExceptionResult>;
}

interface AIAssistantCommandDeps {
  taskCommands?: TaskCommands;
  journalCommands?: JournalCommands;
  weeklyReviewCommands?: WeeklyReviewCommands;
  focusCommands?: FocusCommands;
  habitCommands?: HabitCommands;
  wellnessCommands?: WellnessCommands;
  taskProgressCommands?: TaskProgressCommands;
  calendarCommands?: Pick<CalendarCommands, 'saveCourseException' | 'softDeleteCourseException'>;
  wellnessRepo?: WellnessRepository;
  journalRepo?: JournalRepository;
  weeklyReviewRepo?: WeeklyReviewRepository;
  readSnapshot?: () => Promise<DBData>;
  readSettings?: typeof readSettingsSnapshot;
  createId?: () => string;
}

/** 追加合并的唯一实现：追加段以空行拼在既有正文之后；撤销回滚也用它反推「追加后应有正文」。 */
export const appendTextBlock = (existingText: string | undefined, appendText: string): string => {
  const existing = existingText?.trim() ?? '';
  const incoming = appendText.trim();

  if (!existing) {
    return incoming;
  }

  if (!incoming) {
    return existing;
  }

  return `${existing}\n\n${incoming}`;
};

const TIME_PATTERN = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;

const parseClockTime = (
  value: string | undefined,
): { hour: number; minute: number; second?: number } | null => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }

  const match = TIME_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }

  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  const second = match[3] ? Number.parseInt(match[3], 10) : undefined;

  if (
    hour < 0
    || hour > 23
    || minute < 0
    || minute > 59
    || (second !== undefined && (second < 0 || second > 59))
  ) {
    return null;
  }

  return { hour, minute, second };
};

const normalizeTime = (value: string | undefined, fallback: string): string => {
  const trimmed = value?.trim();
  if (!trimmed || !parseClockTime(trimmed)) {
    return fallback;
  }

  return trimmed.slice(0, 5);
};

const hasExplicitTime = (value: string | undefined): value is string => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return false;
  }

  return parseClockTime(trimmed) !== null;
};

const resolveDurationMinutes = (bedTime: string, wakeTime: string): number => {
  const [bedHour, bedMinute] = bedTime.split(':').map((value) => Number.parseInt(value, 10));
  const [wakeHour, wakeMinute] = wakeTime.split(':').map((value) => Number.parseInt(value, 10));
  const bedTotal = bedHour * 60 + bedMinute;
  const wakeTotal = wakeHour * 60 + wakeMinute;
  const rawDiff = wakeTotal - bedTotal;
  return rawDiff >= 0 ? rawDiff : rawDiff + 24 * 60;
};

const requirePositiveFocusDuration = (duration: number): number => {
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('专注候选时长必须大于 0');
  }

  return duration;
};

const assertHabitCandidateBasics = (candidate: AIAssistantHabitCandidate): void => {
  if (!candidate.title.trim()) {
    throw new Error('习惯候选缺少标题');
  }

  if (!Number.isFinite(candidate.goal) || candidate.goal <= 0) {
    throw new Error('习惯候选缺少有效目标');
  }

  if (!candidate.unit.trim()) {
    throw new Error('习惯候选缺少单位');
  }
};

const resolveFocusDuration = (candidate: AIAssistantFocusCandidate): number => {
  if (hasExplicitTime(candidate.startTime) && hasExplicitTime(candidate.endTime)) {
    return requirePositiveFocusDuration(resolveDurationMinutes(
      normalizeTime(candidate.startTime, '00:00'),
      normalizeTime(candidate.endTime, '00:00'),
    ));
  }

  if (typeof candidate.duration === 'number' && Number.isFinite(candidate.duration) && candidate.duration > 0) {
    return candidate.duration;
  }

  throw new Error('专注候选缺少明确时长');
};

const resolveFallbackMealTime = (mealType: MealType, nowIso: string): string => {
  switch (mealType) {
    case 'breakfast':
      return '08:00';
    case 'lunch':
      return '12:00';
    case 'dinner':
      return '17:00';
    case 'snack':
    default:
      return normalizeTime(formatLocalClockTime(nowIso), '15:00');
  }
};

const createAIWaterIntakeId = (
  date: string,
  index: number,
  amount: number,
  time: string,
): string => `ai-water:${date}:${index}:${time}:${Math.round(amount)}`;

const toMinuteOfDay = (time: string): number => {
  const [hour, minute] = time.split(':').map((value) => Number.parseInt(value, 10));
  return hour * 60 + minute;
};

const toClockTime = (minuteOfDay: number): string => {
  const normalizedMinute = ((minuteOfDay % (24 * 60)) + (24 * 60)) % (24 * 60);
  const hour = String(Math.floor(normalizedMinute / 60)).padStart(2, '0');
  const minute = String(normalizedMinute % 60).padStart(2, '0');
  return `${hour}:${minute}`;
};

const resolveAvailableDietTime = (
  records: DietRecord[],
  date: string,
  requestedTime: string,
): string => {
  const occupied = new Set(
    records
      .filter((record) => record.date === date && !record.deletedAt)
      .map((record) => normalizeTime(record.time, '00:00')),
  );

  if (!occupied.has(requestedTime)) {
    return requestedTime;
  }

  const startMinute = toMinuteOfDay(requestedTime);
  for (let offset = 1; offset < 24 * 60; offset += 1) {
    const nextTime = toClockTime(startMinute + offset);
    if (!occupied.has(nextTime)) {
      return nextTime;
    }
  }

  return requestedTime;
};

const normalizeCandidateText = (value: string | undefined): string =>
  (value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();

const inferTaskScene = (
  candidate: Pick<AIAssistantTaskCandidate, 'title' | 'description' | 'scene'>,
): TaskScene | undefined => {
  const explicitScene = normalizeAIAssistantTaskScene(candidate.scene);
  if (explicitScene) {
    return explicitScene;
  }

  return inferTaskSceneFromText(candidate.title, candidate.description);
};

const resolveTaskSceneForWrite = (
  candidate: Pick<AIAssistantTaskCandidate, 'title' | 'description' | 'scene'>,
): TaskScene => inferTaskScene(candidate) ?? getFallbackTaskScene();

const resolveTaskColorForWrite = (
  candidateColor: string | undefined,
  settings?: Pick<AppSettings, 'general'> | null,
): string => candidateColor?.trim() || getDefaultTaskColorFromSettings(settings);

const hasTaskUpdatePatch = (
  candidate: AIAssistantTaskUpdateCandidate,
): boolean => Boolean(
  candidate.title?.trim()
  || candidate.description?.trim()
  || candidate.planDate?.trim()
  || candidate.estimatedMinutes !== undefined
  || candidate.startTime?.trim()
  || candidate.endTime?.trim()
  || candidate.color?.trim()
  || candidate.scene
  || candidate.quadrant
  || candidate.status,
);

const assertConfirmDate = (rawDate: string | undefined, fallbackDate: string, label: string): string => {
  const value = (rawDate ?? fallbackDate).trim();
  if (!isValidCalendarDate(value)) {
    throw new Error(`${label}格式无效（需要 YYYY-MM-DD 有效日期）`);
  }
  return value;
};

const isNumericProjectProgressMode = (
  mode: AIAssistantProjectProgressCandidate['mode'],
): mode is 'delta' | 'absolute' => mode === 'delta' || mode === 'absolute';

const mapProjectProgressModeToStatus = (
  mode: Exclude<AIAssistantProjectProgressCandidate['mode'], 'delta' | 'absolute'>,
): 'paused' | 'completed' | 'in_progress' => {
  if (mode === 'pause') {
    return 'paused';
  }

  if (mode === 'complete') {
    return 'completed';
  }

  return 'in_progress';
};

const normalizeCandidateTags = (tags: string[] | undefined): string[] =>
  (tags ?? [])
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);

const normalizeOptionalCandidateTags = (tags: string[] | undefined): string[] | undefined => {
  if (tags === undefined) {
    return undefined;
  }

  return normalizeCandidateTags(tags);
};

const normalizeCandidateFoodSources = (
  tags: FoodSource[] | undefined,
): FoodSource[] => normalizeCandidateTags(tags) as FoodSource[];

const normalizeCandidateSleepQuality = (
  quality: SleepQuality | undefined,
  fallback: SleepQuality,
): SleepQuality => quality ?? fallback;

const normalizeCandidateSleepWakeEnergy = (
  wakeEnergy: AIAssistantSleepCandidate['wakeEnergy'],
): AIAssistantSleepCandidate['wakeEnergy'] => (
  wakeEnergy && wakeEnergy >= 1 && wakeEnergy <= 5 ? wakeEnergy : undefined
);

const normalizeCandidateNonNegativeInteger = (
  value: number | undefined,
): number | undefined => (
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : undefined
);

const normalizeCandidateSleepNaps = (
  naps: AIAssistantSleepCandidate['naps'],
  createId: () => string,
): SleepNapSession[] | undefined => {
  if (naps === undefined) {
    return undefined;
  }

  return naps.flatMap((nap, index) => {
    if (!hasExplicitTime(nap.startTime) || !hasExplicitTime(nap.endTime)) {
      return [];
    }

    const startTime = normalizeTime(nap.startTime, '00:00');
    const endTime = normalizeTime(nap.endTime, '00:00');
    const duration = normalizeCandidateNonNegativeInteger(nap.duration)
      ?? resolveDurationMinutes(startTime, endTime);
    if (!Number.isFinite(duration) || duration <= 0) {
      return [];
    }

    return [{
      id: `${createId()}-nap-${index}`,
      startTime,
      endTime,
      duration,
      note: nap.note?.trim() || undefined,
      source: 'manual',
    }];
  });
};

const normalizeCandidateDietFeeling = (
  feeling: DietFeeling | undefined,
): DietFeeling | undefined => feeling;

const requireCandidateHabitValue = (value: number | undefined, errorMessage: string): number => {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }

  throw new Error(errorMessage);
};

const assertHabitFrequencyIsComplete = (candidate: AIAssistantHabitCandidate): void => {
  const { frequency } = candidate;

  if (frequency.type === 'weekly') {
    if (!Array.isArray(frequency.days) || frequency.days.length === 0) {
      throw new Error('Weekly habit is missing valid repeat days');
    }
    return;
  }

  if (frequency.type === 'monthly') {
    if (!Array.isArray(frequency.days) || frequency.days.length === 0) {
      throw new Error('Monthly habit is missing valid repeat days');
    }
    return;
  }

  if (frequency.type === 'custom') {
    const interval = frequency.interval;
    if (typeof interval !== 'number' || !Number.isInteger(interval) || interval <= 0) {
      throw new Error('Custom habit is missing a valid interval');
    }
  }
};

// 2026-11-10 S6 去重守卫：同名判定与 candidateTargetSuggestions.normalizeText 同口径
//（trim + 压缩空白 + 小写），避免「背单词/背单词 」绕过。
const normalizeHabitTitleForDedupe = (value: string): string =>
  value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase();

export const createAIAssistantCommands = (
  deps: AIAssistantCommandDeps = {},
): AIAssistantCommands => {
  const taskCommands = deps.taskCommands ?? createTaskCommands();
  const journalCommands = deps.journalCommands ?? createJournalCommands();
  const weeklyReviewCommands = deps.weeklyReviewCommands ?? createWeeklyReviewCommands();
  const focusCommands = deps.focusCommands ?? createFocusCommands();
  const habitCommands = deps.habitCommands ?? createHabitCommands();
  const wellnessCommands = deps.wellnessCommands ?? createWellnessCommands();
  const taskProgressCommands = deps.taskProgressCommands ?? createTaskProgressCommands();
  const calendarCommands = deps.calendarCommands ?? {
    saveCourseException: defaultSaveCourseException,
  };
  const wellnessRepo = deps.wellnessRepo ?? wellnessRepository;
  const journalRepo = deps.journalRepo ?? journalRepository;
  const weeklyReviewRepo = deps.weeklyReviewRepo ?? weeklyReviewRepository;
  const readSnapshot = deps.readSnapshot ?? getDB;
  const readSettings = deps.readSettings ?? readSettingsSnapshot;
  const createId = deps.createId ?? uuidv4;

  return {
    confirmTaskCandidate: async (
      candidate,
      options,
    ): Promise<ConfirmTaskCandidateResult> => {
      const settings = await readSettings();
      const nowIso = options.nowIso ?? new Date().toISOString();
      // 能力#11：parse 链路归一化之后的纵深防御——候选 planDate 若是模糊文本
      // （如「这周末」「期末考试周之前」），不再原样入库；回退默认日期并随结果
      // 返回可读提示，由用户在确认卡上补充具体日期。
      const candidatePlanDate = normalizeCandidateText(candidate.planDate)
        ? candidate.planDate?.trim()
        : undefined;
      const isIsoPlanDate = typeof candidatePlanDate === 'string'
        && /^\d{4}-\d{2}-\d{2}$/.test(candidatePlanDate);

      // 2026-11-11 R2：有限区间候选（「11月12日到15日」「连续四天」）优先落
      // dateMode:'range'——起止日期由本地词法换算，planDate 锚定开始日。
      // 纵深防御：直接调用本命令时可跳过 schema 归一化，这里再校验一次。
      const dateRange = candidate.recurring ? undefined : normalizeDateRange(candidate.dateRange) ?? undefined;
      // 区间候选自带确定起止日，模糊 planDate 不再触发回退警告。
      const planDate = dateRange
        ? dateRange.startDate
        : isIsoPlanDate ? candidatePlanDate : options.defaultPlanDate;
      const planDateWarning = isIsoPlanDate || dateRange
        ? undefined
        : candidatePlanDate
          ? `未能解析日期「${candidatePlanDate}」，已改用${planDate ?? '（空）'}；请补充具体日期（YYYY-MM-DD）`
          : undefined;

      // 2026-11-10 G3 立项①：周期候选落库 dateMode/recurringRule/startDate
      //（结构化规则由本地词法 parseRecurringPhrase 换算，startDate 用已解析 planDate 锚定）。
      const recurringRule = candidate.recurring
        ? {
          frequency: candidate.recurring.frequency,
          interval: candidate.recurring.interval,
          ...(candidate.recurring.byDay?.length ? { byDay: candidate.recurring.byDay } : {}),
        }
        : undefined;
      const saved = await taskCommands.saveTask(
        {
          id: createId(),
          title: candidate.title,
          description: candidate.description,
          status: candidate.status ?? getFallbackTaskStatus(),
          scene: resolveTaskSceneForWrite(candidate),
          quadrant: candidate.quadrant ?? getFallbackTaskQuadrant(),
          planDate,
          ...(dateRange
            ? {
              dateMode: 'range' as const,
              startDate: dateRange.startDate,
              endDate: dateRange.endDate,
            }
            : recurringRule
              ? {
                dateMode: 'recurring' as const,
                recurringRule,
                startDate: planDate,
              }
              : {}),
          isDailyPlan: candidate.isDailyPlan,
          estimatedTime: candidate.estimatedMinutes,
          ...(candidate.startTime?.trim() ? { startTime: candidate.startTime.trim() } : {}),
          ...(candidate.endTime?.trim() ? { endTime: candidate.endTime.trim() } : {}),
          color: resolveTaskColorForWrite(candidate.color, settings),
          timeSpent: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        nowIso,
      );

      return planDateWarning ? { ...saved, planDateWarning } : saved;
    },
    confirmTaskUpdateCandidate: async (
      candidate,
      options,
    ) => {
      const taskId = options.taskId.trim();
      if (!taskId) {
        throw new Error('请选择要更新的目标任务');
      }

      if (!hasTaskUpdatePatch(candidate)) {
        throw new Error('任务调整候选没有可应用的变更');
      }
      if (candidate.status) {
        const snapshot = await readSnapshot();
        const targetTask = snapshot.tasks.find((task) => task.id === taskId && !task.deletedAt);

        if (!targetTask) {
          throw new Error('\u672a\u627e\u5230\u53ef\u4ee5\u66f4\u65b0\u7684\u76ee\u6807\u4efb\u52a1');
        }

        if (isProjectTask(targetTask)) {
          throw new Error('\u9879\u76ee\u4efb\u52a1\u7684\u72b6\u6001\u8c03\u6574\u6539\u7528\u9879\u76ee\u8fdb\u5ea6\u5019\u9009');
        }
      }

      const nowIso = options.nowIso ?? new Date().toISOString();
      const result = await taskCommands.updateTaskFields(
        taskId,
        {
          ...(candidate.title?.trim() ? { title: candidate.title.trim() } : {}),
          ...(candidate.description?.trim() ? { description: candidate.description.trim() } : {}),
          ...(candidate.planDate?.trim() ? { planDate: candidate.planDate.trim() } : {}),
          ...(candidate.estimatedMinutes !== undefined
            ? { estimatedTime: candidate.estimatedMinutes }
            : {}),
          ...(candidate.startTime?.trim() ? { startTime: candidate.startTime.trim() } : {}),
          ...(candidate.endTime?.trim() ? { endTime: candidate.endTime.trim() } : {}),
          ...(candidate.color?.trim() ? { color: candidate.color.trim() } : {}),
          ...(candidate.scene ? { scene: normalizeAIAssistantTaskScene(candidate.scene) } : {}),
          ...(candidate.quadrant ? { quadrant: candidate.quadrant } : {}),
          ...(candidate.status ? { status: candidate.status } : {}),
        },
        nowIso,
      );

      if (!result.task) {
        throw new Error('未找到可以更新的目标任务');
      }

      return {
        task: result.task,
        tasks: result.tasks ?? [result.task],
        created: false,
      };
    },
    confirmProjectProgressCandidate: async (
      candidate,
      options,
    ) => {
      const taskId = options.taskId.trim();
      if (!taskId) {
        throw new Error('请选择要更新的目标项目');
      }

      const nowIso = options.nowIso ?? new Date().toISOString();
      const note = candidate.note?.trim() || undefined;

      const date = assertConfirmDate(options.defaultDate, options.defaultDate, '项目进度日期');
      if (isNumericProjectProgressMode(candidate.mode)) {
        if (typeof candidate.value !== 'number' || !Number.isFinite(candidate.value) || candidate.value < 0) {
          throw new Error('项目进度候选缺少有效非负数值');
        }

        const result = await taskProgressCommands.applyTaskProgress(
          {
            taskId,
            date,
            mode: candidate.mode,
            value: candidate.value,
            source: options.source,
            absoluteNote: note,
            deltaNote: note,
          },
          nowIso,
        );

        return {
          changed: result.changed,
          task: result.task,
          tasks: result.tasks,
          reopened: result.reopened,
        };
      }

      const result = await taskProgressCommands.setProjectTaskStatus(
        {
          taskId,
          date: options.defaultDate,
          status: mapProjectProgressModeToStatus(candidate.mode),
        },
        nowIso,
      );

      return {
        changed: result.changed,
        task: result.task,
        tasks: result.tasks,
        reopened: false,
      };
    },
    appendDailySummaryDraft: async (input) => {
      const journals = await journalRepo.readAll();
      const existingJournal = journals[input.date];

      const result = await journalCommands.upsertJournalEntry({
        date: input.date,
        lifeLog: appendTextBlock(existingJournal?.lifeLog, input.appendText),
        showInLibrary: input.showInLibrary ?? existingJournal?.showInLibrary,
      });
      // 2026-11-12 写入失败防线：主进程把写入异常转成 success:false 的结果对象，
      // 这里不检查会让三条消费方（候选确认 / 自动执行 / 提案执行）把失败当成功，
      // 移除草稿卡导致草稿静默丢失。失败必须以异常上抛，消费方既有 catch 展示反馈。
      if (!result?.success) {
        throw new Error(result?.error || '日记写入失败');
      }
      return result;
    },
    confirmWeeklyReviewDraft: async (
      input,
      nowIso = new Date().toISOString(),
    ) => {
      const startDate = assertConfirmDate(input.startDate, input.startDate, '周复盘起始日期');
      const endDate = assertConfirmDate(input.endDate, input.endDate, '周复盘结束日期');
      if (startDate > endDate) {
        throw new Error('周复盘起始日期不能晚于结束日期');
      }
      const reviews = await weeklyReviewRepo.readAll();
      const existingReview = reviews.find(
        (review) =>
          review.startDate === startDate
          && review.endDate === endDate
          && !review.deletedAt,
      );

      return weeklyReviewCommands.saveWeeklyReview(
        {
          id: existingReview?.id,
          startDate,
          endDate,
          content: appendTextBlock(existingReview?.content, input.draft.contentAppend ?? ''),
          nextWeekPlan: appendTextBlock(
            existingReview?.nextWeekPlan,
            input.draft.nextWeekPlanAppend ?? '',
          ),
        },
        nowIso,
      );
    },
    confirmFocusCandidate: async (
      candidate,
      options,
    ) => {
      const nowIso = options.nowIso ?? new Date().toISOString();
      const date = assertConfirmDate(candidate.date, options.defaultDate, '专注记录日期');
      const snapshotBeforeWrite = await readSnapshot();
      const dayStartHour = snapshotBeforeWrite.settings?.schedule?.dayStartHour;
      const normalizedStart = candidate.startTime ? normalizeTime(candidate.startTime, '') : '';
      const normalizedEnd = candidate.endTime ? normalizeTime(candidate.endTime, '') : '';
      const startMinutes = normalizedStart ? toMinuteOfDay(normalizedStart) : null;
      const endMinutes = normalizedEnd ? toMinuteOfDay(normalizedEnd) : null;
      const allowCrossMidnight = Boolean(
        startMinutes !== null
        && endMinutes !== null
        && endMinutes < startMinutes
        && startMinutes >= 12 * 60
        && (endMinutes + 24 * 60 - startMinutes) <= 12 * 60,
      );
      const focusLogDraft = buildFocusLogDraftFromForm(
        {
          date,
          startTime: candidate.startTime ?? null,
          endTime: candidate.endTime ?? null,
          duration: resolveFocusDuration(candidate),
          tag:
            candidate.tag?.trim()
            || candidate.taskTargetHint?.trim()
            || candidate.habitTargetHint?.trim()
            || '专注记录',
          content: candidate.content?.trim() || undefined,
          taskId: candidate.selectedTaskId?.trim() || undefined,
          habitId: candidate.selectedHabitId?.trim() || undefined,
          isConcurrent: candidate.isConcurrent,
          allowCrossMidnight,
        },
        { dayStartHour, dateKind: 'logical' },
      );

      if (isFocusLogDraftInFuture(focusLogDraft, dayjs(nowIso), { dayStartHour, dateKind: 'logical' })) {
        throw new Error('不能补录未来的专注记录');
      }

      if (!focusLogDraft.isConcurrent) {
        const conflicts = findFocusLogConflicts(focusLogDraft, snapshotBeforeWrite.focusLogs, {
          dayStartHour,
          draftDateKind: 'logical',
        });
        if (conflicts.length > 0) {
          throw new Error(`与已有记录时间冲突: ${conflicts[0].tag} (${conflicts[0].startTime}-${conflicts[0].endTime})`);
        }
      }

      await focusCommands.addFocusSession(focusLogDraft);
      const snapshotAfterWrite = await readSnapshot();

      return {
        focusLog: focusLogDraft,
        focusLogs: snapshotAfterWrite.focusLogs,
        tasks: snapshotAfterWrite.tasks,
        habits: snapshotAfterWrite.habits,
        habitRecords: snapshotAfterWrite.habitRecords,
      };
    },
    confirmSleepCandidate: async (
      candidate,
      options,
    ) => {
      if (!hasExplicitTime(candidate.bedtime) || !hasExplicitTime(candidate.wakeTime)) {
        throw new Error('睡眠候选缺少明确的入睡/起床时间');
      }

      const nowIso = options.nowIso ?? new Date().toISOString();
      const date = assertConfirmDate(candidate.date, options.defaultDate, '睡眠记录日期');
      const bedTime = normalizeTime(candidate.bedtime, '23:00');
      const wakeTime = normalizeTime(candidate.wakeTime, '07:00');
      if (bedTime === wakeTime) {
        throw new Error('入睡时间与起床时间不能相同');
      }
      const snapshot = await readSnapshot();
      const existingRecord = snapshot.sleepRecords.find((record) => (
        record.date === date && !record.deletedAt
      ));
      const normalizedTags = normalizeOptionalCandidateTags(candidate.tags);
      const nextTags = normalizedTags ?? existingRecord?.tags ?? [];
      const normalizedNaps = normalizeCandidateSleepNaps(candidate.naps, createId);
      const nextNaps = normalizedNaps ?? existingRecord?.naps;

      return wellnessCommands.saveSleepRecord(
        {
          id: createId(),
          date,
          bedTime,
          wakeTime,
          duration: resolveDurationMinutes(bedTime, wakeTime),
          quality: normalizeCandidateSleepQuality(candidate.quality, options.defaultQuality ?? 3),
          tags: nextTags,
          memo: candidate.note?.trim() || undefined,
          sleepLatencyMinutes: normalizeCandidateNonNegativeInteger(candidate.sleepLatencyMinutes),
          nightAwakenings: normalizeCandidateNonNegativeInteger(candidate.nightAwakenings),
          wakeEnergy: normalizeCandidateSleepWakeEnergy(candidate.wakeEnergy),
          ...(nextNaps !== undefined ? { naps: nextNaps } : {}),
          source: 'manual',
          sourceUpdatedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        },
        nowIso,
      );
    },
    confirmHabitRecordCandidate: async (
      candidate,
      options,
    ) => {
      const habitId = candidate.selectedHabitId?.trim();
      if (!habitId) {
        throw new Error('请选择要写入的习惯');
      }

      const value = requireCandidateHabitValue(candidate.value, '习惯记录候选缺少明确数值');
      const nowIso = options.nowIso ?? new Date().toISOString();
      return habitCommands.upsertHabitRecord(
        {
          habitId,
          date: assertConfirmDate(candidate.date, options.defaultDate, '习惯打卡日期'),
          value,
          note: candidate.note?.trim() || undefined,
        },
        nowIso,
      );
    },
    confirmHabitCandidate: async (
      candidate,
      options,
    ) => {
      const nowIso = options.nowIso ?? new Date().toISOString();
      assertHabitCandidateBasics(candidate);
      assertHabitFrequencyIsComplete(candidate);

      // 2026-11-10 S6 去重守卫（E19/E45 收敛残余）：已存在同名（未删除且未归档）
      // 习惯时拒绝重复创建，反馈引导打卡/改频率；候选确认与动作提案两条写库路径
      // 都汇聚于此，单点覆盖。归档与软删的同名不算重复（允许重建）。
      const existingHabits = (await readSnapshot()).habits;
      const normalizedCandidateTitle = normalizeHabitTitleForDedupe(candidate.title);
      const duplicateHabit = existingHabits.find((habit) => (
        !habit.deletedAt
        && !habit.archived
        && normalizeHabitTitleForDedupe(habit.title) === normalizedCandidateTitle
      ));
      if (duplicateHabit) {
        throw new Error(
          `已存在同名习惯「${duplicateHabit.title}」，未重复创建。如想记录一次打卡请直接说打卡；如想调整频率或目标请说改频率。`,
        );
      }
      let initialValue: number | undefined;
      if (candidate.initialRecord) {
        initialValue = requireCandidateHabitValue(
          candidate.initialRecord.value,
          '习惯初始记录缺少明确数值',
        );
      }

      const habitId = createId();
      const habitResult = await habitCommands.saveHabit(
        {
          id: habitId,
          title: candidate.title.trim(),
          type: candidate.type,
          goal: candidate.goal,
          unit: candidate.unit.trim(),
          frequency: candidate.frequency,
          timeOfDay: candidate.timeOfDay,
          archived: false,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        },
        nowIso,
      );

      let habitRecordResult: UpsertHabitRecordResult | undefined;
      if (candidate.initialRecord) {
        try {
          habitRecordResult = await habitCommands.upsertHabitRecord(
            {
              habitId,
              date: assertConfirmDate(candidate.initialRecord.date, options.defaultDate, '习惯初始记录日期'),
              value: initialValue!,
              note: candidate.initialRecord.note?.trim() || undefined,
            },
            nowIso,
          );
        } catch (error) {
          if (habitResult.created) {
            try {
              await habitCommands.archiveHabit(habitId, nowIso);
            } catch {
              // Best-effort rollback to avoid leaving duplicate active habits behind.
            }
          }
          throw error;
        }
      }

      return {
        habitResult,
        habitRecordResult,
        habits: habitResult.habits,
      };
    },
    confirmDietCandidate: async (
      candidate,
      options,
    ) => {
      const nowIso = options.nowIso ?? new Date().toISOString();
      const date = assertConfirmDate(candidate.date, options.defaultDate, '饮食记录日期');
      const mealType = candidate.mealType ?? options.defaultMealType ?? 'snack';
      const fallbackTime = resolveFallbackMealTime(mealType, nowIso);
      const requestedTime = normalizeTime(candidate.time, fallbackTime);
      const existingDietRecords = await wellnessRepo.readDietRecords();
      const time = resolveAvailableDietTime(existingDietRecords, date, requestedTime);
      // 2026-11-10 G3 立项②：数量文本（quantityText）确认写入时折入 name
      //（「米饭」+「两碗」→「米饭（两碗）」）；name 已含同数量词时不重复折叠。
      const rawName = candidate.name.trim();
      const quantity = candidate.quantityText?.trim();
      const name = quantity && !rawName.includes(quantity)
        ? `${rawName}（${quantity}）`
        : rawName;

      return wellnessCommands.saveDietRecord(
        {
          id: createId(),
          date,
          time,
          type: mealType,
          name,
          ...(candidate.icons && candidate.icons.length > 0
            ? {
                icons: candidate.icons,
                icon: candidate.icons[0],
              }
            : {}),
          tags: normalizeCandidateFoodSources(candidate.tags),
          feeling: normalizeCandidateDietFeeling(candidate.feeling),
          ...(candidate.cost !== undefined ? { cost: candidate.cost } : {}),
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        },
        nowIso,
      );
    },
    confirmWaterCandidate: async (
      candidate,
      options,
    ) => {
      const nowIso = options.nowIso ?? new Date().toISOString();
      const date = assertConfirmDate(candidate.date, options.defaultDate, '饮水记录日期');
      const validGoal =
        typeof candidate.goal === 'number' && Number.isFinite(candidate.goal) && candidate.goal > 0
          ? Math.min(10_000, Math.max(100, candidate.goal))
          : undefined;
      const validIntakes = candidate.intakes.filter(
        (intake) => Number.isFinite(intake.amount) && intake.amount > 0 && intake.amount <= 5_000,
      );
      const defaultGoal = options.defaultGoal ?? validGoal ?? 2000;
      const normalizedGoal = validGoal ?? defaultGoal;
      const intakeResults: AddWaterIntakeResult[] = [];
      let goalResult: SetWaterGoalResult | undefined;

      if (validGoal !== undefined) {
        goalResult = await wellnessCommands.setWaterGoal(
          {
            date,
            goal: validGoal,
          },
          {
            defaultGoal,
            nowIso,
          },
        );
      }

      for (const [index, intake] of validIntakes.entries()) {
        const time = normalizeTime(intake.time, normalizeTime(formatLocalClockTime(nowIso), '12:00'));
        const result = await wellnessCommands.addWaterIntake(
          {
            date,
            amount: intake.amount,
            time,
            intakeId: createAIWaterIntakeId(date, index, intake.amount, time),
          },
          {
            defaultGoal: normalizedGoal,
            nowIso,
          },
        );
        intakeResults.push(result);
      }

      return {
        date,
        appliedGoal: validGoal !== undefined,
        intakeCount: intakeResults.length,
        goalResult,
        intakeResults,
      };
    },
    confirmCourseException: async (
      input,
      nowIso = new Date().toISOString(),
    ) => {
      const courseId = input.courseId.trim();
      if (!courseId) {
        throw new Error('请提供要调课/停课的课程');
      }

      const date = assertConfirmDate(input.date, input.date, '课程例外日期');

      const snapshot = await readSnapshot();
      const course = snapshot.courses.find(
        (item) => item.id === courseId && !item.deletedAt,
      );
      if (!course) {
        throw new Error('未找到可以设置例外的课程');
      }

      const result = await calendarCommands.saveCourseException(
        {
          id: createId(),
          courseId,
          originalDate: date,
          type: input.type,
          ...(input.newStartTime?.trim() ? { newStartTime: input.newStartTime.trim() } : {}),
          ...(input.newEndTime?.trim() ? { newEndTime: input.newEndTime.trim() } : {}),
          ...(input.newLocation?.trim() ? { newLocation: input.newLocation.trim() } : {}),
          ...(input.note?.trim() ? { note: input.note.trim() } : {}),
        },
        nowIso,
      );

      return {
        ...result,
        courseName: course.name,
      };
    },
  };
};

const defaultAIAssistantCommands = createAIAssistantCommands();

export const confirmTaskCandidate = defaultAIAssistantCommands.confirmTaskCandidate;
export const confirmTaskUpdateCandidate = defaultAIAssistantCommands.confirmTaskUpdateCandidate;
export const confirmProjectProgressCandidate = defaultAIAssistantCommands.confirmProjectProgressCandidate;
export const appendDailySummaryDraft = defaultAIAssistantCommands.appendDailySummaryDraft;
export const confirmWeeklyReviewDraft = defaultAIAssistantCommands.confirmWeeklyReviewDraft;
export const confirmFocusCandidate = defaultAIAssistantCommands.confirmFocusCandidate;
export const confirmSleepCandidate = defaultAIAssistantCommands.confirmSleepCandidate;
export const confirmHabitRecordCandidate = defaultAIAssistantCommands.confirmHabitRecordCandidate;
export const confirmHabitCandidate = defaultAIAssistantCommands.confirmHabitCandidate;
export const confirmDietCandidate = defaultAIAssistantCommands.confirmDietCandidate;
export const confirmWaterCandidate = defaultAIAssistantCommands.confirmWaterCandidate;
export const confirmCourseException = defaultAIAssistantCommands.confirmCourseException;
