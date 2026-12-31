import { randomUUID } from 'node:crypto';
import type { FocusSessionSnapshot } from '../../src/shared/focusSessionTypes';
import {
  createInactiveFocusLockSnapshot,
  FOCUS_LOCK_EXTENSION_HEARTBEAT_TIMEOUT_MS,
  FOCUS_LOCK_MAX_EARLY_EXIT_LOGS,
  normalizeFocusLockSettings,
  type FocusLockBlockedAppEvent,
  type FocusLockEarlyExitEntry,
  type FocusLockEmergencyUnlockMode,
  type FocusLockExtensionStatus,
  type FocusLockGateAction,
  type FocusLockGateDecision,
  type FocusLockMode,
  type FocusLockSettings,
  type FocusLockSnapshot,
  type FocusLockUnlockChallenge,
  type FocusLockUnlockRequest,
  type FocusLockUnlockResult,
} from '../../src/shared/focusLockTypes';

export const FOCUS_LOCK_EARLY_EXIT_STORE_KEY = 'focusLock.earlyExitLog';

const MAX_FOCUS_LOCK_LABEL_LENGTH = 80;

const truncateFocusLockLabel = (raw?: string): string => {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const codePoints = Array.from(trimmed);
  return codePoints.length <= MAX_FOCUS_LOCK_LABEL_LENGTH
    ? trimmed
    : codePoints.slice(0, MAX_FOCUS_LOCK_LABEL_LENGTH).join('').trimEnd();
};

const UNLOCK_CHALLENGE_TOLERANCE_MS = 200;

export interface FocusLockEarlyExitStore {
  read: () => FocusLockEarlyExitEntry[];
  write: (entries: FocusLockEarlyExitEntry[]) => void;
}

export const createStoreBackedEarlyExitStore = (
  store: {
    get: (key: string) => unknown;
    set: (key: string, value: unknown) => void;
  },
  key: string = FOCUS_LOCK_EARLY_EXIT_STORE_KEY,
): FocusLockEarlyExitStore => ({
  read: () => {
    const raw = store.get(key);
    return Array.isArray(raw) ? (raw as FocusLockEarlyExitEntry[]) : [];
  },
  write: (entries) => {
    store.set(key, entries.slice(0, FOCUS_LOCK_MAX_EARLY_EXIT_LOGS));
  },
});

export interface FocusLockExtensionHeartbeatInput {
  extensionVersion?: string;
  incognitoAllowed?: boolean | null;
  activeRuleCount?: number;
}

export interface FocusLockBridgeStatePayload {
  active: boolean;
  enforcing: boolean;
  phase: FocusLockSnapshot['phase'];
  mode: FocusLockMode;
  focusMode?: FocusSessionSnapshot['mode'];
  focusStatus?: FocusSessionSnapshot['status'];
  focusLabel: string;
  displayTime: string;
  remainingSeconds: number;
  siteListMode: FocusLockSettings['siteListMode'];
  siteRules: FocusLockSettings['siteRules'];
  siteAllowExceptions: FocusLockSettings['siteAllowExceptions'];
  serverTimeMs: number;
}

export interface FocusLockCoordinatorDeps {
  getSettings: () => Partial<FocusLockSettings> | null | undefined;
  getFocusSnapshot?: () => FocusSessionSnapshot | null;
  stopFocusSession?: (options: { save: boolean }) => Promise<unknown>;
  getBridgePort?: () => number | null;
  earlyExitStore?: FocusLockEarlyExitStore;
  onSnapshotChanged?: (snapshot: FocusLockSnapshot) => void;
  onEnforcingChanged?: (state: {
    enforcing: boolean;
    mode: FocusLockMode;
    phase: FocusLockSnapshot['phase'];
    settings: FocusLockSettings;
  }) => void;
  onBlockedAppPromptChanged?: (prompt: FocusLockBlockedAppEvent | null) => void;
  now?: () => number;
  monotonicNow?: () => number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
}

