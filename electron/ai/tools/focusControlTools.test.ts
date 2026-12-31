// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData, FocusFloatingDisplaySettings, FocusLog } from '../../../src/types';
import { buildDailyStatsFromFocusLogs } from '../../../src/commands/focusDerived';
import { createFocusSessionRuntime, type FocusSessionRuntime } from '../../focusSessionRuntime';
import type { FocusFloatingWindowManager } from '../../focusFloatingWindow';
import { executeAgentUndoToken } from './agentUndo';
import {
  createFocusControlTools,
  MAX_FOCUS_DURATION_SECONDS,
} from './focusControlTools';
import type { AgentToolContext } from './toolContract';
import { createAgentToolRegistry } from './toolRegistry';

const makeContext = (overrides: Partial<AgentToolContext> = {}): AgentToolContext => ({
  runId: 'run-focus-1',
  sessionId: 'session-focus-1',
  nowIso: '2026-12-18T10:00:00.000Z',
  userInput: '帮我开始专注 25 分钟',
  ...overrides,
});

const createStubFloatingManager = (): {
  manager: FocusFloatingWindowManager;
  state: { visible: boolean; settings: FocusFloatingDisplaySettings; revealedMain: number };
} => {
  const state = {
    visible: false,
    revealedMain: 0,
    settings: {
      layoutPreset: 'standard' as const,
      showTargetName: true,
      width: 260,
      height: 112,
    },
  };

  const manager: FocusFloatingWindowManager = {
    show: async () => {
      state.visible = true;
      return null;
    },
    hide: () => {
      state.visible = false;
    },
    toggle: async () => {
      state.visible = !state.visible;
      return state.visible;
    },
    revealMainWindow: () => {
      state.revealedMain += 1;
    },
    setMainFullscreen: () => undefined,
    getDisplaySettings: () => ({ ...state.settings }),
    updateDisplaySettings: (patch) => {
      state.settings = { ...state.settings, ...patch };
      return { ...state.settings };
    },
    moveByDelta: () => true,
    resizeByDelta: () => true,
    getDebugSnapshot: () => ({
      displaySettings: { ...state.settings },
      windowBounds: null,
      contentBounds: null,
      visible: state.visible,
      destroyed: false,
      pendingProgrammaticResize: null,
      url: null,
    }),
    getWindow: () => null,
    isVisible: () => state.visible,
    dispose: () => undefined,
  };

  return { manager, state };
};

