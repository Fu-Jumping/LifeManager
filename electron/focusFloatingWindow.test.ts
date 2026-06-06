// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFocusFloatingWindowManager,
  FOCUS_FLOATING_WINDOW_BOUNDS_KEY,
  FOCUS_FLOATING_WINDOW_DISPLAY_KEY,
  FOCUS_FLOATING_WINDOW_HEIGHT,
  FOCUS_FLOATING_WINDOW_WIDTH,
} from './focusFloatingWindow';

type Bounds = { x: number; y: number; width: number; height: number };

const browserWindowInstances: BrowserWindowMock[] = [];
const storeGetMock = vi.fn();
const storeSetMock = vi.fn();
const loadWindowUrlMock = vi.fn(async () => {});
const revealMainWindowMock = vi.fn();

class BrowserWindowMock {
  listeners = new Map<string, Array<() => void>>();
  webContents = { send: vi.fn() };
  setAlwaysOnTop = vi.fn();
  setSkipTaskbar = vi.fn();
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
  setPosition = vi.fn((x: number, y: number) => {
    this.bounds = { ...this.bounds, x, y };
  });
  setSize = vi.fn((width: number, height: number) => {
    this.bounds = { ...this.bounds, width, height };
  });
  on = vi.fn((eventName: string, listener: () => void) => {
    const current = this.listeners.get(eventName) ?? [];
    current.push(listener);
    this.listeners.set(eventName, current);
  });
  visible = false;
  bounds: Bounds;

  constructor(public options: Record<string, unknown>) {
    this.bounds = {
      x: Number(options.x ?? 0),
      y: Number(options.y ?? 0),
      width: Number(options.width ?? FOCUS_FLOATING_WINDOW_WIDTH),
      height: Number(options.height ?? FOCUS_FLOATING_WINDOW_HEIGHT),
    };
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

  it('creates a fixed always-on-top tool window outside taskbar and alt-tab surfaces', async () => {
    const manager = createManager();

    await manager.show();

    const win = browserWindowInstances[0];
    expect(win?.options).toEqual(expect.objectContaining({
      width: 260,
      height: 128,
      minWidth: 260,
      maxWidth: 260,
      minHeight: 128,
      maxHeight: 128,
      frame: false,
      resizable: false,
      skipTaskbar: true,
      show: false,
    }));
    expect(win?.options).not.toHaveProperty('parent');
    expect(win?.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating');
    expect(win?.setSkipTaskbar).toHaveBeenCalledWith(true);
    expect(loadWindowUrlMock).toHaveBeenCalledWith(win, { focusFloating: '1' });
    expect(win?.show).toHaveBeenCalled();
  });

  it('reads default device-local display settings without adding them to synced settings', () => {
    const manager = createManager();

    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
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
      maxWidth: 220,
      minHeight: 96,
      maxHeight: 96,
    }));
    expect(manager.getDisplaySettings()).toEqual({
      layoutPreset: 'compact',
      showTargetName: false,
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
    });
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_DISPLAY_KEY, settings);
    expect(win.setSize).toHaveBeenCalledWith(320, 72);
    expect(win.setPosition).toHaveBeenCalledWith(1600, 912);
    expect(storeSetMock).toHaveBeenCalledWith(FOCUS_FLOATING_WINDOW_BOUNDS_KEY, {
      x: 1600,
      y: 912,
      width: 320,
      height: 72,
    });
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
});
