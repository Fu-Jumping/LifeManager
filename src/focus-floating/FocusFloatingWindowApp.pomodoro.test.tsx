import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import FocusFloatingWindowApp from './FocusFloatingWindowApp';
import type { FocusCycleState, FocusSessionSnapshot } from '../shared/focusSessionTypes';
import { mergeSettings } from '../shared/settings';
import { DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS } from './focusFloatingDisplaySettings';
import {
  createFocusSessionElectronApiMock,
  createFocusSessionSnapshot,
} from '../test/focusSession.test-utils';

const { readSettingsSnapshotMock } = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
}));

vi.mock('../services/settingsSnapshot', () => ({
  readSettingsSnapshot: readSettingsSnapshotMock,
}));

let audioPlayMock: ReturnType<typeof vi.fn>;

class MockResizeObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}

class MockAudio {
  volume = 0;

  play = audioPlayMock;

  constructor(_src: string) {}
}

const shortBreakCycle: FocusCycleState = {
  phase: 'shortBreak',
  roundInSet: 2,
  setIndex: 1,
  roundsPerSet: 4,
  totalSets: 2,
  completedFocusRounds: 1,
  plannedFocusRounds: 8,
};

const breakSnapshot = (overrides: Partial<FocusSessionSnapshot> = {}) => createFocusSessionSnapshot({
  status: 'running',
  mode: 'pomodoro',
  hasStarted: true,
  isActive: true,
  timeSeconds: 300,
  initialTimeSeconds: 300,
  displayTime: '05:00',
  statusLabel: '休息中',
  modeStatusLabel: '番茄钟 · 短休息 · 第 2/4 轮后 · 休息中',
  progressPercent: 0,
  lastEvent: 'phase-changed',
  cycle: shortBreakCycle,
  ...overrides,
});

const mountFloatingApp = (initialSnapshot = breakSnapshot()) => {
  const focusSession = createFocusSessionElectronApiMock(initialSnapshot);
  Object.assign(focusSession.api, {
    dbSubscribeUpdated: vi.fn(() => () => true),
    focusFloatingGetDisplaySettings: vi.fn(async () => DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS),
    focusFloatingUpdateDisplaySettings: vi.fn(async () => DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS),
    focusFloatingSubscribeDisplaySettings: vi.fn(() => () => true),
  });
  (window as any).electronAPI = focusSession.api;
  return { ...render(<FocusFloatingWindowApp />), focusSession };
};

describe('FocusFloatingWindowApp 番茄钟循环阶段', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    audioPlayMock = vi.fn(async () => undefined);
    vi.stubGlobal('Audio', MockAudio);
    readSettingsSnapshotMock.mockResolvedValue(mergeSettings({}));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (window as any).electronAPI;
  });

  it('休息阶段显示「休息中」并暴露 shortBreak 阶段属性', async () => {
    mountFloatingApp();

    const root = await screen.findByTestId('focus-floating-window');
    await waitFor(() => expect(root).toHaveAttribute('data-focus-phase', 'shortBreak'));
    expect(root).toHaveAttribute('data-status', 'running');
    expect(screen.getByText('休息中')).toBeInTheDocument();
  });

  it('长休息阶段暴露 longBreak 阶段属性', async () => {
    mountFloatingApp(breakSnapshot({
      cycle: { ...shortBreakCycle, phase: 'longBreak' },
      statusLabel: '休息中',
      modeStatusLabel: '番茄钟 · 长休息 · 第 1 组结束 · 休息中',
    }));

    const root = await screen.findByTestId('focus-floating-window');
    await waitFor(() => expect(root).toHaveAttribute('data-focus-phase', 'longBreak'));
  });

  it('非循环会话阶段属性回落为 none', async () => {
    mountFloatingApp(createFocusSessionSnapshot({
      status: 'running',
      mode: 'pomodoro',
      hasStarted: true,
      isActive: true,
      statusLabel: '专注中',
      modeStatusLabel: '番茄钟 · 专注中',
      cycle: null,
    }));

    const root = await screen.findByTestId('focus-floating-window');
    await waitFor(() => expect(root).toHaveAttribute('data-status', 'running'));
    expect(root).toHaveAttribute('data-focus-phase', 'none');
  });

  it('T08-07: 暂停等待开始短休息或长休息时主按钮提示「开始休息」', async () => {
    const { unmount } = mountFloatingApp(breakSnapshot({
      status: 'paused',
      isActive: false,
      elapsedMs: 0,
      timeSeconds: 300,
      initialTimeSeconds: 300,
      statusLabel: '暂停中',
      modeStatusLabel: '番茄钟 · 短休息 · 暂停中',
      cycle: shortBreakCycle,
    }));

    expect(await screen.findByTitle('开始休息')).toBeInTheDocument();
    expect(screen.queryByTitle('继续专注')).not.toBeInTheDocument();
    unmount();

    mountFloatingApp(breakSnapshot({
      status: 'paused',
      isActive: false,
      elapsedMs: 0,
      timeSeconds: 900,
      initialTimeSeconds: 900,
      statusLabel: '暂停中',
      modeStatusLabel: '番茄钟 · 长休息 · 暂停中',
      cycle: { ...shortBreakCycle, phase: 'longBreak' },
    }));

    expect(await screen.findByTitle('开始休息')).toBeInTheDocument();
  });

  it('T08-07: 休息进行中暂停时主按钮提示「继续休息」，专注阶段暂停仍提示「继续专注」', async () => {
    const { unmount } = mountFloatingApp(breakSnapshot({
      status: 'paused',
      isActive: false,
      elapsedMs: 60_000,
      timeSeconds: 240,
      initialTimeSeconds: 300,
      statusLabel: '暂停中',
      modeStatusLabel: '番茄钟 · 短休息 · 暂停中',
      cycle: shortBreakCycle,
    }));

    expect(await screen.findByTitle('继续休息')).toBeInTheDocument();
    unmount();

    mountFloatingApp(createFocusSessionSnapshot({
      status: 'paused',
      mode: 'pomodoro',
      hasStarted: true,
      isActive: false,
      elapsedMs: 60_000,
      timeSeconds: 1440,
      initialTimeSeconds: 1500,
      statusLabel: '暂停中',
      modeStatusLabel: '番茄钟 · 暂停中',
      cycle: { ...shortBreakCycle, phase: 'focus' },
    }));

    expect(await screen.findByTitle('继续专注')).toBeInTheDocument();
  });
});
