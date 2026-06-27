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

  it('renders the ordinary focus page as a light greenhouse workstation', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    expect(await screen.findByTestId('focus-greenhouse-scene')).toBeInTheDocument();

    const title = screen.getByText('专注时刻');
    expect(title).toBeInTheDocument();
    const subtitle = screen.getByText('保持专注，成就更好的自己');
    expect(subtitle).toBeInTheDocument();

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

    expect(screen.getByText('显示内容')).toBeInTheDocument();
    expect(screen.getByText('计时器')).toBeInTheDocument();
    expect(screen.getByText('时钟制式')).toBeInTheDocument();
    expect(screen.getByText('显示秒数')).toBeInTheDocument();
    expect(screen.getByText('时间字号')).toBeInTheDocument();
    expect(screen.getByText('等宽字体')).toBeInTheDocument();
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
    expect(screen.getByText('放大')).toBeInTheDocument();
    expect(screen.getByText('横条')).toBeInTheDocument();
    expect(screen.getByText('现代无衬线')).toBeInTheDocument();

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
    expect(screen.getByText('经典衬线')).toBeInTheDocument();
    expect(screen.getByText('悬浮窗宽度')).toBeInTheDocument();
    expect(screen.getByText('悬浮窗高度')).toBeInTheDocument();
  });

  it('keeps ordinary page controls as visible shared icon buttons', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    expect(await screen.findByTestId('focus-timer-ring')).toHaveAttribute(
      'data-figma-asset-name',
      'mpnkv0zl-z71efwx.svg',
    );
    expect(screen.queryByTestId('focus-control-dock')).not.toBeInTheDocument();
    const controls = screen.getByLabelText('专注控制');
    expect(within(controls).getByTitle('切换下一首背景音')).toHaveClass('focus-control-buttons__button');
    expect(within(controls).getByTitle('开始专注')).toHaveClass('focus-control-buttons__button');
    expect(within(controls).getByTitle('结束专注')).toHaveClass('focus-control-buttons__button');
  });

  it('switches to a white high-contrast fullscreen focus scene without greenhouse panels or date', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTitle('进入全屏'));

    expect(await screen.findByTestId('focus-fullscreen-scene')).toBeInTheDocument();
    expect(screen.queryByTestId('focus-greenhouse-scene')).not.toBeInTheDocument();
    expect(screen.queryByTestId('focus-goal-card')).not.toBeInTheDocument();
    expect(screen.queryByText('成长预览')).not.toBeInTheDocument();
    expect(screen.queryByText(dayjs().format('YYYY-MM-DD'))).not.toBeInTheDocument();

    expect(screen.getByText('专注时刻')).toHaveStyle({ color: '#f7fff2' });
    expect(screen.getByText('00:00')).toHaveStyle({ color: '#f7fff2' });

    expect(screen.queryByTitle('背景音设置')).not.toBeInTheDocument();
    expect(screen.queryByTitle('背景图设置')).not.toBeInTheDocument();
    expect(screen.queryByTitle('显示设置')).not.toBeInTheDocument();
    expect(screen.getByTitle('退出全屏')).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('展开设置抽屉'));

    const tools = await screen.findByLabelText('专注设置');
    expect(screen.getByTestId('focus-fullscreen-settings-drawer')).toHaveAttribute('data-placement', 'left');
    expect(screen.getByTestId('focus-fullscreen-settings-drawer')).toHaveAttribute('data-orientation', 'horizontal');
    expect(within(tools).queryByText(/音|景|显|退/)).not.toBeInTheDocument();
    expect(within(tools).getByTitle('背景音设置')).toBeInTheDocument();
    expect(within(tools).getByTitle('背景图设置')).toBeInTheDocument();
    expect(within(tools).getByTitle('显示设置')).toBeInTheDocument();
    expect(within(tools).queryByTitle('退出全屏')).not.toBeInTheDocument();
    expect(within(tools).getAllByRole('button')).toHaveLength(3);
    const controls = screen.getByLabelText('专注控制');
    expect(controls).toHaveClass('focus-control-buttons');
    expect(within(controls).queryByText(/下一首|开始专注|暂停计时|继续专注|结束/)).not.toBeInTheDocument();
    expect(within(controls).getByTitle('切换下一首背景音')).toBeInTheDocument();
    expect(within(controls).getByTitle('开始专注')).toBeInTheDocument();
    expect(within(controls).getByTitle('结束专注')).toBeInTheDocument();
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
    const enterButton = await screen.findByTitle('进入全屏');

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

    fireEvent.click(screen.getByTitle('退出全屏'));
    expect(root).toHaveAttribute('data-fullscreen-transition', 'exiting');
    expect(setWindowFullscreen).not.toHaveBeenCalledWith(false);

    await act(async () => {
      vi.advanceTimersByTime(360);
      await Promise.resolve();
    });

    expect(setWindowFullscreen).toHaveBeenLastCalledWith(false);
    expect(screen.getByTestId('focus-greenhouse-scene')).toBeInTheDocument();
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

  it('defines lightweight legibility, single-shell popovers, and unclipped background thumbnails', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusGardenCss = readFileSync(
      'src/pages/focus-timer/FocusTimerGardenScene.css',
      'utf8',
    );
    const focusControlsCss = readFileSync(
      'src/pages/focus-timer/FocusControlButtons.css',
      'utf8',
    );
    const backgroundPanelSource = readFileSync(
      'src/pages/focus-timer/FocusTimerBackgroundPanel.tsx',
      'utf8',
    );

    expect(focusGardenCss).toContain('.focus-main-card::before');
    expect(focusGardenCss).toContain('.focus-main-card::after');
    expect(focusGardenCss).toContain('focusCardGrainShift');
    expect(focusGardenCss).toContain('@keyframes focusSettingsPanelIn');
    expect(focusGardenCss).toContain('@keyframes focusSettingsPanelOut');
    expect(focusGardenCss).toContain(".focus-timer-panel[data-state='closing']");
    expect(focusGardenCss).toContain('.focus-main-card__mode-area');
    expect(focusGardenCss).toContain('.focus-main-card__ring-wrap::before');
    expect(focusGardenCss).toContain('text-shadow');
    expect(focusGardenCss).toContain('overflow: visible');
    expect(focusGardenCss).toContain('var(--focus-glass-condensation-mist)');
    expect(focusGardenCss).toContain('var(--greenhouse-stone-top-offset)');
    const titleShadowBlock = focusGardenCss.match(
      /\.focus-main-card__timer-copy h2\s*\{[^}]*\}/,
    )?.[0] ?? '';
    const subtitleShadowBlock = focusGardenCss.match(
      /\.focus-main-card__timer-copy p\s*\{[^}]*\}/,
    )?.[0] ?? '';
    expect(titleShadowBlock).toContain('color: #fff');
    expect(subtitleShadowBlock).toContain('color: rgba(255, 255, 255, 0.92)');
    expect(titleShadowBlock).toContain('0 2px 3px rgba(0, 0, 0, 0.74)');
    expect(titleShadowBlock).toContain('0 12px 24px rgba(0, 0, 0, 0.32)');
    expect(subtitleShadowBlock).toContain('0 1px 2px rgba(0, 0, 0, 0.72)');
    expect(subtitleShadowBlock).toContain('0 10px 20px rgba(0, 0, 0, 0.3)');
    expect(focusControlsCss).toContain('.focus-control-buttons__button');
    expect(focusControlsCss).toContain('.focus-control-buttons__button::after');
    expect(focusControlsCss).toContain("[data-unavailable='true']");
    expect(focusControlsCss).not.toContain(".focus-control-buttons__button[aria-disabled='true']");
    expect(focusControlsCss).toContain('drop-shadow(0 12px 22px rgba(43, 76, 35, 0.24))');
    expect(focusControlsCss).toContain('#edf5d5');
    expect(backgroundPanelSource).toContain('focus-background-panel__thumb-scroll');
    expect(backgroundPanelSource).toContain('focus-background-panel__thumb-frame');
    expect(backgroundPanelSource).not.toContain('__legacy_disabled__');
  });

  it('keeps fullscreen selection text shadows from being clipped by the ellipsis container', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusFullscreenSceneCss = readFileSync(
      'src/pages/focus-timer/FocusFullscreenScene.css',
      'utf8',
    );
    const focusFullscreenSceneSource = readFileSync(
      'src/pages/focus-timer/FocusFullscreenScene.tsx',
      'utf8',
    );

    expect(focusFullscreenSceneSource).toContain('focus-fullscreen-scene__selection-text');
    expect(focusFullscreenSceneCss).toContain('.focus-fullscreen-scene__selection-text');
    const selectionBlock = focusFullscreenSceneCss.match(
      /\.focus-fullscreen-scene__selection\s*\{[^}]*\}/,
    )?.[0] ?? '';
    const selectionTextBlock = focusFullscreenSceneCss.match(
      /\.focus-fullscreen-scene__selection-text\s*\{[^}]*\}/,
    )?.[0] ?? '';
    expect(selectionBlock).not.toContain('overflow: hidden');
    expect(selectionBlock).not.toContain('border:');
    expect(selectionBlock).not.toContain('background:');
    expect(selectionBlock).not.toContain('backdrop-filter:');
    expect(selectionBlock).not.toContain('box-shadow:');
    expect(selectionBlock).toContain('text-shadow: none');
    expect(selectionBlock).toContain('padding: 0 6px 14px');
    expect(selectionBlock).toContain('filter:');
    expect(selectionBlock).toContain('drop-shadow');
    expect(selectionTextBlock).toContain('overflow: hidden');
    expect(selectionTextBlock).not.toContain('filter:');
    expect(selectionTextBlock).not.toContain('text-shadow:');
  });

  it('defines a left fold-out fullscreen settings drawer with enter and exit motion states', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusFullscreenSceneCss = readFileSync(
      'src/pages/focus-timer/FocusFullscreenScene.css',
      'utf8',
    );
    const focusFullscreenSceneSource = readFileSync(
      'src/pages/focus-timer/FocusFullscreenScene.tsx',
      'utf8',
    );

    expect(focusFullscreenSceneSource).toContain('focus-fullscreen-scene__settings-drawer');
    expect(focusFullscreenSceneSource).toContain('focus-fullscreen-scene__exit-button');
    expect(focusFullscreenSceneSource).toContain('展开设置抽屉');
    expect(focusFullscreenSceneSource).toContain('收起设置抽屉');
    expect(focusFullscreenSceneCss).toContain('.focus-fullscreen-scene__settings-drawer');
    expect(focusFullscreenSceneCss).toContain(".focus-fullscreen-scene__settings-drawer[data-state='open']");
    expect(focusFullscreenSceneCss).toContain(".focus-fullscreen-scene__settings-drawer[data-state='closing']");
    expect(focusFullscreenSceneCss).toContain('left: 28px');
    expect(focusFullscreenSceneCss).toContain('flex-direction: row');
    expect(focusFullscreenSceneCss).toContain('@keyframes focusFullscreenSettingsDrawerIn');
    expect(focusFullscreenSceneCss).toContain('@keyframes focusFullscreenSettingsDrawerOut');
  });

});
