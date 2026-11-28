import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import type { FocusCycleState } from '../../shared/focusSessionTypes';
import type { FocusTimeDisplayState } from './focusDisplaySettings';
import type {
  UseFocusTimerControllerResult,
  UseFocusTimerMediaResult,
} from './types';
import { FocusFullscreenScene } from './FocusFullscreenScene';
import { FocusMainCard } from './FocusMainCard';

const shortBreakCycle: FocusCycleState = {
  phase: 'shortBreak',
  roundInSet: 2,
  setIndex: 1,
  roundsPerSet: 4,
  totalSets: 2,
  completedFocusRounds: 1,
  plannedFocusRounds: 8,
};

const createController = (
  cycle: FocusCycleState | null = null,
): UseFocusTimerControllerResult => ({
  state: {
    mode: 'pomodoro',
    customMinutes: 25,
    hasStarted: true,
    isActive: true,
    timeSeconds: 300,
    initialTimeSeconds: 300,
    startedAtMs: Date.now(),
    elapsedMs: 0,
    displayTime: '05:00',
    statusLabel: cycle ? '休息中' : '专注中',
    modeStatusLabel: cycle
      ? '番茄钟 · 短休息 · 第 2/4 轮后 · 休息中'
      : '番茄钟 · 专注中',
    status: 'running',
    selection: { type: 'custom', label: '写方案' },
    canStart: true,
    cycle,
  },
  setMode: vi.fn(),
  setCustomMinutes: vi.fn(),
  setSelection: vi.fn(),
  start: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  requestStop: vi.fn(),
  reset: vi.fn(),
  rejectExternalStartIfBusy: vi.fn(() => false),
  showFloating: vi.fn(async () => true),
  toggleFloating: vi.fn(async () => true),
});

const media = {
  selectedAtmosphereBackgroundUrl: '',
  nextTrack: vi.fn(),
} as unknown as UseFocusTimerMediaResult;

const createTimeDisplay = (cycle: FocusCycleState | null): FocusTimeDisplayState => ({
  primaryText: '05:00',
  secondaryText: null,
  statusText: cycle ? '休息中' : '专注中',
  modeStatusText: cycle
    ? '番茄钟 · 短休息 · 第 2/4 轮后 · 休息中'
    : '番茄钟 · 专注中',
  clockText: '14:05',
  clockMode: 'timer',
  fontFamily: 'monospace',
  timeSize: 'normal',
});

const renderMainCard = (cycle: FocusCycleState | null) => render(
  <FocusMainCard
    controller={createController(cycle)}
    media={media}
    timeDisplay={createTimeDisplay(cycle)}
    activeSettingsPanel={null}
    onOpenAudioPanel={vi.fn()}
    onOpenBackgroundPanel={vi.fn()}
    onOpenDisplayPanel={vi.fn()}
    onFullscreen={vi.fn()}
    contentPicker={<div />}
    growthPanel={<div />}
  />,
);

const renderFullscreen = (cycle: FocusCycleState | null) => render(
  <FocusFullscreenScene
    controller={createController(cycle)}
    media={media}
    timeDisplay={createTimeDisplay(cycle)}
    activeSettingsPanel={null}
    onOpenAudioPanel={vi.fn()}
    onOpenBackgroundPanel={vi.fn()}
    onOpenDisplayPanel={vi.fn()}
    onExitFullscreen={vi.fn()}
  />,
);

describe('番茄钟循环阶段在普通主卡与全屏沉浸窗的展示', () => {
  it('循环态在主卡显式展示第 N/M 轮与第 K 组，并暴露阶段属性', () => {
    renderMainCard(shortBreakCycle);

    const tag = screen.getByTestId('focus-main-card-cycle-tag');
    expect(tag).toHaveTextContent('第 2/4 轮 · 第 1 组');
    expect(tag).toHaveAttribute('data-focus-phase', 'shortBreak');
    expect(screen.getByTestId('focus-main-card'))
      .toHaveAttribute('data-focus-phase', 'shortBreak');
    expect(screen.getByText('番茄钟 · 短休息 · 第 2/4 轮后 · 休息中')).toBeInTheDocument();
  });

  it('非循环单次会话不渲染轮次标签，阶段属性回落到 none', () => {
    renderMainCard(null);

    expect(screen.queryByTestId('focus-main-card-cycle-tag')).not.toBeInTheDocument();
    expect(screen.getByTestId('focus-main-card'))
      .toHaveAttribute('data-focus-phase', 'none');
  });

  it('全屏沉浸窗暴露同样的阶段属性并沿用阶段状态文案', () => {
    renderFullscreen(shortBreakCycle);

    expect(screen.getByTestId('focus-fullscreen-scene'))
      .toHaveAttribute('data-focus-phase', 'shortBreak');
    expect(screen.getByText('番茄钟 · 短休息 · 第 2/4 轮后 · 休息中')).toBeInTheDocument();
  });

  it('单次会话的全屏沉浸窗阶段属性为 none', () => {
    renderFullscreen(null);

    expect(screen.getByTestId('focus-fullscreen-scene'))
      .toHaveAttribute('data-focus-phase', 'none');
  });

  it('主卡与悬浮窗样式表为休息阶段提供独立视觉且不引入暗色基底', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const gardenCss = readFileSync(
      'src/pages/focus-timer/FocusTimerGardenScene.css',
      'utf8',
    ) as string;
    const floatingCss = readFileSync(
      'src/focus-floating/FocusFloatingWindowApp.css',
      'utf8',
    ) as string;

    expect(gardenCss).toContain(".focus-main-card__cycle-tag[data-focus-phase='shortBreak']");
    expect(gardenCss).toMatch(/\.focus-main-card__mode-area\s*\{[^}]*flex-wrap:\s*wrap;/s);
    expect(floatingCss).toContain('.focus-floating-window[data-focus-phase="shortBreak"]');
    expect(floatingCss).toContain('.focus-floating-window[data-focus-phase="longBreak"]');
    expect(floatingCss).toMatch(
      /\.focus-floating-window\[data-focus-phase="shortBreak"\],\s*\.focus-floating-window\[data-focus-phase="longBreak"\]\s*\{[^}]*animation:\s*none;/s,
    );
  });
});
