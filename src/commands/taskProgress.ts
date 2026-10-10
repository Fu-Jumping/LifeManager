import { v4 as uuidv4 } from 'uuid';
import type { ProgressRecord, Task } from '../types';
import { progressRepository, type ProgressRepository } from '../repositories/progressRepository';
import { taskRepository, type TaskRepository } from '../repositories/taskRepository';
import {
  applyManualProjectStatus,
  getProjectStatus,
  isProjectTask,
  syncProjectTask,
} from '../services/projectRules';
import { clampDaysCount } from '../utils/dayCountProgress';
import { toMinutes } from '../utils/progressTime';

const DAY_UNIT = '\u5929';

type ProgressUpdateMode = 'absolute' | 'delta';

export interface ApplyTaskProgressInput {
  taskId: string;
  date: string;
  mode: ProgressUpdateMode;
  value: number;
  source: NonNullable<ProgressRecord['source']>;
  absoluteNote?: string;
  deltaNote?: string;
}

export interface ApplyTaskProgressResult {
  changed: boolean;
  task?: Task;
  tasks: Task[];
  progressRecords: ProgressRecord[];
  record?: ProgressRecord;
  reopened: boolean;
}

export interface SetProjectTaskStatusInput {
  taskId: string;
  date: string;
  status: 'not_started' | 'in_progress' | 'paused' | 'completed';
}

export interface SetProjectTaskStatusResult {
  changed: boolean;
  task?: Task;
  tasks: Task[];
}

export interface SoftDeleteProgressRecordResult {
  changed: boolean;
  record?: ProgressRecord;
  progressRecords: ProgressRecord[];
}

export interface TaskProgressCommands {
  applyTaskProgress: (
    input: ApplyTaskProgressInput,
    nowIso?: string,
  ) => Promise<ApplyTaskProgressResult>;
  setProjectTaskStatus: (
    input: SetProjectTaskStatusInput,
    nowIso?: string,
  ) => Promise<SetProjectTaskStatusResult>;
  softDeleteProgressRecord: (
    recordId: string,
    nowIso?: string,
  ) => Promise<SoftDeleteProgressRecordResult>;
}

type TaskProgressSnapshot = {
  totalBase: number;
  currentBase: number;
  rawCurrentBase: number;
  isTime: boolean;
  isDayProgress: boolean;
  unitType: ProgressRecord['unitType'];
};

const getTaskProgressSnapshot = (
  task: Task,
  date: string,
): TaskProgressSnapshot | null => {
  const config = task.progressConfig;
  if (!config) {
    return null;
  }

  const totalBase = config.total || 100;
  const isTime = config.type === 'time';
  const isDayProgress = config.unit === DAY_UNIT;
  const rawCurrentBase = isTime
    ? isDayProgress
      ? config.currentCount || 0
      : Math.round(task.timeSpent || 0)
    : config.currentCount || 0;
  const currentBase = isDayProgress
    ? clampDaysCount(Math.max(0, rawCurrentBase), task.startDate, date)
    : Math.max(0, rawCurrentBase);

  return {
    totalBase: isTime && !isDayProgress ? toMinutes(totalBase, config.unit) : totalBase,
    currentBase,
    rawCurrentBase,
    isTime,
    isDayProgress,
    unitType: isDayProgress ? 'day' : isTime ? 'minute' : 'count',
  };
};

const normalizeInputValue = (
  task: Task,
  value: number,
  snapshot: TaskProgressSnapshot,
) => {
  const config = task.progressConfig!;

  if (snapshot.isDayProgress) {
    return Math.round(value);
  }

  if (snapshot.isTime) {
    return toMinutes(value, config.unit);
  }

  return value;
};

const buildNextTaskForProgress = (
  task: Task,
  nextBase: number,
  totalBase: number,
  date: string,
  nowIso: string,
): { task: Task; reopened: boolean } => {
  const config = task.progressConfig!;
  const isTime = config.type === 'time';
  const isDayProgress = config.unit === DAY_UNIT;

  const nextTask: Task = isTime
    ? isDayProgress
      ? { ...task, progressConfig: { ...config, currentCount: nextBase }, updatedAt: nowIso }
      : { ...task, timeSpent: nextBase, updatedAt: nowIso }
    : { ...task, progressConfig: { ...config, currentCount: nextBase }, updatedAt: nowIso };

  if (isProjectTask(nextTask)) {
    const syncResult = syncProjectTask(nextTask, date);
    return {
      task: { ...syncResult.task, updatedAt: nowIso },
      reopened: syncResult.reopened,
    };
  }

  return {
    task: {
      ...nextTask,
      status: nextBase >= totalBase ? 'completed' : 'todo',
      updatedAt: nowIso,
    },
    reopened: false,
  };
};

