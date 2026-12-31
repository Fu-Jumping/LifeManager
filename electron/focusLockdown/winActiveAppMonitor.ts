import path from 'node:path';
import { createRequire } from 'node:module';

export interface ForegroundAppInfo {
  pid: number;
  processName: string;
  appName: string;
  executablePath?: string;
  bundleId?: string;
  windowTitle?: string;
  nativeHandle?: unknown;
}

export interface NativeForegroundProbe {
  getForegroundApp: () => Promise<ForegroundAppInfo | null>;
  minimizeOrHideApp: (app: ForegroundAppInfo) => Promise<boolean>;
}

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const SW_MINIMIZE = 6;
const GA_ROOTOWNER = 3;
const ERROR_INSUFFICIENT_BUFFER = 122;
const PATH_BUFFER_SIZES = [1024, 4096, 8192, 32768] as const;
const MAX_TITLE_CHARS = 256;
const MAX_UWP_CHILD_SCAN = 32;
const UWP_HOST_PROCESS_NAME = 'applicationframehost.exe';
const UWP_CORE_WINDOW_CLASS = 'Windows.UI.Core.CoreWindow';
const MINIMIZE_VERIFY_DELAYS_MS = [25, 50, 75] as const;

export interface Win32Bindings {
  GetForegroundWindow: () => unknown;
  GetWindowThreadProcessId: (hwnd: unknown, pidOut: Uint32Array) => number;
  GetWindowTextW: (hwnd: unknown, titleBuf: Uint16Array, maxCount: number) => number;
  GetAncestor: (hwnd: unknown, gaFlags: number) => unknown;
  IsIconic: (hwnd: unknown) => number;
  ShowWindowAsync: (hwnd: unknown, cmdShow: number) => number;
  FindWindowExW: (
    hwndParent: unknown,
    hwndChildAfter: unknown,
    className: string | null,
    windowName: string | null,
  ) => unknown;
  OpenProcess: (access: number, inheritHandle: number, pid: number) => unknown;
  QueryFullProcessImageNameW: (
    hProcess: unknown,
    flags: number,
    exeBuf: Uint16Array,
    sizeInOut: Uint32Array,
  ) => number;
  CloseHandle: (handle: unknown) => number;
  GetLastError?: () => number;
}

export interface WinActiveAppProbeDeps {
  bindings?: Win32Bindings | null;
  sleep?: (ms: number) => Promise<void>;
}

let cachedBindings: Win32Bindings | null | undefined;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    (timer as unknown as { unref?: () => void }).unref?.();
  });

const loadWin32Bindings = (): Win32Bindings | null => {
  if (cachedBindings !== undefined) {
    return cachedBindings;
  }
  if (process.platform !== 'win32') {
    cachedBindings = null;
    return null;
  }
  try {
    const req = createRequire(import.meta.url);
    const koffi = req('koffi') as {
      load: (dll: string) => { func: (signature: string) => (...args: unknown[]) => unknown };
    };
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');

    // Win32 BOOL 是 32 位整数（任意非零值为真），严禁在 Koffi 中声明为 C99 bool（后者仅取最低位 ret & 1）
    cachedBindings = {
      GetForegroundWindow: user32.func('void* __stdcall GetForegroundWindow()') as Win32Bindings['GetForegroundWindow'],
      GetWindowThreadProcessId: user32.func(
        'uint32 __stdcall GetWindowThreadProcessId(void* hWnd, _Out_ uint32* lpdwProcessId)',
      ) as Win32Bindings['GetWindowThreadProcessId'],
      GetWindowTextW: user32.func(
        'int __stdcall GetWindowTextW(void* hWnd, _Out_ uint16* lpString, int nMaxCount)',
      ) as Win32Bindings['GetWindowTextW'],
      GetAncestor: user32.func(
        'void* __stdcall GetAncestor(void* hWnd, uint32 gaFlags)',
      ) as Win32Bindings['GetAncestor'],
      IsIconic: user32.func(
        'int __stdcall IsIconic(void* hWnd)',
      ) as Win32Bindings['IsIconic'],
      ShowWindowAsync: user32.func(
        'int __stdcall ShowWindowAsync(void* hWnd, int nCmdShow)',
      ) as Win32Bindings['ShowWindowAsync'],
      FindWindowExW: user32.func(
        'void* __stdcall FindWindowExW(void* hWndParent, void* hWndChildAfter, str16 lpszClass, str16 lpszWindow)',
      ) as Win32Bindings['FindWindowExW'],
      OpenProcess: kernel32.func(
        'void* __stdcall OpenProcess(uint32 dwDesiredAccess, int bInheritHandle, uint32 dwProcessId)',
      ) as Win32Bindings['OpenProcess'],
      QueryFullProcessImageNameW: kernel32.func(
        'int __stdcall QueryFullProcessImageNameW(void* hProcess, uint32 dwFlags, _Out_ uint16* lpExeName, _Inout_ uint32* lpdwSize)',
      ) as Win32Bindings['QueryFullProcessImageNameW'],
      CloseHandle: kernel32.func(
        'int __stdcall CloseHandle(void* hObject)',
      ) as Win32Bindings['CloseHandle'],
      GetLastError: kernel32.func(
        'uint32 __stdcall GetLastError()',
      ) as Win32Bindings['GetLastError'],
    };
    return cachedBindings;
  } catch (err) {
    console.warn('[focusLock:winActiveAppMonitor] Failed to load koffi Win32 bindings:', err);
    cachedBindings = null;
    throw err;
  }
};

