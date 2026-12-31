import type { ExternalBridgeMode } from '../../src/shared/externalAgentTypes';

export const HEADLESS_BRIDGE_FLAG = '--headless-bridge';
export const DEFAULT_HEADLESS_IDLE_TIMEOUT_MS = 300_000;

export function hasHeadlessBridgeFlag(
  argv: readonly string[] = process.argv,
): boolean {
  return argv.includes(HEADLESS_BRIDGE_FLAG);
}

export interface HeadlessBridgeLifecycleDeps {
  initialMode?: ExternalBridgeMode;
  argv?: readonly string[];
  idleTimeoutMs?: number;
  busyRetryDelayMs?: number;
  isBusy?: () => boolean;
  onPromoteToGui?: () => Promise<void> | void;
  onRevealGui?: () => Promise<void> | void;
  onIdleExit?: () => Promise<void> | void;
}

export interface PromoteToGuiResult {
  promoted: boolean;
  mode: ExternalBridgeMode;
}

export interface SecondInstanceActionResult {
  action:
    | 'promoted_to_gui'
    | 'kept_headless'
    | 'revealed_gui'
    | 'relaunch_gui_scheduled'
    | 'ignored';
  mode: ExternalBridgeMode;
}

export interface HeadlessBridgeLifecycle {
  getMode: () => ExternalBridgeMode;
  isHeadless: () => boolean;
  isDisposed: () => boolean;
  isIdleExitTriggered: () => boolean;
  getIdleTimeoutMs: () => number;
  start: () => void;
  recordActivity: () => void;
  promoteHeadlessToGui: () => Promise<PromoteToGuiResult>;
  handleSecondInstance: (
    commandLine: readonly string[],
    workingDirectory?: string,
  ) => Promise<SecondInstanceActionResult>;
  consumePendingGuiRelaunch: () => boolean;
  dispose: () => void;
}

export function createHeadlessBridgeLifecycle(
  deps: HeadlessBridgeLifecycleDeps = {},
): HeadlessBridgeLifecycle {
  let mode: ExternalBridgeMode =
    deps.initialMode ?? (hasHeadlessBridgeFlag(deps.argv) ? 'headless' : 'gui');
  const idleTimeoutMs = Math.max(1, deps.idleTimeoutMs ?? DEFAULT_HEADLESS_IDLE_TIMEOUT_MS);
  const busyRetryDelayMs = Math.max(
    1,
    deps.busyRetryDelayMs ?? Math.min(idleTimeoutMs, 5_000),
  );

  let disposed = false;
  let idleExitTriggered = false;
  let guiRelaunchScheduled = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let promotingPromise: Promise<PromoteToGuiResult> | null = null;

  const clearIdleTimer = (): void => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const scheduleIdleCheck = (delayMs: number): void => {
    clearIdleTimer();
    if (disposed || mode !== 'headless' || promotingPromise || idleExitTriggered) {
      return;
    }
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (disposed || mode !== 'headless' || promotingPromise || idleExitTriggered) {
        return;
      }
      if (deps.isBusy?.()) {
        scheduleIdleCheck(busyRetryDelayMs);
        return;
      }
      idleExitTriggered = true;
      void Promise.resolve()
        .then(() => deps.onIdleExit?.())
        .catch((error) => {
          console.error('[HeadlessLifecycle] onIdleExit failed:', error);
        });
    }, delayMs);
  };

  const recordActivity = (): void => {
    if (disposed || mode !== 'headless' || promotingPromise || idleExitTriggered) {
      return;
    }
    scheduleIdleCheck(idleTimeoutMs);
  };

  const promoteHeadlessToGui = async (): Promise<PromoteToGuiResult> => {
    if (disposed || idleExitTriggered) {
      return { promoted: false, mode };
    }
    if (promotingPromise) {
      return promotingPromise;
    }
    if (mode === 'gui') {
      await deps.onRevealGui?.();
      return { promoted: false, mode: 'gui' };
    }

    clearIdleTimer();
    let failed = false;
    const pending = Promise.resolve()
      .then(() => deps.onPromoteToGui?.())
      .then((): PromoteToGuiResult => {
        mode = 'gui';
        return { promoted: true, mode: 'gui' };
      })
      .catch((error: unknown) => {
        failed = true;
        throw error;
      })
      .finally(() => {
        if (promotingPromise === pending) {
          promotingPromise = null;
        }
        if (failed && !disposed && mode === 'headless' && !idleExitTriggered) {
          scheduleIdleCheck(idleTimeoutMs);
        }
      });

    promotingPromise = pending;
    return pending;
  };

  const handleSecondInstance = async (
    commandLine: readonly string[],
    _workingDirectory?: string,
  ): Promise<SecondInstanceActionResult> => {
    const secondInstanceIsHeadless = hasHeadlessBridgeFlag(commandLine);

    if (idleExitTriggered) {
      if (!secondInstanceIsHeadless) {
        guiRelaunchScheduled = true;
        return { action: 'relaunch_gui_scheduled', mode };
      }
      return { action: 'ignored', mode };
    }

    if (disposed) {
      return { action: 'ignored', mode };
    }

    if (mode === 'headless') {
      if (!secondInstanceIsHeadless) {
        const result = await promoteHeadlessToGui();
        return {
          action: result.promoted ? 'promoted_to_gui' : 'revealed_gui',
          mode: result.mode,
        };
      }
      recordActivity();
      return { action: 'kept_headless', mode };
    }

    // GUI mode never downgrades to headless; background --headless-bridge launches
    // must stay silent without popping a tray-minimized GUI window or stealing focus.
    if (secondInstanceIsHeadless) {
      return { action: 'ignored', mode: 'gui' };
    }

    await deps.onRevealGui?.();
    return { action: 'revealed_gui', mode: 'gui' };
  };

  return {
    getMode: () => mode,
    isHeadless: () => mode === 'headless',
    isDisposed: () => disposed,
    isIdleExitTriggered: () => idleExitTriggered,
    getIdleTimeoutMs: () => idleTimeoutMs,
    start: () => {
      if (mode === 'headless') {
        scheduleIdleCheck(idleTimeoutMs);
      }
    },
    recordActivity,
    promoteHeadlessToGui,
    handleSecondInstance,
    consumePendingGuiRelaunch: () => {
      const pending = guiRelaunchScheduled;
      guiRelaunchScheduled = false;
      return pending;
    },
    dispose: () => {
      disposed = true;
      clearIdleTimer();
    },
  };
}