export interface FocusLockCoordinator {
  getSnapshot: () => FocusLockSnapshot;
  getActiveSettings: () => FocusLockSettings;
  subscribe: (listener: (snapshot: FocusLockSnapshot) => void) => () => void;
  armLock: (mode: Exclude<FocusLockMode, 'off'>) => FocusLockSnapshot;
  disarmLock: () => FocusLockSnapshot;
  syncFocusSessionSnapshot: (focusSnapshot: FocusSessionSnapshot) => FocusLockSnapshot;
  getGateDecision: (
    action: FocusLockGateAction,
    context?: { mainWindowFullscreen?: boolean },
  ) => FocusLockGateDecision;
  beginUnlockChallenge: (
    method: 'grace' | FocusLockEmergencyUnlockMode,
  ) => FocusLockUnlockChallenge | null;
  cancelUnlockChallenge: (challengeId?: string) => boolean;
  requestEmergencyUnlock: (request: FocusLockUnlockRequest) => Promise<FocusLockUnlockResult>;
  reportBlockedApp: (event: FocusLockBlockedAppEvent) => FocusLockSnapshot;
  dismissBlockedAppPrompt: () => FocusLockSnapshot;
  recordExtensionHeartbeat: (input?: FocusLockExtensionHeartbeatInput) => FocusLockExtensionStatus;
  resetExtensionHeartbeat: () => FocusLockExtensionStatus;
  getExtensionStatus: () => FocusLockExtensionStatus;
  getBridgeStatePayload: () => FocusLockBridgeStatePayload;
  getEarlyExitLogs: () => FocusLockEarlyExitEntry[];
  dispose: () => void;
}

interface ActiveUnlockChallenge {
  challengeId: string;
  method: 'grace' | FocusLockEmergencyUnlockMode;
  issuedAtMs: number;
  startedMonoMs: number;
  requiredDurationMs: number;
  minReasonLength: number;
}

const ACTION_BLOCKED_MESSAGES: Record<FocusLockGateAction, string> = {
  quit: '当前处于专注锁定中，请先通过主界面的「紧急解锁」退出锁定。',
  'window-close': '当前处于专注锁定中，无法关闭主窗口，请先完成专注或使用「紧急解锁」。',
  'window-minimize': '当前处于离屏锁屏模式，无法最小化主窗口，请先使用「紧急解锁」。',
  'exit-fullscreen': '当前处于专注锁定中，请先完成专注或使用「紧急解锁」再退出全屏。',
  'open-external': '当前处于离屏锁屏模式，暂不允许跳转外部网页或程序。',
  'open-page': '当前处于专注锁定全屏中，暂不允许切换其他页面。',
  'open-settings': '当前处于专注锁定中，暂不允许打开设置中心。',
  'ai-focus-control': '当前处于专注锁定中，已禁止 AI 助手代为暂停或结束本次专注。',
  'cli-focus-control': '当前处于专注锁定中，已禁止外部命令行工具代为暂停或结束本次专注。',
  'backup-restore': '当前处于专注锁定中，请先解锁并结束专注后再执行备份恢复。',
  'update-install': '当前处于专注锁定中，请先完成本次专注或解锁后再安装更新。',
  'focus-stop': '当前处于专注锁定中，请通过「紧急解锁」结束本次专注。',
  'focus-pause': '当前处于专注锁定中，无法直接暂停，请通过「紧急解锁」处理。',
  'focus-reset': '当前处于专注锁定中，禁止直接重置计时。',
};

const cloneSettings = (settings: FocusLockSettings): FocusLockSettings => ({
  ...settings,
  appRules: settings.appRules.map((rule) => ({ ...rule })),
  siteRules: settings.siteRules.map((rule) => ({ ...rule })),
  siteAllowExceptions: settings.siteAllowExceptions.map((rule) => ({ ...rule })),
});

