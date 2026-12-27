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
import { FocusCanvas } from './FocusCanvas';
import { FocusFullscreenScene } from './FocusFullscreenScene';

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
  hydrated: true,
  setMode: vi.fn(),
  setCustomMinutes: vi.fn(),
  setSelection: vi.fn(),
  start: vi.fn(async () => undefined),
  startNew: vi.fn(async () => undefined),
  pause: vi.fn(async () => undefined),
  resume: vi.fn(async () => undefined),
  requestStop: vi.fn(),
  reset: vi.fn(async () => true),
  skipBreak: vi.fn(async () => true),
  rejectExternalStartIfBusy: vi.fn(() => false),
  showFloating: vi.fn(async () => true),
  toggleFloating: vi.fn(async () => true),
});

const media = {
  audioRef: React.createRef<HTMLAudioElement>(),
  backgrounds: [],
  noises: [],
  currentBg: null,
  currentNoise: null,
  isPlayingNoise: false,
  isMuted: false,
  volume: 50,
  audioMode: 'single',
  bgMode: 'static',
  bgTimerInterval: 1,
  cardOpacity: 80,
  selectedAtmosphereBackgroundUrl: '',
  makeThumbUrl: (src: string) => src,
  setCurrentBg: vi.fn(),
  setCurrentNoise: vi.fn(),
  setVolume: vi.fn(),
  setAudioMode: vi.fn(),
  setBgMode: vi.fn(),
  setBgTimerInterval: vi.fn(),
  setCardOpacity: vi.fn(),
  startNoise: vi.fn(),
  pauseNoise: vi.fn(),
  toggleMute: vi.fn(() => 'empty'),
  playNoise: vi.fn(),
  nextTrack: vi.fn(),
  randomBackground: vi.fn(),
  randomNoise: vi.fn(),
  importMedia: vi.fn(async () => void 0),
  removeBackground: vi.fn(),
  removeNoise: vi.fn(),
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

const renderCanvas = (cycle: FocusCycleState | null, pomodoroEnabled = true) => render(
  <FocusCanvas
    state={createController(cycle).state}
    controller={createController(cycle)}
    media={media}
    timeDisplay={createTimeDisplay(cycle)}
    todayStats={{ totalCount: 12, todayCount: 3, todayMinutes: 95 }}
    achievements={[]}
    pomodoroMinutes={25}
    pomodoroRounds={4}
    pomodoroBreakMinutes={5}
    pomodoroEnabled={pomodoroEnabled}
    tasks={[]}
    habits={[]}
    leftHidden={false}
    onToggleLeftRail={vi.fn()}
    onFullscreen={vi.fn()}
    onToggleFloating={vi.fn()}
    onOpenAudioPanel={vi.fn()}
    onOpenBackgroundPanel={vi.fn()}
    onOpenDisplayPanel={vi.fn()}
    toastMessage={null}
    onToast={vi.fn()}
  />,
);

const renderFullscreen = (cycle: FocusCycleState | null, pomodoroEnabled = true) => render(
  <FocusFullscreenScene
    controller={createController(cycle)}
    media={media}
    timeDisplay={createTimeDisplay(cycle)}
    pomodoroMinutes={25}
    pomodoroRounds={4}
    pomodoroBreakMinutes={5}
    pomodoroEnabled={pomodoroEnabled}
    activeSettingsPanel={null}
    onOpenAudioPanel={vi.fn()}
    onOpenBackgroundPanel={vi.fn()}
    onOpenDisplayPanel={vi.fn()}
    onExitFullscreen={vi.fn()}
  />,
);

describe('番茄钟循环阶段在普通画布与沉浸场景的展示（原型 24144-24148 pill）', () => {
  it('循环态在画布目标 pill 显式展示第 N/M 轮并暴露阶段属性', () => {
    renderCanvas(shortBreakCycle);

    expect(screen.getByTestId('focus-canvas'))
      .toHaveAttribute('data-focus-phase', 'shortBreak');
    expect(screen.getByTestId('focus-task-pill')).toHaveTextContent('第 2/4 轮');
    expect(screen.getByTestId('focus-clock-sub')).toHaveTextContent('休息中 · 05:00 后进入第 3 轮');
    expect(screen.getByTestId('focus-skip-btn')).toBeInTheDocument();
  });

  it('休息相位在目标 pill 标注「休息 · 第 N/M 轮」（原型 30477-30480）', () => {
    renderCanvas(shortBreakCycle);
    expect(screen.getByTestId('focus-task-pill')).toHaveTextContent('休息 · 第 2/4 轮');
  });

  it('非循环单次会话不渲染轮次 meta，回落到模式占位', () => {
    renderCanvas(null);

    expect(screen.getByTestId('focus-task-pill')).toHaveTextContent('第 1/4 轮');
  });

  it('沉浸场景沿用阶段状态文案与相位 pill（原型沉浸舞台）', () => {
    renderFullscreen(shortBreakCycle);

    expect(screen.getByTestId('focus-fullscreen-scene'))
      .toHaveAttribute('data-focus-phase', 'shortBreak');
    expect(screen.getByTestId('focus-fullscreen-task-pill')).toHaveTextContent('休息 · 第 2/4 轮');
    expect(screen.getByTestId('focus-fullscreen-digits')).toHaveTextContent('05:00');
  });

  it('单次会话的沉浸场景阶段属性为 none', () => {
    renderFullscreen(null);

    expect(screen.getByTestId('focus-fullscreen-scene'))
      .toHaveAttribute('data-focus-phase', 'none');
  });

  it('T08-07: 关闭番茄钟循环时画布与沉浸场景显示单轮文案而非多轮信息', () => {
    const { unmount } = renderCanvas(null, false);
    expect(screen.getByTestId('focus-task-pill')).toHaveTextContent('单轮倒计时');
    expect(screen.getByTestId('focus-task-pill')).not.toHaveTextContent('第 1/4 轮');
    expect(screen.getByTestId('focus-dock-timer')).toHaveTextContent('25m');
    expect(screen.getByTestId('focus-dock-timer')).not.toHaveTextContent('4 轮');
    unmount();

    renderFullscreen(null, false);
    expect(screen.getByTestId('focus-fullscreen-task-pill')).toHaveTextContent('单轮倒计时');
    expect(screen.getByTestId('focus-fullscreen-task-pill')).not.toHaveTextContent('第 1/4 轮');
    expect(screen.getByTestId('focus-dock-timer')).toHaveTextContent('25m');
    expect(screen.getByTestId('focus-dock-timer')).not.toHaveTextContent('4 轮');
  });

  it('画布与沉浸样式表为纸面工作台提供原型基础形态且不引入暗色基底', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const prototypeCss = readFileSync(
      'src/pages/focus-timer/focus-prototype.css',
      'utf8',
    ) as string;
    const floatingCss = readFileSync(
      'src/focus-floating/FocusFloatingWindowApp.css',
      'utf8',
    ) as string;

    expect(prototypeCss).toContain('.focus-dock__bar');
    expect(prototypeCss).toContain('progress.focus-progress-ring');
    expect(prototypeCss).not.toContain('--greenhouse-');
    expect(floatingCss).toContain('.focus-floating-window[data-focus-phase="shortBreak"]');
    expect(floatingCss).toContain('.focus-floating-window[data-focus-phase="longBreak"]');
    expect(floatingCss).toMatch(
      /\.focus-floating-window\[data-focus-phase="shortBreak"\],\s*\.focus-floating-window\[data-focus-phase="longBreak"\]\s*\{[^}]*animation:\s*none;/s,
    );
  });
});
