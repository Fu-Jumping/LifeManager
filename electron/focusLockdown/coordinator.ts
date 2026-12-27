import { randomUUID } from 'node:crypto';
import type { FocusSessionSnapshot } from '../../src/shared/focusSessionTypes';
import {
  createInactiveFocusLockSnapshot,
  FOCUS_LOCK_EXTENSION_HEARTBEAT_TIMEOUT_MS,
  FOCUS_LOCK_MAX_EARLY_EXIT_LOGS,
  normalizeFocusLockSettings,
  type FocusLockBlockedAppEvent,
  type FocusLockEarlyExitEntry,
  type FocusLockExtensionStatus,
  type FocusLockGateAction,
  type FocusLockGateDecision,
  type FocusLockMode,
  type FocusLockSettings,
  type FocusLockSnapshot,
  type FocusLockUnlockRequest,
  type FocusLockUnlockResult,
} from '../../src/shared/focusLockTypes';

export const FOCUS_LOCK_EARLY_EXIT_STORE_KEY = 'focusLock.earlyExitLog';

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
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
}

export interface FocusLockCoordinator {
  getSnapshot: () => FocusLockSnapshot;
  subscribe: (listener: (snapshot: FocusLockSnapshot) => void) => () => void;
  armLock: (mode: FocusLockMode) => FocusLockSnapshot;
  disarmLock: () => FocusLockSnapshot;
  syncFocusSessionSnapshot: (focusSnapshot: FocusSessionSnapshot) => FocusLockSnapshot;
  getGateDecision: (
    action: FocusLockGateAction,
    context?: { mainWindowFullscreen?: boolean },
  ) => FocusLockGateDecision;
  requestEmergencyUnlock: (request: FocusLockUnlockRequest) => Promise<FocusLockUnlockResult>;
  reportBlockedApp: (event: FocusLockBlockedAppEvent) => FocusLockSnapshot;
  dismissBlockedAppPrompt: () => FocusLockSnapshot;
  recordExtensionHeartbeat: (input?: FocusLockExtensionHeartbeatInput) => FocusLockExtensionStatus;
  getExtensionStatus: () => FocusLockExtensionStatus;
  getBridgeStatePayload: () => FocusLockBridgeStatePayload;
  getEarlyExitLogs: () => FocusLockEarlyExitEntry[];
  dispose: () => void;
}

const ACTION_BLOCKED_MESSAGES: Record<FocusLockGateAction, string> = {
  quit: '当前处于专注锁定中，请先通过主界面的「紧急解锁」退出锁定。',
  'window-close': '当前处于专注锁定中，无法关闭主窗口，请先完成专注或使用「紧急解锁」。',
  'window-minimize': '当前处于离屏锁屏模式，无法最小化主窗口，请先使用「紧急解锁」。',
  'exit-fullscreen': '当前处于专注锁定中，请先完成专注或使用「紧急解锁」再退出全屏。',
  'open-external': '当前处于离屏锁屏模式，暂不允许跳转外部网页或程序。',
  'open-page': '当前处于专注锁定全屏中，暂不允许切换其他页面。',
  'open-settings': '当前处于专注锁定全屏中，暂不允许打开设置中心。',
  'ai-focus-control': '当前处于专注锁定中，已禁止 AI 助手代为暂停或结束本次专注。',
  'cli-focus-control': '当前处于专注锁定中，已禁止外部命令行工具代为暂停或结束本次专注。',
  'backup-restore': '当前处于专注锁定中，请先解锁并结束专注后再执行备份恢复。',
  'update-install': '当前处于专注锁定中，请先完成本次专注或解锁后再安装更新。',
  'focus-stop': '当前处于专注锁定中，请通过「紧急解锁」结束本次专注。',
  'focus-pause': '当前处于专注锁定中，无法直接暂停，请通过「紧急解锁」处理。',
  'focus-reset': '当前处于专注锁定中，禁止直接重置计时。',
};

