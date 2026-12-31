// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFocusFloatingWindowManager,
  FOCUS_FLOATING_WINDOW_BOUNDS_KEY,
  FOCUS_FLOATING_WINDOW_DISPLAY_KEY,
  FOCUS_FLOATING_WINDOW_HEIGHT,
  FOCUS_FLOATING_WINDOW_WIDTH,
} from './focusFloatingWindow';
import { FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR } from '../src/focus-floating/focusFloatingWindowChrome';

type Bounds = { x: number; y: number; width: number; height: number };

const browserWindowInstances: BrowserWindowMock[] = [];
const storeGetMock = vi.fn();
const storeSetMock = vi.fn();
const loadWindowUrlMock = vi.fn(async (_win: unknown) => {});
const revealMainWindowMock = vi.fn();

class BrowserWindowMock {
  listeners = new Map<string, Array<() => void>>();
  webContents = { send: vi.fn() };
  setAlwaysOnTop = vi.fn();
  setSkipTaskbar = vi.fn();
  setBackgroundColor = vi.fn();
  show = vi.fn(() => {
    this.visible = true;
  });
  hide = vi.fn(() => {
    this.visible = false;
  });
  focus = vi.fn();
  isDestroyed = vi.fn(() => false);
  isVisible = vi.fn(() => this.visible);
  getBounds = vi.fn(() => this.bounds);
  getContentBounds = vi.fn(() => this.contentBounds);
  setResizable = vi.fn();
  setMinimumSize = vi.fn();
  setMaximumSize = vi.fn();
  isResizable = vi.fn(() => true);
  setPosition = vi.fn((x: number, y: number) => {
    this.bounds = { ...this.bounds, x, y };
    this.contentBounds = { ...this.contentBounds, x, y };
  });
  setSize = vi.fn((width: number, height: number) => {
    this.bounds = { ...this.bounds, width, height };
    this.contentBounds = { ...this.contentBounds, width, height };
  });
  setContentSize = vi.fn((width: number, height: number) => {
    this.bounds = { ...this.bounds, width, height };
    this.contentBounds = { ...this.contentBounds, width, height };
  });
  setContentBounds = vi.fn((bounds: Bounds) => {
    this.bounds = { ...bounds };
    this.contentBounds = { ...bounds };
  });
  setBounds = vi.fn((bounds: Bounds) => {
    this.bounds = { ...bounds };
    this.contentBounds = { ...bounds };
  });
  on = vi.fn((eventName: string, listener: () => void) => {
    const current = this.listeners.get(eventName) ?? [];
    current.push(listener);
    this.listeners.set(eventName, current);
  });
  visible = false;
  bounds: Bounds;
  contentBounds: Bounds;

  constructor(public options: Record<string, unknown>) {
    this.bounds = {
      x: Number(options.x ?? 0),
      y: Number(options.y ?? 0),
      width: Number(options.width ?? FOCUS_FLOATING_WINDOW_WIDTH),
      height: Number(options.height ?? FOCUS_FLOATING_WINDOW_HEIGHT),
    };
    this.contentBounds = { ...this.bounds };
    browserWindowInstances.push(this);
  }

  emit(eventName: string) {
    this.listeners.get(eventName)?.forEach((listener) => listener());
  }
}

const screenMock = {
  getAllDisplays: vi.fn(() => [
    {
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    },
  ]),
  getPrimaryDisplay: vi.fn(() => ({
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  })),
};

const createManager = () => createFocusFloatingWindowManager({
  BrowserWindowCtor: BrowserWindowMock as never,
  screen: screenMock,
  store: {
    get: storeGetMock,
    set: storeSetMock,
  },
  loadWindowUrl: loadWindowUrlMock,
  revealMainWindow: revealMainWindowMock,
  iconPath: 'C:\\icon.ico',
  preloadPath: 'C:\\preload.mjs',
});

