import { buildDailyStatsFromFocusLogs } from '../../../src/commands/focusDerived';
import {
  normalizeDailyWaterRecord,
  restoreWaterIntakeToRecords,
} from '../../../src/commands/waterModel';
import type {
  Countdown,
  Course,
  DailyJournal,
  DBData,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  ProgressRecord,
  Semester,
  SleepRecord,
  Task,
  WaterIntake,
  WeeklyReview,
} from '../../../src/types';
import type { AgentUndoInput, AgentUndoResult } from '../../../src/types/aiAgent';

type MutateDBFn = <T>(
  mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
) => Promise<T>;

export interface ExecuteAgentUndoDeps {
  mutateDB: MutateDBFn;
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
  | 'sleepRecords'
  | 'dietRecords'
  | 'habits'
  | 'habitRecords'
  | 'focusLogs'
  | 'weeklyReviews'
  | 'courses'
  | 'courseExceptions'
  | 'semesters'
  | 'countdowns';

const SIMPLE_ARRAY_DOMAINS = new Set<ArrayEntityKey>([
  'tasks',
  'sleepRecords',
  'dietRecords',
  'habits',
  'habitRecords',
  'focusLogs',
  'weeklyReviews',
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
    const updatedRecord = normalizeDailyWaterRecord(
      {
        ...targetRecord,
        updatedAt: nowIso,
        amount: undefined,
        intakes: remainingIntakes,
      },
      defaultGoal,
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

  return { ok: false, changedKeys: [], message: '这项饮水操作暂不支持自动撤销' };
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
    return matched
      ? { ok: true, changedKeys: ['tasks'], message: '已恢复任务原有内容' }
      : { ok: false, changedKeys: [], message: '找不到原来的那条待办任务，可能已经被清理了' };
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
    if (byId.size === 0) {
      return { ok: false, changedKeys: [], message: '批量任务撤销信息为空' };
    }
    let restoredCount = 0;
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
    return restoredCount > 0
      ? { ok: true, changedKeys: ['tasks'], message: `已撤销对 ${restoredCount} 项任务的批量修改` }
      : { ok: false, changedKeys: [], message: '未匹配到待恢复的任务记录' };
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
 * 在主进程单事务内执行 writeTools 产出的结构化 undoToken 撤销操作。
 */
export const executeAgentUndoToken = async (
  input: AgentUndoInput,
  deps: ExecuteAgentUndoDeps,
): Promise<AgentUndoResult> => {
  const parsed = parseUndoToken(input.undoToken);
  if (!parsed) {
    return { ok: false, message: '撤销信息无效或已失效，暂时无法撤销' };
  }

  const nowIso = deps.now?.() ?? new Date().toISOString();

  return deps.mutateDB((draft) => {
    const { kind, domain } = parsed;

    if (domain === 'waterRecords') {
      const res = undoWaterRecords(draft, parsed, nowIso);
      return { changedKeys: res.changedKeys, result: res };
    }

    if (domain === 'journals') {
      const res = undoJournals(draft, parsed, nowIso);
      return { changedKeys: res.changedKeys, result: res };
    }

    if (domain === 'progressRecords' && kind === 'snapshot-restore') {
      const recordId = typeof parsed.recordId === 'string' ? parsed.recordId : '';
      const previousTask = parsed.previousTask as Task | undefined;
      if (!recordId || !previousTask?.id) {
        return {
          changedKeys: [],
          result: { ok: false, message: '项目进度撤销信息不完整，暂时无法撤销' },
        };
      }
      draft.progressRecords = (draft.progressRecords ?? []).filter(
        (item: ProgressRecord) => item.id !== recordId,
      );
      draft.tasks = upsertEntityById(draft.tasks, previousTask);
      return {
        changedKeys: ['progressRecords', 'tasks'],
        result: {
          ok: true,
          changedKeys: ['progressRecords', 'tasks'],
          message: '已撤销本次进度记录并恢复项目状态',
        },
      };
    }

    if (domain === 'tasks' && kind !== 'create-rollback') {
      const res = undoTasks(draft, parsed, nowIso);
      return { changedKeys: res.changedKeys, result: res };
    }

    if (SIMPLE_ARRAY_DOMAINS.has(domain as ArrayEntityKey)) {
      const collectionKey = domain as ArrayEntityKey;
      const changedKeys: Array<keyof DBData> = [collectionKey];

      if (kind === 'create-rollback') {
        const entityId = typeof parsed.entityId === 'string' ? parsed.entityId : '';
        if (!entityId) {
          return {
            changedKeys: [],
            result: { ok: false, message: '记录撤销信息不完整，暂时无法撤回新增' },
          };
        }
        const currentList = (draft[collectionKey] ?? []) as Array<{ id: string }>;
        const targetItem = currentList.find((item) => item.id === entityId);
        (draft[collectionKey] as Array<{ id: string }>) = currentList.filter(
          (item) => item.id !== entityId,
        );
        if (collectionKey === 'focusLogs') {
          const logItem = targetItem as unknown as FocusLog | undefined;
          draft.dailyStats = buildDailyStatsFromFocusLogs(draft.focusLogs ?? []);
          changedKeys.push('dailyStats');
          if (logItem?.taskId) {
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
          changedKeys,
          result: {
            ok: true,
            changedKeys,
            message: `已撤销${input.summary ? `：${input.summary}` : '该次新建记录'}`,
          },
        };
      }

      if (collectionKey === 'focusLogs' && kind === 'restore-soft-delete') {
        const previousLogs = Array.isArray(parsed.previousLogs)
          ? (parsed.previousLogs as FocusLog[])
          : [];
        if (previousLogs.length === 0) {
          return {
            changedKeys: [],
            result: { ok: false, message: '专注记录恢复信息为空，暂时无法恢复' },
          };
        }
        let nextLogs = draft.focusLogs ?? [];
        for (const prev of previousLogs) {
          nextLogs = upsertEntityById(nextLogs, prev);
        }
        draft.focusLogs = nextLogs;
        draft.dailyStats = buildDailyStatsFromFocusLogs(nextLogs);
        return {
          changedKeys: ['focusLogs', 'dailyStats'],
          result: {
            ok: true,
            changedKeys: ['focusLogs', 'dailyStats'],
            message: '已恢复被删除的专注记录',
          },
        };
      }

      if (kind === 'snapshot-restore' || kind === 'restore-soft-delete') {
        const propName = SNAPSHOT_FIELD_BY_DOMAIN[collectionKey] ?? 'previousRecord';
        const snapshot = parsed[propName] as
          | SleepRecord
          | DietRecord
          | Habit
          | HabitRecord
          | WeeklyReview
          | Course
          | Semester
          | Countdown
          | undefined;
        if (!snapshot?.id) {
          return {
            changedKeys: [],
            result: { ok: false, message: '缺少修改前的记录内容，暂时无法恢复' },
          };
        }
        (draft[collectionKey] as Array<{ id: string }>) = upsertEntityById(
          draft[collectionKey] as Array<{ id: string }> | undefined,
          snapshot,
        );
        return {
          changedKeys,
          result: {
            ok: true,
            changedKeys,
            message: `已恢复${input.summary ? `：${input.summary}` : '修改前数据'}`,
          },
        };
      }
    }

    return {
      changedKeys: [],
      result: { ok: false, message: '这项操作暂不支持自动撤销' },
    };
  });
};
