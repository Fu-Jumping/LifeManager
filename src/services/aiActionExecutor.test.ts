// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createAIActionExecutor } from './aiActionExecutor';
import {
  AI_CHAT_FIXTURE_ACTIVE_DATE,
  AI_CHAT_FIXTURE_NOW,
  AI_CHAT_FIXTURE_TOMORROW,
  createAIChatTaskFixtures,
} from '../shared/ai/chatScenarioFixtures';
import type {
  CourseSchedule,
  DailyWater,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  SleepRecord,
  Task,
  WeeklyReview,
} from '../types';
import type { AIActionProposal } from '../types/ai';

const WEEK_RANGE = {
  start: '2026-05-18',
  end: AI_CHAT_FIXTURE_ACTIVE_DATE,
};

const createProposal = (
  overrides: Partial<AIActionProposal> = {},
): AIActionProposal => ({
  id: 'proposal-1',
  sessionId: 'session-1',
  messageId: 'message-1',
  toolName: 'task.markStatus',
  title: '标记任务完成',
  summary: '将“统计页导出”标记为完成',
  arguments: {
    taskId: 'task-export-1',
    status: 'completed',
  },
  riskLevel: 'low',
  executionMode: 'auto',
  confidence: 0.9,
  targetRefs: [
    {
      sourceType: 'task',
      sourceId: 'task-export-1',
      label: '统计页导出',
      date: AI_CHAT_FIXTURE_ACTIVE_DATE,
    },
  ],
  createdAt: AI_CHAT_FIXTURE_NOW,
  status: 'pending',
  ...overrides,
});

