import { execFile } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import type { ForegroundAppInfo, NativeForegroundProbe } from './winActiveAppMonitor';

const OSASCRIPT_TIMEOUT_MS = 1500;
const PERMISSION_BACKOFF_INITIAL_MS = 2_000;
const PERMISSION_BACKOFF_MAX_MS = 30_000;
const TRANSIENT_ERROR_BACKOFF_THRESHOLD = 3;
const TRANSIENT_BACKOFF_MAX_MS = 15_000;

export const MAC_AUTOMATION_PERMISSION_HINT =
  'macOS 自动化权限未授权（-1743）：请在「系统设置 → 隐私与安全性 → 自动化」中允许 青竹 控制 System Events，已自动退避重试以避免频繁触发系统权限日志。';

export type OsascriptRunner = (args: readonly string[]) => Promise<string>;

export interface MacActiveAppProbeDeps {
  runOsascript?: OsascriptRunner;
  now?: () => number;
  monotonicNow?: () => number;
  platform?: NodeJS.Platform;
  onError?: (error: unknown) => void;
  backoffInitialMs?: number;
  backoffMaxMs?: number;
}

const defaultRunOsascript: OsascriptRunner = (args) =>
  new Promise((resolve, reject) => {
    execFile(
      'osascript',
      [...args],
      {
        timeout: OSASCRIPT_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        maxBuffer: 256 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const stderrText = String(stderr ?? '').trim();
          if (stderrText && !error.message.includes(stderrText)) {
            error.message = `${error.message}\n${stderrText}`;
          }
          reject(error);
          return;
        }
        // 仅移除尾部换行，严禁使用 .trim()，避免空 appName 时裁掉前导制表符造成字段左移
        resolve(String(stdout ?? '').replace(/[\r\n]+$/, ''));
      },
    );
  });

export const QUERY_FRONTMOST_SCRIPT = [
  'tell application "System Events"',
  '  set frontApp to first application process whose frontmost is true',
  '  set appName to ""',
  '  try',
  '    set appName to name of frontApp',
  '    if appName is missing value then set appName to ""',
  '  end try',
  '  set appPid to unix id of frontApp',
  '  set appBundle to ""',
  '  try',
  '    set appBundle to bundle identifier of frontApp',
  '    if appBundle is missing value then set appBundle to ""',
  '  end try',
  '  return appName & tab & appBundle & tab & (appPid as text)',
  'end tell',
].join('\n');

const QUERY_FRONTMOST_ARGS: readonly string[] = ['-e', QUERY_FRONTMOST_SCRIPT];

const HIDE_BY_PID_PREFIX_ARGS: readonly string[] = [
  '-e',
  'on run argv',
  '-e',
  'tell application "System Events" to set visible of (first application process whose unix id is (item 1 of argv as integer)) to false',
  '-e',
  'end run',
  '--',
];

const HIDE_BY_NAME_PREFIX_ARGS: readonly string[] = [
  '-e',
  'on run argv',
  '-e',
  'tell application "System Events" to set visible of (first application process whose name is (item 1 of argv)) to false',
  '-e',
  'end run',
  '--',
];

const stripControlChars = (value: string): string => {
  let result = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) {
      result += value[i];
    }
  }
  return result.trim();
};

const sanitizeMacField = (raw: string | undefined): string => {
  const cleaned = (raw ?? '').trim();
  if (!cleaned || cleaned.toLowerCase() === 'missing value') {
    return '';
  }
  return cleaned;
};

const extractErrorText = (error: unknown): string => {
  if (!error) return '';
  if (typeof error === 'string') return error;
  if (typeof error === 'object') {
    const rec = error as { message?: unknown; stderr?: unknown };
    return [rec.message, rec.stderr]
      .filter((part): part is string => typeof part === 'string' && part.length > 0)
      .join('\n');
  }
  return String(error);
};

export const isMacAutomationPermissionError = (error: unknown): boolean => {
  const text = extractErrorText(error).toLowerCase();
  return (
    text.includes('-1743')
    || text.includes('-1744')
    || text.includes('not authorized')
    || text.includes('not permitted to send apple events')
    || text.includes('erraeeventnotpermitted')
  );
};

export const buildMacHideOsascriptArgs = (
  app: Pick<ForegroundAppInfo, 'pid' | 'appName'>,
): readonly string[] | null => {
  if (Number.isInteger(app.pid) && app.pid > 0) {
    return [...HIDE_BY_PID_PREFIX_ARGS, String(app.pid)];
  }
  const safeName = stripControlChars(app.appName ?? '');
  if (!safeName) {
    return null;
  }
  return [...HIDE_BY_NAME_PREFIX_ARGS, safeName];
};

