import { describe, expect, it, vi } from 'vitest';
import { createAIAssistantCommands } from './aiAssistant';
import type { WeeklyReview } from '../types';

describe('ai assistant commands', () => {
  it('creates a task candidate through the existing task command boundary', async () => {
    const saveTask = vi.fn(async (task) => ({
      task,
      tasks: [task],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      taskCommands: {
        saveTask,
        saveTasks: vi.fn(),
        updateTaskFields: vi.fn(),
        setTaskCompleted: vi.fn(),
        completeTask: vi.fn(),
        uncompleteTask: vi.fn(),
        softDeleteTask: vi.fn(),
        setTaskPlanDate: vi.fn(),
        restoreDeletedTask: vi.fn(),
        permanentlyDeleteTask: vi.fn(),
        clearDeletedTasks: vi.fn(),
      },
      createId: () => 'ai-task-1',
    });

    await commands.confirmTaskCandidate(
      {
        title: '联系导师',
        scene: 'study',
        isDailyPlan: true,
        estimatedMinutes: 30,
      },
      {
        defaultPlanDate: '2026-04-18',
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ai-task-1',
        title: '联系导师',
        scene: 'study',
        isDailyPlan: true,
        planDate: '2026-04-18',
        estimatedTime: 30,
      }),
      '2026-04-17T10:00:00.000Z',
    );
  });

  it('maps habit-style AI task scenes onto the supported task scene set', async () => {
    const saveTask = vi.fn(async (task) => ({
      task,
      tasks: [task],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      taskCommands: {
        saveTask,
        saveTasks: vi.fn(),
        updateTaskFields: vi.fn(),
        setTaskCompleted: vi.fn(),
        completeTask: vi.fn(),
        uncompleteTask: vi.fn(),
        softDeleteTask: vi.fn(),
        setTaskPlanDate: vi.fn(),
        restoreDeletedTask: vi.fn(),
        permanentlyDeleteTask: vi.fn(),
        clearDeletedTasks: vi.fn(),
      },
      createId: () => 'ai-task-habit-1',
    });

    await commands.confirmTaskCandidate(
      {
        title: '睡前复盘',
        scene: 'habit',
        isDailyPlan: false,
      },
      {
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ai-task-habit-1',
        title: '睡前复盘',
        scene: 'self_growth',
      }),
      '2026-04-17T10:00:00.000Z',
    );
  });

  it('defaults academic task candidates onto the study scene when the AI omits scene', async () => {
    const saveTask = vi.fn(async (task) => ({
      task,
      tasks: [task],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      taskCommands: {
        saveTask,
        saveTasks: vi.fn(),
        updateTaskFields: vi.fn(),
        setTaskCompleted: vi.fn(),
        completeTask: vi.fn(),
        uncompleteTask: vi.fn(),
        softDeleteTask: vi.fn(),
        setTaskPlanDate: vi.fn(),
        restoreDeletedTask: vi.fn(),
        permanentlyDeleteTask: vi.fn(),
        clearDeletedTasks: vi.fn(),
      },
      createId: () => 'ai-task-study-default-1',
    });

    await commands.confirmTaskCandidate(
      {
        title: '复习高等数学第 3 章',
        description: '顺手补一个周五测验前的提醒任务',
        isDailyPlan: false,
      },
      {
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ai-task-study-default-1',
        title: '复习高等数学第 3 章',
        scene: 'study',
      }),
      '2026-04-17T10:00:00.000Z',
    );
  });

  it('updates an existing task candidate through the existing task command boundary', async () => {
    const existingTask = {
      id: 'task-existing-1',
      title: '找导师',
      description: '原始说明',
      status: 'todo' as const,
      scene: 'study' as const,
      planDate: '2026-04-18',
      isDailyPlan: false,
      estimatedTime: 30,
      timeSpent: 0,
      createdAt: '2026-04-16T08:00:00.000Z',
      updatedAt: '2026-04-16T08:00:00.000Z',
    };
    const updateTaskFields = vi.fn(async (_taskId, patch) => ({
      changed: true,
      task: {
        ...existingTask,
        description: patch.description,
        planDate: patch.planDate,
        startDate: patch.planDate,
        estimatedTime: patch.estimatedTime,
        updatedAt: '2026-04-18T09:00:00.000Z',
      },
      tasks: [],
    }));
    const commands = createAIAssistantCommands({
      taskCommands: {
        saveTask: vi.fn(),
        saveTasks: vi.fn(),
        updateTaskFields,
        setTaskCompleted: vi.fn(),
        completeTask: vi.fn(),
        uncompleteTask: vi.fn(),
        softDeleteTask: vi.fn(),
        setTaskPlanDate: vi.fn(),
        restoreDeletedTask: vi.fn(),
        permanentlyDeleteTask: vi.fn(),
        clearDeletedTasks: vi.fn(),
      },
    });

    await commands.confirmTaskUpdateCandidate(
      {
        targetHint: '找导师',
        description: '改到周三下午并补充要问的问题',
        planDate: '2026-04-20',
        estimatedMinutes: 45,
      },
      {
        taskId: 'task-existing-1',
        nowIso: '2026-04-18T09:00:00.000Z',
      },
    );

    expect(updateTaskFields).toHaveBeenCalledWith(
      'task-existing-1',
      expect.objectContaining({
        description: '改到周三下午并补充要问的问题',
        planDate: '2026-04-20',
        estimatedTime: 45,
      }),
      '2026-04-18T09:00:00.000Z',
    );
  });

  it('appends daily summary text without losing the existing tomorrow plan', async () => {
    const upsertJournalEntry = vi.fn(async (payload) => ({
      success: true,
      journal: {
        date: payload.date,
        lifeLog: payload.lifeLog,
        tomorrowPlan: payload.tomorrowPlan,
      },
    }));
    const commands = createAIAssistantCommands({
      journalRepo: {
        readAll: async () => ({
          '2026-04-17': {
            date: '2026-04-17',
            lifeLog: '上午推进同步。',
            tomorrowPlan: '晚上写周回顾',
          },
        }),
        upsertEntry: upsertJournalEntry,
      },
      journalCommands: {
        upsertJournalEntry,
      },
    });

    await commands.appendDailySummaryDraft({
      date: '2026-04-17',
      appendText: '下午开始搭 AI 助手页面。',
    });

    expect(upsertJournalEntry).toHaveBeenCalledWith({
      date: '2026-04-17',
      lifeLog: '上午推进同步。\n\n下午开始搭 AI 助手页面。',
      tomorrowPlan: '晚上写周回顾',
      showInLibrary: undefined,
    });
  });

  it('appends tomorrow plan text without losing the existing daily summary', async () => {
    const upsertJournalEntry = vi.fn(async (payload) => ({
      success: true,
      journal: {
        date: payload.date,
        lifeLog: payload.lifeLog,
        tomorrowPlan: payload.tomorrowPlan,
      },
    }));
    const commands = createAIAssistantCommands({
      journalRepo: {
        readAll: async () => ({
          '2026-04-17': {
            date: '2026-04-17',
            lifeLog: '今天推进 AI 助手。',
            tomorrowPlan: '先补同步回归',
          },
        }),
        upsertEntry: upsertJournalEntry,
      },
      journalCommands: {
        upsertJournalEntry,
      },
    });

    await commands.appendTomorrowPlanDraft({
      date: '2026-04-17',
      appendText: '联系导师确认周会时间',
    });

    expect(upsertJournalEntry).toHaveBeenCalledWith({
      date: '2026-04-17',
      lifeLog: '今天推进 AI 助手。',
      tomorrowPlan: '先补同步回归\n\n联系导师确认周会时间',
      showInLibrary: undefined,
    });
  });

  it('appends the weekly review draft into the same active weekly record', async () => {
    const existingReview: WeeklyReview = {
      id: 'review-1',
      startDate: '2026-04-13',
      endDate: '2026-04-19',
      content: '这周推进比较快。',
      nextWeekPlan: '补同步验证',
      createdAt: '2026-04-17T08:00:00.000Z',
      updatedAt: '2026-04-17T08:00:00.000Z',
      deletedAt: null,
    };
    const saveWeeklyReview = vi.fn(async (input) => ({
      review: {
        ...existingReview,
        ...input,
      },
      reviews: [],
      created: false,
    }));
    const commands = createAIAssistantCommands({
      weeklyReviewRepo: {
        readAll: async () => [existingReview],
        writeAll: async (reviews) => reviews,
      },
      weeklyReviewCommands: {
        saveWeeklyReview,
        softDeleteWeeklyReview: vi.fn(),
      },
    });

    await commands.confirmWeeklyReviewDraft({
      startDate: '2026-04-13',
      endDate: '2026-04-19',
      draft: {
        contentAppend: 'AI 助手已经开始成形。',
        nextWeekPlanAppend: '把确认写入做完。',
      },
    }, '2026-04-17T12:00:00.000Z');

    expect(saveWeeklyReview).toHaveBeenCalledWith({
      id: 'review-1',
      startDate: '2026-04-13',
      endDate: '2026-04-19',
      content: '这周推进比较快。\n\nAI 助手已经开始成形。',
      nextWeekPlan: '补同步验证\n\n把确认写入做完。',
    }, '2026-04-17T12:00:00.000Z');
  });

  it('confirms a sleep candidate through the existing wellness command boundary', async () => {
    const saveSleepRecord = vi.fn(async (record) => ({
      record,
      records: [record],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      wellnessCommands: {
        saveSleepRecord,
        softDeleteSleepRecord: vi.fn(),
        saveDietRecord: vi.fn(),
        softDeleteDietRecord: vi.fn(),
        addWaterIntake: vi.fn(),
        setWaterGoal: vi.fn(),
        softDeleteWaterIntake: vi.fn(),
      },
      createId: () => 'sleep-ai-1',
    });

    await commands.confirmSleepCandidate(
      {
        date: '2026-04-17',
        bedtime: '23:30',
        wakeTime: '07:15',
        note: '睡前喝了咖啡',
      },
      {
        defaultDate: '2026-04-17',
        nowIso: '2026-04-17T12:00:00.000Z',
      },
    );

    expect(saveSleepRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'sleep-ai-1',
        date: '2026-04-17',
        bedTime: '23:30',
        wakeTime: '07:15',
        duration: 465,
        quality: 3,
        memo: '睡前喝了咖啡',
      }),
      '2026-04-17T12:00:00.000Z',
    );
  });

  it('confirms a diet candidate with fallback meal defaults through wellness commands', async () => {
    const saveDietRecord = vi.fn(async (record) => ({
      record,
      records: [record],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      wellnessCommands: {
        saveSleepRecord: vi.fn(),
        softDeleteSleepRecord: vi.fn(),
        saveDietRecord,
        softDeleteDietRecord: vi.fn(),
        addWaterIntake: vi.fn(),
        setWaterGoal: vi.fn(),
        softDeleteWaterIntake: vi.fn(),
      },
      createId: () => 'diet-ai-1',
    });

    await commands.confirmDietCandidate(
      {
        date: '2026-04-17',
        mealType: 'lunch',
        itemsText: '鸡蛋面',
      },
      {
        defaultDate: '2026-04-17',
        nowIso: '2026-04-17T12:00:00.000Z',
      },
    );

    expect(saveDietRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'diet-ai-1',
        date: '2026-04-17',
        type: 'lunch',
        time: '12:00',
        name: '鸡蛋面',
        tags: [],
      }),
      '2026-04-17T12:00:00.000Z',
    );
  });

  it('shifts the fallback meal time forward to avoid overwriting an existing active diet record', async () => {
    const saveDietRecord = vi.fn(async (record) => ({
      record,
      records: [record],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [
          {
            id: 'existing-lunch',
            date: '2026-04-17',
            time: '12:00',
            type: 'lunch',
            name: 'existing lunch',
            tags: [],
            createdAt: '2026-04-17T11:30:00.000Z',
            updatedAt: '2026-04-17T11:30:00.000Z',
            deletedAt: null,
          },
        ],
        writeDietRecords: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
      wellnessCommands: {
        saveSleepRecord: vi.fn(),
        softDeleteSleepRecord: vi.fn(),
        saveDietRecord,
        softDeleteDietRecord: vi.fn(),
        addWaterIntake: vi.fn(),
        setWaterGoal: vi.fn(),
        softDeleteWaterIntake: vi.fn(),
      },
      createId: () => 'diet-ai-2',
    });

    await commands.confirmDietCandidate(
      {
        date: '2026-04-17',
        mealType: 'lunch',
        itemsText: 'new lunch',
      },
      {
        defaultDate: '2026-04-17',
        nowIso: '2026-04-17T12:00:00.000Z',
      },
    );

    expect(saveDietRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'diet-ai-2',
        date: '2026-04-17',
        type: 'lunch',
        time: '12:01',
        name: 'new lunch',
      }),
      '2026-04-17T12:00:00.000Z',
    );
  });

  it('shifts an explicit AI diet time forward when that slot is already occupied', async () => {
    const saveDietRecord = vi.fn(async (record) => ({
      record,
      records: [record],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [
          {
            id: 'existing-dinner',
            date: '2026-04-17',
            time: '18:00',
            type: 'dinner',
            name: 'existing dinner',
            tags: [],
            createdAt: '2026-04-17T17:00:00.000Z',
            updatedAt: '2026-04-17T17:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'existing-dinner-2',
            date: '2026-04-17',
            time: '18:01',
            type: 'dinner',
            name: 'existing dinner 2',
            tags: [],
            createdAt: '2026-04-17T17:01:00.000Z',
            updatedAt: '2026-04-17T17:01:00.000Z',
            deletedAt: null,
          },
        ],
        writeDietRecords: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
      wellnessCommands: {
        saveSleepRecord: vi.fn(),
        softDeleteSleepRecord: vi.fn(),
        saveDietRecord,
        softDeleteDietRecord: vi.fn(),
        addWaterIntake: vi.fn(),
        setWaterGoal: vi.fn(),
        softDeleteWaterIntake: vi.fn(),
      },
      createId: () => 'diet-ai-3',
    });

    await commands.confirmDietCandidate(
      {
        date: '2026-04-17',
        time: '18:00',
        mealType: 'dinner',
        itemsText: 'new dinner',
      },
      {
        defaultDate: '2026-04-17',
        nowIso: '2026-04-17T18:00:00.000Z',
      },
    );

    expect(saveDietRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'diet-ai-3',
        date: '2026-04-17',
        type: 'dinner',
        time: '18:02',
        name: 'new dinner',
      }),
      '2026-04-17T18:00:00.000Z',
    );
  });

  it('confirms a water candidate through the existing water goal and intake commands', async () => {
    const setWaterGoal = vi.fn(async () => ({
      record: {
        id: 'water:2026-04-17',
        date: '2026-04-17',
        amount: 0,
        goal: 2200,
        goalUpdatedAt: '2026-04-17T12:00:00.000Z',
        intakes: [],
        createdAt: '2026-04-17T12:00:00.000Z',
        updatedAt: '2026-04-17T12:00:00.000Z',
        deletedAt: null,
      },
      records: [],
    }));
    const addWaterIntake = vi.fn(async (input) => ({
      intake: {
        intakeId: input.intakeId ?? 'intake-ai',
        amount: input.amount,
        time: input.time ?? '14:00',
        createdAt: '2026-04-17T12:00:00.000Z',
        updatedAt: '2026-04-17T12:00:00.000Z',
        deletedAt: null,
      },
      record: {
        id: 'water:2026-04-17',
        date: '2026-04-17',
        amount: input.amount,
        goal: 2200,
        goalUpdatedAt: '2026-04-17T12:00:00.000Z',
        intakes: [],
        createdAt: '2026-04-17T12:00:00.000Z',
        updatedAt: '2026-04-17T12:00:00.000Z',
        deletedAt: null,
      },
      records: [],
    }));
    const commands = createAIAssistantCommands({
      wellnessCommands: {
        saveSleepRecord: vi.fn(),
        softDeleteSleepRecord: vi.fn(),
        saveDietRecord: vi.fn(),
        softDeleteDietRecord: vi.fn(),
        addWaterIntake,
        setWaterGoal,
        softDeleteWaterIntake: vi.fn(),
      },
    });

    await commands.confirmWaterCandidate(
      {
        date: '2026-04-17',
        goal: 2200,
        intakes: [
          {
            amount: 300,
            time: '14:00',
          },
          {
            amount: 500,
          },
        ],
      },
      {
        defaultDate: '2026-04-17',
        defaultGoal: 2000,
        nowIso: '2026-04-17T12:00:00.000Z',
      },
    );

    expect(setWaterGoal).toHaveBeenCalledWith(
      {
        date: '2026-04-17',
        goal: 2200,
      },
      {
        defaultGoal: 2000,
        nowIso: '2026-04-17T12:00:00.000Z',
      },
    );
    expect(addWaterIntake).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        date: '2026-04-17',
        amount: 300,
        time: '14:00',
      }),
      expect.objectContaining({
        defaultGoal: 2200,
        nowIso: '2026-04-17T12:00:00.000Z',
      }),
    );
    expect(addWaterIntake).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        date: '2026-04-17',
        amount: 500,
        time: '12:00',
      }),
      expect.objectContaining({
        defaultGoal: 2200,
        nowIso: '2026-04-17T12:00:00.000Z',
      }),
    );
  });

  it('rejects a sleep candidate when the bedtime or wake time is not an explicit clock value', async () => {
    const commands = createAIAssistantCommands({
      wellnessCommands: {
        saveSleepRecord: vi.fn(),
        softDeleteSleepRecord: vi.fn(),
        saveDietRecord: vi.fn(),
        softDeleteDietRecord: vi.fn(),
        addWaterIntake: vi.fn(),
        setWaterGoal: vi.fn(),
        softDeleteWaterIntake: vi.fn(),
      },
    });

    await expect(
      commands.confirmSleepCandidate(
        {
          bedtime: '凌晨一点左右',
          wakeTime: '自然醒',
        },
        {
          defaultDate: '2026-04-17',
        },
      ),
    ).rejects.toThrow('睡眠候选缺少明确的入睡/起床时间');
  });

  it('rejects a sleep candidate when the clock-looking values are outside the valid time range', async () => {
    const commands = createAIAssistantCommands({
      wellnessCommands: {
        saveSleepRecord: vi.fn(),
        softDeleteSleepRecord: vi.fn(),
        saveDietRecord: vi.fn(),
        softDeleteDietRecord: vi.fn(),
        addWaterIntake: vi.fn(),
        setWaterGoal: vi.fn(),
        softDeleteWaterIntake: vi.fn(),
      },
    });

    await expect(
      commands.confirmSleepCandidate(
        {
          bedtime: '24:99',
          wakeTime: '08:00',
        },
        {
          defaultDate: '2026-04-17',
        },
      ),
    ).rejects.toThrow('睡眠候选缺少明确的入睡/起床时间');
  });

  it('ignores non-positive water values instead of writing meaningless water records', async () => {
    const setWaterGoal = vi.fn();
    const addWaterIntake = vi.fn(async (input) => ({
      intake: {
        intakeId: input.intakeId ?? 'intake-ai',
        amount: input.amount,
        time: input.time ?? '14:00',
        createdAt: '2026-04-17T12:00:00.000Z',
        updatedAt: '2026-04-17T12:00:00.000Z',
        deletedAt: null,
      },
      record: {
        id: 'water:2026-04-17',
        date: '2026-04-17',
        amount: input.amount,
        goal: 2000,
        goalUpdatedAt: '2026-04-17T12:00:00.000Z',
        intakes: [],
        createdAt: '2026-04-17T12:00:00.000Z',
        updatedAt: '2026-04-17T12:00:00.000Z',
        deletedAt: null,
      },
      records: [],
    }));
    const commands = createAIAssistantCommands({
      wellnessCommands: {
        saveSleepRecord: vi.fn(),
        softDeleteSleepRecord: vi.fn(),
        saveDietRecord: vi.fn(),
        softDeleteDietRecord: vi.fn(),
        addWaterIntake,
        setWaterGoal,
        softDeleteWaterIntake: vi.fn(),
      },
    });

    const result = await commands.confirmWaterCandidate(
      {
        goal: 0,
        intakes: [
          { amount: 0, time: '09:00' },
          { amount: -200, time: '10:00' },
          { amount: 300, time: '14:00' },
        ],
      },
      {
        defaultDate: '2026-04-17',
        defaultGoal: 2000,
        nowIso: '2026-04-17T12:00:00.000Z',
      },
    );

    expect(setWaterGoal).not.toHaveBeenCalled();
    expect(addWaterIntake).toHaveBeenCalledTimes(1);
    expect(addWaterIntake).toHaveBeenCalledWith(
      expect.objectContaining({
        date: '2026-04-17',
        amount: 300,
        time: '14:00',
      }),
      expect.objectContaining({
        defaultGoal: 2000,
        nowIso: '2026-04-17T12:00:00.000Z',
      }),
    );
    expect(result).toMatchObject({
      appliedGoal: false,
      intakeCount: 1,
    });
  });

});