const createHarness = () => {
  const taskFixtures = createAIChatTaskFixtures();
  const tasks: Task[] = [{ ...taskFixtures.uniqueExportTask }];
  const journals = {
    [AI_CHAT_FIXTURE_ACTIVE_DATE]: {
      date: AI_CHAT_FIXTURE_ACTIVE_DATE,
      lifeLog: '旧记录',
      showInLibrary: true,
      updatedAt: AI_CHAT_FIXTURE_NOW,
    },
  };
  const weeklyReviews: WeeklyReview[] = [
    {
      id: 'weekly-review-1',
      startDate: WEEK_RANGE.start,
      endDate: WEEK_RANGE.end,
      content: '旧周回顾',
      nextWeekPlan: '旧计划',
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    },
  ];
  const sleepRecords: SleepRecord[] = [
    {
      id: 'sleep-record-1',
      date: AI_CHAT_FIXTURE_ACTIVE_DATE,
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 3,
      tags: [],
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    },
  ];
  const dietRecords: DietRecord[] = [
    {
      id: 'diet-record-1',
      date: AI_CHAT_FIXTURE_ACTIVE_DATE,
      time: '12:00',
      type: 'lunch',
      name: '鸡胸肉沙拉',
      tags: [],
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    },
  ];
  const waterRecords: DailyWater[] = [
    {
      id: 'water-record-1',
      date: AI_CHAT_FIXTURE_ACTIVE_DATE,
      amount: 300,
      goal: 2000,
      goalUpdatedAt: AI_CHAT_FIXTURE_NOW,
      intakes: [
        {
          intakeId: 'intake-1',
          time: '09:00',
          amount: 300,
          createdAt: AI_CHAT_FIXTURE_NOW,
          updatedAt: AI_CHAT_FIXTURE_NOW,
          deletedAt: null,
        },
      ],
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    },
  ];

  const habits: Habit[] = [
    {
      id: 'habit-1',
      title: '睡前复盘',
      type: 'count',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    },
  ];
  const habitRecords: HabitRecord[] = [
    {
      id: 'habit-record-1',
      habitId: 'habit-1',
      date: AI_CHAT_FIXTURE_ACTIVE_DATE,
      value: 1,
      completed: true,
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    },
  ];
  const focusLogs: FocusLog[] = [
    {
      id: 'focus-log-1',
      date: AI_CHAT_FIXTURE_ACTIVE_DATE,
      startTime: '09:00',
      endTime: '10:00',
      duration: 60,
      tag: '专注计时',
      sessionId: 'focus-session-1',
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    },
  ];
  const countdowns = [
    {
      id: 'countdown-1',
      title: '期末考试',
      targetDate: '2026-06-20',
      category: 'exam',
      createdAt: AI_CHAT_FIXTURE_NOW,
    },
  ];
  const courseExceptions: Array<Record<string, unknown>> = [];

  const taskCommands = {
    updateTaskFields: vi.fn(async (
      taskId: string,
      patch: Partial<Task>,
      nowIso?: string,
    ) => {
      const index = tasks.findIndex((task) => task.id === taskId);
      if (index < 0) {
        return { changed: false, tasks };
      }

      tasks[index] = {
        ...tasks[index],
        ...patch,
        updatedAt: nowIso ?? tasks[index].updatedAt,
      };
      return {
        changed: true,
        task: tasks[index],
        tasks,
      };
    }),
    restoreDeletedTask: vi.fn(async (taskId: string) => ({
      changed: true,
      task: tasks.find((task) => task.id === taskId),
      tasks,
    })),
    saveTask: vi.fn(async (task: Task) => {
      const index = tasks.findIndex((item) => item.id === task.id);
      if (index >= 0) {
        tasks[index] = task;
      } else {
        tasks.push(task);
      }
      return { task, tasks, created: index < 0 };
    }),
    softDeleteTask: vi.fn(async (taskId: string) => ({
      changed: true,
      task: tasks.find((task) => task.id === taskId),
      tasks,
    })),
  };
  const journalCommands = {
    upsertJournalEntry: vi.fn(async (payload: {
      date: string;
      lifeLog: string;
      showInLibrary?: boolean;
    }) => {
      journals[payload.date] = {
        date: payload.date,
        lifeLog: payload.lifeLog,
        showInLibrary: payload.showInLibrary,
        updatedAt: AI_CHAT_FIXTURE_NOW,
      };
      return {
        entry: journals[payload.date],
        journals,
      };
    }),
  };
  const aiAssistantCommands = {
    confirmTaskCandidate: vi.fn(async (
      candidate: { title: string },
      _options?: unknown,
    ) => {
      const createdTask: Task = {
        id: 'task-created-1',
        title: candidate.title,
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
      };
      tasks.push(createdTask);
      return {
        task: createdTask,
        tasks,
        created: true,
      };
    }),
    confirmSleepCandidate: vi.fn(async (
      candidate: { date: string; bedtime: string; wakeTime: string },
      _options?: unknown,
    ) => {
      const record: SleepRecord = {
        id: 'sleep-created-1',
        date: candidate.date,
        bedTime: candidate.bedtime,
        wakeTime: candidate.wakeTime,
        duration: 480,
        quality: 3,
        tags: [],
        source: 'manual',
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      };
      sleepRecords.push(record);
      return {
        record,
        records: sleepRecords,
        created: true,
      };
    }),
    confirmDietCandidate: vi.fn(async (
      candidate: { name: string },
      _options?: unknown,
    ) => {
      const record: DietRecord = {
        id: 'diet-created-1',
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        time: '12:00',
        type: 'lunch',
        name: candidate.name,
        tags: [],
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      };
      dietRecords.push(record);
      return {
        record,
        records: dietRecords,
        created: true,
      };
    }),
    confirmHabitRecordCandidate: vi.fn(async (
      candidate: { selectedHabitId?: string; date?: string; value?: number },
      _options?: unknown,
    ) => {
      const record: HabitRecord = {
        id: 'habit-record-created-1',
        habitId: candidate.selectedHabitId ?? 'habit-1',
        date: candidate.date ?? AI_CHAT_FIXTURE_ACTIVE_DATE,
        value: candidate.value ?? 1,
        completed: (candidate.value ?? 1) >= 1,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      };
      habitRecords.push(record);
      return {
        record,
        records: habitRecords,
      };
    }),
    confirmHabitCandidate: vi.fn(async (
      candidate: { title: string },
      _options?: unknown,
    ) => {
      const habit: Habit = {
        id: 'habit-created-1',
        title: candidate.title,
        type: 'count',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      };
      habits.push(habit);
      return {
        habitResult: { habit, habits, created: true },
        habitRecordResult: undefined,
        habits,
      };
    }),
    confirmFocusCandidate: vi.fn(async (
      candidate: { date?: string; startTime?: string; endTime?: string; tag?: string },
      _options?: unknown,
    ) => {
      const createdLog: FocusLog = {
        id: 'focus-log-created-1',
        date: candidate.date ?? AI_CHAT_FIXTURE_ACTIVE_DATE,
        startTime: candidate.startTime ?? '14:00',
        endTime: candidate.endTime ?? '15:00',
        duration: 60,
        tag: candidate.tag ?? '专注补记',
        sessionId: 'focus-session-created-1',
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      };
      focusLogs.push(createdLog);
      return {
        focusLog: { ...createdLog, id: undefined },
        focusLogs,
        tasks,
        habits,
        habitRecords,
      };
    }),
    appendDailySummaryDraft: vi.fn(async (input: {
      date: string;
      appendText: string;
      showInLibrary?: boolean;
    }) => {
      const previous = journals[input.date]?.lifeLog ?? '';
      journals[input.date] = {
        date: input.date,
        lifeLog: previous ? `${previous}\n\n${input.appendText}` : input.appendText,
        showInLibrary: input.showInLibrary ?? journals[input.date]?.showInLibrary,
        updatedAt: AI_CHAT_FIXTURE_NOW,
      };
      return {
        entry: journals[input.date],
        journals,
      };
    }),
    confirmWeeklyReviewDraft: vi.fn(async (input: {
      startDate: string;
      endDate: string;
      draft: {
        contentAppend?: string;
        nextWeekPlanAppend?: string;
      };
    }) => {
      const review = weeklyReviews[0];
      weeklyReviews[0] = {
        ...review,
        content: `${review.content}\n\n${input.draft.contentAppend ?? ''}`.trim(),
        nextWeekPlan: `${review.nextWeekPlan ?? ''}\n\n${input.draft.nextWeekPlanAppend ?? ''}`.trim(),
        updatedAt: AI_CHAT_FIXTURE_NOW,
      };
      return {
        review: weeklyReviews[0],
        reviews: weeklyReviews,
        created: false,
      };
    }),
    confirmCourseException: vi.fn(async (input: {
      courseId: string;
      date: string;
      type: 'cancel' | 'modify' | 'note';
      note?: string;
    }) => {
      const exception = {
        id: 'course-exception-created-1',
        courseId: input.courseId,
        originalDate: input.date,
        type: input.type,
        note: input.note,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      };
      courseExceptions.push(exception);
      return {
        courseException: exception,
        courseExceptions,
        created: true,
        courseName: '高等数学',
      };
    }),
  };
  const weeklyReviewCommands = {
    saveWeeklyReview: vi.fn(async (input: {
      id?: string;
      startDate: string;
      endDate: string;
      content: string;
      nextWeekPlan?: string;
    }) => {
      const index = weeklyReviews.findIndex((review) => review.id === input.id);
      const nextReview: WeeklyReview = {
        id: input.id ?? 'weekly-review-created',
        startDate: input.startDate,
        endDate: input.endDate,
        content: input.content,
        nextWeekPlan: input.nextWeekPlan,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      };
      if (index >= 0) {
        weeklyReviews[index] = nextReview;
      } else {
        weeklyReviews.push(nextReview);
      }
      return {
        review: nextReview,
        reviews: weeklyReviews,
        created: index < 0,
      };
    }),
    softDeleteWeeklyReview: vi.fn(),
  };
  const wellnessRepo = {
    readSleepRecords: vi.fn(async () => sleepRecords),
    readDietRecords: vi.fn(async () => dietRecords),
    readWaterRecords: vi.fn(async () => waterRecords),
  };
  const wellnessCommands = {
    saveSleepRecord: vi.fn(async (record: SleepRecord) => {
      const index = sleepRecords.findIndex((item) => item.id === record.id);
      if (index >= 0) {
        sleepRecords[index] = record;
      } else {
        sleepRecords.push(record);
      }
      return { record, records: sleepRecords, created: index < 0 };
    }),
    softDeleteSleepRecord: vi.fn(async (recordId: string) => ({
      changed: true,
      record: sleepRecords.find((item) => item.id === recordId),
      records: sleepRecords,
    })),
    saveDietRecord: vi.fn(async (record: DietRecord) => {
      const index = dietRecords.findIndex((item) => item.id === record.id);
      if (index >= 0) {
        dietRecords[index] = record;
      } else {
        dietRecords.push(record);
      }
      return { record, records: dietRecords, created: index < 0 };
    }),
    softDeleteDietRecord: vi.fn(async (recordId: string) => ({
      changed: true,
      record: dietRecords.find((item) => item.id === recordId),
      records: dietRecords,
    })),
    addWaterIntake: vi.fn(async (input: {
      date: string;
      amount: number;
      time?: string;
      intakeId?: string;
    }) => {
      const intake = {
        intakeId: input.intakeId ?? 'intake-created-1',
        time: input.time ?? '12:00',
        amount: input.amount,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      };
      let dayRecord = waterRecords.find((item) => item.date === input.date);
      if (!dayRecord) {
        dayRecord = {
          id: 'water-created-1',
          date: input.date,
          amount: input.amount,
          goal: 2000,
          goalUpdatedAt: AI_CHAT_FIXTURE_NOW,
          intakes: [intake],
          createdAt: AI_CHAT_FIXTURE_NOW,
          updatedAt: AI_CHAT_FIXTURE_NOW,
          deletedAt: null,
        };
        waterRecords.push(dayRecord);
      } else {
        dayRecord.intakes.push(intake);
      }
      return { intake, record: dayRecord, records: waterRecords };
    }),
    softDeleteWaterIntake: vi.fn(async (input: { date: string; intakeId: string }) => {
      const dayRecord = waterRecords.find((item) => item.date === input.date);
      const intake = dayRecord?.intakes.find((item) => item.intakeId === input.intakeId);
      return {
        changed: Boolean(intake),
        intake,
        record: dayRecord,
        records: waterRecords,
      };
    }),
    restoreWaterIntake: vi.fn(async (input: { date: string; intake: { intakeId: string } }) => {
      const dayRecord = waterRecords.find((item) => item.date === input.date);
      const intake = dayRecord?.intakes.find((item) => item.intakeId === input.intake.intakeId);
      return {
        changed: Boolean(intake),
        intake,
        record: dayRecord,
        records: waterRecords,
      };
    }),
  };
  const habitRepo = {
    readHabits: vi.fn(async () => habits),
    readHabitRecords: vi.fn(async () => habitRecords),
  };
  const habitCommands = {
    upsertHabitRecord: vi.fn(async (input: {
      habitId: string;
      date: string;
      value: number;
      note?: string;
    }) => {
      const record: HabitRecord = {
        id: 'habit-record-created-1',
        habitId: input.habitId,
        date: input.date,
        value: input.value,
        completed: input.value >= 1,
        note: input.note,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      };
      habitRecords.push(record);
      return { record, records: habitRecords };
    }),
    softDeleteHabitRecord: vi.fn(async (recordId: string) => ({
      changed: true,
      record: habitRecords.find((item) => item.id === recordId),
      records: habitRecords,
    })),
    saveHabit: vi.fn(async (habit: Habit) => {
      const index = habits.findIndex((item) => item.id === habit.id);
      if (index >= 0) {
        habits[index] = habit;
      } else {
        habits.push(habit);
      }
      return { habit, habits, created: index < 0 };
    }),
    archiveHabit: vi.fn(async (habitId: string) => ({
      changed: true,
      habit: habits.find((item) => item.id === habitId),
      habits,
    })),
  };
  const focusRepo = {
    readAll: vi.fn(async () => focusLogs),
  };
  const focusCommands = {
    addFocusSession: vi.fn(async () => undefined),
    deleteFocusSession: vi.fn(async () => undefined),
    restoreFocusSessions: vi.fn(async () => undefined),
  };
  const calendarRepo = {
    readCourses: vi.fn(async () => []),
    readSemesters: vi.fn(async () => [
      {
        id: 'semester-current',
        name: '当前学期',
        startDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
        totalWeeks: 18,
        isCurrent: true,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      },
    ]),
  };
  const calendarCommands = {
    saveCourse: vi.fn(async (course: {
      id: string;
      name: string;
      createdAt?: string;
      deletedAt?: string | null;
    }) => ({
      course: {
        color: '#10B981',
        schedule: [],
        semesterId: 'default',
        updatedAt: AI_CHAT_FIXTURE_NOW,
        ...course,
      } as Record<string, unknown>,
      courses: [],
      created: true,
    })),
    softDeleteCourse: vi.fn(async () => ({ changed: true })),
    saveSemesterConfig: vi.fn(async (input: {
      id?: string;
      name: string;
      startDate: string;
      totalWeeks: number;
      isCurrent?: boolean;
    }) => ({
      semester: {
        id: input.id ?? 'semester-created-1',
        name: input.name,
        startDate: input.startDate,
        totalWeeks: input.totalWeeks,
        isCurrent: input.isCurrent ?? true,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      },
      semesters: [],
      created: !input.id,
    })),
    softDeleteSemester: vi.fn(async () => ({ changed: true })),
    getCurrentSemester: vi.fn(async () => ({
      id: 'semester-current',
      name: '当前学期',
      startDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      totalWeeks: 18,
      isCurrent: true,
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    })),
    saveCourseException: vi.fn(async (input: {
      id: string;
      courseId: string;
      originalDate: string;
      type: 'cancel' | 'modify' | 'note';
      note?: string;
    }) => ({
      courseException: {
        id: input.id,
        courseId: input.courseId,
        originalDate: input.originalDate,
        type: input.type,
        note: input.note,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      },
      courseExceptions: [],
      created: true,
    })),
    softDeleteCourseException: vi.fn(async () => ({
      changed: true,
      courseExceptions: [],
    })),
  };
  const countdownRepo = {
    readAll: vi.fn(async () => countdowns),
  };
  const countdownCommands = {
    saveCountdown: vi.fn(async (input: {
      id?: string;
      title: string;
      targetDate: string;
      category?: string;
      createdAt?: string;
    }) => ({
      countdown: {
        title: input.title,
        targetDate: input.targetDate,
        category: input.category ?? 'custom',
        color: undefined,
        createdAt: input.createdAt ?? AI_CHAT_FIXTURE_NOW,
        ...(input.id ? { id: input.id } : { id: 'countdown-created-1' }),
      },
      countdowns: [],
      created: !input.id,
    })),
    deleteCountdown: vi.fn(async (countdownId: string) => {
      const index = countdowns.findIndex((item) => item.id === countdownId);
      if (index >= 0) {
        countdowns.splice(index, 1);
      }
      return { changed: index >= 0, countdowns };
    }),
  };
  const progressCommands = {
    applyTaskProgress: vi.fn(async () => ({
      changed: true,
      task: undefined,
      tasks,
      progressRecords: [],
      record: {
        id: 'progress-record-created-1',
        taskId: 'task-export-1',
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        unitType: 'count',
        delta: 2,
        source: 'manual',
        createdAt: AI_CHAT_FIXTURE_NOW,
      },
      reopened: false,
    })),
    softDeleteProgressRecord: vi.fn(async () => ({
      changed: true,
      progressRecords: [],
    })),
  };
  const executor = createAIActionExecutor({
    taskRepo: {
      findById: vi.fn(async (taskId: string) => tasks.find((task) => task.id === taskId)),
    },
    taskCommands,
    journalRepo: {
      readAll: vi.fn(async () => journals),
    },
    journalCommands,
    weeklyReviewRepo: {
      readAll: vi.fn(async () => weeklyReviews),
    },
    weeklyReviewCommands,
    aiAssistantCommands,
    wellnessRepo,
    wellnessCommands,
    habitRepo,
    habitCommands,
    focusRepo,
    focusCommands,
    calendarRepo,
    calendarCommands,
    countdownRepo,
    countdownCommands,
    progressCommands,
    createId: () => 'execution-1',
  });

  return {
    executor,
    tasks,
    journals,
    weeklyReviews,
    sleepRecords,
    dietRecords,
    waterRecords,
    habits,
    habitRecords,
    focusLogs,
    countdowns,
    courseExceptions,
    taskCommands,
    journalCommands,
    aiAssistantCommands,
    weeklyReviewCommands,
    wellnessRepo,
    wellnessCommands,
    habitRepo,
    habitCommands,
    focusRepo,
    focusCommands,
    calendarRepo,
    calendarCommands,
    countdownRepo,
    countdownCommands,
    progressCommands,
  };
};