export const stripTrailingLoneHighSurrogate = (value: string): string => {
  let end = value.length;
  while (end > 0) {
    const code = value.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      end -= 1;
    } else {
      break;
    }
  }
  return end === value.length ? value : value.slice(0, end);
};

export const utf16ToString = (buf: Uint16Array, charLength: number): string => {
  const safeLen = Math.max(0, Math.min(buf.length, charLength));
  if (safeLen === 0) return '';
  const rawDecoded = Buffer.from(buf.buffer, buf.byteOffset, safeLen * 2).toString('utf16le');
  const nulIdx = rawDecoded.indexOf('\0');
  const beforeNul = nulIdx === -1 ? rawDecoded : rawDecoded.slice(0, nulIdx);
  return stripTrailingLoneHighSurrogate(beforeNul.trim()).trim();
};

const getWindowPid = (win32: Win32Bindings, hwnd: unknown): number => {
  const pidOut = new Uint32Array(1);
  win32.GetWindowThreadProcessId(hwnd, pidOut);
  return pidOut[0] ?? 0;
};

const readWindowTitle = (win32: Win32Bindings, hwnd: unknown): string | undefined => {
  const titleBuf = new Uint16Array(MAX_TITLE_CHARS);
  const titleLen = win32.GetWindowTextW(hwnd, titleBuf, MAX_TITLE_CHARS);
  if (titleLen <= 0) return undefined;
  const title = utf16ToString(titleBuf, titleLen);
  return title || undefined;
};

const queryProcessExecutablePath = (win32: Win32Bindings, pid: number): string => {
  const hProcess = win32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
  if (!hProcess) {
    return '';
  }

  try {
    for (const bufSize of PATH_BUFFER_SIZES) {
      const exeBuf = new Uint16Array(bufSize);
      const sizeInOut = new Uint32Array([bufSize]);
      const ok = win32.QueryFullProcessImageNameW(hProcess, 0, exeBuf, sizeInOut);
      if (ok !== 0) {
        const written = sizeInOut[0] ?? 0;
        return written > 0 ? utf16ToString(exeBuf, written) : '';
      }
      const lastError = win32.GetLastError ? win32.GetLastError() : ERROR_INSUFFICIENT_BUFFER;
      if (lastError !== ERROR_INSUFFICIENT_BUFFER) {
        return '';
      }
    }
    return '';
  } finally {
    win32.CloseHandle(hProcess);
  }
};

