import { v4 as uuidv4 } from 'uuid';
import type {
  AIAssistantDietCandidate,
  AIAssistantSleepCandidate,
  AIAssistantTaskCandidate,
  AIAssistantTaskUpdateCandidate,
  AIAssistantWaterCandidate,
  AIAssistantWeeklyReviewDraft,
} from '../types/ai';
import type {
  DietRecord,
  MealType,
  SleepQuality,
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
  createWellnessCommands,
  type AddWaterIntakeResult,
  type SaveDietRecordResult,
  type SaveSleepRecordResult,
  type SetWaterGoalResult,
  type WellnessCommands,
} from './wellness';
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

export interface AppendJournalDraftInput {
  date: string;
  appendText: string;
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

export interface ConfirmWaterCandidateOptions {
  defaultDate: string;
  defaultGoal?: number;
  nowIso?: string;
}

export interface ConfirmWaterCandidateResult {
  date: string;
  appliedGoal: boolean;
  intakeCount: number;
  goalResult?: SetWaterGoalResult;
  intakeResults: AddWaterIntakeResult[];
}

export interface AIAssistantCommands {
  confirmTaskCandidate: (
    candidate: AIAssistantTaskCandidate,
    options: {
      defaultPlanDate?: string;
      nowIso?: string;
    },
  ) => Promise<SaveTaskResult>;
  confirmTaskUpdateCandidate: (
    candidate: AIAssistantTaskUpdateCandidate,
    options: {
      taskId: string;
      nowIso?: string;
    },
  ) => Promise<SaveTaskResult>;
  appendDailySummaryDraft: (
    input: AppendJournalDraftInput,
    nowIso?: string,
  ) => ReturnType<JournalCommands['upsertJournalEntry']>;
  appendTomorrowPlanDraft: (
    input: AppendJournalDraftInput,
    nowIso?: string,
  ) => ReturnType<JournalCommands['upsertJournalEntry']>;
  confirmWeeklyReviewDraft: (
    input: ConfirmWeeklyReviewDraftInput,
    nowIso?: string,
  ) => Promise<SaveWeeklyReviewResult>;
  confirmSleepCandidate: (
    candidate: AIAssistantSleepCandidate,
    options: ConfirmSleepCandidateOptions,
  ) => Promise<SaveSleepRecordResult>;
  confirmDietCandidate: (
    candidate: AIAssistantDietCandidate,
    options: ConfirmDietCandidateOptions,
  ) => Promise<SaveDietRecordResult>;
  confirmWaterCandidate: (
    candidate: AIAssistantWaterCandidate,
    options: ConfirmWaterCandidateOptions,
  ) => Promise<ConfirmWaterCandidateResult>;
}

interface AIAssistantCommandDeps {
  taskCommands?: TaskCommands;
  journalCommands?: JournalCommands;
  weeklyReviewCommands?: WeeklyReviewCommands;
  wellnessCommands?: WellnessCommands;
  wellnessRepo?: WellnessRepository;
  journalRepo?: JournalRepository;
  weeklyReviewRepo?: WeeklyReviewRepository;
  createId?: () => string;
}

const appendTextBlock = (existingText: string | undefined, appendText: string): string => {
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

const resolveFallbackMealTime = (mealType: MealType, nowIso: string): string => {
  switch (mealType) {
    case 'breakfast':
      return '08:00';
    case 'lunch':
      return '12:00';
    case 'dinner':
      return '18:00';
    case 'snack':
    default:
      return normalizeTime(nowIso.slice(11, 16), '15:00');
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

const normalizeTaskScene = (
  scene: AIAssistantTaskCandidate['scene'],
): TaskScene | undefined => {
  if (scene === 'habit') {
    return 'self_growth';
  }

  return scene;
};

const ACADEMIC_TASK_HINT_PATTERN = /课程|作业|考试|测验|复习|预习|实验|论文|课堂|导师|老师|quiz|exam|homework|assignment|course|lecture|review|notes|lab|paper|thesis|study/i;

const inferTaskScene = (
  candidate: Pick<AIAssistantTaskCandidate, 'title' | 'description' | 'scene'>,
): TaskScene | undefined => {
  const explicitScene = normalizeTaskScene(candidate.scene);
  if (explicitScene) {
    return explicitScene;
  }

  const academicText = `${candidate.title} ${candidate.description ?? ''}`;
  return ACADEMIC_TASK_HINT_PATTERN.test(academicText) ? 'study' : undefined;
};

const hasTaskUpdatePatch = (
  candidate: AIAssistantTaskUpdateCandidate,
): boolean => Boolean(
  candidate.title?.trim()
  || candidate.description?.trim()
  || candidate.planDate?.trim()
  || candidate.estimatedMinutes !== undefined
  || candidate.scene,
);

export const createAIAssistantCommands = (
  deps: AIAssistantCommandDeps = {},
): AIAssistantCommands => {
  const taskCommands = deps.taskCommands ?? createTaskCommands();
  const journalCommands = deps.journalCommands ?? createJournalCommands();
  const weeklyReviewCommands = deps.weeklyReviewCommands ?? createWeeklyReviewCommands();
  const wellnessCommands = deps.wellnessCommands ?? createWellnessCommands();
  const wellnessRepo = deps.wellnessRepo ?? wellnessRepository;
  const journalRepo = deps.journalRepo ?? journalRepository;
  const weeklyReviewRepo = deps.weeklyReviewRepo ?? weeklyReviewRepository;
  const createId = deps.createId ?? uuidv4;

  return {
    confirmTaskCandidate: async (
      candidate,
      options,
    ) => {
      const nowIso = options.nowIso ?? new Date().toISOString();
      const planDate = candidate.planDate
        ?? (candidate.isDailyPlan ? options.defaultPlanDate : undefined);

        return taskCommands.saveTask(
          {
            id: createId(),
            title: candidate.title,
            description: candidate.description,
            status: 'todo',
            scene: inferTaskScene(candidate),
            planDate,
            isDailyPlan: candidate.isDailyPlan,
            estimatedTime: candidate.estimatedMinutes,
          timeSpent: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        nowIso,
      );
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
          ...(candidate.scene ? { scene: normalizeTaskScene(candidate.scene) } : {}),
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
    appendDailySummaryDraft: async (
      input,
    ) => {
      const journals = await journalRepo.readAll();
      const existingJournal = journals[input.date];

      return journalCommands.upsertJournalEntry({
        date: input.date,
        lifeLog: appendTextBlock(existingJournal?.lifeLog, input.appendText),
        tomorrowPlan: existingJournal?.tomorrowPlan ?? '',
        showInLibrary: existingJournal?.showInLibrary,
      });
    },
    appendTomorrowPlanDraft: async (
      input,
    ) => {
      const journals = await journalRepo.readAll();
      const existingJournal = journals[input.date];

      return journalCommands.upsertJournalEntry({
        date: input.date,
        lifeLog: existingJournal?.lifeLog ?? '',
        tomorrowPlan: appendTextBlock(existingJournal?.tomorrowPlan, input.appendText),
        showInLibrary: existingJournal?.showInLibrary,
      });
    },
    confirmWeeklyReviewDraft: async (
      input,
      nowIso = new Date().toISOString(),
    ) => {
      const reviews = await weeklyReviewRepo.readAll();
      const existingReview = reviews.find(
        (review) =>
          review.startDate === input.startDate
          && review.endDate === input.endDate
          && !review.deletedAt,
      );

      return weeklyReviewCommands.saveWeeklyReview(
        {
          id: existingReview?.id,
          startDate: input.startDate,
          endDate: input.endDate,
          content: appendTextBlock(existingReview?.content, input.draft.contentAppend ?? ''),
          nextWeekPlan: appendTextBlock(
            existingReview?.nextWeekPlan,
            input.draft.nextWeekPlanAppend ?? '',
          ),
        },
        nowIso,
      );
    },
    confirmSleepCandidate: async (
      candidate,
      options,
    ) => {
      if (!hasExplicitTime(candidate.bedtime) || !hasExplicitTime(candidate.wakeTime)) {
        throw new Error('睡眠候选缺少明确的入睡/起床时间');
      }

      const nowIso = options.nowIso ?? new Date().toISOString();
      const date = candidate.date ?? options.defaultDate;
      const bedTime = normalizeTime(candidate.bedtime, '23:00');
      const wakeTime = normalizeTime(candidate.wakeTime, '07:00');

      return wellnessCommands.saveSleepRecord(
        {
          id: createId(),
          date,
          bedTime,
          wakeTime,
          duration: resolveDurationMinutes(bedTime, wakeTime),
          quality: options.defaultQuality ?? 3,
          tags: [],
          memo: candidate.note?.trim() || undefined,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        },
        nowIso,
      );
    },
    confirmDietCandidate: async (
      candidate,
      options,
    ) => {
      const nowIso = options.nowIso ?? new Date().toISOString();
      const date = candidate.date ?? options.defaultDate;
      const mealType = candidate.mealType ?? options.defaultMealType ?? 'snack';
      const fallbackTime = resolveFallbackMealTime(mealType, nowIso);
      const requestedTime = normalizeTime(candidate.time, fallbackTime);
      const existingDietRecords = await wellnessRepo.readDietRecords();
      const time = resolveAvailableDietTime(existingDietRecords, date, requestedTime);

      return wellnessCommands.saveDietRecord(
        {
          id: createId(),
          date,
          time,
          type: mealType,
          name: candidate.itemsText.trim(),
          tags: [],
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
      const date = candidate.date ?? options.defaultDate;
      const validGoal =
        typeof candidate.goal === 'number' && Number.isFinite(candidate.goal) && candidate.goal > 0
          ? candidate.goal
          : undefined;
      const validIntakes = candidate.intakes.filter(
        (intake) => Number.isFinite(intake.amount) && intake.amount > 0,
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
        const time = normalizeTime(intake.time, normalizeTime(nowIso.slice(11, 16), '12:00'));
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
  };
};

const defaultAIAssistantCommands = createAIAssistantCommands();

export const confirmTaskCandidate = defaultAIAssistantCommands.confirmTaskCandidate;
export const confirmTaskUpdateCandidate = defaultAIAssistantCommands.confirmTaskUpdateCandidate;
export const appendDailySummaryDraft = defaultAIAssistantCommands.appendDailySummaryDraft;
export const appendTomorrowPlanDraft = defaultAIAssistantCommands.appendTomorrowPlanDraft;
export const confirmWeeklyReviewDraft = defaultAIAssistantCommands.confirmWeeklyReviewDraft;
export const confirmSleepCandidate = defaultAIAssistantCommands.confirmSleepCandidate;
export const confirmDietCandidate = defaultAIAssistantCommands.confirmDietCandidate;
export const confirmWaterCandidate = defaultAIAssistantCommands.confirmWaterCandidate;
