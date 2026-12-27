import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FocusSessionSnapshot } from '../../src/shared/focusSessionTypes';
import {
  DEFAULT_FOCUS_LOCK_SETTINGS,
  type FocusLockEarlyExitEntry,
  type FocusLockSettings,
} from '../../src/shared/focusLockTypes';
import { createFocusLockCoordinator } from './coordinator';

const makeFocusSnap = (overrides: Partial<FocusSessionSnapshot> = {}): FocusSessionSnapshot => ({
  status: 'running',
  mode: 'pomodoro',
  customMinutes: 25,
  selection: { type: 'custom', label: '期末复习' },
  hasStarted: true,
  isActive: true,
  timeSeconds: 1400,
  initialTimeSeconds: 1500,
  elapsedMs: 100_000,
  startedAtMs: 1_000_000,
  startedDate: '2026-12-27',
  startedTime: '17:00',
  displayTime: '23:20',
  statusLabel: '专注中',
  modeStatusLabel: '番茄钟 · 第 1/4 轮 · 专注中',
  progressPercent: 7,
  completedAtMs: null,
  lastEvent: 'started',
  cycle: {
    phase: 'focus',
    roundInSet: 1,
    setIndex: 1,
    roundsPerSet: 4,
    totalSets: 1,
    completedFocusRounds: 0,
    plannedFocusRounds: 4,
  },
  ...overrides,
});

