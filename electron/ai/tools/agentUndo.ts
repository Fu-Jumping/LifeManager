import { mergeSettings } from '../../../src/shared/settings';
import { buildDailyStatsFromFocusLogs } from '../../../src/commands/focusDerived';
import {
  normalizeDailyWaterRecord,
  restoreWaterIntakeToRecords,
} from '../../../src/commands/waterModel';
import type {
  AppSettings,
  Countdown,
  Course,
  CourseException,
  DailyJournal,
  DailyWater,
  DBData,
  DietFavorite,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  ProgressRecord,
  ReflectionLetter,
  Semester,
  SleepRecord,
  Task,
  TaskOccurrenceRecord,
  WaterIntake,
  WeeklyReview,
} from '../../../src/types';
import type { AgentUndoInput, AgentUndoResult } from '../../../src/types/aiAgent';

type MutateDBFn = <T>(
  mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
) => Promise<T>;

export interface ExecuteAgentUndoDeps {
  mutateDB: MutateDBFn;
  syncJournalMirror?: (date: string, entry: DailyJournal | undefined) => Promise<void> | void;
  now?: () => string;
}

interface ParsedUndoToken {
  kind: string;
  domain: string;
  [key: string]: unknown;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const parseUndoToken = (raw: string): ParsedUndoToken | null => {
  if (typeof raw !== 'string' || !raw.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isPlainRecord(parsed) || typeof parsed.kind !== 'string' || typeof parsed.domain !== 'string') {
      return null;
    }
    return parsed as ParsedUndoToken;
  } catch {
    return null;
  }
};

type ArrayEntityKey =
  | 'tasks'
  | 'taskOccurrences'
  | 'sleepRecords'
  | 'dietRecords'
  | 'dietFavorites'
  | 'habits'
  | 'habitRecords'
  | 'focusLogs'
  | 'weeklyReviews'
  | 'reflectionLetters'
  | 'courses'
  | 'courseExceptions'
  | 'semesters'
  | 'countdowns';

const SIMPLE_ARRAY_DOMAINS = new Set<ArrayEntityKey>([
  'tasks',
  'taskOccurrences',
  'sleepRecords',
  'dietRecords',
  'dietFavorites',
  'habits',
  'habitRecords',
  'focusLogs',
  'weeklyReviews',
  'reflectionLetters',
  'courses',
  'courseExceptions',
  'semesters',
  'countdowns',
]);

const SNAPSHOT_FIELD_BY_DOMAIN: Partial<Record<ArrayEntityKey, string>> = {
  sleepRecords: 'previousRecord',
  dietRecords: 'previousRecord',
  habitRecords: 'previousRecord',
  habits: 'previousHabit',
  weeklyReviews: 'previousReview',
  courses: 'previousCourse',
  courseExceptions: 'previousCourseException',
  semesters: 'previousSemester',
  countdowns: 'previousCountdown',
};

const upsertEntityById = <T extends { id: string }>(list: T[] | undefined, entity: T): T[] => {
  const current = list ?? [];
  const idx = current.findIndex((item) => item.id === entity.id);
  return idx >= 0
    ? current.map((item, i) => (i === idx ? entity : item))
    : [...current, entity];
};

