import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  createInactiveFocusLockSnapshot,
  type FocusLockSnapshot,
} from '../../shared/focusLockTypes';
import { FocusFullscreenScene } from './FocusFullscreenScene';
import type { FocusTimeDisplayState } from './focusDisplaySettings';
import type { UseFocusTimerControllerResult, UseFocusTimerMediaResult } from './types';

const createMockController = (overrides?: Partial<UseFocusTimerControllerResult>): UseFocusTimerControllerResult => ({
  state: {
    status: 'running',
    mode: 'pomodoro',
    customMinutes: 25,
    hasStarted: true,
    isActive: true,
    timeSeconds: 1200,
    initialTimeSeconds: 1500,
    startedAtMs: Date.now() - 300_000,
    elapsedMs: 300_000,
    displayTime: '20:00',
    statusLabel: '专注中',
    modeStatusLabel: '番茄钟 · 专注中',
    selection: { type: 'custom', label: '写设计文档' },
    canStart: true,
    cycle: {
      phase: 'focus',
      roundInSet: 1,
      roundsPerSet: 4,
      setIndex: 1,
      totalSets: 1,
      completedFocusRounds: 0,
      plannedFocusRounds: 4,
    },
  },
  hydrated: true,
  setMode: vi.fn(),
  setCustomMinutes: vi.fn(),
  setSelection: vi.fn(),
  start: vi.fn(),
  startNew: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  requestStop: vi.fn(),
  reset: vi.fn(async () => true),
  skipBreak: vi.fn(async () => true),
  rejectExternalStartIfBusy: vi.fn(() => false),
  showFloating: vi.fn(async () => true),
  toggleFloating: vi.fn(async () => true),
  ...overrides,
});

const createMockMedia = (): UseFocusTimerMediaResult => ({
  audioRef: { current: null },
  backgrounds: [],
  noises: [],
  currentBg: null,
  currentNoise: null,
  isPlayingNoise: false,
  isMuted: false,
  volume: 50,
  audioMode: 'sequence',
  bgMode: 'static',
  bgTimerInterval: 5,
  cardOpacity: 0.9,
  selectedAtmosphereBackgroundUrl: null,
  makeThumbUrl: (src) => src,
  setCurrentBg: vi.fn(),
  setCurrentNoise: vi.fn(),
  setVolume: vi.fn(),
  commitVolume: vi.fn(),
  setAudioMode: vi.fn(),
  setBgMode: vi.fn(),
  setBgTimerInterval: vi.fn(),
  setCardOpacity: vi.fn(),
  startNoise: vi.fn(),
  pauseNoise: vi.fn(),
  toggleMute: vi.fn(() => 'muted'),
  playNoise: vi.fn(),
  nextTrack: vi.fn(),
  randomBackground: vi.fn(),
  randomNoise: vi.fn(),
  importMedia: vi.fn(async () => undefined),
  removeBackground: vi.fn(),
  removeNoise: vi.fn(),
});

const mockTimeDisplay: FocusTimeDisplayState = {
  clockMode: 'timer',
  clockHourCycle: '24h',
  timeSize: 'large',
  fontFamily: 'mono',
  primaryText: '20:00',
  secondaryText: null,
  clockText: '10:00',
  modeStatusText: '番茄钟 · 专注中',
};

describe('FocusFullscreenScene lockdown guards', () => {
  it('锁定时禁用 Esc / F / Space 快捷键、隐藏重置按钮并将退出入口切换为紧急解锁', () => {
    const controller = createMockController();
    const media = createMockMedia();
    const onExitFullscreen = vi.fn();
    const onOpenEmergencyUnlock = vi.fn();

    const enforcingLock: FocusLockSnapshot = {
      ...createInactiveFocusLockSnapshot(),
      active: true,
      enforcing: true,
      mode: 'offscreen',
      phase: 'locked',
    };

    const { container } = render(
      <FocusFullscreenScene
        controller={controller}
        media={media}
        timeDisplay={mockTimeDisplay}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onExitFullscreen={onExitFullscreen}
        selectedLockMode="offscreen"
        lockSnapshot={enforcingLock}
        onSelectLockMode={vi.fn()}
        onOpenEmergencyUnlock={onOpenEmergencyUnlock}
      />,
    );

    // 1. 隐藏无确认重置按钮
    expect(container.querySelector('[data-focus-control="reset"]')).toBeNull();

    // 2. 右上角退出按钮切换为“紧急解锁”，不再显示“退出全屏 · Esc”
    expect(screen.queryByTestId('focus-immersive-hint')).toBeNull();
    const unlockHintBtn = screen.getByTestId('focus-immersive-unlock-btn');
    expect(unlockHintBtn.textContent).toContain('紧急解锁');

    // 3. 按下 Esc / F / Space 均不能退出全屏或暂停专注
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'f' });
    fireEvent.keyDown(document, { key: ' ', code: 'Space' });
    expect(onExitFullscreen).not.toHaveBeenCalled();
    expect(controller.pause).not.toHaveBeenCalled();

    // 4. 点击主按钮、结束按钮、右上角解锁按钮均触发紧急解锁，而非直接暂停或停止
    fireEvent.click(screen.getByTestId('focus-primary-btn'));
    fireEvent.click(container.querySelector('[data-focus-control="stop"]') as HTMLElement);
    fireEvent.click(unlockHintBtn);

    expect(controller.pause).not.toHaveBeenCalled();
    expect(controller.requestStop).not.toHaveBeenCalled();
    expect(onOpenEmergencyUnlock).toHaveBeenCalledTimes(3);
  });

  it('未锁定时保持原有全屏退出与重置按钮行为', () => {
    const controller = createMockController();
    const media = createMockMedia();
    const onExitFullscreen = vi.fn();

    const { container } = render(
      <FocusFullscreenScene
        controller={controller}
        media={media}
        timeDisplay={mockTimeDisplay}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onExitFullscreen={onExitFullscreen}
        selectedLockMode="off"
        lockSnapshot={createInactiveFocusLockSnapshot()}
        onSelectLockMode={vi.fn()}
        onOpenEmergencyUnlock={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-focus-control="reset"]')).not.toBeNull();
    expect(screen.getByTestId('focus-immersive-hint')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onExitFullscreen).toHaveBeenCalledTimes(1);
  });
});