export const parseMacFrontmostOutput = (raw: string): ForegroundAppInfo | null => {
  const cleaned = raw.replace(/[\r\n]+$/, '');
  if (!cleaned.trim()) return null;
  const parts = cleaned.split('\t');
  const rawAppName = parts.length >= 3 ? parts.slice(0, -2).join('\t') : parts[0];
  const rawBundleId = parts.length >= 3 ? parts[parts.length - 2] : parts[1];
  const rawPid = parts.length >= 3 ? parts[parts.length - 1] : parts[2];
  const appName = sanitizeMacField(rawAppName);
  const bundleId = sanitizeMacField(rawBundleId);
  const pid = Number.parseInt((rawPid ?? '').trim(), 10);
  if (!appName && !bundleId) return null;

  return {
    pid: Number.isFinite(pid) && pid > 0 ? pid : 0,
    processName: bundleId || appName,
    appName: appName || bundleId,
    ...(bundleId ? { bundleId } : {}),
  };
};

export const createMacActiveAppProbe = (deps?: MacActiveAppProbeDeps): NativeForegroundProbe => {
  const runOsascript = deps?.runOsascript ?? defaultRunOsascript;
  const wallNow = deps?.now ?? (() => Date.now());
  // TM-29: 权限指数退避截止时间使用单调时钟，避免系统时钟回拨锁死探测
  const monotonicNow = deps?.monotonicNow ?? (deps?.now ? wallNow : () => performance.now());
  const platform = deps?.platform ?? process.platform;
  const backoffInitialMs = Math.max(500, deps?.backoffInitialMs ?? PERMISSION_BACKOFF_INITIAL_MS);
  const backoffMaxMs = Math.max(backoffInitialMs, deps?.backoffMaxMs ?? PERMISSION_BACKOFF_MAX_MS);

  let consecutivePermissionFailures = 0;
  let nextAllowedAttemptAtMs = 0;
  let permissionHintReported = false;
  let consecutiveTransientFailures = 0;
  let nextTransientAttemptAtMs = 0;

  const resetFailureBackoff = (): void => {
    consecutivePermissionFailures = 0;
    nextAllowedAttemptAtMs = 0;
    permissionHintReported = false;
    consecutiveTransientFailures = 0;
    nextTransientAttemptAtMs = 0;
  };

  const recordTransientFailure = (): void => {
    consecutiveTransientFailures += 1;
    if (consecutiveTransientFailures >= TRANSIENT_ERROR_BACKOFF_THRESHOLD) {
      const exponent = consecutiveTransientFailures - TRANSIENT_ERROR_BACKOFF_THRESHOLD;
      const delayMs = Math.min(
        TRANSIENT_BACKOFF_MAX_MS,
        backoffInitialMs * (2 ** exponent),
      );
      nextTransientAttemptAtMs = monotonicNow() + delayMs;
    }
  };

  const handlePermissionError = (error: unknown): void => {
    consecutiveTransientFailures = 0;
    nextTransientAttemptAtMs = 0;
    consecutivePermissionFailures += 1;
    const delayMs = Math.min(
      backoffMaxMs,
      backoffInitialMs * (2 ** (consecutivePermissionFailures - 1)),
    );
    nextAllowedAttemptAtMs = monotonicNow() + delayMs;

    if (!permissionHintReported) {
      permissionHintReported = true;
      const friendlyError = new Error(MAC_AUTOMATION_PERMISSION_HINT, { cause: error });
      if (deps?.onError) {
        deps.onError(friendlyError);
      } else {
        throw friendlyError;
      }
    }
  };

  return {
    getForegroundApp: async () => {
      if (platform !== 'darwin') return null;
      const nowMono = monotonicNow();
      if (nextAllowedAttemptAtMs > 0 && nowMono < nextAllowedAttemptAtMs) {
        return null;
      }
      if (nextTransientAttemptAtMs > 0 && nowMono < nextTransientAttemptAtMs) {
        return null;
      }
      try {
        const output = await runOsascript(QUERY_FRONTMOST_ARGS);
        resetFailureBackoff();
        return parseMacFrontmostOutput(output);
      } catch (err) {
        if (isMacAutomationPermissionError(err)) {
          handlePermissionError(err);
          return null;
        }
        recordTransientFailure();
        return null;
      }
    },

    minimizeOrHideApp: async (app) => {
      if (platform !== 'darwin') return false;
      if (nextAllowedAttemptAtMs > 0 && monotonicNow() < nextAllowedAttemptAtMs) {
        return false;
      }
      const args = buildMacHideOsascriptArgs(app);
      if (!args) return false;
      try {
        // 仅通过 argv 隐藏目标应用，严禁字符串插值或强制结束进程
        await runOsascript(args);
        resetFailureBackoff();
        return true;
      } catch (err) {
        if (isMacAutomationPermissionError(err)) {
          handlePermissionError(err);
          return false;
        }
        return false;
      }
    },
  };
};
