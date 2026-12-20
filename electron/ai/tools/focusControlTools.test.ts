// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FocusFloatingDisplaySettings, FocusLog } from '../../../src/types';
import { createFocusSessionRuntime, type FocusSessionRuntime } from '../../focusSessionRuntime';
import type { FocusFloatingWindowManager } from '../../focusFloatingWindow';
import { createFocusControlTools } from './focusControlTools';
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
});