const undoWaterRecords = (
  draft: DBData,
  token: ParsedUndoToken,
  nowIso: string,
): { ok: boolean; changedKeys: Array<keyof DBData>; message: string } => {
  const defaultGoal = draft.settings?.diet?.dailyWaterGoal ?? 2000;
  const date = typeof token.date === 'string' ? token.date : '';
  const currentRecords = draft.waterRecords ?? [];

  if (token.kind === 'create-rollback') {
    const intakeId = typeof token.intakeId === 'string' ? token.intakeId : '';
    if (!date || !intakeId) {
      return { ok: false, changedKeys: [], message: '撤销信息缺少日期或记录明细，暂时无法撤销' };
    }
    const targetRecord = currentRecords.find((record) => record.date === date);
    if (!targetRecord) {
      return { ok: false, changedKeys: [], message: `未找到 ${date} 的饮水记录` };
    }
    const remainingIntakes = (targetRecord.intakes ?? []).filter(
      (item) => item.intakeId !== intakeId,
    );
    const previousGoal = typeof token.previousGoal === 'number' && Number.isFinite(token.previousGoal)
      ? token.previousGoal
      : undefined;
    const updatedRecord = normalizeDailyWaterRecord(
      {
        ...targetRecord,
        ...(previousGoal !== undefined ? { goal: previousGoal } : {}),
        updatedAt: nowIso,
        amount: undefined,
        intakes: remainingIntakes,
      },
      previousGoal ?? defaultGoal,
    );
    draft.waterRecords = currentRecords.map((record) =>
      record.date === date ? updatedRecord : record,
    );
    return {
      ok: true,
      changedKeys: ['waterRecords'],
      message: `已撤销 ${date} 的饮水新增（当前 ${updatedRecord.amount}ml）`,
    };
  }

  if (token.kind === 'restore-water-intake') {
    const intake = token.intake as WaterIntake | undefined;
    if (!date || !intake?.intakeId) {
      return { ok: false, changedKeys: [], message: '饮水恢复信息不完整，暂时无法恢复' };
    }
    const restored = restoreWaterIntakeToRecords(
      currentRecords,
      { date, intake },
      { defaultGoal, nowIso },
    );
    draft.waterRecords = restored.records;
    return {
      ok: true,
      changedKeys: ['waterRecords'],
      message: `已恢复 ${date} 的饮水记录（当前 ${restored.record.amount}ml）`,
    };
  }

  if (token.kind === 'snapshot-restore') {
    if (!date) {
      return { ok: false, changedKeys: [], message: '饮水撤销信息缺少日期，暂时无法恢复' };
    }
    const previousRecord = token.previousRecord as DailyWater | null | undefined;
    if (previousRecord) {
      draft.waterRecords = upsertEntityById(currentRecords, previousRecord);
    } else {
      draft.waterRecords = currentRecords.filter((record) => record.date !== date);
    }
    const changedKeys: Array<keyof DBData> = ['waterRecords'];
    if (typeof token.previousDefaultGoal === 'number' && Number.isFinite(token.previousDefaultGoal)) {
      draft.settings = {
        ...(draft.settings ?? {}),
        diet: {
          ...(draft.settings?.diet ?? { dailyWaterGoal: 2000 }),
          dailyWaterGoal: token.previousDefaultGoal,
        },
      } as DBData['settings'];
      changedKeys.push('settings');
    }
    return {
      ok: true,
      changedKeys,
      message: `已恢复 ${date} 的饮水记录`,
    };
  }

  return { ok: false, changedKeys: [], message: '这项饮水操作暂不支持自动撤销' };
};

const applyTaskExtraRestores = (
  draft: DBData,
  token: ParsedUndoToken,
  changedKeys: Array<keyof DBData>,
): number => {
  let touched = 0;
  const createdProgressIds = new Set<string>();
  if (typeof token.createdProgressRecordId === 'string' && token.createdProgressRecordId) {
    createdProgressIds.add(token.createdProgressRecordId);
  }
  if (Array.isArray(token.createdProgressIds)) {
    for (const id of token.createdProgressIds) {
      if (typeof id === 'string' && id) createdProgressIds.add(id);
    }
  }
  if (createdProgressIds.size > 0) {
    draft.progressRecords = (draft.progressRecords ?? []).filter((r) => !createdProgressIds.has(r.id));
    if (!changedKeys.includes('progressRecords')) changedKeys.push('progressRecords');
    touched += createdProgressIds.size;
  }

  const createdOccIds = new Set<string>();
  if (Array.isArray(token.createdTaskOccurrenceIds)) {
    for (const id of token.createdTaskOccurrenceIds) {
      if (typeof id === 'string' && id) createdOccIds.add(id);
    }
  }
  const prevOccs = Array.isArray(token.previousTaskOccurrences)
    ? (token.previousTaskOccurrences as TaskOccurrenceRecord[])
    : [];
  if (createdOccIds.size > 0 || prevOccs.length > 0) {
    let nextOccs = (draft.taskOccurrences ?? []).filter((o) => !createdOccIds.has(o.id));
    for (const prevOcc of prevOccs) {
      if (prevOcc?.id) {
        nextOccs = upsertEntityById(nextOccs, prevOcc);
      }
    }
    draft.taskOccurrences = nextOccs;
    if (!changedKeys.includes('taskOccurrences')) changedKeys.push('taskOccurrences');
    touched += createdOccIds.size + prevOccs.length;
  }

  return touched;
};

