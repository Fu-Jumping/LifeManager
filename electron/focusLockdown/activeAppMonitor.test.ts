import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FOCUS_LOCK_SETTINGS, type FocusLockSettings } from '../../src/shared/focusLockTypes';
import { createActiveAppMonitor, type ForegroundAppInfo, type NativeForegroundProbe } from './activeAppMonitor';
import {
  buildMacHideOsascriptArgs,
  createMacActiveAppProbe,
  MAC_AUTOMATION_PERMISSION_HINT,
  parseMacFrontmostOutput,
  QUERY_FRONTMOST_SCRIPT,
} from './macActiveAppMonitor';
import {
  createWinActiveAppProbe,
  stripTrailingLoneHighSurrogate,
  utf16ToString,
  type Win32Bindings,
} from './winActiveAppMonitor';

const makeSettings = (overrides: Partial<FocusLockSettings> = {}): FocusLockSettings => ({
  ...DEFAULT_FOCUS_LOCK_SETTINGS,
  ...overrides,
});

const writeUtf16 = (target: Uint16Array, text: string): number => {
  const buf = Buffer.from(text, 'utf16le');
  const codeUnits = Math.min(target.length, buf.length / 2);
  for (let i = 0; i < codeUnits; i += 1) {
    target[i] = buf.readUInt16LE(i * 2);
  }
  return codeUnits;
};

const createDeferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('createActiveAppMonitor', () => {
  it('黑名单模式命中受限软件时触发遮罩并按配置安全最小化，不拦截自身与系统进程', async () => {
    let currentApp: ForegroundAppInfo | null = null;
    const minimizeSpy = vi.fn(async () => true);
    const detectedSpy = vi.fn();
    let nowMs = 10_000;

    const probe: NativeForegroundProbe = {
      getForegroundApp: async () => currentApp,
      minimizeOrHideApp: minimizeSpy,
    };

    const monitor = createActiveAppMonitor({
      probe,
      ownPid: 1001,
      debounceMs: 2500,
      now: () => nowMs,
      getSettings: () => makeSettings({
        appListMode: 'blacklist',
        minimizeBlockedApp: true,
        appRules: [{ id: 'app:wechat', name: 'WeChat.exe', label: '微信', enabled: true }],
      }),
      onBlockedAppDetected: detectedSpy,
    });

    // 1. 自身进程永不拦截
    currentApp = { pid: 1001, processName: 'LifeManager.exe', appName: 'LifeManager' };
    expect(await monitor.pollOnce()).toBeNull();

    // 2. 系统外壳进程永不拦截
    currentApp = { pid: 2002, processName: 'explorer.exe', appName: 'explorer' };
    expect(await monitor.pollOnce()).toBeNull();

    // 3. 命中微信黑名单 -> 最小化并触发劝退事件
    currentApp = { pid: 3003, processName: 'WeChat.exe', appName: 'WeChat', windowTitle: '微信' };
    const hit = await monitor.pollOnce();
    expect(hit).toEqual({
      appName: '微信',
      processName: 'WeChat.exe',
      windowTitle: '微信',
      detectedAtMs: 10_000,
      minimized: true,
    });
    expect(minimizeSpy).toHaveBeenCalledTimes(1);
    expect(detectedSpy).toHaveBeenCalledTimes(1);

    // 4. 防抖窗口内重复轮询同一进程不刷屏
    nowMs += 1000;
    expect(await monitor.pollOnce()).toBeNull();
    expect(detectedSpy).toHaveBeenCalledTimes(1);

    // 5. 超过防抖时间后重新触发
    nowMs += 2000;
    expect(await monitor.pollOnce()).not.toBeNull();
    expect(detectedSpy).toHaveBeenCalledTimes(2);
  });

  it('白名单模式放行名单内软件与系统进程，拦截名单外其他软件，关闭最小化开关时仅提示不最小化', async () => {
    let currentApp: ForegroundAppInfo | null = null;
    const minimizeSpy = vi.fn(async () => true);
    const detectedSpy = vi.fn();

    const monitor = createActiveAppMonitor({
      probe: {
        getForegroundApp: async () => currentApp,
        minimizeOrHideApp: minimizeSpy,
      },
      ownPid: 1001,
      getSettings: () => makeSettings({
        appListMode: 'whitelist',
        minimizeBlockedApp: false,
        appRules: [{ id: 'app:code', name: 'Code.exe', label: 'VS Code', enabled: true }],
      }),
      onBlockedAppDetected: detectedSpy,
    });

    // 白名单内放行
    currentApp = { pid: 4001, processName: 'Code.exe', appName: 'Code' };
    expect(await monitor.pollOnce()).toBeNull();

    // 系统进程即使不在白名单也永久放行
    currentApp = { pid: 4002, processName: 'Taskmgr.exe', appName: 'Taskmgr' };
    expect(await monitor.pollOnce()).toBeNull();

    // 非白名单软件触发拦截，但不最小化
    currentApp = { pid: 4003, processName: 'steam.exe', appName: 'steam' };
    const hit = await monitor.pollOnce();
    expect(hit?.processName).toBe('steam.exe');
    expect(hit?.minimized).toBe(false);
    expect(minimizeSpy).not.toHaveBeenCalled();
  });

  it('通过 ownExecutablePath 精准豁免自身开发态 Electron 子进程，同时不放行 Discord 等第三方 Electron 应用', async () => {
    let currentApp: ForegroundAppInfo | null = null;
    const detectedSpy = vi.fn();

    const monitor = createActiveAppMonitor({
      probe: {
        getForegroundApp: async () => currentApp,
        minimizeOrHideApp: async () => true,
      },
      ownPid: 1001,
      ownExecutablePath: 'E:\\project\\code\\LifeManager\\node_modules\\electron\\dist\\electron.exe',
      getSettings: () => makeSettings({
        appListMode: 'blacklist',
        appRules: [
          { id: 'app:discord', name: 'com.hnc.Discord', label: 'Discord', enabled: true },
          { id: 'app:electron-3p', name: 'Electron', label: '第三方 Electron', enabled: true },
        ],
      }),
      onBlockedAppDetected: detectedSpy,
    });

    // 1. 同路径不同 PID 的 LifeManager 渲染/GPU 子进程（开发态叫 electron.exe）必须豁免
    currentApp = {
      pid: 1009,
      processName: 'electron.exe',
      appName: 'electron',
      executablePath: 'e:/project/code/lifemanager/node_modules/electron/dist/electron.exe',
    };
    expect(await monitor.pollOnce()).toBeNull();

    // 2. 第三方 Electron 应用（如 Discord / macOS 上进程名为 Electron）绝不能再因历史 'electron' 豁免而放行
    currentApp = {
      pid: 8801,
      processName: 'Electron',
      appName: 'Electron',
      bundleId: 'com.hnc.Discord',
      executablePath: 'C:\\Users\\demo\\AppData\\Local\\Discord\\app-1.0\\Discord.exe',
    };
    const discordHit = await monitor.pollOnce();
    expect(discordHit?.appName).toBe('Discord');
    expect(detectedSpy).toHaveBeenCalledTimes(1);
  });

  it('遮罩抢焦（ownPid）、瞬时 null 与系统外壳不击穿防抖，切到其他正常第三方软件后才清理防抖', async () => {
    let currentApp: ForegroundAppInfo | null = null;
    const detectedSpy = vi.fn();
    let nowMs = 20_000;

    const monitor = createActiveAppMonitor({
      probe: {
        getForegroundApp: async () => currentApp,
        minimizeOrHideApp: async () => false,
      },
      ownPid: 1001,
      ownExecutablePath: 'C:\\Apps\\LifeManager\\LifeManager.exe',
      debounceMs: 2500,
      now: () => nowMs,
      getSettings: () => makeSettings({
        appListMode: 'blacklist',
        appRules: [
          { id: 'app:wechat', name: 'WeChat.exe', label: '微信', enabled: true },
          { id: 'app:steam', name: 'steam.exe', label: 'Steam', enabled: true },
        ],
      }),
      onBlockedAppDetected: detectedSpy,
    });

    // 初次命中微信
    currentApp = { pid: 3003, processName: 'WeChat.exe', appName: 'WeChat' };
    expect(await monitor.pollOnce()).not.toBeNull();
    expect(detectedSpy).toHaveBeenCalledTimes(1);

    // 500ms 后遮罩窗自身抢焦（ownPid）
    nowMs += 500;
    currentApp = { pid: 1001, processName: 'LifeManager.exe', appName: 'LifeManager' };
    expect(await monitor.pollOnce()).toBeNull();

    // 再过 500ms 切窗瞬间 GetForegroundWindow 返回 null
    nowMs += 500;
    currentApp = null;
    expect(await monitor.pollOnce()).toBeNull();

    // 再过 300ms 任务栏/输入法短暂停留
    nowMs += 300;
    currentApp = { pid: 2002, processName: 'explorer.exe', appName: 'explorer' };
    expect(await monitor.pollOnce()).toBeNull();

    // 仍在 2500ms 防抖窗口内（累计 1300ms），回到微信不得重复触发
    nowMs += 200;
    currentApp = { pid: 3003, processName: 'WeChat.exe', appName: 'WeChat' };
    expect(await monitor.pollOnce()).toBeNull();
    expect(detectedSpy).toHaveBeenCalledTimes(1);

    // 同一时间段切到另一个受限软件 Steam，应独立触发（Map 按 pid:processName 区分）
    currentApp = { pid: 3009, processName: 'steam.exe', appName: 'steam' };
    expect((await monitor.pollOnce())?.appName).toBe('Steam');
    expect(detectedSpy).toHaveBeenCalledTimes(2);

    // 切到正常第三方办公软件（如 VS Code）后清理防抖
    nowMs += 200;
    currentApp = { pid: 4001, processName: 'Code.exe', appName: 'Code' };
    expect(await monitor.pollOnce()).toBeNull();

    // 再次切回微信（虽未满 2500ms，但之前已回到正常第三方软件）应立即重新拦截
    nowMs += 200;
    currentApp = { pid: 3003, processName: 'WeChat.exe', appName: 'WeChat' };
    expect((await monitor.pollOnce())?.appName).toBe('微信');
    expect(detectedSpy).toHaveBeenCalledTimes(3);
  });

  it('stop() 能安全中断在途异步 getForegroundApp 与 minimizeOrHideApp，绝不误最小化或派发事件', async () => {
    const getAppDeferred = createDeferred<ForegroundAppInfo | null>();
    const minimizeSpy = vi.fn(async () => true);
    const detectedSpy = vi.fn();

    const monitor1 = createActiveAppMonitor({
      probe: {
        getForegroundApp: () => getAppDeferred.promise,
        minimizeOrHideApp: minimizeSpy,
      },
      setInterval: (() => 1 as unknown as ReturnType<typeof setInterval>) as unknown as typeof setInterval,
      clearInterval: vi.fn(),
      getSettings: () => makeSettings({
        appListMode: 'blacklist',
        minimizeBlockedApp: true,
        appRules: [{ id: 'app:wechat', name: 'WeChat.exe', label: '微信', enabled: true }],
      }),
      onBlockedAppDetected: detectedSpy,
    });

    monitor1.start();
    const pendingPoll1 = monitor1.pollOnce();
    // 在 getForegroundApp 返回前停止监控
    monitor1.stop();
    getAppDeferred.resolve({ pid: 3003, processName: 'WeChat.exe', appName: 'WeChat' });
    await expect(pendingPoll1).resolves.toBeNull();
    expect(minimizeSpy).not.toHaveBeenCalled();
    expect(detectedSpy).not.toHaveBeenCalled();

    // 场景 2：在 minimizeOrHideApp 执行期间调用 stop()，返回后不得派发事件
    const minimizeDeferred = createDeferred<boolean>();
    const detectedSpy2 = vi.fn();
    const monitor2 = createActiveAppMonitor({
      probe: {
        getForegroundApp: async () => ({ pid: 3003, processName: 'WeChat.exe', appName: 'WeChat' }),
        minimizeOrHideApp: () => minimizeDeferred.promise,
      },
      setInterval: (() => 2 as unknown as ReturnType<typeof setInterval>) as unknown as typeof setInterval,
      clearInterval: vi.fn(),
      getSettings: () => makeSettings({
        appListMode: 'blacklist',
        minimizeBlockedApp: true,
        appRules: [{ id: 'app:wechat', name: 'WeChat.exe', label: '微信', enabled: true }],
      }),
      onBlockedAppDetected: detectedSpy2,
    });

    monitor2.start();
    const pendingPoll2 = monitor2.pollOnce();
    // 等待微任务让 pollOnce 进入 minimizeOrHideApp
    await Promise.resolve();
    monitor2.stop();
    minimizeDeferred.resolve(true);
    await expect(pendingPoll2).resolves.toBeNull();
    expect(detectedSpy2).not.toHaveBeenCalled();

    // 场景 3：在途期间快速 stop() 后又重新 start()，旧代次 pollOnce 返回后仍必须被丢弃
    const getAppDeferred3 = createDeferred<ForegroundAppInfo | null>();
    const minimizeSpy3 = vi.fn(async () => true);
    const detectedSpy3 = vi.fn();
    const monitor3 = createActiveAppMonitor({
      probe: {
        getForegroundApp: () => getAppDeferred3.promise,
        minimizeOrHideApp: minimizeSpy3,
      },
      setInterval: (() => 3 as unknown as ReturnType<typeof setInterval>) as unknown as typeof setInterval,
      clearInterval: vi.fn(),
      getSettings: () => makeSettings({
        appListMode: 'blacklist',
        minimizeBlockedApp: true,
        appRules: [{ id: 'app:wechat', name: 'WeChat.exe', label: '微信', enabled: true }],
      }),
      onBlockedAppDetected: detectedSpy3,
    });

    monitor3.start();
    const pendingPoll3 = monitor3.pollOnce();
    monitor3.stop();
    monitor3.start();
    getAppDeferred3.resolve({ pid: 3003, processName: 'WeChat.exe', appName: 'WeChat' });
    await expect(pendingPoll3).resolves.toBeNull();
    expect(minimizeSpy3).not.toHaveBeenCalled();
    expect(detectedSpy3).not.toHaveBeenCalled();
  });

  it('matchedRule 复用 normalizeProcessIdentifier，带引号完整路径与 .app 规则也能正确显示自定义标签', async () => {
    let currentApp: ForegroundAppInfo | null = null;
    const monitor = createActiveAppMonitor({
      probe: {
        getForegroundApp: async () => currentApp,
        minimizeOrHideApp: async () => true,
      },
      ownPid: 1001,
      getSettings: () => makeSettings({
        appListMode: 'blacklist',
        appRules: [
          {
            id: 'app:quoted-path',
            name: '"C:\\Program Files\\Tencent\\WeChat\\WeChat.exe"',
            label: '微信（路径规则）',
            enabled: true,
          },
          {
            id: 'app:mac-app',
            name: '/Applications/Discord.app',
            label: 'Discord 聊天',
            enabled: true,
          },
        ],
      }),
      onBlockedAppDetected: vi.fn(),
    });

    currentApp = { pid: 5001, processName: 'WeChat.exe', appName: 'WeChat' };
    const hit1 = await monitor.pollOnce();
    expect(hit1?.appName).toBe('微信（路径规则）');

    currentApp = { pid: 5002, processName: 'com.hnc.Discord', appName: 'Discord', bundleId: 'com.hnc.Discord' };
    const hit2 = await monitor.pollOnce();
    expect(hit2?.appName).toBe('Discord 聊天');
  });

  it('原生探针异常时隔离错误不导致主进程崩溃，并正确解析 macOS osascript 输出', async () => {
    const errorSpy = vi.fn();
    const monitor = createActiveAppMonitor({
      probe: {
        getForegroundApp: async () => {
          throw new Error('FFI probe unavailable');
        },
        minimizeOrHideApp: async () => false,
      },
      getSettings: () => makeSettings({
        appRules: [{ id: 'app:wechat', name: 'WeChat', enabled: true }],
      }),
      onBlockedAppDetected: vi.fn(),
      onError: errorSpy,
    });

    await expect(monitor.pollOnce()).resolves.toBeNull();
    expect(errorSpy).toHaveBeenCalledTimes(1);

    expect(parseMacFrontmostOutput('WeChat\tcom.tencent.xinWeChat\t5432\n')).toEqual({
      pid: 5432,
      processName: 'com.tencent.xinWeChat',
      appName: 'WeChat',
      bundleId: 'com.tencent.xinWeChat',
    });
  });
});