export const createFocusLockCoordinator = (
  deps: FocusLockCoordinatorDeps,
): FocusLockCoordinator => {
  const now = deps.now ?? (() => Date.now());
  const monotonicNow = deps.monotonicNow ?? (() => performance.now());
  const scheduleInterval = deps.setInterval ?? setInterval;
  const cancelInterval = deps.clearInterval ?? clearInterval;
  const scheduleTimeout = deps.setTimeout ?? setTimeout;
  const cancelTimeout = deps.clearTimeout ?? clearTimeout;

  const listeners = new Set<(snapshot: FocusLockSnapshot) => void>();
  let seq = 0;
  let ticker: ReturnType<typeof setInterval> | null = null;
  let heartbeatExpiryTimer: ReturnType<typeof setTimeout> | null = null;

  let active = false;
  let mode: FocusLockMode = 'off';
  let phase: FocusLockSnapshot['phase'] = 'inactive';
  let startedAtMs: number | null = null;
  let graceEndsAtMs: number | null = null;
  let graceEndsAtMonoMs: number | null = null;
  let hasEnteredLocked = false;
  let activeSettings: FocusLockSettings = normalizeFocusLockSettings(deps.getSettings());
  let activeChallenge: ActiveUnlockChallenge | null = null;
  let blockedAppPrompt: FocusLockBlockedAppEvent | null = null;
  let blockedHitCount = 0;

  let lastHeartbeatAtMs: number | null = null;
  let lastHeartbeatMonoMs: number | null = null;
  let extensionVersion: string | undefined;
  let incognitoAllowed: boolean | null = null;
  let activeRuleCount = 0;

  let prevEnforcingStateKey = 'false:off:inactive';

  const readLatestSettings = (): FocusLockSettings =>
    normalizeFocusLockSettings(deps.getSettings());

  const stopTicker = (): void => {
    if (ticker !== null) {
      cancelInterval(ticker);
      ticker = null;
    }
  };

  const clearHeartbeatExpiryTimer = (): void => {
    if (heartbeatExpiryTimer !== null) {
      cancelTimeout(heartbeatExpiryTimer);
      heartbeatExpiryTimer = null;
    }
  };

  const isGraceWindowActive = (): boolean => (
    active
    && !hasEnteredLocked
    && (phase === 'grace' || phase === 'break-paused')
    && graceEndsAtMonoMs !== null
  );

  const syncGracePhaseFromMonotonicClock = (): boolean => {
    if (!active || (phase !== 'grace' && phase !== 'break-paused')) {
      return false;
    }
    if (phase === 'grace') {
      if (hasEnteredLocked || graceEndsAtMonoMs === null || monotonicNow() >= graceEndsAtMonoMs) {
        hasEnteredLocked = true;
        phase = 'locked';
        activeChallenge = null;
        stopTicker();
        return true;
      }
      return false;
    }
    // break-paused 期间保持暂停执行，但首分钟反悔期到期后仍须标记 hasEnteredLocked 并停止倒计时
    if (!hasEnteredLocked && (graceEndsAtMonoMs === null || monotonicNow() >= graceEndsAtMonoMs)) {
      hasEnteredLocked = true;
      activeChallenge = null;
      stopTicker();
      return true;
    }
    return false;
  };

  const isCurrentlyInGrace = (): boolean => {
    if (
      !active
      || hasEnteredLocked
      || (phase !== 'grace' && phase !== 'break-paused')
      || graceEndsAtMonoMs === null
    ) {
      return false;
    }
    return monotonicNow() < graceEndsAtMonoMs;
  };

  const computeExtensionStatus = (): FocusLockExtensionStatus => {
    const connected =
      lastHeartbeatMonoMs !== null
      && monotonicNow() - lastHeartbeatMonoMs <= FOCUS_LOCK_EXTENSION_HEARTBEAT_TIMEOUT_MS;
    return {
      connected,
      lastHeartbeatAtMs,
      ...(extensionVersion ? { extensionVersion } : {}),
      incognitoAllowed,
      activeRuleCount,
      bridgePort: deps.getBridgePort?.() ?? null,
    };
  };

  const buildSnapshot = (incrementSeq = false): FocusLockSnapshot => {
    syncGracePhaseFromMonotonicClock();
    if (incrementSeq) {
      seq += 1;
    }
    const settingsForSnap = active ? activeSettings : readLatestSettings();
    const enforcing = active && (phase === 'grace' || phase === 'locked');
    const graceRemainingSeconds =
      isGraceWindowActive()
        ? Math.max(0, Math.ceil((graceEndsAtMonoMs! - monotonicNow()) / 1000))
        : 0;

    if (!active) {
      return createInactiveFocusLockSnapshot(settingsForSnap, computeExtensionStatus(), seq);
    }

    return {
      active,
      enforcing,
      phase,
      mode,
      startedAtMs,
      graceEndsAtMs,
      graceRemainingSeconds,
      emergencyUnlockMode: settingsForSnap.emergencyUnlockMode,
      cooldownSeconds: settingsForSnap.cooldownSeconds,
      minReasonLength: settingsForSnap.minReasonLength,
      holdSeconds: settingsForSnap.holdSeconds,
      blockedAppPrompt,
      blockedHitCount,
      extensionStatus: computeExtensionStatus(),
      seq,
    };
  };

  const notifyEnforcingTransitionIfNeeded = (): void => {
    const enforcing = active && (phase === 'grace' || phase === 'locked');
    const nextKey = `${enforcing}:${mode}:${phase}`;
    if (nextKey !== prevEnforcingStateKey) {
      prevEnforcingStateKey = nextKey;
      deps.onEnforcingChanged?.({
        enforcing,
        mode,
        phase,
        settings: cloneSettings(activeSettings),
      });
    }
  };

  const emit = (): FocusLockSnapshot => {
    syncGracePhaseFromMonotonicClock();
    notifyEnforcingTransitionIfNeeded();
    const snap = buildSnapshot(true);
    deps.onSnapshotChanged?.(snap);
    for (const listener of listeners) {
      try {
        listener(snap);
      } catch (err) {
        console.error('[focusLockCoordinator] listener threw:', err);
      }
    }
    return snap;
  };

  const ensureTicker = (): void => {
    if (ticker !== null) return;
    ticker = scheduleInterval(() => {
      if (!active) {
        stopTicker();
        return;
      }
      if (isGraceWindowActive()) {
        syncGracePhaseFromMonotonicClock();
        emit();
      } else {
        stopTicker();
      }
    }, 1000);
    (ticker as unknown as { unref?: () => void }).unref?.();
  };

  const scheduleHeartbeatExpiryTimer = (): void => {
    clearHeartbeatExpiryTimer();
    if (lastHeartbeatMonoMs === null) {
      return;
    }
    const elapsed = monotonicNow() - lastHeartbeatMonoMs;
    const delayMs = Math.max(1, FOCUS_LOCK_EXTENSION_HEARTBEAT_TIMEOUT_MS - elapsed + 1);
    heartbeatExpiryTimer = scheduleTimeout(() => {
      heartbeatExpiryTimer = null;
      if (lastHeartbeatMonoMs === null) {
        return;
      }
      if (monotonicNow() - lastHeartbeatMonoMs <= FOCUS_LOCK_EXTENSION_HEARTBEAT_TIMEOUT_MS) {
        scheduleHeartbeatExpiryTimer();
        return;
      }
      emit();
    }, delayMs);
    (heartbeatExpiryTimer as unknown as { unref?: () => void }).unref?.();
  };

  const disarmInternal = (): FocusLockSnapshot => {
    stopTicker();
    const hadPrompt = blockedAppPrompt !== null;
    active = false;
    mode = 'off';
    phase = 'inactive';
    startedAtMs = null;
    graceEndsAtMs = null;
    graceEndsAtMonoMs = null;
    hasEnteredLocked = false;
    activeChallenge = null;
    blockedAppPrompt = null;
    blockedHitCount = 0;
    if (hadPrompt) {
      deps.onBlockedAppPromptChanged?.(null);
    }
    return emit();
  };

  const armLock = (requestedMode: Exclude<FocusLockMode, 'off'>): FocusLockSnapshot => {
    if (
      (requestedMode as string) === 'off'
      || (requestedMode !== 'offscreen' && requestedMode !== 'work-focus')
    ) {
      throw new Error('专注锁定模式参数无效，禁止通过上锁接口解除锁定');
    }
    if (active) {
      throw new Error('当前已处于专注锁定中，禁止重复上锁或切换锁定模式');
    }
    let focusSnap: FocusSessionSnapshot | null = null;
    if (deps.getFocusSnapshot) {
      focusSnap = deps.getFocusSnapshot();
      if (!focusSnap || focusSnap.status !== 'running') {
        throw new Error('请先开始专注计时，再启用专注锁定');
      }
    }
    activeSettings = readLatestSettings();
    const ts = now();
    const mono = monotonicNow();
    const graceMs = activeSettings.gracePeriodSeconds * 1000;
    const isBreakPhase = Boolean(
      focusSnap?.cycle
      && (focusSnap.cycle.phase === 'shortBreak' || focusSnap.cycle.phase === 'longBreak'),
    );
    const startBreakPaused = isBreakPhase && activeSettings.pauseDuringBreak;
    active = true;
    mode = requestedMode;
    startedAtMs = ts;
    graceEndsAtMs = ts + graceMs;
    graceEndsAtMonoMs = mono + graceMs;
    hasEnteredLocked = graceMs <= 0;
    phase = startBreakPaused ? 'break-paused' : (graceMs > 0 ? 'grace' : 'locked');
    activeChallenge = null;
    blockedAppPrompt = null;
    blockedHitCount = 0;
    stopTicker();
    if (isGraceWindowActive()) {
      ensureTicker();
    }
    return emit();
  };

  const syncFocusSessionSnapshot = (focusSnapshot: FocusSessionSnapshot): FocusLockSnapshot => {
    if (!active) {
      return buildSnapshot(false);
    }

    if (focusSnapshot.status === 'idle' || focusSnapshot.status === 'completed') {
      return disarmInternal();
    }

    syncGracePhaseFromMonotonicClock();

    const isBreakPhase = Boolean(
      focusSnapshot.cycle
      && (focusSnapshot.cycle.phase === 'shortBreak' || focusSnapshot.cycle.phase === 'longBreak'),
    );

    if (isBreakPhase && activeSettings.pauseDuringBreak) {
      if (phase !== 'break-paused') {
        if (graceEndsAtMonoMs === null || monotonicNow() >= graceEndsAtMonoMs) {
          hasEnteredLocked = true;
        }
        phase = 'break-paused';
        if (isGraceWindowActive()) {
          ensureTicker();
        } else {
          stopTicker();
        }
        activeChallenge = null;
        if (blockedAppPrompt !== null) {
          blockedAppPrompt = null;
          deps.onBlockedAppPromptChanged?.(null);
        }
        return emit();
      }
      return buildSnapshot(false);
    }

    // 仅在真正恢复运行态专注时复锁，兼容番茄钟 autoStartNext=false 待确认暂停态
    if (!isBreakPhase && phase === 'break-paused' && focusSnapshot.status === 'running') {
      activeChallenge = null;
      const stillInGrace =
        !hasEnteredLocked && graceEndsAtMonoMs !== null && monotonicNow() < graceEndsAtMonoMs;
      if (stillInGrace) {
        phase = 'grace';
        ensureTicker();
      } else {
        hasEnteredLocked = true;
        phase = 'locked';
      }
      return emit();
    }

    return buildSnapshot(false);
  };

  const getGateDecision = (
    action: FocusLockGateAction,
    context?: { mainWindowFullscreen?: boolean },
  ): FocusLockGateDecision => {
    syncGracePhaseFromMonotonicClock();
    const enforcing = active && (phase === 'grace' || phase === 'locked');
    if (!enforcing) {
      return { allowed: true };
    }

    if (mode === 'offscreen') {
      return {
        allowed: false,
        reason: ACTION_BLOCKED_MESSAGES[action],
      };
    }

    // work-focus 模式：允许用户最小化主窗、关闭到托盘或切到允许的办公软件/链接，
    // 但始终拦截退出应用、设置中心（防止篡改规则）、AI/CLI 偷停、直接停表/暂停/重置、备份恢复、更新重启；
    // 若用户主动处于全屏沉浸态，也拦截退全屏与切页。
    if (
      action === 'window-minimize'
      || action === 'open-external'
      || action === 'window-close'
    ) {
      return { allowed: true };
    }

    if (
      (action === 'exit-fullscreen' || action === 'open-page')
      && context?.mainWindowFullscreen === false
    ) {
      return { allowed: true };
    }

    return {
      allowed: false,
      reason: ACTION_BLOCKED_MESSAGES[action],
    };
  };

  const beginUnlockChallenge = (
    method: 'grace' | FocusLockEmergencyUnlockMode,
  ): FocusLockUnlockChallenge | null => {
    if (!active || mode === 'off' || phase === 'break-paused') {
      activeChallenge = null;
      return null;
    }

    if (syncGracePhaseFromMonotonicClock()) {
      emit();
    }

    const inGrace = isCurrentlyInGrace();
    if (method === 'grace') {
      if (!inGrace) {
        return null;
      }
      const challenge: ActiveUnlockChallenge = {
        challengeId: randomUUID(),
        method: 'grace',
        issuedAtMs: now(),
        startedMonoMs: monotonicNow(),
        requiredDurationMs: 0,
        minReasonLength: 0,
      };
      activeChallenge = challenge;
      return {
        challengeId: challenge.challengeId,
        method: challenge.method,
        issuedAtMs: challenge.issuedAtMs,
        requiredDurationMs: challenge.requiredDurationMs,
        minReasonLength: challenge.minReasonLength,
      };
    }

    if (!inGrace && method !== activeSettings.emergencyUnlockMode) {
      return null;
    }

    const requiredDurationMs =
      method === 'cooldown_reason'
        ? activeSettings.cooldownSeconds * 1000
        : activeSettings.holdSeconds * 1000;
    const minReasonLength =
      method === 'cooldown_reason' ? activeSettings.minReasonLength : 0;

    const challenge: ActiveUnlockChallenge = {
      challengeId: randomUUID(),
      method,
      issuedAtMs: now(),
      startedMonoMs: monotonicNow(),
      requiredDurationMs,
      minReasonLength,
    };
    activeChallenge = challenge;
    return {
      challengeId: challenge.challengeId,
      method: challenge.method,
      issuedAtMs: challenge.issuedAtMs,
      requiredDurationMs: challenge.requiredDurationMs,
      minReasonLength: challenge.minReasonLength,
    };
  };

  const cancelUnlockChallenge = (challengeId?: string): boolean => {
    if (!activeChallenge) {
      return false;
    }
    if (challengeId !== undefined && activeChallenge.challengeId !== challengeId) {
      return false;
    }
    activeChallenge = null;
    return true;
  };

  const appendEarlyExitLog = (entry: FocusLockEarlyExitEntry): void => {
    if (!deps.earlyExitStore) return;
    try {
      const existing = deps.earlyExitStore.read();
      deps.earlyExitStore.write([entry, ...existing].slice(0, FOCUS_LOCK_MAX_EARLY_EXIT_LOGS));
    } catch (err) {
      console.error('[focusLockCoordinator] Failed to persist early exit log:', err);
    }
  };

  const requestEmergencyUnlock = async (
    request: FocusLockUnlockRequest,
  ): Promise<FocusLockUnlockResult> => {
    if (!active || mode === 'off') {
      return { ok: true, snapshot: buildSnapshot(false) };
    }

    if (syncGracePhaseFromMonotonicClock()) {
      emit();
    }

    const currentNow = now();
    const currentMono = monotonicNow();
    const inGrace = isCurrentlyInGrace();
    const rawReason = typeof request.reason === 'string' ? request.reason.trim() : '';
    let resolvedReason = rawReason.length > 2000 ? rawReason.slice(0, 2000) : rawReason;

    if (request.method === 'grace') {
      if (!inGrace) {
        return {
          ok: false,
          error: '首分钟无责反悔期已过，请使用当前设置的紧急解锁方式。',
          snapshot: buildSnapshot(false),
        };
      }
      resolvedReason = resolvedReason || '首分钟无责取消';
    } else if (!inGrace) {
      if (request.method !== activeSettings.emergencyUnlockMode) {
        return {
          ok: false,
          error: '解锁方式与当前专注锁定设置不一致，请刷新解锁弹层后重试。',
          snapshot: buildSnapshot(false),
        };
      }

      const providedChallengeId =
        typeof request.challengeId === 'string' ? request.challengeId.trim() : '';
      if (
        !providedChallengeId
        || !activeChallenge
        || activeChallenge.challengeId !== providedChallengeId
        || activeChallenge.method !== request.method
      ) {
        return {
          ok: false,
          error: '解锁计时凭证无效或已失效，请重新开始紧急解锁计时。',
          snapshot: buildSnapshot(false),
        };
      }

      const elapsedMonoMs = currentMono - activeChallenge.startedMonoMs;
      const minRequiredMs = Math.max(
        0,
        activeChallenge.requiredDurationMs - UNLOCK_CHALLENGE_TOLERANCE_MS,
      );

      if (request.method === 'cooldown_reason') {
        if (elapsedMonoMs < minRequiredMs) {
          return {
            ok: false,
            error: `请先等待满 ${activeSettings.cooldownSeconds} 秒冷静倒计时再解锁。`,
            snapshot: buildSnapshot(false),
          };
        }
        if (Array.from(resolvedReason).length < activeSettings.minReasonLength) {
          return {
            ok: false,
            error: `请至少填写 ${activeSettings.minReasonLength} 个字的放弃原因。`,
            snapshot: buildSnapshot(false),
          };
        }
      } else if (request.method === 'hold_5s') {
        if (elapsedMonoMs < minRequiredMs) {
          return {
            ok: false,
            error: `请持续按住解锁按钮满 ${activeSettings.holdSeconds} 秒。`,
            snapshot: buildSnapshot(false),
          };
        }
        resolvedReason = resolvedReason || `长按 ${activeSettings.holdSeconds} 秒紧急解锁`;
      }
    }

    // 校验通过后立即消费并作废挑战，防止重放
    activeChallenge = null;

    const focusSnap = deps.getFocusSnapshot?.() ?? null;
    // TM-30: 提前解锁日志优先取跨轮累计专注时长，回退 elapsedMs 时排除休息段
    const isBreakPhase = Boolean(
      focusSnap?.cycle
      && (focusSnap.cycle.phase === 'shortBreak' || focusSnap.cycle.phase === 'longBreak'),
    );
    const focusedMs = focusSnap
      ? (
        typeof focusSnap.cumulativeFocusMs === 'number' && Number.isFinite(focusSnap.cumulativeFocusMs)
          ? Math.max(0, focusSnap.cumulativeFocusMs)
          : (isBreakPhase ? 0 : Math.max(0, focusSnap.elapsedMs ?? 0))
      )
      : startedAtMs !== null
        ? Math.max(0, currentNow - startedAtMs)
        : 0;
    const focusedSeconds = Math.max(0, Math.floor(focusedMs / 1000));

    const entry: FocusLockEarlyExitEntry = {
      id: randomUUID(),
      exitedAtIso: new Date(currentNow).toISOString(),
      mode,
      method: inGrace ? 'grace' : request.method,
      reason: Array.from(resolvedReason).slice(0, 300).join(''),
      focusedSeconds,
      ...(focusSnap?.selection?.label ? { selectionLabel: truncateFocusLockLabel(focusSnap.selection.label) } : {}),
    };
    appendEarlyExitLog(entry);

    const nextSnapshot = disarmInternal();

    if (request.stopFocusAfterUnlock && deps.stopFocusSession) {
      try {
        await deps.stopFocusSession({ save: request.saveFocus !== false });
      } catch (err) {
        console.error('[focusLockCoordinator] Failed to stop focus session after unlock:', err);
      }
    }

    return {
      ok: true,
      snapshot: nextSnapshot,
      entry,
    };
  };

  const reportBlockedApp = (event: FocusLockBlockedAppEvent): FocusLockSnapshot => {
    syncGracePhaseFromMonotonicClock();
    if (!active || mode !== 'work-focus' || (phase !== 'grace' && phase !== 'locked')) {
      return buildSnapshot(false);
    }
    blockedAppPrompt = event;
    blockedHitCount += 1;
    deps.onBlockedAppPromptChanged?.(event);
    return emit();
  };

  const dismissBlockedAppPrompt = (): FocusLockSnapshot => {
    if (blockedAppPrompt === null) {
      return buildSnapshot(false);
    }
    blockedAppPrompt = null;
    deps.onBlockedAppPromptChanged?.(null);
    return emit();
  };

  const recordExtensionHeartbeat = (
    input: FocusLockExtensionHeartbeatInput = {},
  ): FocusLockExtensionStatus => {
    const prevConnected = computeExtensionStatus().connected;
    const prevVersion = extensionVersion;
    const prevIncognito = incognitoAllowed;
    const prevRuleCount = activeRuleCount;

    lastHeartbeatAtMs = now();
    lastHeartbeatMonoMs = monotonicNow();
    if (typeof input.extensionVersion === 'string' && input.extensionVersion.trim()) {
      extensionVersion = input.extensionVersion.trim().slice(0, 32);
    }
    if (input.incognitoAllowed === true || input.incognitoAllowed === false || input.incognitoAllowed === null) {
      incognitoAllowed = input.incognitoAllowed;
    }
    if (typeof input.activeRuleCount === 'number' && Number.isFinite(input.activeRuleCount)) {
      activeRuleCount = Math.max(0, Math.round(input.activeRuleCount));
    }

    scheduleHeartbeatExpiryTimer();

    const status = computeExtensionStatus();
    const changed =
      prevConnected !== status.connected
      || prevVersion !== extensionVersion
      || prevIncognito !== incognitoAllowed
      || prevRuleCount !== activeRuleCount;
    if (changed) {
      emit();
    }
    return status;
  };

  const resetExtensionHeartbeat = (): FocusLockExtensionStatus => {
    const hadState =
      computeExtensionStatus().connected
      || lastHeartbeatAtMs !== null
      || lastHeartbeatMonoMs !== null
      || extensionVersion !== undefined
      || incognitoAllowed !== null
      || activeRuleCount !== 0;
    clearHeartbeatExpiryTimer();
    lastHeartbeatAtMs = null;
    lastHeartbeatMonoMs = null;
    extensionVersion = undefined;
    incognitoAllowed = null;
    activeRuleCount = 0;
    const status = computeExtensionStatus();
    if (hadState) {
      emit();
    }
    return status;
  };

  const getBridgeStatePayload = (): FocusLockBridgeStatePayload => {
    syncGracePhaseFromMonotonicClock();
    const settings = active ? activeSettings : readLatestSettings();
    const focusSnap = deps.getFocusSnapshot?.() ?? null;
    const enforcing = active && (phase === 'grace' || phase === 'locked');
    return {
      active,
      enforcing,
      phase,
      mode,
      focusMode: focusSnap?.mode ?? 'stopwatch',
      focusStatus: focusSnap?.status ?? 'idle',
      focusLabel: truncateFocusLockLabel(focusSnap?.selection?.label) || '专注进行中',
      displayTime: focusSnap?.displayTime ?? '00:00',
      remainingSeconds: focusSnap?.timeSeconds ?? 0,
      siteListMode: settings.siteListMode,
      siteRules: settings.siteRules,
      siteAllowExceptions: settings.siteAllowExceptions,
      serverTimeMs: now(),
    };
  };

  return {
    getSnapshot: () => buildSnapshot(false),
    getActiveSettings: () => cloneSettings(active ? activeSettings : readLatestSettings()),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    armLock,
    disarmLock: disarmInternal,
    syncFocusSessionSnapshot,
    getGateDecision,
    beginUnlockChallenge,
    cancelUnlockChallenge,
    requestEmergencyUnlock,
    reportBlockedApp,
    dismissBlockedAppPrompt,
    recordExtensionHeartbeat,
    resetExtensionHeartbeat,
    getExtensionStatus: computeExtensionStatus,
    getBridgeStatePayload,
    getEarlyExitLogs: () => deps.earlyExitStore?.read() ?? [],
    dispose: () => {
      stopTicker();
      clearHeartbeatExpiryTimer();
      activeChallenge = null;
      listeners.clear();
    },
  };
};
