import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, FocusLog } from '../src/types';

// 锚定测试基准时间（GUARDRAILS §2.9）
const ANCHOR_DATE = '2026-12-26';
const ANCHOR_NOW_MS = Date.parse('2026-12-26T10:00:00.000Z');
const ANCHOR_NOW_ISO = '2026-12-26T10:00:00.000Z';

const mockDbState: { data: DBData } = {
  data: {
    tasks: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    progressRecords: [],
    countdowns: [],
    journals: {},
    dailyStats: [],
    courses: [],
    courseExceptions: [],
    semesters: [],
    weeklyReviews: [],
    sleepRecords: [],
    dietRecords: [],
    waterRecords: [],
  },
};

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => process.cwd(),
    getPath: () => process.cwd(),
  },
  shell: {
    openExternal: vi.fn(async () => undefined),
  },
}));

vi.mock('./db', () => ({
  getMainDB: () => ({ data: mockDbState.data }),
  enqueueMainDBWrite: async <T>(fn: () => Promise<T> | T) => fn(),
  mutateMainDB: async <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ) => {
    const draft = structuredClone(mockDbState.data);
    const outcome = mutator(draft);
    if (outcome.changedKeys.length > 0) {
      mockDbState.data = draft;
    }
    return outcome;
  },
  broadcastDBUpdated: vi.fn(),
}));

import {
  FOCUS_FLOATING_WINDOW_DISPLAY_KEY,
  createFocusFloatingWindowManager,
} from './focusFloatingWindow';
import { createMainProcessFocusSessionCommands } from './focusSessionCommandAdapter';
import {
  createFocusSessionRuntime,
  createStoreBackedRecoveryDraftStore,
  type FocusSessionPersistInput,
  type FocusSessionRecoveryDraft,
} from './focusSessionRuntime';

interface MockDisplay {
  bounds: { x: number; y: number; width: number; height: number };
  workArea: { x: number; y: number; width: number; height: number };
  scaleFactor?: number;
}

class MockBrowserWindow {
  static instances: MockBrowserWindow[] = [];

  private listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  private bounds: { x: number; y: number; width: number; height: number };
  private contentBounds: { x: number; y: number; width: number; height: number };
  private visible = false;
  private destroyed = false;
  private minSize: [number, number] = [220, 72];
  private maxSize: [number, number] = [420, 220];
  private backgroundColor = '#FBF9F6';

  // 允许测试模拟高 DPI 下的 contentBounds 舍入偏移（例如 320x128 -> 318x126）
  nextContentBoundsAdjust: ((b: { x: number; y: number; width: number; height: number }) => { x: number; y: number; width: number; height: number }) | null = null;

  webContents = {
    send: vi.fn(),
    isDestroyed: () => this.destroyed,
    getURL: () => 'http://127.0.0.1:5173/?focusFloating=1',
    on: vi.fn(),
    once: vi.fn(),
    setWindowOpenHandler: vi.fn(),
  };

  show = vi.fn(() => {
    this.visible = true;
  });

  hide = vi.fn(() => {
    this.visible = false;
  });

  focus = vi.fn();

  constructor(options: {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    backgroundColor?: string;
  }) {
    this.bounds = {
      x: options.x ?? 0,
      y: options.y ?? 0,
      width: options.width ?? 260,
      height: options.height ?? 128,
    };
    this.contentBounds = { ...this.bounds };
    if (options.backgroundColor) {
      this.backgroundColor = options.backgroundColor;
    }
    MockBrowserWindow.instances.push(this);
  }

  on(event: string, handler: (...args: unknown[]) => void) {
    const list = this.listeners.get(event) ?? [];
    list.push(handler);
    this.listeners.set(event, list);
    return this;
  }

  once(event: string, handler: (...args: unknown[]) => void) {
    const wrapped = (...args: unknown[]) => {
      this.off(event, wrapped);
      handler(...args);
    };
    return this.on(event, wrapped);
  }

