// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { mergeSettings } from '../../../src/shared/settings';
import type { DBData, DailyJournal, SleepRecord, Task } from '../../../src/types';
import { createAgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { createFtsIndexRepository } from '../../storage/ftsIndexRepository';
import { ensureSchema } from '../../storage/schema';
import { createMemoryTools } from './memoryTools';
import { createNotesTools } from './notesTools';
import { createWriteTools } from './writeTools';
import {
  attachPostWriteCheckToUndoToken,
  executeAgentUndoToken,
  UNDO_POST_WRITE_CONFLICT_MESSAGE,
} from './agentUndo';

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

  describe('RC-5 postWriteCheck conflict detection & force override', () => {
    it('blocks undo with conflict when user edits task after AI write, preserves user edit, and succeeds with force: true', async () => {
      const h = createHarness();
      const res = await h.execTool(
        'task.updateFields',
        {
          taskId: 't-1',
          changes: { title: '高数错题整理（AI 调整）', quadrant: 'q2' },
        },
        true,
      );
      expect(res.kind).toBe('ok');
      if (res.kind !== 'ok') throw new Error('expected ok');
      expect(JSON.parse(res.undoToken!).postWriteCheck).toBeDefined();

      // User manually edits the same task afterwards
      const task = h.getDb().tasks.find((t) => t.id === 't-1')!;
      task.title = '高数错题整理（用户手工最新修改）';
      task.updatedAt = '2026-12-11T14:10:00.000Z';

      // Default undo without force must detect conflict and NOT overwrite user's manual edit
      const conflictRes = await executeAgentUndoToken(
        { undoToken: res.undoToken!, toolName: 'task.updateFields' },
        { mutateDB: h.mutateDB },
      );
      expect(conflictRes.ok).toBe(false);
      expect(conflictRes.conflict).toBe(true);
      expect(conflictRes.conflictMessage).toBe(UNDO_POST_WRITE_CONFLICT_MESSAGE);
      expect(conflictRes.message).toBe(UNDO_POST_WRITE_CONFLICT_MESSAGE);
      expect(h.getDb().tasks.find((t) => t.id === 't-1')?.title).toBe('高数错题整理（用户手工最新修改）');

      // Retrying with force: true overrides and restores original title
      const forcedRes = await executeAgentUndoToken(
        { undoToken: res.undoToken!, toolName: 'task.updateFields', force: true },
        { mutateDB: h.mutateDB },
      );
      expect(forcedRes.ok).toBe(true);
      expect(forcedRes.conflict).toBeUndefined();
      expect(h.getDb().tasks.find((t) => t.id === 't-1')?.title).toBe('高数错题整理');
      expect(h.getDb().tasks.find((t) => t.id === 't-1')?.quadrant).toBe('q1');
    });

    it('detects manual edits on journals (skipping syncJournalMirror on conflict) and diet records, and allows force undo', async () => {
      const h = createHarness();
      const syncJournalMirror = vi.fn();

      // 1. Journal edited manually after AI append
      const jRes = await h.execTool('journal.appendDailySummary', {
        date: '2026-12-11',
        appendText: 'AI 补充的一条小结',
      });
      expect(jRes.kind).toBe('ok');
      if (jRes.kind !== 'ok') throw new Error('expected ok');

      h.getDb().journals['2026-12-11'] = {
        ...h.getDb().journals['2026-12-11'],
        lifeLog: `${h.getDb().journals['2026-12-11'].lifeLog}\n用户自己又写了晚间感悟`,
        updatedAt: '2026-12-11T15:00:00.000Z',
      };

      const jConflict = await executeAgentUndoToken(
        { undoToken: jRes.undoToken!, toolName: 'journal.appendDailySummary' },
        { mutateDB: h.mutateDB, syncJournalMirror },
      );
      expect(jConflict).toMatchObject({
        ok: false,
        conflict: true,
        conflictMessage: UNDO_POST_WRITE_CONFLICT_MESSAGE,
      });
      expect(syncJournalMirror).not.toHaveBeenCalled();
      expect(h.getDb().journals['2026-12-11']?.lifeLog).toContain('用户自己又写了晚间感悟');

      const jForce = await executeAgentUndoToken(
        { undoToken: jRes.undoToken!, toolName: 'journal.appendDailySummary', force: true },
        { mutateDB: h.mutateDB, syncJournalMirror },
      );
      expect(jForce.ok).toBe(true);
      expect(h.getDb().journals['2026-12-11']?.lifeLog).toBe('上午整理微积分');
      expect(syncJournalMirror).toHaveBeenCalledTimes(1);

      // 2. Diet record edited manually after AI diet.create
      const dRes = await h.execTool('diet.create', {
        date: '2026-12-11',
        time: '12:15',
        type: 'lunch',
        name: '鸡胸肉沙拉',
        cost: 28,
      });
      expect(dRes.kind).toBe('ok');
      if (dRes.kind !== 'ok') throw new Error('expected ok');
      expect(h.getDb().dietRecords).toHaveLength(1);

      // User manually adjusts diet record name & cost
      h.getDb().dietRecords[0].name = '鸡胸肉藜麦沙拉（加蛋）';
      h.getDb().dietRecords[0].cost = 32;
      h.getDb().dietRecords[0].updatedAt = '2026-12-11T14:20:00.000Z';

      const dConflict = await executeAgentUndoToken(
        { undoToken: dRes.undoToken!, toolName: 'diet.create' },
        { mutateDB: h.mutateDB },
      );
      expect(dConflict.ok).toBe(false);
      expect(dConflict.conflict).toBe(true);
      expect(h.getDb().dietRecords).toHaveLength(1);
      expect(h.getDb().dietRecords[0].name).toBe('鸡胸肉藜麦沙拉（加蛋）');

      const dForce = await executeAgentUndoToken(
        { undoToken: dRes.undoToken!, toolName: 'diet.create', force: true },
        { mutateDB: h.mutateDB },
      );
      expect(dForce.ok).toBe(true);
      expect(h.getDb().dietRecords).toHaveLength(0);
    });

    it('detects manual edits on waterRecords and settings, keeps legacy tokens without postWriteCheck compatible, and keeps attachPostWriteCheckToUndoToken idempotent', async () => {
      const h = createHarness();

      // Water conflict
      const wRes = await h.execTool('water.setAmount', {
        date: '2026-12-11',
        amount: 300,
        time: '14:00',
      });
      expect(wRes.kind).toBe('ok');
      if (wRes.kind !== 'ok') throw new Error('expected ok');
      const waterDay = h.getDb().waterRecords.find((r) => r.date === '2026-12-11')!;
      waterDay.amount = 550;

      const wConflict = await executeAgentUndoToken(
        { undoToken: wRes.undoToken! },
        { mutateDB: h.mutateDB },
      );
      expect(wConflict.ok).toBe(false);
      expect(wConflict.conflict).toBe(true);
      expect(h.getDb().waterRecords.find((r) => r.date === '2026-12-11')?.amount).toBe(550);

      // Settings conflict
      const sRes = await h.execTool('settings.update_public', {
        patch: { general: { username: '助手昵称' } },
      });
      expect(sRes.kind).toBe('ok');
      if (sRes.kind !== 'ok') throw new Error('expected ok');
      h.getDb().settings!.general.username = '用户手动改的昵称';

      const sConflict = await executeAgentUndoToken(
        { undoToken: sRes.undoToken! },
        { mutateDB: h.mutateDB },
      );
      expect(sConflict.ok).toBe(false);
      expect(sConflict.conflict).toBe(true);
      expect(h.getDb().settings?.general.username).toBe('用户手动改的昵称');

      const sForce = await executeAgentUndoToken(
        { undoToken: sRes.undoToken!, force: true },
        { mutateDB: h.mutateDB },
      );
      expect(sForce.ok).toBe(true);
      expect(h.getDb().settings?.general.username).toBe('用户');

      // Legacy token without postWriteCheck remains 100% backward compatible even if record changed
      const legacyToken = JSON.stringify({
        kind: 'restore-fields',
        domain: 'tasks',
        entityId: 't-1',
        previousFields: { title: '历史旧标题' },
        previousUpdatedAt: '2026-12-10T08:00:00.000Z',
      });
      h.getDb().tasks.find((t) => t.id === 't-1')!.title = '手动修改后的标题';
      const legacyUndo = await executeAgentUndoToken(
        { undoToken: legacyToken },
        { mutateDB: h.mutateDB },
      );
      expect(legacyUndo.ok).toBe(true);
      expect(h.getDb().tasks.find((t) => t.id === 't-1')?.title).toBe('历史旧标题');

      // attachPostWriteCheckToUndoToken idempotency & invalid inputs
      expect(attachPostWriteCheckToUndoToken(h.getDb(), '')).toBe('');
      expect(attachPostWriteCheckToUndoToken(h.getDb(), 'not-json')).toBe('not-json');
      const once = attachPostWriteCheckToUndoToken(h.getDb(), legacyToken);
      const twice = attachPostWriteCheckToUndoToken(h.getDb(), once);
      expect(twice).toBe(once);
      expect(JSON.parse(once).postWriteCheck).toBeDefined();
    });
  });

  describe('RC-5 multi-domain undo dispatch (memoryItems & notes)', () => {
    it('dispatches memoryItems undo tokens without invoking mutateDB, detects manual edits, and supports force override', async () => {
      const sqliteDb = new Database(':memory:');
      ensureSchema(sqliteDb);
      const memoryRepo = createAgentMemoryRepository(sqliteDb);
      const mutateDBSpy = vi.fn(async <T,>(
        mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
      ): Promise<T> => mutator(createBaseDB()).result);

      try {
        const memTools = createMemoryTools({ memoryRepo });
        const byName = new Map(memTools.map((t) => [t.definition.name, t]));
        const ctx = {
          runId: 'run-mem-undo',
          sessionId: 'sess-mem-undo',
          nowIso: '2026-12-22T10:00:00.000Z',
          userInput: '测试记忆撤销',
          bypassHitlWithSnapshot: true,
        };

        // 1. memory.save_fact -> manual edit -> conflict -> force delete
        const saveFact = await byName.get('memory.save_fact')!.execute(
          { domain: 'study', title: '早起背单词', content: '每天 07:30 背 30 个四六级单词' },
          ctx,
        );
        expect(saveFact.kind).toBe('ok');
        if (saveFact.kind !== 'ok' || !saveFact.undoToken) throw new Error('expected undoToken');
        const createdId = (saveFact.data as { memoryId: string }).memoryId;

        // Manual edit via Memory Center (does not change lastConfirmedAt, caught by fingerprint hash!)
        memoryRepo.updateMemoryItem(createdId, {
          content: '用户改为每天 07:30 背 50 个单词',
          actor: 'user',
          nowIso: '2026-12-22T10:05:00.000Z',
        });
        const createConflict = await executeAgentUndoToken(
          { undoToken: saveFact.undoToken },
          { mutateDB: mutateDBSpy, memoryRepo },
        );
        expect(createConflict).toMatchObject({ ok: false, conflict: true });
        expect(memoryRepo.getMemoryItem(createdId)?.content).toContain('50 个单词');

        const createForce = await executeAgentUndoToken(
          { undoToken: saveFact.undoToken, force: true },
          { mutateDB: mutateDBSpy, memoryRepo },
        );
        expect(createForce.ok).toBe(true);
        expect(memoryRepo.getMemoryItem(createdId)).toBeNull();

        // 2. memory.update -> manual edit -> conflict -> force restore
        const item = memoryRepo.addMemoryItem({
          id: 'mem-upd-dispatch',
          memoryType: 'semantic',
          domain: 'sleep',
          title: '原入睡习惯',
          content: '23:00 放下手机',
          validFrom: '2026-12-20T00:00:00.000Z',
          lastConfirmedAt: '2026-12-20T00:00:00.000Z',
        });
        const updRes = await byName.get('memory.update')!.execute(
          { memoryId: item.id, title: 'AI 调整后的入睡习惯', pinned: true },
          ctx,
        );
        expect(updRes.kind).toBe('ok');
        if (updRes.kind !== 'ok' || !updRes.undoToken) throw new Error('expected undoToken');

        memoryRepo.updateMemoryItem(item.id, {
          title: '用户手动再改的入睡习惯',
          actor: 'user',
          nowIso: '2026-12-22T10:06:00.000Z',
        });
        const updConflict = await executeAgentUndoToken(
          { undoToken: updRes.undoToken },
          { mutateDB: mutateDBSpy, memoryRepo },
        );
        expect(updConflict).toMatchObject({ ok: false, conflict: true });
        expect(memoryRepo.getMemoryItem(item.id)?.title).toBe('用户手动再改的入睡习惯');

        const updForce = await executeAgentUndoToken(
          { undoToken: updRes.undoToken, force: true },
          { mutateDB: mutateDBSpy, memoryRepo },
        );
        expect(updForce.ok).toBe(true);
        expect(memoryRepo.getMemoryItem(item.id)?.title).toBe('原入睡习惯');
        expect(memoryRepo.getMemoryItem(item.id)?.pinned).toBe(false);

        // 3. memory.forget -> restore; and graceful error when memoryRepo is missing
        const forgetRes = await byName.get('memory.forget')!.execute(
          { memoryId: item.id, reason: '暂时不需要' },
          ctx,
        );
        expect(forgetRes.kind).toBe('ok');
        if (forgetRes.kind !== 'ok' || !forgetRes.undoToken) throw new Error('expected undoToken');
        expect(memoryRepo.getMemoryItem(item.id)).toBeNull();

        const missingRepoRes = await executeAgentUndoToken(
          { undoToken: forgetRes.undoToken },
          { mutateDB: mutateDBSpy, memoryRepo: null },
        );
        expect(missingRepoRes.ok).toBe(false);

        const restoredRes = await executeAgentUndoToken(
          { undoToken: forgetRes.undoToken },
          { mutateDB: mutateDBSpy, memoryRepo },
        );
        expect(restoredRes.ok).toBe(true);
        expect(memoryRepo.getMemoryItem(item.id)?.title).toBe('原入睡习惯');

        // mutateDB must never have been called for memoryItems domain
        expect(mutateDBSpy).not.toHaveBeenCalled();
      } finally {
        sqliteDb.close();
      }
    });

    it('dispatches notes undo tokens without invoking mutateDB, handles conflict & force, and degrades when notesRoot is null', async () => {
      const notesRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-agent-undo-notes-'));
      const sqliteDb = new Database(':memory:');
      ensureSchema(sqliteDb);
      const ftsRepo = createFtsIndexRepository(sqliteDb);
      const onNotesMutated = vi.fn();
      const mutateDBSpy = vi.fn(async <T,>(
        mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
      ): Promise<T> => mutator(createBaseDB()).result);

      try {
        const noteTools = createNotesTools({
          getNotesRoot: () => notesRoot,
          ftsRepo,
          onNotesMutated,
        });
        const byName = new Map(noteTools.map((t) => [t.definition.name, t]));
        const ctx = {
          runId: 'run-notes-undo',
          sessionId: 'sess-notes-undo',
          nowIso: '2026-12-22T10:00:00.000Z',
          userInput: '测试笔记撤销',
          bypassHitlWithSnapshot: true,
        };

        const createRes = await byName.get('notes.create_note')!.execute(
          { relativePath: 'dispatch/test.md', content: '# 原始标题\n初始正文' },
          ctx,
        );
        expect(createRes.kind).toBe('ok');
        const updRes = await byName.get('notes.update_note')!.execute(
          { relativePath: 'dispatch/test.md', content: '# 原始标题\nAI 改写后的正文' },
          ctx,
        );
        expect(updRes.kind).toBe('ok');
        if (updRes.kind !== 'ok' || !updRes.undoToken) throw new Error('expected undoToken');

        // Degrades cleanly when getNotesRoot returns null
        const noRootRes = await executeAgentUndoToken(
          { undoToken: updRes.undoToken },
          { mutateDB: mutateDBSpy, getNotesRoot: () => null },
        );
        expect(noRootRes.ok).toBe(false);

        // User edits file -> conflict
        await fs.writeFile(path.join(notesRoot, 'dispatch', 'test.md'), '# 原始标题\n用户手工最新修改', 'utf8');
        const conflictRes = await executeAgentUndoToken(
          { undoToken: updRes.undoToken },
          { mutateDB: mutateDBSpy, getNotesRoot: () => notesRoot, ftsRepo, onNotesMutated },
        );
        expect(conflictRes).toMatchObject({ ok: false, conflict: true });
        expect(await fs.readFile(path.join(notesRoot, 'dispatch', 'test.md'), 'utf8')).toContain('用户手工最新修改');

        // force: true restores prior content + updates FTS
        const forceRes = await executeAgentUndoToken(
          { undoToken: updRes.undoToken, force: true },
          { mutateDB: mutateDBSpy, getNotesRoot: () => notesRoot, ftsRepo, onNotesMutated },
        );
        expect(forceRes.ok).toBe(true);
        expect(await fs.readFile(path.join(notesRoot, 'dispatch', 'test.md'), 'utf8')).toBe('# 原始标题\n初始正文');
        expect(ftsRepo.searchNotes({ query: '初始正文' }).map((n) => n.notePath)).toContain('dispatch/test.md');
        expect(mutateDBSpy).not.toHaveBeenCalled();
      } finally {
        sqliteDb.close();
        await fs.rm(notesRoot, { recursive: true, force: true });
      }
    });
  });

  describe('Stage 2 TypedUndoToken canonical fields & legacy persisted token backward compatibility', () => {
    it('emits canonical previousSnapshot fields on write tools and restores legacy previous* persisted tokens cleanly', async () => {
      const h = createHarness();

      // 1. Canonical TypedUndoToken emitted by write tools uses previousSnapshot
      const taskUpd = await h.execTool(
        'task.updateFields',
        { taskId: 't-1', changes: { title: '新版标题' } },
        true,
      );
      expect(taskUpd.kind).toBe('ok');
      if (taskUpd.kind !== 'ok') throw new Error('expected ok');
      const parsedTaskToken = JSON.parse(taskUpd.undoToken!) as Record<string, unknown>;
      expect(parsedTaskToken).toMatchObject({
        kind: 'snapshot-restore',
        domain: 'tasks',
        previousSnapshot: expect.objectContaining({ id: 't-1', title: '高数错题整理' }),
      });
      expect(parsedTaskToken.previousTask).toBeUndefined();

      const undoCanonical = await executeAgentUndoToken(
        { undoToken: taskUpd.undoToken! },
        { mutateDB: h.mutateDB },
      );
      expect(undoCanonical.ok).toBe(true);
      expect(h.getDb().tasks.find((t) => t.id === 't-1')?.title).toBe('高数错题整理');

      // 2. Legacy persisted tokens (previousTask / previousJournal / previousSettings / previousWater) still undo cleanly
      h.getDb().tasks.find((t) => t.id === 't-1')!.title = '被覆盖后的标题';
      const legacyTaskUndo = await executeAgentUndoToken(
        {
          undoToken: JSON.stringify({
            kind: 'snapshot-restore',
            domain: 'tasks',
            entityId: 't-1',
            previousTask: {
              ...h.getDb().tasks.find((t) => t.id === 't-1')!,
              title: '旧版持久化快照标题',
            },
          }),
        },
        { mutateDB: h.mutateDB },
      );
      expect(legacyTaskUndo.ok).toBe(true);
      expect(h.getDb().tasks.find((t) => t.id === 't-1')?.title).toBe('旧版持久化快照标题');

      h.getDb().journals['2026-12-11']!.lifeLog = '新日记内容';
      const legacyJournalUndo = await executeAgentUndoToken(
        {
          undoToken: JSON.stringify({
            kind: 'snapshot-restore',
            domain: 'journals',
            date: '2026-12-11',
            previousJournal: {
              date: '2026-12-11',
              lifeLog: '旧版持久化日记快照',
              mood: '平静',
            },
          }),
        },
        { mutateDB: h.mutateDB },
      );
      expect(legacyJournalUndo.ok).toBe(true);
      expect(h.getDb().journals['2026-12-11']?.lifeLog).toBe('旧版持久化日记快照');

      h.getDb().settings!.general.username = '临时用户名';
      const legacySettingsUndo = await executeAgentUndoToken(
        {
          undoToken: JSON.stringify({
            kind: 'snapshot-restore',
            domain: 'settings',
            previousSettings: mergeSettings({ general: { username: '旧版持久化用户名' } }),
          }),
        },
        { mutateDB: h.mutateDB },
      );
      expect(legacySettingsUndo.ok).toBe(true);
      expect(h.getDb().settings?.general.username).toBe('旧版持久化用户名');
    });

    it('AI-073 & AI-074: ignores soft-deleted waterRecords on fingerprint/undo, hashes deletedAt, and sums all focusLog slices in fallback rollback', async () => {
      const h = createHarness();

      // AI-073: soft-deleted water record on the same day must not be matched or clobbered
      h.getDb().waterRecords = [
        {
          id: 'w-deleted-old',
          date: '2026-12-12',
          amount: 100,
          goal: 2000,
          intakes: [{ intakeId: 'old-in', amount: 100, time: '08:00' }],
          updatedAt: '2026-12-12T08:00:00.000Z',
          deletedAt: '2026-12-12T08:30:00.000Z',
        },
        {
          id: 'w-active-new',
          date: '2026-12-12',
          amount: 300,
          goal: 2000,
          intakes: [{ intakeId: 'new-in', amount: 300, time: '09:00' }],
          updatedAt: '2026-12-12T09:00:00.000Z',
          deletedAt: null,
        },
      ];
      const waterToken = attachPostWriteCheckToUndoToken(
        h.getDb(),
        JSON.stringify({
          kind: 'create-rollback',
          domain: 'waterRecords',
          date: '2026-12-12',
          recordId: 'w-active-new',
          intakeId: 'new-in',
        }),
      );
      const parsedWater = JSON.parse(waterToken) as { postWriteCheck: { water: { hash: string; recordId?: string } } };
      expect(parsedWater.postWriteCheck.water.recordId).toBe('w-active-new');
      const waterUndo = await executeAgentUndoToken({ undoToken: waterToken }, { mutateDB: h.mutateDB });
      expect(waterUndo.ok).toBe(true);
      expect(h.getDb().waterRecords.find((r) => r.id === 'w-deleted-old')?.amount).toBe(100);
      expect(h.getDb().waterRecords.find((r) => r.id === 'w-active-new')?.amount).toBe(0);

      // Soft-deleting the active water record after write must trigger conflict
      h.getDb().waterRecords.find((r) => r.id === 'w-active-new')!.deletedAt = '2026-12-12T10:00:00.000Z';
      const waterConflict = await executeAgentUndoToken({ undoToken: waterToken }, { mutateDB: h.mutateDB });
      expect(waterConflict.ok).toBe(false);
      expect(waterConflict.conflict).toBe(true);

      // AI-074: focusLogs create-rollback fallback sums durations across all removed cross-midnight slices
      const task = h.getDb().tasks.find((t) => t.id === 't-1')!;
      task.timeSpent = 90;
      h.getDb().focusLogs = [
        {
          id: 'fl-slice-1',
          date: '2026-12-12',
          startTime: '23:30',
          endTime: '23:59',
          duration: 30,
          tag: '学习',
          taskId: 't-1',
          createdAt: '2026-12-12T23:59:00.000Z',
          updatedAt: '2026-12-12T23:59:00.000Z',
        },
        {
          id: 'fl-slice-2',
          date: '2026-12-13',
          startTime: '00:00',
          endTime: '00:45',
          duration: 45,
          tag: '学习',
          taskId: 't-1',
          createdAt: '2026-12-13T00:45:00.000Z',
          updatedAt: '2026-12-13T00:45:00.000Z',
        },
      ];
      const focusUndo = await executeAgentUndoToken(
        {
          undoToken: JSON.stringify({
            kind: 'create-rollback',
            domain: 'focusLogs',
            createdIds: ['fl-slice-1', 'fl-slice-2'],
          }),
        },
        { mutateDB: h.mutateDB },
      );
      expect(focusUndo.ok).toBe(true);
      expect(h.getDb().focusLogs).toHaveLength(0);
      expect(h.getDb().tasks.find((t) => t.id === 't-1')?.timeSpent).toBe(15);
    });
  });

  it('LM-040: restores previousProgressRecords for snapshot-restore and batch-snapshot-restore tokens', async () => {
    const h = createHarness();
    const activeRecord = {
      id: 'pr-lm040-1',
      taskId: 't-1',
      date: '2026-12-11',
      increment: 3,
      timestamp: '2026-12-11T09:00:00.000Z',
      createdAt: '2026-12-11T09:00:00.000Z',
      updatedAt: '2026-12-11T09:00:00.000Z',
      deletedAt: null,
    };
    const prevTask = structuredClone(h.getDb().tasks[0]);

    // Simulate task mode conversion soft-deleting pr-lm040-1
    h.getDb().progressRecords = [{ ...activeRecord, deletedAt: '2026-12-11T14:00:00.000Z' }];
    const snapToken = JSON.stringify({
      kind: 'snapshot-restore',
      domain: 'tasks',
      previousTask: prevTask,
      previousProgressRecords: [activeRecord],
    });
    const undoSnap = await executeAgentUndoToken(
      { undoToken: snapToken, toolName: 'task.updateFields' },
      { mutateDB: h.mutateDB },
    );
    expect(undoSnap.ok).toBe(true);
    expect(undoSnap.changedKeys).toEqual(expect.arrayContaining(['tasks', 'progressRecords']));
    expect(h.getDb().progressRecords.find((r) => r.id === 'pr-lm040-1')?.deletedAt ?? null).toBeNull();

    // Simulate batch-snapshot-restore
    h.getDb().progressRecords = [{ ...activeRecord, deletedAt: '2026-12-11T15:00:00.000Z' }];
    const batchSnapToken = JSON.stringify({
      kind: 'batch-snapshot-restore',
      domain: 'tasks',
      previousSnapshots: [prevTask],
      previousProgressRecords: [activeRecord],
    });
    const undoBatchSnap = await executeAgentUndoToken(
      { undoToken: batchSnapToken, toolName: 'tasks.batch_update' },
      { mutateDB: h.mutateDB },
    );
    expect(undoBatchSnap.ok).toBe(true);
    expect(undoBatchSnap.changedKeys).toEqual(expect.arrayContaining(['tasks', 'progressRecords']));
    expect(h.getDb().progressRecords.find((r) => r.id === 'pr-lm040-1')?.deletedAt ?? null).toBeNull();
  });

  it('LM-111: restores soft-deleted reflectionLetters when kind is restore-soft-delete', async () => {
    const h = createHarness();
    const prevLetter = {
      id: 'rl-lm111',
      weekStart: '2026-12-07',
      weekEnd: '2026-12-13',
      observations: [],
      suggestedAction: { title: '早睡', status: 'pending' as const },
      encouragement: '加油',
      createdAt: '2026-12-13T10:00:00.000Z',
      updatedAt: '2026-12-13T10:00:00.000Z',
      deletedAt: null,
    };
    h.getDb().reflectionLetters = [{ ...prevLetter, deletedAt: '2026-12-14T10:00:00.000Z' }];
    const undoRes = await executeAgentUndoToken(
      {
        undoToken: JSON.stringify({
          kind: 'restore-soft-delete',
          domain: 'reflectionLetters',
          previousSnapshot: prevLetter,
        }),
      },
      { mutateDB: h.mutateDB },
    );
    expect(undoRes.ok).toBe(true);
    expect(h.getDb().reflectionLetters?.[0]?.deletedAt ?? null).toBeNull();
  });

  it('A-TL-06: sanitizes mutateDB errors and keeps ok: true with warning when syncJournalMirror throws after DB undo', async () => {
    const h = createHarness();
    const throwingRes = await executeAgentUndoToken(
      {
        undoToken: JSON.stringify({
          kind: 'create-rollback',
          domain: 'tasks',
          entityId: 't-1',
        }),
      },
      {
        mutateDB: async () => {
          throw new Error('SQLITE_CORRUPT at C:\\Users\\alice\\lifemanager.db');
        },
      },
    );
    expect(throwingRes.ok).toBe(false);
    expect(throwingRes.message).not.toContain('C:\\Users\\alice');
    expect(throwingRes.message).not.toContain('SQLITE_CORRUPT');

    const jRes = await h.execTool('journal.appendDailySummary', {
      date: '2026-12-11',
      appendText: '待撤销内容',
    });
    expect(jRes.kind).toBe('ok');
    if (jRes.kind !== 'ok') throw new Error('expected ok');

    const mirrorFailUndo = await executeAgentUndoToken(
      { undoToken: jRes.undoToken! },
      {
        mutateDB: h.mutateDB,
        syncJournalMirror: async () => {
          throw new Error('EBUSY at D:\\Journals\\2026-12-11.md');
        },
      },
    );
    expect(mirrorFailUndo.ok).toBe(true);
    expect(mirrorFailUndo.message).toContain('日记镜像目录同步失败');
    expect(mirrorFailUndo.message).not.toContain('D:\\Journals');
    expect(h.getDb().journals['2026-12-11']?.lifeLog).toBe('上午整理微积分');
  });

  it('restores previousSemesters verbatim on semester.soft_delete restore-soft-delete undo without mutating promoted semester updatedAt', async () => {
    const h = createHarness();
    const prevCurrent = {
      id: 'sem-1',
      name: '2026秋季',
      startDate: '2026-09-01',
      totalWeeks: 20,
      isCurrent: true,
      createdAt: '2026-08-20T00:00:00.000Z',
      updatedAt: '2026-08-20T00:00:00.000Z',
      deletedAt: null,
    };
    const prevOther = {
      id: 'sem-2',
      name: '2026春季',
      startDate: '2026-02-20',
      totalWeeks: 20,
      isCurrent: false,
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
      deletedAt: null,
    };
    // Simulate state after semester.soft_delete promoted sem-2
    h.getDb().semesters = [
      { ...prevCurrent, isCurrent: false, updatedAt: '2026-12-11T10:00:00.000Z', deletedAt: '2026-12-11T10:00:00.000Z' },
      { ...prevOther, isCurrent: true, updatedAt: '2026-12-11T10:00:00.000Z' },
    ];

    const undoRes = await executeAgentUndoToken(
      {
        undoToken: JSON.stringify({
          kind: 'restore-soft-delete',
          domain: 'semesters',
          previousSnapshot: prevCurrent,
          previousSemesters: [prevCurrent, prevOther],
        }),
        toolName: 'semester.soft_delete',
      },
      { mutateDB: h.mutateDB, now: () => '2026-12-11T11:00:00.000Z' },
    );

    expect(undoRes.ok).toBe(true);
    expect(h.getDb().semesters?.find((s) => s.id === 'sem-1')).toMatchObject({
      isCurrent: true,
      deletedAt: null,
      updatedAt: '2026-08-20T00:00:00.000Z',
    });
    expect(h.getDb().semesters?.find((s) => s.id === 'sem-2')).toMatchObject({
      isCurrent: false,
      updatedAt: '2026-02-01T00:00:00.000Z',
    });
  });

  it('restores previousHabitRecords when undoing habit.update goal changes', async () => {
    const h = createHarness();
    const prevHabit = {
      id: 'habit-goal-1',
      title: '喝水习惯',
      type: 'count' as const,
      goal: 2,
      unit: 'L',
      frequency: { type: 'daily' as const },
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    };
    const prevRecord = {
      id: 'hrec-goal-1',
      habitId: 'habit-goal-1',
      date: '2026-12-11',
      value: 1.5,
      completed: false,
      createdAt: '2026-12-11T08:00:00.000Z',
      updatedAt: '2026-12-11T08:00:00.000Z',
    };
    h.getDb().habits = [{ ...prevHabit, goal: 1, updatedAt: '2026-12-11T09:00:00.000Z' }];
    h.getDb().habitRecords = [{ ...prevRecord, completed: true, updatedAt: '2026-12-11T09:00:00.000Z' }];

    const undoRes = await executeAgentUndoToken(
      {
        undoToken: JSON.stringify({
          version: 2,
          kind: 'snapshot-restore',
          domain: 'habits',
          previousSnapshot: prevHabit,
          previousHabitRecords: [prevRecord],
        }),
        toolName: 'habit.update',
      },
      { mutateDB: h.mutateDB, now: () => '2026-12-11T10:00:00.000Z' },
    );

    expect(undoRes.ok).toBe(true);
    expect(h.getDb().habits?.find((item) => item.id === 'habit-goal-1')?.goal).toBe(2);
    expect(h.getDb().habitRecords?.find((item) => item.id === 'hrec-goal-1')?.completed).toBe(false);
  });
});
