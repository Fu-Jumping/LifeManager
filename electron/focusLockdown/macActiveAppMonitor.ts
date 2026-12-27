import { execFile } from 'node:child_process';
import type { ForegroundAppInfo, NativeForegroundProbe } from './winActiveAppMonitor';

const OSASCRIPT_TIMEOUT_MS = 1500;

const runOsascript = (script: string): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(
      'osascript',
      ['-e', script],
      { timeout: OSASCRIPT_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(String(stdout ?? '').trim());
      },
    );
  });

const escapeAppleScriptString = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

const QUERY_FRONTMOST_SCRIPT = [
  'tell application "System Events"',
  '  set frontApp to first application process whose frontmost is true',
  '  set appName to name of frontApp',
  '  set appPid to unix id of frontApp',
  '  set appBundle to ""',
  '  try',
  '    set appBundle to bundle identifier of frontApp',
  '  end try',
  '  return appName & tab & appBundle & tab & (appPid as text)',
  'end tell',
].join('\n');

export const parseMacFrontmostOutput = (raw: string): ForegroundAppInfo | null => {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split('\t');
  const appName = (parts[0] ?? '').trim();
  const bundleId = (parts[1] ?? '').trim();
  const pid = Number.parseInt((parts[2] ?? '').trim(), 10);
  if (!appName && !bundleId) return null;

  return {
    pid: Number.isFinite(pid) ? pid : 0,
    processName: bundleId || appName,
    appName: appName || bundleId,
    ...(bundleId ? { bundleId } : {}),
  };
};

export const createMacActiveAppProbe = (): NativeForegroundProbe => ({
  getForegroundApp: async () => {
    if (process.platform !== 'darwin') return null;
    try {
      const output = await runOsascript(QUERY_FRONTMOST_SCRIPT);
      return parseMacFrontmostOutput(output);
    } catch {
      return null;
    }
  },

  minimizeOrHideApp: async (app) => {
    if (process.platform !== 'darwin' || !app.appName) return false;
    try {
      const safeName = escapeAppleScriptString(app.appName);
      // 仅隐藏目标应用，严禁强制结束进程，避免未保存文档丢失
      await runOsascript(
        `tell application "System Events" to set visible of process "${safeName}" to false`,
      );
      return true;
    } catch {
      return false;
    }
  },
});