describe('createWinActiveAppProbe', () => {
  const createBaseMockWin32 = (overrides: Partial<Win32Bindings> = {}): Win32Bindings => ({
    GetForegroundWindow: vi.fn(() => 100n),
    GetWindowThreadProcessId: vi.fn((_hwnd, pidOut) => {
      pidOut[0] = 5000;
      return 1;
    }),
    GetWindowTextW: vi.fn((_hwnd, titleBuf) => writeUtf16(titleBuf, '测试窗口')),
    GetAncestor: vi.fn((hwnd) => hwnd),
    IsIconic: vi.fn(() => 0),
    ShowWindowAsync: vi.fn(() => 24), // 模拟 Win32 常见偶数非零 BOOL 返回值 0x18
    FindWindowExW: vi.fn(() => null),
    OpenProcess: vi.fn(() => 900n),
    QueryFullProcessImageNameW: vi.fn((_hProc, _flags, exeBuf, sizeInOut) => {
      sizeInOut[0] = writeUtf16(exeBuf, 'C:\\Apps\\WeChat\\WeChat.exe');
      return 1;
    }),
    CloseHandle: vi.fn(() => 1),
    GetLastError: vi.fn(() => 0),
    ...overrides,
  });

  it('UWP 商店应用解包：ApplicationFrameHost.exe 通过 FindWindowExW(CoreWindow) 识别真实子进程并保留顶层句柄，SystemSettings 正常免拦', async () => {
    const frameHwnd = 1000n;
    const coreHwnd = 2000n;
    const framePid = 4100;
    const storeAppPid = 4200;
    const settingsPid = 4300;
    let activeChildPid = storeAppPid;

    const exeByPid = new Map<number, string>([
      [framePid, 'C:\\Windows\\System32\\ApplicationFrameHost.exe'],
      [storeAppPid, 'C:\\Program Files\\WindowsApps\\Bilibili\\BilibiliUwp.exe'],
      [settingsPid, 'C:\\Windows\\ImmersiveControlPanel\\SystemSettings.exe'],
    ]);

    let childReturned = false;
    const win32 = createBaseMockWin32({
      GetForegroundWindow: vi.fn(() => {
        childReturned = false;
        return frameHwnd;
      }),
      GetWindowThreadProcessId: vi.fn((hwnd, pidOut) => {
        pidOut[0] = hwnd === coreHwnd ? activeChildPid : framePid;
        return 1;
      }),
      GetWindowTextW: vi.fn((hwnd, titleBuf) =>
        hwnd === frameHwnd ? writeUtf16(titleBuf, '哔哩哔哩') : 0,
      ),
      FindWindowExW: vi.fn((parent, after, cls) => {
        if (parent === frameHwnd && cls === 'Windows.UI.Core.CoreWindow' && !after && !childReturned) {
          childReturned = true;
          return coreHwnd;
        }
        return null;
      }),
      OpenProcess: vi.fn((_access, inheritHandle, pid) => {
        expect(inheritHandle).toBe(0);
        return BigInt(pid);
      }),
      QueryFullProcessImageNameW: vi.fn((hProc, _flags, exeBuf, sizeInOut) => {
        const exe = exeByPid.get(Number(hProc)) ?? '';
        if (!exe) return 0;
        sizeInOut[0] = writeUtf16(exeBuf, exe);
        return 1;
      }),
    });

    const probe = createWinActiveAppProbe({ bindings: win32, sleep: async () => {} });

    // 1. 普通 UWP 应用解包为真实子进程，同时保留顶层 frameHwnd 用于最小化
    const uwpApp = await probe.getForegroundApp();
    expect(uwpApp).toEqual({
      pid: storeAppPid,
      processName: 'BilibiliUwp.exe',
      appName: 'BilibiliUwp',
      executablePath: 'C:\\Program Files\\WindowsApps\\Bilibili\\BilibiliUwp.exe',
      windowTitle: '哔哩哔哩',
      nativeHandle: frameHwnd,
    });

    // 2. UWP 子进程为 SystemSettings.exe 时，经 activeAppMonitor 判定为系统免拦
    activeChildPid = settingsPid;
    const detectedSpy = vi.fn();
    const monitor = createActiveAppMonitor({
      probe,
      ownPid: 1001,
      getSettings: () => makeSettings({
        appListMode: 'whitelist',
        appRules: [{ id: 'app:code', name: 'Code.exe', enabled: true }],
      }),
      onBlockedAppDetected: detectedSpy,
    });
    expect(await monitor.pollOnce()).toBeNull();
    expect(detectedSpy).not.toHaveBeenCalled();

    // 3. 找不到 CoreWindow 子窗口时退回 ApplicationFrameHost.exe（依然安全免拦）
    win32.FindWindowExW = vi.fn(() => null);
    const fallbackApp = await probe.getForegroundApp();
    expect(fallbackApp?.processName).toBe('ApplicationFrameHost.exe');
    expect(await monitor.pollOnce()).toBeNull();
  });

  it('minimizeOrHideApp 先定位根主窗口、跳过已最小化、用 ShowWindowAsync + IsIconic 校验并区分 UIPI 拒绝', async () => {
    const dialogHwnd = 301n;
    const rootHwnd = 300n;
    let iconicChecks = 0;

    const win32 = createBaseMockWin32({
      GetAncestor: vi.fn((hwnd, flags) => {
        expect(flags).toBe(3); // GA_ROOTOWNER
        return hwnd === dialogHwnd ? rootHwnd : hwnd;
      }),
      IsIconic: vi.fn(() => {
        iconicChecks += 1;
        // 初次检查未最小化，调用 ShowWindowAsync 后的第二次检查变为已最小化（返回非 1 偶数同样视为真）
        return iconicChecks >= 2 ? 2 : 0;
      }),
      ShowWindowAsync: vi.fn(() => 24),
    });

    const sleepSpy = vi.fn(async () => {});
    const probe = createWinActiveAppProbe({ bindings: win32, sleep: sleepSpy });

    const ok = await probe.minimizeOrHideApp({
      pid: 5000,
      processName: 'WeChat.exe',
      appName: 'WeChat',
      nativeHandle: dialogHwnd,
    });
    expect(ok).toBe(true);
    expect(win32.ShowWindowAsync).toHaveBeenCalledWith(rootHwnd, 6);

    // 已最小化窗口直接返回 true，不重复下发 ShowWindowAsync
    const alreadyIconicWin32 = createBaseMockWin32({
      IsIconic: vi.fn(() => 1),
      ShowWindowAsync: vi.fn(() => 1),
    });
    const probeAlready = createWinActiveAppProbe({ bindings: alreadyIconicWin32, sleep: sleepSpy });
    await expect(
      probeAlready.minimizeOrHideApp({
        pid: 5000,
        processName: 'WeChat.exe',
        appName: 'WeChat',
        nativeHandle: rootHwnd,
      }),
    ).resolves.toBe(true);
    expect(alreadyIconicWin32.ShowWindowAsync).not.toHaveBeenCalled();

    // UIPI 拒绝场景：ShowWindowAsync 返回 0 且 IsIconic 始终为 0 -> 返回 false 且不空等
    const uipiSleep = vi.fn(async () => {});
    const uipiWin32 = createBaseMockWin32({
      IsIconic: vi.fn(() => 0),
      ShowWindowAsync: vi.fn(() => 0),
    });
    const probeUipi = createWinActiveAppProbe({ bindings: uipiWin32, sleep: uipiSleep });
    await expect(
      probeUipi.minimizeOrHideApp({
        pid: 6000,
        processName: 'AdminTool.exe',
        appName: 'AdminTool',
        nativeHandle: rootHwnd,
      }),
    ).resolves.toBe(false);
    expect(uipiSleep).not.toHaveBeenCalled();

    // 目标窗口无响应或拒绝最小化：ShowWindowAsync 返回非零但 IsIconic 持续为 0 -> 短暂轮询后准确返回 false
    const hungSleep = vi.fn(async () => {});
    const hungWin32 = createBaseMockWin32({
      IsIconic: vi.fn(() => 0),
      ShowWindowAsync: vi.fn(() => 24),
    });
    const probeHung = createWinActiveAppProbe({ bindings: hungWin32, sleep: hungSleep });
    await expect(
      probeHung.minimizeOrHideApp({
        pid: 6001,
        processName: 'HungApp.exe',
        appName: 'HungApp',
        nativeHandle: rootHwnd,
      }),
    ).resolves.toBe(false);
    expect(hungSleep).toHaveBeenCalledTimes(3);
  });

  it('支持超长路径缓冲扩容（1024 -> 4096 -> 8192）、剥离截断后的孤立 UTF-16 高代理并向上暴露意外 FFI 异常', async () => {
    const deepDir = 'a'.repeat(4200);
    const longExePath = `C:\\${deepDir}\\LongApp.exe`;
    const triedBufferSizes: number[] = [];

    const win32 = createBaseMockWin32({
      GetWindowTextW: vi.fn((_hwnd, titleBuf) => {
        // 写入正常文本 + 截断后残留的孤立高代理码元 0xD83D
        const len = writeUtf16(titleBuf, '专注测试标题');
        titleBuf[len] = 0xd83d;
        return len + 1;
      }),
      QueryFullProcessImageNameW: vi.fn((_hProc, _flags, exeBuf, sizeInOut) => {
        const cap = sizeInOut[0] ?? 0;
        triedBufferSizes.push(cap);
        if (cap < longExePath.length + 1) {
          return 0;
        }
        sizeInOut[0] = writeUtf16(exeBuf, longExePath);
        return 1;
      }),
      GetLastError: vi.fn(() => 122), // ERROR_INSUFFICIENT_BUFFER
    });

    const probe = createWinActiveAppProbe({ bindings: win32, sleep: async () => {} });
    const app = await probe.getForegroundApp();
    expect(triedBufferSizes).toEqual([1024, 4096, 8192]);
    expect(app?.executablePath).toBe(longExePath);
    expect(app?.processName).toBe('LongApp.exe');
    expect(app?.windowTitle).toBe('专注测试标题');
    expect(stripTrailingLoneHighSurrogate('正常Emoji🚀')).toBe('正常Emoji🚀');
    expect(stripTrailingLoneHighSurrogate('截断\uD83D')).toBe('截断');

    // utf16ToString 遇到嵌入的 NUL 终止符时必须立刻截断，不透传后续脏缓冲内容
    const dirtyBuf = new Uint16Array(32);
    const writtenDirty = writeUtf16(dirtyBuf, 'WeChat.exe\0garbage-tail');
    expect(utf16ToString(dirtyBuf, writtenDirty)).toBe('WeChat.exe');

    // 意外 FFI 异常不得静默吞为 null，必须传导给 activeAppMonitor 的 onError
    const brokenWin32 = createBaseMockWin32({
      GetForegroundWindow: vi.fn(() => {
        throw new Error('FFI symbol crashed');
      }),
    });
    const errorSpy = vi.fn();
    const monitor = createActiveAppMonitor({
      probe: createWinActiveAppProbe({ bindings: brokenWin32 }),
      getSettings: () => makeSettings({
        appRules: [{ id: 'app:wechat', name: 'WeChat.exe', enabled: true }],
      }),
      onBlockedAppDetected: vi.fn(),
      onError: errorSpy,
    });
    await expect(monitor.pollOnce()).resolves.toBeNull();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect((errorSpy.mock.calls[0]?.[0] as Error).message).toContain('FFI symbol crashed');
  });
});

