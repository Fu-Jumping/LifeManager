import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY,
  AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY,
  LEFT_SIDEBAR_DEFAULT_WIDTH,
  LEFT_SIDEBAR_MAX_WIDTH,
  LEFT_SIDEBAR_MIN_WIDTH,
  MAIN_STREAM_MIN_WIDTH,
  RIGHT_INSPECTOR_DEFAULT_WIDTH,
  RIGHT_INSPECTOR_MAX_WIDTH,
  RIGHT_INSPECTOR_MIN_WIDTH,
  clampPaneWidth,
  computeLeftSidebarMaxWidth,
  computeRightInspectorMaxWidth,
  readAIChatInspectorWidth,
  readAIChatSidebarWidth,
  writeAIChatInspectorWidth,
  writeAIChatSidebarWidth,
} from './workbenchPaneResize';

describe('workbenchPaneResize', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns default widths when storage is empty or contains invalid values', () => {
    expect(readAIChatSidebarWidth()).toBe(LEFT_SIDEBAR_DEFAULT_WIDTH);
    expect(readAIChatInspectorWidth()).toBe(RIGHT_INSPECTOR_DEFAULT_WIDTH);

    window.localStorage.setItem(AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY, 'not-a-number');
    window.localStorage.setItem(AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY, 'Infinity');

    expect(readAIChatSidebarWidth()).toBe(LEFT_SIDEBAR_DEFAULT_WIDTH);
    expect(readAIChatInspectorWidth()).toBe(RIGHT_INSPECTOR_DEFAULT_WIDTH);
  });

  it('clamps out-of-range stored values and handles localStorage errors safely', () => {
    window.localStorage.setItem(AI_CHAT_SIDEBAR_WIDTH_STORAGE_KEY, '999');
    window.localStorage.setItem(AI_CHAT_INSPECTOR_WIDTH_STORAGE_KEY, '120');

    expect(readAIChatSidebarWidth()).toBe(LEFT_SIDEBAR_MAX_WIDTH);
    expect(readAIChatInspectorWidth()).toBe(RIGHT_INSPECTOR_MIN_WIDTH);

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readAIChatSidebarWidth()).toBe(LEFT_SIDEBAR_DEFAULT_WIDTH);
    expect(readAIChatInspectorWidth()).toBe(RIGHT_INSPECTOR_DEFAULT_WIDTH);
  });

  it('persists clamped round-trip widths for both panes', () => {
    writeAIChatSidebarWidth(312.4);
    writeAIChatInspectorWidth(410);

    expect(readAIChatSidebarWidth()).toBe(312);
    expect(readAIChatInspectorWidth()).toBe(410);

    writeAIChatSidebarWidth(80);
    writeAIChatInspectorWidth(900);

    expect(readAIChatSidebarWidth()).toBe(LEFT_SIDEBAR_MIN_WIDTH);
    expect(readAIChatInspectorWidth()).toBe(RIGHT_INSPECTOR_MAX_WIDTH);
  });

  it('clamps dynamic maximums based on container width and main stream minimum', () => {
    expect(computeLeftSidebarMaxWidth(0, 340)).toBe(LEFT_SIDEBAR_MAX_WIDTH);
    expect(computeRightInspectorMaxWidth(0, 248)).toBe(RIGHT_INSPECTOR_MAX_WIDTH);

    // 1020 - 340 - 420 = 260
    expect(computeLeftSidebarMaxWidth(1020, 340)).toBe(260);
    // Narrow container keeps at least min width
    expect(computeLeftSidebarMaxWidth(700, 340)).toBe(LEFT_SIDEBAR_MIN_WIDTH);
    // Wide container respects absolute max width
    expect(computeLeftSidebarMaxWidth(1600, 340)).toBe(LEFT_SIDEBAR_MAX_WIDTH);

    // 1040 - 248 - 420 = 372
    expect(computeRightInspectorMaxWidth(1040, 248)).toBe(372);
    expect(computeRightInspectorMaxWidth(800, 248)).toBe(RIGHT_INSPECTOR_MIN_WIDTH);
    expect(computeRightInspectorMaxWidth(1600, 248)).toBe(RIGHT_INSPECTOR_MAX_WIDTH);
    expect(RIGHT_INSPECTOR_MIN_WIDTH).toBe(300);
    expect(MAIN_STREAM_MIN_WIDTH).toBe(420);
    expect(clampPaneWidth(Number.NaN, 200, 360)).toBe(200);
  });
});