const unwrapUwpChildProcess = (
  win32: Win32Bindings,
  frameHwnd: unknown,
  framePid: number,
): { pid: number; executablePath: string; childTitle?: string } | null => {
  const scanByClass = (className: string | null) => {
    let childAfter: unknown = null;
    const seen = new Set<unknown>();
    for (let i = 0; i < MAX_UWP_CHILD_SCAN; i += 1) {
      const childHwnd = win32.FindWindowExW(frameHwnd, childAfter, className, null);
      if (!childHwnd || seen.has(childHwnd)) {
        break;
      }
      seen.add(childHwnd);
      childAfter = childHwnd;

      const childPid = getWindowPid(win32, childHwnd);
      if (childPid <= 0 || childPid === framePid) {
        continue;
      }

      const childExePath = queryProcessExecutablePath(win32, childPid);
      if (!childExePath) {
        continue;
      }
      const childProcessName = path.win32.basename(childExePath);
      if (childProcessName.toLowerCase() === UWP_HOST_PROCESS_NAME) {
        continue;
      }
      const childTitle = readWindowTitle(win32, childHwnd);
      return {
        pid: childPid,
        executablePath: childExePath,
        ...(childTitle ? { childTitle } : {}),
      };
    }
    return null;
  };

  return scanByClass(UWP_CORE_WINDOW_CLASS) ?? scanByClass(null);
};

export const createWinActiveAppProbe = (deps?: WinActiveAppProbeDeps): NativeForegroundProbe => {
  const sleep = deps?.sleep ?? defaultSleep;
  const resolveBindings = (): Win32Bindings | null =>
    deps && 'bindings' in deps ? (deps.bindings ?? null) : loadWin32Bindings();

  return {
    getForegroundApp: async () => {
      const win32 = resolveBindings();
      if (!win32) return null;

      const hwnd = win32.GetForegroundWindow();
      if (!hwnd) return null;

      const topPid = getWindowPid(win32, hwnd);
      if (!topPid) return null;

      const topTitle = readWindowTitle(win32, hwnd);
      const topExecutablePath = queryProcessExecutablePath(win32, topPid);
      if (!topExecutablePath) return null;

      const topProcessName = path.win32.basename(topExecutablePath);

      let resolvedPid = topPid;
      let resolvedExecutablePath = topExecutablePath;
      let resolvedProcessName = topProcessName;
      let resolvedTitle = topTitle;

      // UWP / 微软商店应用的顶层窗口归属 ApplicationFrameHost.exe，需解包 CoreWindow 子进程识别真实主体，
      // 但 nativeHandle 仍保留顶层窗口句柄用于后续安全最小化。
      if (topProcessName.toLowerCase() === UWP_HOST_PROCESS_NAME) {
        const uwpChild = unwrapUwpChildProcess(win32, hwnd, topPid);
        if (uwpChild) {
          resolvedPid = uwpChild.pid;
          resolvedExecutablePath = uwpChild.executablePath;
          resolvedProcessName = path.win32.basename(uwpChild.executablePath);
          resolvedTitle = topTitle || uwpChild.childTitle;
        }
      }

      const appName = resolvedProcessName.replace(/\.exe$/i, '');

      return {
        pid: resolvedPid,
        processName: resolvedProcessName,
        appName,
        executablePath: resolvedExecutablePath,
        ...(resolvedTitle ? { windowTitle: resolvedTitle } : {}),
        nativeHandle: hwnd,
      };
    },

    minimizeOrHideApp: async (app) => {
      const win32 = resolveBindings();
      if (!win32 || !app.nativeHandle) return false;

      // 先定位根主窗口（避免直接最小化模态子弹窗引起残缺标题栏或父窗口假死）
      const rootHwnd = win32.GetAncestor(app.nativeHandle, GA_ROOTOWNER) || app.nativeHandle;

      if (win32.IsIconic(rootHwnd) !== 0) {
        return true;
      }

      // 仅使用异步最小化，严禁同步 ShowWindow 阻塞主进程或强杀对方进程
      const dispatched = win32.ShowWindowAsync(rootHwnd, SW_MINIMIZE);
      if (dispatched === 0) {
        return win32.IsIconic(rootHwnd) !== 0;
      }

      if (win32.IsIconic(rootHwnd) !== 0) {
        return true;
      }

      // 异步命令已投递，短暂非阻塞轮询确认窗口确实进入最小化态（区分 UIPI 拒最小化或卡死/无最小化能力窗口）
      for (const delayMs of MINIMIZE_VERIFY_DELAYS_MS) {
        await sleep(delayMs);
        if (win32.IsIconic(rootHwnd) !== 0) {
          return true;
        }
      }

      return false;
    },
  };
};