  off(event: string, handler: (...args: unknown[]) => void) {
    const list = this.listeners.get(event) ?? [];
    this.listeners.set(
      event,
      list.filter((fn) => fn !== handler),
    );
    return this;
  }

  removeListener(event: string, handler: (...args: unknown[]) => void) {
    return this.off(event, handler);
  }

  emitEvent(event: string, ...args: unknown[]) {
    const list = [...(this.listeners.get(event) ?? [])];
    for (const handler of list) {
      handler(...args);
    }
  }

  getBounds() {
    return { ...this.bounds };
  }

  getContentBounds() {
    return { ...this.contentBounds };
  }

  setBounds(next: { x: number; y: number; width: number; height: number }) {
    this.bounds = { ...next };
    this.contentBounds = this.nextContentBoundsAdjust
      ? this.nextContentBoundsAdjust({ ...next })
      : { ...next };
  }

  setContentBounds(next: { x: number; y: number; width: number; height: number }) {
    const effective = this.nextContentBoundsAdjust
      ? this.nextContentBoundsAdjust({ ...next })
      : { ...next };
    this.contentBounds = { ...effective };
    this.bounds = { ...effective };
  }

  setSize(width: number, height: number) {
    this.bounds = { ...this.bounds, width, height };
    this.contentBounds = { ...this.contentBounds, width, height };
  }

  setPosition(x: number, y: number) {
    this.bounds = { ...this.bounds, x, y };
    this.contentBounds = { ...this.contentBounds, x, y };
  }

  getMinimumSize() {
    return [...this.minSize] as [number, number];
  }

  getMaximumSize() {
    return [...this.maxSize] as [number, number];
  }

  setMinimumSize(width: number, height: number) {
    this.minSize = [width, height];
  }

  setMaximumSize(width: number, height: number) {
    this.maxSize = [width, height];
  }

  setAlwaysOnTop = vi.fn();
  setVisibleOnAllWorkspaces = vi.fn();
  setMenuBarVisibility = vi.fn();
  setBackgroundColor = vi.fn((color: string) => {
    this.backgroundColor = color;
  });

  getBackgroundColor() {
    return this.backgroundColor;
  }

  isVisible() {
    return this.visible;
  }

  isDestroyed() {
    return this.destroyed;
  }

  destroy() {
    this.destroyed = true;
    this.visible = false;
  }
}

