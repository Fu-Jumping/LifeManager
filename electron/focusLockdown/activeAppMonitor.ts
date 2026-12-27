import {
  isSystemExemptProcess,
  shouldBlockDesktopApp,
  type FocusLockBlockedAppEvent,
  type FocusLockSettings,
} from '../../src/shared/focusLockTypes';
import {
  createWinActiveAppProbe,
  type ForegroundAppInfo,
  type NativeForegroundProbe,
} from './winActiveAppMonitor';
import { createMacActiveAppProbe } from './macActiveAppMonitor';

export type { ForegroundAppInfo, NativeForegroundProbe };

export interface ActiveAppMonitorDeps {
  getSettings: () => FocusLockSettings;
  onBlockedAppDetected: (event: FocusLockBlockedAppEvent) => void;
  probe?: NativeForegroundProbe;
  ownPid?: number;
  pollIntervalMs?: number;
  debounceMs?: number;
  now?: () => number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  onError?: (error: unknown) => void;
}

export interface ActiveAppMonitor {
  start: () => void;
  stop: () => void;
  isRunning: () => boolean;
  pollOnce: () => Promise<FocusLockBlockedAppEvent | null>;
}

const createNoopProbe = (): NativeForegroundProbe => ({
  getForegroundApp: async () => null,
  minimizeOrHideApp: async () => false,
});

const createDefaultPlatformProbe = (): NativeForegroundProbe => {
  if (process.platform === 'win32') {
    return createWinActiveAppProbe();
  }
  if (process.platform === 'darwin') {
    return createMacActiveAppProbe();
  }
  return createNoopProbe();
};

export const createActiveAppMonitor = (deps: ActiveAppMonitorDeps): ActiveAppMonitor => {
  const probe = deps.probe ?? createDefaultPlatformProbe();
  const ownPid = deps.ownPid ?? process.pid;
  const pollIntervalMs = Math.max(250, deps.pollIntervalMs ?? 500);
  const debounceMs = Math.max(500, deps.debounceMs ?? 2500);
  const now = deps.now ?? (() => Date.now());
  const scheduleInterval = deps.setInterval ?? setInterval;
  const cancelInterval = deps.clearInterval ?? clearInterval;

  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let inFlight = false;
  let lastBlockedKey: string | null = null;
  let lastBlockedAtMs = 0;

  const isMatchedOrBlocked = (app: ForegroundAppInfo, settings: FocusLockSettings): boolean => {
    if (app.pid > 0 && app.pid === ownPid) {
      return false;
    }
    if (isSystemExemptProcess(app.processName, app.appName)) {
      return false;
    }
    if (app.bundleId && isSystemExemptProcess(app.bundleId, app.appName)) {
      return false;
    }

    const enabledRules = settings.appRules.filter((rule) => rule.enabled);
    if (enabledRules.length === 0) {
      return false;
    }

    if (settings.appListMode === 'whitelist') {
      const blockedByProcess = shouldBlockDesktopApp(app.processName, settings, app.appName);
      if (!blockedByProcess) return false;
      if (app.bundleId) {
        return shouldBlockDesktopApp(app.bundleId, settings, app.appName);
      }
      return true;
    }

    if (shouldBlockDesktopApp(app.processName, settings, app.appName)) {
      return true;
    }
    if (app.bundleId && shouldBlockDesktopApp(app.bundleId, settings, app.appName)) {
      return true;
    }
    return false;
  };

  const pollOnce = async (): Promise<FocusLockBlockedAppEvent | null> => {
    if (inFlight) return null;
    inFlight = true;
    try {
      const app = await probe.getForegroundApp();
      if (!app) {
        lastBlockedKey = null;
        return null;
      }

      const settings = deps.getSettings();
      if (!isMatchedOrBlocked(app, settings)) {
        lastBlockedKey = null;
        return null;
      }

      const key = `${app.pid}:${app.processName.toLowerCase()}`;
      const ts = now();
      if (lastBlockedKey === key && ts - lastBlockedAtMs < debounceMs) {
        return null;
      }

      let minimized = false;
      if (settings.minimizeBlockedApp) {
        try {
          minimized = await probe.minimizeOrHideApp(app);
        } catch (err) {
          deps.onError?.(err);
        }
      }

      lastBlockedKey = key;
      lastBlockedAtMs = ts;

      const matchedRule = settings.appRules.find(
        (rule) =>
          rule.enabled
          && (rule.name.toLowerCase() === app.processName.toLowerCase()
            || rule.name.toLowerCase().replace(/\.exe$/, '') === app.appName.toLowerCase()
            || (app.bundleId && rule.name.toLowerCase() === app.bundleId.toLowerCase())),
      );

      const event: FocusLockBlockedAppEvent = {
        appName: matchedRule?.label || app.appName || app.processName,
        processName: app.processName,
        ...(app.windowTitle ? { windowTitle: app.windowTitle } : {}),
        detectedAtMs: ts,
        minimized,
      };
      deps.onBlockedAppDetected(event);
      return event;
    } catch (err) {
      deps.onError?.(err);
      return null;
    } finally {
      inFlight = false;
    }
  };

  const start = (): void => {
    if (running) return;
    running = true;
    lastBlockedKey = null;
    lastBlockedAtMs = 0;
    timer = scheduleInterval(() => {
      if (!running) return;
      void pollOnce();
    }, pollIntervalMs);
    (timer as unknown as { unref?: () => void }).unref?.();
  };

  const stop = (): void => {
    running = false;
    lastBlockedKey = null;
    lastBlockedAtMs = 0;
    if (timer !== null) {
      cancelInterval(timer);
      timer = null;
    }
  };

  return {
    start,
    stop,
    isRunning: () => running,
    pollOnce,
  };
};