export const createFocusLockCoordinator = (
  deps: FocusLockCoordinatorDeps,
): FocusLockCoordinator => {
  const now = deps.now ?? (() => Date.now());
  const scheduleInterval = deps.setInterval ?? setInterval;
  const cancelInterval = deps.clearInterval ?? clearInterval;

  const listeners = new Set<(snapshot: FocusLockSnapshot) => void>();
  let seq = 0;
  let ticker: ReturnType<typeof setInterval> | null = null;

  let active = false;
  let mode: FocusLockMode = 'off';
  let phase: FocusLockSnapshot['phase'] = 'inactive';
  let startedAtMs: number | null = null;
  let graceEndsAtMs: number | null = null;
  let activeSettings: FocusLockSettings = normalizeFocusLockSettings(deps.getSettings());
  let blockedAppPrompt: FocusLockBlockedAppEvent | null = null;
  let blockedHitCount = 0;

  let lastHeartbeatAtMs: number | null = null;
  let extensionVersion: string | undefined;
  let incognitoAllowed: boolean | null = null;
  let activeRuleCount = 0;

  let prevEnforcingStateKey = 'false:off:inactive';

  const readLatestSettings = (): FocusLockSettings =>
    normalizeFocusLockSettings(deps.getSettings());

  const computeExtensionStatus = (): FocusLockExtensionStatus => {
    const currentNow = now();
    const connected =
      lastHeartbeatAtMs !== null
      && currentNow - lastHeartbeatAtMs <= FOCUS_LOCK_EXTENSION_HEARTBEAT_TIMEOUT_MS;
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
    if (incrementSeq) {
      seq += 1;
    }
    const settingsForSnap = active ? activeSettings : readLatestSettings();
    const enforcing = active && (phase === 'grace' || phase === 'locked');
    const graceRemainingSeconds =
      phase === 'grace' && graceEndsAtMs !== null
        ? Math.max(0, Math.ceil((graceEndsAtMs - now()) / 1000))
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

  const stopTicker = (): void => {
    if (ticker !== null) {
      cancelInterval(ticker);
      ticker = null;
    }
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
        settings: activeSettings,
      });
    }
  };

  const emit = (): FocusLockSnapshot => {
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
      if (phase === 'grace' && graceEndsAtMs !== null) {
        if (now() >= graceEndsAtMs) {
          phase = 'locked';
          stopTicker();
        }
        emit();
      } else {
        stopTicker();
      }
    }, 1000);
    (ticker as unknown as { unref?: () => void }).unref?.();
  };

  const disarmInternal = (): FocusLockSnapshot => {
    stopTicker();
    const hadPrompt = blockedAppPrompt !== null;
    active = false;
    mode = 'off';
    phase = 'inactive';
    startedAtMs = null;
    graceEndsAtMs = null;
    blockedAppPrompt = null;
    blockedHitCount = 0;
    if (hadPrompt) {
      deps.onBlockedAppPromptChanged?.(null);
    }
    return emit();
  };

  const armLock = (requestedMode: FocusLockMode): FocusLockSnapshot => {
    if (requestedMode === 'off') {
      return disarmInternal();
    }
    activeSettings = readLatestSettings();
    const ts = now();
    active = true;
    mode = requestedMode;
    startedAtMs = ts;
    graceEndsAtMs = ts + activeSettings.gracePeriodSeconds * 1000;
    phase = activeSettings.gracePeriodSeconds > 0 ? 'grace' : 'locked';
    blockedAppPrompt = null;
    blockedHitCount = 0;
    stopTicker();
    if (phase === 'grace') {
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

    const isBreakPhase = Boolean(
      focusSnapshot.cycle
      && (focusSnapshot.cycle.phase === 'shortBreak' || focusSnapshot.cycle.phase === 'longBreak'),
    );

    if (isBreakPhase && activeSettings.pauseDuringBreak) {
      if (phase !== 'break-paused') {
        stopTicker();
        phase = 'break-paused';
        if (blockedAppPrompt !== null) {
          blockedAppPrompt = null;
          deps.onBlockedAppPromptChanged?.(null);
        }
        return emit();
      }
      return buildSnapshot(false);
    }

    if (!isBreakPhase && phase === 'break-paused') {
      const stillInGrace = graceEndsAtMs !== null && now() < graceEndsAtMs;
      phase = stillInGrace ? 'grace' : 'locked';
      if (phase === 'grace') {
        ensureTicker();
      }
      return emit();
    }

    return buildSnapshot(false);
  };

  const getGateDecision = (
    action: FocusLockGateAction,
    context?: { mainWindowFullscreen?: boolean },
  ): FocusLockGateDecision => {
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

    // work-focus 模式：允许用户最小化主窗或切到允许的办公软件/链接，
    // 但始终拦截退出应用、AI/CLI 偷停、直接停表/暂停/重置、备份恢复、更新重启；
    // 若用户主动处于全屏沉浸态，也拦截退全屏、切页与呼出设置。
    if (
      action === 'window-minimize'
      || action === 'open-external'
      || action === 'window-close'
    ) {
      return { allowed: true };
    }

    if (
      (action === 'exit-fullscreen' || action === 'open-page' || action === 'open-settings')
      && context?.mainWindowFullscreen === false
    ) {
      return { allowed: true };
    }

    return {
      allowed: false,
      reason: ACTION_BLOCKED_MESSAGES[action],
    };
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

    const currentNow = now();
    const inGrace = phase === 'grace' && graceEndsAtMs !== null && currentNow < graceEndsAtMs;
    let resolvedReason = (request.reason ?? '').trim();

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

      if (request.method === 'cooldown_reason') {
        const requiredWaitMs = activeSettings.cooldownSeconds * 1000 - 250;
        if (typeof request.waitedMs !== 'number' || request.waitedMs < requiredWaitMs) {
          return {
            ok: false,
            error: `请先等待满 ${activeSettings.cooldownSeconds} 秒冷静倒计时再解锁。`,
            snapshot: buildSnapshot(false),
          };
        }
        if (resolvedReason.length < activeSettings.minReasonLength) {
          return {
            ok: false,
            error: `请至少填写 ${activeSettings.minReasonLength} 个字的放弃原因。`,
            snapshot: buildSnapshot(false),
          };
        }
      } else if (request.method === 'hold_5s') {
        const requiredHoldMs = activeSettings.holdSeconds * 1000 - 150;
        if (typeof request.heldMs !== 'number' || request.heldMs < requiredHoldMs) {
          return {
            ok: false,
            error: `请持续按住解锁按钮满 ${activeSettings.holdSeconds} 秒。`,
            snapshot: buildSnapshot(false),
          };
        }
        resolvedReason = resolvedReason || `长按 ${activeSettings.holdSeconds} 秒紧急解锁`;
      }
    }

    const focusSnap = deps.getFocusSnapshot?.() ?? null;
    const focusedSeconds = focusSnap
      ? Math.max(0, Math.floor((focusSnap.elapsedMs ?? 0) / 1000))
      : startedAtMs !== null
        ? Math.max(0, Math.floor((currentNow - startedAtMs) / 1000))
        : 0;

    const entry: FocusLockEarlyExitEntry = {
      id: randomUUID(),
      exitedAtIso: new Date(currentNow).toISOString(),
      mode,
      method: inGrace ? 'grace' : request.method,
      reason: resolvedReason.slice(0, 300),
      focusedSeconds,
      ...(focusSnap?.selection?.label ? { selectionLabel: focusSnap.selection.label } : {}),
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
    lastHeartbeatAtMs = now();
    if (typeof input.extensionVersion === 'string' && input.extensionVersion.trim()) {
      extensionVersion = input.extensionVersion.trim().slice(0, 32);
    }
    if (input.incognitoAllowed === true || input.incognitoAllowed === false || input.incognitoAllowed === null) {
      incognitoAllowed = input.incognitoAllowed;
    }
    if (typeof input.activeRuleCount === 'number' && Number.isFinite(input.activeRuleCount)) {
      activeRuleCount = Math.max(0, Math.round(input.activeRuleCount));
    }
    const status = computeExtensionStatus();
    if (!prevConnected && status.connected) {
      emit();
    }
    return status;
  };

  const getBridgeStatePayload = (): FocusLockBridgeStatePayload => {
    const settings = active ? activeSettings : readLatestSettings();
    const focusSnap = deps.getFocusSnapshot?.() ?? null;
    const enforcing = active && (phase === 'grace' || phase === 'locked');
    return {
      active,
      enforcing,
      phase,
      mode,
      focusLabel: focusSnap?.selection?.label ?? '专注进行中',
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
    requestEmergencyUnlock,
    reportBlockedApp,
    dismissBlockedAppPrompt,
    recordExtensionHeartbeat,
    getExtensionStatus: computeExtensionStatus,
    getBridgeStatePayload,
    getEarlyExitLogs: () => deps.earlyExitStore?.read() ?? [],
    dispose: () => {
      stopTicker();
      listeners.clear();
    },
  };
};
