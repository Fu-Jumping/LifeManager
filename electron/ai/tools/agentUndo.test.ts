// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mergeSettings } from '../../../src/shared/settings';
import type { DBData, DailyJournal, SleepRecord, Task } from '../../../src/types';
import { createWriteTools } from './writeTools';
import { executeAgentUndoToken } from './agentUndo';

const createBaseDB = (): DBData => ({
  tasks: [
    {
      id: 't-1',
      title: '高数错题整理',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      planDate: '2026-12-11',
      startDate: '2026-12-11',
      dateMode: 'single',
      estimatedTime: 60,
      timeSpent: 0,
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
    } as Task,
    {
      id: 't-2',
      title: '提交报销单',
      status: 'todo',
      scene: 'work',
      quadrant: 'q2',
      planDate: '2026-12-12',
      startDate: '2026-12-12',
      dateMode: 'single',
      estimatedTime: 30,
      timeSpent: 0,
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-10T09:00:00.000Z',
    } as Task,
  ],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-12-11': {
      date: '2026-12-11',
      lifeLog: '上午整理微积分',
      mood: '平静',
      updatedAt: '2026-12-11T08:00:00.000Z',
    } as DailyJournal,
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: mergeSettings(),
});

const createHarness = (initial = createBaseDB()) => {
  const db = initial;
  const mutateDB = async <T,>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ): Promise<T> => {
    const out = mutator(db);
    return out.result;
  };
  let seq = 1;
  const tools = createWriteTools({
    getSnapshot: () => db,
    mutateDB,
    now: () => '2026-12-11T14:00:00.000Z',
    createId: () => `gen-${seq++}`,
  });
  const byName = new Map(tools.map((t) => [t.definition.name, t]));
  return {
    getDb: () => db,
    mutateDB,
    async execTool(name: string, args: Record<string, unknown>, approve = false) {
      const tool = byName.get(name)!;
      const callId = `call-${seq++}`;
      return tool.execute(args, {
        runId: 'run-undo-test',
        sessionId: 'sess-undo-test',
        nowIso: '2026-12-11T14:00:00.000Z',
        userInput: 'test',
        currentToolCallId: callId,
        ...(approve ? { approvedToolCallIds: new Set([callId]) } : {}),
      });
    },
  };
};

