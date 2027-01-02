// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Display } from 'electron';
import {
  assertTrustedMainOrFocusAuxiliarySender,
  resetIpcSenderRegistryForTests,
  resolveWindowSenderRole,
} from '../ipcSenderGuard';
import { createOverlayWindowManager, isBlockedOverlayShortcut } from './overlayWindowManager';

class FakeOverlayWindow {
  destroyed = false;
  shown = false;
  focused = false;
  bounds: { x: number; y: number; width: number; height: number };
  webContentsListeners = new Map<string, Array<(...args: unknown[]) => void>>();
  windowListeners = new Map<string, Array<(...args: unknown[]) => void>>();

  webContents = {
    send: vi.fn(),
    getURL: vi.fn(() => 'http://localhost:5173/?focusLockOverlay=1'),
    isDestroyed: vi.fn(() => this.destroyed),
    setWindowOpenHandler: vi.fn(),
    on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      const list = this.webContentsListeners.get(event) ?? [];
      list.push(listener);
      this.webContentsListeners.set(event, list);
    }),
  };

  setAlwaysOnTop = vi.fn();
  setVisibleOnAllWorkspaces = vi.fn();
  setClosable = vi.fn();
  setResizable = vi.fn();
  setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
    this.bounds = { ...next };
  });
  getBounds = vi.fn(() => ({ ...this.bounds }));
  show = vi.fn(() => {
    this.shown = true;
  });
  showInactive = vi.fn(() => {
    this.shown = true;
  });
  focus = vi.fn(() => {
    this.focused = true;
  });
  isDestroyed = vi.fn(() => this.destroyed);
  destroy = vi.fn(() => {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const fn of this.windowListeners.get('closed') ?? []) {
      fn();
    }
  });
  on = vi.fn((event: string, listener: (...args: unknown[]) => void) => {
    const list = this.windowListeners.get(event) ?? [];
    list.push(listener);
    this.windowListeners.set(event, list);
  });

  constructor(options: { x?: number; y?: number; width?: number; height?: number }) {
    this.bounds = {
      x: options.x ?? 0,
      y: options.y ?? 0,
      width: options.width ?? 1920,
      height: options.height ?? 1080,
    };
  }
}

const makeDisplay = (id: number, x: number): Display => ({
  id,
  bounds: { x, y: 0, width: 1920, height: 1080 },
  workArea: { x, y: 0, width: 1920, height: 1040 },
} as Display);

