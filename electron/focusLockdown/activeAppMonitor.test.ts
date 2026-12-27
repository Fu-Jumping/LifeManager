import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FOCUS_LOCK_SETTINGS, type FocusLockSettings } from '../../src/shared/focusLockTypes';
import { createActiveAppMonitor, type ForegroundAppInfo, type NativeForegroundProbe } from './activeAppMonitor';
import { parseMacFrontmostOutput } from './macActiveAppMonitor';

const makeSettings = (overrides: Partial<FocusLockSettings> = {}): FocusLockSettings => ({
  ...DEFAULT_FOCUS_LOCK_SETTINGS,
  ...overrides,
});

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
