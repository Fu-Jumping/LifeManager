// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FocusSessionSnapshot } from '../../src/shared/focusSessionTypes';
import {
  DEFAULT_FOCUS_LOCK_SETTINGS,
  type FocusLockEarlyExitEntry,
  type FocusLockSettings,
  type FocusLockSnapshot,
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

  it('arms offscreen lock with monotonic grace window, transitions to locked, and blocks all exit/AI/CLI actions', () => {
    vi.useFakeTimers();
    let nowMs = 1_000_000;
    let monoMs = 10_000;
    const enforcingTransitions: Array<{ enforcing: boolean; mode: string; phase: string }> = [];

    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({ ...DEFAULT_FOCUS_LOCK_SETTINGS, gracePeriodSeconds: 60 }),
      getFocusSnapshot: () => makeFocusSnap(),
      onEnforcingChanged: (s) => enforcingTransitions.push({ enforcing: s.enforcing, mode: s.mode, phase: s.phase }),
      now: () => nowMs,
      monotonicNow: () => monoMs,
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

    // 墙钟回拨不能延长单调时钟反悔期
    nowMs -= 120_000;
    monoMs += 61_000;
    vi.advanceTimersByTime(61_000);

    const lockedSnap = coordinator.getSnapshot();
    expect(lockedSnap.phase).toBe('locked');
    expect(lockedSnap.graceRemainingSeconds).toBe(0);
    expect(enforcingTransitions.some((t) => t.phase === 'locked')).toBe(true);

    coordinator.dispose();
  });

  it('rejects armLock("off"), re-entry while active, and arming when focus session is not running', () => {
    let focusStatus: FocusSessionSnapshot['status'] = 'idle';
    const coordinator = createFocusLockCoordinator({
      getSettings: () => DEFAULT_FOCUS_LOCK_SETTINGS,
      getFocusSnapshot: () => makeFocusSnap({ status: focusStatus }),
    });

    expect(() => coordinator.armLock('off' as never)).toThrow(/禁止|无效/);
    expect(() => coordinator.armLock('offscreen')).toThrow(/先开始专注/);

    focusStatus = 'running';
    coordinator.armLock('offscreen');
    expect(() => coordinator.armLock('work-focus')).toThrow(/禁止重复上锁/);
    expect(() => coordinator.armLock('offscreen')).toThrow(/禁止重复上锁/);
    expect(() => coordinator.armLock('off' as never)).toThrow(/禁止|无效/);

    coordinator.dispose();
  });

  it('blocks open-settings unconditionally in work-focus mode and freezes activeSettings during lock', () => {
    let liveSettings: FocusLockSettings = {
      ...DEFAULT_FOCUS_LOCK_SETTINGS,
      appListMode: 'blacklist',
      appRules: [{ id: 'a1', name: 'WeChat.exe', enabled: true }],
    };

    const coordinator = createFocusLockCoordinator({
      getSettings: () => liveSettings,
      getFocusSnapshot: () => makeFocusSnap(),
    });

    coordinator.armLock('work-focus');
    expect(coordinator.getGateDecision('window-minimize').allowed).toBe(true);
    expect(coordinator.getGateDecision('open-external').allowed).toBe(true);
    expect(coordinator.getGateDecision('open-page', { mainWindowFullscreen: false }).allowed).toBe(true);
    expect(coordinator.getGateDecision('open-page', { mainWindowFullscreen: true }).allowed).toBe(false);
    // P1-10: work-focus 下无论是否全屏均拒绝打开设置中心
    expect(coordinator.getGateDecision('open-settings', { mainWindowFullscreen: false }).allowed).toBe(false);
    expect(coordinator.getGateDecision('open-settings', { mainWindowFullscreen: true }).allowed).toBe(false);
    expect(coordinator.getGateDecision('quit').allowed).toBe(false);
    expect(coordinator.getGateDecision('ai-focus-control').allowed).toBe(false);
    expect(coordinator.getGateDecision('cli-focus-control').allowed).toBe(false);
    expect(coordinator.getGateDecision('focus-stop').allowed).toBe(false);

    // P0-4: 锁定期间底层设置被清空，getActiveSettings 仍返回上锁时冻结的规则
    liveSettings = { ...DEFAULT_FOCUS_LOCK_SETTINGS, appRules: [] };
    expect(coordinator.getActiveSettings().appRules).toHaveLength(1);
    expect(coordinator.getActiveSettings().appRules[0]?.name).toBe('WeChat.exe');

    coordinator.disarmLock();
    expect(coordinator.getActiveSettings().appRules).toHaveLength(0);

    coordinator.dispose();
  });

  it('pauses during pomodoro break, waits for status=running before re-locking (autoStartNext=false), and never resurrects grace after wall-clock rollback', () => {
    let nowMs = 2_000_000;
    let monoMs = 5_000;
    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({ ...DEFAULT_FOCUS_LOCK_SETTINGS, pauseDuringBreak: true, gracePeriodSeconds: 30 }),
      getFocusSnapshot: () => makeFocusSnap(),
      now: () => nowMs,
      monotonicNow: () => monoMs,
    });

    coordinator.armLock('offscreen');
    monoMs += 35_000;
    nowMs += 35_000;
    expect(coordinator.getSnapshot().phase).toBe('locked');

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

    // autoStartNext=false: 短休结束切回 focus 但 status='paused'（等待用户点继续），不得提前复锁
    coordinator.syncFocusSessionSnapshot(makeFocusSnap({
      status: 'paused',
      statusLabel: '暂停中',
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
    expect(coordinator.getSnapshot().phase).toBe('break-paused');
    expect(coordinator.getSnapshot().enforcing).toBe(false);

    // 系统墙钟往回拨到反悔期内，用户点击继续下一轮时仍不可逆处于 locked
    nowMs = 2_000_005;
    coordinator.syncFocusSessionSnapshot(makeFocusSnap({
      status: 'running',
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

  it('enforces server-side monotonic unlock challenges (cooldown_reason & hold_5s), rejects missing/stale/replayed challenges, and supports grace unlock', async () => {
    let nowMs = 3_000_000;
    let monoMs = 50_000;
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
      monotonicNow: () => monoMs,
    });

    // 1. 首分钟无责反悔期可直接取消
    coordinator.armLock('offscreen');
    monoMs += 20_000;
    nowMs += 20_000;
    const graceRes = await coordinator.requestEmergencyUnlock({ method: 'grace', stopFocusAfterUnlock: true });
    expect(graceRes.ok).toBe(true);
    expect(coordinator.getSnapshot().active).toBe(false);
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(persistedLogs[0]?.method).toBe('grace');

    // 2. 严格冷静解锁：主进程签发 challenge，拒绝伪造/过早/旧 challenge
    coordinator.armLock('offscreen');
    monoMs += 70_000;
    nowMs += 70_000;

    // 反悔期过后无法再签发 grace challenge 或直接解锁
    expect(coordinator.beginUnlockChallenge('grace')).toBeNull();
    const expiredGrace = await coordinator.requestEmergencyUnlock({ method: 'grace' });
    expect(expiredGrace.ok).toBe(false);

    // 不带 challengeId 必定拒绝（即使客户端传了伪造字段）
    const noChallenge = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      reason: '导师突然打来电话需要立刻投屏汇报',
    });
    expect(noChallenge.ok).toBe(false);

    // 错误解锁模式无法签发 challenge
    expect(coordinator.beginUnlockChallenge('hold_5s')).toBeNull();

    const firstChallenge = coordinator.beginUnlockChallenge('cooldown_reason');
    expect(firstChallenge).not.toBeNull();
    expect(firstChallenge!.requiredDurationMs).toBe(60_000);
    expect(firstChallenge!.minReasonLength).toBe(12);

    // 签发新 challenge 会立即作废旧 challenge（同一时刻仅保留最新有效 challenge）
    const secondChallenge = coordinator.beginUnlockChallenge('cooldown_reason');
    expect(secondChallenge).not.toBeNull();
    expect(secondChallenge!.challengeId).not.toBe(firstChallenge!.challengeId);

    // 只过了 10s：拒绝
    monoMs += 10_000;
    const tooEarly = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      challengeId: secondChallenge!.challengeId,
      reason: '导师突然打来电话需要立刻投屏汇报',
    });
    expect(tooEarly.ok).toBe(false);

    // 满 59.85s（在 200ms 容差内），旧 challengeId 仍拒绝
    monoMs += 49_850;
    const staleChallengeRes = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      challengeId: firstChallenge!.challengeId,
      reason: '导师突然打来电话需要立刻投屏汇报',
    });
    expect(staleChallengeRes.ok).toBe(false);

    // 原因字数不足拒绝
    const tooShort = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      challengeId: secondChallenge!.challengeId,
      reason: '有急事',
    });
    expect(tooShort.ok).toBe(false);

    // 取消后无效（但取消不存在的旧 ID 不会误伤当前有效 challenge）
    expect(coordinator.cancelUnlockChallenge(firstChallenge!.challengeId)).toBe(false);

    // 满足单调耗时与字数后放行并记入日志
    const okCooldown = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      challengeId: secondChallenge!.challengeId,
      reason: '导师突然打来电话需要立刻投屏汇报',
      stopFocusAfterUnlock: false,
    });
    expect(okCooldown.ok).toBe(true);
    expect(coordinator.getSnapshot().active).toBe(false);
    expect(persistedLogs[0]?.reason).toBe('导师突然打来电话需要立刻投屏汇报');

    // 3. 轻门槛长按 5 秒解锁 + 取消 challenge
    currentSettings = { ...currentSettings, emergencyUnlockMode: 'hold_5s' };
    coordinator.armLock('work-focus');
    monoMs += 70_000;

    // 之前消费过的 challengeId 不可重放
    const replayed = await coordinator.requestEmergencyUnlock({
      method: 'hold_5s',
      challengeId: secondChallenge!.challengeId,
    });
    expect(replayed.ok).toBe(false);

    const holdChallenge = coordinator.beginUnlockChallenge('hold_5s');
    expect(holdChallenge).not.toBeNull();
    expect(holdChallenge!.requiredDurationMs).toBe(5_000);

    monoMs += 2_000;
    const shortHold = await coordinator.requestEmergencyUnlock({
      method: 'hold_5s',
      challengeId: holdChallenge!.challengeId,
    });
    expect(shortHold.ok).toBe(false);

    // 取消后即便等够 5s 也必须拒绝
    expect(coordinator.cancelUnlockChallenge(holdChallenge!.challengeId)).toBe(true);
    monoMs += 4_000;
    const canceledHold = await coordinator.requestEmergencyUnlock({
      method: 'hold_5s',
      challengeId: holdChallenge!.challengeId,
    });
    expect(canceledHold.ok).toBe(false);

    // 重新申请并等够 4.85s（200ms 容差内）放行
    const holdChallenge2 = coordinator.beginUnlockChallenge('hold_5s');
    monoMs += 4_850;
    const okHold = await coordinator.requestEmergencyUnlock({
      method: 'hold_5s',
      challengeId: holdChallenge2!.challengeId,
    });
    expect(okHold.ok).toBe(true);
    expect(coordinator.getSnapshot().active).toBe(false);

    coordinator.dispose();
  });

  it('proactively broadcasts extension heartbeat changes, 45s expiry timeout, and resetExtensionHeartbeat()', () => {
    vi.useFakeTimers();
    let nowMs = 5_000_000;
    let monoMs = 1_000;
    const snapshots: Array<{ connected: boolean; incognitoAllowed?: boolean | null; activeRuleCount?: number; version?: string }> = [];

    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({
        ...DEFAULT_FOCUS_LOCK_SETTINGS,
        siteRules: [{ id: 's1', pattern: 'bilibili.com', enabled: true }],
      }),
      getFocusSnapshot: () => makeFocusSnap(),
      getBridgePort: () => 47831,
      onSnapshotChanged: (snap) => {
        snapshots.push({
          connected: snap.extensionStatus.connected,
          incognitoAllowed: snap.extensionStatus.incognitoAllowed,
          activeRuleCount: snap.extensionStatus.activeRuleCount,
          version: snap.extensionStatus.extensionVersion,
        });
      },
      now: () => nowMs,
      monotonicNow: () => monoMs,
    });

    expect(coordinator.getExtensionStatus().connected).toBe(false);

    // 首次心跳连接 -> 主动广播
    coordinator.recordExtensionHeartbeat({ extensionVersion: '1.0.0', incognitoAllowed: false, activeRuleCount: 1 });
    expect(coordinator.getExtensionStatus().connected).toBe(true);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toEqual({ connected: true, incognitoAllowed: false, activeRuleCount: 1, version: '1.0.0' });

    // 元信息变化（incognitoAllowed / activeRuleCount / extensionVersion）-> 主动广播
    monoMs += 5_000;
    nowMs += 5_000;
    coordinator.recordExtensionHeartbeat({ extensionVersion: '1.0.1', incognitoAllowed: true, activeRuleCount: 3 });
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]).toEqual({ connected: true, incognitoAllowed: true, activeRuleCount: 3, version: '1.0.1' });

    // 45 秒无新心跳 -> 定时器自动触发断开广播
    monoMs += 45_001;
    nowMs += 45_001;
    vi.advanceTimersByTime(45_001);
    expect(coordinator.getExtensionStatus().connected).toBe(false);
    expect(snapshots).toHaveLength(3);
    expect(snapshots[2]?.connected).toBe(false);

    // 再次心跳后调用 resetExtensionHeartbeat() -> 立刻断开并广播
    coordinator.recordExtensionHeartbeat({ extensionVersion: '1.0.1', incognitoAllowed: true, activeRuleCount: 2 });
    expect(coordinator.getExtensionStatus().connected).toBe(true);
    const countBeforeReset = snapshots.length;
    const afterReset = coordinator.resetExtensionHeartbeat();
    expect(afterReset.connected).toBe(false);
    expect(afterReset.lastHeartbeatAtMs).toBeNull();
    expect(snapshots.length).toBe(countBeforeReset + 1);
    expect(snapshots[snapshots.length - 1]?.connected).toBe(false);

    coordinator.armLock('work-focus');
    const payload = coordinator.getBridgeStatePayload();
    expect(payload.enforcing).toBe(true);
    expect(payload.focusMode).toBe('pomodoro');
    expect(payload.focusStatus).toBe('running');
    expect(payload.siteRules).toHaveLength(1);
    expect(payload.focusLabel).toBe('期末复习');

    coordinator.dispose();
  });

  it('TM-30: requestEmergencyUnlock prefers cumulativeFocusMs and excludes break elapsedMs', async () => {
    const entries: FocusLockEarlyExitEntry[] = [];
    let focusSnap = makeFocusSnap({
      elapsedMs: 120_000,
      cumulativeFocusMs: 1_620_000,
      cycle: {
        phase: 'shortBreak',
        roundInSet: 1,
        setIndex: 1,
        roundsPerSet: 4,
        totalSets: 1,
        completedFocusRounds: 1,
        plannedFocusRounds: 4,
      },
    });
    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({ ...DEFAULT_FOCUS_LOCK_SETTINGS, gracePeriodSeconds: 60 }),
      getFocusSnapshot: () => focusSnap,
      earlyExitStore: {
        read: () => entries,
        write: (next) => { entries.splice(0, entries.length, ...next); },
      },
      now: () => 10_000,
      monotonicNow: () => 10_000,
    });
    coordinator.armLock('offscreen');
    const res1 = await coordinator.requestEmergencyUnlock({ method: 'grace' });
    expect(res1.ok).toBe(true);
    expect(entries[0]?.focusedSeconds).toBe(1620);

    // 无 cumulativeFocusMs 且处于休息段 -> focusedSeconds 为 0（不计入休息耗时）
    focusSnap = makeFocusSnap({
      elapsedMs: 180_000,
      cumulativeFocusMs: undefined,
      cycle: {
        phase: 'shortBreak',
        roundInSet: 1,
        setIndex: 1,
        roundsPerSet: 4,
        totalSets: 1,
        completedFocusRounds: 1,
        plannedFocusRounds: 4,
      },
    });
    coordinator.armLock('offscreen');
    const res2 = await coordinator.requestEmergencyUnlock({ method: 'grace' });
    expect(res2.ok).toBe(true);
    expect(entries[0]?.focusedSeconds).toBe(0);
    coordinator.dispose();
  });

  it('LM-062: truncates overlong selectionLabel and focusLabel to 80 code points', async () => {
    const longLabel = '专'.repeat(120);
    const entries: FocusLockEarlyExitEntry[] = [];
    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({
        ...DEFAULT_FOCUS_LOCK_SETTINGS,
        mode: 'work-focus',
        siteListMode: 'blacklist',
        siteRules: [{ id: 'site:bili', pattern: 'bilibili.com', enabled: true }],
      }),
      getFocusSnapshot: () => makeFocusSnap({
        selection: { type: 'custom', label: longLabel },
      }),
      earlyExitStore: {
        read: () => entries,
        write: (next) => { entries.splice(0, entries.length, ...next); },
      },
      now: () => 61_000,
      monotonicNow: () => 61_000,
    });

    coordinator.armLock('work-focus');
    expect(Array.from(coordinator.getBridgeStatePayload().focusLabel).length).toBe(80);
    const unlocked = await coordinator.requestEmergencyUnlock({ method: 'grace', reason: 'test' });
    expect(unlocked.ok).toBe(true);
    expect(Array.from(entries[0]?.selectionLabel ?? '').length).toBe(80);
    coordinator.dispose();
  });

  it('invalidates active unlock challenge when entering break-paused so it cannot be replayed after re-locking', async () => {
    let nowMs = 1_000_000;
    let monoMs = 10_000;
    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({
        ...DEFAULT_FOCUS_LOCK_SETTINGS,
        pauseDuringBreak: true,
        gracePeriodSeconds: 30,
        emergencyUnlockMode: 'cooldown_reason',
        cooldownSeconds: 60,
        minReasonLength: 12,
      }),
      getFocusSnapshot: () => makeFocusSnap(),
      now: () => nowMs,
      monotonicNow: () => monoMs,
    });

    coordinator.armLock('offscreen');
    monoMs += 35_000;
    nowMs += 35_000;
    expect(coordinator.getSnapshot().phase).toBe('locked');

    const preBreakChallenge = coordinator.beginUnlockChallenge('cooldown_reason');
    expect(preBreakChallenge).not.toBeNull();

    // 进入番茄休息暂解：必须立即清空旧解锁挑战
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
    expect(coordinator.getSnapshot().phase).toBe('break-paused');

    // 5 分钟休息结束进入第 2 轮复锁：休息前签发的 challengeId 必须被拒绝
    monoMs += 5 * 60_000;
    nowMs += 5 * 60_000;
    coordinator.syncFocusSessionSnapshot(makeFocusSnap({
      status: 'running',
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
    expect(coordinator.getSnapshot().phase).toBe('locked');

    const replayResult = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      challengeId: preBreakChallenge!.challengeId,
      reason: '尝试复用休息前签发的冷静解锁凭证',
    });
    expect(replayResult.ok).toBe(false);
    expect(coordinator.getSnapshot().enforcing).toBe(true);
    coordinator.dispose();
  });

  it('rejects issuing unlock challenges during break-paused and invalidates grace-issued challenges upon entering locked', async () => {
    let nowMs = 2_000_000;
    let monoMs = 20_000;
    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({
        ...DEFAULT_FOCUS_LOCK_SETTINGS,
        pauseDuringBreak: true,
        gracePeriodSeconds: 30,
        emergencyUnlockMode: 'cooldown_reason',
        cooldownSeconds: 60,
        minReasonLength: 12,
      }),
      getFocusSnapshot: () => makeFocusSnap(),
      now: () => nowMs,
      monotonicNow: () => monoMs,
    });

    // 1. 反悔期内预签发的 cooldown_reason 挑战在进入 locked 后必须作废，不得绕过冷静期
    coordinator.armLock('offscreen');
    expect(coordinator.getSnapshot().phase).toBe('grace');
    const preLockChallenge = coordinator.beginUnlockChallenge('cooldown_reason');
    expect(preLockChallenge).not.toBeNull();

    monoMs += 70_000;
    nowMs += 70_000;
    expect(coordinator.getSnapshot().phase).toBe('locked');

    const graceReplay = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      challengeId: preLockChallenge!.challengeId,
      reason: '尝试用反悔期预签发的凭证直接绕过冷静期',
    });
    expect(graceReplay.ok).toBe(false);
    expect(coordinator.getSnapshot().enforcing).toBe(true);

    // 2. 进入番茄休息暂解（break-paused）期间，禁止签发任何解锁挑战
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
    expect(coordinator.getSnapshot().phase).toBe('break-paused');
    expect(coordinator.beginUnlockChallenge('cooldown_reason')).toBeNull();
    expect(coordinator.beginUnlockChallenge('hold_5s')).toBeNull();
    expect(coordinator.beginUnlockChallenge('grace')).toBeNull();
    coordinator.dispose();
  });

  it('starts directly in break-paused without enforcing flash when armed during a pomodoro break with pauseDuringBreak=true', () => {
    const enforcingTransitions: Array<{ enforcing: boolean; phase: string }> = [];
    const breakSnap = makeFocusSnap({
      status: 'running',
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
    });
    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({
        ...DEFAULT_FOCUS_LOCK_SETTINGS,
        pauseDuringBreak: true,
        gracePeriodSeconds: 30,
      }),
      getFocusSnapshot: () => breakSnap,
      onEnforcingChanged: (s) => enforcingTransitions.push({ enforcing: s.enforcing, phase: s.phase }),
    });

    const armed = coordinator.armLock('offscreen');
    expect(armed.active).toBe(true);
    expect(armed.phase).toBe('break-paused');
    expect(armed.enforcing).toBe(false);
    expect(enforcingTransitions.some((t) => t.enforcing)).toBe(false);

    coordinator.syncFocusSessionSnapshot(makeFocusSnap({
      status: 'running',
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
    coordinator.dispose();
  });

  it('tracks graceRemainingSeconds, ticks to expiry, and honors grace unlock during break-paused without flashing enforcing', async () => {
    vi.useFakeTimers();
    try {
      let nowMs = 5_000_000;
      let monoMs = 50_000;
      const snapshots: FocusLockSnapshot[] = [];
      const breakSnap = makeFocusSnap({
        status: 'running',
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
      });
      const coordinator = createFocusLockCoordinator({
        getSettings: () => ({
          ...DEFAULT_FOCUS_LOCK_SETTINGS,
          pauseDuringBreak: true,
          gracePeriodSeconds: 30,
        }),
        getFocusSnapshot: () => breakSnap,
        onSnapshotChanged: (snap) => snapshots.push(snap),
        now: () => nowMs,
        monotonicNow: () => monoMs,
        setInterval: global.setInterval,
        clearInterval: global.clearInterval,
      });

      const armed = coordinator.armLock('offscreen');
      expect(armed.phase).toBe('break-paused');
      expect(armed.enforcing).toBe(false);
      expect(armed.graceRemainingSeconds).toBe(30);

      // 推进 10s：break-paused 期间倒计时正常递减且仍支持 grace 无责取消
      nowMs += 10_000;
      monoMs += 10_000;
      vi.advanceTimersByTime(10_000);
      expect(coordinator.getSnapshot().phase).toBe('break-paused');
      expect(coordinator.getSnapshot().enforcing).toBe(false);
      expect(coordinator.getSnapshot().graceRemainingSeconds).toBe(20);

      // 再推进 20s 到期：停止倒计时并清零 graceRemainingSeconds，但仍保持 break-paused（不误切 locked）
      nowMs += 20_000;
      monoMs += 20_000;
      vi.advanceTimersByTime(20_000);
      expect(coordinator.getSnapshot().phase).toBe('break-paused');
      expect(coordinator.getSnapshot().enforcing).toBe(false);
      expect(coordinator.getSnapshot().graceRemainingSeconds).toBe(0);
      expect(snapshots.some((s) => s.enforcing)).toBe(false);

      const lateGrace = await coordinator.requestEmergencyUnlock({ method: 'grace' });
      expect(lateGrace.ok).toBe(false);
      coordinator.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