export const createTaskProgressCommands = (
  deps: {
    taskRepo?: TaskRepository;
    progressRepo?: ProgressRepository;
  } = {},
): TaskProgressCommands => {
  const taskRepo = deps.taskRepo ?? taskRepository;
  const progressRepo = deps.progressRepo ?? progressRepository;

  return {
    applyTaskProgress: async (input, nowIso = new Date().toISOString()) => {
      const [tasks, progressRecords] = await Promise.all([
        taskRepo.readAll(),
        progressRepo.readAll(),
      ]);
      const task = tasks.find((item) => item.id === input.taskId && !item.deletedAt);

      if (!task?.progressConfig) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      const snapshot = getTaskProgressSnapshot(task, input.date);
      if (!snapshot) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      const nextValueBase = normalizeInputValue(task, input.value, snapshot);
      const rawNextBase =
        input.mode === 'absolute'
          ? nextValueBase
          : snapshot.currentBase + nextValueBase;
      const nextBase = snapshot.isDayProgress
        ? clampDaysCount(Math.max(0, rawNextBase), task.startDate, input.date)
        : Math.max(0, rawNextBase);
      const delta = nextBase - snapshot.currentBase;
      const needsNormalization = snapshot.rawCurrentBase !== snapshot.currentBase;

      if (delta === 0 && !needsNormalization) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      const { task: nextTask, reopened } = buildNextTaskForProgress(
        task,
        delta === 0 ? snapshot.currentBase : nextBase,
        snapshot.totalBase,
        input.date,
        nowIso,
      );
      const nextTasks = tasks.map((item) => (item.id === nextTask.id ? nextTask : item));
      await taskRepo.writeAll(nextTasks);

      if (delta === 0) {
        return {
          changed: true,
          task: nextTask,
          tasks: nextTasks,
          progressRecords,
          reopened,
        };
      }

      const record: ProgressRecord = {
        id: uuidv4(),
        taskId: task.id,
        date: input.date,
        unitType: snapshot.unitType,
        delta,
        note: input.mode === 'absolute' ? input.absoluteNote : input.deltaNote,
        source: input.source,
        createdAt: nowIso,
      };
      const nextProgressRecords = [...progressRecords, record];
      await progressRepo.writeAll(nextProgressRecords);

      return {
        changed: true,
        task: nextTask,
        tasks: nextTasks,
        progressRecords: nextProgressRecords,
        record,
        reopened,
      };
    },
    setProjectTaskStatus: async (input, nowIso = new Date().toISOString()) => {
      const tasks = await taskRepo.readAll();
      const task = tasks.find((item) => item.id === input.taskId && !item.deletedAt);

      if (!task || !isProjectTask(task)) {
        return {
          changed: false,
          task,
          tasks,
        };
      }

      const manuallyUpdatedTask = applyManualProjectStatus(task, input.status, input.date);

      if (input.status === 'in_progress') {
        const effectiveResumedStatus = getProjectStatus(
          {
            ...manuallyUpdatedTask,
            updatedAt: task.updatedAt,
          },
          input.date,
        );

        if (effectiveResumedStatus !== 'in_progress') {
          return {
            changed: false,
            task,
            tasks,
          };
        }
      }

      const nextTask = {
        ...manuallyUpdatedTask,
        updatedAt: nowIso,
      };
      const changed = JSON.stringify({
        ...nextTask,
        updatedAt: task.updatedAt,
      }) !== JSON.stringify(task);

      if (!changed) {
        return {
          changed: false,
          task,
          tasks,
        };
      }

      const nextTasks = tasks.map((item) => (item.id === nextTask.id ? nextTask : item));
      await taskRepo.writeAll(nextTasks);

      return {
        changed: true,
        task: nextTask,
        tasks: nextTasks,
      };
    },
    softDeleteProgressRecord: async (recordId, nowIso = new Date().toISOString()) => {
      const progressRecords = await progressRepo.readAll();
      let changed = false;
      let deletedRecord: ProgressRecord | undefined;

      const nextProgressRecords = progressRecords.map((record) => {
        if (record.id !== recordId || record.deletedAt) {
          return record;
        }

        changed = true;
        deletedRecord = {
          ...record,
          updatedAt: nowIso,
          deletedAt: nowIso,
        };
        return deletedRecord;
      });

      if (changed) {
        await progressRepo.writeAll(nextProgressRecords);
      }

      return {
        changed,
        record: deletedRecord,
        progressRecords: changed ? nextProgressRecords : progressRecords,
      };
    },
  };
};

const defaultTaskProgressCommands = createTaskProgressCommands();

export const applyTaskProgress = defaultTaskProgressCommands.applyTaskProgress;
export const setProjectTaskStatus = defaultTaskProgressCommands.setProjectTaskStatus;
export const softDeleteProgressRecord = defaultTaskProgressCommands.softDeleteProgressRecord;