describe('focusControlTools (real FocusSessionRuntime + zero electron mock)', () => {
  const runtimes: FocusSessionRuntime[] = [];

  afterEach(() => {
    while (runtimes.length > 0) {
      runtimes.pop()?.dispose();
    }
  });

  it('controls live focus lifecycle: set_idle_preview, start, pause, resume, stop', async () => {
    const savedLogs: Array<Omit<FocusLog, 'id'>> = [];
    let fakeNowMs = new Date('2026-12-18T10:00:00.000Z').getTime();
    const runtime = createFocusSessionRuntime({
      addFocusSession: async (log) => {
        savedLogs.push(log);
      },
      now: () => fakeNowMs,
      setInterval: vi.fn(() => 1 as unknown as ReturnType<typeof setInterval>),
      clearInterval: vi.fn(),
    });
    runtimes.push(runtime);

    const bus = createAgentToolRegistry(
      createFocusControlTools({ focusRuntime: runtime }),
    );

    const previewRes = await bus.executeToolCall(
      {
        id: 'fc-preview',
        name: 'focus.set_idle_preview',
        args: {
          mode: 'custom',
          customMinutes: 30,
          selection: { type: 'custom', label: '阅读论文' },
        },
      },
      makeContext(),
    );
    expect(previewRes).toMatchObject({
      kind: 'ok',
      data: {
        snapshot: {
          status: 'idle',
          mode: 'custom',
          customMinutes: 30,
          selection: { type: 'custom', label: '阅读论文' },
        },
      },
    });

    const startRes = await bus.executeToolCall(
      {
        id: 'fc-start',
        name: 'focus.start',
        args: {
          mode: 'pomodoro',
          customMinutes: 25,
          selection: { type: 'task', taskId: 'task-1', label: '完成设计稿' },
          soundsEnabled: false,
        },
      },
      makeContext(),
    );
    expect(startRes).toMatchObject({
      kind: 'ok',
      data: {
        snapshot: {
          status: 'running',
          mode: 'pomodoro',
          customMinutes: 25,
          selection: { type: 'task', taskId: 'task-1', label: '完成设计稿' },
        },
      },
    });

    fakeNowMs += 120_000;
    const pauseRes = await bus.executeToolCall(
      { id: 'fc-pause', name: 'focus.pause', args: {} },
      makeContext(),
    );
    expect(pauseRes).toMatchObject({
      kind: 'ok',
      data: { snapshot: { status: 'paused' } },
    });

    const resumeRes = await bus.executeToolCall(
      { id: 'fc-resume', name: 'focus.resume', args: {} },
      makeContext(),
    );
    expect(resumeRes).toMatchObject({
      kind: 'ok',
      data: { snapshot: { status: 'running' } },
    });

    fakeNowMs += 60_000;
    const stopRes = await bus.executeToolCall(
      { id: 'fc-stop', name: 'focus.stop', args: { save: true, completed: false } },
      makeContext(),
    );
    expect(stopRes).toMatchObject({
      kind: 'ok',
      data: { snapshot: { status: 'idle' } },
    });
    expect(savedLogs.length).toBe(1);
    expect(savedLogs[0]?.taskId).toBe('task-1');
  });

  it('supports focus.floating_control when window manager is present and returns friendly Chinese notice in headless mode', async () => {
    const { manager, state } = createStubFloatingManager();
    const windowedBus = createAgentToolRegistry(
      createFocusControlTools({ focusFloatingManager: manager }),
    );

    const showRes = await windowedBus.executeToolCall(
      { id: 'fl-show', name: 'focus.floating_control', args: { action: 'show' } },
      makeContext(),
    );
    expect(showRes).toMatchObject({
      kind: 'ok',
      data: { available: true, action: 'show', visible: true },
    });
    expect(state.visible).toBe(true);

    const updateRes = await windowedBus.executeToolCall(
      {
        id: 'fl-upd',
        name: 'focus.floating_control',
        args: {
          action: 'update_settings',
          settingsPatch: { layoutPreset: 'compact', showTargetName: false },
        },
      },
      makeContext(),
    );
    expect(updateRes).toMatchObject({
      kind: 'ok',
      data: {
        available: true,
        displaySettings: { layoutPreset: 'compact', showTargetName: false },
      },
    });

    const revealRes = await windowedBus.executeToolCall(
      { id: 'fl-rev', name: 'focus.floating_control', args: { action: 'reveal_main' } },
      makeContext(),
    );
    expect(revealRes.kind).toBe('ok');
    expect(state.revealedMain).toBe(1);

    const headlessBus = createAgentToolRegistry(createFocusControlTools({}));
    const headlessRes = await headlessBus.executeToolCall(
      { id: 'fl-headless', name: 'focus.floating_control', args: { action: 'show' } },
      makeContext(),
    );
    expect(headlessRes.kind).toBe('ok');
    if (headlessRes.kind === 'ok') {
      expect(headlessRes.data).toMatchObject({ available: false, headless: true });
      expect(headlessRes.summary).toContain('无窗口');
    }
  });

  it('rejects focus.start with initialTimeSeconds=0 for non-stopwatch modes while allowing stopwatch (FOC-18)', async () => {
    const runtime = createFocusSessionRuntime({
      addFocusSession: async () => {},
      setInterval: vi.fn(() => 1 as unknown as ReturnType<typeof setInterval>),
      clearInterval: vi.fn(),
    });
    runtimes.push(runtime);

    const bus = createAgentToolRegistry(createFocusControlTools({ focusRuntime: runtime }));
    const customZero = await bus.executeToolCall(
      {
        id: 'fc-zero-custom',
        name: 'focus.start',
        args: { mode: 'custom', initialTimeSeconds: 0 },
      },
      makeContext(),
    );
    expect(customZero.kind).toBe('blocked');
    expect(customZero.kind === 'blocked' ? customZero.code : '').toBe('invalid_args');

    const pomodoroZero = await bus.executeToolCall(
      {
        id: 'fc-zero-pomo',
        name: 'focus.start',
        args: { mode: 'pomodoro', initialTimeSeconds: 0 },
      },
      makeContext(),
    );
    expect(pomodoroZero.kind).toBe('blocked');

    const stopwatchZero = await bus.executeToolCall(
      {
        id: 'fc-zero-sw',
        name: 'focus.start',
        args: { mode: 'stopwatch', initialTimeSeconds: 0 },
      },
      makeContext(),
    );
    expect(stopwatchZero.kind).toBe('ok');
  });

  it('RC-5: focus.stop({ save: true }) emits undoToken with postWriteCheck and executeAgentUndoToken rolls back focusLogs, linked task/progress, and recomputes dailyStats', async () => {
    const db: DBData = {
      tasks: [
        {
          id: 'task-focus-undo',
          title: '复习操作系统',
          status: 'todo',
          isDailyPlan: true,
          timeSpent: 15,
          createdAt: '2026-12-18T08:00:00.000Z',
          updatedAt: '2026-12-18T08:00:00.000Z',
        },
      ],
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
      reflectionLetters: [],
    };
    const mutateDB = async <T,>(
      mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ): Promise<T> => mutator(db).result;

    let fakeNowMs = new Date('2026-12-18T10:00:00.000Z').getTime();
    let seq = 1;
    const runtime = createFocusSessionRuntime({
      addFocusSession: async (log) => {
        const logId = `focus-live-${seq++}`;
        const createdLog: FocusLog = { ...log, id: logId };
        db.focusLogs.push(createdLog);
        db.dailyStats = buildDailyStatsFromFocusLogs(db.focusLogs);
        if (log.taskId) {
          db.tasks = db.tasks.map((task) =>
            task.id === log.taskId
              ? {
                  ...task,
                  timeSpent: (task.timeSpent || 0) + log.duration,
                  updatedAt: '2026-12-18T10:25:00.000Z',
                }
              : task,
          );
          db.progressRecords.push({
            id: `pr-live-${seq}`,
            taskId: log.taskId,
            date: log.date,
            unitType: 'minute',
            delta: log.duration,
            source: 'focus',
            createdAt: '2026-12-18T10:25:00.000Z',
          });
        }
      },
      now: () => fakeNowMs,
      setInterval: vi.fn(() => 1 as unknown as ReturnType<typeof setInterval>),
      clearInterval: vi.fn(),
    });
    runtimes.push(runtime);

    const bus = createAgentToolRegistry(
      createFocusControlTools({
        focusRuntime: runtime,
        getSnapshot: () => db,
      }),
    );

    // 1. Start and stop with save: false -> no undoToken
    await bus.executeToolCall(
      {
        id: 'fc-start-nosave',
        name: 'focus.start',
        args: {
          mode: 'pomodoro',
          customMinutes: 25,
          selection: { type: 'task', taskId: 'task-focus-undo', label: '复习操作系统' },
        },
      },
      makeContext(),
    );
    fakeNowMs += 120_000;
    const stopNoSave = await bus.executeToolCall(
      { id: 'fc-stop-nosave', name: 'focus.stop', args: { save: false } },
      makeContext(),
    );
    expect(stopNoSave.kind).toBe('ok');
    if (stopNoSave.kind === 'ok') {
      expect(stopNoSave.undoToken).toBeUndefined();
    }

    // 2. Start and stop with save: true -> produces undoToken with postWriteCheck
    await bus.executeToolCall(
      {
        id: 'fc-start-save',
        name: 'focus.start',
        args: {
          mode: 'pomodoro',
          customMinutes: 25,
          selection: { type: 'task', taskId: 'task-focus-undo', label: '复习操作系统' },
        },
      },
      makeContext(),
    );
    fakeNowMs += 15 * 60_000;
    const stopSave = await bus.executeToolCall(
      { id: 'fc-stop-save', name: 'focus.stop', args: { save: true, completed: true } },
      makeContext(),
    );
    expect(stopSave.kind).toBe('ok');
    if (stopSave.kind !== 'ok' || !stopSave.undoToken) {
      throw new Error('expected ok with undoToken');
    }

    const parsedToken = JSON.parse(stopSave.undoToken);
    expect(parsedToken).toMatchObject({
      kind: 'create-rollback',
      domain: 'focusLogs',
    });
    expect(parsedToken.createdIds).toHaveLength(1);
    expect(parsedToken.postWriteCheck).toBeDefined();
    expect(db.focusLogs).toHaveLength(1);
    expect(db.dailyStats[0]?.focusDuration).toBeGreaterThan(0);
    expect(db.tasks[0]?.timeSpent).toBe(30);
    expect(db.progressRecords).toHaveLength(1);

    // 3. Manual edit after stop triggers conflict unless force: true
    const originalTag = db.focusLogs[0]!.tag;
    db.focusLogs[0]!.tag = '用户手动改标签';
    const conflictUndo = await executeAgentUndoToken(
      { undoToken: stopSave.undoToken, toolName: 'focus.stop' },
      { mutateDB },
    );
    expect(conflictUndo).toMatchObject({ ok: false, conflict: true });
    expect(db.focusLogs).toHaveLength(1);

    // Restore tag and test normal undo (without force)
    db.focusLogs[0]!.tag = originalTag;
    const undoRes = await executeAgentUndoToken(
      { undoToken: stopSave.undoToken, toolName: 'focus.stop' },
      { mutateDB },
    );
    expect(undoRes.ok).toBe(true);
    expect(db.focusLogs).toHaveLength(0);
    expect(db.dailyStats).toEqual([]);
    expect(db.tasks[0]?.timeSpent).toBe(15);
    expect(db.progressRecords).toHaveLength(0);
  });

  it('AIBE-8: gates ALL 6 focus.* tools behind HITL needs_approval when isProactiveSuggestion=true and rejects >21600s bounds', async () => {
    const savedLogs: Array<Omit<FocusLog, 'id'>> = [];
    let fakeNowMs = new Date('2026-12-18T10:00:00.000Z').getTime();
    const runtime = createFocusSessionRuntime({
      addFocusSession: async (log) => {
        savedLogs.push(log);
      },
      now: () => fakeNowMs,
      setInterval: vi.fn(() => 1 as unknown as ReturnType<typeof setInterval>),
      clearInterval: vi.fn(),
    });
    runtimes.push(runtime);
    const { manager, state } = createStubFloatingManager();

    const bus = createAgentToolRegistry(
      createFocusControlTools({ focusRuntime: runtime, focusFloatingManager: manager }),
    );
    const proactive = (approvedId?: string) =>
      makeContext({
        isProactiveSuggestion: true,
        ...(approvedId ? { approvedToolCallIds: new Set([approvedId]) } : {}),
      });

    // 1. focus.set_idle_preview
    const previewDraft = await bus.executeToolCall(
      { id: 'p-preview', name: 'focus.set_idle_preview', args: { mode: 'custom', customMinutes: 40 } },
      proactive(),
    );
    expect(previewDraft.kind).toBe('needs_approval');
    expect(runtime.getSnapshot().customMinutes).toBe(25);
    const previewOk = await bus.executeToolCall(
      { id: 'p-preview', name: 'focus.set_idle_preview', args: { mode: 'custom', customMinutes: 40 } },
      proactive('p-preview'),
    );
    expect(previewOk.kind).toBe('ok');
    expect(runtime.getSnapshot().customMinutes).toBe(40);

    // 2. focus.start
    const startDraft = await bus.executeToolCall(
      { id: 'p-start', name: 'focus.start', args: { mode: 'custom', customMinutes: 40 } },
      proactive(),
    );
    expect(startDraft.kind).toBe('needs_approval');
    expect(runtime.getSnapshot().status).toBe('idle');
    const startOk = await bus.executeToolCall(
      { id: 'p-start', name: 'focus.start', args: { mode: 'custom', customMinutes: 40 } },
      proactive('p-start'),
    );
    expect(startOk.kind).toBe('ok');
    expect(runtime.getSnapshot().status).toBe('running');

    // 3. focus.pause
    fakeNowMs += 90_000;
    const pauseDraft = await bus.executeToolCall(
      { id: 'p-pause', name: 'focus.pause', args: {} },
      proactive(),
    );
    expect(pauseDraft.kind).toBe('needs_approval');
    expect(runtime.getSnapshot().status).toBe('running');
    const pauseOk = await bus.executeToolCall(
      { id: 'p-pause', name: 'focus.pause', args: {} },
      proactive('p-pause'),
    );
    expect(pauseOk.kind).toBe('ok');
    expect(runtime.getSnapshot().status).toBe('paused');

    // 4. focus.resume
    const resumeDraft = await bus.executeToolCall(
      { id: 'p-resume', name: 'focus.resume', args: {} },
      proactive(),
    );
    expect(resumeDraft.kind).toBe('needs_approval');
    expect(runtime.getSnapshot().status).toBe('paused');
    const resumeOk = await bus.executeToolCall(
      { id: 'p-resume', name: 'focus.resume', args: {} },
      proactive('p-resume'),
    );
    expect(resumeOk.kind).toBe('ok');
    expect(runtime.getSnapshot().status).toBe('running');

    // 5. focus.stop
    fakeNowMs += 90_000;
    const stopDraft = await bus.executeToolCall(
      { id: 'p-stop', name: 'focus.stop', args: { save: true, completed: false } },
      proactive(),
    );
    expect(stopDraft.kind).toBe('needs_approval');
    expect(runtime.getSnapshot().status).toBe('running');
    expect(savedLogs).toHaveLength(0);
    const stopOk = await bus.executeToolCall(
      { id: 'p-stop', name: 'focus.stop', args: { save: true, completed: false } },
      proactive('p-stop'),
    );
    expect(stopOk.kind).toBe('ok');
    expect(runtime.getSnapshot().status).toBe('idle');
    expect(savedLogs).toHaveLength(1);

    // 6. focus.floating_control
    const floatDraft = await bus.executeToolCall(
      { id: 'p-float', name: 'focus.floating_control', args: { action: 'show' } },
      proactive(),
    );
    expect(floatDraft.kind).toBe('needs_approval');
    expect(state.visible).toBe(false);
    const floatOk = await bus.executeToolCall(
      { id: 'p-float', name: 'focus.floating_control', args: { action: 'show' } },
      proactive('p-float'),
    );
    expect(floatOk.kind).toBe('ok');
    expect(state.visible).toBe(true);

    // Upper bound validation on initialTimeSeconds & remainingSeconds
    const badStart = await bus.executeToolCall(
      { id: 'b-start', name: 'focus.start', args: { mode: 'custom', initialTimeSeconds: MAX_FOCUS_DURATION_SECONDS + 1 } },
      makeContext(),
    );
    expect(badStart).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

    const badPreview = await bus.executeToolCall(
      { id: 'b-prev', name: 'focus.set_idle_preview', args: { mode: 'custom', remainingSeconds: MAX_FOCUS_DURATION_SECONDS + 60 } },
      makeContext(),
    );
    expect(badPreview).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
  });

  it('AI-019: prefers lastStopMutationReceipt over full-DB diff so concurrent writes are never rolled back', async () => {
    const db: DBData = {
      tasks: [
        {
          id: 'task-concurrent',
          title: '并行手动任务',
          status: 'todo',
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: '2026-12-18T08:00:00.000Z',
          updatedAt: '2026-12-18T08:00:00.000Z',
        },
      ],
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
      reflectionLetters: [],
    };
    let fakeNowMs = new Date('2026-12-18T10:00:00.000Z').getTime();
    const runtime = createFocusSessionRuntime({
      addFocusSession: async (log) => {
        // Real write from focusRuntime
        db.focusLogs.push({ ...log, id: 'focus-real-1' });
        // Simulate unrelated concurrent user writes during await
        db.focusLogs.push({
          id: 'focus-unrelated-1',
          date: '2026-12-18',
          startTime: '08:00',
          endTime: '08:20',
          duration: 20,
          tag: '并行手动专注',
        });
        db.tasks[0] = { ...db.tasks[0]!, title: '并行修改标题', updatedAt: '2026-12-18T10:15:00.000Z' };
        db.dailyStats = buildDailyStatsFromFocusLogs(db.focusLogs);
        return {
          createdFocusLogIds: ['focus-real-1'],
          persistedDurationMinutes: log.duration,
        };
      },
      now: () => fakeNowMs,
      setInterval: vi.fn(() => 1 as unknown as ReturnType<typeof setInterval>),
      clearInterval: vi.fn(),
    });
    runtimes.push(runtime);

    const bus = createAgentToolRegistry(createFocusControlTools({ focusRuntime: runtime, getSnapshot: () => db }));
    await bus.executeToolCall(
      { id: 'r-start', name: 'focus.start', args: { mode: 'pomodoro', customMinutes: 15 } },
      makeContext(),
    );
    fakeNowMs += 15 * 60_000;
    const stopRes = await bus.executeToolCall(
      { id: 'r-stop', name: 'focus.stop', args: { save: true, completed: true } },
      makeContext(),
    );
    expect(stopRes.kind).toBe('ok');
    if (stopRes.kind !== 'ok' || !stopRes.undoToken) throw new Error('expected ok');
    expect((stopRes.data as { persistedDurationMinutes: number }).persistedDurationMinutes).toBe(15);

    const undoRes = await executeAgentUndoToken(
      { undoToken: stopRes.undoToken, toolName: 'focus.stop' },
      {
        mutateDB: async (mutator) => mutator(db).result,
      },
    );
    expect(undoRes.ok).toBe(true);
    expect(db.focusLogs.map((l) => l.id)).toEqual(['focus-unrelated-1']);
    expect(db.tasks[0]!.title).toBe('并行修改标题');
  });

  it('AI-084 & AI-155: executes get_settings read-only under autoLowRiskWrites=false, enforces FOCUS_FLOATING_SIZE_LIMITS, and rechecks bound task on approved resume', async () => {
    const { manager } = createStubFloatingManager();
    const db: DBData = {
      tasks: [
        {
          id: 'task-bound',
          title: '绑定任务',
          status: 'todo',
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: '2026-12-18T08:00:00.000Z',
          updatedAt: '2026-12-18T08:00:00.000Z',
        },
      ],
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
      reflectionLetters: [],
    };
    const runtime = createFocusSessionRuntime({
      addFocusSession: async () => {},
      setInterval: vi.fn(() => 1 as unknown as ReturnType<typeof setInterval>),
      clearInterval: vi.fn(),
    });
    runtimes.push(runtime);

    const bus = createAgentToolRegistry(
      createFocusControlTools({ focusRuntime: runtime, focusFloatingManager: manager, getSnapshot: () => db }),
    );
    const getSettingsRes = await bus.executeToolCall(
      { id: 'fl-get', name: 'focus.floating_control', args: { action: 'get_settings' } },
      makeContext({ autoLowRiskWrites: false }),
    );
    expect(getSettingsRes.kind).toBe('ok');
    if (getSettingsRes.kind === 'ok') {
      expect(getSettingsRes.undoToken).toBeUndefined();
    }

    const oversized = await bus.executeToolCall(
      { id: 'fl-big', name: 'focus.floating_control', args: { action: 'update_settings', settingsPatch: { width: 700, height: 500 } } },
      makeContext(),
    );
    expect(oversized).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

    const startDraft = await bus.executeToolCall(
      {
        id: 'fs-bound',
        name: 'focus.start',
        args: { mode: 'pomodoro', customMinutes: 25, selection: { type: 'task', taskId: 'task-bound', label: '绑定任务' } },
      },
      makeContext({ isProactiveSuggestion: true }),
    );
    expect(startDraft.kind).toBe('needs_approval');
    db.tasks[0]!.deletedAt = '2026-12-18T10:05:00.000Z';
    const startAfterDelete = await bus.executeToolCall(
      {
        id: 'fs-bound',
        name: 'focus.start',
        args: { mode: 'pomodoro', customMinutes: 25, selection: { type: 'task', taskId: 'task-bound', label: '绑定任务' } },
      },
      makeContext({ isProactiveSuggestion: true, approvedToolCallIds: new Set(['fs-bound']) }),
    );
    expect(startAfterDelete).toMatchObject({ kind: 'blocked', code: 'not_found' });
  });

  it('P1-11: blocks focus.floating_control show/toggle during offscreen lock, allows them in work-focus, and re-checks focus lock gate inside pause/stop execute()', async () => {
    const runtime = createFocusSessionRuntime({
      addFocusSession: async () => {},
      setInterval: vi.fn(() => 1 as unknown as ReturnType<typeof setInterval>),
      clearInterval: vi.fn(),
    });
    runtimes.push(runtime);
    const { manager, state } = createStubFloatingManager();

    let lockGateResult: { allowed: boolean; reason?: string; mode?: 'off' | 'offscreen' | 'work-focus' } = {
      allowed: false,
      reason: '当前处于离屏锁屏模式',
      mode: 'offscreen',
    };
    const gateSpy = vi.fn(() => lockGateResult);

    const bus = createAgentToolRegistry(
      createFocusControlTools({
        focusRuntime: runtime,
        focusFloatingManager: manager,
        checkFocusLockGate: gateSpy,
      }),
    );

    await runtime.start({
      mode: 'pomodoro',
      customMinutes: 25,
      initialTimeSeconds: 1500,
      selection: { type: 'custom', label: '专注锁定测试' },
    });

    // 离屏锁屏禁止 show / toggle，但允许 hide 与 get_settings
    const blockedShow = await bus.executeToolCall(
      { id: 'fl-lock-show', name: 'focus.floating_control', args: { action: 'show' } },
      makeContext(),
    );
    expect(blockedShow).toMatchObject({ kind: 'blocked', code: 'permission_denied' });
    expect(state.visible).toBe(false);

    const blockedToggle = await bus.executeToolCall(
      { id: 'fl-lock-toggle', name: 'focus.floating_control', args: { action: 'toggle' } },
      makeContext(),
    );
    expect(blockedToggle).toMatchObject({ kind: 'blocked', code: 'permission_denied' });

    const allowedHide = await bus.executeToolCall(
      { id: 'fl-lock-hide', name: 'focus.floating_control', args: { action: 'hide' } },
      makeContext(),
    );
    expect(allowedHide.kind).toBe('ok');

    // 工作防分心模式下允许呼出悬浮窗，但 pause/stop 仍被拦截
    lockGateResult = { allowed: false, reason: '工作防分心锁定中', mode: 'work-focus' };
    const allowedShowInWorkFocus = await bus.executeToolCall(
      { id: 'fl-wf-show', name: 'focus.floating_control', args: { action: 'show' } },
      makeContext(),
    );
    expect(allowedShowInWorkFocus.kind).toBe('ok');
    expect(state.visible).toBe(true);

    // 验证 pause/stop 在 execute() 阶段二次校验门禁（模拟 prepare 放行、execute 时刚上锁）
    let pauseCalls = 0;
    const toggleGate = vi.fn(() => {
      pauseCalls += 1;
      return pauseCalls === 1
        ? { allowed: true as const }
        : { allowed: false as const, reason: '执行瞬间已进入专注锁定', mode: 'offscreen' as const };
    });
    const recheckBus = createAgentToolRegistry(
      createFocusControlTools({
        focusRuntime: runtime,
        focusFloatingManager: manager,
        checkFocusLockGate: toggleGate,
      }),
    );
    const blockedPauseAtExecute = await recheckBus.executeToolCall(
      { id: 'fc-pause-recheck', name: 'focus.pause', args: {} },
      makeContext(),
    );
    expect(blockedPauseAtExecute).toMatchObject({ kind: 'blocked', code: 'permission_denied' });
    expect(runtime.getSnapshot().status).toBe('running');

    pauseCalls = 0;
    const blockedStopAtExecute = await recheckBus.executeToolCall(
      { id: 'fc-stop-recheck', name: 'focus.stop', args: { save: false } },
      makeContext(),
    );
    expect(blockedStopAtExecute).toMatchObject({ kind: 'blocked', code: 'permission_denied' });
    expect(runtime.getSnapshot().status).toBe('running');
  });

  it('declares nullable selection type on focus.set_idle_preview schema to match null-clearing contract', () => {
    const runtime = createFocusSessionRuntime({
      addFocusSession: async () => {},
      setInterval: vi.fn(() => 1 as unknown as ReturnType<typeof setInterval>),
      clearInterval: vi.fn(),
    });
    runtimes.push(runtime);
    const tools = createFocusControlTools({ focusRuntime: runtime });
    const idlePreview = tools.find((t) => t.definition.name === 'focus.set_idle_preview');
    const selectionProp = (idlePreview?.definition.parameters.properties as Record<string, { type?: unknown }> | undefined)?.selection;
    expect(selectionProp?.type).toEqual(['object', 'null']);
  });

  it('RW-03: forwards ctx.externalBatchId to focusRuntime.stop when present and omits it otherwise', async () => {
    const stopSpy = vi.fn(async () => ({
      status: 'idle' as const,
      mode: 'pomodoro' as const,
      customMinutes: 25,
      selection: null,
      hasStarted: false,
      isActive: false,
      timeSeconds: 0,
      initialTimeSeconds: 0,
      elapsedMs: 0,
      startedAtMs: null,
      startedDate: null,
      startedTime: null,
      displayTime: '00:00',
      statusLabel: '未开始' as const,
      modeStatusLabel: '番茄钟 · 未开始',
      progressPercent: 0,
      completedAtMs: null,
      lastEvent: 'stopped' as const,
      lastStoppedElapsedMs: 120_000,
      lastStopSaved: true,
    }));
    const stubRuntime = {
      getSnapshot: () => ({
        status: 'running' as const,
        mode: 'pomodoro' as const,
        customMinutes: 25,
        selection: { type: 'custom' as const, label: '批次专注' },
        hasStarted: true,
        isActive: true,
        timeSeconds: 1380,
        initialTimeSeconds: 1500,
        elapsedMs: 120_000,
        startedAtMs: Date.parse('2026-12-18T10:00:00.000Z'),
        startedDate: '2026-12-18',
        startedTime: '10:00',
        displayTime: '23:00',
        statusLabel: '专注中' as const,
        modeStatusLabel: '番茄钟 · 专注中',
        progressPercent: 8,
        completedAtMs: null,
        lastEvent: 'started' as const,
      }),
      stop: stopSpy,
    } as unknown as FocusSessionRuntime;

    const bus = createAgentToolRegistry(createFocusControlTools({ focusRuntime: stubRuntime }));

    await bus.executeToolCall(
      { id: 'fc-stop-ext', name: 'focus.stop', args: { save: true, completed: false } },
      makeContext({ externalBatchId: 'batch-ext-123' }),
    );
    expect(stopSpy).toHaveBeenLastCalledWith({
      save: true,
      completed: false,
      externalBatchId: 'batch-ext-123',
    });

    await bus.executeToolCall(
      { id: 'fc-stop-plain', name: 'focus.stop', args: { save: true, completed: false } },
      makeContext(),
    );
    expect(stopSpy).toHaveBeenLastCalledWith({
      save: true,
      completed: false,
    });
  });
});