describe('macActiveAppMonitor', () => {
  it('正确过滤 missing value 与空 appName，不因前导制表符裁切发生字段左移', () => {
    expect(QUERY_FRONTMOST_SCRIPT).toContain('if appBundle is missing value then set appBundle to ""');

    // 无 Bundle ID 的 CLI/Python 进程：AppleScript 输出字面量 missing value 时应自动过滤
    expect(parseMacFrontmostOutput('python3\tmissing value\t4321\n')).toEqual({
      pid: 4321,
      processName: 'python3',
      appName: 'python3',
    });

    // appName 为空且前导为 \t 时，绝不能因 .trim() 左移导致 pid 错变成 bundleId
    expect(parseMacFrontmostOutput('\tcom.example.Helper\t7788\r\n')).toEqual({
      pid: 7788,
      processName: 'com.example.Helper',
      appName: 'com.example.Helper',
      bundleId: 'com.example.Helper',
    });

    // 两者均为 missing value 时返回 null
    expect(parseMacFrontmostOutput('missing value\tmissing value\t123\n')).toBeNull();
  });

  it('隐藏应用使用 on run argv 按 unix id 传参，无 pid 时严格剥离控制字符并通过 argv 传名称', async () => {
    const runSpy = vi.fn(async () => '');
    const probe = createMacActiveAppProbe({
      platform: 'darwin',
      runOsascript: runSpy,
    });

    // 含恶意引号与换行的应用名 + 有效 pid -> 仅按 unix id 传递，完全不拼接应用名
    await expect(
      probe.minimizeOrHideApp({
        pid: 6789,
        processName: 'evil',
        appName: 'Evil"\ndo shell script "id"\n"',
      }),
    ).resolves.toBe(true);
    expect(runSpy).toHaveBeenCalledWith([
      '-e',
      'on run argv',
      '-e',
      'tell application "System Events" to set visible of (first application process whose unix id is (item 1 of argv as integer)) to false',
      '-e',
      'end run',
      '--',
      '6789',
    ]);

    // 无有效 pid 时走 argv 名称路径，并彻底剥离 \r / \n / \0 等控制字符
    const fallbackArgs = buildMacHideOsascriptArgs({
      pid: 0,
      appName: 'WeChat\r\n\0"Injected',
    });
    expect(fallbackArgs).toEqual([
      '-e',
      'on run argv',
      '-e',
      'tell application "System Events" to set visible of (first application process whose name is (item 1 of argv)) to false',
      '-e',
      'end run',
      '--',
      'WeChat"Injected',
    ]);
  });

  it('识别 -1743 / not authorized 权限错误：指数退避至 30 秒且仅通过 onError 上报一次友好提示', async () => {
    let nowMs = 100_000;
    let shouldDeny = true;
    const runSpy = vi.fn(async () => {
      if (shouldDeny) {
        throw new Error('execution error: Not authorized to send Apple events to System Events. (-1743)');
      }
      return 'WeChat\tcom.tencent.xinWeChat\t5432';
    });
    const errorSpy = vi.fn();

    const probe = createMacActiveAppProbe({
      platform: 'darwin',
      runOsascript: runSpy,
      now: () => nowMs,
      backoffInitialMs: 2_000,
      backoffMaxMs: 30_000,
    });

    const monitor = createActiveAppMonitor({
      probe,
      ownPid: 1001,
      getSettings: () => makeSettings({
        appListMode: 'blacklist',
        appRules: [{ id: 'app:wechat', name: 'com.tencent.xinWeChat', label: '微信', enabled: true }],
      }),
      onBlockedAppDetected: vi.fn(),
      onError: errorSpy,
    });

    // 第 1 次失败：上报 1 次友好提示，进入 2s 退避
    expect(await monitor.pollOnce()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect((errorSpy.mock.calls[0]?.[0] as Error).message).toBe(MAC_AUTOMATION_PERMISSION_HINT);

    // 退避窗口内（+500ms / +1500ms）不再调用 osascript，避免轰炸系统日志
    nowMs += 500;
    expect(await monitor.pollOnce()).toBeNull();
    nowMs += 1_000;
    expect(await monitor.pollOnce()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(1);

    // +2000ms（累计 3500ms >= 2000ms）第 2 次尝试仍失败 -> 进入 4s 退避，不重复刷 onError
    nowMs += 2_000;
    expect(await monitor.pollOnce()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(2);
    expect(errorSpy).toHaveBeenCalledTimes(1);

    // 退避逐步放大：4s -> 8s -> 16s -> 30s 上限
    nowMs += 3_999;
    expect(await monitor.pollOnce()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(2);

    nowMs += 1; // 满 4s -> 第 3 次失败 -> 8s
    expect(await monitor.pollOnce()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(3);

    nowMs += 8_000; // 第 4 次失败 -> 16s
    expect(await monitor.pollOnce()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(4);

    nowMs += 16_000; // 第 5 次失败 -> 封顶 30s
    expect(await monitor.pollOnce()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(5);

    nowMs += 29_999; // 29.999s 仍退避
    expect(await monitor.pollOnce()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(5);

    // 用户授予权限后，满 30s 恢复探测成功（第 6 次为查询，第 7 次为按 unix id 隐藏），退避与告警状态同步重置
    shouldDeny = false;
    nowMs += 1;
    const hit = await monitor.pollOnce();
    expect(runSpy).toHaveBeenCalledTimes(7);
    expect(hit?.appName).toBe('微信');
    expect(hit?.minimized).toBe(true);
    expect(errorSpy).toHaveBeenCalledTimes(1);

    // 若后续权限再次被撤销，应能重新触发一次友好提示并重新进入初始退避
    shouldDeny = true;
    nowMs += 100;
    expect(await monitor.pollOnce()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(8);
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it('TM-29: uses monotonicNow for debounce and macOS permission backoff so wall-clock rollback never freezes protection', async () => {
    let wallMs = 500_000;
    let monoMs = 1_000;
    const currentApp: ForegroundAppInfo | null = { pid: 9001, processName: 'WeChat.exe', appName: 'WeChat' };
    const detectedSpy = vi.fn();

    const monitor = createActiveAppMonitor({
      probe: {
        getForegroundApp: async () => currentApp,
        minimizeOrHideApp: async () => true,
      },
      ownPid: 1001,
      debounceMs: 2_500,
      now: () => wallMs,
      monotonicNow: () => monoMs,
      getSettings: () => makeSettings({
        appListMode: 'blacklist',
        appRules: [{ id: 'app:wechat', name: 'WeChat.exe', label: '微信', enabled: true }],
      }),
      onBlockedAppDetected: detectedSpy,
    });

    const firstHit = await monitor.pollOnce();
    expect(firstHit?.detectedAtMs).toBe(500_000);
    // 墙钟回拨 1 小时，单调时钟只过 1 秒 -> 仍在防抖内
    wallMs -= 3_600_000;
    monoMs += 1_000;
    expect(await monitor.pollOnce()).toBeNull();
    // 单调时钟再过 1.6 秒（墙钟仍比初次早近 1 小时）-> 正常解除防抖
    monoMs += 1_600;
    const secondHit = await monitor.pollOnce();
    expect(secondHit?.detectedAtMs).toBe(wallMs);
    expect(detectedSpy).toHaveBeenCalledTimes(2);

    // macOS 权限退避同理不受墙钟回拨影响
    let macWallMs = 500_000;
    let macMonoMs = 2_000;
    const runSpy = vi.fn(async () => {
      throw new Error('Not authorized (-1743)');
    });
    const probe = createMacActiveAppProbe({
      platform: 'darwin',
      runOsascript: runSpy,
      now: () => macWallMs,
      monotonicNow: () => macMonoMs,
      onError: vi.fn(),
      backoffInitialMs: 2_000,
      backoffMaxMs: 30_000,
    });
    expect(await probe.getForegroundApp()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(1);
    macWallMs -= 3_600_000;
    macMonoMs += 2_001;
    expect(await probe.getForegroundApp()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(2);
  });

  it('handles literal tabs in macOS app names and backs off repeated osascript timeouts until recovery', async () => {
    // 1. 应用名称本身包含制表符时，从尾部解析 bundleId 与 pid 避免字段偏移
    expect(parseMacFrontmostOutput('My\tApp\tcom.example.TabApp\t9123\n')).toEqual({
      pid: 9123,
      processName: 'com.example.TabApp',
      appName: 'My\tApp',
      bundleId: 'com.example.TabApp',
    });

    // 2. 连续 3 次非权限类失败（如 System Events 超时）后触发单调时钟指数退避，成功恢复后立即清零
    let monoMs = 10_000;
    let shouldTimeout = true;
    const runSpy = vi.fn(async () => {
      if (shouldTimeout) {
        throw new Error('Command timed out after 1500ms');
      }
      return 'Safari\tcom.apple.Safari\t4040';
    });
    const probe = createMacActiveAppProbe({
      platform: 'darwin',
      runOsascript: runSpy,
      monotonicNow: () => monoMs,
      backoffInitialMs: 2_000,
    });

    // 第 1~3 次连续超时都会执行，第 3 次后进入 2s 退避
    expect(await probe.getForegroundApp()).toBeNull();
    expect(await probe.getForegroundApp()).toBeNull();
    expect(await probe.getForegroundApp()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(3);

    // 退避窗口内不重复派生 osascript 进程
    monoMs += 1_000;
    expect(await probe.getForegroundApp()).toBeNull();
    expect(runSpy).toHaveBeenCalledTimes(3);

    // 2s 后允许探测；若恢复成功则重置退避计数
    shouldTimeout = false;
    monoMs += 1_001;
    const recovered = await probe.getForegroundApp();
    expect(runSpy).toHaveBeenCalledTimes(4);
    expect(recovered).toEqual({
      pid: 4040,
      processName: 'com.apple.Safari',
      appName: 'Safari',
      bundleId: 'com.apple.Safari',
    });
  });
});