const undoTasks = (
  draft: DBData,
  token: ParsedUndoToken,
  nowIso: string,
): { ok: boolean; changedKeys: Array<keyof DBData>; message: string } => {
  const currentTasks = draft.tasks ?? [];

  if (token.kind === 'restore-fields') {
    const entityId = typeof token.entityId === 'string' ? token.entityId : '';
    const previousFields = isPlainRecord(token.previousFields) ? token.previousFields : null;
    const previousUpdatedAt = typeof token.previousUpdatedAt === 'string'
      ? token.previousUpdatedAt
      : nowIso;
    if (!entityId || !previousFields) {
      return { ok: false, changedKeys: [], message: '任务撤销信息无效，暂时无法恢复' };
    }
    let matched = false;
    draft.tasks = currentTasks.map((task) => {
      if (task.id !== entityId) return task;
      matched = true;
      return {
        ...task,
        ...(previousFields as Partial<Task>),
        updatedAt: previousUpdatedAt,
      };
    });
    if (!matched) {
      return { ok: false, changedKeys: [], message: '找不到原来的那条待办任务，可能已经被清理了' };
    }
    const changedKeys: Array<keyof DBData> = ['tasks'];
    if (Array.isArray(token.previousProgressRecords)) {
      draft.progressRecords = token.previousProgressRecords as ProgressRecord[];
      changedKeys.push('progressRecords');
    }
    return { ok: true, changedKeys, message: '已恢复任务原有内容' };
  }

  if (token.kind === 'batch-snapshot-restore') {
    const previousTasks = Array.isArray(token.previousTasks) ? (token.previousTasks as Task[]) : [];
    const changedKeys: Array<keyof DBData> = [];
    if (previousTasks.length > 0) {
      let nextTasks = currentTasks;
      for (const prev of previousTasks) {
        if (prev?.id) {
          nextTasks = upsertEntityById(nextTasks, prev);
        }
      }
      draft.tasks = nextTasks;
      changedKeys.push('tasks');
    }
    const extraTouched = applyTaskExtraRestores(draft, token, changedKeys);
    if (previousTasks.length === 0 && extraTouched === 0) {
      return { ok: false, changedKeys: [], message: '批量任务快照信息为空' };
    }
    return {
      ok: true,
      changedKeys,
      message: `已撤销对 ${previousTasks.length + extraTouched} 项任务的批量修改`,
    };
  }

  if (token.kind === 'snapshot-restore') {
    const previousTask = token.previousTask as Task | undefined;
    if (!previousTask?.id) {
      return { ok: false, changedKeys: [], message: '任务快照信息不完整，暂时无法恢复' };
    }
    draft.tasks = upsertEntityById(currentTasks, previousTask);
    const changedKeys: Array<keyof DBData> = ['tasks'];
    applyTaskExtraRestores(draft, token, changedKeys);
    return { ok: true, changedKeys, message: `已恢复任务「${previousTask.title}」原有状态` };
  }

  if (token.kind === 'restore-soft-delete') {
    const entityId = typeof token.entityId === 'string' ? token.entityId : '';
    const previousUpdatedAt = typeof token.previousUpdatedAt === 'string'
      ? token.previousUpdatedAt
      : nowIso;
    const previousDeletedAt = (token.previousDeletedAt as string | null | undefined) ?? null;
    if (!entityId) {
      return { ok: false, changedKeys: [], message: '任务恢复信息不完整，暂时无法撤回删除' };
    }
    let matched = false;
    draft.tasks = currentTasks.map((task) => {
      if (task.id !== entityId) return task;
      matched = true;
      return {
        ...task,
        updatedAt: previousUpdatedAt,
        deletedAt: previousDeletedAt,
      };
    });
    return matched
      ? { ok: true, changedKeys: ['tasks'], message: '已从回收站恢复该任务' }
      : { ok: false, changedKeys: [], message: '找不到原来的那条待办任务，可能已经被清理了' };
  }

  if (token.kind === 'batch-restore-fields') {
    const items = Array.isArray(token.items) ? token.items : [];
    const byId = new Map<string, Record<string, unknown>>();
    for (const item of items) {
      if (isPlainRecord(item) && typeof item.taskId === 'string') {
        byId.set(item.taskId, item);
      }
    }
    const changedKeys: Array<keyof DBData> = [];
    let restoredCount = 0;
    if (byId.size > 0) {
      draft.tasks = currentTasks.map((task) => {
        const snap = byId.get(task.id);
        if (!snap) return task;
        restoredCount += 1;
        const updatedAt = typeof snap.updatedAt === 'string' ? snap.updatedAt : nowIso;
        if (isPlainRecord(snap.previousFields)) {
          return {
            ...task,
            ...(snap.previousFields as Partial<Task>),
            updatedAt,
          };
        }
        return {
          ...task,
          planDate: snap.planDate as string | undefined,
          startDate: snap.startDate as string | undefined,
          startTime: snap.startTime as string | undefined,
          endTime: snap.endTime as string | undefined,
          updatedAt,
        };
      });
      if (restoredCount > 0) {
        changedKeys.push('tasks');
      }
    }
    const extraTouched = applyTaskExtraRestores(draft, token, changedKeys);
    if (restoredCount === 0 && extraTouched === 0) {
      return { ok: false, changedKeys: [], message: '未匹配到待恢复的任务记录' };
    }
    return {
      ok: true,
      changedKeys,
      message: `已撤销对 ${restoredCount + extraTouched} 项任务的批量修改`,
    };
  }

  return { ok: false, changedKeys: [], message: '这项任务操作暂不支持自动撤销' };
};

