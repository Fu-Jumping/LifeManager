// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  computeConstrainedMainWindowBounds,
  computeConstrainedMainWindowMinSize,
  isMainWindowHeaderVisibleOnAnyDisplay,
  reconcileMainWindowDisplayBounds,
} from './mainWindowBounds';

const primaryDisplay = {
  id: 1,
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
};

const secondaryDisplay = {
  id: 2,
  workArea: { x: 1920, y: 0, width: 1280, height: 984 },
  bounds: { x: 1920, y: 0, width: 1280, height: 1024 },
};

describe('mainWindowBounds (AUD-095)', () => {
  it('rejects 1px bottom-corner overlap and off-screen titlebars in isMainWindowHeaderVisibleOnAnyDisplay', () => {
    const displays = [primaryDisplay];

    // Normal visible window
    expect(
      isMainWindowHeaderVisibleOnAnyDisplay({ x: 100, y: 100, width: 1200, height: 800 }, displays),
    ).toBe(true);

    // 1px corner overlap on the right edge (horizontalOverlap = 1 < 160)
    expect(
      isMainWindowHeaderVisibleOnAnyDisplay({ x: 1919, y: 100, width: 1200, height: 800 }, displays),
    ).toBe(false);

    // Titlebar pushed above top of workArea (y = -30 < area.y)
    expect(
      isMainWindowHeaderVisibleOnAnyDisplay({ x: 100, y: -30, width: 1200, height: 800 }, displays),
    ).toBe(false);

    // Titlebar pushed below bottom drag zone (y = 1015 > 1040 - 40 = 1000)
    expect(
      isMainWindowHeaderVisibleOnAnyDisplay({ x: 100, y: 1015, width: 1200, height: 800 }, displays),
    ).toBe(false);
  });

  it('centers and clamps off-screen or oversized bounds onto primary workArea', () => {
    // Disconnected secondary monitor -> re-center on primary
    const offscreen = computeConstrainedMainWindowBounds(
      { x: 2200, y: 100, width: 1200, height: 800 },
      [primaryDisplay],
      primaryDisplay,
    );
    expect(offscreen).toEqual({
      x: 360,
      y: 120,
      width: 1200,
      height: 800,
    });

    // Oversized window on smaller display is clamped to workArea dimensions
    const oversized = computeConstrainedMainWindowBounds(
      { x: 1950, y: 50, width: 1600, height: 1200 },
      [primaryDisplay, secondaryDisplay],
      primaryDisplay,
    );
    expect(oversized.width).toBe(1280);
    expect(oversized.height).toBe(984);
    expect(oversized.x).toBeGreaterThanOrEqual(1920);
    expect(oversized.y).toBe(0);

    // Min size clamps cleanly on high-DPI small screens
    expect(computeConstrainedMainWindowMinSize({ x: 0, y: 0, width: 900, height: 500 })).toEqual({
      minWidth: 900,
      minHeight: 500,
    });
  });

  it('reconcileMainWindowDisplayBounds skips minimized/fullscreen, preserves intact maximized windows, and re-anchors lost maximized windows', () => {
    const screenApi = {
      getAllDisplays: () => [primaryDisplay],
      getPrimaryDisplay: () => primaryDisplay,
      getDisplayMatching: (bounds: { x: number }) =>
        bounds.x >= 1920 ? secondaryDisplay : primaryDisplay,
    };

    // 1. Skips minimized and fullscreen windows
    const minimizedWin = {
      isDestroyed: () => false,
      isMinimized: () => true,
      isFullScreen: () => false,
      getBounds: vi.fn(() => ({ x: 3000, y: 100, width: 1200, height: 800 })),
      setBounds: vi.fn(),
    };
    expect(reconcileMainWindowDisplayBounds(minimizedWin, screenApi)).toEqual({
      adjusted: false,
      action: 'skipped',
    });
    expect(minimizedWin.setBounds).not.toHaveBeenCalled();

    const fullscreenWin = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isFullScreen: () => true,
      getBounds: vi.fn(() => ({ x: 3000, y: 100, width: 1200, height: 800 })),
      setBounds: vi.fn(),
    };
    expect(reconcileMainWindowDisplayBounds(fullscreenWin, screenApi)).toEqual({
      adjusted: false,
      action: 'skipped',
    });
    expect(fullscreenWin.setBounds).not.toHaveBeenCalled();

    // 2. Maximized window on Windows with thickFrame has y = -8; when primary display still exists, do NOT unmaximize or shrink
    const maximizedOnPrimary = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isFullScreen: () => false,
      isMaximized: () => true,
      getBounds: () => ({ x: -8, y: -8, width: 1936, height: 1056 }),
      setBounds: vi.fn(),
      setMinimumSize: vi.fn(),
      unmaximize: vi.fn(),
      maximize: vi.fn(),
    };
    expect(reconcileMainWindowDisplayBounds(maximizedOnPrimary, screenApi)).toEqual({
      adjusted: false,
      action: 'none',
    });
    expect(maximizedOnPrimary.unmaximize).not.toHaveBeenCalled();
    expect(maximizedOnPrimary.setBounds).not.toHaveBeenCalled();

    // 3. Maximized window whose monitor was unplugged gets re-anchored onto primary display
    const maximizedOnRemoved = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isFullScreen: () => false,
      isMaximized: () => true,
      getBounds: () => ({ x: 1912, y: -8, width: 1296, height: 1000 }),
      setBounds: vi.fn(),
      setMinimumSize: vi.fn(),
      unmaximize: vi.fn(),
      maximize: vi.fn(),
    };
    expect(reconcileMainWindowDisplayBounds(maximizedOnRemoved, screenApi)).toEqual({
      adjusted: true,
      action: 'reanchored-maximized',
    });
    expect(maximizedOnRemoved.unmaximize).toHaveBeenCalledTimes(1);
    expect(maximizedOnRemoved.setBounds).toHaveBeenCalledWith({
      x: 312,
      y: 20,
      width: 1296,
      height: 1000,
    });
    expect(maximizedOnRemoved.maximize).toHaveBeenCalledTimes(1);
  });

  it('LM-122: allows 8px thick-frame top tolerance, guards non-positive min sizes, and derives min size from matching display', () => {
    const displays = [primaryDisplay, secondaryDisplay];
    expect(
      isMainWindowHeaderVisibleOnAnyDisplay({ x: 100, y: -6, width: 1200, height: 800 }, displays),
    ).toBe(true);
    expect(
      isMainWindowHeaderVisibleOnAnyDisplay({ x: 100, y: -30, width: 1200, height: 800 }, displays),
    ).toBe(false);

    expect(computeConstrainedMainWindowMinSize(primaryDisplay.workArea, 0, -100)).toEqual({
      minWidth: 960,
      minHeight: 680,
    });

    const setMinimumSize = vi.fn();
    const secondaryWin = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isFullScreen: () => false,
      isMaximized: () => false,
      getBounds: () => ({ x: 1950, y: 20, width: 1200, height: 900 }),
      setBounds: vi.fn(),
      setMinimumSize,
    };
    const smallSecondary = {
      id: 2,
      workArea: { x: 1920, y: 0, width: 800, height: 500 },
      bounds: { x: 1920, y: 0, width: 800, height: 540 },
    };
    reconcileMainWindowDisplayBounds(secondaryWin, {
      getAllDisplays: () => [primaryDisplay, smallSecondary],
      getPrimaryDisplay: () => primaryDisplay,
      getDisplayMatching: () => smallSecondary,
    });
    expect(setMinimumSize).toHaveBeenCalledWith(800, 500);
  });

  it('derives min size from destination display on monitor unplug, re-anchors negative offscreen bounds, and handles null primaryDisplay for lost maximized windows', () => {
    const smallPrimary = {
      id: 1,
      workArea: { x: 0, y: 0, width: 800, height: 600 },
      bounds: { x: 0, y: 0, width: 800, height: 640 },
    };
    const unpluggedLargeLeft = {
      id: 99,
      workArea: { x: -2560, y: 0, width: 2560, height: 1400 },
      bounds: { x: -2560, y: 0, width: 2560, height: 1440 },
    };

    // 1. Window on unplugged negative-coordinate large left monitor moves to small primary;
    // setMinimumSize MUST use smallPrimary (800x600), not stale unpluggedLargeLeft (960x680)
    const setMinimumSize = vi.fn();
    const setBounds = vi.fn();
    const offscreenLeftWin = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isFullScreen: () => false,
      isMaximized: () => false,
      getBounds: () => ({ x: -1800, y: 120, width: 1200, height: 800 }),
      setBounds,
      setMinimumSize,
    };
    const res1 = reconcileMainWindowDisplayBounds(offscreenLeftWin, {
      getAllDisplays: () => [smallPrimary],
      getPrimaryDisplay: () => smallPrimary,
      // Simulate stale getDisplayMatching returning the unplugged monitor
      getDisplayMatching: () => unpluggedLargeLeft,
    });
    expect(res1).toEqual({ adjusted: true, action: 'constrained' });
    expect(setMinimumSize).toHaveBeenCalledWith(800, 600);
    expect(setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 800, height: 600 });

    // 2. Lost maximized window when primaryDisplay is null still re-anchors onto remaining live display
    const remainingDisplay = {
      id: 3,
      workArea: { x: 0, y: 0, width: 1440, height: 900 },
      bounds: { x: 0, y: 0, width: 1440, height: 940 },
    };
    const lostMaxWin = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isFullScreen: () => false,
      isMaximized: () => true,
      getBounds: () => ({ x: -1928, y: -8, width: 1936, height: 1056 }),
      setBounds: vi.fn(),
      setMinimumSize: vi.fn(),
      unmaximize: vi.fn(),
      maximize: vi.fn(),
    };
    const res2 = reconcileMainWindowDisplayBounds(lostMaxWin, {
      getAllDisplays: () => [remainingDisplay],
      getPrimaryDisplay: () => null,
      getDisplayMatching: () => unpluggedLargeLeft,
    });
    expect(res2).toEqual({ adjusted: true, action: 'reanchored-maximized' });
    expect(lostMaxWin.unmaximize).toHaveBeenCalledTimes(1);
    expect(lostMaxWin.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1440, height: 900 });
    expect(lostMaxWin.maximize).toHaveBeenCalledTimes(1);

    // 3. Lost maximized window with zero valid displays does not unmaximize onto ghost bounds
    const noDisplayMaxWin = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isFullScreen: () => false,
      isMaximized: () => true,
      getBounds: () => ({ x: -1928, y: -8, width: 1936, height: 1056 }),
      setBounds: vi.fn(),
      unmaximize: vi.fn(),
      maximize: vi.fn(),
    };
    const res3 = reconcileMainWindowDisplayBounds(noDisplayMaxWin, {
      getAllDisplays: () => [],
      getPrimaryDisplay: () => null,
    });
    expect(res3).toEqual({ adjusted: false, action: 'none' });
    expect(noDisplayMaxWin.unmaximize).not.toHaveBeenCalled();
  });
});