const createMemoryStore = () => {
  const map = new Map<string, unknown>();
  return {
    get: (key: string) => map.get(key),
    set: (key: string, value: unknown) => {
      map.set(key, value);
    },
    delete: (key: string) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
};

describe('Wave 2 Batch 2D - Electron Floating Window & Focus Runtime', () => {
  beforeEach(() => {
    MockBrowserWindow.instances = [];
    mockDbState.data = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
    };
  });

  describe('AUD-077: DPI rounding tolerance & will-resize user drag protection', () => {
    it('accepts user drag resize via will-resize during 800ms programmatic guard without snapping back', async () => {
      const store = createMemoryStore();
      const display: MockDisplay = {
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        scaleFactor: 1.5,
      };

      const manager = createFocusFloatingWindowManager({
        BrowserWindowCtor: MockBrowserWindow as unknown as new (...args: unknown[]) => never,
        screen: {
          getAllDisplays: () => [display],
          getPrimaryDisplay: () => display,
        },
        store,
        loadWindowUrl: async () => undefined,
        revealMainWindow: vi.fn(),
        iconPath: 'icon.ico',
        preloadPath: 'preload.mjs',
      });

      const win = await manager.show();
      expect(win).not.toBeNull();
      const mockWin = MockBrowserWindow.instances[0]!;

      // 触发程序化尺寸更新（开启 800ms 守卫）
      manager.updateDisplaySettings({ width: 300, height: 120 });
      expect(mockWin.getContentBounds().width).toBe(300);

      // 紧接着用户拖边缩放：Electron 先发 will-resize，再变 bounds，再发 resized
      mockWin.emitEvent('will-resize', { preventDefault: vi.fn() }, { x: 0, y: 0, width: 360, height: 160 });
      mockWin.setContentBounds({ ...mockWin.getContentBounds(), width: 360, height: 160 });
      mockWin.emitEvent('resized');

      const saved = store.get(FOCUS_FLOATING_WINDOW_DISPLAY_KEY) as { width: number; height: number };
      expect(saved.width).toBe(360);
      expect(saved.height).toBe(160);
      expect(manager.getDisplaySettings().width).toBe(360);
      expect(manager.getDisplaySettings().height).toBe(160);
      expect(mockWin.getContentBounds().width).toBe(360);
      expect(mockWin.getContentBounds().height).toBe(160);

      manager.dispose();
    });

    it('treats 2px DPI rounding drift at 150% scale as tolerance and does not overwrite displaySettings', async () => {
      const store = createMemoryStore();
      const display: MockDisplay = {
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        scaleFactor: 1.5,
      };

      const manager = createFocusFloatingWindowManager({
        BrowserWindowCtor: MockBrowserWindow as unknown as new (...args: unknown[]) => never,
        screen: {
          getAllDisplays: () => [display],
          getPrimaryDisplay: () => display,
        },
        store,
        loadWindowUrl: async () => undefined,
        revealMainWindow: vi.fn(),
        iconPath: 'icon.ico',
        preloadPath: 'preload.mjs',
      });

      await manager.show();
      const mockWin = MockBrowserWindow.instances[0]!;

      // 模拟高分屏 setContentBounds(320, 128) 后系统实际回弹成 318x126（2px 舍入误差）
      mockWin.nextContentBoundsAdjust = (b) => ({
        ...b,
        width: b.width - 2,
        height: b.height - 2,
      });

      manager.updateDisplaySettings({ width: 320, height: 128 });
      // 模拟系统随后派发 resize / resized 回声
      mockWin.emitEvent('resized');

      expect(manager.getDisplaySettings().width).toBe(320);
      expect(manager.getDisplaySettings().height).toBe(128);
      const saved = store.get(FOCUS_FLOATING_WINDOW_DISPLAY_KEY) as { width: number; height: number } | undefined;
      expect(saved?.width).toBe(320);
      expect(saved?.height).toBe(128);

      manager.dispose();
    });
  });

  describe('AUD-097: Fullscreen sync and createWindow race lifecycle', () => {
    it('electron/main.ts window-control:set-fullscreen verifies window.isFullScreen() before calling setMainFullscreen', () => {
      const mainSource = fs.readFileSync(
        path.resolve(process.cwd(), 'electron/main.ts'),
        'utf8',
      );
      const handlerIndex = mainSource.indexOf("ipcMain.handle('window-control:set-fullscreen'");
      expect(handlerIndex).toBeGreaterThan(-1);
      const handlerEnd = mainSource.indexOf('  });', handlerIndex);
      const snippet = mainSource.slice(
        handlerIndex,
        handlerEnd > handlerIndex ? handlerEnd + 5 : handlerIndex + 900,
      );
      expect(snippet).toContain('window.isFullScreen()');
      expect(snippet).toContain('setMainFullscreen');
      // 不得无条件把 nextFullscreen 直接传给 setMainFullscreen
      expect(snippet).not.toMatch(/setMainFullscreen\s*\(\s*nextFullscreen\s*\)/);
    });

    it('defers show while main is fullscreen during loadWindowUrl, never shows prematurely on early exit, and reveals once loaded', async () => {
      const store = createMemoryStore();
      const display: MockDisplay = {
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        scaleFactor: 1,
      };

      let resolveLoad!: () => void;
      let bg = '#FBF9F6';
      const loadWindowUrl = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveLoad = resolve;
          }),
      );

      const manager = createFocusFloatingWindowManager({
        BrowserWindowCtor: MockBrowserWindow as unknown as new (...args: unknown[]) => never,
        screen: {
          getAllDisplays: () => [display],
          getPrimaryDisplay: () => display,
        },
        store,
        loadWindowUrl,
        revealMainWindow: vi.fn(),
        getBackgroundColor: () => bg,
        iconPath: 'icon.ico',
        preloadPath: 'preload.mjs',
      });

      const showPromise = manager.show();
      await Promise.resolve();
      await Promise.resolve();
      expect(MockBrowserWindow.instances.length).toBe(1);
      const mockWin = MockBrowserWindow.instances[0]!;

      // loadWindowUrl 尚未完成时进入全屏、随后又退出全屏并修改了外观设置
      manager.setMainFullscreen(true);
      bg = '#161513';
      manager.updateDisplaySettings({ width: 310, height: 110 });
      manager.setMainFullscreen(false);

      // 在 loadWindowUrl 完成前绝不能提前 show()
      expect(mockWin.show).not.toHaveBeenCalled();

      resolveLoad();
      const shown = await showPromise;
      expect(shown).not.toBeNull();
      expect(mockWin.show).toHaveBeenCalledTimes(1);
      expect(mockWin.getBackgroundColor()).toBe('#161513');
      expect(mockWin.getContentBounds().width).toBe(310);

      manager.dispose();
    });

    it('keeps window hidden if fullscreen stays active across loadWindowUrl and auto-restores when exiting fullscreen later', async () => {
      const store = createMemoryStore();
      const display: MockDisplay = {
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        scaleFactor: 1,
      };

      let resolveLoad!: () => void;
      const manager = createFocusFloatingWindowManager({
        BrowserWindowCtor: MockBrowserWindow as unknown as new (...args: unknown[]) => never,
        screen: {
          getAllDisplays: () => [display],
          getPrimaryDisplay: () => display,
        },
        store,
        loadWindowUrl: () =>
          new Promise<void>((resolve) => {
            resolveLoad = resolve;
          }),
        revealMainWindow: vi.fn(),
        iconPath: 'icon.ico',
        preloadPath: 'preload.mjs',
      });

      const showPromise = manager.show();
      await Promise.resolve();
      await Promise.resolve();
      const mockWin = MockBrowserWindow.instances[0]!;

      manager.setMainFullscreen(true);
      resolveLoad();

      const result = await showPromise;
      expect(result).toBeNull();
      expect(mockWin.show).not.toHaveBeenCalled();
      expect(manager.isVisible()).toBe(false);

      // 稍后退出全屏时自动恢复显示
      manager.setMainFullscreen(false);
      expect(mockWin.show).toHaveBeenCalledTimes(1);
      expect(manager.isVisible()).toBe(true);

      manager.dispose();
    });
  });

  describe('AUD-156: Multi-display offset L-notch clamping in moveByDelta', () => {
    it('prevents floating window corners from landing in off-screen L-notch above shorter monitor', async () => {
      const store = createMemoryStore();
      const displays: MockDisplay[] = [
        {
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
          workArea: { x: 0, y: 0, width: 1920, height: 1040 },
          scaleFactor: 1,
        },
        {
          bounds: { x: 1920, y: -200, width: 1920, height: 1200 },
          workArea: { x: 1920, y: -200, width: 1920, height: 1160 },
          scaleFactor: 1,
        },
      ];

      const manager = createFocusFloatingWindowManager({
        BrowserWindowCtor: MockBrowserWindow as unknown as new (...args: unknown[]) => never,
        screen: {
          getAllDisplays: () => displays,
          getPrimaryDisplay: () => displays[0]!,
        },
        store,
        loadWindowUrl: async () => undefined,
        revealMainWindow: vi.fn(),
        iconPath: 'icon.ico',
        preloadPath: 'preload.mjs',
      });

      await manager.show();
      const mockWin = MockBrowserWindow.instances[0]!;
      // 先把窗口放到跨两块屏水平边界、且处于副屏顶部较高的位置，再向左拖动试图进入主屏上方盲区 y < 0
      mockWin.setContentBounds({ x: 1850, y: -150, width: 260, height: 128 });
      manager.moveByDelta({ deltaX: -20, deltaY: 0 });

      const finalBounds = mockWin.getContentBounds();
      const corners = [
        { x: finalBounds.x, y: finalBounds.y },
        { x: finalBounds.x + finalBounds.width - 1, y: finalBounds.y },
        { x: finalBounds.x, y: finalBounds.y + finalBounds.height - 1 },
        { x: finalBounds.x + finalBounds.width - 1, y: finalBounds.y + finalBounds.height - 1 },
      ];

      const allCornersInsideDisplays = corners.every((pt) =>
        displays.some(
          (d) =>
            pt.x >= d.workArea.x
            && pt.x < d.workArea.x + d.workArea.width
            && pt.y >= d.workArea.y
            && pt.y < d.workArea.y + d.workArea.height,
        ),
      );
      expect(allCornersInsideDisplays).toBe(true);

      manager.dispose();
    });
  });

  describe('AUD-096: Electron focusSessionCommandAdapter restoreFocusSessions idempotency', () => {
    it.each([
      { label: 'undefined deletedAt in stale snapshot', staleDeletedAt: undefined },
      { label: 'string deletedAt in stale snapshot', staleDeletedAt: '2026-12-26T08:00:00.000Z' },
    ])('does not overwrite active focusLog when snapshot has $label', async ({ staleDeletedAt }) => {
      const activeEditedLog: FocusLog = {
        id: 'log-active-1',
        date: ANCHOR_DATE,
        startTime: '09:00',
        endTime: '09:45',
        duration: 45,
        tag: '工作',
        content: '用户最新编辑内容',
        taskId: 'task-new',
        updatedAt: '2026-12-26T09:50:00.000Z',
        deletedAt: null,
      };
      const deletedLog: FocusLog = {
        id: 'log-deleted-2',
        date: ANCHOR_DATE,
        startTime: '11:00',
        endTime: '11:20',
        duration: 20,
        tag: '阅读',
        updatedAt: '2026-12-26T11:25:00.000Z',
        deletedAt: '2026-12-26T11:30:00.000Z',
      };
      mockDbState.data.focusLogs = [activeEditedLog, deletedLog];

      const commands = createMainProcessFocusSessionCommands({
        now: () => ANCHOR_NOW_ISO,
      });

      const staleSnapshot: FocusLog = {
        id: 'log-active-1',
        date: ANCHOR_DATE,
        startTime: '09:00',
        endTime: '09:20',
        duration: 20,
        tag: '旧标签',
        content: '旧内容',
        taskId: 'task-old',
        deletedAt: staleDeletedAt,
      };
      const deletedSnapshot: FocusLog = {
        ...deletedLog,
        deletedAt: '2026-12-26T11:30:00.000Z',
      };

      await commands.restoreFocusSessions([staleSnapshot, deletedSnapshot]);

      const storedActive = mockDbState.data.focusLogs.find((item) => item.id === 'log-active-1');
      expect(storedActive?.duration).toBe(45);
      expect(storedActive?.content).toBe('用户最新编辑内容');
      expect(storedActive?.taskId).toBe('task-new');

      const storedRestored = mockDbState.data.focusLogs.find((item) => item.id === 'log-deleted-2');
      expect(storedRestored?.deletedAt).toBeNull();
    });
  });

  describe('AUD-098: Durable pendingPersistFailures across non-final Pomodoro transitions & restarts', () => {
    it('persists failed non-final focus record into recoveryDraftStore across break phase and flushes on fresh runtime startup', async () => {
      vi.useFakeTimers({ now: ANCHOR_NOW_MS });
      try {
      const store = createMemoryStore();
      const recoveryDraftStore = createStoreBackedRecoveryDraftStore(store);

      let nowMs = ANCHOR_NOW_MS;
      let monoMs = 1_000;
      const persistedLogs: FocusSessionPersistInput[] = [];
      let shouldFailPersist = true;
      const onPersistError = vi.fn();

      const runtime1 = createFocusSessionRuntime({
        addFocusSession: async (log) => {
          if (shouldFailPersist) {
            throw new Error('disk busy');
          }
          persistedLogs.push(log);
        },
        onPersistFailed: () => false,
        onPersistError,
        recoveryDraftStore,
        now: () => nowMs,
        monotonicNow: () => monoMs,
      });

      await runtime1.start({
        mode: 'pomodoro',
        customMinutes: 25,
        initialTimeSeconds: 25 * 60,
        selection: { type: 'custom', label: '深度阅读' },
        soundsEnabled: false,
        cycle: {
          enabled: true,
          rounds: 2,
          shortBreakMinutes: 5,
          longBreakMinutes: 15,
          sets: 1,
          autoStartNext: false,
        },
      });

      // 推进完整 25 分钟（按 60s 步进避免触发 TM-01 的 >=2m 未休眠单调时钟大跨度暂停）并触发 runtime tick 完成第 1 轮（非终轮），此时落库失败
      for (let minute = 0; minute < 25; minute += 1) {
        nowMs += 60 * 1000;
        monoMs += 60 * 1000;
        await vi.advanceTimersByTimeAsync(1_000);
      }
      const snapAfterRound1 = runtime1.getSnapshot();
      expect(snapAfterRound1.cycle?.phase).toBe('shortBreak');
      expect(snapAfterRound1.status).toBe('paused');

      // 等待异步 addFocusSession rejection 与队列持久化落盘完成
      await vi.waitFor(() => {
        expect(onPersistError).toHaveBeenCalledTimes(1);
      });
      expect(runtime1.getPendingPersistenceCount()).toBe(1);

      // 队列信封已落盘，且休息期没有活跃专注草稿，getRecoveryDraft() 不误报
      const rawStored = recoveryDraftStore.read() as FocusSessionRecoveryDraft | null;
      expect(rawStored).not.toBeNull();
      expect(rawStored?.pendingPersistFailures?.length).toBe(1);

      runtime1.dispose();

      // 模拟应用重启：先验 startup flush 仍失败时，未处理项必须保留在内存与磁盘中
      const runtime2 = createFocusSessionRuntime({
        addFocusSession: async (log) => {
          if (shouldFailPersist) {
            throw new Error('still failing');
          }
          persistedLogs.push(log);
        },
        onPersistFailed: () => false,
        recoveryDraftStore,
        now: () => nowMs,
        monotonicNow: () => monoMs,
      });

      expect(runtime2.getRecoveryDraft()).toBeNull();
      const firstStartupOutcome = await runtime2.restoreOrFlushRecoveryOnStartup();
      expect(firstStartupOutcome.persisted).toBe(false);
      expect(runtime2.getPendingPersistenceCount()).toBe(1);
      expect(recoveryDraftStore.read()?.pendingPersistFailures?.length).toBe(1);
      runtime2.dispose();

      // 再次重启且磁盘恢复正常：startup flush 成功入库并清空磁盘队列
      shouldFailPersist = false;
      const runtime3 = createFocusSessionRuntime({
        addFocusSession: async (log) => {
          persistedLogs.push(log);
        },
        recoveryDraftStore,
        now: () => nowMs,
        monotonicNow: () => monoMs,
      });

      const secondStartupOutcome = await runtime3.restoreOrFlushRecoveryOnStartup();
      expect(secondStartupOutcome.persisted).toBe(true);
      expect(persistedLogs).toHaveLength(1);
      expect(persistedLogs[0]?.tag).toBe('深度阅读');
      expect(runtime3.getPendingPersistenceCount()).toBe(0);
      expect(recoveryDraftStore.read()).toBeNull();
      runtime3.dispose();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