const undoJournals = (
  draft: DBData,
  token: ParsedUndoToken,
  nowIso: string,
): { ok: boolean; changedKeys: Array<keyof DBData>; message: string } => {
  const date = typeof token.date === 'string' ? token.date : '';
  if (!date) {
    return { ok: false, changedKeys: [], message: '日记撤销信息缺少日期' };
  }
  const currentJournals = { ...(draft.journals ?? {}) };

  if (token.kind === 'journal.appendDailySummary') {
    if (!token.existed) {
      delete currentJournals[date];
      draft.journals = currentJournals;
      return { ok: true, changedKeys: ['journals'], message: `已撤销新建 ${date} 日记` };
    }
    if (token.previousJournal && typeof token.previousJournal === 'object') {
      currentJournals[date] = token.previousJournal as DailyJournal;
      draft.journals = currentJournals;
      return { ok: true, changedKeys: ['journals'], message: `已恢复 ${date} 日记原有内容` };
    }
    const existing = currentJournals[date];
    if (!existing) {
      return { ok: false, changedKeys: [], message: `未找到 ${date} 日记` };
    }
    const previousLifeLog = typeof token.previousLifeLog === 'string' ? token.previousLifeLog : '';
    const previousUpdatedAt = typeof token.previousUpdatedAt === 'string'
      ? token.previousUpdatedAt
      : nowIso;
    currentJournals[date] = {
      ...existing,
      lifeLog: previousLifeLog,
      ...(token.previousShowInLibrary !== undefined
        ? { showInLibrary: Boolean(token.previousShowInLibrary) }
        : {}),
      updatedAt: previousUpdatedAt,
    };
    draft.journals = currentJournals;
    return { ok: true, changedKeys: ['journals'], message: `已恢复 ${date} 日记原有正文` };
  }

  if (token.kind === 'snapshot-restore') {
    const previousJournal = token.previousJournal as DailyJournal | undefined;
    if (previousJournal) {
      currentJournals[date] = previousJournal;
    } else {
      delete currentJournals[date];
    }
    draft.journals = currentJournals;
    return { ok: true, changedKeys: ['journals'], message: `已恢复 ${date} 的日记内容` };
  }

  return { ok: false, changedKeys: [], message: '这项日记操作暂不支持自动撤销' };
};