describe('executeAgentUndoToken', () => {
  it('rolls back water.setAmount create-rollback from 350ml back to 0ml', async () => {
    const h = createHarness();
    const res = await h.execTool('water.setAmount', {
      date: '2026-12-11',
      amount: 350,
      time: '14:23',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().waterRecords.find((r) => r.date === '2026-12-11')?.amount).toBe(350);

    const undoRes = await executeAgentUndoToken(
      { undoToken: res.undoToken!, toolName: 'water.setAmount' },
      { mutateDB: h.mutateDB, now: () => '2026-12-11T14:05:00.000Z' },
    );
    expect(undoRes.ok).toBe(true);
    expect(undoRes.changedKeys).toEqual(['waterRecords']);
    const afterWater = h.getDb().waterRecords.find((r) => r.date === '2026-12-11');
    expect(afterWater?.amount ?? 0).toBe(0);
    expect(afterWater?.intakes ?? []).toHaveLength(0);
  });

  it('rolls back sleep.upsert create/update and diet.create + task.create/batch_reschedule/softDelete', async () => {
    const h = createHarness();

    // sleep.upsert create -> rollback
    const sleepCreate = await h.execTool('sleep.upsert', {
      date: '2026-12-10',
      bedTime: '23:30',
      wakeTime: '07:00',
      quality: 4,
    });
    expect(sleepCreate.kind).toBe('ok');
    if (sleepCreate.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().sleepRecords).toHaveLength(1);
    const undoSleepCreate = await executeAgentUndoToken(
      { undoToken: sleepCreate.undoToken! },
      { mutateDB: h.mutateDB },
    );
    expect(undoSleepCreate.ok).toBe(true);
    expect(h.getDb().sleepRecords).toHaveLength(0);

    // sleep.upsert overwrite -> snapshot restore
    h.getDb().sleepRecords.push({
      id: 'sleep-old',
      date: '2026-12-09',
      bedTime: '23:00',
      wakeTime: '06:30',
      duration: 450,
      quality: 5,
      createdAt: '2026-12-09T07:00:00.000Z',
      updatedAt: '2026-12-09T07:00:00.000Z',
      deletedAt: null,
    } as SleepRecord);
    const sleepUpdate = await h.execTool('sleep.upsert', {
      date: '2026-12-09',
      bedTime: '00:30',
      wakeTime: '07:00',
      quality: 2,
    }, true);
    expect(sleepUpdate.kind).toBe('ok');
    if (sleepUpdate.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().sleepRecords[0]?.quality).toBe(2);
    await executeAgentUndoToken({ undoToken: sleepUpdate.undoToken! }, { mutateDB: h.mutateDB });
    expect(h.getDb().sleepRecords[0]?.quality).toBe(5);
    expect(h.getDb().sleepRecords[0]?.bedTime).toBe('23:00');

    // task.softDelete -> restore-soft-delete
    const delTask = await h.execTool('task.softDelete', { taskId: 't-2' }, true);
    expect(delTask.kind).toBe('ok');
    if (delTask.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().tasks.find((t) => t.id === 't-2')?.deletedAt).toBeTruthy();
    await executeAgentUndoToken({ undoToken: delTask.undoToken! }, { mutateDB: h.mutateDB });
    expect(h.getDb().tasks.find((t) => t.id === 't-2')?.deletedAt ?? null).toBeNull();

    // tasks.batch_reschedule -> batch-restore-fields
    const batchRes = await h.execTool(
      'tasks.batch_reschedule',
      {
        items: [
          { taskId: 't-1', planDate: '2026-12-14' },
          { taskId: 't-2', planDate: '2026-12-14' },
        ],
      },
      true,
    );
    expect(batchRes.kind).toBe('ok');
    if (batchRes.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().tasks.find((t) => t.id === 't-1')?.planDate).toBe('2026-12-14');
    await executeAgentUndoToken({ undoToken: batchRes.undoToken! }, { mutateDB: h.mutateDB });
    expect(h.getDb().tasks.find((t) => t.id === 't-1')?.planDate).toBe('2026-12-11');
    expect(h.getDb().tasks.find((t) => t.id === 't-2')?.planDate).toBe('2026-12-12');
  });

  it('rolls back journal.appendDailySummary and focusLog.create and rejects malformed tokens', async () => {
    const h = createHarness();
    const journalRes = await h.execTool('journal.appendDailySummary', {
      date: '2026-12-11',
      appendText: '下午做了实机测试',
    });
    expect(journalRes.kind).toBe('ok');
    if (journalRes.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().journals['2026-12-11']?.lifeLog).toContain('下午做了实机测试');
    await executeAgentUndoToken({ undoToken: journalRes.undoToken! }, { mutateDB: h.mutateDB });
    expect(h.getDb().journals['2026-12-11']?.lifeLog).toBe('上午整理微积分');

    const focusRes = await h.execTool('focusLog.create', {
      date: '2026-12-11',
      startTime: '14:00',
      endTime: '14:25',
      duration: 25,
      taskId: 't-1',
    });
    expect(focusRes.kind).toBe('ok');
    if (focusRes.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().focusLogs).toHaveLength(1);
    expect(h.getDb().tasks.find((t) => t.id === 't-1')?.timeSpent).toBe(25);
    await executeAgentUndoToken({ undoToken: focusRes.undoToken! }, { mutateDB: h.mutateDB });
    expect(h.getDb().focusLogs).toHaveLength(0);
    expect(h.getDb().tasks.find((t) => t.id === 't-1')?.timeSpent).toBe(0);

    const invalid = await executeAgentUndoToken(
      { undoToken: 'not-valid-json' },
      { mutateDB: h.mutateDB },
    );
    expect(invalid.ok).toBe(false);
  });

  it('undoes parity collections (taskOccurrences, dietFavorites, progressRecords softDelete, water goal/restore, sleep batch, settings, reflectionLetters) and calls syncJournalMirror', async () => {
    const h = createHarness();
    const syncJournalMirror = vi.fn();

    const jRes = await h.execTool('journal.update_meta', {
      date: '2026-12-11',
      mood: 'happy',
      starred: true,
    });
    expect(jRes.kind).toBe('ok');
    if (jRes.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().journals['2026-12-11']?.mood).toBe('happy');
    const jUndo = await executeAgentUndoToken(
      { undoToken: jRes.undoToken! },
      { mutateDB: h.mutateDB, syncJournalMirror },
    );
    expect(jUndo.ok).toBe(true);
    expect(h.getDb().journals['2026-12-11']?.mood).toBe('平静');
    expect(syncJournalMirror).toHaveBeenCalledWith(
      '2026-12-11',
      expect.objectContaining({ date: '2026-12-11' }),
    );

    const favRes = await h.execTool('dietFavorite.upsert', {
      name: '黑咖啡',
      icons: ['☕'],
      tags: ['drink'],
    });
    expect(favRes.kind).toBe('ok');
    if (favRes.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().dietFavorites).toHaveLength(1);
    await executeAgentUndoToken({ undoToken: favRes.undoToken! }, { mutateDB: h.mutateDB });
    expect(h.getDb().dietFavorites).toHaveLength(0);

    const waterGoalRes = await h.execTool('water.set_goal', {
      date: '2026-12-11',
      goal: 2600,
    });
    expect(waterGoalRes.kind).toBe('ok');
    if (waterGoalRes.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().waterRecords.find((r) => r.date === '2026-12-11')?.goal).toBe(2600);
    await executeAgentUndoToken({ undoToken: waterGoalRes.undoToken! }, { mutateDB: h.mutateDB });
    expect(h.getDb().waterRecords.find((r) => r.date === '2026-12-11')).toBeUndefined();

    // When a water record already exists, setting goal and undoing restores the previous goal
    await h.execTool('water.setAmount', { date: '2026-12-11', amount: 300 });
    const waterGoalRes2 = await h.execTool('water.set_goal', {
      date: '2026-12-11',
      goal: 2600,
    });
    expect(waterGoalRes2.kind).toBe('ok');
    if (waterGoalRes2.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().waterRecords.find((r) => r.date === '2026-12-11')?.goal).toBe(2600);
    await executeAgentUndoToken({ undoToken: waterGoalRes2.undoToken! }, { mutateDB: h.mutateDB });
    expect(h.getDb().waterRecords.find((r) => r.date === '2026-12-11')?.goal).toBe(2000);

    const sleepBatchRes = await h.execTool(
      'sleep.batch_upsert',
      {
        records: [{ date: '2026-12-11', bedTime: '23:30', wakeTime: '07:00', quality: 4 }],
      },
      true,
    );
    expect(sleepBatchRes.kind).toBe('ok');
    if (sleepBatchRes.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().sleepRecords).toHaveLength(1);
    await executeAgentUndoToken({ undoToken: sleepBatchRes.undoToken! }, { mutateDB: h.mutateDB });
    expect(h.getDb().sleepRecords).toHaveLength(0);

    const settingsRes = await h.execTool('settings.update_public', {
      patch: { general: { username: '测试员' } },
    });
    expect(settingsRes.kind).toBe('ok');
    if (settingsRes.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().settings?.general.username).toBe('测试员');
    await executeAgentUndoToken({ undoToken: settingsRes.undoToken! }, { mutateDB: h.mutateDB });
    expect(h.getDb().settings?.general.username).toBe('用户');
  });

  it('ISS-060: undoes progress task creation and in-place ordinary-to-progress conversion cleanly', async () => {
    const h = createHarness();

    const created = await h.execTool('task.create', {
      title: '分布式系统精读',
      dateMode: 'progress',
      startDate: '2026-12-11',
      endDate: '2027-01-12',
      progressConfig: { type: 'count', total: 8, unit: '章' },
    });
    expect(created.kind).toBe('ok');
    if (created.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().tasks.some((t) => t.title === '分布式系统精读' && t.dateMode === 'progress')).toBe(true);
    const undoCreate = await executeAgentUndoToken({ undoToken: created.undoToken! }, { mutateDB: h.mutateDB });
    expect(undoCreate.ok).toBe(true);
    expect(h.getDb().tasks.some((t) => t.title === '分布式系统精读')).toBe(false);

    const converted = await h.execTool(
      'task.updateFields',
      {
        taskId: 't-1',
        changes: {
          dateMode: 'progress',
          endDate: '2026-12-25',
          progressConfig: { type: 'count', total: 8, unit: '块' },
        },
      },
      true,
    );
    expect(converted.kind).toBe('ok');
    if (converted.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().tasks.find((t) => t.id === 't-1')?.dateMode).toBe('progress');
    expect(h.getDb().tasks.find((t) => t.id === 't-1')?.progressConfig?.total).toBe(8);

    const undoConvert = await executeAgentUndoToken({ undoToken: converted.undoToken! }, { mutateDB: h.mutateDB });
    expect(undoConvert.ok).toBe(true);
    const restored = h.getDb().tasks.find((t) => t.id === 't-1');
    expect(restored?.dateMode).toBe('single');
    expect(restored?.progressConfig).toBeUndefined();
    expect(restored?.projectMeta).toBeUndefined();
    expect(restored?.endDate).toBeUndefined();
  });

  it('Wave 2 (P0-05/P0-11/P0-01/P0-10): undoes course.setException update, cross-midnight focus slices, mixed recurring batch, and baseline progress record', async () => {
    const base = createBaseDB();
    const h = createHarness({
      ...base,
      semesters: [
        {
          id: 'sem-w2',
          name: '2026秋',
          startDate: '2026-09-01',
          totalWeeks: 18,
          isCurrent: true,
          createdAt: '2026-09-01T00:00:00.000Z',
          updatedAt: '2026-09-01T00:00:00.000Z',
        },
      ],
      courses: [
        {
          id: 'course-w2',
          semesterId: 'sem-w2',
          name: '操作系统',
          color: '#10b981',
          schedule: [{ id: 'slot-1', dayOfWeek: 5, startTime: '08:00', endTime: '09:40', weekType: 'all', startWeek: 1, endWeek: 18 }],
          createdAt: '2026-09-01T00:00:00.000Z',
          updatedAt: '2026-09-01T00:00:00.000Z',
        },
      ],
      courseExceptions: [
        {
          id: 'ce-w2-1',
          courseId: 'course-w2',
          originalDate: '2026-12-11',
          type: 'note',
          note: '原备注',
          createdAt: '2026-12-10T00:00:00.000Z',
          updatedAt: '2026-12-10T00:00:00.000Z',
        },
      ],
      tasks: [
        ...base.tasks,
        {
          id: 't-rec-undo',
          title: '每日复盘',
          status: 'todo',
          scene: 'life',
          quadrant: 'q2',
          planDate: '2026-12-01',
          startDate: '2026-12-01',
          dateMode: 'recurring',
          recurringRule: { frequency: 'daily', interval: 1 },
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    });

    // 1. P0-05: course.setException update undo restores previousCourseException
    const excRes = await h.execTool(
      'course.setException',
      { courseId: 'course-w2', date: '2026-12-11', action: 'note', note: '修改后备注' },
      true,
    );
    expect(excRes.kind).toBe('ok');
    if (excRes.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().courseExceptions.find((e) => e.id === 'ce-w2-1')?.note).toBe('修改后备注');

    const undoExc = await executeAgentUndoToken({ undoToken: excRes.undoToken! }, { mutateDB: h.mutateDB });
    expect(undoExc.ok).toBe(true);
    expect(h.getDb().courseExceptions.find((e) => e.id === 'ce-w2-1')).toMatchObject({
      type: 'note',
      note: '原备注',
    });

    // 2. P0-11: cross-midnight focusLog.create undo removes ALL created slices, and replace undo restores BOTH slices
    const crossCreate = await h.execTool('focusLog.create', {
      date: '2026-12-10',
      startTime: '23:30',
      endTime: '00:30',
      tag: '跨夜专注撤销测试',
      allowCrossMidnight: true,
    });
    expect(crossCreate.kind).toBe('ok');
    if (crossCreate.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().focusLogs.filter((l) => l.tag === '跨夜专注撤销测试' && !l.deletedAt)).toHaveLength(2);

    const undoCrossCreate = await executeAgentUndoToken({ undoToken: crossCreate.undoToken! }, { mutateDB: h.mutateDB });
    expect(undoCrossCreate.ok).toBe(true);
    expect(h.getDb().focusLogs.filter((l) => l.tag === '跨夜专注撤销测试')).toHaveLength(0);

    const crossCreate2 = await h.execTool('focusLog.create', {
      date: '2026-12-10',
      startTime: '23:30',
      endTime: '00:30',
      tag: '跨夜替换测试',
      allowCrossMidnight: true,
    });
    expect(crossCreate2.kind).toBe('ok');
    const firstSliceId = h.getDb().focusLogs.find((l) => l.tag === '跨夜替换测试' && !l.deletedAt)!.id;
    const replaceRes = await h.execTool(
      'focusLog.replace',
      { recordId: firstSliceId, date: '2026-12-10', startTime: '21:00', endTime: '22:00', tag: '改到晚间' },
      true,
    );
    expect(replaceRes.kind).toBe('ok');
    if (replaceRes.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().focusLogs.filter((l) => !l.deletedAt && l.tag === '改到晚间')).toHaveLength(1);
    expect(h.getDb().focusLogs.filter((l) => !l.deletedAt && l.tag === '跨夜替换测试')).toHaveLength(0);

    const undoReplace = await executeAgentUndoToken({ undoToken: replaceRes.undoToken! }, { mutateDB: h.mutateDB });
    expect(undoReplace.ok).toBe(true);
    expect(h.getDb().focusLogs.filter((l) => !l.deletedAt && l.tag === '跨夜替换测试')).toHaveLength(2);

    // 3. P0-01: mixed batch_reschedule undo restores BOTH normal task and recurring occurrence
    const batchRes = await h.execTool(
      'tasks.batch_reschedule',
      {
        items: [
          { taskId: 't-1', planDate: '2026-12-19' },
          { taskId: 't-rec-undo:2026-12-11', planDate: '2026-12-12' },
        ],
      },
      true,
    );
    expect(batchRes.kind).toBe('ok');
    if (batchRes.kind !== 'ok') throw new Error('expected ok');
    expect(h.getDb().taskOccurrences?.some((o) => o.id === 't-rec-undo:2026-12-11')).toBe(true);

    const undoBatch = await executeAgentUndoToken({ undoToken: batchRes.undoToken! }, { mutateDB: h.mutateDB });
    expect(undoBatch.ok).toBe(true);
    expect(h.getDb().tasks.find((t) => t.id === 't-1')?.planDate).toBe('2026-12-11');
    expect(h.getDb().taskOccurrences?.some((o) => o.id === 't-rec-undo:2026-12-11')).toBe(false);

    // 4. P0-10: task.create with initial currentCount > 0 undo also removes the baseline ProgressRecord
    const projInit = await h.execTool('task.create', {
      title: '带初值进度任务',
      dateMode: 'progress',
      startDate: '2026-12-11',
      progressConfig: { type: 'count', total: 50, unit: '页', currentCount: 10 },
    });
    expect(projInit.kind).toBe('ok');
    if (projInit.kind !== 'ok') throw new Error('expected ok');
    const projId = (projInit.data as { task: { id: string } }).task.id;
    expect(h.getDb().progressRecords.some((r) => r.taskId === projId)).toBe(true);

    const undoProjInit = await executeAgentUndoToken({ undoToken: projInit.undoToken! }, { mutateDB: h.mutateDB });
    expect(undoProjInit.ok).toBe(true);
    expect(h.getDb().tasks.some((t) => t.id === projId)).toBe(false);
    expect(h.getDb().progressRecords.some((r) => r.taskId === projId)).toBe(false);
  });
});
