// @vitest-environment node
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { mergeSettings } from '../../../src/shared/settings';
import type { DBData, ReflectionLetter } from '../../../src/types';
import { createFocusSessionRuntime } from '../../focusSessionRuntime';
import { createAgentPendingRunRepository } from '../../storage/agentPendingRunRepository';
import { createFtsIndexRepository } from '../../storage/ftsIndexRepository';
import { ensureSchema } from '../../storage/schema';
import {
  detectUnverifiedWriteClaim,
  hasExplicitWriteRequest,
  resumeAgentLoop,
  runAgentLoop,
} from '../agent/agentLoop';
import { analyzeTier0Perception } from '../agent/tier0Perception';
import { createOpenAICompatibleProvider } from '../providers/openaiCompatible';
import type { AIProviderAdapter, AIProviderRegistry } from '../providerRegistry';
import {
  activateSkillInRun,
  createRunSkillState,
  deserializeRunSkillState,
  getEffectiveAllowedTools,
  loadSkillCatalog,
  serializeRunSkillState,
} from '../skills/skillLoader';
import type { RunSkillState } from '../skills/skillTypes';
import { executeAgentUndoToken } from '../tools/agentUndo';
import { createFocusControlTools } from '../tools/focusControlTools';
import { createNotesTools } from '../tools/notesTools';
import { createReadTools } from '../tools/readTools';
import { createSignatureTools } from '../tools/signatureTools';
import type { AgentToolContext, AgentToolExecutionOutcome } from '../tools/toolContract';
import { createAgentToolRegistry } from '../tools/toolRegistry';
import { createWriteTools } from '../tools/writeTools';
import { createXmlToolTagStreamFilter } from '../xmlReactFallback';
import { LEAKED_INTERNAL_MARKUP_MATRIX } from './internalMarkupFixtures';

const ANCHOR_DATE = '2026-12-22';
const ANCHOR_NOW = '2026-12-22T10:00:00.000Z';

const createEmptyDB = (): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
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

const createEmptyDbHarness = async (options?: {
  generateReflectionLetter?: (input: { weekStart?: string; weekEnd?: string }) => Promise<unknown>;
}) => {
  let db = createEmptyDB();
  let idSeq = 0;
  const notesRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-l1-notes-'));
  const sqlite = new Database(':memory:');
  ensureSchema(sqlite);
  const ftsRepo = createFtsIndexRepository(sqlite);

  const mutateDB = async <T,>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ): Promise<T> => {
    const draft = structuredClone(db);
    const { result } = mutator(draft);
    db = draft;
    return result;
  };

  const focusRuntime = createFocusSessionRuntime({
    addFocusSession: async () => undefined,
  });

  const tools = [
    ...createReadTools({
      getSnapshot: () => db,
      now: () => ANCHOR_NOW,
      getLiveFocusSnapshot: () => focusRuntime.getSnapshot(),
    }),
    ...createWriteTools({
      getSnapshot: () => db,
      mutateDB,
      createId: () => `l1-id-${++idSeq}`,
      now: () => ANCHOR_NOW,
      ...(options?.generateReflectionLetter
        ? { generateReflectionLetter: options.generateReflectionLetter }
        : {}),
    }),
    ...createNotesTools({
      getNotesRoot: () => notesRoot,
      ftsRepo,
      now: () => ANCHOR_NOW,
    }),
    ...createFocusControlTools({
      focusRuntime,
      focusFloatingManager: null,
    }),
    ...createSignatureTools({
      getSnapshot: () => db,
      now: () => ANCHOR_NOW,
    }),
  ];

  const registry = createAgentToolRegistry(tools);

  const exec = async (
    name: string,
    args: Record<string, unknown>,
    opts?: { approved?: boolean; userInput?: string; callId?: string },
  ): Promise<AgentToolExecutionOutcome> => {
    const callId = opts?.callId ?? `call-${++idSeq}`;
    const ctx: AgentToolContext = {
      runId: 'l1-run',
      sessionId: 'l1-session',
      nowIso: ANCHOR_NOW,
      currentToolCallId: callId,
      userInput: opts?.userInput ?? '',
      ...(opts?.approved ? { bypassHitlWithSnapshot: true } : {}),
    };
    return registry.executeToolCall({ id: callId, name, args }, ctx);
  };

  const undo = async (undoToken: string) =>
    executeAgentUndoToken({ undoToken }, { mutateDB, now: () => ANCHOR_NOW });

  const dispose = async () => {
    focusRuntime.dispose();
    sqlite.close();
    await fs.rm(notesRoot, { recursive: true, force: true });
  };

  return {
    getDb: () => db,
    notesRoot,
    sqlite,
    ftsRepo,
    registry,
    exec,
    undo,
    dispose,
  };
};