/**
 * 在内存 draft 上同步应用单条 undoToken，供单条撤销与多令牌原子批次撤销共用。
 */
export const applyAgentUndoTokenToDraft = (
  draft: DBData,
  undoToken: string,
  nowIso: string,
  summary?: string,
): {
  ok: boolean;
  changedKeys: Array<keyof DBData>;
  message: string;
  journalSync?: { date: string; entry: DailyJournal | undefined };
} => {
  const parsed = parseUndoToken(undoToken);
  if (!parsed) {
    return { ok: false, changedKeys: [], message: '撤销信息无效或已失效，暂时无法撤销' };
  }

  const { kind, domain } = parsed;

  if (domain === 'waterRecords') {
    return undoWaterRecords(draft, parsed, nowIso);
  }

  if (domain === 'journals') {
    const res = undoJournals(draft, parsed, nowIso);
    if (res.ok && typeof parsed.date === 'string' && parsed.date) {
      return {
        ...res,
        journalSync: {
          date: parsed.date,
          entry: draft.journals?.[parsed.date],
        },
      };
    }
    return res;
  }

  if (domain === 'settings' && kind === 'patch-restore') {
    const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
    const previousPatch = isPlainRecord(parsed.previousPatch) ? parsed.previousPatch : {};
    const currentSettings = structuredClone(draft.settings ?? {}) as Record<string, unknown>;
    for (const [section, sectionValues] of Object.entries(previousPatch)) {
      if (FORBIDDEN_KEYS.has(section)) continue;
      if (isPlainRecord(sectionValues)) {
        const nextSection = isPlainRecord(currentSettings[section])
          ? { ...(currentSettings[section] as Record<string, unknown>) }
          : {};
        for (const [key, value] of Object.entries(sectionValues)) {
          if (FORBIDDEN_KEYS.has(key)) continue;
          if (value === null) {
            delete nextSection[key];
          } else {
            nextSection[key] = value;
          }
        }
        currentSettings[section] = nextSection;
      } else if (sectionValues === null) {
        delete currentSettings[section];
      } else {
        currentSettings[section] = sectionValues;
      }
    }
    draft.settings = mergeSettings(currentSettings as Partial<AppSettings>);
    return {
      ok: true,
      changedKeys: ['settings'],
      message: '已恢复修改前的公开应用设置',
    };
  }

  if (domain === 'settings' && kind === 'snapshot-restore') {
    const previousSettings = parsed.previousSettings as AppSettings | null | undefined;
    if (previousSettings) {
      draft.settings = previousSettings;
    } else {
      delete draft.settings;
    }
    return {
      ok: true,
      changedKeys: ['settings'],
      message: '已恢复修改前的应用设置',
    };
  }

  if (domain === 'progressRecords' && kind === 'restore-soft-delete') {
    const prev = parsed.previousRecord as ProgressRecord | undefined;
    if (!prev?.id) {
      return { ok: false, changedKeys: [], message: '项目进度恢复信息不完整，暂时无法恢复' };
    }
    draft.progressRecords = upsertEntityById(draft.progressRecords, prev);
    const changedKeys: Array<keyof DBData> = ['progressRecords'];
    const previousTask = parsed.previousTask as Task | undefined;
    if (previousTask?.id) {
      draft.tasks = upsertEntityById(draft.tasks, previousTask);
      changedKeys.push('tasks');
    }
    return { ok: true, changedKeys, message: '已恢复被删除的项目进度记录' };
  }

  if (domain === 'progressRecords' && kind === 'snapshot-restore') {
    const recordId = typeof parsed.recordId === 'string' ? parsed.recordId : '';
    const previousTask = parsed.previousTask as Task | undefined;
    if (!recordId || !previousTask?.id) {
      return { ok: false, changedKeys: [], message: '项目进度撤销信息不完整，暂时无法撤销' };
    }
    draft.progressRecords = (draft.progressRecords ?? []).filter(
      (item: ProgressRecord) => item.id !== recordId,
    );
    draft.tasks = upsertEntityById(draft.tasks, previousTask);
    return {
      ok: true,
      changedKeys: ['progressRecords', 'tasks'],
      message: '已撤销本次进度记录并恢复项目状态',
    };
  }

  if (domain === 'tasks' && kind !== 'create-rollback') {
    return undoTasks(draft, parsed, nowIso);
  }

  if (SIMPLE_ARRAY_DOMAINS.has(domain as ArrayEntityKey)) {
    const collectionKey = domain as ArrayEntityKey;
    const changedKeys: Array<keyof DBData> = [collectionKey];

    if (kind === 'create-rollback') {
      const entityId = typeof parsed.entityId === 'string' ? parsed.entityId : '';
      const createdIdsList = Array.isArray(parsed.createdIds)
        ? parsed.createdIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];
      const idsToRemove = new Set<string>(createdIdsList);
      if (entityId) {
        idsToRemove.add(entityId);
      }
      if (idsToRemove.size === 0) {
        return { ok: false, changedKeys: [], message: '记录撤销信息不完整，暂时无法撤回新增' };
      }
      const currentList = (draft[collectionKey] ?? []) as Array<{ id: string }>;
      const targetItem = currentList.find((item) => idsToRemove.has(item.id));
      let nextList = currentList.filter((item) => !idsToRemove.has(item.id));
      if (collectionKey === 'semesters' && Array.isArray(parsed.previousSemesters)) {
        for (const prevSem of parsed.previousSemesters as Semester[]) {
          if (prevSem?.id) nextList = upsertEntityById(nextList, prevSem);
        }
      }
      (draft[collectionKey] as Array<{ id: string }>) = nextList;
      if (collectionKey === 'tasks') {
        applyTaskExtraRestores(draft, parsed, changedKeys);
      }
      if (collectionKey === 'focusLogs') {
        const logItem = targetItem as unknown as FocusLog | undefined;
        draft.dailyStats = buildDailyStatsFromFocusLogs(draft.focusLogs ?? []);
        changedKeys.push('dailyStats');
        let restoredAnyExtra = false;
        if (Array.isArray(parsed.previousTasks) && parsed.previousTasks.length > 0) {
          let nextTasks = draft.tasks ?? [];
          for (const prevTask of parsed.previousTasks as Task[]) {
            if (prevTask?.id) nextTasks = upsertEntityById(nextTasks, prevTask);
          }
          draft.tasks = nextTasks;
          changedKeys.push('tasks');
          restoredAnyExtra = true;
        }
        if (
          (Array.isArray(parsed.createdProgressIds) && parsed.createdProgressIds.length > 0)
          || (Array.isArray(parsed.previousProgressRecords) && parsed.previousProgressRecords.length > 0)
        ) {
          const removeIds = new Set(Array.isArray(parsed.createdProgressIds) ? parsed.createdProgressIds as string[] : []);
          let nextProgress = (draft.progressRecords ?? []).filter((r) => !removeIds.has(r.id));
          for (const prevRec of (Array.isArray(parsed.previousProgressRecords) ? parsed.previousProgressRecords as ProgressRecord[] : [])) {
            if (prevRec?.id) nextProgress = upsertEntityById(nextProgress, prevRec);
          }
          draft.progressRecords = nextProgress;
          changedKeys.push('progressRecords');
          restoredAnyExtra = true;
        }
        if (
          (Array.isArray(parsed.createdHabitIds) && parsed.createdHabitIds.length > 0)
          || (Array.isArray(parsed.previousHabitRecords) && parsed.previousHabitRecords.length > 0)
        ) {
          const removeIds = new Set(Array.isArray(parsed.createdHabitIds) ? parsed.createdHabitIds as string[] : []);
          let nextHabits = (draft.habitRecords ?? []).filter((r) => !removeIds.has(r.id));
          for (const prevRec of (Array.isArray(parsed.previousHabitRecords) ? parsed.previousHabitRecords as DBData['habitRecords'] : [])) {
            if (prevRec?.id) nextHabits = upsertEntityById(nextHabits, prevRec);
          }
          draft.habitRecords = nextHabits;
          changedKeys.push('habitRecords');
          restoredAnyExtra = true;
        }
        if (!restoredAnyExtra && logItem?.taskId) {
          draft.tasks = (draft.tasks ?? []).map((task) =>
            task.id === logItem.taskId
              ? {
                  ...task,
                  timeSpent: Math.max(0, (task.timeSpent || 0) - (logItem.duration || 0)),
                  updatedAt: nowIso,
                }
              : task,
          );
          changedKeys.push('tasks');
        }
      }
      return {
        ok: true,
        changedKeys,
        message: `已撤销${summary ? `：${summary}` : '该次新建记录'}`,
      };
    }

    if (collectionKey === 'focusLogs' && (kind === 'restore-soft-delete' || kind === 'snapshot-restore')) {
      const previousLogs = Array.isArray(parsed.previousLogs) ? (parsed.previousLogs as FocusLog[]) : [];
      const previousRecord = parsed.previousRecord as FocusLog | undefined;
      const logsToRestore = previousLogs.length > 0 ? previousLogs : previousRecord?.id ? [previousRecord] : [];
      if (logsToRestore.length === 0) {
        return { ok: false, changedKeys: [], message: '专注记录恢复信息为空，暂时无法恢复' };
      }
      let nextLogs = draft.focusLogs ?? [];
      if (Array.isArray(parsed.createdIds) && parsed.createdIds.length > 0) {
        const removeCreated = new Set(
          parsed.createdIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
        );
        nextLogs = nextLogs.filter((l) => !removeCreated.has(l.id));
      }
      for (const prev of logsToRestore) {
        nextLogs = upsertEntityById(nextLogs, prev);
      }
      draft.focusLogs = nextLogs;
      draft.dailyStats = buildDailyStatsFromFocusLogs(nextLogs);
      const focusChangedKeys: Array<keyof DBData> = ['focusLogs', 'dailyStats'];
      if (Array.isArray(parsed.previousTasks) && parsed.previousTasks.length > 0) {
        let nextTasks = draft.tasks ?? [];
        for (const prevTask of parsed.previousTasks as Task[]) {
          if (prevTask?.id) nextTasks = upsertEntityById(nextTasks, prevTask);
        }
        draft.tasks = nextTasks;
        focusChangedKeys.push('tasks');
      }
      if (
        (Array.isArray(parsed.createdProgressIds) && parsed.createdProgressIds.length > 0)
        || (Array.isArray(parsed.previousProgressRecords) && parsed.previousProgressRecords.length > 0)
      ) {
        const removeIds = new Set(Array.isArray(parsed.createdProgressIds) ? parsed.createdProgressIds as string[] : []);
        let nextProgress = (draft.progressRecords ?? []).filter((r) => !removeIds.has(r.id));
        for (const prevRec of (Array.isArray(parsed.previousProgressRecords) ? parsed.previousProgressRecords as ProgressRecord[] : [])) {
          if (prevRec?.id) nextProgress = upsertEntityById(nextProgress, prevRec);
        }
        draft.progressRecords = nextProgress;
        focusChangedKeys.push('progressRecords');
      }
      if (
        (Array.isArray(parsed.createdHabitIds) && parsed.createdHabitIds.length > 0)
        || (Array.isArray(parsed.previousHabitRecords) && parsed.previousHabitRecords.length > 0)
      ) {
        const removeIds = new Set(Array.isArray(parsed.createdHabitIds) ? parsed.createdHabitIds as string[] : []);
        let nextHabits = (draft.habitRecords ?? []).filter((r) => !removeIds.has(r.id));
        for (const prevRec of (Array.isArray(parsed.previousHabitRecords) ? parsed.previousHabitRecords as DBData['habitRecords'] : [])) {
          if (prevRec?.id) nextHabits = upsertEntityById(nextHabits, prevRec);
        }
        draft.habitRecords = nextHabits;
        focusChangedKeys.push('habitRecords');
      }
      return { ok: true, changedKeys: focusChangedKeys, message: '已恢复专注记录' };
    }

    if (collectionKey === 'sleepRecords' && kind === 'batch-snapshot-restore') {
      const previousRecords = Array.isArray(parsed.previousRecords) ? (parsed.previousRecords as SleepRecord[]) : [];
      const createdIds = new Set(
        Array.isArray(parsed.createdIds)
          ? parsed.createdIds.filter((id): id is string => typeof id === 'string')
          : [],
      );
      let nextRecords = (draft.sleepRecords ?? []).filter((rec) => !createdIds.has(rec.id));
      for (const prev of previousRecords) {
        if (prev?.id) nextRecords = upsertEntityById(nextRecords, prev);
      }
      draft.sleepRecords = nextRecords;
      return { ok: true, changedKeys: ['sleepRecords'], message: '已撤销批量睡眠记录更新' };
    }

    if (collectionKey === 'semesters' && kind === 'snapshot-restore' && Array.isArray(parsed.previousSemesters)) {
      let nextSemesters = draft.semesters ?? [];
      for (const prevSem of parsed.previousSemesters as Semester[]) {
        if (prevSem?.id) nextSemesters = upsertEntityById(nextSemesters, prevSem);
      }
      draft.semesters = nextSemesters;
      return {
        ok: true,
        changedKeys: ['semesters'],
        message: `已恢复${summary ? `：${summary}` : '修改前学期状态'}`,
      };
    }

    if (collectionKey === 'reflectionLetters' && kind === 'snapshot-restore') {
      const prevLetter = parsed.previousRecord as ReflectionLetter | undefined;
      if (!prevLetter?.id) {
        return { ok: false, changedKeys: [], message: '缺少回顾信恢复信息，暂时无法恢复' };
      }
      draft.reflectionLetters = upsertEntityById(draft.reflectionLetters, prevLetter);
      const letterChangedKeys: Array<keyof DBData> = ['reflectionLetters'];
      if (typeof parsed.createdTaskId === 'string' && parsed.createdTaskId) {
        draft.tasks = (draft.tasks ?? []).filter((t) => t.id !== parsed.createdTaskId);
        letterChangedKeys.push('tasks');
      }
      return { ok: true, changedKeys: letterChangedKeys, message: '已撤销对每周回顾信的修改' };
    }

    if (kind === 'snapshot-restore' || kind === 'restore-soft-delete') {
      const propName = SNAPSHOT_FIELD_BY_DOMAIN[collectionKey] ?? 'previousRecord';
      const snapshot = (parsed[propName] ?? parsed.previousRecord) as
        | SleepRecord
        | DietRecord
        | DietFavorite
        | Habit
        | HabitRecord
        | WeeklyReview
        | ReflectionLetter
        | TaskOccurrenceRecord
        | Course
        | CourseException
        | Semester
        | Countdown
        | undefined;
      if (!snapshot?.id) {
        return { ok: false, changedKeys: [], message: '缺少修改前的记录内容，暂时无法恢复' };
      }
      (draft[collectionKey] as Array<{ id: string }>) = upsertEntityById(
        draft[collectionKey] as Array<{ id: string }> | undefined,
        snapshot,
      );
      return {
        ok: true,
        changedKeys,
        message: `已恢复${summary ? `：${summary}` : '修改前数据'}`,
      };
    }
  }

  return { ok: false, changedKeys: [], message: '这项操作暂不支持自动撤销' };
};

/**
 * 在主进程单事务内执行 writeTools 产出的结构化 undoToken 撤销操作。
 */
export const executeAgentUndoToken = async (
  input: AgentUndoInput,
  deps: ExecuteAgentUndoDeps,
): Promise<AgentUndoResult> => {
  const nowIso = deps.now?.() ?? new Date().toISOString();
  let pendingJournalSync: { date: string; entry: DailyJournal | undefined } | null = null;

  const undoResult = await deps.mutateDB((draft) => {
    const res = applyAgentUndoTokenToDraft(draft, input.undoToken, nowIso, input.summary);
    if (res.journalSync) {
      pendingJournalSync = res.journalSync;
    }
    return {
      changedKeys: res.changedKeys,
      result: {
        ok: res.ok,
        ...(res.changedKeys.length > 0 ? { changedKeys: res.changedKeys } : {}),
        message: res.message,
      },
    };
  });

  if (undoResult.ok && pendingJournalSync && deps.syncJournalMirror) {
    const syncPayload = pendingJournalSync as { date: string; entry: DailyJournal | undefined };
    await deps.syncJournalMirror(syncPayload.date, syncPayload.entry);
  }

  return undoResult;
};
