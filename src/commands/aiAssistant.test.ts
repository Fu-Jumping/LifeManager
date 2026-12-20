import { describe, expect, it, vi } from 'vitest';
import { createAIAssistantCommands } from './aiAssistant';
import type { DBData, WeeklyReview } from '../types';

describe('ai assistant commands', () => {
  // 2026-11-10 S6 去重守卫：同名未归档拒绝创建（saveHabit 不得调用）；
  // 归档与软删的同名不算重复；确认与动作提案两条路径汇聚于此单点。
  const createHabitCommandsStub = () => ({
    saveHabit: vi.fn(async (habit) => ({ habit, habits: [habit] })),
    upsertHabitRecord: vi.fn(),
    archiveHabit: vi.fn(),
  });

  it('confirmHabitCandidate rejects a duplicate active habit without writing (S6)', async () => {
    const habitCommands = createHabitCommandsStub();
    const commands = createAIAssistantCommands({
      habitCommands,
      readSnapshot: vi.fn(async () => ({
        habits: [
          {
            id: 'h3', title: '背单词', type: 'count', goal: 50, unit: '个',
            frequency: { type: 'daily' }, timeOfDay: 'any', icon: 'Book', color: '#3b82f6',
            archived: false, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', deletedAt: null,
          },
        ],
      })),
      createId: () => 'habit-dup-1',
    });

    await expect(commands.confirmHabitCandidate(
      {
        title: ' 背单词 ', type: 'count', goal: 20, unit: '个',
        frequency: { type: 'weekly', days: [1, 2, 3, 4, 5] }, timeOfDay: 'morning',
      },
      { defaultDate: '2026-10-12', nowIso: '2026-10-12T08:00:00.000Z' },
    )).rejects.toThrow('已存在同名习惯「背单词」');

    expect(habitCommands.saveHabit).not.toHaveBeenCalled();
  });

  it('confirmHabitCandidate allows recreating a habit whose namesake is archived (S6)', async () => {
    const habitCommands = createHabitCommandsStub();
    const commands = createAIAssistantCommands({
      habitCommands,
      readSnapshot: vi.fn(async () => ({
        habits: [
          {
            id: 'h-old', title: '背单词', type: 'count', goal: 50, unit: '个',
            frequency: { type: 'daily' }, timeOfDay: 'any', icon: 'Book', color: '#3b82f6',
            archived: true, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', deletedAt: null,
          },
        ],
      })),
      createId: () => 'habit-arch-1',
    });

    await expect(commands.confirmHabitCandidate(
      {
        title: '背单词', type: 'count', goal: 20, unit: '个',
        frequency: { type: 'daily' }, timeOfDay: 'morning',
      },
      { defaultDate: '2026-10-12', nowIso: '2026-10-12T08:00:00.000Z' },
    )).resolves.toMatchObject({ habitResult: { habit: { id: 'habit-arch-1' } } });

    expect(habitCommands.saveHabit).toHaveBeenCalledTimes(1);
  });

  it('confirmHabitCandidate allows recreating a habit whose namesake was soft-deleted (S6)', async () => {
    const habitCommands = createHabitCommandsStub();
    const commands = createAIAssistantCommands({
      habitCommands,
      readSnapshot: vi.fn(async () => ({
        habits: [
          {
            id: 'h-del', title: '背单词', type: 'count', goal: 50, unit: '个',
            frequency: { type: 'daily' }, timeOfDay: 'any', icon: 'Book', color: '#3b82f6',
            archived: false, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z',
            deletedAt: '2026-10-01T00:00:00.000Z',
          },
        ],
      })),
      createId: () => 'habit-del-1',
    });

    await expect(commands.confirmHabitCandidate(
      {
        title: '背单词', type: 'count', goal: 20, unit: '个',
        frequency: { type: 'daily' }, timeOfDay: 'morning',
      },
      { defaultDate: '2026-10-12', nowIso: '2026-10-12T08:00:00.000Z' },
    )).resolves.toMatchObject({ habitResult: { habit: { id: 'habit-del-1' } } });
  });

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
        quadrant: 'q1',
        status: 'blocked',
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
        quadrant: 'q1',
        status: 'blocked',
        isDailyPlan: true,
        planDate: '2026-04-18',
        estimatedTime: 30,
      }),
      '2026-04-17T10:00:00.000Z',
    );
  });

  // 2026-11-10 G3 立项①：周期候选落库 dateMode/recurringRule/startDate。
  it('persists recurring candidates as dateMode recurring with the parsed rule', async () => {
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
      createId: () => 'ai-task-r1',
    });

    await commands.confirmTaskCandidate(
      {
        title: '给工位的多肉浇水',
        planDate: '2026-10-13',
        isDailyPlan: false,
        recurringPhrase: '每隔一天',
        recurring: { frequency: 'daily', interval: 2 },
      },
      {
        defaultPlanDate: '2026-10-12',
        nowIso: '2026-10-12T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '给工位的多肉浇水',
        dateMode: 'recurring',
        recurringRule: { frequency: 'daily', interval: 2 },
        startDate: '2026-10-13',
        planDate: '2026-10-13',
      }),
      '2026-10-12T10:00:00.000Z',
    );
  });

  it('keeps non-recurring candidates free of dateMode fields (回归)', async () => {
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
      createId: () => 'ai-task-s1',
    });

    await commands.confirmTaskCandidate(
      { title: '交作业', isDailyPlan: false },
      { defaultPlanDate: '2026-10-12', nowIso: '2026-10-12T10:00:00.000Z' },
    );

    const payload = saveTask.mock.calls[0][0];
    expect(payload.dateMode).toBeUndefined();
    expect(payload.recurringRule).toBeUndefined();
  });

  // 2026-11-11 R2：有限区间候选落库 dateMode:'range' + 起止日期，
  // planDate 锚定开始日，且不产生周期字段。
  it('persists finite date range candidates as dateMode range', async () => {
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
      createId: () => 'ai-task-range-1',
    });

    await commands.confirmTaskCandidate(
      {
        title: '去杭州出差',
        isDailyPlan: false,
        dateRangePhrase: '11月12日到15日',
        dateRange: { startDate: '2026-11-12', endDate: '2026-11-15', days: 4 },
      },
      {
        defaultPlanDate: '2026-11-11',
        nowIso: '2026-11-11T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '去杭州出差',
        dateMode: 'range',
        startDate: '2026-11-12',
        endDate: '2026-11-15',
        planDate: '2026-11-12',
      }),
      '2026-11-11T10:00:00.000Z',
    );
    const payload = saveTask.mock.calls[0][0];
    expect(payload.recurringRule).toBeUndefined();
  });

  it('drops an unusable range object and falls back to the single-day path (纵深防御)', async () => {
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
      createId: () => 'ai-task-range-2',
    });

    await commands.confirmTaskCandidate(
      {
        title: '去杭州出差',
        isDailyPlan: false,
        // 端点倒置：直调命令绕过 schema 归一化时也必须被拒绝。
        dateRange: { startDate: '2026-11-15', endDate: '2026-11-12', days: 4 },
      },
      { defaultPlanDate: '2026-11-11', nowIso: '2026-11-11T10:00:00.000Z' },
    );

    const payload = saveTask.mock.calls[0][0];
    expect(payload.dateMode).toBeUndefined();
    expect(payload.startDate).toBeUndefined();
    expect(payload.endDate).toBeUndefined();
    expect(payload.planDate).toBe('2026-11-11');
  });

  it('does not warn about an unparsed planDate when the range supplies the start day', async () => {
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
      createId: () => 'ai-task-range-3',
    });

    const result = await commands.confirmTaskCandidate(
      {
        title: '去杭州出差',
        isDailyPlan: false,
        // 模型把区间短语误写进 planDate 时，区间本身已给出确定起点，不应回退告警。
        planDate: '11月12日到15日',
        dateRange: { startDate: '2026-11-12', endDate: '2026-11-15', days: 4 },
      },
      { defaultPlanDate: '2026-11-11', nowIso: '2026-11-11T10:00:00.000Z' },
    );

    expect(result.planDateWarning).toBeUndefined();
    expect(saveTask.mock.calls[0][0].planDate).toBe('2026-11-12');
  });

  // 2026-11-10 G3 立项②：数量文本折入 name（不重复折叠）。
  it('folds quantityText into the diet record name once', async () => {
    const saveDietRecord = vi.fn(async (record) => ({ record }));
    const commands = createAIAssistantCommands({
      wellnessCommands: {
        saveDietRecord,
      },
      wellnessRepo: {
        readDietRecords: vi.fn(async () => []),
      },
      createId: () => 'diet-1',
    });

    await commands.confirmDietCandidate(
      {
        name: '米饭',
        quantityText: '两碗',
        mealType: 'lunch',
        date: '2026-10-12',
        time: '12:10',
      },
      {
        defaultDate: '2026-10-12',
        nowIso: '2026-10-12T12:00:00.000Z',
      },
    );
    expect(saveDietRecord).toHaveBeenCalledWith(
      expect.objectContaining({ name: '米饭（两碗）' }),
      '2026-10-12T12:00:00.000Z',
    );

    await commands.confirmDietCandidate(
      {
        name: '米饭（两碗）',
        quantityText: '两碗',
        mealType: 'lunch',
        date: '2026-10-12',
        time: '12:10',
      },
      {
        defaultDate: '2026-10-12',
        nowIso: '2026-10-12T12:05:00.000Z',
      },
    );
    expect(saveDietRecord).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: '米饭（两碗）' }),
      '2026-10-12T12:05:00.000Z',
    );
  });
  it('defaults non-daily task candidates onto the provided active plan date when the AI omits planDate', async () => {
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
      createId: () => 'ai-task-active-date-1',
    });

    await commands.confirmTaskCandidate(
      {
        title: '处理统计页导出问题',
        scene: 'study',
        isDailyPlan: false,
      },
      {
        defaultPlanDate: '2026-04-18',
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ai-task-active-date-1',
        title: '处理统计页导出问题',
        scene: 'study',
        status: 'todo',
        quadrant: 'q2',
        isDailyPlan: false,
        planDate: '2026-04-18',
      }),
      '2026-04-17T10:00:00.000Z',
    );
  });

  it('passes task timing and color fields through the existing task command boundary', async () => {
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
      createId: () => 'ai-task-styled-1',
    });

    await commands.confirmTaskCandidate(
      {
        title: '晨间处理导出回归',
        scene: 'study',
        isDailyPlan: false,
        startTime: '09:00',
        endTime: '09:45',
        color: '#1677ff',
      },
      {
        defaultPlanDate: '2026-04-18',
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ai-task-styled-1',
        title: '晨间处理导出回归',
        startTime: '09:00',
        endTime: '09:45',
        color: '#1677ff',
      }),
      '2026-04-17T10:00:00.000Z',
    );
  });

  // 能力#11：parse 链路归一化之后的纵深防御——非 ISO 模糊日期文本不得直接入库。
  it('rejects non-ISO fuzzy planDate text and falls back without writing it', async () => {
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
      createId: () => 'ai-task-fuzzy-date-1',
    });

    const fuzzyDates = ['这周末', '期末考试周之前', '下周'];
    for (const planDate of fuzzyDates) {
      saveTask.mockClear();
      const result = await commands.confirmTaskCandidate(
        {
          title: '整理实验数据',
          isDailyPlan: false,
          planDate,
        },
        {
          defaultPlanDate: '2026-04-18',
          nowIso: '2026-04-17T10:00:00.000Z',
        },
      );

      expect(saveTask).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '整理实验数据',
          planDate: '2026-04-18',
        }),
        '2026-04-17T10:00:00.000Z',
      );
      expect(result.planDateWarning).toContain('未能解析日期');
    }
  });

  it('keeps valid ISO planDate text intact without a warning', async () => {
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
      createId: () => 'ai-task-iso-date-1',
    });

    const result = await commands.confirmTaskCandidate(
      {
        title: '整理实验数据',
        isDailyPlan: false,
        planDate: '2026-04-20',
      },
      {
        defaultPlanDate: '2026-04-18',
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        planDate: '2026-04-20',
      }),
      '2026-04-17T10:00:00.000Z',
    );
    expect(result.planDateWarning).toBeUndefined();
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

  it('treats note-oriented academic tasks as study when the AI omits scene', async () => {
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
      createId: () => 'ai-task-study-notes-1',
    });

    await commands.confirmTaskCandidate(
      {
        title: '上午看完所有形式化方法笔记',
        description: '白天整理完所有数据库笔记',
        isDailyPlan: false,
      },
      {
        defaultPlanDate: '2026-04-18',
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ai-task-study-notes-1',
        title: '上午看完所有形式化方法笔记',
        scene: 'study',
      }),
      '2026-04-17T10:00:00.000Z',
    );
  });

  it.each([
    {
      title: '白天整理完所有数据库资料并上传网盘备份',
      description: '顺手把课程材料归档',
      expectedScene: 'study',
      id: 'ai-task-study-materials-1',
    },
    {
      title: '梳理埋点方案并跟进发布回归',
      description: '顺手排查线上告警',
      expectedScene: 'internship',
      id: 'ai-task-internship-release-1',
    },
  ] as const)('reuses shared scene inference for %s when the AI omits scene', async ({
    title,
    description,
    expectedScene,
    id,
  }) => {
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
      createId: () => id,
    });

    await commands.confirmTaskCandidate(
      {
        title,
        description,
        isDailyPlan: false,
      },
      {
        defaultPlanDate: '2026-04-18',
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id,
        title,
        scene: expectedScene,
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
      readSnapshot: async () => ({
        tasks: [existingTask],
      } as unknown as DBData),
    });

    await commands.confirmTaskUpdateCandidate(
      {
        targetHint: '找导师',
        description: '改到周三下午并补充要问的问题',
        planDate: '2026-04-20',
        estimatedMinutes: 45,
        quadrant: 'q2',
        status: 'in_review',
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
        quadrant: 'q2',
        status: 'in_review',
      }),
      '2026-04-18T09:00:00.000Z',
    );
  });

  it('passes task timing and color updates through the existing task update boundary', async () => {
    const updateTaskFields = vi.fn(async (_taskId, patch) => ({
      changed: true,
      task: {
        id: 'task-existing-2',
        title: '改下午任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-04-16T08:00:00.000Z',
        updatedAt: '2026-04-18T09:00:00.000Z',
        ...patch,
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
        targetHint: '改下午任务',
        selectedTaskId: 'task-existing-2',
        startTime: '15:00',
        endTime: '15:30',
        color: '#52c41a',
      },
      {
        taskId: 'task-existing-2',
        nowIso: '2026-04-18T09:00:00.000Z',
      },
    );

    expect(updateTaskFields).toHaveBeenCalledWith(
      'task-existing-2',
      expect.objectContaining({
        startTime: '15:00',
        endTime: '15:30',
        color: '#52c41a',
      }),
      '2026-04-18T09:00:00.000Z',
    );
  });

  it('rejects project task status edits through the legacy task update boundary', async () => {
    const updateTaskFields = vi.fn(async () => ({
      changed: true,
      task: undefined,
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
      readSnapshot: async () => ({
        tasks: [
          {
            id: 'task-project-1',
            title: 'Sync beta',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            createdAt: '2026-04-16T08:00:00.000Z',
            updatedAt: '2026-04-16T08:00:00.000Z',
            progressConfig: {
              type: 'count',
              total: 10,
              unit: '次',
              currentCount: 4,
            },
            projectMeta: {
              kind: 'continuous',
              status: 'in_progress',
            },
          },
        ],
      } as unknown as DBData),
    });

    await expect(commands.confirmTaskUpdateCandidate(
      {
        targetHint: 'sync beta',
        selectedTaskId: 'task-project-1',
        status: 'completed',
      },
      {
        taskId: 'task-project-1',
        nowIso: '2026-04-18T09:00:00.000Z',
      },
    )).rejects.toThrow('项目任务的状态调整改用项目进度候选');

    expect(updateTaskFields).not.toHaveBeenCalled();
  });

  it('routes numeric project progress candidates through the task progress command boundary', async () => {
    const applyTaskProgress = vi.fn(async () => ({
      changed: true,
      task: { id: 'task-progress-1' },
      tasks: [{ id: 'task-progress-1' }],
      progressRecords: [],
      record: { id: 'record-1' },
      reopened: true,
    }));
    const setProjectTaskStatus = vi.fn();
    const commands = createAIAssistantCommands({
      taskProgressCommands: {
        applyTaskProgress,
        setProjectTaskStatus,
      },
    });

    const result = await commands.confirmProjectProgressCandidate(
      {
        targetHint: 'graduation project',
        mode: 'delta',
        value: 2,
        note: 'wrapped another chapter',
      },
      {
        taskId: 'task-progress-1',
        defaultDate: '2026-04-18',
        source: 'daily',
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(applyTaskProgress).toHaveBeenCalledWith({
      taskId: 'task-progress-1',
      date: '2026-04-18',
      mode: 'delta',
      value: 2,
      source: 'daily',
      absoluteNote: 'wrapped another chapter',
      deltaNote: 'wrapped another chapter',
    }, '2026-04-17T10:00:00.000Z');
    expect(setProjectTaskStatus).not.toHaveBeenCalled();
    expect(result.reopened).toBe(true);
  });

  it('routes project pause candidates through the manual status boundary', async () => {
    const applyTaskProgress = vi.fn();
    const setProjectTaskStatus = vi.fn(async () => ({
      changed: true,
      task: { id: 'task-progress-2' },
      tasks: [{ id: 'task-progress-2' }],
    }));
    const commands = createAIAssistantCommands({
      taskProgressCommands: {
        applyTaskProgress,
        setProjectTaskStatus,
      },
    });

    await commands.confirmProjectProgressCandidate(
      {
        targetHint: 'sync beta',
        mode: 'pause',
      },
      {
        taskId: 'task-progress-2',
        defaultDate: '2026-04-18',
        source: 'manager',
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(setProjectTaskStatus).toHaveBeenCalledWith({
      taskId: 'task-progress-2',
      date: '2026-04-18',
      status: 'paused',
    }, '2026-04-17T10:00:00.000Z');
    expect(applyTaskProgress).not.toHaveBeenCalled();
  });

  it('appends daily summary text onto the existing life log', async () => {
    const upsertJournalEntry = vi.fn(async (payload) => ({
      success: true,
      journal: {
        date: payload.date,
        lifeLog: payload.lifeLog,
      },
    }));
    const commands = createAIAssistantCommands({
      journalRepo: {
        readAll: async () => ({
          '2026-04-17': {
            date: '2026-04-17',
            lifeLog: '上午推进同步。',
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
      showInLibrary: undefined,
    });
  });

  it('can update daily summary journal visibility without requiring new text', async () => {
    const upsertJournalEntry = vi.fn(async (payload) => ({
      success: true,
      journal: {
        date: payload.date,
        lifeLog: payload.lifeLog,
        showInLibrary: payload.showInLibrary,
      },
    }));
    const commands = createAIAssistantCommands({
      journalRepo: {
        readAll: async () => ({
          '2026-04-17': {
            date: '2026-04-17',
            lifeLog: '上午推进同步。',
            showInLibrary: false,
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
      appendText: '',
      showInLibrary: true,
    });

    expect(upsertJournalEntry).toHaveBeenCalledWith({
      date: '2026-04-17',
      lifeLog: '上午推进同步。',
      showInLibrary: true,
    });
  });

  it('throws when the journal write reports failure so the draft is not silently dropped', async () => {
    const upsertJournalEntry = vi.fn(async () => ({
      success: false,
      error: '磁盘写入失败',
    }));
    const commands = createAIAssistantCommands({
      journalRepo: {
        readAll: async () => ({}),
        upsertEntry: upsertJournalEntry,
      },
      journalCommands: {
        upsertJournalEntry,
      },
    });

    // 2026-11-12 写入失败防线：主进程把异常转成 success:false 结果对象，
    // 命令层必须转成异常上抛，否则消费方会移除草稿卡并提示成功（草稿静默丢失）。
    await expect(
      commands.appendDailySummaryDraft({
        date: '2026-04-17',
        appendText: '下午开始搭 AI 助手页面。',
      }),
    ).rejects.toThrow('磁盘写入失败');
    expect(upsertJournalEntry).toHaveBeenCalledTimes(1);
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

  it('confirms a focus candidate through the existing focus command boundary', async () => {
    const addFocusSession = vi.fn(async () => undefined);
    const commands = createAIAssistantCommands({
      focusCommands: {
        addFocusSession,
        replaceFocusSession: vi.fn(),
        deleteFocusSession: vi.fn(),
      },
    });

    await commands.confirmFocusCandidate(
      {
        date: '2026-04-17',
        startTime: '14:00',
        endTime: '14:45',
        duration: 45,
        tag: '高数复习',
        content: '补记下午的专注时段',
        selectedTaskId: 'task-1',
        selectedHabitId: 'habit-1',
        isConcurrent: true,
      },
      {
        defaultDate: '2026-04-17',
      },
    );

    expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
      date: '2026-04-17',
      startTime: '14:00',
      endTime: '14:45',
      duration: 45,
      tag: '高数复习',
      content: '补记下午的专注时段',
      taskId: 'task-1',
      habitId: 'habit-1',
      isConcurrent: true,
    }));
  });

  it('derives focus duration from explicit time bounds instead of trusting a conflicting candidate duration', async () => {
    const addFocusSession = vi.fn(async () => undefined);
    const commands = createAIAssistantCommands({
      focusCommands: {
        addFocusSession,
        replaceFocusSession: vi.fn(),
        deleteFocusSession: vi.fn(),
      },
    });

    await commands.confirmFocusCandidate(
      {
        date: '2026-04-17',
        startTime: '14:00',
        endTime: '14:45',
        duration: 15,
        tag: 'Focus block',
      },
      {
        defaultDate: '2026-04-17',
      },
    );

    expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
      startTime: '14:00',
      endTime: '14:45',
      duration: 45,
    }));
  });

  it('derives a missing focus start time from the explicit end time and duration', async () => {
    const addFocusSession = vi.fn(async () => undefined);
    const commands = createAIAssistantCommands({
      focusCommands: {
        addFocusSession,
        replaceFocusSession: vi.fn(),
        deleteFocusSession: vi.fn(),
      },
    });

    await commands.confirmFocusCandidate(
      {
        date: '2026-04-17',
        endTime: '14:45',
        duration: 30,
        tag: 'Focus block',
      },
      {
        defaultDate: '2026-04-17',
      },
    );

    expect(addFocusSession).toHaveBeenCalledWith(expect.objectContaining({
      startTime: '14:15',
      endTime: '14:45',
      duration: 30,
    }));
  });

  it('rejects a focus candidate when only one time boundary is present and duration is missing', async () => {
    const addFocusSession = vi.fn(async () => undefined);
    const commands = createAIAssistantCommands({
      focusCommands: {
        addFocusSession,
        replaceFocusSession: vi.fn(),
        deleteFocusSession: vi.fn(),
      },
    });

    await expect(
      commands.confirmFocusCandidate(
        {
          date: '2026-04-17',
          endTime: '14:45',
          tag: 'Focus block',
        },
        {
          defaultDate: '2026-04-17',
        },
      ),
    ).rejects.toThrow('专注候选缺少明确时长');

    expect(addFocusSession).not.toHaveBeenCalled();
  });

  it('rejects a focus candidate when explicit time bounds resolve to zero minutes', async () => {
    const addFocusSession = vi.fn(async () => undefined);
    const commands = createAIAssistantCommands({
      focusCommands: {
        addFocusSession,
        replaceFocusSession: vi.fn(),
        deleteFocusSession: vi.fn(),
      },
    });

    await expect(
      commands.confirmFocusCandidate(
        {
          date: '2026-04-17',
          startTime: '14:00',
          endTime: '14:00',
          duration: 30,
          tag: 'Focus block',
        },
        {
          defaultDate: '2026-04-17',
        },
      ),
    ).rejects.toThrow('专注候选时长必须大于 0');

    expect(addFocusSession).not.toHaveBeenCalled();
  });

  it('rejects a focus candidate when the computed end time is still in the future', async () => {
    const addFocusSession = vi.fn(async () => undefined);
    const commands = createAIAssistantCommands({
      focusCommands: {
        addFocusSession,
        replaceFocusSession: vi.fn(),
        deleteFocusSession: vi.fn(),
      },
    });

    await expect(
      commands.confirmFocusCandidate(
        {
          date: '2026-04-18',
          startTime: '23:30',
          endTime: '23:50',
          duration: 20,
          tag: 'Night focus',
        },
        {
          defaultDate: '2026-04-18',
          nowIso: '2026-04-17T23:40:00.000Z',
        },
      ),
    ).rejects.toThrow('不能补录未来的专注记录');

    expect(addFocusSession).not.toHaveBeenCalled();
  });

  it('rejects a focus candidate when it conflicts with an existing session', async () => {
    const addFocusSession = vi.fn(async () => undefined);
    const commands = createAIAssistantCommands({
      focusCommands: {
        addFocusSession,
        replaceFocusSession: vi.fn(),
        deleteFocusSession: vi.fn(),
      },
      readSnapshot: async () => ({
        focusLogs: [
          {
            id: 'focus-existing-1',
            date: '2026-04-17',
            startTime: '14:00',
            endTime: '14:30',
            duration: 30,
            tag: 'existing',
            createdAt: '2026-04-17T14:00:00.000Z',
            updatedAt: '2026-04-17T14:00:00.000Z',
            deletedAt: null,
          },
        ],
      } as unknown as DBData),
    });

    await expect(
      commands.confirmFocusCandidate(
        {
          date: '2026-04-17',
          startTime: '14:15',
          endTime: '14:45',
          duration: 30,
          tag: 'Focus block',
        },
        {
          defaultDate: '2026-04-17',
          nowIso: '2026-04-17T15:00:00.000Z',
        },
      ),
    ).rejects.toThrow('与已有记录时间冲突');

    expect(addFocusSession).not.toHaveBeenCalled();
  });

  it('allows concurrent focus candidates to bypass conflict checks', async () => {
    const addFocusSession = vi.fn(async () => undefined);
    const commands = createAIAssistantCommands({
      focusCommands: {
        addFocusSession,
        replaceFocusSession: vi.fn(),
        deleteFocusSession: vi.fn(),
      },
      readSnapshot: async () => ({
        focusLogs: [
          {
            id: 'focus-existing-2',
            date: '2026-04-17',
            startTime: '14:00',
            endTime: '14:30',
            duration: 30,
            tag: 'existing',
            createdAt: '2026-04-17T14:00:00.000Z',
            updatedAt: '2026-04-17T14:00:00.000Z',
            deletedAt: null,
          },
        ],
      } as unknown as DBData),
    });

    await commands.confirmFocusCandidate(
      {
        date: '2026-04-17',
        startTime: '14:15',
        endTime: '14:45',
        duration: 30,
        tag: 'Focus block',
        isConcurrent: true,
      },
      {
        defaultDate: '2026-04-17',
        nowIso: '2026-04-17T15:00:00.000Z',
      },
    );

    expect(addFocusSession).toHaveBeenCalledTimes(1);
  });

  it('confirms a habit record candidate through the existing habit command boundary', async () => {
    const upsertHabitRecord = vi.fn(async (input) => ({
      record: {
        id: 'habit-record-1',
        ...input,
        completed: true,
      },
      records: [],
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord,
        saveHabit: vi.fn(),
        archiveHabit: vi.fn(),
      },
    });

    await commands.confirmHabitRecordCandidate(
      {
        habitTargetHint: '睡前复盘',
        selectedHabitId: 'habit-1',
        value: 1,
        note: '已完成',
      },
      {
        defaultDate: '2026-04-17',
        nowIso: '2026-04-17T12:00:00.000Z',
      },
    );

    expect(upsertHabitRecord).toHaveBeenCalledWith({
      habitId: 'habit-1',
      date: '2026-04-17',
      value: 1,
      note: '已完成',
    }, '2026-04-17T12:00:00.000Z');
  });

  it('rejects a habit record candidate when the value is missing', async () => {
    const upsertHabitRecord = vi.fn(async (input) => ({
      record: {
        id: 'habit-record-1',
        ...input,
        completed: true,
      },
      records: [],
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord,
        saveHabit: vi.fn(),
        archiveHabit: vi.fn(),
      },
    });

    await expect(
      commands.confirmHabitRecordCandidate(
        {
          habitTargetHint: '睡前复盘',
          selectedHabitId: 'habit-1',
        },
        {
          defaultDate: '2026-04-17',
          nowIso: '2026-04-17T12:00:00.000Z',
        },
      ),
    ).rejects.toThrow('习惯记录候选缺少明确数值');

    expect(upsertHabitRecord).not.toHaveBeenCalled();
  });

  it('rejects a habit record candidate when the selected habit is missing', async () => {
    const upsertHabitRecord = vi.fn(async (input) => ({
      record: {
        id: 'habit-record-1',
        ...input,
        completed: true,
      },
      records: [],
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord,
        saveHabit: vi.fn(),
        archiveHabit: vi.fn(),
      },
    });

    await expect(
      commands.confirmHabitRecordCandidate(
        {
          habitTargetHint: '睡前复盘',
          value: 1,
        },
        {
          defaultDate: '2026-04-17',
          nowIso: '2026-04-17T12:00:00.000Z',
        },
      ),
    ).rejects.toThrow('请选择要写入的习惯');

    expect(upsertHabitRecord).not.toHaveBeenCalled();
  });

  it('creates a habit candidate and writes the optional initial record through the habit commands', async () => {
    const saveHabit = vi.fn(async (habit) => ({
      habit,
      habits: [habit],
      created: true,
    }));
    const upsertHabitRecord = vi.fn(async (input) => ({
      record: {
        id: 'habit-record-2',
        ...input,
        completed: true,
      },
      records: [],
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord,
        saveHabit,
        archiveHabit: vi.fn(),
      },
      createId: () => 'habit-ai-1',
    });

    await commands.confirmHabitCandidate(
      {
        title: '晚间拉伸',
        type: 'time',
        goal: 15,
        unit: '分钟',
        frequency: {
          type: 'daily',
        },
        timeOfDay: 'evening',
        initialRecord: {
          value: 15,
          note: '首次补记',
        },
      },
      {
        defaultDate: '2026-04-17',
        nowIso: '2026-04-17T12:00:00.000Z',
      },
    );

    expect(saveHabit).toHaveBeenCalledWith(expect.objectContaining({
      id: 'habit-ai-1',
      title: '晚间拉伸',
      type: 'time',
      goal: 15,
      unit: '分钟',
      frequency: {
        type: 'daily',
      },
      timeOfDay: 'evening',
      archived: false,
    }), '2026-04-17T12:00:00.000Z');
    expect(upsertHabitRecord).toHaveBeenCalledWith({
      habitId: 'habit-ai-1',
      date: '2026-04-17',
      value: 15,
      note: '首次补记',
    }, '2026-04-17T12:00:00.000Z');
  });

  it('rejects an incomplete initial habit record before writing the habit', async () => {
    const saveHabit = vi.fn(async (habit) => ({
      habit,
      habits: [habit],
      created: true,
    }));
    const upsertHabitRecord = vi.fn(async (input) => ({
      record: {
        id: 'habit-record-2',
        ...input,
        completed: true,
      },
      records: [],
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord,
        saveHabit,
        archiveHabit: vi.fn(),
      },
      createId: () => 'habit-ai-1',
    });

    await expect(
      commands.confirmHabitCandidate(
        {
          title: '晚间拉伸',
          type: 'time',
          goal: 15,
          unit: '分钟',
          frequency: {
            type: 'daily',
          },
          initialRecord: {
            note: '首次补记',
          },
        },
        {
          defaultDate: '2026-04-17',
          nowIso: '2026-04-17T12:00:00.000Z',
        },
      ),
    ).rejects.toThrow('习惯初始记录缺少明确数值');

    expect(saveHabit).not.toHaveBeenCalled();
    expect(upsertHabitRecord).not.toHaveBeenCalled();
  });

  it('rejects a weekly habit candidate when frequency has no valid repeat days', async () => {
    const saveHabit = vi.fn(async (habit) => ({
      habit,
      habits: [habit],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord: vi.fn(),
        saveHabit,
        archiveHabit: vi.fn(),
      },
      createId: () => 'habit-ai-weekly-invalid',
    });

    await expect(
      commands.confirmHabitCandidate(
        {
          title: 'Weekly habit',
          type: 'boolean',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'weekly',
          },
        },
        {
          defaultDate: '2026-04-17',
          nowIso: '2026-04-17T12:00:00.000Z',
        },
      ),
    ).rejects.toThrow('Weekly habit is missing valid repeat days');

    expect(saveHabit).not.toHaveBeenCalled();
  });

  it('rejects a monthly habit candidate when frequency has no valid repeat days', async () => {
    const saveHabit = vi.fn(async (habit) => ({
      habit,
      habits: [habit],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord: vi.fn(),
        saveHabit,
        archiveHabit: vi.fn(),
      },
      createId: () => 'habit-ai-monthly-invalid',
    });

    await expect(
      commands.confirmHabitCandidate(
        {
          title: 'Monthly habit',
          type: 'boolean',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'monthly',
            days: [],
          },
        },
        {
          defaultDate: '2026-04-17',
          nowIso: '2026-04-17T12:00:00.000Z',
        },
      ),
    ).rejects.toThrow('Monthly habit is missing valid repeat days');

    expect(saveHabit).not.toHaveBeenCalled();
  });

  it('rejects a custom habit candidate when frequency has no valid interval', async () => {
    const saveHabit = vi.fn(async (habit) => ({
      habit,
      habits: [habit],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord: vi.fn(),
        saveHabit,
        archiveHabit: vi.fn(),
      },
      createId: () => 'habit-ai-custom-invalid',
    });

    await expect(
      commands.confirmHabitCandidate(
        {
          title: 'Custom habit',
          type: 'boolean',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'custom',
          },
        },
        {
          defaultDate: '2026-04-17',
          nowIso: '2026-04-17T12:00:00.000Z',
        },
      ),
    ).rejects.toThrow('Custom habit is missing a valid interval');

    expect(saveHabit).not.toHaveBeenCalled();
  });

  it('rejects a habit candidate when the title is missing', async () => {
    const saveHabit = vi.fn(async (habit) => ({
      habit,
      habits: [habit],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord: vi.fn(),
        saveHabit,
        archiveHabit: vi.fn(),
      },
      createId: () => 'habit-ai-missing-title',
    });

    await expect(
      commands.confirmHabitCandidate(
        {
          title: '   ',
          type: 'time',
          goal: 15,
          unit: '分钟',
          frequency: {
            type: 'daily',
          },
        },
        {
          defaultDate: '2026-04-17',
          nowIso: '2026-04-17T12:00:00.000Z',
        },
      ),
    ).rejects.toThrow('习惯候选缺少标题');

    expect(saveHabit).not.toHaveBeenCalled();
  });

  it('rejects a habit candidate when the goal is not positive', async () => {
    const saveHabit = vi.fn(async (habit) => ({
      habit,
      habits: [habit],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord: vi.fn(),
        saveHabit,
        archiveHabit: vi.fn(),
      },
      createId: () => 'habit-ai-missing-goal',
    });

    await expect(
      commands.confirmHabitCandidate(
        {
          title: '晚间拉伸',
          type: 'time',
          goal: 0,
          unit: '分钟',
          frequency: {
            type: 'daily',
          },
        },
        {
          defaultDate: '2026-04-17',
          nowIso: '2026-04-17T12:00:00.000Z',
        },
      ),
    ).rejects.toThrow('习惯候选缺少有效目标');

    expect(saveHabit).not.toHaveBeenCalled();
  });

  it('rejects a habit candidate when the unit is missing', async () => {
    const saveHabit = vi.fn(async (habit) => ({
      habit,
      habits: [habit],
      created: true,
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord: vi.fn(),
        saveHabit,
        archiveHabit: vi.fn(),
      },
      createId: () => 'habit-ai-missing-unit',
    });

    await expect(
      commands.confirmHabitCandidate(
        {
          title: '晚间拉伸',
          type: 'time',
          goal: 15,
          unit: '   ',
          frequency: {
            type: 'daily',
          },
        },
        {
          defaultDate: '2026-04-17',
          nowIso: '2026-04-17T12:00:00.000Z',
        },
      ),
    ).rejects.toThrow('习惯候选缺少单位');

    expect(saveHabit).not.toHaveBeenCalled();
  });

  it('archives a newly created habit when the initial record write fails', async () => {
    const saveHabit = vi.fn(async (habit) => ({
      habit,
      habits: [habit],
      created: true,
    }));
    const upsertHabitRecord = vi.fn(async () => {
      throw new Error('record write failed');
    });
    const archiveHabit = vi.fn(async () => ({
      changed: true,
      habit: undefined,
      habits: [],
    }));
    const commands = createAIAssistantCommands({
      habitCommands: {
        upsertHabitRecord,
        saveHabit,
        archiveHabit,
      },
      createId: () => 'habit-ai-rollback-1',
    });

    await expect(
      commands.confirmHabitCandidate(
        {
          title: '晚间拉伸',
          type: 'time',
          goal: 15,
          unit: '分钟',
          frequency: {
            type: 'daily',
          },
          initialRecord: {
            value: 15,
            note: '首次补记',
          },
        },
        {
          defaultDate: '2026-04-17',
          nowIso: '2026-04-17T12:00:00.000Z',
        },
      ),
    ).rejects.toThrow('record write failed');

    expect(saveHabit).toHaveBeenCalledTimes(1);
    expect(upsertHabitRecord).toHaveBeenCalledTimes(1);
    expect(archiveHabit).toHaveBeenCalledWith('habit-ai-rollback-1', '2026-04-17T12:00:00.000Z');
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

  it('passes explicit sleep quality and enhanced fields through the wellness command boundary', async () => {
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
      createId: () => 'sleep-ai-2',
    });

    await commands.confirmSleepCandidate(
      {
        date: '2026-04-17',
        bedtime: '23:30',
        wakeTime: '07:15',
        quality: 5,
        tags: ['late', 'deep'],
        sleepLatencyMinutes: 18,
        nightAwakenings: 2,
        wakeEnergy: 4,
        naps: [
          {
            startTime: '13:10',
            endTime: '13:40',
            note: '午休补觉',
          },
        ],
      },
      {
        defaultDate: '2026-04-17',
        nowIso: '2026-04-17T12:00:00.000Z',
      },
    );

    expect(saveSleepRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'sleep-ai-2',
        quality: 5,
        tags: ['late', 'deep'],
        sleepLatencyMinutes: 18,
        nightAwakenings: 2,
        wakeEnergy: 4,
        naps: [
          expect.objectContaining({
            id: 'sleep-ai-2-nap-0',
            startTime: '13:10',
            endTime: '13:40',
            duration: 30,
            note: '午休补觉',
            source: 'manual',
          }),
        ],
        source: 'manual',
        sourceUpdatedAt: '2026-04-17T12:00:00.000Z',
      }),
      '2026-04-17T12:00:00.000Z',
    );
  });

  it('preserves existing sleep tags and naps when the candidate does not provide them', async () => {
    const saveSleepRecord = vi.fn(async (record) => ({
      record,
      records: [record],
      created: false,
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
      readSnapshot: async () => ({
        sleepRecords: [
          {
            id: 'sleep-existing-1',
            date: '2026-04-18',
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 480,
            quality: 4,
            tags: ['caffeine'],
            naps: [
              {
                id: 'nap-1',
                startTime: '13:00',
                endTime: '13:30',
                duration: 30,
                note: 'existing nap',
                source: 'manual',
              },
            ],
            createdAt: '2026-04-18T00:00:00.000Z',
            updatedAt: '2026-04-18T07:00:00.000Z',
            deletedAt: null,
          },
        ],
      } as unknown as DBData),
      createId: () => 'sleep-ai-3',
    });

    await commands.confirmSleepCandidate(
      {
        bedtime: '23:20',
        wakeTime: '07:10',
      },
      {
        defaultDate: '2026-04-18',
        nowIso: '2026-04-18T12:00:00.000Z',
      },
    );

    const savedRecord = saveSleepRecord.mock.calls[0]?.[0];
    expect(savedRecord).toBeDefined();
    expect(savedRecord).toEqual(expect.objectContaining({
      tags: ['caffeine'],
      naps: [
        expect.objectContaining({
          id: 'nap-1',
          startTime: '13:00',
          endTime: '13:30',
          duration: 30,
        }),
      ],
    }));
  });

  it('allows explicitly clearing existing sleep naps when the candidate provides an empty naps list', async () => {
    const saveSleepRecord = vi.fn(async (record) => ({
      record,
      records: [record],
      created: false,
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
      readSnapshot: async () => ({
        sleepRecords: [
          {
            id: 'sleep-existing-2',
            date: '2026-04-19',
            bedTime: '23:10',
            wakeTime: '07:00',
            duration: 470,
            quality: 4,
            tags: [],
            naps: [
              {
                id: 'nap-existing-2',
                startTime: '12:40',
                endTime: '13:10',
                duration: 30,
                source: 'manual',
              },
            ],
            createdAt: '2026-04-19T00:00:00.000Z',
            updatedAt: '2026-04-19T07:00:00.000Z',
            deletedAt: null,
          },
        ],
      } as unknown as DBData),
      createId: () => 'sleep-ai-4',
    });

    await commands.confirmSleepCandidate(
      {
        bedtime: '23:20',
        wakeTime: '07:10',
        naps: [],
      },
      {
        defaultDate: '2026-04-19',
        nowIso: '2026-04-19T12:00:00.000Z',
      },
    );

    const savedRecord = saveSleepRecord.mock.calls[0]?.[0];
    expect(savedRecord).toBeDefined();
    expect(savedRecord).toEqual(expect.objectContaining({
      naps: [],
    }));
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
        name: '鸡蛋面',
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

  it('passes structured diet attributes through the wellness command boundary', async () => {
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
      createId: () => 'diet-ai-structured-1',
    });

    await commands.confirmDietCandidate(
      {
        date: '2026-04-17',
        mealType: 'dinner',
        name: '鸡胸肉沙拉',
        icons: ['FaLeaf', 'FaDrumstickBite'],
        tags: ['homemade', 'high-protein'],
        feeling: 'light',
        cost: 26,
      },
      {
        defaultDate: '2026-04-17',
        nowIso: '2026-04-17T18:00:00.000Z',
      },
    );

    expect(saveDietRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'diet-ai-structured-1',
        type: 'dinner',
        time: '17:00',
        name: '鸡胸肉沙拉',
        icons: ['FaLeaf', 'FaDrumstickBite'],
        icon: 'FaLeaf',
        tags: ['homemade', 'high-protein'],
        feeling: 'light',
        cost: 26,
      }),
      '2026-04-17T18:00:00.000Z',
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
        name: 'new lunch',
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
        name: 'new dinner',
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
    const expectedLocalClock = (() => {
      const d = new Date('2026-04-17T12:00:00.000Z');
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    })();
    expect(addWaterIntake).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        date: '2026-04-17',
        amount: 500,
        time: expectedLocalClock,
      }),
      expect.objectContaining({
        defaultGoal: 2200,
        nowIso: '2026-04-17T12:00:00.000Z',
      }),
    );
  });

  it('ignores non-positive water intakes while still applying a valid goal', async () => {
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
    const addWaterIntake = vi.fn();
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
          { amount: 0, time: '09:00' },
          { amount: -200, time: '10:00' },
        ],
      },
      {
        defaultDate: '2026-04-17',
        defaultGoal: 2000,
        nowIso: '2026-04-17T12:00:00.000Z',
      },
    );

    expect(setWaterGoal).toHaveBeenCalledTimes(1);
    expect(addWaterIntake).not.toHaveBeenCalled();
  });

  it('skips applying a water goal when only non-positive data is provided', async () => {
    const setWaterGoal = vi.fn();
    const addWaterIntake = vi.fn();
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
        intakes: [{ amount: 0 }],
      },
      {
        defaultDate: '2026-04-17',
        defaultGoal: 2000,
        nowIso: '2026-04-17T12:00:00.000Z',
      },
    );

    expect(setWaterGoal).not.toHaveBeenCalled();
    expect(addWaterIntake).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      appliedGoal: false,
      intakeCount: 0,
    });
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

  it('defaults uncategorized task candidates onto the life scene when the AI omits scene', async () => {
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
      createId: () => 'ai-task-life-default-1',
      readSettings: vi.fn(async () => ({
        general: {
          username: 'User',
          theme: 'emerald',
        },
      })),
    });

    await commands.confirmTaskCandidate(
      {
        title: '把百合和几盆花种过去',
        isDailyPlan: false,
      },
      {
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ai-task-life-default-1',
        title: '把百合和几盆花种过去',
        scene: 'life',
      }),
      '2026-04-17T10:00:00.000Z',
    );
  });

  it('defaults task candidate color from the resolved theme when the AI omits color', async () => {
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
      createId: () => 'ai-task-color-default-1',
      readSettings: vi.fn(async () => ({
        general: {
          username: 'User',
          theme: 'sky',
        },
      })),
    });

    await commands.confirmTaskCandidate(
      {
        title: '整理今日内容',
        isDailyPlan: false,
      },
      {
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ai-task-color-default-1',
        title: '整理今日内容',
        color: '#0EA5E9',
      }),
      '2026-04-17T10:00:00.000Z',
    );
  });

  it('normalizes legacy dark theme settings before defaulting task candidate color', async () => {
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
      createId: () => 'ai-task-legacy-color-default-1',
      readSettings: vi.fn(async () => ({
        general: {
          username: 'User',
          theme: 'dark',
        },
      })),
    });

    await commands.confirmTaskCandidate(
      {
        title: '整理旧主题设置',
        isDailyPlan: false,
      },
      {
        nowIso: '2026-04-17T10:00:00.000Z',
      },
    );

    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ai-task-legacy-color-default-1',
        title: '整理旧主题设置',
        color: '#10b981',
      }),
      '2026-04-17T10:00:00.000Z',
    );
  });

  it('records a single-day course exception through the existing calendar write boundary', async () => {
    const saveCourseException = vi.fn(async (exception, nowIso) => ({
      courseException: { ...exception, createdAt: nowIso, updatedAt: nowIso, deletedAt: null },
      courseExceptions: [exception],
      created: true,
    }));
    const existingCourse = {
      id: 'course-1',
      name: '高等数学',
      color: '#10B981',
      schedule: [],
      semesterId: 'semester-1',
      createdAt: '2026-04-01T08:00:00.000Z',
      updatedAt: '2026-04-01T08:00:00.000Z',
      deletedAt: null,
    };
    const commands = createAIAssistantCommands({
      calendarCommands: {
        saveCourseException,
      },
      readSnapshot: async () => ({
        courses: [existingCourse],
      } as unknown as DBData),
      createId: () => 'course-exception-1',
    });

    const result = await commands.confirmCourseException(
      {
        courseId: 'course-1',
        date: '2026-04-20',
        type: 'cancel',
        note: '教师出差停课一次',
      },
      '2026-04-18T09:00:00.000Z',
    );

    expect(saveCourseException).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'course-exception-1',
        courseId: 'course-1',
        originalDate: '2026-04-20',
        type: 'cancel',
        note: '教师出差停课一次',
      }),
      '2026-04-18T09:00:00.000Z',
    );
    expect(result).toMatchObject({
      created: true,
      courseName: '高等数学',
    });
  });

  it('refuses a course exception when the course does not exist locally', async () => {
    const saveCourseException = vi.fn();
    const commands = createAIAssistantCommands({
      calendarCommands: {
        saveCourseException,
      },
      readSnapshot: async () => ({
        courses: [],
      } as unknown as DBData),
    });

    await expect(commands.confirmCourseException({
      courseId: 'course-missing',
      date: '2026-04-20',
      type: 'cancel',
    })).rejects.toThrow('未找到可以设置例外的课程');

    expect(saveCourseException).not.toHaveBeenCalled();
  });

});
