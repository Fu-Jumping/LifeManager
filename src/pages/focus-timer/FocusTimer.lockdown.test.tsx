import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createInactiveFocusLockSnapshot,
  type FocusLockSnapshot,
} from '../../shared/focusLockTypes';
import { mergeSettings } from '../../shared/settings';
import {
  createFocusSessionElectronApiMock,
  createFocusSessionSnapshot,
} from '../../test/focusSession.test-utils';
import { resetRawDbSnapshotForTests } from '../../services/dbSnapshot';
import FocusTimer from '../FocusTimer';
import { FocusFullscreenScene } from './FocusFullscreenScene';
import { FocusControlButtons } from './FocusControlButtons';
import { useFocusZenAndShortcuts } from './useFocusZenAndShortcuts';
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
  toggleMute: vi.fn(() => 'muted' as const),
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
  statusText: '专注中',
  modeStatusText: '番茄钟 · 专注中',
};

describe('FocusFullscreenScene lockdown guards', () => {
  afterEach(() => {
    delete (window as { electronAPI?: unknown }).electronAPI;
    vi.restoreAllMocks();
  });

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

    expect(container.querySelector('[data-focus-control="reset"]')).toBeNull();
    expect(screen.queryByTestId('focus-immersive-hint')).toBeNull();
    const unlockHintBtn = screen.getByTestId('focus-immersive-unlock-btn');
    expect(unlockHintBtn.textContent).toContain('紧急解锁');

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'f' });
    fireEvent.keyDown(document, { key: ' ', code: 'Space' });
    expect(onExitFullscreen).not.toHaveBeenCalled();
    expect(controller.pause).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('focus-primary-btn'));
    fireEvent.click(container.querySelector('[data-focus-control="stop"]') as HTMLElement);
    fireEvent.click(unlockHintBtn);

    expect(controller.pause).not.toHaveBeenCalled();
    expect(controller.requestStop).not.toHaveBeenCalled();
    expect(onOpenEmergencyUnlock).toHaveBeenCalledTimes(3);
  });

  it('work-focus 主动全屏态下系统退全屏回调同样受守卫保护', () => {
    let fullscreenCb: ((isFullscreen: boolean) => void) | null = null;
    (window as { electronAPI?: unknown }).electronAPI = {
      onFullscreenChange: vi.fn((cb: (isFullscreen: boolean) => void) => {
        fullscreenCb = cb;
        return () => {
          fullscreenCb = null;
        };
      }),
    };

    const onExitFullscreen = vi.fn();
    render(
      <FocusFullscreenScene
        controller={createMockController()}
        media={createMockMedia()}
        timeDisplay={mockTimeDisplay}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onExitFullscreen={onExitFullscreen}
        selectedLockMode="work-focus"
        lockSnapshot={{
          ...createInactiveFocusLockSnapshot(),
          active: true,
          enforcing: true,
          mode: 'work-focus',
          phase: 'locked',
        }}
        onSelectLockMode={vi.fn()}
        onOpenEmergencyUnlock={vi.fn()}
      />,
    );

    act(() => {
      fullscreenCb?.(false);
    });
    expect(onExitFullscreen).not.toHaveBeenCalled();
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

  it('休息阶段锁定显示“锁定休息中”；窗口态 work-focus 按 Esc 不误弹提示，暂停态按 Space 文案准确', () => {
    render(
      <FocusControlButtons
        hasStarted
        isActive
        canStart
        isBreakPhase
        lockEnforcing
        onEmergencyUnlock={vi.fn()}
        onPrimary={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    expect(screen.getByTestId('focus-primary-label')).toHaveTextContent('锁定休息中');

    const onToast = vi.fn();
    const Harness: React.FC<{ isActive: boolean }> = ({ isActive }) => {
      useFocusZenAndShortcuts({
        hasStarted: true,
        isActive,
        mode: 'pomodoro',
        customMinutes: 25,
        immersive: false,
        lockEnforcing: true,
        onToggleImmersive: vi.fn(),
        onToggleRun: vi.fn(),
        onToggleMute: vi.fn(),
        onCustomMinutesChange: vi.fn(),
        onToast,
      });
      return null;
    };

    render(<Harness isActive={false} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onToast).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: ' ', code: 'Space' });
    expect(onToast).toHaveBeenCalledWith('专注锁定中，请通过界面按钮继续或解锁');
  });
});