describe('focus floating window manager', () => {
  beforeEach(() => {
    browserWindowInstances.length = 0;
    storeGetMock.mockReset();
    storeSetMock.mockReset();
    loadWindowUrlMock.mockClear();
    revealMainWindowMock.mockClear();
    screenMock.getAllDisplays.mockClear();
    screenMock.getPrimaryDisplay.mockClear();
  });

  it('creates a rounded frameless always-on-top tool window with native Windows edge resize enabled', async () => {
    const manager = createManager();

    await manager.show();

    const win = browserWindowInstances[0];
    expect(win?.options).toEqual(expect.objectContaining({
      width: 260,
      height: 128,
      minWidth: 220,
      maxWidth: 420,
      minHeight: 72,
      maxHeight: 220,
      useContentSize: true,
      frame: false,
      transparent: false,
      backgroundColor: '#FBF9F6',
      resizable: true,
      roundedCorners: true,
      thickFrame: true,
      skipTaskbar: true,
      show: false,
    }));
    expect(win?.options).not.toHaveProperty('parent');
    expect(win?.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating');
    expect(win?.setSkipTaskbar).toHaveBeenCalledWith(true);
    expect(win?.setResizable).not.toHaveBeenCalledWith(false);
    expect(win?.setMinimumSize).not.toHaveBeenCalledWith(260, 128);
    expect(win?.setMaximumSize).not.toHaveBeenCalledWith(260, 128);
    expect(loadWindowUrlMock).toHaveBeenCalledWith(win, { focusFloating: '1' });
    expect(win?.show).toHaveBeenCalled();
  });

  it('ignores stale larger resize events while a programmatic shrink is being applied', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 1400, y: 760, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    manager.updateDisplaySettings({ width: 420, height: 220 });
    storeSetMock.mockClear();
    win.webContents.send.mockClear();

    const settings = manager.updateDisplaySettings({ width: 220, height: 72 });
    win.bounds = { x: 1400, y: 760, width: 420, height: 220 };
    win.emit('resize');

    expect(manager.getDisplaySettings()).toEqual(settings);
    expect(settings).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 220,
      height: 72,
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, settings);
    expect(storeSetMock).not.toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 420,
      height: 220,
    });
    expect(win.webContents.send).not.toHaveBeenCalledWith('focus-floating:display-settings', {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 420,
      height: 220,
    });
  });

  it('reapplies a programmatic shrink when the real window still reports previous larger bounds', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 1400, y: 760, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    manager.updateDisplaySettings({ width: 420, height: 220 });
    win.bounds = { x: 1400, y: 760, width: 420, height: 220 };
    win.contentBounds = { x: 1400, y: 760, width: 420, height: 220 };
    storeSetMock.mockClear();
    win.setBounds.mockClear();
    win.setContentBounds.mockClear();
    win.setSize.mockClear();
    win.setPosition.mockClear();
    win.webContents.send.mockClear();

    win.setContentBounds
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {});
    const settings = manager.updateDisplaySettings({ width: 220, height: 72 });
    win.bounds = { x: 1400, y: 760, width: 420, height: 220 };
    win.contentBounds = { x: 1400, y: 760, width: 420, height: 220 };
    win.emit('resize');

    expect(settings).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 220,
      height: 72,
    });
    expect(win.setContentBounds).toHaveBeenCalledWith({
      x: 1400,
      y: 760,
      width: 220,
      height: 72,
    });
    expect(win.setContentSize).not.toHaveBeenCalled();
    expect(manager.getDisplaySettings()).toEqual(settings);
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, settings);
    expect(storeSetMock).not.toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 420,
      height: 220,
    });
    expect(win.webContents.send).not.toHaveBeenCalledWith('focus-floating:display-settings', {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 420,
      height: 220,
    });
  });

  it('returns a debug snapshot with current display settings and window bounds', async () => {
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    manager.updateDisplaySettings({ width: 300, height: 160 });

    expect(manager.getDebugSnapshot()).toEqual({
      displaySettings: {
        layoutPreset: 'standard',
        showTargetName: true,
        width: 300,
        height: 160,
      },
      windowBounds: {
        x: win.bounds.x,
        y: win.bounds.y,
        width: 300,
        height: 160,
      },
      contentBounds: {
        x: win.contentBounds.x,
        y: win.contentBounds.y,
        width: 300,
        height: 160,
      },
      visible: true,
      destroyed: false,
      pendingProgrammaticResize: expect.any(Object),
      url: null,
    });
  });

  it('reads default device-local display settings without adding them to synced settings', () => {
    const manager = createManager();

    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
    expect(storeSetMock).not.toHaveBeenCalledWith(
      FOCUS_FLOATING_WINDOW_DISPLAY_KEY,
      expect.anything(),
    );
  });

  it('creates the compact preset with fixed 220 by 96 bounds', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_DISPLAY_KEY
        ? { layoutPreset: 'compact', showTargetName: false }
        : undefined
    ));
    const manager = createManager();

    await manager.show();

    const win = browserWindowInstances[0];
    expect(win?.options).toEqual(expect.objectContaining({
      width: 220,
      height: 96,
      minWidth: 220,
      maxWidth: 420,
      minHeight: 72,
      maxHeight: 220,
    }));
    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'compact',
      showTargetName: false,
      width: 220,
      height: 96,
    });
  });

  it('reapplies saved display size after creating a window when the real content bounds drift larger', async () => {
    storeGetMock.mockImplementation((key: string) => {
      if (key === FOCUS_FLOATING_WINDOW_DISPLAY_KEY) {
        return { layoutPreset: 'bar', showTargetName: true, width: 220, height: 72 };
      }
      if (key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY) {
        return { x: 1400, y: 760, width: 220, height: 72 };
      }
      return undefined;
    });
    loadWindowUrlMock.mockImplementationOnce(async (win) => {
      const floating = win as unknown as BrowserWindowMock;
      floating.bounds = { x: 1400, y: 760, width: 334, height: 113 };
      floating.contentBounds = { x: 1400, y: 760, width: 333, height: 112 };
    });
    const manager = createManager();

    await manager.show();

    const win = browserWindowInstances[0]!;
    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 220,
      height: 72,
    });
    expect(win.setContentBounds).toHaveBeenCalledWith({
      x: 1400,
      y: 760,
      width: 220,
      height: 72,
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 1400,
      y: 760,
      width: 220,
      height: 72,
    });
    expect(manager.getDebugSnapshot().contentBounds).toEqual({
      x: 1400,
      y: 760,
      width: 220,
      height: 72,
    });
  });

  it('resizes and reclamps an existing window when the layout preset changes', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 1660, y: 912, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    const settings = manager.updateDisplaySettings({ layoutPreset: 'bar' });

    expect(settings).toEqual({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 320,
      height: 72,
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, settings);
    expect(win.setContentBounds).toHaveBeenCalledWith({
      x: 1600,
      y: 912,
      width: 320,
      height: 72,
    });
    expect(win.setSize).not.toHaveBeenCalled();
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 1600,
      y: 912,
      width: 320,
      height: 72,
    });
  });

  it('resizes and reclamps an existing window when custom dimensions change', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 1740, y: 900, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    const settings = manager.updateDisplaySettings({ width: 220, height: 160 });

    expect(settings).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 220,
      height: 160,
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, settings);
    expect(win.setContentBounds).toHaveBeenCalledWith({
      x: 1660,
      y: 880,
      width: 220,
      height: 160,
    });
    expect(win.setSize).not.toHaveBeenCalled();
    expect(win.setMinimumSize).not.toHaveBeenCalledWith(220, 160);
    expect(win.setMaximumSize).not.toHaveBeenCalledWith(220, 160);
    expect(win.setResizable).not.toHaveBeenCalledWith(false);
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 1660,
      y: 880,
      width: 220,
      height: 160,
    });
  });

  it('shrinks an existing window from large custom dimensions back to the minimum size', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 1400, y: 760, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    manager.updateDisplaySettings({ width: 420, height: 220 });
    const settings = manager.updateDisplaySettings({ width: 220, height: 72 });

    expect(settings).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 220,
      height: 72,
    });
    expect(win.setContentBounds).toHaveBeenLastCalledWith({
      x: 1400,
      y: 760,
      width: 220,
      height: 72,
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, settings);
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 1400,
      y: 760,
      width: 220,
      height: 72,
    });
  });

  it('does not persist or broadcast every native resize tick', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 120, y: 140, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    storeSetMock.mockClear();
    win.webContents.send.mockClear();
    win.bounds = { x: 120, y: 140, width: 300, height: 160 };
    win.contentBounds = { x: 120, y: 140, width: 300, height: 160 };
    win.emit('resize');

    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
    expect(win.setBounds).not.toHaveBeenCalled();
    expect(storeSetMock).not.toHaveBeenCalledWith(
      FOCUS_FLOATING_WINDOW_DISPLAY_KEY,
      expect.anything(),
    );
    expect(storeSetMock).not.toHaveBeenCalledWith(
      FOCUS_FLOATING_WINDOW_BOUNDS_KEY,
      expect.anything(),
    );
    expect(win.webContents.send).not.toHaveBeenCalledWith(
      'focus-floating:display-settings',
      expect.anything(),
    );
    manager.dispose();
  });

  it('persists and broadcasts only the final native resized bounds', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 120, y: 140, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    storeSetMock.mockClear();
    win.webContents.send.mockClear();
    win.bounds = { x: 120, y: 140, width: 340, height: 150 };
    win.contentBounds = { x: 120, y: 140, width: 340, height: 150 };
    win.emit('resize');
    win.bounds = { x: 120, y: 140, width: 380, height: 190 };
    win.contentBounds = { x: 120, y: 140, width: 380, height: 190 };
    win.emit('resized');

    const settings = manager.getDisplaySettings();
    expect(settings).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 380,
      height: 190,
    });
    expect(win.setBounds).not.toHaveBeenCalled();
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, settings);
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 120,
      y: 140,
      width: 380,
      height: 190,
    });
    expect(win.webContents.send).toHaveBeenCalledWith('focus-floating:display-settings', settings);
  });

  it('clamps a too-small native window resize and persists the minimum size', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 100, y: 100, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    win.bounds = { x: 140, y: 156, width: 180, height: 40 };
    win.contentBounds = { x: 140, y: 156, width: 180, height: 40 };
    win.emit('resized');

    const settings = manager.getDisplaySettings();
    expect(settings).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 220,
      height: 72,
    });
    expect(win.setContentBounds).toHaveBeenCalledWith({
      x: 140,
      y: 156,
      width: 220,
      height: 72,
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 140,
      y: 156,
      width: 220,
      height: 72,
    });
  });

  it('moves by screen delta and persists bounds without changing display settings', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 100, y: 100, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    storeSetMock.mockClear();
    win.webContents.send.mockClear();

    manager.moveByDelta({ deltaX: 30, deltaY: 26 });

    expect(win.setBounds).not.toHaveBeenCalled();
    expect(win.setPosition).toHaveBeenCalledWith(130, 126);
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 130,
      y: 126,
      width: 260,
      height: 128,
    });
    expect(storeSetMock).not.toHaveBeenCalledWith(
      FOCUS_FLOATING_WINDOW_DISPLAY_KEY,
      expect.anything(),
    );
    expect(win.webContents.send).not.toHaveBeenCalledWith(
      'focus-floating:display-settings',
      expect.anything(),
    );
    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
  });

  it('resizes by renderer edge delta and persists display settings through the shared bounds path', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 100, y: 100, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    storeSetMock.mockClear();
    win.webContents.send.mockClear();

    const resized = manager.resizeByDelta({ edge: 'se', deltaX: 60, deltaY: 52 });

    expect(resized).toBe(true);
    expect(win.setContentBounds).toHaveBeenCalledWith({
      x: 100,
      y: 100,
      width: 320,
      height: 180,
    });
    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 320,
      height: 180,
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 100,
      y: 100,
      width: 320,
      height: 180,
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 320,
      height: 180,
    });
    expect(win.webContents.send).toHaveBeenCalledWith('focus-floating:display-settings', {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 320,
      height: 180,
    });
  });

  it('resizes from north west while keeping the opposite corner fixed and clamps to the minimum size', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 100, y: 100, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    storeSetMock.mockClear();

    const resized = manager.resizeByDelta({ edge: 'nw', deltaX: 120, deltaY: 90 });

    expect(resized).toBe(true);
    expect(win.setContentBounds).toHaveBeenCalledWith({
      x: 140,
      y: 156,
      width: 220,
      height: 72,
    });
    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 220,
      height: 72,
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 140,
      y: 156,
      width: 220,
      height: 72,
    });
  });

  it('ignores invalid renderer resize edges', async () => {
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    storeSetMock.mockClear();

    const resized = manager.resizeByDelta({ edge: 'bad', deltaX: 60, deltaY: 52 } as never);

    expect(resized).toBe(false);
    expect(win.setBounds).not.toHaveBeenCalled();
    expect(storeSetMock).not.toHaveBeenCalled();
  });

  it('keeps the configured display size while moving if Electron reports rounded bounds', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 100, y: 100, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    win.bounds = { x: 100, y: 100, width: 266, height: 135 };
    win.contentBounds = { x: 100, y: 100, width: 260, height: 128 };
    storeSetMock.mockClear();

    manager.moveByDelta({ deltaX: 36, deltaY: 34 });

    expect(win.setPosition).toHaveBeenCalledWith(136, 134);
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 136,
      y: 134,
      width: 260,
      height: 128,
    });
    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
  });

  it('clamps custom move deltas to the current display work area', async () => {
    storeGetMock.mockImplementation((key: string) => (
      key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY
        ? { x: 40, y: 40, width: 260, height: 128 }
        : undefined
    ));
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    storeSetMock.mockClear();

    manager.moveByDelta({ deltaX: -200, deltaY: 1200 });

    expect(win.setPosition).toHaveBeenCalledWith(0, 912);
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 0,
      y: 912,
      width: 260,
      height: 128,
    });
  });

  it('persists native edge-resized dimensions to device-local display settings and broadcasts them', async () => {
    const manager = createManager();
    await manager.show();
    const win = browserWindowInstances[0]!;
    storeSetMock.mockClear();
    win.webContents.send.mockClear();

    win.bounds = { x: 120, y: 140, width: 360, height: 180 };
    win.contentBounds = { x: 120, y: 140, width: 360, height: 180 };
    win.emit('resize');
    win.emit('resized');

    const settings = {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 360,
      height: 180,
    };
    expect(manager.getDisplaySettings()).toEqual(settings);
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, settings);
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 120,
      y: 140,
      width: 360,
      height: 180,
    });
    expect(win.webContents.send).toHaveBeenCalledWith('focus-floating:display-settings', settings);
  });

  it('clamps out-of-range native edge-resized dimensions before persisting display settings', async () => {
    const manager = createManager();
    await manager.show();
    const win = browserWindowInstances[0]!;
    storeSetMock.mockClear();

    win.bounds = { x: 120, y: 140, width: 999, height: 20 };
    win.contentBounds = { x: 120, y: 140, width: 999, height: 20 };
    win.emit('resize');
    win.emit('resized');

    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 420,
      height: 72,
    });
    expect(win.setContentBounds).toHaveBeenCalledWith({
      x: 120,
      y: 140,
      width: 420,
      height: 72,
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 420,
      height: 72,
    });
  });

  it('uses content bounds as the display size source when the outer window has frame rounding drift', async () => {
    const manager = createManager();
    await manager.show();
    const win = browserWindowInstances[0]!;
    manager.updateDisplaySettings({ width: 420, height: 220 });
    storeSetMock.mockClear();
    win.webContents.send.mockClear();

    win.bounds = { x: 120, y: 140, width: 421, height: 221 };
    win.contentBounds = { x: 120, y: 140, width: 420, height: 220 };
    win.emit('resized');

    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 420,
      height: 220,
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 120,
      y: 140,
      width: 420,
      height: 220,
    });
    expect(storeSetMock).not.toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 421,
      height: 220,
    });
    expect(storeSetMock).not.toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 420,
      height: 221,
    });
    expect(win.webContents.send).not.toHaveBeenCalledWith('focus-floating:display-settings', {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 421,
      height: 221,
    });
  });

  it('applies programmatic dimensions through the content bounds API to avoid content-area drift', async () => {
    const manager = createManager();
    await manager.show();
    const win = browserWindowInstances[0]!;
    win.setBounds.mockClear();
    win.setContentBounds.mockClear();
    win.setContentSize.mockClear();
    win.setPosition.mockClear();

    manager.updateDisplaySettings({ width: 420, height: 220 });

    expect(win.setContentBounds).toHaveBeenCalledWith({
      x: win.bounds.x,
      y: win.bounds.y,
      width: 420,
      height: 220,
    });
    expect(win.setContentBounds.mock.invocationCallOrder[0]).toBeLessThan(
      win.setBounds.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(win.setContentSize).not.toHaveBeenCalled();
  });

  it('calibrates programmatic content bounds when Electron reports a one-pixel content drift', async () => {
    const manager = createManager();
    await manager.show();
    const win = browserWindowInstances[0]!;
    win.setContentBounds.mockClear();
    win.setContentBounds.mockImplementation((bounds: Bounds) => {
      win.bounds = {
        ...bounds,
        width: bounds.width + 2,
        height: bounds.height + 2,
      };
      win.contentBounds = {
        ...bounds,
        width: bounds.width + 1,
        height: bounds.height + 1,
      };
    });

    manager.updateDisplaySettings({ width: 320, height: 180 });

    expect(win.setContentBounds).toHaveBeenNthCalledWith(1, {
      x: win.bounds.x,
      y: win.bounds.y,
      width: 320,
      height: 180,
    });
    expect(win.setContentBounds).toHaveBeenNthCalledWith(2, {
      x: win.bounds.x,
      y: win.bounds.y,
      width: 319,
      height: 179,
    });
  });

  it('temporarily relaxes size limits when calibrating minimum content bounds drift', async () => {
    const manager = createManager();
    await manager.show();
    const win = browserWindowInstances[0]!;
    let minWidth = 220;
    let minHeight = 72;
    win.setMinimumSize.mockImplementation((width: number, height: number) => {
      minWidth = width;
      minHeight = height;
    });
    win.setContentBounds.mockImplementation((bounds: Bounds) => {
      if (bounds.width < minWidth || bounds.height < minHeight) {
        win.bounds = {
          ...bounds,
          width: 222,
          height: 74,
        };
        win.contentBounds = {
          ...bounds,
          width: 221,
          height: 73,
        };
        return;
      }

      if (bounds.width === 220 && bounds.height === 72) {
        win.bounds = {
          ...bounds,
          width: 222,
          height: 74,
        };
        win.contentBounds = {
          ...bounds,
          width: 221,
          height: 73,
        };
        return;
      }

      win.bounds = {
        ...bounds,
        width: bounds.width + 1,
        height: bounds.height + 1,
      };
      win.contentBounds = {
        ...bounds,
        width: bounds.width + 1,
        height: bounds.height + 1,
      };
    });
    win.setContentBounds.mockClear();
    win.setMinimumSize.mockClear();
    win.setMaximumSize.mockClear();

    manager.updateDisplaySettings({ width: 220, height: 72 });

    expect(win.setMinimumSize).toHaveBeenNthCalledWith(1, 1, 1);
    expect(win.setContentBounds).toHaveBeenNthCalledWith(1, {
      x: win.bounds.x,
      y: win.bounds.y,
      width: 220,
      height: 72,
    });
    expect(win.setContentBounds).toHaveBeenNthCalledWith(2, {
      x: win.bounds.x,
      y: win.bounds.y,
      width: 219,
      height: 71,
    });
    expect(win.setMinimumSize).toHaveBeenLastCalledWith(220, 72);
    expect(win.setMaximumSize).toHaveBeenLastCalledWith(420, 220);
  });

  it('restores saved bounds when they are inside the current display work area', async () => {
    storeGetMock.mockReturnValue({ x: 120, y: 180, width: 260, height: 128 });
    const manager = createManager();

    await manager.show();

    expect(browserWindowInstances[0]?.options).toEqual(expect.objectContaining({
      x: 120,
      y: 180,
    }));
  });

  it('falls back to the primary display when saved bounds are outside all displays', async () => {
    storeGetMock.mockReturnValue({ x: 4000, y: 3000, width: 260, height: 128 });
    const manager = createManager();

    await manager.show();

    expect(browserWindowInstances[0]?.options).toEqual(expect.objectContaining({
      x: 1636,
      y: 888,
    }));
  });

  it('persists moved bounds to the device-local store', async () => {
    const manager = createManager();
    await manager.show();
    const win = browserWindowInstances[0]!;

    win.bounds = { x: 220, y: 240, width: 260, height: 128 };
    win.emit('moved');

    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 220,
      y: 240,
      width: 260,
      height: 128,
    });
  });

  it('hides during main fullscreen and restores only when the user opened it in this run', async () => {
    const manager = createManager();

    await manager.show();
    const win = browserWindowInstances[0]!;
    manager.setMainFullscreen(true);
    expect(win.hide).toHaveBeenCalled();

    manager.setMainFullscreen(false);
    expect(win.show).toHaveBeenCalledTimes(2);

    manager.hide();
    manager.setMainFullscreen(true);
    manager.setMainFullscreen(false);

    expect(win.show).toHaveBeenCalledTimes(2);
  });

  it('reveals the main window through the injected callback', () => {
    const manager = createManager();

    manager.revealMainWindow();

    expect(revealMainWindowMock).toHaveBeenCalledTimes(1);
  });

  it('does not throw when closed event fires after BrowserWindow native object is destroyed', async () => {
    const manager = createManager();
    await manager.show();
    const win = browserWindowInstances[0]!;

    win.isDestroyed = vi.fn(() => true);
    Object.defineProperty(win, 'webContents', {
      configurable: true,
      get: () => {
        throw new TypeError('Object has been destroyed');
      },
    });

    expect(() => win.emit('closed')).not.toThrow();
    expect(manager.getWindow()).toBeNull();
  });

  it('reloads cached display settings from store when window is closed so subsequent updates do not clobber restored prefs (STOR-8)', () => {
    let storedDisplay: unknown = {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    };
    storeGetMock.mockImplementation((key: string) =>
      key === FOCUS_FLOATING_WINDOW_DISPLAY_KEY ? storedDisplay : undefined,
    );
    const onDisplaySettingsChanged = vi.fn();
    const manager = createFocusFloatingWindowManager({
      BrowserWindowCtor: BrowserWindowMock as never,
      screen: screenMock,
      store: {
        get: storeGetMock,
        set: (key: string, value: unknown) => {
          storeSetMock(key, value);
          if (key === FOCUS_FLOATING_WINDOW_DISPLAY_KEY) {
            storedDisplay = value;
          }
        },
      },
      loadWindowUrl: loadWindowUrlMock,
      revealMainWindow: revealMainWindowMock,
      onDisplaySettingsChanged,
      iconPath: 'C:\\icon.ico',
      preloadPath: 'C:\\preload.mjs',
    });

    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });

    // Simulate backup restore overwriting store directly via writeSafeStorePrefs
    storedDisplay = {
      layoutPreset: 'bar',
      showTargetName: false,
      width: 320,
      height: 72,
    };
    const reloaded = manager.reloadDisplaySettingsFromStore();
    expect(reloaded).toEqual({
      layoutPreset: 'bar',
      showTargetName: false,
      width: 320,
      height: 72,
    });
    expect(manager.getDisplaySettings()).toEqual(reloaded);
    expect(onDisplaySettingsChanged).toHaveBeenCalledWith(reloaded);

    // Subsequent partial toggle must build on restored settings instead of pre-restore cache
    const afterToggle = manager.updateDisplaySettings({ showTargetName: true });
    expect(afterToggle).toEqual({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 320,
      height: 72,
    });
    expect(storedDisplay).toEqual(afterToggle);
  });

  it('reloads display settings from store, resizes open floating window, and broadcasts updated settings (STOR-8)', async () => {
    let storedDisplay: unknown = {
      layoutPreset: 'standard',
      showTargetName: true,
      width: 380,
      height: 190,
    };
    storeGetMock.mockImplementation((key: string) => {
      if (key === FOCUS_FLOATING_WINDOW_DISPLAY_KEY) return storedDisplay;
      if (key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY) {
        return { x: 200, y: 200, width: 380, height: 190 };
      }
      return undefined;
    });

    const manager = createManager();
    await manager.show();
    const win = browserWindowInstances[0]!;
    win.setContentBounds.mockClear();
    win.webContents.send.mockClear();

    storedDisplay = {
      layoutPreset: 'compact',
      showTargetName: false,
      width: 220,
      height: 96,
    };
    const reloaded = manager.reloadDisplaySettingsFromStore();

    expect(reloaded).toEqual({
      layoutPreset: 'compact',
      showTargetName: false,
      width: 220,
      height: 96,
    });
    expect(win.setContentBounds).toHaveBeenCalledWith(expect.objectContaining({
      width: 220,
      height: 96,
    }));
    expect(win.webContents.send).toHaveBeenCalledWith('focus-floating:display-settings', reloaded);
    manager.dispose();
  });

  it('CALFOC-8: ignores show/toggle while main window is fullscreen without spawning a hidden window or delayed pop-up on exit', async () => {
    const manager = createManager();

    manager.setMainFullscreen(true);
    const shown = await manager.show();
    const toggled = await manager.toggle();

    expect(shown).toBeNull();
    expect(toggled).toBe(false);
    expect(browserWindowInstances).toHaveLength(0);

    manager.setMainFullscreen(false);
    expect(browserWindowInstances).toHaveLength(0);
    expect(manager.isVisible()).toBe(false);

    // Pre-fullscreen opened window still hides during fullscreen and restores on exit
    await manager.show();
    const win = browserWindowInstances[0]!;
    expect(win.show).toHaveBeenCalledTimes(1);
    manager.setMainFullscreen(true);
    expect(win.hide).toHaveBeenCalledTimes(1);
    manager.setMainFullscreen(false);
    expect(win.show).toHaveBeenCalledTimes(2);
    manager.dispose();
  });

  it('T08-04: matches the display with largest intersection area when window straddles displays or center is in dead-zone', async () => {
    const displayListeners = new Map<string, Array<() => void>>();
    const multiScreenMock = {
      getAllDisplays: vi.fn(() => [
        {
          id: 1,
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
          workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        },
        {
          id: 2,
          bounds: { x: 1920, y: 360, width: 1280, height: 720 },
          workArea: { x: 1920, y: 360, width: 1280, height: 680 },
        },
      ]),
      getPrimaryDisplay: vi.fn(() => ({
        id: 1,
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      })),
      on: vi.fn((ev: string, cb: () => void) => {
        const list = displayListeners.get(ev) ?? [];
        list.push(cb);
        displayListeners.set(ev, list);
      }),
      off: vi.fn(),
    };

    // Window positioned on secondary display (x=1960, y=420) but extending past right edge or straddling dead-zone (x=1850, y=100 -> center 1980,164 is in dead-zone above display 2!)
    storeGetMock.mockImplementation((key: string) => {
      if (key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY) {
        return { x: 1850, y: 100, width: 260, height: 128 };
      }
      return undefined;
    });

    const manager = createFocusFloatingWindowManager({
      BrowserWindowCtor: BrowserWindowMock as never,
      screen: multiScreenMock,
      store: { get: storeGetMock, set: storeSetMock },
      loadWindowUrl: loadWindowUrlMock,
      revealMainWindow: revealMainWindowMock,
      iconPath: 'C:\\icon.ico',
      preloadPath: 'C:\\preload.mjs',
    });

    await manager.show();
    // Overlaps display 1 (70x128) while center is outside both displays -> clamps into display 1 right edge (1660, 100), NOT bottom-right fallback (1636, 888)
    expect(browserWindowInstances[0]?.options).toEqual(expect.objectContaining({
      x: 1660,
      y: 100,
    }));

    // Straddling displays 1 & 2 with majority on display 2 (center 2050, 500) -> stays on display 2
    const win = browserWindowInstances[0]!;
    win.bounds = { x: 1900, y: 500, width: 260, height: 128 };
    win.contentBounds = { x: 1900, y: 500, width: 260, height: 128 };
    storeSetMock.mockClear();
    win.emit('resized');
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 1920,
      y: 500,
      width: 260,
      height: 128,
    });
    manager.dispose();
  });

  it('T08-04: ignores 1px Windows DPI rounding drift on reconstrain/resized and never overwrites configured display size or falls back to setBounds', async () => {
    const displayListeners = new Map<string, Array<() => void>>();
    const screenWithEvents = {
      ...screenMock,
      on: vi.fn((ev: string, cb: () => void) => {
        const list = displayListeners.get(ev) ?? [];
        list.push(cb);
        displayListeners.set(ev, list);
      }),
      off: vi.fn(),
    };

    storeGetMock.mockImplementation((key: string) => {
      if (key === FOCUS_FLOATING_WINDOW_DISPLAY_KEY) {
        return { layoutPreset: 'bar', showTargetName: true, width: 320, height: 72 };
      }
      if (key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY) {
        return { x: 1400, y: 760, width: 320, height: 72 };
      }
      return undefined;
    });

    const manager = createFocusFloatingWindowManager({
      BrowserWindowCtor: BrowserWindowMock as never,
      screen: screenWithEvents,
      store: { get: storeGetMock, set: storeSetMock },
      loadWindowUrl: loadWindowUrlMock,
      revealMainWindow: revealMainWindowMock,
      iconPath: 'C:\\icon.ico',
      preloadPath: 'C:\\preload.mjs',
    });

    await manager.show();
    const win = browserWindowInstances[0]!;
    win.setBounds.mockClear();
    win.setContentBounds.mockClear();
    storeSetMock.mockClear();
    win.webContents.send.mockClear();

    // Simulate display-metrics-changed triggering reconstrainWindow followed by 1px DPI rounding native resized event
    displayListeners.get('display-metrics-changed')?.forEach((cb) => cb());
    win.bounds = { x: 1400, y: 760, width: 319, height: 73 };
    win.contentBounds = { x: 1400, y: 760, width: 319, height: 73 };
    win.emit('resized');

    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 320,
      height: 72,
    });
    expect(storeSetMock).not.toHaveBeenCalledWith(
      FOCUS_FLOATING_WINDOW_DISPLAY_KEY,
      expect.anything(),
    );
    expect(win.webContents.send).not.toHaveBeenCalledWith(
      'focus-floating:display-settings',
      expect.anything(),
    );
    expect(win.setBounds).not.toHaveBeenCalled();
    manager.dispose();
  });

  it('T08-06: 并发调用 show() 与 toggle() 时通过队列串行执行，避免双创建窗口或死锁', async () => {
    let resolveLoad!: () => void;
    loadWindowUrlMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    const manager = createFocusFloatingWindowManager({
      BrowserWindowCtor: BrowserWindowMock as never,
      screen: screenMock,
      store: { get: storeGetMock, set: storeSetMock },
      loadWindowUrl: loadWindowUrlMock,
      revealMainWindow: revealMainWindowMock,
      iconPath: 'C:\\icon.ico',
      preloadPath: 'C:\\preload.mjs',
    });

    const pShow = manager.show();
    const pToggle = manager.toggle();
    await vi.waitFor(() => {
      expect(browserWindowInstances).toHaveLength(1);
    });

    resolveLoad();
    await Promise.all([pShow, pToggle]);

    // show() opened the window first, then queued toggle() hid it cleanly without creating a second window
    expect(browserWindowInstances).toHaveLength(1);
    expect(browserWindowInstances[0]!.isVisible()).toBe(false);
    manager.dispose();
  });

  it('T01-08: passes dark #161513 backgroundColor from getBackgroundColor on create and updates on re-show', async () => {
    let dark = true;
    const manager = createFocusFloatingWindowManager({
      BrowserWindowCtor: BrowserWindowMock as never,
      screen: screenMock,
      store: { get: storeGetMock, set: storeSetMock },
      loadWindowUrl: loadWindowUrlMock,
      revealMainWindow: revealMainWindowMock,
      getBackgroundColor: () => (dark ? '#161513' : FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR),
      iconPath: 'C:\\icon.ico',
      preloadPath: 'C:\\preload.mjs',
    });

    await manager.show();
    const win = browserWindowInstances[0]!;
    expect(win.options).toEqual(expect.objectContaining({
      backgroundColor: '#161513',
    }));

    manager.hide();
    dark = false;
    await manager.show();
    expect(win.setBackgroundColor).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR);
    manager.dispose();
  });

  it('cancels pending native resize debounce timer when updateDisplaySettings applies a programmatic preset', async () => {
    vi.useFakeTimers();
    try {
      const manager = createManager();
      await manager.show();
      const win = browserWindowInstances[0]!;
      storeSetMock.mockClear();

      // 原生拖拽触发 resize 防抖定时器（180ms）
      win.bounds = { x: 1400, y: 760, width: 350, height: 150 };
      win.contentBounds = { x: 1400, y: 760, width: 350, height: 150 };
      win.emit('resize');

      // 180ms 内程序化切换为 bar 预设 -> 必须取消挂起的原生防抖定时器
      manager.updateDisplaySettings({ layoutPreset: 'bar', width: 320, height: 72 });
      const boundsSetCallsAfterPreset = storeSetMock.mock.calls.filter(
        ([key]) => key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY,
      ).length;

      // 推进 300ms：若防抖定时器未被取消会二次触发 persistResizedWindowState 写入 bounds
      vi.advanceTimersByTime(300);
      const boundsSetCallsAfterWait = storeSetMock.mock.calls.filter(
        ([key]) => key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY,
      ).length;
      expect(boundsSetCallsAfterWait).toBe(boundsSetCallsAfterPreset);
      expect(manager.getDisplaySettings()).toEqual({
        layoutPreset: 'bar',
        showTargetName: true,
        width: 320,
        height: 72,
      });
      manager.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('guards configured display size against large Windows DPI scale jumps on display-metrics-changed and unregisters cached webContents on dispose after destruction', async () => {
    const displayListeners = new Map<string, Array<() => void>>();
    const screenWithEvents = {
      ...screenMock,
      on: vi.fn((ev: string, cb: () => void) => {
        const list = displayListeners.get(ev) ?? [];
        list.push(cb);
        displayListeners.set(ev, list);
      }),
      off: vi.fn(),
    };

    storeGetMock.mockImplementation((key: string) => {
      if (key === FOCUS_FLOATING_WINDOW_DISPLAY_KEY) {
        return { layoutPreset: 'bar', showTargetName: true, width: 320, height: 72 };
      }
      if (key === FOCUS_FLOATING_WINDOW_BOUNDS_KEY) {
        return { x: 1400, y: 760, width: 320, height: 72 };
      }
      return undefined;
    });

    const manager = createFocusFloatingWindowManager({
      BrowserWindowCtor: BrowserWindowMock as never,
      screen: screenWithEvents,
      store: { get: storeGetMock, set: storeSetMock },
      loadWindowUrl: loadWindowUrlMock,
      revealMainWindow: revealMainWindowMock,
      iconPath: 'C:\\icon.ico',
      preloadPath: 'C:\\preload.mjs',
    });

    await manager.show();
    const win = browserWindowInstances[0]!;
    storeSetMock.mockClear();
    win.setContentBounds.mockClear();

    // 模拟 Windows DPI 缩放从 100% 切到 150%：display-metrics-changed 后 OS 派发大幅缩放后的 resized 事件
    displayListeners.get('display-metrics-changed')?.forEach((cb) => cb());
    win.bounds = { x: 1400, y: 760, width: 420, height: 108 };
    win.contentBounds = { x: 1400, y: 760, width: 420, height: 108 };
    win.emit('resized');

    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 320,
      height: 72,
    });
    expect(storeSetMock).not.toHaveBeenCalledWith(
      FOCUS_FLOATING_WINDOW_DISPLAY_KEY,
      expect.anything(),
    );
    expect(win.setContentBounds).toHaveBeenLastCalledWith(expect.objectContaining({
      width: 320,
      height: 72,
    }));

    // 模拟窗口已销毁且访问 webContents 抛错时，dispose 必须安全清理且不抛错
    win.isDestroyed = vi.fn(() => true);
    Object.defineProperty(win, 'webContents', {
      configurable: true,
      get: () => {
        throw new TypeError('Object has been destroyed');
      },
    });
    expect(() => manager.dispose()).not.toThrow();
  });
});
