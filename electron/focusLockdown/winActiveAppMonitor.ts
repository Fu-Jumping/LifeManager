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
const MAX_PATH_CHARS = 1024;
const MAX_TITLE_CHARS = 256;

interface Win32Bindings {
  GetForegroundWindow: () => unknown;
  GetWindowThreadProcessId: (hwnd: unknown, pidOut: Uint32Array) => number;
  GetWindowTextW: (hwnd: unknown, titleBuf: Uint16Array, maxCount: number) => number;
  ShowWindow: (hwnd: unknown, cmdShow: number) => boolean;
  OpenProcess: (access: number, inheritHandle: boolean, pid: number) => unknown;
  QueryFullProcessImageNameW: (
    hProcess: unknown,
    flags: number,
    exeBuf: Uint16Array,
    sizeInOut: Uint32Array,
  ) => boolean;
  CloseHandle: (handle: unknown) => boolean;
}

let cachedBindings: Win32Bindings | null | undefined;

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

    cachedBindings = {
      GetForegroundWindow: user32.func('void* __stdcall GetForegroundWindow()') as Win32Bindings['GetForegroundWindow'],
      GetWindowThreadProcessId: user32.func(
        'uint32 __stdcall GetWindowThreadProcessId(void* hWnd, _Out_ uint32* lpdwProcessId)',
      ) as Win32Bindings['GetWindowThreadProcessId'],
      GetWindowTextW: user32.func(
        'int __stdcall GetWindowTextW(void* hWnd, _Out_ uint16* lpString, int nMaxCount)',
      ) as Win32Bindings['GetWindowTextW'],
      ShowWindow: user32.func(
        'bool __stdcall ShowWindow(void* hWnd, int nCmdShow)',
      ) as Win32Bindings['ShowWindow'],
      OpenProcess: kernel32.func(
        'void* __stdcall OpenProcess(uint32 dwDesiredAccess, bool bInheritHandle, uint32 dwProcessId)',
      ) as Win32Bindings['OpenProcess'],
      QueryFullProcessImageNameW: kernel32.func(
        'bool __stdcall QueryFullProcessImageNameW(void* hProcess, uint32 dwFlags, _Out_ uint16* lpExeName, _Inout_ uint32* lpdwSize)',
      ) as Win32Bindings['QueryFullProcessImageNameW'],
      CloseHandle: kernel32.func(
        'bool __stdcall CloseHandle(void* hObject)',
      ) as Win32Bindings['CloseHandle'],
    };
    return cachedBindings;
  } catch (err) {
    console.warn('[focusLock:winActiveAppMonitor] Failed to load koffi Win32 bindings:', err);
    cachedBindings = null;
    return null;
  }
};

const utf16ToString = (buf: Uint16Array, charLength: number): string => {
  const safeLen = Math.max(0, Math.min(buf.length, charLength));
  if (safeLen === 0) return '';
  return Buffer.from(buf.buffer, buf.byteOffset, safeLen * 2)
    .toString('utf16le')
    .replace(/\0+$/, '')
    .trim();
};

export const createWinActiveAppProbe = (): NativeForegroundProbe => ({
  getForegroundApp: async () => {
    const win32 = loadWin32Bindings();
    if (!win32) return null;

    try {
      const hwnd = win32.GetForegroundWindow();
      if (!hwnd) return null;

      const pidOut = new Uint32Array(1);
      win32.GetWindowThreadProcessId(hwnd, pidOut);
      const pid = pidOut[0] ?? 0;
      if (!pid) return null;

      const titleBuf = new Uint16Array(MAX_TITLE_CHARS);
      const titleLen = win32.GetWindowTextW(hwnd, titleBuf, MAX_TITLE_CHARS);
      const windowTitle = titleLen > 0 ? utf16ToString(titleBuf, titleLen) : undefined;

      const hProcess = win32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
      if (!hProcess) {
        return null;
      }

      let executablePath = '';
      try {
        const exeBuf = new Uint16Array(MAX_PATH_CHARS);
        const sizeInOut = new Uint32Array([MAX_PATH_CHARS]);
        const ok = win32.QueryFullProcessImageNameW(hProcess, 0, exeBuf, sizeInOut);
        if (ok && (sizeInOut[0] ?? 0) > 0) {
          executablePath = utf16ToString(exeBuf, sizeInOut[0]!);
        }
      } finally {
        win32.CloseHandle(hProcess);
      }

      if (!executablePath) return null;
      const processName = path.win32.basename(executablePath);
      const appName = processName.replace(/\.exe$/i, '');

      return {
        pid,
        processName,
        appName,
        executablePath,
        ...(windowTitle ? { windowTitle } : {}),
        nativeHandle: hwnd,
      };
    } catch {
      return null;
    }
  },

  minimizeOrHideApp: async (app) => {
    const win32 = loadWin32Bindings();
    if (!win32 || !app.nativeHandle) return false;
    try {
      // 仅安全最小化目标窗口，严禁强杀进程，避免对方未保存工作丢失
      return Boolean(win32.ShowWindow(app.nativeHandle, SW_MINIMIZE));
    } catch {
      return false;
    }
  },
});