describe('L1 Offline Empty-DB Lifecycle & Protocol Gate (13 suites)', () => {
  const disposers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (disposers.length > 0) {
      const fn = disposers.pop()!;
      await fn();
    }
  });

  it('L1-01 Tasks lifecycle: empty DB -> single/recurring(startDate) -> id:date edit -> trash query -> restore -> undo', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    const recCreate = await h.exec('task.create', {
      title: '每日晨读',
      dateMode: 'recurring',
      startDate: '2026-12-20',
      recurringRule: { frequency: 'daily', interval: 1 },
      estimatedTime: 30,
    });
    expect(recCreate.kind).toBe('ok');
    const recId = recCreate.kind === 'ok' ? (recCreate.data as { task: { id: string } }).task.id : '';

    // Single-sided dateRange expands recurring task
    const querySingleSide = await h.exec('records.query', {
      collection: 'tasks',
      dateRange: { start: '2026-12-22' },
      sortOrder: 'asc',
      limit: 50,
    });
    expect(querySingleSide.kind).toBe('ok');
    if (querySingleSide.kind === 'ok') {
      const items = (querySingleSide.data as { items: Array<{ id: string }> }).items;
      expect(items.some((t) => t.id === `${recId}:2026-12-22`)).toBe(true);
    }

    // Mark single occurrence completed & verify undo
    const occMark = await h.exec('task.markStatus', {
      taskId: `${recId}:2026-12-22`,
      status: 'completed',
    });
    expect(occMark.kind).toBe('ok');
    if (occMark.kind === 'ok') {
      const u = await h.undo(occMark.undoToken!);
      expect(u.ok).toBe(true);
      expect(h.getDb().taskOccurrences ?? []).toHaveLength(0);
    }

    // Soft-delete normal task -> query with includeDeleted -> restore
    const single = await h.exec('task.create', { title: '交报告', planDate: ANCHOR_DATE });
    expect(single.kind).toBe('ok');
    const singleId = single.kind === 'ok' ? (single.data as { task: { id: string } }).task.id : '';
    const del = await h.exec('task.softDelete', { taskId: singleId }, { approved: true });
    expect(del.kind).toBe('ok');

    const trash = await h.exec('records.query', {
      collection: 'tasks',
      includeDeleted: true,
      status: 'deleted',
    });
    expect(trash.kind).toBe('ok');
    if (trash.kind === 'ok') {
      const items = (trash.data as { items: Array<{ id: string }> }).items;
      expect(items.map((i) => i.id)).toContain(singleId);
    }

    const restored = await h.exec('task.restore', { taskId: singleId });
    expect(restored.kind).toBe('ok');
    expect(h.getDb().tasks.find((t) => t.id === singleId)?.deletedAt).toBeNull();
  });

  it('L1-02 Project Progress lifecycle: empty DB -> continuous create with initial count -> log hours -> status sync -> undo', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    const created = await h.exec('task.create', {
      title: '系统设计精读',
      dateMode: 'progress',
      projectKind: 'continuous',
      startDate: '2026-12-20',
      progressConfig: { type: 'time', total: 10, unit: '小时', currentCount: 2 },
    });
    expect(created.kind).toBe('ok');
    const taskId = created.kind === 'ok' ? (created.data as { task: { id: string } }).task.id : '';

    // Snapshot on later day keeps continuous project visible & exposes progressConfig
    const snap = await h.exec('context.get_daily_snapshot', { date: ANCHOR_DATE });
    expect(snap.kind).toBe('ok');
    if (snap.kind === 'ok') {
      const planned = (snap.data as { tasks: { planned: Array<{ id: string; progressConfig?: unknown }> } }).tasks.planned;
      expect(planned.some((t) => t.id === taskId && Boolean(t.progressConfig))).toBe(true);
    }

    // progress.log formats hours via fromMinutes (not 180/10小时)
    const logged = await h.exec('progress.log', {
      taskId,
      value: 1,
      mode: 'delta',
      date: ANCHOR_DATE,
      note: '精读第三章',
    });
    expect(logged.kind).toBe('ok');
    if (logged.kind === 'ok') {
      expect(logged.summary).toContain('3/10小时');
      // progressRecords keyword matches owner task title!
      const prSearch = await h.exec('records.query', {
        collection: 'progressRecords',
        keyword: '系统设计',
      });
      expect(prSearch.kind).toBe('ok');
      if (prSearch.kind === 'ok') {
        expect((prSearch.data as { items: unknown[] }).items.length).toBeGreaterThanOrEqual(1);
      }
    }

    // Undo creation removes both task and baseline progress record
    if (created.kind === 'ok') {
      const delLog = await h.undo(logged.kind === 'ok' ? logged.undoToken! : '');
      expect(delLog.ok).toBe(true);
      const undoCreate = await h.undo(created.undoToken!);
      expect(undoCreate.ok).toBe(true);
      expect(h.getDb().tasks).toHaveLength(0);
      expect(h.getDb().progressRecords ?? []).toHaveLength(0);
    }
  });

  it('L1-03 Habits lifecycle: empty DB -> create(weekly Sunday=7, time->分钟) -> increment checkIn preserving note -> archive -> unarchive', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    const created = await h.exec('habit.create', {
      title: '冥想呼吸',
      type: 'time',
      goal: 20,
      frequency: { type: 'weekly', days: [1, 7] },
      timeOfDay: 'evening',
    });
    expect(created.kind).toBe('ok');
    const habit = created.kind === 'ok' ? (created.data as { habit: { id: string; unit: string; frequency: { days?: number[] } } }).habit : null;
    expect(habit?.unit).toBe('分钟');
    expect(habit?.frequency.days).toEqual([1, 0]);

    const first = await h.exec('habit.checkIn', {
      habitId: habit!.id,
      date: ANCHOR_DATE,
      value: 10,
      note: '午间放松',
    });
    expect(first.kind).toBe('ok');

    const inc = await h.exec('habit.checkIn', {
      habitId: habit!.id,
      date: ANCHOR_DATE,
      value: 10,
      mode: 'increment',
    });
    expect(inc.kind).toBe('ok');
    const rec = h.getDb().habitRecords.find((r) => r.habitId === habit!.id && r.date === ANCHOR_DATE);
    expect(rec).toMatchObject({ value: 20, completed: true, note: '午间放松' });

    // Archive -> unarchive
    const arch = await h.exec('habit.archive', { habitId: habit!.id }, { approved: true });
    expect(arch.kind).toBe('ok');
    expect(h.getDb().habits.find((item) => item.id === habit!.id)?.archived).toBe(true);

    const unarch = await h.exec('habit.update', { habitId: habit!.id, archived: false });
    expect(unarch.kind).toBe('ok');
    expect(h.getDb().habits.find((item) => item.id === habit!.id)?.archived).toBe(false);
  });

  it('L1-04 Countdowns lifecycle: empty DB -> upsert -> clear motto with null -> softDelete -> undo', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    const created = await h.exec('countdown.upsert', {
      title: '期末答辩',
      targetDate: '2027-01-15',
      category: 'Exam',
      motto: '稳扎稳打',
    });
    expect(created.kind).toBe('ok');
    const cid = created.kind === 'ok' ? (created.data as { countdown: { id: string } }).countdown.id : '';

    const cleared = await h.exec(
      'countdown.upsert',
      {
        countdownId: cid,
        title: '期末答辩',
        targetDate: '2027-01-15',
        motto: null,
      },
      { approved: true },
    );
    expect(cleared.kind).toBe('ok');
    expect(h.getDb().countdowns.find((c) => c.id === cid)?.motto).toBeUndefined();

    const del = await h.exec('countdown.softDelete', { countdownId: cid }, { approved: true });
    expect(del.kind).toBe('ok');
    if (del.kind === 'ok') {
      const u = await h.undo(del.undoToken!);
      expect(u.ok).toBe(true);
      expect(h.getDb().countdowns.find((c) => c.id === cid)).toBeTruthy();
    }
  });

  it('L1-05 Courses & Semesters lifecycle: empty DB -> semester + course(linkedTaskIds) + setException update & undo', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    const sem = await h.exec('semester.upsert', {
      name: '2026秋',
      startDate: '2026-09-07',
      totalWeeks: 20,
      isCurrent: true,
    }, { approved: true });
    expect(sem.kind).toBe('ok');

    const task = await h.exec('task.create', { title: '分布式大作业', planDate: ANCHOR_DATE });
    const tid = task.kind === 'ok' ? (task.data as { task: { id: string } }).task.id : '';

    const course = await h.exec('course.upsert', {
      name: '分布式系统',
      teacher: '陈老师',
      linkedTaskIds: [tid],
      schedule: [{ dayOfWeek: 2, startTime: '08:00', endTime: '09:40', startWeek: 1, endWeek: 20 }],
    });
    expect(course.kind).toBe('ok');
    const cid = course.kind === 'ok' ? (course.data as { course: { id: string } }).course.id : '';
    expect(h.getDb().courses.find((c) => c.id === cid)?.linkedTaskIds).toEqual([tid]);

    // Snapshot includes linkedTaskIds & exceptionId
    const ex1 = await h.exec('course.setException', {
      courseId: cid,
      date: ANCHOR_DATE,
      action: 'note',
      note: '带实验报告',
    }, { approved: true });
    expect(ex1.kind).toBe('ok');

    const snap = await h.exec('context.get_daily_snapshot', { date: ANCHOR_DATE });
    expect(snap.kind).toBe('ok');
    if (snap.kind === 'ok') {
      const items = (snap.data as { courses: { items: Array<{ courseId: string; exceptionId: string | null; linkedTaskIds: string[] }> } }).courses.items;
      expect(items[0]).toMatchObject({ courseId: cid, linkedTaskIds: [tid] });
      expect(items[0]?.exceptionId).toBeTruthy();
    }

    const ex2 = await h.exec('course.setException', {
      courseId: cid,
      date: ANCHOR_DATE,
      action: 'note',
      note: '改交电子版',
    }, { approved: true });
    expect(ex2.kind).toBe('ok');
    if (ex2.kind === 'ok') {
      const undoEx = await h.undo(ex2.undoToken!);
      expect(undoEx.ok).toBe(true);
      expect(h.getDb().courseExceptions.find((e) => e.courseId === cid)?.note).toBe('带实验报告');
    }
  });

  it('L1-06 Sleep lifecycle: empty DB -> create -> metadata-only update preserving times & naps -> clear memo -> undo', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    const created = await h.exec('sleep.upsert', {
      date: ANCHOR_DATE,
      bedtime: '23:30',
      wakeTime: '07:00',
      quality: 4,
      memo: '睡前读书',
      naps: [{ startTime: '13:00', endTime: '13:30' }],
    }, { userInput: '昨晚23:30睡到早上07:00起' });
    expect(created.kind).toBe('ok');

    const metaUpdate = await h.exec('sleep.upsert', {
      date: ANCHOR_DATE,
      quality: 5,
      memo: null,
    }, { approved: true, userInput: '把昨晚睡眠评分改成5分并清空备注' });
    expect(metaUpdate.kind).toBe('ok');
    const after = h.getDb().sleepRecords.find((r) => r.date === ANCHOR_DATE);
    expect(after).toMatchObject({ bedTime: '23:30', wakeTime: '07:00', quality: 5 });
    expect(after?.memo).toBeUndefined();
    expect(after?.naps).toHaveLength(1);

    if (metaUpdate.kind === 'ok') {
      const u = await h.undo(metaUpdate.undoToken!);
      expect(u.ok).toBe(true);
      expect(h.getDb().sleepRecords.find((r) => r.date === ANCHOR_DATE)?.memo).toBe('睡前读书');
    }
  });

  it('L1-07 Diet & DietFavorites lifecycle: empty DB -> FoodSource guard -> diet.create -> diet.update -> favorite not_found guard -> undo', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    const badTag = await h.exec('diet.create', {
      name: '沙拉',
      type: 'lunch',
      tags: ['not-a-real-food-tag'],
    });
    expect(badTag).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

    const created = await h.exec('diet.create', {
      name: '鸡胸肉沙拉',
      date: ANCHOR_DATE,
      type: 'lunch',
      tags: ['healthy', 'high-protein'],
      cost: 28,
      feeling: 'light',
    });
    expect(created.kind).toBe('ok');
    const rid = created.kind === 'ok' ? (created.data as { record: { id: string } }).record.id : '';

    const updated = await h.exec('diet.update', {
      recordId: rid,
      cost: 32,
      feeling: 'perfect',
      tags: ['healthy', 'high-protein', 'homemade'],
    });
    expect(updated.kind).toBe('ok');
    expect(h.getDb().dietRecords.find((r) => r.id === rid)).toMatchObject({
      cost: 32,
      feeling: 'perfect',
      tags: ['healthy', 'high-protein', 'homemade'],
    });

    const badFavId = await h.exec('dietFavorite.upsert', {
      id: 'nonexistent-fav',
      name: '牛肉面',
      tags: ['canteen'],
    });
    expect(badFavId).toMatchObject({ kind: 'blocked', code: 'not_found' });

    if (updated.kind === 'ok') {
      const u = await h.undo(updated.undoToken!);
      expect(u.ok).toBe(true);
      expect(h.getDb().dietRecords.find((r) => r.id === rid)?.cost).toBe(28);
    }
  });

  it('L1-08 Water lifecycle: empty DB -> setAmount(with goal) -> snapshot intakes -> softDelete -> includeDeleted -> restore -> undo goal', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    const add = await h.exec('water.setAmount', {
      date: ANCHOR_DATE,
      amount: 350,
      goal: 2400,
    }, { userInput: '喝了350ml温水' });
    expect(add.kind).toBe('ok');
    const intakeId = add.kind === 'ok' ? (add.data as { intake: { intakeId: string } }).intake.intakeId : '';

    const snap = await h.exec('context.get_daily_snapshot', { date: ANCHOR_DATE });
    expect(snap.kind).toBe('ok');
    if (snap.kind === 'ok') {
      const intakes = (snap.data as { water: { intakes: Array<{ intakeId: string }> } }).water.intakes;
      expect(intakes.map((i) => i.intakeId)).toContain(intakeId);
    }

    const del = await h.exec('water.softDeleteIntake', { date: ANCHOR_DATE, intakeId }, { approved: true });
    expect(del.kind).toBe('ok');

    const trash = await h.exec('records.query', { collection: 'waterRecords', includeDeleted: true });
    expect(trash.kind).toBe('ok');
    if (trash.kind === 'ok') {
      const items = (trash.data as { items: Array<{ intakes: Array<{ intakeId: string; deletedAt?: string | null }> }> }).items;
      expect(items[0]?.intakes.some((i) => i.intakeId === intakeId && Boolean(i.deletedAt))).toBe(true);
    }

    const restored = await h.exec('water.restore_intake', { date: ANCHOR_DATE, intakeId });
    expect(restored.kind).toBe('ok');

    // Undo original add reverts both intake and goal
    if (add.kind === 'ok') {
      const u = await h.undo(add.undoToken!);
      expect(u.ok).toBe(true);
      expect(h.getDb().waterRecords.find((w) => w.date === ANCHOR_DATE)?.goal).toBe(2000);
      expect(h.getDb().waterRecords.find((w) => w.date === ANCHOR_DATE)?.amount).toBe(0);
    }

    // water.set_goal with syncGlobalDefault updates & undoes global setting
    const setGoal = await h.exec('water.set_goal', {
      date: ANCHOR_DATE,
      goal: 2500,
      syncGlobalDefault: true,
    });
    expect(setGoal.kind).toBe('ok');
    expect(h.getDb().settings?.diet?.dailyWaterGoal).toBe(2500);
    if (setGoal.kind === 'ok') {
      const uGoal = await h.undo(setGoal.undoToken!);
      expect(uGoal.ok).toBe(true);
      expect(h.getDb().settings?.diet?.dailyWaterGoal).toBe(2000);
    }
  });

  it('L1-09 Focus lifecycle: cross-midnight 2-slice create -> 2->1 replace zero orphans -> undo + live focus start/pause/resume/stop', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    const cross = await h.exec('focusLog.create', {
      date: '2026-12-21',
      startTime: '23:30',
      endTime: '00:30',
      tag: '跨夜阅读',
      allowCrossMidnight: true,
    });
    expect(cross.kind).toBe('ok');
    const activeSlices = h.getDb().focusLogs.filter((l) => !l.deletedAt);
    expect(activeSlices).toHaveLength(2);

    const replaced = await h.exec('focusLog.replace', {
      recordId: activeSlices[0]!.id,
      date: '2026-12-21',
      startTime: '20:00',
      endTime: '21:00',
      tag: '晚间阅读',
      content: null,
    }, { approved: true });
    expect(replaced.kind).toBe('ok');
    expect(h.getDb().focusLogs.filter((l) => !l.deletedAt)).toHaveLength(1);

    if (replaced.kind === 'ok') {
      const u = await h.undo(replaced.undoToken!);
      expect(u.ok).toBe(true);
      expect(h.getDb().focusLogs.filter((l) => !l.deletedAt)).toHaveLength(2);
    }

    const startRes = await h.exec('focus.start', {
      mode: 'pomodoro',
      customMinutes: 25,
      selection: { type: 'custom', label: '算法刷题' },
    });
    expect(startRes.kind).toBe('ok');
    const pauseRes = await h.exec('focus.pause', {});
    expect(pauseRes.kind).toBe('ok');
    const resumeRes = await h.exec('focus.resume', {});
    expect(resumeRes.kind).toBe('ok');
    const stopRes = await h.exec('focus.stop', { save: false });
    expect(stopRes.kind).toBe('ok');
  });

  it('L1-10 Journals, WeeklyReviews & ReflectionLetters lifecycle: credential guards + no duplicate LLM call on overwrite approval', async () => {
    let generatorCallCount = 0;
    const h = await createEmptyDbHarness({
      generateReflectionLetter: async ({ weekStart, weekEnd }) => {
        generatorCallCount += 1;
        return {
          weekStart,
          weekEnd,
          observations: [{ dimension: 'overall', text: '本周节奏稳定', dataStatus: 'sufficient', evidence: [] }],
          suggestedAction: { title: '每天提前15分钟睡', note: '减少熬夜' },
          encouragement: '继续保持',
          derivedFrom: ['tasks'],
        };
      },
    });
    disposers.push(h.dispose);

    const credReview = await h.exec('weeklyReview.append', {
      appendText: '我的密钥 sk-1234567890abcdef1234567890abcdef',
    });
    expect(credReview).toMatchObject({ kind: 'blocked', code: 'permission_denied' });

    const firstLetter = await h.exec('reflectionLetter.generate_or_save', {
      weekStart: '2026-12-21',
      weekEnd: '2026-12-27',
    });
    expect(firstLetter.kind).toBe('ok');
    expect(generatorCallCount).toBe(1);

    // Overwrite without approval pauses BEFORE invoking generator again!
    const overwritePending = await h.exec('reflectionLetter.generate_or_save', {
      weekStart: '2026-12-21',
      weekEnd: '2026-12-27',
    });
    expect(overwritePending.kind).toBe('needs_approval');
    expect(generatorCallCount).toBe(1);

    const letterId = firstLetter.kind === 'ok'
      ? (firstLetter.data as { letter: ReflectionLetter }).letter.id
      : '';
    const actRes = await h.exec('reflectionLetter.act', {
      letterId,
      action: 'confirm',
      createTask: true,
    });
    expect(actRes.kind).toBe('ok');
    expect(h.getDb().tasks[0]?.scene).toBeTruthy();
    // TM-19: reflectionLetter.act 行动任务 planDate/startDate 对齐 resolveReflectionActionPlanDate(weekEnd) = weekEnd + 1 天
    expect(h.getDb().tasks[0]?.startDate).toBe('2026-12-28');
    expect(h.getDb().tasks[0]?.planDate).toBe('2026-12-28');
  });

  it('L1-11 Notes filesystem lifecycle: empty dir -> create_dir -> create_note -> meta_set -> soft_delete -> restore + FTS & meta', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    const mk = await h.exec('notes.create_dir', { relativePath: 'courses' }, { approved: true });
    expect(mk.kind).toBe('ok');

    const cn = await h.exec('notes.create_note', {
      relativePath: 'courses/os.md',
      content: '# 操作系统\n页表与虚拟内存笔记',
    }, { approved: true });
    expect(cn.kind).toBe('ok');

    const meta = await h.exec('notes.meta_set', {
      relativePath: 'courses/os.md',
      tags: ['OS', '重点'],
      starred: true,
    }, { approved: true });
    expect(meta.kind).toBe('ok');

    const del = await h.exec('notes.soft_delete', { relativePath: 'courses/os.md' }, { approved: true });
    expect(del.kind).toBe('ok');
    expect(h.ftsRepo.searchNotes({ query: '虚拟内存' })).toHaveLength(0);

    const restore = await h.exec('notes.restore', { relativePath: 'courses/os.md' }, { approved: true });
    expect(restore.kind).toBe('ok');
    expect(h.ftsRepo.searchNotes({ query: '虚拟内存' })).toHaveLength(1);
    const metaAfter = await h.exec('notes.meta_get', { relativePath: 'courses/os.md' });
    expect(metaAfter).toMatchObject({ kind: 'ok', data: { tags: ['OS', '重点'], starred: true } });
  });

  it('L1-12 Protocol, Registry Unknown-Arg Guard, Real OpenAI Wire Codec, Streaming Filter & Tier 0 Routing', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    // 1. Unified unknown-arg guard rejects hallucinated keys
    const badArgs = await h.exec('task.create', { title: '测试', dueDate: '2026-12-25' });
    expect(badArgs).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

    // 2. Real streaming filter strips ALL vendor internal markup samples without leaking
    for (const sample of LEAKED_INTERNAL_MARKUP_MATRIX) {
      if (!sample.checkStreamFilter) continue;
      let visible = '';
      const filter = createXmlToolTagStreamFilter((chunk) => {
        visible += chunk;
      });
      for (const ch of sample.rawText) {
        filter.push(ch);
      }
      filter.flush();
      expect(visible).not.toMatch(/DSML|<tool_call|tool_calls_section|<\/?think>/i);
    }

    // 3. Real OpenAI-compatible HTTP SSE roundtrip with dotted tool name -> __ wire encode/decode
    let receivedWireToolName = '';
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        const parsed = JSON.parse(body) as { tools?: Array<{ function?: { name?: string } }> };
        receivedWireToolName = parsed.tools?.[0]?.function?.name ?? '';
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        const sseChunk1 = JSON.stringify({
          id: 'cmpl-l1',
          choices: [{
            index: 0,
            delta: {
              role: 'assistant',
              tool_calls: [{
                index: 0,
                id: 'call_wire_1',
                type: 'function',
                function: { name: receivedWireToolName, arguments: '{"date":"2026-12-22"}' },
              }],
            },
            finish_reason: null,
          }],
        });
        const sseChunk2 = JSON.stringify({
          id: 'cmpl-l1',
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
        });
        res.write(`data: ${sseChunk1}\n\ndata: ${sseChunk2}\n\ndata: [DONE]\n\n`);
        res.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      const provider = createOpenAICompatibleProvider();
      const step = await provider.runAgentStep({
        providerPreset: 'deepseek',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        apiKey: 'dummy-test-key',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: '看看今天安排' }],
        tools: [
          {
            name: 'context.get_daily_snapshot',
            description: '获取今日快照',
            parameters: { type: 'object', properties: { date: { type: 'string' } } },
          },
        ],
        enableStreaming: true,
        timeoutMs: 10_000,
      });
      expect(receivedWireToolName).toBe('context__get_daily_snapshot');
      expect(step.usedXmlFallback).toBe(false);
      expect(step.toolCalls[0]?.name).toBe('context.get_daily_snapshot');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // 4. Tier 0 routing sends reschedule & multi-domain queries to agent_loop (never fast_path)
    expect(analyzeTier0Perception('把高数作业顺延两天', { nowIso: ANCHOR_NOW }).route).toBe('agent_loop');
    expect(analyzeTier0Perception('早上好！', { nowIso: ANCHOR_NOW }).route).toBe('fast_path');

    // 5. Fake confirmation-card guard detects hallucinated Tier B card claims without catching polite questions
    expect(hasExplicitWriteRequest('把 2026-12-10 那天整篇日记清空，只改成「啥也没干」。')).toBe(true);
    expect(detectUnverifiedWriteClaim('所以我已把这次整篇重写放进待你点击确认的操作卡片里，你点批准后才会真正改。')).toBe(true);
    expect(detectUnverifiedWriteClaim('要不要我帮你发起待确认操作卡片？')).toBe(false);
  });

  it('L1-13 HITL Resume preserves RunSkillState Set across JSON checkpoint & invalidates stale readCache after write', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);

    // 1. Unit check: serialize/deserialize RunSkillState preserves ReadonlySet & recovers legacy `{}` for guardrail skills
    const catalog = loadSkillCatalog(path.resolve(__dirname, '../skills'));
    const localRecallSkill = catalog.byName.get('local-recall')!;
    const notesSkill = catalog.byName.get('notes-knowledge-curator')!;
    expect(localRecallSkill).toBeTruthy();
    expect(notesSkill).toBeTruthy();

    const skillState = createRunSkillState('neutral');
    const act = activateSkillInRun(skillState, localRecallSkill, { emotionLevel: 'neutral' });
    expect(act.ok).toBe(true);
    const jsonRoundTrip = JSON.parse(JSON.stringify(serializeRunSkillState(skillState)));
    const restored = deserializeRunSkillState(jsonRoundTrip, catalog);
    expect(restored?.effectiveAllowedTools).toBeInstanceOf(Set);
    expect(restored?.effectiveAllowedTools?.has('notes.read')).toBe(true);
    expect(restored?.effectiveAllowedTools?.has('records.query')).toBe(true);
    expect(restored?.effectiveAllowedTools?.has('task.create')).toBe(false);

    // Legacy checkpoint where Set became `{}` recovers full allowed-tools from catalog for guardrail skills
    const legacyBroken = {
      activePrimary: 'local-recall',
      activeOverlays: [],
      loadedHistory: ['local-recall'],
      effectiveAllowedTools: {},
      emotionLevel: 'neutral',
    };
    const recovered = deserializeRunSkillState(legacyBroken, catalog);
    expect(recovered?.effectiveAllowedTools).toBeInstanceOf(Set);
    expect(recovered?.effectiveAllowedTools?.has('notes.read')).toBe(true);
    expect(recovered?.effectiveAllowedTools?.has('records.query')).toBe(true);
    expect(recovered?.effectiveAllowedTools?.has('task.create')).toBe(false);

    // 2. End-to-end HITL checkpoint + resume: list_tree(includeTrash) -> restore -> list_tree(fresh, NOT cached!) + notes.read(succeeds!)
    await h.exec('notes.create_dir', { relativePath: 'study' }, { approved: true });
    await h.exec('notes.create_note', {
      relativePath: 'study/math-plan.md',
      content: '# 高数计划\n完成不定积分',
    }, { approved: true });
    await h.exec('notes.soft_delete', { relativePath: 'study/math-plan.md' }, { approved: true });

    const pendingRunRepo = createAgentPendingRunRepository(h.sqlite);
    const skillStatesByRun = new Map<string, RunSkillState>();
    const activeRunId = 'run-l1-13-hitl';
    const preLoadedSkillState = createRunSkillState('neutral');
    activateSkillInRun(preLoadedSkillState, notesSkill, { emotionLevel: 'neutral' });
    skillStatesByRun.set(activeRunId, preLoadedSkillState);

    let stepIdx = 0;
    const stepOutputs = [
      // Step 0: read list_tree with includeTrash (populates readCache)
      {
        text: '',
        toolCalls: [{ id: 'tc-1', name: 'notes.list_tree', argumentsRaw: '{"includeTrash":true}' }],
        finishReason: 'tool_calls',
        surface: 'chat-completions' as const,
      },
      // Step 1: call Tier B notes.restore (pauses awaiting_approval, persists JSON checkpoint)
      {
        text: '',
        toolCalls: [{ id: 'tc-2', name: 'notes.restore', argumentsRaw: '{"relativePath":"study/math-plan.md"}' }],
        finishReason: 'tool_calls',
        surface: 'chat-completions' as const,
      },
      // Step 2 (after resume): verify with IDENTICAL list_tree({includeTrash:true}) + notes.read!
      {
        text: '',
        toolCalls: [
          { id: 'tc-3', name: 'notes.list_tree', argumentsRaw: '{"includeTrash":true}' },
          { id: 'tc-4', name: 'notes.read', argumentsRaw: '{"relativePath":"study/math-plan.md"}' },
        ],
        finishReason: 'tool_calls',
        surface: 'chat-completions' as const,
      },
      // Step 3: final answer
      {
        text: '已恢复 study/math-plan.md 并复核正文完整。',
        toolCalls: [],
        finishReason: 'stop',
        surface: 'chat-completions' as const,
      },
    ];

    const fakeAdapter: AIProviderAdapter = {
      kind: 'openai-compatible',
      listModels: async () => [],
      validateConnection: async () => ({ surface: 'chat-completions', message: 'ok' }),
      parseInput: async () => ({ surface: 'chat-completions', message: 'ok', rawResult: {} }),
      runChat: async () => ({ surface: 'chat-completions', message: 'ok', text: '' }),
      runAgentStep: async () => {
        const next = stepOutputs[stepIdx++]!;
        return {
          ...next,
          usage: { promptTokens: 10, completionTokens: 5, cachedInputTokens: 0 },
        };
      },
    };
    const fakeRegistry: AIProviderRegistry = {
      get: () => fakeAdapter,
    };

    const firstRun = await runAgentLoop(
      {
        runId: activeRunId,
        sessionId: 'sess-l1-13',
        assistantMessageId: 'msg-l1-13',
        providerPreset: 'deepseek',
        baseUrl: 'http://127.0.0.1:9999/v1',
        model: 'deepseek-chat',
        input: '帮我恢复 study/math-plan.md 并确认内容',
        nowIso: ANCHOR_NOW,
      },
      {
        apiKey: 'dummy',
        registry: fakeRegistry,
        toolBus: h.registry,
        pendingRunRepo,
        getDynamicAllowedTools: (rid) => {
          const st = skillStatesByRun.get(rid);
          return st ? getEffectiveAllowedTools(st) ?? undefined : undefined;
        },
        getSerializableSkillState: (rid) => {
          const st = skillStatesByRun.get(rid);
          return st ? serializeRunSkillState(st) : undefined;
        },
        now: () => ANCHOR_NOW,
      },
    );
    expect(firstRun.status).toBe('awaiting_approval');
    expect(firstRun.pendingActions?.[0]?.toolName).toBe('notes.restore');

    // Simulate run completion clearing in-memory skill state before resume (just like agentIpc.ts finally block!)
    skillStatesByRun.delete(activeRunId);

    const resumed = await resumeAgentLoop(
      {
        runId: activeRunId,
        approvedToolCallIds: [firstRun.pendingActions![0]!.toolCallId],
        providerPreset: 'deepseek',
        baseUrl: 'http://127.0.0.1:9999/v1',
        model: 'deepseek-chat',
      },
      {
        apiKey: 'dummy',
        registry: fakeRegistry,
        toolBus: h.registry,
        pendingRunRepo,
        getDynamicAllowedTools: (rid) => {
          const st = skillStatesByRun.get(rid);
          return st ? getEffectiveAllowedTools(st) ?? undefined : undefined;
        },
        getSerializableSkillState: (rid) => {
          const st = skillStatesByRun.get(rid);
          return st ? serializeRunSkillState(st) : undefined;
        },
        restoreRunSkillState: (rid, rawState) => {
          const rs = deserializeRunSkillState(rawState, catalog);
          if (rs) skillStatesByRun.set(rid, rs);
        },
        now: () => ANCHOR_NOW,
      },
    );

    expect(resumed.status).toBe('completed');
    expect(resumed.toolTrace.some((t) => t.status === 'failed')).toBe(false);
    const secondListTree = resumed.toolTrace.find((t) => t.toolCallId === 'tc-3');
    const postRestoreRead = resumed.toolTrace.find((t) => t.toolCallId === 'tc-4');
    expect(secondListTree?.status).toBe('succeeded');
    expect(secondListTree?.fromCache).toBe(false);
    expect(secondListTree?.resultSummary).toContain('回收目录 0 项');
    expect(postRestoreRead?.status).toBe('succeeded');
  });

  it('L1-14: recovers from invalid diet.create enum tag on real tool bus by omitting optional tags and emits valid undoToken', async () => {
    const h = await createEmptyDbHarness();
    disposers.push(h.dispose);
    const badRes = await h.exec('diet.create', {
      name: '黑椒肠和墨鱼蛋',
      type: 'breakfast',
      tags: ['便利店'],
    });
    expect(badRes.kind).toBe('blocked');
    if (badRes.kind === 'blocked') {
      expect(badRes.code).toBe('invalid_args');
      expect(badRes.recoverable).toBe(true);
      expect(badRes.message).toContain('tags 为可选字段');
    }

    const okRes = await h.exec('diet.create', {
      name: '黑椒肠和墨鱼蛋',
      type: 'breakfast',
    });
    expect(okRes.kind).toBe('ok');
    if (okRes.kind === 'ok') {
      expect(okRes.undoToken).toBeTruthy();
      expect(h.getDb().dietRecords).toHaveLength(1);
      expect(h.getDb().dietRecords[0]?.name).toBe('黑椒肠和墨鱼蛋');
    }
  });
});