describe('aiActionExecutor', () => {
  it('executes task.markStatus through task commands and records undo state', async () => {
    const { executor, tasks, taskCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal(),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(taskCommands.updateTaskFields).toHaveBeenCalledWith(
      'task-export-1',
      { status: 'completed' },
      AI_CHAT_FIXTURE_NOW,
    );
    expect(tasks[0]?.status).toBe('completed');
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'task.updateFields',
      taskId: 'task-export-1',
      previousFields: {
        status: 'todo',
      },
      nextFields: {
        status: 'completed',
      },
    });
  });

  it('executes task.updateFields for planDate and undo restores the previous date', async () => {
    const { executor, tasks } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.updateFields',
        arguments: {
          taskId: 'task-export-1',
          changes: {
            planDate: AI_CHAT_FIXTURE_TOMORROW,
          },
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(tasks[0]?.planDate).toBe(AI_CHAT_FIXTURE_TOMORROW);

    const undone = await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(tasks[0]?.planDate).toBe(AI_CHAT_FIXTURE_ACTIVE_DATE);
    expect(undone.undoneAt).toBe('2026-05-24T10:00:00.000Z');
  });

  it('executes journal.appendDailySummary and undo restores the previous text', async () => {
    const { executor, journals, aiAssistantCommands, journalCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'journal.appendDailySummary',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
          appendText: '追加内容',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.appendDailySummaryDraft).toHaveBeenCalled();
    expect(journals[AI_CHAT_FIXTURE_ACTIVE_DATE]?.lifeLog).toContain('追加内容');

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(journalCommands.upsertJournalEntry).toHaveBeenCalled();
    expect(journals[AI_CHAT_FIXTURE_ACTIVE_DATE]?.lifeLog).toBe('旧记录');
  });

  it('keeps the proposal pending when the journal append reports failure', async () => {
    const { executor, journals, aiAssistantCommands } = createHarness();

    // 2026-11-12 写入失败防线：命令层把 success:false 转成异常后，
    // 提案不得被标成 executed，日志也不得写入。
    aiAssistantCommands.appendDailySummaryDraft.mockRejectedValueOnce(
      new Error('磁盘写入失败'),
    );

    await expect(
      executor.executeAIActionProposal({
        proposal: createProposal({
          toolName: 'journal.appendDailySummary',
          arguments: {
            date: AI_CHAT_FIXTURE_ACTIVE_DATE,
            appendText: '追加内容',
          },
        }),
        activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
        weekRange: WEEK_RANGE,
        executor: 'auto',
        nowIso: AI_CHAT_FIXTURE_NOW,
      }),
    ).rejects.toThrow('磁盘写入失败');

    expect(journals[AI_CHAT_FIXTURE_ACTIVE_DATE]?.lifeLog ?? '').not.toContain('追加内容');
  });

  it('does not blind-undo a journal append when the entry was edited afterwards', async () => {
    const { executor, journals, journalCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'journal.appendDailySummary',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
          appendText: '追加内容',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    // 追加之后用户手工补写了一段：整篇快照覆盖会把它冲掉，撤销必须拒绝。
    journals[AI_CHAT_FIXTURE_ACTIVE_DATE] = {
      ...journals[AI_CHAT_FIXTURE_ACTIVE_DATE]!,
      lifeLog: '旧记录\n\n追加内容\n\n手工补充',
    };

    await expect(
      executor.undoAIActionExecution(result.execution, {
        nowIso: '2026-05-24T10:00:00.000Z',
      }),
    ).rejects.toThrow('日记在追加后已有修改，撤销未执行');
    expect(journalCommands.upsertJournalEntry).not.toHaveBeenCalled();
    expect(journals[AI_CHAT_FIXTURE_ACTIVE_DATE]?.lifeLog).toBe('旧记录\n\n追加内容\n\n手工补充');
  });

  it('undoes a journal append to an empty log when no journal existed before', async () => {
    const { executor, journals, journalCommands } = createHarness();
    const emptyDate = '2026-05-25';

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'journal.appendDailySummary',
        arguments: {
          date: emptyDate,
          appendText: '追加内容',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    // 追加前该日期没有日记：撤销回写到空正文（沿用「清空正文」语义，不留旧内容）。
    expect(journalCommands.upsertJournalEntry).toHaveBeenCalledWith(
      expect.objectContaining({ date: emptyDate, lifeLog: '' }),
    );
    expect(journals[emptyDate]?.lifeLog).toBe('');
  });

  it('executes weeklyReview.append through AI assistant commands', async () => {
    const { executor, weeklyReviews, aiAssistantCommands } = createHarness();

    await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'weeklyReview.append',
        arguments: {
          weekStartDate: WEEK_RANGE.start,
          appendText: '新周回顾',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmWeeklyReviewDraft).toHaveBeenCalledWith(
      {
        startDate: WEEK_RANGE.start,
        endDate: WEEK_RANGE.end,
        draft: {
          contentAppend: '新周回顾',
        },
      },
      AI_CHAT_FIXTURE_NOW,
    );
    expect(weeklyReviews[0]?.content).toContain('新周回顾');
  });

  it('undo restores a snapshot-restore payload through the task restore command', async () => {
    const { executor, taskCommands } = createHarness();

    const undone = await executor.undoAIActionExecution({
      id: 'execution-snapshot-task',
      proposalId: 'proposal-1',
      executedAt: AI_CHAT_FIXTURE_NOW,
      executor: 'user-confirmed',
      commandName: 'task.softDelete',
      resultSummary: '已将任务移入回收站',
      undoAvailable: true,
      undoPayload: {
        kind: 'snapshot-restore',
        domain: 'task',
        record: { id: 'task-export-1' },
      },
    }, { nowIso: '2026-05-24T10:00:00.000Z' });

    expect(taskCommands.restoreDeletedTask).toHaveBeenCalledWith(
      'task-export-1',
      '2026-05-24T10:00:00.000Z',
    );
    expect(undone.undoneAt).toBe('2026-05-24T10:00:00.000Z');
  });

  it('undo restores a snapshot-restore payload through weekly review save command', async () => {
    const { executor, weeklyReviews, weeklyReviewCommands } = createHarness();

    await executor.undoAIActionExecution({
      id: 'execution-snapshot-review',
      proposalId: 'proposal-1',
      executedAt: AI_CHAT_FIXTURE_NOW,
      executor: 'user-confirmed',
      commandName: 'weeklyReview.softDelete',
      resultSummary: '已删除周回顾',
      undoAvailable: true,
      undoPayload: {
        kind: 'snapshot-restore',
        domain: 'weeklyReview',
        record: {
          id: 'weekly-review-1',
          startDate: WEEK_RANGE.start,
          endDate: WEEK_RANGE.end,
          content: '旧周回顾',
          nextWeekPlan: '旧计划',
        },
      },
    }, { nowIso: '2026-05-24T10:00:00.000Z' });

    expect(weeklyReviewCommands.saveWeeklyReview).toHaveBeenCalledWith(
      {
        id: 'weekly-review-1',
        startDate: WEEK_RANGE.start,
        endDate: WEEK_RANGE.end,
        content: '旧周回顾',
        nextWeekPlan: '旧计划',
        statsSnapshot: undefined,
      },
      '2026-05-24T10:00:00.000Z',
    );
    expect(weeklyReviews[0]?.content).toBe('旧周回顾');
  });

  it('rejects snapshot restore for domains without a registered undo command', async () => {
    const { executor } = createHarness();

    await expect(executor.undoAIActionExecution({
      id: 'execution-snapshot-unknown',
      proposalId: 'proposal-1',
      executedAt: AI_CHAT_FIXTURE_NOW,
      executor: 'user-confirmed',
      commandName: 'sleep.softDelete',
      resultSummary: '已删除睡眠记录',
      undoAvailable: true,
      undoPayload: {
        kind: 'snapshot-restore',
        domain: 'unknown-domain' as never,
        record: { id: 'sleep-1' },
      },
    })).rejects.toThrow('Snapshot restore is not supported for domain: unknown-domain');
  });

  it('creates a task via task.create and rolls it back into the recycle bin on undo', async () => {
    const { executor, tasks, aiAssistantCommands, taskCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.create',
        title: '新建任务',
        summary: '新建任务「写周报」',
        arguments: {
          title: '写周报',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmTaskCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '写周报',
        isDailyPlan: false,
      }),
      expect.objectContaining({
        defaultPlanDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      }),
    );
    expect(tasks.some((task) => task.id === 'task-created-1')).toBe(true);
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'create-rollback',
      domain: 'task',
      recordId: 'task-created-1',
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(taskCommands.softDeleteTask).toHaveBeenCalledWith(
      'task-created-1',
      '2026-05-24T10:00:00.000Z',
    );
  });

  // 2026-11-10 G3 立项①：周期候选参数（dateMode/recurringRule/recurringPhrase）透传候选。
  it('passes recurring args through task.create into the candidate', async () => {
    const { executor, aiAssistantCommands } = createHarness();

    await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.create',
        title: '新建周期任务',
        summary: '新建任务「给多肉浇水」',
        arguments: {
          title: '给多肉浇水',
          planDate: '2026-10-13',
          dateMode: 'recurring',
          recurringRule: { frequency: 'daily', interval: 2 },
          recurringPhrase: '每隔一天',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmTaskCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '给多肉浇水',
        recurringPhrase: '每隔一天',
        recurring: { frequency: 'daily', interval: 2 },
      }),
      expect.anything(),
    );
  });

  // 2026-11-11 R2：dateMode:'range' 的起止日期必须还原成候选 dateRange，
  // 否则执行层会把多天任务写成单日任务。
  it('passes finite date range args through task.create into the candidate', async () => {
    const { executor, aiAssistantCommands } = createHarness();

    await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.create',
        title: '新建跨天任务',
        summary: '新建任务「去杭州出差」',
        arguments: {
          title: '去杭州出差',
          dateMode: 'range',
          startDate: '2026-11-12',
          endDate: '2026-11-15',
          dateRangePhrase: '11月12日到15日',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmTaskCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '去杭州出差',
        dateRange: { startDate: '2026-11-12', endDate: '2026-11-15', days: 4 },
      }),
      expect.anything(),
    );
  });

  it('soft-deletes a task via task.softDelete and restores the snapshot on undo', async () => {
    const { executor, taskCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.softDelete',
        title: '删除任务',
        summary: '将“统计页导出”移入回收站',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          taskId: 'task-export-1',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(taskCommands.softDeleteTask).toHaveBeenCalledWith(
      'task-export-1',
      AI_CHAT_FIXTURE_NOW,
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'task',
      record: {
        id: 'task-export-1',
      },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(taskCommands.restoreDeletedTask).toHaveBeenCalledWith(
      'task-export-1',
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('rejects soft-deleting a task that does not exist', async () => {
    const { executor, taskCommands } = createHarness();

    await expect(executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.softDelete',
        title: '删除任务',
        summary: '将“统计页导出”移入回收站',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          taskId: 'task-missing-1',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    })).rejects.toThrow('Task not found for AI action');

    expect(taskCommands.softDeleteTask).not.toHaveBeenCalled();
  });

  it('updates an existing sleep record via sleep.upsert and restores the snapshot on undo', async () => {
    const { executor, aiAssistantCommands, wellnessCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'sleep.upsert',
        title: '记录睡眠',
        summary: '记录睡眠 23:30 - 07:00',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
          bedtime: '23:30',
          wakeTime: '07:00',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmSleepCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        bedtime: '23:30',
        wakeTime: '07:00',
      }),
      expect.objectContaining({ defaultDate: AI_CHAT_FIXTURE_ACTIVE_DATE }),
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'sleep',
      record: { id: 'sleep-record-1' },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(wellnessCommands.saveSleepRecord).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sleep-record-1', deletedAt: null }),
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('soft-deletes a sleep record by date and restores it on undo', async () => {
    const { executor, wellnessCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'sleep.softDelete',
        title: '删除睡眠记录',
        summary: '删除昨天的睡眠记录',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(wellnessCommands.softDeleteSleepRecord).toHaveBeenCalledWith(
      'sleep-record-1',
      AI_CHAT_FIXTURE_NOW,
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'sleep',
      record: { id: 'sleep-record-1' },
    });
  });

  it('creates a diet record via diet.create and rolls it back on undo', async () => {
    const { executor, aiAssistantCommands, wellnessCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'diet.create',
        title: '记录饮食',
        summary: '记录饮食「鸡肉沙拉」',
        arguments: {
          name: '鸡肉沙拉',
          mealType: 'lunch',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmDietCandidate).toHaveBeenCalledWith(
      expect.objectContaining({ name: '鸡肉沙拉', mealType: 'lunch' }),
      expect.anything(),
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'create-rollback',
      domain: 'diet',
      recordId: 'diet-created-1',
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(wellnessCommands.softDeleteDietRecord).toHaveBeenCalledWith(
      'diet-created-1',
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('soft-deletes a diet record and restores the snapshot on undo', async () => {
    const { executor, wellnessCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'diet.softDelete',
        title: '删除饮食记录',
        summary: '删除饮食记录',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          recordId: 'diet-record-1',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(wellnessCommands.softDeleteDietRecord).toHaveBeenCalledWith(
      'diet-record-1',
      AI_CHAT_FIXTURE_NOW,
    );

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(wellnessCommands.saveDietRecord).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'diet-record-1', deletedAt: null }),
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('records water via water.setAmount and rolls the intake back on undo', async () => {
    const { executor, wellnessCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'water.setAmount',
        title: '记录饮水',
        summary: '记录饮水 500ml',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
          amount: 500,
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(wellnessCommands.addWaterIntake).toHaveBeenCalledWith(
      expect.objectContaining({ date: AI_CHAT_FIXTURE_ACTIVE_DATE, amount: 500 }),
      expect.anything(),
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'create-rollback',
      domain: 'water',
      recordId: 'intake-created-1',
      context: { date: AI_CHAT_FIXTURE_ACTIVE_DATE },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(wellnessCommands.softDeleteWaterIntake).toHaveBeenCalledWith(
      { date: AI_CHAT_FIXTURE_ACTIVE_DATE, intakeId: 'intake-created-1' },
      { nowIso: '2026-05-24T10:00:00.000Z' },
    );
  });

  it('soft-deletes a water intake and restores it on undo', async () => {
    const { executor, wellnessCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'water.softDeleteIntake',
        title: '删除饮水记录',
        summary: '删除饮水记录',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(wellnessCommands.softDeleteWaterIntake).toHaveBeenCalledWith(
      { date: AI_CHAT_FIXTURE_ACTIVE_DATE, intakeId: 'intake-1' },
      { nowIso: AI_CHAT_FIXTURE_NOW },
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'water',
      record: {
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        intake: { intakeId: 'intake-1' },
      },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(wellnessCommands.restoreWaterIntake).toHaveBeenCalledWith(
      expect.objectContaining({
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        intake: expect.objectContaining({ intakeId: 'intake-1' }),
      }),
      { nowIso: '2026-05-24T10:00:00.000Z' },
    );
  });

  it('checks in a habit via habit.checkIn and rolls the record back on undo', async () => {
    const { executor, aiAssistantCommands, habitCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'habit.checkIn',
        title: '习惯打卡',
        summary: '为习惯「睡前复盘」打卡',
        arguments: {
          habitId: 'habit-1',
          value: 1,
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmHabitRecordCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedHabitId: 'habit-1',
        value: 1,
      }),
      expect.anything(),
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'habitRecord',
      record: { id: 'habit-record-1', value: 1 },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(habitCommands.upsertHabitRecord).toHaveBeenCalledWith(
      expect.objectContaining({ habitId: 'habit-1', value: 1 }),
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('creates a habit via habit.create and archives it on undo', async () => {
    const { executor, aiAssistantCommands, habitCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'habit.create',
        title: '新建习惯',
        summary: '新建习惯「读书」',
        arguments: {
          title: '读书',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmHabitCandidate).toHaveBeenCalledWith(
      expect.objectContaining({ title: '读书' }),
      expect.anything(),
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'create-rollback',
      domain: 'habit',
      recordId: 'habit-created-1',
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(habitCommands.archiveHabit).toHaveBeenCalledWith(
      'habit-created-1',
      '2026-05-24T10:00:00.000Z',
    );
  });

  // 能力#3：类型/频率/时段经工具传入并被宽容归一化；缺省保持 count/daily。
  it('normalizes habit.create type, frequency and timeOfDay from tool args', async () => {
    const { executor, aiAssistantCommands } = createHarness();

    await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'habit.create',
        title: '新建习惯',
        summary: '新建习惯「冥想」',
        arguments: {
          title: '冥想',
          type: 'time',
          goal: 15,
          unit: '分钟',
          timeOfDay: 'evening',
          frequency: { type: 'weekly', days: [2, 4] },
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmHabitCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '冥想',
        type: 'time',
        goal: 15,
        unit: '分钟',
        timeOfDay: 'evening',
        frequency: { type: 'weekly', days: [2, 4] },
      }),
      expect.anything(),
    );
  });

  it('falls back to count/daily when habit.create args are incomplete (可选字段缺省，形状须过合同)', async () => {
    const { executor, aiAssistantCommands } = createHarness();

    await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'habit.create',
        title: '新建习惯',
        summary: '新建习惯「拉伸」',
        // M7（2026-10-28）：执行前复验会按当前合同校验参数形状——此前这里放的是
        // 非法的 frequency:{type:'weekly'}（weekly 缺 byDay），现改用可选字段缺省
        // 形状；宽容回退仍覆盖「缺省可选字段」，非法形状由复验拦截（见复验用例）。
        arguments: {
          title: '拉伸',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmHabitCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '拉伸',
        type: 'count',
        frequency: { type: 'daily' },
      }),
      expect.anything(),
    );
  });

  it('archives a habit via habit.archive and restores it on undo', async () => {
    const { executor, habitCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'habit.archive',
        title: '归档习惯',
        summary: '归档习惯「睡前复盘」',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          habitId: 'habit-1',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(habitCommands.archiveHabit).toHaveBeenCalledWith('habit-1', AI_CHAT_FIXTURE_NOW);
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'habit',
      record: { id: 'habit-1', archived: false },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(habitCommands.saveHabit).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'habit-1', archived: false }),
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('creates a focus log via focusLog.create and deletes it on undo', async () => {
    const { executor, aiAssistantCommands, focusCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'focusLog.create',
        title: '补记专注',
        summary: '补记专注 14:00-15:00',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
          startTime: '14:00',
          endTime: '15:00',
          tag: '写周报',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmFocusCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        startTime: '14:00',
        endTime: '15:00',
        tag: '写周报',
      }),
      expect.anything(),
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'create-rollback',
      domain: 'focusLog',
      recordId: 'focus-log-created-1',
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(focusCommands.deleteFocusSession).toHaveBeenCalledWith('focus-log-created-1');
  });

  // 能力#4：补记专注可关联任务/习惯（映射候选合同 selectedTaskId/selectedHabitId）。
  it('passes taskId and habitId through focusLog.create as candidate associations', async () => {
    const { executor, aiAssistantCommands } = createHarness();

    await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'focusLog.create',
        title: '补记专注',
        summary: '补记专注 14:00-15:00',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
          startTime: '14:00',
          endTime: '15:00',
          tag: '写周报',
          taskId: 'task-export-1',
          habitId: 'habit-1',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmFocusCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        startTime: '14:00',
        endTime: '15:00',
        selectedTaskId: 'task-export-1',
        selectedHabitId: 'habit-1',
      }),
      expect.anything(),
    );
  });

  it('omits focus candidate associations when taskId/habitId are absent', async () => {
    const { executor, aiAssistantCommands } = createHarness();

    await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'focusLog.create',
        title: '补记专注',
        summary: '补记专注 16:00-17:00',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
          startTime: '16:00',
          endTime: '17:00',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    const call = aiAssistantCommands.confirmFocusCandidate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(call).not.toHaveProperty('selectedTaskId');
    expect(call).not.toHaveProperty('selectedHabitId');
  });

  it('deletes a focus log via focusLog.delete and restores the snapshot on undo', async () => {
    const { executor, focusCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'focusLog.delete',
        title: '删除专注记录',
        summary: '删除专注记录',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(focusCommands.deleteFocusSession).toHaveBeenCalledWith('focus-log-1');
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'focusLog',
      record: {
        logs: [{ id: 'focus-log-1' }],
      },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(focusCommands.restoreFocusSessions).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'focus-log-1', deletedAt: null })],
    );
  });

  it('replaces a journal day via journal.replaceDay and restores the previous text on undo', async () => {
    const { executor, journals, journalCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'journal.replaceDay',
        title: '覆写今日总结',
        summary: '覆写今日总结',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
          content: '全新的一天记录',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(journalCommands.upsertJournalEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        lifeLog: '全新的一天记录',
      }),
    );
    expect(journals[AI_CHAT_FIXTURE_ACTIVE_DATE]?.lifeLog).toBe('全新的一天记录');
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'journal',
      record: { date: AI_CHAT_FIXTURE_ACTIVE_DATE, lifeLog: '旧记录' },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(journals[AI_CHAT_FIXTURE_ACTIVE_DATE]?.lifeLog).toBe('旧记录');
  });

  it('replaces the weekly review via weeklyReview.replace and restores it on undo', async () => {
    const { executor, weeklyReviews, weeklyReviewCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'weeklyReview.replace',
        title: '覆写周回顾',
        summary: '覆写周回顾',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          content: '全新周回顾',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(weeklyReviewCommands.saveWeeklyReview).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: WEEK_RANGE.start,
        endDate: WEEK_RANGE.end,
        content: '全新周回顾',
        nextWeekPlan: '旧计划',
      }),
      AI_CHAT_FIXTURE_NOW,
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'weeklyReview',
      record: { id: 'weekly-review-1', content: '旧周回顾' },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(weeklyReviews[0]?.content).toBe('旧周回顾');
  });

  it('soft-deletes the weekly review via weeklyReview.softDelete and restores it on undo', async () => {
    const { executor, weeklyReviewCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'weeklyReview.softDelete',
        title: '删除周回顾',
        summary: '删除周回顾',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {},
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(weeklyReviewCommands.softDeleteWeeklyReview).toHaveBeenCalledWith(
      'weekly-review-1',
      AI_CHAT_FIXTURE_NOW,
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'weeklyReview',
      record: { id: 'weekly-review-1' },
    });
  });

  it('creates a countdown via countdown.upsert and removes it on undo', async () => {
    const { executor, countdownCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'countdown.upsert',
        title: '新建倒计时',
        summary: '新建倒计时「考研」',
        arguments: {
          title: '考研',
          targetDate: '2026-12-20',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(countdownCommands.saveCountdown).toHaveBeenCalledWith(
      expect.objectContaining({ title: '考研', targetDate: '2026-12-20' }),
      AI_CHAT_FIXTURE_NOW,
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'create-rollback',
      domain: 'countdown',
      recordId: 'countdown-created-1',
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(countdownCommands.deleteCountdown).toHaveBeenCalledWith('countdown-created-1');
  });

  it('creates a semester via semester.upsert and rolls back with the previous current semester', async () => {
    const { executor, calendarCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'semester.upsert',
        title: '设置学期',
        summary: '设置学期',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          name: '2026春季学期',
          startDate: '2026-02-23',
          totalWeeks: 18,
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(calendarCommands.saveSemesterConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '2026春季学期',
        startDate: '2026-02-23',
        totalWeeks: 18,
        isCurrent: true,
      }),
      AI_CHAT_FIXTURE_NOW,
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'create-rollback',
      domain: 'semester',
      recordId: 'semester-created-1',
      context: {
        previousCurrent: { id: 'semester-current' },
      },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(calendarCommands.softDeleteSemester).toHaveBeenCalledWith(
      'semester-created-1',
      '2026-05-24T10:00:00.000Z',
    );
    expect(calendarCommands.saveSemesterConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'semester-current', isCurrent: true }),
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('creates a course via course.upsert and soft-deletes it on undo', async () => {
    const { executor, calendarCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'course.upsert',
        title: '新建课程',
        summary: '新建课程「高等数学」',
        arguments: {
          name: '高等数学',
          schedule: [
            { dayOfWeek: 1, startTime: '08:00', endTime: '09:40' },
          ],
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(calendarCommands.saveCourse).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '高等数学',
        semesterId: 'semester-current',
      }),
      AI_CHAT_FIXTURE_NOW,
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'create-rollback',
      domain: 'course',
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(calendarCommands.softDeleteCourse).toHaveBeenCalled();
  });

  // 能力#2：节次教室与单双周/周区间经工具写库；缺省字段保持 all/1/totalWeeks 默认。
  it('writes per-slot location and week-range fields on course.upsert with safe defaults', async () => {
    const { executor, calendarCommands } = createHarness();

    await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'course.upsert',
        title: '新建课程',
        summary: '新建课程「大学英语」',
        arguments: {
          name: '大学英语',
          schedule: [
            { dayOfWeek: 2, startTime: '10:00', endTime: '11:40', location: '外语楼 302', weekType: 'even', startWeek: 3, endWeek: 12 },
            { dayOfWeek: 4, startTime: '14:00', endTime: '15:40' },
          ],
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    const saveCall = calendarCommands.saveCourse.mock.calls[0]?.[0] as {
      schedule: CourseSchedule[];
    } | undefined;
    expect(saveCall?.schedule).toHaveLength(2);
    expect(saveCall?.schedule[0]).toMatchObject({
      location: '外语楼 302',
      weekType: 'even',
      startWeek: 3,
      endWeek: 12,
    });
    expect(saveCall?.schedule[1]).toMatchObject({
      weekType: 'all',
      startWeek: 1,
      endWeek: 18,
    });
  });

  it('logs progress via progress.log and reverts task and record on undo', async () => {
    const { executor, progressCommands, taskCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'progress.log',
        title: '记录项目进度',
        summary: '记录进度',
        arguments: {
          taskId: 'task-export-1',
          value: 2,
          mode: 'delta',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(progressCommands.applyTaskProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: 'task-export-1',
        value: 2,
        mode: 'delta',
        source: 'manual',
      }),
      AI_CHAT_FIXTURE_NOW,
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'progress',
      record: {
        recordId: 'progress-record-created-1',
      },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(progressCommands.softDeleteProgressRecord).toHaveBeenCalledWith(
      'progress-record-created-1',
      '2026-05-24T10:00:00.000Z',
    );
    expect(taskCommands.saveTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'task-export-1' }),
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('deletes a countdown via countdown.softDelete and restores it on undo', async () => {
    const { executor, countdowns, countdownCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'countdown.softDelete',
        title: '删除倒计时',
        summary: '删除倒计时',
        arguments: {
          countdownId: 'countdown-1',
        },
        riskLevel: 'high',
        executionMode: 'confirm',
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(countdownCommands.deleteCountdown).toHaveBeenCalledWith('countdown-1');
    expect(countdowns).toHaveLength(0);
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'countdown',
      record: { id: 'countdown-1', title: '期末考试' },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(countdownCommands.saveCountdown).toHaveBeenCalled();
  });

  it('records a course exception via course.setException and removes it on undo', async () => {
    const { executor, courseExceptions, aiAssistantCommands, calendarCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'course.setException',
        title: '单次停课',
        summary: '停课',
        arguments: {
          courseId: 'course-1',
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
          action: 'cancel',
          note: '教师出差',
        },
        riskLevel: 'medium',
        executionMode: 'confirm',
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmCourseException).toHaveBeenCalledWith(
      expect.objectContaining({
        courseId: 'course-1',
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        type: 'cancel',
        note: '教师出差',
      }),
      AI_CHAT_FIXTURE_NOW,
    );
    expect(courseExceptions).toHaveLength(1);
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'create-rollback',
      domain: 'courseException',
      recordId: 'course-exception-created-1',
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(calendarCommands.softDeleteCourseException).toHaveBeenCalledWith(
      'course-exception-created-1',
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('writes recurring fields on task.create and rolls back with the created task', async () => {
    const { executor, taskCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.create',
        title: '新建任务',
        summary: '新建任务',
        arguments: {
          title: '每周组会',
          dateMode: 'recurring',
          recurringRule: { frequency: 'weekly', interval: 1, byDay: [1] },
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(taskCommands.saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '每周组会',
        dateMode: 'recurring',
        recurringRule: { frequency: 'weekly', interval: 1, byDay: [1] },
      }),
      AI_CHAT_FIXTURE_NOW,
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'create-rollback',
      domain: 'task',
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(taskCommands.softDeleteTask).toHaveBeenCalledWith(
      'task-created-1',
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('updates recurring fields through task.updateFields and restores them on undo', async () => {
    const { executor, tasks, taskCommands } = createHarness();
    tasks[0] = { ...tasks[0], dateMode: 'single', recurringRule: undefined };

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.updateFields',
        title: '调整任务',
        summary: '调整任务',
        arguments: {
          taskId: 'task-export-1',
          changes: {
            dateMode: 'recurring',
            recurringRule: { frequency: 'daily', interval: 1 },
          },
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(taskCommands.saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'task-export-1',
        dateMode: 'recurring',
        recurringRule: { frequency: 'daily', interval: 1 },
      }),
      AI_CHAT_FIXTURE_NOW,
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'task.updateFields',
      taskId: 'task-export-1',
      previousRecurringFields: {
        dateMode: 'single',
      },
    });
    const previousRecurring = (result.execution.undoPayload as {
      previousRecurringFields?: { recurringRule?: unknown };
    }).previousRecurringFields;
    expect('recurringRule' in (previousRecurring ?? {})).toBe(true);

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    const restored = tasks.find((task) => task.id === 'task-export-1');
    expect(restored?.dateMode).toBe('single');
    expect(restored?.recurringRule).toBeUndefined();
  });

  it('rejects unknown and blocked proposals', async () => {
    const { executor, taskCommands } = createHarness();

    await expect(executor.executeAIActionProposal({
      proposal: createProposal({ toolName: 'unknown.tool' }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    })).rejects.toThrow('Unsupported AI action tool');

    await expect(executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'blocked.delete',
        riskLevel: 'blocked',
        executionMode: 'blocked',
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    })).rejects.toThrow('Blocked AI action cannot be executed');

    expect(taskCommands.updateTaskFields).not.toHaveBeenCalled();
  });
});

describe('高危速修 2026-10-28：课表缺省保留（H4）与执行前复验（M7）', () => {
  it('course.upsert 未提供 schedule 时保留既有课表（只改教师不丢上课时间）', async () => {
    const { executor, calendarRepo, calendarCommands } = createHarness();
    const existingSchedule: CourseSchedule[] = [{
      id: 'slot-1',
      dayOfWeek: 2,
      startTime: '10:00',
      endTime: '11:40',
      location: '教一 101',
      weekType: 'all',
      startWeek: 1,
      endWeek: 18,
    }];
    calendarRepo.readCourses.mockResolvedValue([{
      id: 'course-1',
      name: '高等数学',
      teacher: '旧教师',
      color: '#10B981',
      schedule: existingSchedule,
      semesterId: 'semester-current',
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    }]);

    await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'course.upsert',
        title: '更新课程',
        summary: '只改教师',
        arguments: { courseId: 'course-1', name: '高等数学', teacher: '新教师' },
        executionMode: 'confirm',
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(calendarCommands.saveCourse).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'course-1',
        name: '高等数学',
        teacher: '新教师',
        schedule: existingSchedule,
      }),
      AI_CHAT_FIXTURE_NOW,
    );
  });

  it('course.upsert 显式提供 schedule 时按整组替换执行（风险层已升确认）', async () => {
    const { executor, calendarCommands } = createHarness();

    await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'course.upsert',
        title: '更新课程',
        summary: '改时间',
        arguments: {
          name: '高等数学',
          schedule: [{ dayOfWeek: 3, startTime: '14:00', endTime: '15:40' }],
        },
        executionMode: 'confirm',
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    const saveCall = calendarCommands.saveCourse.mock.calls[0]?.[0] as {
      schedule: CourseSchedule[];
    } | undefined;
    expect(saveCall?.schedule).toHaveLength(1);
    expect(saveCall?.schedule[0]).toMatchObject({
      dayOfWeek: 3,
      startTime: '14:00',
      endTime: '15:40',
    });
  });

  it('旧提案参数未过当前校验时执行前复验拦截（M7：不按构建时刻的旧裁决执行）', async () => {
    const { executor, calendarCommands } = createHarness();

    await expect(executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'course.upsert',
        title: '更新课程',
        summary: '残缺槽位',
        // 槽位缺时间字段：按 2026-10-28 之前的校验规则放行，当前规则拦截。
        arguments: { name: '高等数学', schedule: [{ dayOfWeek: 1 }] },
        executionMode: 'confirm',
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user',
      nowIso: AI_CHAT_FIXTURE_NOW,
    })).rejects.toThrow('执行前复验未通过');

    expect(calendarCommands.saveCourse).not.toHaveBeenCalled();
  });

  it('isAIActionToolUndoable 以真实撤销能力为信号（M7）', async () => {
    const { isAIActionToolUndoable } = await import('./aiActionExecutor');
    expect(isAIActionToolUndoable('task.create')).toBe(true);
    expect(isAIActionToolUndoable('course.upsert')).toBe(true);
    expect(isAIActionToolUndoable('blocked.delete')).toBe(false);
    expect(isAIActionToolUndoable('nonexistent.tool')).toBe(false);
  });
});
