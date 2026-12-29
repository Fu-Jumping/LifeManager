import { performance } from 'node:perf_hooks';
import {
  isSystemExemptProcess,
  normalizeProcessIdentifier,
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
  ownExecutablePath?: string | null;
  getOwnPids?: () => Iterable<number>;
  pollIntervalMs?: number;
  debounceMs?: number;
  now?: () => number;
  monotonicNow?: () => number;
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

const createDefaultPlatformProbe = (onError?: (error: unknown) => void): NativeForegroundProbe => {
  if (process.platform === 'win32') {
    return createWinActiveAppProbe();
  }
  if (process.platform === 'darwin') {
    return createMacActiveAppProbe({ onError });
  }
  return createNoopProbe();
};

const normalizeExecutablePath = (raw?: string | null): string => {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!trimmed) return '';
  if (/^[a-z]:[\\/]/i.test(trimmed) || trimmed.startsWith('\\\\')) {
    return trimmed.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  }
  return trimmed.replace(/\/+$/, '');
};

export const createActiveAppMonitor = (deps: ActiveAppMonitorDeps): ActiveAppMonitor => {
  const probe = deps.probe ?? createDefaultPlatformProbe(deps.onError);
  const ownPid = deps.ownPid ?? process.pid;
  const normalizedOwnExecPath = normalizeExecutablePath(
    deps.ownExecutablePath !== undefined ? deps.ownExecutablePath : process.execPath,
  );
  const pollIntervalMs = Math.max(250, deps.pollIntervalMs ?? 500);
  const debounceMs = Math.max(500, deps.debounceMs ?? 2500);
  const wallNow = deps.now ?? (() => Date.now());
  // TM-29: 防抖窗口严格使用单调时钟，墙钟仅用于 detectedAtMs 展示字段
  const monotonicNow = deps.monotonicNow ?? (deps.now ? wallNow : () => performance.now());
  const scheduleInterval = deps.setInterval ?? setInterval;
  const cancelInterval = deps.clearInterval ?? clearInterval;

  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let runGeneration = 0;
  let inFlight = false;
  const recentBlockedAtMs = new Map<string, number>();

  const isOwnApp = (app: ForegroundAppInfo): boolean => {
    if (app.pid > 0 && app.pid === ownPid) {
      return true;
    }
    if (deps.getOwnPids && app.pid > 0) {
      for (const pid of deps.getOwnPids()) {
        if (pid > 0 && pid === app.pid) {
          return true;
        }
      }
    }
    if (normalizedOwnExecPath && app.executablePath) {
      if (normalizeExecutablePath(app.executablePath) === normalizedOwnExecPath) {
        return true;
      }
    }
    return false;
  };

  const isSystemExempt = (app: ForegroundAppInfo): boolean => {
    if (isSystemExemptProcess(app.processName, app.appName)) {
      return true;
    }
    if (app.bundleId && isSystemExemptProcess(app.bundleId, app.appName)) {
      return true;
    }
    return false;
  };

  const isBlockedByRules = (app: ForegroundAppInfo, settings: FocusLockSettings): boolean => {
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

  const pruneExpiredDebounces = (ts: number): void => {
    for (const [key, recordedAt] of recentBlockedAtMs.entries()) {
      if (ts - recordedAt >= debounceMs) {
        recentBlockedAtMs.delete(key);
      }
    }
  };

  const findMatchedRule = (app: ForegroundAppInfo, settings: FocusLockSettings) => {
    const targetKeys = new Set(
      [app.processName, app.appName, app.bundleId]
        .filter((item): item is string => typeof item === 'string' && item.length > 0)
        .map((item) => normalizeProcessIdentifier(item))
        .filter((item) => item.length > 0),
    );
    if (targetKeys.size === 0) {
      return undefined;
    }
    return settings.appRules.find((rule) => {
      if (!rule.enabled) return false;
      const ruleKey = normalizeProcessIdentifier(rule.name);
      return ruleKey.length > 0 && targetKeys.has(ruleKey);
    });
  };

  const isStaleGeneration = (gen: number, startedWhileRunning: boolean): boolean =>
    gen !== runGeneration || (startedWhileRunning && !running);

  const pollOnce = async (): Promise<FocusLockBlockedAppEvent | null> => {
    if (inFlight) return null;
    inFlight = true;
    const gen = runGeneration;
    const startedWhileRunning = running;

    try {
      const app = await probe.getForegroundApp();
      if (isStaleGeneration(gen, startedWhileRunning)) {
        return null;
      }

      const monoTs = monotonicNow();
      pruneExpiredDebounces(monoTs);

      // 瞬时 null（锁屏/切窗间隙）、自身进程树（含遮罩窗抢焦）与系统外壳/输入法均不清空防抖记录，
      // 防止劝退遮罩自身抢焦击穿防抖导致高频重触发。
      if (!app || isOwnApp(app) || isSystemExempt(app)) {
        return null;
      }

      const settings = deps.getSettings();
      if (!isBlockedByRules(app, settings)) {
        // 用户已切到其他正常第三方软件，清空防抖记录，确保再次切回受限软件时立即响应
        recentBlockedAtMs.clear();
        return null;
      }

      const key = `${app.pid}:${app.processName.toLowerCase()}`;
      const lastRecordedAt = recentBlockedAtMs.get(key);
      if (lastRecordedAt !== undefined && monoTs - lastRecordedAt < debounceMs) {
        return null;
      }

      let minimized = false;
      if (settings.minimizeBlockedApp) {
        try {
          minimized = await probe.minimizeOrHideApp(app);
        } catch (err) {
          if (!isStaleGeneration(gen, startedWhileRunning)) {
            deps.onError?.(err);
          }
        }
      }

      if (isStaleGeneration(gen, startedWhileRunning)) {
        return null;
      }

      const eventMonoTs = monotonicNow();
      const eventWallTs = wallNow();
      recentBlockedAtMs.set(key, eventMonoTs);

      const matchedRule = findMatchedRule(app, settings);

      const event: FocusLockBlockedAppEvent = {
        appName: matchedRule?.label || app.appName || app.processName,
        processName: app.processName,
        ...(app.windowTitle ? { windowTitle: app.windowTitle } : {}),
        detectedAtMs: eventWallTs,
        minimized,
      };
      deps.onBlockedAppDetected(event);
      return event;
    } catch (err) {
      if (!isStaleGeneration(gen, startedWhileRunning)) {
        deps.onError?.(err);
      }
      return null;
    } finally {
      inFlight = false;
    }
  };

  const start = (): void => {
    if (running) return;
    running = true;
    runGeneration += 1;
    recentBlockedAtMs.clear();
    timer = scheduleInterval(() => {
      if (!running) return;
      void pollOnce();
    }, pollIntervalMs);
    (timer as unknown as { unref?: () => void }).unref?.();
  };

  const stop = (): void => {
    running = false;
    runGeneration += 1;
    recentBlockedAtMs.clear();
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
