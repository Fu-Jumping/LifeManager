import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';

import FocusTimer from './FocusTimer';
import FocusTimerDisplayPanel from './focus-timer/FocusTimerDisplayPanel';

vi.mock('../components/SupplementaryFocusModal', () => ({
  default: () => null,
}));

vi.mock('../components/FocusRecordDetailModal', () => ({
  default: () => null,
}));

vi.mock('../components/TaskEditModal', () => ({
  default: () => null,
}));

vi.mock('../components/TaskInfoModal', () => ({
  default: () => null,
}));

vi.mock('../components/ProgressTaskInfoModal', () => ({
  default: () => null,
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: () => null,
}));

vi.mock('../components/media/LocalMediaThumbnail', () => ({
  default: () => null,
}));

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as {
    ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void };
  }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('FocusTimer visual contrast and display copy', () => {
  beforeEach(() => {
    localStorage.clear();

    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => void 0);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => void 0);

    const today = dayjs().format('YYYY-MM-DD');

    const db = {
      tasks: [
        {
          id: 't1',
          title: '任务一',
          status: 'todo',
          startDate: today,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      habits: [
        {
          id: 'h1',
          title: '习惯一',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: new Date().toISOString(),
        },
        {
          id: 'h2',
          title: '计次习惯',
          type: 'count',
          goal: 3,
          unit: '次',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: new Date().toISOString(),
        },
      ],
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
      settings: {
        focus: {
          defaultDuration: 25,
          allowManualEntry: true,
          sounds: { enabled: true, volume: 50 },
        },
      },
    };

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (db as Record<string, unknown>)[key] = value;
        return db;
      }),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders the ordinary focus page as a warm-white paper workstation', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    expect(await screen.findByTestId('focus-paper-scene')).toBeInTheDocument();

    expect(screen.getByText('今日专注')).toBeInTheDocument();
    expect(screen.getByTestId('focus-digits')).toBeInTheDocument();
    expect(screen.getByTestId('focus-stat-pill')).toBeInTheDocument();
    expect(screen.getByTestId('focus-dock-bar')).toBeInTheDocument();

    expect(screen.queryByText(/小贴士/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Lv\.2|经验值|120\/200/)).not.toBeInTheDocument();
  });

  it('uses Chinese labels in the display settings panel', () => {
    const baseProps = {
      clockHourCycle: '24h' as const,
      showClockSeconds: false,
      timeSize: 'normal' as const,
      floatingLayoutPreset: 'standard' as const,
      floatingShowTargetName: true,
      floatingWidth: 260,
      floatingHeight: 128,
      onClockModeChange: () => void 0,
      onClockHourCycleChange: () => void 0,
      onShowClockSecondsChange: () => void 0,
      onTimeSizeChange: () => void 0,
      onFontFamilyChange: () => void 0,
      onFloatingLayoutPresetChange: () => void 0,
      onFloatingShowTargetNameChange: () => void 0,
      onFloatingWidthChange: () => void 0,
      onFloatingHeightChange: () => void 0,
    };
    const { rerender } = render(
      <FocusTimerDisplayPanel
        {...baseProps}
        clockMode="timer"
        fontFamily="'JetBrains Mono', 'Roboto Mono', monospace"
      />,
    );

    expect(screen.getByText('字号')).toBeInTheDocument();
    expect(screen.getByText('字体')).toBeInTheDocument();
    expect(screen.getByText('显示')).toBeInTheDocument();
    expect(screen.getByText('时钟制式')).toBeInTheDocument();
    expect(screen.getByText('显示秒数')).toBeInTheDocument();
    expect(screen.getByText('悬浮窗版式')).toBeInTheDocument();
    expect(screen.getByText('悬浮窗任务名')).toBeInTheDocument();

    rerender(
      <FocusTimerDisplayPanel
        {...baseProps}
        clockMode="clock"
        clockHourCycle="12h"
        showClockSeconds
        timeSize="large"
        floatingLayoutPreset="bar"
        floatingShowTargetName={false}
        fontFamily="'Inter', 'Helvetica Neue', Arial, sans-serif"
      />,
    );

    expect(screen.getByText('时钟')).toBeInTheDocument();
    expect(screen.getByText('12 小时制')).toBeInTheDocument();
    expect(screen.getByText('特大')).toBeInTheDocument();
    expect(screen.getByText('横条')).toBeInTheDocument();
    expect(screen.getByText('系统')).toBeInTheDocument();

    rerender(
      <FocusTimerDisplayPanel
        {...baseProps}
        clockMode="both"
        timeSize="compact"
        floatingLayoutPreset="compact"
        fontFamily="'Georgia', 'Times New Roman', serif"
      />,
    );

    expect(screen.getByText('全部')).toBeInTheDocument();
    expect(screen.getAllByText('紧凑')).toHaveLength(2);
    expect(screen.getByText('衬线')).toBeInTheDocument();
    expect(screen.getByText('悬浮窗宽度')).toBeInTheDocument();
    expect(screen.getByText('悬浮窗高度')).toBeInTheDocument();
  });

  it('keeps ordinary page controls as visible shared icon buttons', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    expect(await screen.findByTestId('focus-progress-ring')).toHaveAttribute('data-surface', 'paper');
    expect(screen.queryByTestId('focus-control-dock')).not.toBeInTheDocument();
    const controls = screen.getByLabelText('专注控制');
    expect(within(controls).getByTestId('focus-primary-btn')).toHaveClass('focus-primary-btn');
    expect(within(controls).getByTitle('开始专注')).toBeInTheDocument();
    expect(within(controls).getByTitle('结束并记录')).toHaveClass('focus-ghost-btn');
  });

  it('switches to a paper fullscreen focus scene without greenhouse panels or date', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTitle('进入全屏专注'));

    expect(await screen.findByTestId('focus-fullscreen-scene')).toBeInTheDocument();
    expect(screen.queryByTestId('focus-paper-scene')).not.toBeInTheDocument();
    expect(screen.queryByTestId('focus-left-rail')).not.toBeInTheDocument();
    expect(screen.queryByText('成长预览')).not.toBeInTheDocument();
    expect(screen.queryByText(dayjs().format('YYYY-MM-DD'))).not.toBeInTheDocument();

    expect(screen.getByTestId('focus-fullscreen-digits')).toHaveTextContent('00:00');
    expect(screen.getByTestId('focus-fullscreen-scene')).toHaveAttribute('data-focus-background-source', '');

    // 决策 F-5：左抽屉退役，入口由底部控制坞 + 右上沉浸 hint 承接
    expect(screen.queryByTestId('focus-fullscreen-settings-drawer')).not.toBeInTheDocument();
    expect(screen.getByTestId('focus-dock-bar')).toBeInTheDocument();
    expect(screen.getByTitle('背景音设置')).toBeInTheDocument();
    expect(screen.getByTitle('背景图设置')).toBeInTheDocument();
    expect(screen.getByTitle('显示设置')).toBeInTheDocument();
    expect(screen.getByTestId('focus-immersive-hint')).toHaveTextContent('退出全屏 · Esc');

    const controls = screen.getByLabelText('专注控制');
    expect(within(controls).getByTitle('开始专注')).toBeInTheDocument();
    expect(within(controls).getByTitle('结束并记录')).toBeInTheDocument();
  });

  it('requests native window fullscreen and marks enter/exit transition states', async () => {
    const setWindowFullscreen = vi.fn(async (enabled: boolean) => enabled);
    (window as typeof window & { electronAPI?: Window['electronAPI'] }).electronAPI = {
      ...window.electronAPI,
      setWindowFullscreen,
    };

    const { container } = render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    const root = container.querySelector('.focus-timer-root') as HTMLElement;
    const enterButton = await screen.findByTitle('进入全屏专注');

    vi.useFakeTimers();
    fireEvent.click(enterButton);

    expect(setWindowFullscreen).toHaveBeenCalledWith(true);
    expect(root).toHaveAttribute('data-fullscreen-transition', 'entering');
    expect(screen.getByTestId('focus-fullscreen-scene')).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(360);
      await Promise.resolve();
    });

    expect(root).toHaveAttribute('data-fullscreen-transition', 'idle');

    fireEvent.click(screen.getByTestId('focus-immersive-hint'));
    expect(root).toHaveAttribute('data-fullscreen-transition', 'exiting');
    expect(setWindowFullscreen).not.toHaveBeenCalledWith(false);

    await act(async () => {
      vi.advanceTimersByTime(360);
      await Promise.resolve();
    });

    expect(setWindowFullscreen).toHaveBeenLastCalledWith(false);
    expect(screen.getByTestId('focus-paper-scene')).toBeInTheDocument();
  });

  it('defines enter and exit animations for the fullscreen scene transition', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusFullscreenSceneCss = readFileSync(
      'src/pages/focus-timer/FocusFullscreenScene.css',
      'utf8',
    );

    expect(focusFullscreenSceneCss).toContain('@keyframes focusFullscreenSceneEnter');
    expect(focusFullscreenSceneCss).toContain('@keyframes focusFullscreenSceneExit');
    expect(focusFullscreenSceneCss).toContain("data-fullscreen-transition='entering'");
    expect(focusFullscreenSceneCss).toContain("data-fullscreen-transition='exiting'");
  });

  it('defines paper legibility, single-shell panels, and unclipped background thumbnails', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusPrototypeCss = readFileSync(
      'src/pages/focus-timer/focus-prototype.css',
      'utf8',
    );
    const backgroundPanelSource = readFileSync(
      'src/pages/focus-timer/FocusTimerBackgroundPanel.tsx',
      'utf8',
    );

    expect(focusPrototypeCss).toContain(".focus-timer-panel[data-state='closing']");
    expect(focusPrototypeCss).toContain('.focus-topbar');
    expect(focusPrototypeCss).toContain('font-variant-numeric: tabular-nums');
    expect(focusPrototypeCss).toContain('.focus-canvas.has-photo-bg::before');
    expect(focusPrototypeCss).toContain('.focus-canvas.is-dark-surface');
    expect(focusPrototypeCss).toContain('.focus-background-panel__thumb-scroll');
    // 负向守卫：确认已删除的温室 CSS 变量不再出现。
    expect(focusPrototypeCss).not.toContain('var(--greenhouse-');
    expect(focusPrototypeCss).not.toContain('condensation');
    expect(backgroundPanelSource).toContain('focus-background-panel__thumb-scroll');
    expect(backgroundPanelSource).toContain('focus-background-panel__thumb-frame');
    expect(backgroundPanelSource).not.toContain('__legacy_disabled__');
  });

  it('mirrors prototype immersive sizes in the fullscreen scene stylesheet', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusFullscreenSceneCss = readFileSync(
      'src/pages/focus-timer/FocusFullscreenScene.css',
      'utf8',
    );

    expect(focusFullscreenSceneCss).toContain('clamp(290px, 42vmin, 388px)');
    expect(focusFullscreenSceneCss).toContain('clamp(58px, 8vmin, 82px)');
    expect(focusFullscreenSceneCss).toContain('padding: 28px 32px 96px');
    expect(focusFullscreenSceneCss).toContain('.focus-fullscreen-scene.is-dark-surface .focus-dock__bar');
    expect(focusFullscreenSceneCss).toContain('.focus-fullscreen-scene.has-photo-bg::before');
    expect(focusFullscreenSceneCss).not.toContain('--greenhouse-');
  });

  it('carries all fullscreen entries on the dock and the immersive hint (决策 F-5)', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusFullscreenSceneSource = readFileSync(
      'src/pages/focus-timer/FocusFullscreenScene.tsx',
      'utf8',
    );

    expect(focusFullscreenSceneSource).toContain('FocusDock');
    expect(focusFullscreenSceneSource).toContain('focus-immersive-hint');
    expect(focusFullscreenSceneSource).toContain('退出全屏 · Esc');
    expect(focusFullscreenSceneSource).not.toContain('focus-fullscreen-settings-drawer');
    expect(focusFullscreenSceneSource).not.toContain('展开设置抽屉');
  });

  it('CALFOC-8: exits focus fullscreen when OS leave-full-screen fires and shows toast without toggling floating window on fullscreen PiP click', async () => {
    let fullscreenListener: ((isFullscreen: boolean) => void) | null = null;
    const unsubscribeFullscreen = vi.fn();
    const setWindowFullscreen = vi.fn(async (enabled: boolean) => enabled);
    const focusFloatingToggle = vi.fn(async () => true);
    const focusFloatingShow = vi.fn(async () => true);
    const onFullscreenChange = vi.fn();

    (window as typeof window & { electronAPI?: Window['electronAPI'] }).electronAPI = {
      ...window.electronAPI,
      setWindowFullscreen,
      onFullscreenChange: vi.fn((cb: (isFullscreen: boolean) => void) => {
        fullscreenListener = cb;
        return unsubscribeFullscreen;
      }),
      focusFloatingToggle,
      focusFloatingShow,
    };

    render(
      <AntdApp>
        <FocusTimer onFullscreenChange={onFullscreenChange} />
      </AntdApp>,
    );

    const enterButton = await screen.findByTitle('进入全屏专注');
    vi.useFakeTimers();
    fireEvent.click(enterButton);

    expect(screen.getByTestId('focus-fullscreen-scene')).toBeInTheDocument();
    expect(onFullscreenChange).toHaveBeenCalledWith(true);

    // Clicking PiP while in fullscreen must NOT call focusFloatingToggle/Show and must show feedback toast
    fireEvent.click(screen.getByTestId('focus-dock-pip'));
    expect(focusFloatingToggle).not.toHaveBeenCalled();
    expect(focusFloatingShow).not.toHaveBeenCalled();
    expect(screen.getByTestId('focus-fullscreen-toast')).toHaveTextContent('全屏沉浸模式下暂不支持打开悬浮窗');

    // Finish entering transition
    await act(async () => {
      vi.advanceTimersByTime(360);
      await Promise.resolve();
    });

    // OS exits fullscreen (e.g. F11): FocusTimer exits immersive mode and notifies parent to restore sidebar/titlebar
    expect(fullscreenListener).toBeTruthy();
    act(() => {
      fullscreenListener?.(false);
    });
    await act(async () => {
      vi.advanceTimersByTime(360);
      await Promise.resolve();
    });

    expect(screen.getByTestId('focus-paper-scene')).toBeInTheDocument();
    expect(onFullscreenChange).toHaveBeenLastCalledWith(false);
    expect(unsubscribeFullscreen).toHaveBeenCalledTimes(1);
  });

  it('FOC-11: defines dark-surface contrast overrides for Display panel sliders, InputNumbers, and unchecked switches in Light Mode photo backdrops', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusPrototypeCss = readFileSync(
      'src/pages/focus-timer/focus-prototype.css',
      'utf8',
    );

    expect(focusPrototypeCss).toContain(".focus-timer-panel[data-dark-surface='true'] .ant-slider .ant-slider-rail");
    expect(focusPrototypeCss).toContain(".focus-timer-panel[data-dark-surface='true'] .focus-display-size-ctrl .ant-input-number");
    expect(focusPrototypeCss).toContain(".focus-timer-panel[data-dark-surface='true'] .lm-ds-switch:not(.lm-ds-switch--checked)");
  });
});