describe('FocusTimer 整页锁定联动回归（竞态、水合与本地导入禁令）', () => {
  afterEach(() => {
    vi.useRealTimers();
    resetRawDbSnapshotForTests();
    localStorage.clear();
    delete (window as { electronAPI?: unknown }).electronAPI;
    vi.restoreAllMocks();
  });

  const setupFocusTimerEnv = (options: {
    defaultLockMode?: 'off' | 'offscreen' | 'work-focus';
    delaySettingsMs?: number;
    initialLock?: FocusLockSnapshot;
  } = {}) => {
    const focusSession = createFocusSessionElectronApiMock(
      createFocusSessionSnapshot({
        status: 'idle',
        mode: 'stopwatch',
        selection: null,
      }),
    );
    let currentLock: FocusLockSnapshot = options.initialLock ?? createInactiveFocusLockSnapshot();
    const lockListeners = new Set<(snap: FocusLockSnapshot) => void>();
    const setWindowFullscreen = vi.fn(async () => true);

    const dbPayload = {
      tasks: [
        {
          id: 'task-101',
          title: '整理架构文档',
          status: 'todo',
          isDailyPlan: true,
          timeSpent: 0,
          createdAt: '2026-12-27T08:00:00.000Z',
          updatedAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      settings: mergeSettings({
        focus: {
          lock: {
            defaultMode: options.defaultLockMode ?? 'off',
          },
        },
      }),
    };

    const dbReadResolvers: Array<(value: unknown) => void> = [];
    const dbRead = vi.fn(() => {
      if (options.delaySettingsMs === -1) {
        return new Promise((resolve) => {
          dbReadResolvers.push(resolve);
        });
      }
      return Promise.resolve(dbPayload);
    });

    Object.assign(focusSession.api, {
      dbRead,
      dbUpdate: vi.fn(async () => dbPayload),
      setWindowFullscreen,
      onFullscreenChange: vi.fn(() => () => undefined),
      focusLockGetSnapshot: vi.fn(async () => currentLock),
      focusLockSubscribe: vi.fn((cb: (snap: FocusLockSnapshot) => void) => {
        lockListeners.add(cb);
        return () => lockListeners.delete(cb);
      }),
      focusLockRequestUnlock: vi.fn(async () => ({
        ok: true,
        snapshot: createInactiveFocusLockSnapshot(),
      })),
      focusLockOnOpenUnlockModal: vi.fn(() => () => undefined),
      selectMedia: vi.fn(async () => ({ canceled: true, filePaths: [], baseDir: null })),
    });

    (window as { electronAPI?: unknown }).electronAPI = focusSession.api;
    resetRawDbSnapshotForTests();

    return {
      focusSession,
      setWindowFullscreen,
      resolveSettings: () => {
        while (dbReadResolvers.length > 0) {
          dbReadResolvers.shift()?.(dbPayload);
        }
      },
      emitLock: (next: FocusLockSnapshot) => {
        currentLock = next;
        lockListeners.forEach((cb) => cb(next));
      },
    };
  };

  it('280ms 退全屏过渡期间复锁时取消退出定时器并保持全屏，且离屏锁屏禁用音/图本地导入', async () => {
    vi.useFakeTimers();
    const env = setupFocusTimerEnv();
    const onFullscreenChange = vi.fn();

    render(
      <AntdApp>
        <FocusTimer onFullscreenChange={onFullscreenChange} />
      </AntdApp>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // 1. 进入离屏锁屏 -> 自动进入全屏
    act(() => {
      env.emitLock({
        ...createInactiveFocusLockSnapshot(),
        active: true,
        enforcing: true,
        mode: 'offscreen',
        phase: 'locked',
        seq: 1,
      });
    });
    expect(screen.getByTestId('focus-fullscreen-scene')).toBeInTheDocument();

    // 2. 番茄钟休息暂解 -> 开始 280ms 退全屏过渡
    act(() => {
      env.emitLock({
        ...createInactiveFocusLockSnapshot(),
        active: true,
        enforcing: false,
        mode: 'offscreen',
        phase: 'break-paused',
        seq: 2,
      });
    });
    expect(document.querySelector('.focus-timer-root')).toHaveAttribute('data-fullscreen-transition', 'exiting');

    // 3. 仅过 100ms 立刻跳过休息复锁 -> 必须取消挂起的 280ms 退出定时器
    act(() => {
      vi.advanceTimersByTime(100);
      env.emitLock({
        ...createInactiveFocusLockSnapshot(),
        active: true,
        enforcing: true,
        mode: 'offscreen',
        phase: 'locked',
        seq: 3,
      });
    });

    // 再推进 400ms 后依然牢牢保持在全屏场景，未误退
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByTestId('focus-fullscreen-scene')).toBeInTheDocument();
    expect(document.querySelector('.focus-timer-root')).toHaveAttribute('data-fullscreen-transition', 'idle');

    // 4. 离屏锁屏全屏下打开背景音与背景图面板，本地导入按钮均禁用并展示提示
    vi.useRealTimers();
    fireEvent.click(screen.getByTestId('focus-dock-audio'));
    const audioHint = await screen.findByTestId('focus-audio-import-locked-hint');
    expect(audioHint).toHaveTextContent('离屏锁屏中暂不支持导入本地文件');
    expect(screen.getByRole('button', { name: '导入歌曲' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '导入文件夹' })).toBeDisabled();

    fireEvent.click(screen.getByTestId('focus-dock-bg'));
    const bgHint = await screen.findByTestId('focus-background-import-locked-hint');
    expect(bgHint).toHaveTextContent('离屏锁屏中暂不支持导入本地文件');
    expect(screen.getByRole('button', { name: '导入' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '文件夹' })).toBeDisabled();
  });

  it('外部任务自动开始专注等待 appSettings 水合完成后才启动，不绕过默认锁定模式', async () => {
    const env = setupFocusTimerEnv({
      defaultLockMode: 'work-focus',
      delaySettingsMs: -1,
    });

    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // 在 getDB() 尚未返回 appSettings 前触发外部任务开始专注事件
    act(() => {
      window.dispatchEvent(new CustomEvent('focus-timer-start-task', {
        detail: { id: 'task-101', title: '整理架构文档' },
      }));
    });

    await act(async () => {
      await Promise.resolve();
    });

    // 设置未水合前不应提前以默认 off 模式调用 focusSessionStart
    expect(env.focusSession.api.focusSessionStart).not.toHaveBeenCalled();

    // 放行 settings 加载 -> 自动以用户配置的 work-focus 模式启动
    await act(async () => {
      env.resolveSettings();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(env.focusSession.api.focusSessionStart).toHaveBeenCalledWith(
        expect.objectContaining({
          lockMode: 'work-focus',
        }),
      );
    });
  });

  it('work-focus 主动进入全屏后点击退出入口改为触发紧急解锁', async () => {
    const env = setupFocusTimerEnv();
    const onOpenEmergencyUnlock = vi.fn();

    render(
      <AntdApp>
        <FocusTimer onOpenEmergencyUnlock={onOpenEmergencyUnlock} />
      </AntdApp>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // 开启 work-focus 锁定后手动点全屏进入沉浸场景
    act(() => {
      env.emitLock({
        ...createInactiveFocusLockSnapshot(),
        active: true,
        enforcing: true,
        mode: 'work-focus',
        phase: 'locked',
        seq: 1,
      });
    });

    fireEvent.click(screen.getByTestId('focus-immersive-btn'));
    expect(screen.getByTestId('focus-fullscreen-scene')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('focus-immersive-unlock-btn'));
    expect(onOpenEmergencyUnlock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('focus-fullscreen-scene')).toBeInTheDocument();
  });

  it('番茄休息暂解但仍处于首分钟反悔期时展示“取消锁定”并允许打开反悔期取消弹窗不自动关闭', async () => {
    const env = setupFocusTimerEnv();
    env.focusSession.emit(
      createFocusSessionSnapshot({
        status: 'running',
        mode: 'pomodoro',
        hasStarted: true,
        isActive: true,
        selection: { type: 'custom', label: '番茄学习' },
        cycle: {
          phase: 'shortBreak',
          roundInSet: 1,
          setIndex: 1,
          roundsPerSet: 4,
          totalSets: 1,
          completedFocusRounds: 1,
          plannedFocusRounds: 4,
        },
      }),
    );

    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => {
      env.emitLock({
        ...createInactiveFocusLockSnapshot(),
        active: true,
        enforcing: false,
        mode: 'work-focus',
        phase: 'break-paused',
        graceRemainingSeconds: 28,
        seq: 1,
      });
    });

    const triggerBtn = screen.getByTestId('focus-lock-emergency-trigger');
    expect(triggerBtn).toHaveTextContent('取消锁定');
    fireEvent.click(triggerBtn);

    expect(await screen.findByTestId('focus-lock-unlock-modal')).toBeInTheDocument();
    expect(screen.getByTestId('focus-unlock-grace-only')).toBeInTheDocument();
  });
});