describe('FocusLockCoordinator', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('arms offscreen lock with grace window, transitions to locked, and blocks all exit/AI/CLI actions', () => {
    vi.useFakeTimers();
    let nowMs = 1_000_000;
    const enforcingTransitions: Array<{ enforcing: boolean; mode: string; phase: string }> = [];

    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({ ...DEFAULT_FOCUS_LOCK_SETTINGS, gracePeriodSeconds: 60 }),
      getFocusSnapshot: () => makeFocusSnap(),
      onEnforcingChanged: (s) => enforcingTransitions.push({ enforcing: s.enforcing, mode: s.mode, phase: s.phase }),
      now: () => nowMs,
    });

    const armed = coordinator.armLock('offscreen');
    expect(armed.active).toBe(true);
    expect(armed.enforcing).toBe(true);
    expect(armed.phase).toBe('grace');
    expect(armed.graceRemainingSeconds).toBe(60);

    for (const action of [
      'quit',
      'window-close',
      'window-minimize',
      'exit-fullscreen',
      'open-external',
      'open-page',
      'open-settings',
      'ai-focus-control',
      'cli-focus-control',
      'backup-restore',
      'update-install',
      'focus-stop',
      'focus-pause',
      'focus-reset',
    ] as const) {
      expect(coordinator.getGateDecision(action).allowed).toBe(false);
    }

    nowMs += 61_000;
    vi.advanceTimersByTime(61_000);

    const lockedSnap = coordinator.getSnapshot();
    expect(lockedSnap.phase).toBe('locked');
    expect(lockedSnap.graceRemainingSeconds).toBe(0);
    expect(enforcingTransitions.some((t) => t.phase === 'locked')).toBe(true);

    coordinator.dispose();
  });

  it('allows normal minimize/external in work-focus mode while still blocking quit/AI/CLI/focus-stop', () => {
    const coordinator = createFocusLockCoordinator({
      getSettings: () => DEFAULT_FOCUS_LOCK_SETTINGS,
      getFocusSnapshot: () => makeFocusSnap(),
    });

    coordinator.armLock('work-focus');
    expect(coordinator.getGateDecision('window-minimize').allowed).toBe(true);
    expect(coordinator.getGateDecision('open-external').allowed).toBe(true);
    expect(coordinator.getGateDecision('open-page', { mainWindowFullscreen: false }).allowed).toBe(true);
    expect(coordinator.getGateDecision('open-page', { mainWindowFullscreen: true }).allowed).toBe(false);
    expect(coordinator.getGateDecision('quit').allowed).toBe(false);
    expect(coordinator.getGateDecision('ai-focus-control').allowed).toBe(false);
    expect(coordinator.getGateDecision('cli-focus-control').allowed).toBe(false);
    expect(coordinator.getGateDecision('focus-stop').allowed).toBe(false);

    coordinator.dispose();
  });

  it('auto-pauses enforcement during pomodoro short/long break and re-locks on next focus round', () => {
    let nowMs = 2_000_000;
    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({ ...DEFAULT_FOCUS_LOCK_SETTINGS, pauseDuringBreak: true, gracePeriodSeconds: 30 }),
      getFocusSnapshot: () => makeFocusSnap(),
      now: () => nowMs,
    });

    coordinator.armLock('offscreen');
    nowMs += 35_000;
    coordinator.syncFocusSessionSnapshot(makeFocusSnap({
      statusLabel: '休息中',
      cycle: {
        phase: 'shortBreak',
        roundInSet: 1,
        setIndex: 1,
        roundsPerSet: 4,
        totalSets: 1,
        completedFocusRounds: 1,
        plannedFocusRounds: 4,
      },
    }));

    expect(coordinator.getSnapshot().active).toBe(true);
    expect(coordinator.getSnapshot().enforcing).toBe(false);
    expect(coordinator.getSnapshot().phase).toBe('break-paused');
    expect(coordinator.getGateDecision('quit').allowed).toBe(true);

    coordinator.syncFocusSessionSnapshot(makeFocusSnap({
      statusLabel: '专注中',
      cycle: {
        phase: 'focus',
        roundInSet: 2,
        setIndex: 1,
        roundsPerSet: 4,
        totalSets: 1,
        completedFocusRounds: 1,
        plannedFocusRounds: 4,
      },
    }));

    expect(coordinator.getSnapshot().enforcing).toBe(true);
    expect(coordinator.getSnapshot().phase).toBe('locked');
    expect(coordinator.getGateDecision('quit').allowed).toBe(false);

    coordinator.syncFocusSessionSnapshot(makeFocusSnap({ status: 'completed', isActive: false, hasStarted: false }));
    expect(coordinator.getSnapshot().active).toBe(false);
    expect(coordinator.getSnapshot().phase).toBe('inactive');

    coordinator.dispose();
  });

  it('enforces grace period, cooldown_reason (60s + 12 chars), and hold_5s (5s) emergency unlock rules', async () => {
    let nowMs = 3_000_000;
    let currentSettings: FocusLockSettings = {
      ...DEFAULT_FOCUS_LOCK_SETTINGS,
      emergencyUnlockMode: 'cooldown_reason',
      cooldownSeconds: 60,
      minReasonLength: 12,
      holdSeconds: 5,
      gracePeriodSeconds: 60,
    };
    let persistedLogs: FocusLockEarlyExitEntry[] = [];
    const stopSpy = vi.fn(async () => undefined);

    const coordinator = createFocusLockCoordinator({
      getSettings: () => currentSettings,
      getFocusSnapshot: () => makeFocusSnap({ elapsedMs: 120_000 }),
      stopFocusSession: stopSpy,
      earlyExitStore: {
        read: () => persistedLogs,
        write: (entries) => {
          persistedLogs = entries;
        },
      },
      now: () => nowMs,
    });

    // 1. 首分钟无责反悔期可直接取消
    coordinator.armLock('offscreen');
    nowMs += 20_000;
    const graceRes = await coordinator.requestEmergencyUnlock({ method: 'grace', stopFocusAfterUnlock: true });
    expect(graceRes.ok).toBe(true);
    expect(coordinator.getSnapshot().active).toBe(false);
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(persistedLogs[0]?.method).toBe('grace');

    // 2. 严格冷静解锁：未等够 60s 或理由不足 12 字被拒，满足后放行并记入日志
    coordinator.armLock('offscreen');
    nowMs += 70_000;
    const tooEarly = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      waitedMs: 10_000,
      reason: '导师突然打来电话需要立刻投屏汇报',
    });
    expect(tooEarly.ok).toBe(false);

    const tooShort = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      waitedMs: 60_000,
      reason: '有急事',
    });
    expect(tooShort.ok).toBe(false);

    const wrongMode = await coordinator.requestEmergencyUnlock({
      method: 'hold_5s',
      heldMs: 5_000,
    });
    expect(wrongMode.ok).toBe(false);

    const okCooldown = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      waitedMs: 60_000,
      reason: '导师突然打来电话需要立刻投屏汇报',
      stopFocusAfterUnlock: false,
    });
    expect(okCooldown.ok).toBe(true);
    expect(coordinator.getSnapshot().active).toBe(false);
    expect(persistedLogs[0]?.reason).toBe('导师突然打来电话需要立刻投屏汇报');

    // 3. 轻门槛长按 5 秒解锁
    currentSettings = { ...currentSettings, emergencyUnlockMode: 'hold_5s' };
    coordinator.armLock('work-focus');
    nowMs += 70_000;

    const shortHold = await coordinator.requestEmergencyUnlock({ method: 'hold_5s', heldMs: 2_000 });
    expect(shortHold.ok).toBe(false);

    const okHold = await coordinator.requestEmergencyUnlock({ method: 'hold_5s', heldMs: 5_000 });
    expect(okHold.ok).toBe(true);
    expect(coordinator.getSnapshot().active).toBe(false);

    coordinator.dispose();
  });

  it('tracks extension heartbeat freshness (15s timeout) and builds bridge state payload', () => {
    let nowMs = 5_000_000;
    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({
        ...DEFAULT_FOCUS_LOCK_SETTINGS,
        siteRules: [{ id: 's1', pattern: 'bilibili.com', enabled: true }],
      }),
      getFocusSnapshot: () => makeFocusSnap(),
      getBridgePort: () => 47831,
      now: () => nowMs,
    });

    expect(coordinator.getExtensionStatus().connected).toBe(false);

    coordinator.recordExtensionHeartbeat({ extensionVersion: '1.0.0', incognitoAllowed: true, activeRuleCount: 1 });
    expect(coordinator.getExtensionStatus().connected).toBe(true);
    expect(coordinator.getExtensionStatus().bridgePort).toBe(47831);
    expect(coordinator.getExtensionStatus().incognitoAllowed).toBe(true);

    nowMs += 16_000;
    expect(coordinator.getExtensionStatus().connected).toBe(false);

    coordinator.armLock('work-focus');
    const payload = coordinator.getBridgeStatePayload();
    expect(payload.enforcing).toBe(true);
    expect(payload.siteRules).toHaveLength(1);
    expect(payload.focusLabel).toBe('期末复习');

    coordinator.dispose();
  });
});