describe('OverlayWindowManager concurrency, multi-display coverage, and shortcut guards', () => {
  afterEach(() => {
    resetIpcSenderRegistryForTests();
  });

  it('prevents orphan windows during concurrent syncSecondaryOffscreenOverlays calls', async () => {
    const createdWindows: FakeOverlayWindow[] = [];
    const deferredLoads: Array<() => void> = [];

    const primary = makeDisplay(1, 0);
    const secondary = makeDisplay(2, 1920);

    const manager = createOverlayWindowManager({
      BrowserWindowCtor: class extends FakeOverlayWindow {
        constructor(opts: { x?: number; y?: number; width?: number; height?: number }) {
          super(opts);
          createdWindows.push(this);
        }
      } as never,
      screen: {
        getAllDisplays: () => [primary, secondary],
        getPrimaryDisplay: () => primary,
        getDisplayMatching: () => primary,
      },
      getMainWindow: () => ({ isDestroyed: () => false, getBounds: () => primary.bounds } as never),
      loadWindowUrl: () => new Promise<void>((resolve) => {
        deferredLoads.push(resolve);
      }),
      iconPath: 'icon.ico',
      preloadPath: 'preload.mjs',
    });

    // 并发连续触发两次同步（模拟 display-added + display-metrics-changed 连发）
    const p1 = manager.syncSecondaryOffscreenOverlays(true);
    const p2 = manager.syncSecondaryOffscreenOverlays(true);

    expect(createdWindows).toHaveLength(2);
    // 先完成旧请求，再完成新请求
    deferredLoads[0]?.();
    deferredLoads[1]?.();
    await Promise.all([p1, p2]);

    // 旧代次窗口必须已被强销毁且从未显示；只保留最新 1 个副屏遮罩
    expect(createdWindows[0]?.destroyed).toBe(true);
    expect(createdWindows[0]?.shown).toBe(false);
    expect(createdWindows[1]?.destroyed).toBe(false);
    expect(createdWindows[1]?.shown).toBe(true);
    expect(manager.getOverlayWindows()).toHaveLength(1);

    manager.dispose();
    expect(createdWindows[1]?.destroyed).toBe(true);
    expect(manager.getOverlayWindows()).toHaveLength(0);
  });

  it('covers all displays on showBlockedAppOverlay and destroys in-flight overlays when hideBlockedAppOverlay runs early', async () => {
    const createdWindows: FakeOverlayWindow[] = [];
    const deferredLoads: Array<() => void> = [];

    const primary = makeDisplay(1, 0);
    const secondary = makeDisplay(2, 1920);

    const manager = createOverlayWindowManager({
      BrowserWindowCtor: class extends FakeOverlayWindow {
        constructor(opts: { x?: number; y?: number; width?: number; height?: number }) {
          super(opts);
          createdWindows.push(this);
        }
      } as never,
      screen: {
        getAllDisplays: () => [primary, secondary],
        getPrimaryDisplay: () => primary,
        getCursorScreenPoint: () => ({ x: 2100, y: 200 }),
        getDisplayNearestPoint: () => secondary,
      },
      getMainWindow: () => null,
      loadWindowUrl: () => new Promise<void>((resolve) => {
        deferredLoads.push(resolve);
      }),
      iconPath: 'icon.ico',
      preloadPath: 'preload.mjs',
    });

    // 1. 多屏覆盖：光标在副屏时，两个显示器都创建劝退窗，且副屏（活跃屏）优先创建并聚焦
    const showPromise = manager.showBlockedAppOverlay({
      appName: '微信',
      processName: 'WeChat.exe',
      detectedAtMs: 1,
      minimized: false,
    });
    expect(createdWindows).toHaveLength(1);
    expect(createdWindows[0]?.bounds.x).toBe(1920);
    deferredLoads[0]?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(createdWindows).toHaveLength(2);
    expect(createdWindows[1]?.bounds.x).toBe(0);
    deferredLoads[1]?.();
    await showPromise;

    expect(manager.getOverlayWindows()).toHaveLength(2);
    expect(createdWindows[0]?.focused).toBe(true);

    // 2. 先隐藏再发起新劝退，加载中途触发 hideBlockedAppOverlay -> 迟到窗口必须被销毁且不弹出
    manager.hideBlockedAppOverlay();
    expect(manager.getOverlayWindows()).toHaveLength(0);

    const raceShow = manager.showBlockedAppOverlay({
      appName: 'Steam',
      processName: 'steam.exe',
      detectedAtMs: 2,
      minimized: true,
    });
    const inFlightWin = createdWindows[createdWindows.length - 1]!;
    manager.hideBlockedAppOverlay();
    deferredLoads[deferredLoads.length - 1]?.();
    await raceShow;

    expect(inFlightWin.destroyed).toBe(true);
    expect(inFlightWin.shown).toBe(false);
    expect(manager.getOverlayWindows()).toHaveLength(0);

    manager.dispose();
  });

  it('attaches before-input-event on every overlay window to block DevTools, reload, and close shortcuts', async () => {
    const createdWindows: FakeOverlayWindow[] = [];
    const primary = makeDisplay(1, 0);

    const manager = createOverlayWindowManager({
      BrowserWindowCtor: class extends FakeOverlayWindow {
        constructor(opts: { x?: number; y?: number; width?: number; height?: number }) {
          super(opts);
          createdWindows.push(this);
        }
      } as never,
      screen: {
        getAllDisplays: () => [primary],
        getPrimaryDisplay: () => primary,
      },
      getMainWindow: () => null,
      loadWindowUrl: async () => {},
      iconPath: 'icon.ico',
      preloadPath: 'preload.mjs',
    });

    await manager.showBlockedAppOverlay({
      appName: 'QQ',
      processName: 'QQ.exe',
      detectedAtMs: 10,
      minimized: true,
    });

    const overlayWin = createdWindows[0]!;
    const inputHandlers = overlayWin.webContentsListeners.get('before-input-event') ?? [];
    expect(inputHandlers.length).toBeGreaterThan(0);

    const blockedCombos = [
      { key: 'I', control: true, shift: true },
      { key: 'i', meta: true, alt: true },
      { key: 'F12' },
      { key: 'F5' },
      { key: 'r', control: true },
      { key: 'w', control: true },
      { key: 'q', meta: true },
      { key: 'F4', alt: true },
      { key: 'f', control: true, meta: true },
      { key: 'h', meta: true },
      { key: 'm', meta: true },
    ];
    for (const combo of blockedCombos) {
      expect(isBlockedOverlayShortcut(combo)).toBe(true);
      const preventDefault = vi.fn();
      inputHandlers[0]!({ preventDefault }, combo);
      expect(preventDefault).toHaveBeenCalledTimes(1);
    }

    const normalKeyPrevent = vi.fn();
    inputHandlers[0]!({ preventDefault: normalKeyPrevent }, { key: 'Enter' });
    expect(normalKeyPrevent).not.toHaveBeenCalled();

    manager.dispose();
  });

  it('destroys abnormal overlay windows, deduplicates events, and notifies caller on render-process-gone / unresponsive (LM-010)', async () => {
    const createdWindows: FakeOverlayWindow[] = [];
    const onOverlayProcessAbnormal = vi.fn();
    const primary = makeDisplay(1, 0);
    const secondary = makeDisplay(2, 1920);

    const manager = createOverlayWindowManager({
      BrowserWindowCtor: class extends FakeOverlayWindow {
        constructor(opts: { x?: number; y?: number; width?: number; height?: number }) {
          super(opts);
          createdWindows.push(this);
        }
      } as never,
      screen: {
        getAllDisplays: () => [primary, secondary],
        getPrimaryDisplay: () => primary,
        getDisplayMatching: () => primary,
      },
      getMainWindow: () => ({ isDestroyed: () => false, getBounds: () => primary.bounds } as never),
      loadWindowUrl: async () => {},
      iconPath: 'icon.ico',
      preloadPath: 'preload.mjs',
      onOverlayProcessAbnormal,
    });

    // 1. nudge 遮罩崩溃 -> 销毁全部 nudge 遮罩并去重触发一次回调
    await manager.showBlockedAppOverlay({
      appName: '微信',
      processName: 'WeChat.exe',
      detectedAtMs: 1,
      minimized: false,
    });
    expect(createdWindows).toHaveLength(2);
    const nudge0 = createdWindows[0]!;
    const nudge1 = createdWindows[1]!;
    const crashHandlers = nudge0.webContentsListeners.get('render-process-gone') ?? [];
    const unresponsiveHandlers = nudge0.windowListeners.get('unresponsive') ?? [];
    expect(crashHandlers.length).toBeGreaterThan(0);
    expect(unresponsiveHandlers.length).toBeGreaterThan(0);

    crashHandlers[0]!({}, { reason: 'crashed' });
    unresponsiveHandlers[0]!();

    expect(nudge0.destroyed).toBe(true);
    expect(nudge1.destroyed).toBe(true);
    expect(manager.getOverlayWindows()).toHaveLength(0);
    expect(onOverlayProcessAbnormal).toHaveBeenCalledTimes(1);
    expect(onOverlayProcessAbnormal).toHaveBeenCalledWith({
      kind: 'nudge',
      displayId: 1,
      reason: 'render-process-gone',
      detail: 'crashed',
    });

    // 2. secondary 遮罩无响应 -> 强制销毁并移除，通知回调
    await manager.syncSecondaryOffscreenOverlays(true);
    const secondaryWin = createdWindows[createdWindows.length - 1]!;
    const secUnresponsive = secondaryWin.windowListeners.get('unresponsive') ?? [];
    expect(secUnresponsive.length).toBeGreaterThan(0);
    secUnresponsive[0]!();
    expect(secondaryWin.destroyed).toBe(true);
    expect(manager.getOverlayWindows()).toHaveLength(0);
    expect(onOverlayProcessAbnormal).toHaveBeenCalledTimes(2);
    expect(onOverlayProcessAbnormal).toHaveBeenLastCalledWith({
      kind: 'secondary',
      displayId: 2,
      reason: 'unresponsive',
    });

    manager.dispose();
  });

  it('temporarily unlocks setResizable around setBounds on display-metrics-changed and unregisters aux sender on loadWindowUrl failure', async () => {
    const createdWindows: FakeOverlayWindow[] = [];
    const screenListeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const primary = makeDisplay(1, 0);
    let secondary = makeDisplay(2, 1920);
    let shouldFailLoad = false;

    const manager = createOverlayWindowManager({
      BrowserWindowCtor: class extends FakeOverlayWindow {
        constructor(opts: { x?: number; y?: number; width?: number; height?: number }) {
          super(opts);
          createdWindows.push(this);
        }
      } as never,
      screen: {
        getAllDisplays: () => [primary, secondary],
        getPrimaryDisplay: () => primary,
        getDisplayMatching: () => primary,
        on: ((event: string, listener: (...args: unknown[]) => void) => {
          const list = screenListeners.get(event) ?? [];
          list.push(listener);
          screenListeners.set(event, list);
        }) as never,
        off: ((event: string, listener: (...args: unknown[]) => void) => {
          const list = screenListeners.get(event) ?? [];
          screenListeners.set(event, list.filter((fn) => fn !== listener));
        }) as never,
      },
      getMainWindow: () => ({ isDestroyed: () => false, getBounds: () => primary.bounds } as never),
      loadWindowUrl: async () => {
        if (shouldFailLoad) {
          throw new Error('load failed');
        }
      },
      iconPath: 'icon.ico',
      preloadPath: 'preload.mjs',
    });

    await manager.syncSecondaryOffscreenOverlays(true);
    const secWin = createdWindows[0]!;
    secWin.setResizable.mockClear();
    secWin.setBounds.mockClear();

    // 模拟副屏分辨率/DPI 变化触发 display-metrics-changed -> 必须先临时开启 resizable 再 setBounds 最后锁回 false
    secondary = {
      id: 2,
      bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
      workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
    } as Display;
    for (const fn of screenListeners.get('display-metrics-changed') ?? []) {
      fn();
    }
    await Promise.resolve();

    expect(secWin.setResizable.mock.calls).toEqual([[true], [false]]);
    expect(secWin.setBounds).toHaveBeenCalledWith({ x: 1920, y: 0, width: 2560, height: 1440 });

    // 加载失败且 destroy 未派发 closed 时，也必须主动注销辅助窗口 sender
    manager.hideAll();
    shouldFailLoad = true;
    const silentDestroyManager = createOverlayWindowManager({
      BrowserWindowCtor: class extends FakeOverlayWindow {
        constructor(opts: { x?: number; y?: number; width?: number; height?: number }) {
          super(opts);
          // 模拟页面尚未完成 loadURL 时的空地址状态，避免 resolveWindowSenderRole 按 URL 回退命中
          this.webContents.getURL = vi.fn(() => '');
          this.destroy = vi.fn(() => {
            // 故意不派发 closed 事件、保持 webContents.isDestroyed() 为 false 以验证显式注销
          });
          createdWindows.push(this);
        }
      } as never,
      screen: {
        getAllDisplays: () => [primary, secondary],
        getPrimaryDisplay: () => primary,
        getDisplayMatching: () => primary,
      },
      getMainWindow: () => ({ isDestroyed: () => false, getBounds: () => primary.bounds } as never),
      loadWindowUrl: async () => {
        throw new Error('renderer load rejected');
      },
      iconPath: 'icon.ico',
      preloadPath: 'preload.mjs',
    });

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await silentDestroyManager.syncSecondaryOffscreenOverlays(true);
    } finally {
      errSpy.mockRestore();
    }
    const failedWin = createdWindows[createdWindows.length - 1]!;
    expect(resolveWindowSenderRole(failedWin.webContents)).toBe('unknown');
    expect(() =>
      assertTrustedMainOrFocusAuxiliarySender(
        { sender: failedWin.webContents, senderFrame: { parent: null } },
        'focus-lock:get-state',
      ),
    ).toThrow(/未授权/);

    silentDestroyManager.dispose();
    manager.dispose();
  });

  it('does not throw when accessing webContents on an already-destroyed overlay window and still unregisters the cached sender', async () => {
    const primary = makeDisplay(1, 0);
    const secondary = makeDisplay(2, 1920);
    const capturedSenders: Array<{ getURL: () => string; isDestroyed: () => boolean }> = [];
    let shouldRejectLoad = false;

    class StrictDestroyedOverlayWindow extends FakeOverlayWindow {
      private readonly rawWebContents = this.webContents;

      constructor(opts: { x?: number; y?: number; width?: number; height?: number }) {
        super(opts);
        this.rawWebContents.getURL = vi.fn(() => '');
        capturedSenders.push(this.rawWebContents);
        Object.defineProperty(this, 'webContents', {
          configurable: true,
          get: () => {
            if (this.destroyed) {
              throw new TypeError('Object has been destroyed');
            }
            return this.rawWebContents;
          },
        });
      }
    }

    const createdWins: StrictDestroyedOverlayWindow[] = [];
    const manager = createOverlayWindowManager({
      BrowserWindowCtor: class extends StrictDestroyedOverlayWindow {
        constructor(opts: { x?: number; y?: number; width?: number; height?: number }) {
          super(opts);
          createdWins.push(this);
        }
      } as never,
      screen: {
        getAllDisplays: () => [primary, secondary],
        getPrimaryDisplay: () => primary,
        getDisplayMatching: () => primary,
      },
      getMainWindow: () => ({ isDestroyed: () => false, getBounds: () => primary.bounds } as never),
      loadWindowUrl: async () => {
        const latestWin = createdWins[createdWins.length - 1];
        if (latestWin) {
          // 模拟加载期间窗口被系统销毁且不派发 closed 事件
          latestWin.destroyed = true;
        }
        if (shouldRejectLoad) {
          throw new Error('destroyed during load');
        }
      },
      iconPath: 'icon.ico',
      preloadPath: 'preload.mjs',
    });

    await expect(manager.syncSecondaryOffscreenOverlays(true)).resolves.toBeUndefined();
    expect(resolveWindowSenderRole(capturedSenders[0]!)).toBe('unknown');

    shouldRejectLoad = true;
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(manager.syncSecondaryOffscreenOverlays(true)).resolves.toBeUndefined();
    } finally {
      errSpy.mockRestore();
    }
    expect(resolveWindowSenderRole(capturedSenders[1]!)).toBe('unknown');

    manager.dispose();
  });

  it('catches BrowserWindow constructor and setup errors cleanly and unregisters aux sender', async () => {
    const primary = makeDisplay(1, 0);
    const secondary = makeDisplay(2, 1920);
    let mode: 'ctor-throw' | 'setup-throw' = 'ctor-throw';
    const createdOnSetupThrow: FakeOverlayWindow[] = [];

    const manager = createOverlayWindowManager({
      BrowserWindowCtor: class extends FakeOverlayWindow {
        constructor(opts: { x?: number; y?: number; width?: number; height?: number }) {
          if (mode === 'ctor-throw') {
            throw new Error('BrowserWindow init failed');
          }
          super(opts);
          this.webContents.getURL = vi.fn(() => '');
          this.setAlwaysOnTop = vi.fn(() => {
            throw new Error('setAlwaysOnTop failed');
          });
          createdOnSetupThrow.push(this);
        }
      } as never,
      screen: {
        getAllDisplays: () => [primary, secondary],
        getPrimaryDisplay: () => primary,
        getDisplayMatching: () => primary,
      },
      getMainWindow: () => ({ isDestroyed: () => false, getBounds: () => primary.bounds } as never),
      loadWindowUrl: async () => {},
      iconPath: 'icon.ico',
      preloadPath: 'preload.mjs',
    });

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(manager.syncSecondaryOffscreenOverlays(true)).resolves.toBeUndefined();
      expect(manager.getOverlayWindows()).toHaveLength(0);

      mode = 'setup-throw';
      await expect(manager.syncSecondaryOffscreenOverlays(true)).resolves.toBeUndefined();
      expect(manager.getOverlayWindows()).toHaveLength(0);
      expect(createdOnSetupThrow).toHaveLength(1);
      expect(createdOnSetupThrow[0]!.destroyed).toBe(true);
      expect(resolveWindowSenderRole(createdOnSetupThrow[0]!.webContents)).toBe('unknown');
    } finally {
      errSpy.mockRestore();
      manager.dispose();
    }
  });
});
