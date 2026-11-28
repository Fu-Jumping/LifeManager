import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import type {
  FocusAchievementView,
  FocusHabitView,
  FocusRecentRecordView,
  FocusSelection,
  FocusTargetsActions,
  FocusTaskView,
  UseFocusTimerControllerResult,
  UseFocusTimerMediaResult,
  UseFocusRecordsResult,
  UseFocusTargetsResult,
} from './types';
import { FocusContentPicker } from './FocusContentPicker';
import { FocusGoalCard } from './FocusGoalCard';
import { FocusGrowthPanel } from './FocusGrowthPanel';
import { FocusFullscreenScene } from './FocusFullscreenScene';
import { FocusTimerGardenScene } from './FocusTimerGardenScene';
import { FocusMainCard } from './FocusMainCard';
import type { FocusTimeDisplayState } from './focusDisplaySettings';

const createController = (
  overrides: Partial<UseFocusTimerControllerResult['state']> = {},
): UseFocusTimerControllerResult => ({
  state: {
    mode: 'stopwatch',
    customMinutes: 25,
    hasStarted: false,
    isActive: false,
    timeSeconds: 0,
    initialTimeSeconds: 0,
    startedAtMs: null,
    elapsedMs: 0,
    displayTime: '00:00',
    statusLabel: '未开始',
    modeStatusLabel: '正计时 · 未开始',
    status: 'idle',
    selection: null,
    canStart: false,
    ...overrides,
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

const createMedia = (overrides: Partial<UseFocusTimerMediaResult> = {}): UseFocusTimerMediaResult => ({
  audioRef: React.createRef<HTMLAudioElement>(),
  backgrounds: [
    {
      id: 'default-focus-plant-background',
      name: '植物温室',
      path: '/src/assets/figma-greenhouse/focus/focustimerbackground.png',
    },
  ],
  noises: [],
  currentBg: null,
  currentNoise: null,
  isPlayingNoise: false,
  volume: 50,
  audioMode: 'single',
  bgMode: 'static',
  bgTimerInterval: 1,
  cardOpacity: 80,
  selectedAtmosphereBackgroundUrl: null,
  makeThumbUrl: vi.fn((src: string) => src),
  setCurrentBg: vi.fn(),
  setCurrentNoise: vi.fn(),
  setVolume: vi.fn(),
  setAudioMode: vi.fn(),
  setBgMode: vi.fn(),
  setBgTimerInterval: vi.fn(),
  setCardOpacity: vi.fn(),
  startNoise: vi.fn(),
  pauseNoise: vi.fn(),
  playNoise: vi.fn(),
  nextTrack: vi.fn(),
  randomBackground: vi.fn(),
  randomNoise: vi.fn(),
  importMedia: vi.fn(async () => void 0),
  removeBackground: vi.fn(),
  removeNoise: vi.fn(),
  ...overrides,
});

const createTimeDisplay = (
  overrides: Partial<FocusTimeDisplayState> = {},
): FocusTimeDisplayState => ({
  primaryText: '00:00',
  secondaryText: null,
  statusText: '未开始',
  modeStatusText: '正计时 · 未开始',
  clockText: '14:05',
  clockMode: 'timer',
  fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
  timeSize: 'normal',
  ...overrides,
});

const achievements: FocusAchievementView[] = [
  {
    key: 'sprout',
    title: '专注新芽',
    threshold: 10,
    unlocked: true,
    progressText: '已解锁',
    assetName: 'mpnkv0zu-giaj6in.png',
  },
  {
    key: 'growth',
    title: '成长之叶',
    threshold: 50,
    unlocked: false,
    progressText: '10/50',
    assetName: 'mpnkv0zu-jjjualy.png',
  },
  {
    key: 'bloom',
    title: '繁花似锦',
    threshold: 100,
    unlocked: false,
    progressText: '10/100',
    assetName: 'mpnkv0zu-qggw76n.png',
  },
];

const createTaskView = (overrides: Partial<FocusTaskView> = {}): FocusTaskView => ({
  id: 'task-1',
  title: '写计划',
  timeLabel: '09:00 - 10:00',
  completed: false,
  sourceTask: {
    id: 'task-1',
    title: '写计划',
    status: 'todo',
    planDate: '2026-05-27',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-05-27T08:00:00.000Z',
    updatedAt: '2026-05-27T08:00:00.000Z',
  },
  ...overrides,
});

const createHabitView = (overrides: Partial<FocusHabitView> = {}): FocusHabitView => ({
  id: 'habit-1',
  title: '阅读',
  type: 'boolean',
  unit: '次',
  goal: 1,
  currentValue: 0,
  completed: false,
  sourceHabit: {
    id: 'habit-1',
    title: '阅读',
    type: 'boolean',
    unit: '次',
    goal: 1,
    frequency: { type: 'daily' },
    archived: false,
    createdAt: '2026-05-20T08:00:00.000Z',
  },
  ...overrides,
});

const createRecentRecord = (index: number): FocusRecentRecordView => ({
  id: `record-${index}`,
  date: `2026-05-${20 + index}`,
  label: `专注记录 ${index}`,
  duration: 25,
  plantAssetName: ([
    'mpnkv0zu-vhh5w3e.png',
    'mpnkv0zu-fu4329x.png',
    'mpnkv0zu-d1w8whw.png',
    'mpnkv0zu-v4qpckq.png',
  ] as const)[index % 4],
  log: {
    id: `record-${index}`,
    date: `2026-05-${20 + index}`,
    startTime: '09:00',
    endTime: '09:25',
    duration: 25,
    tag: `专注记录 ${index}`,
  },
});

const createTargetActions = (): FocusTargetsActions => ({
  setActiveTab: vi.fn(),
  completeTask: vi.fn(async () => void 0),
  openTaskDetail: vi.fn(),
  startTaskFocus: vi.fn(),
  toggleBooleanHabit: vi.fn(async () => void 0),
  incrementCountHabit: vi.fn(async () => void 0),
  startHabitFocus: vi.fn(),
});

const createTargetsResult = (actions = createTargetActions()): UseFocusTargetsResult => ({
  state: {
    tasks: [createTaskView()],
    habits: [createHabitView()],
    activeTab: 'tasks',
    dbLoaded: true,
  },
  actions,
  refreshTargets: vi.fn(async () => void 0),
  raw: {
    tasks: [],
    habits: [],
    habitRecords: [],
  },
});

const createRecordsResult = (): UseFocusRecordsResult => ({
  focusLogs: [],
  recentRecords: [createRecentRecord(1)],
  completedFocusCount: 10,
  achievements,
  refreshFocusRecords: vi.fn(async () => void 0),
});

const renderRightCard = (
  selection: FocusSelection = { type: 'task', taskId: 'task-1', label: '写计划' },
  controller = createController({ selection, canStart: Boolean(selection) }),
  options: { onStartUnavailable?: () => void; timeDisplay?: FocusTimeDisplayState } = {},
) => {
  const onOpenAudioPanel = vi.fn();
  const onOpenBackgroundPanel = vi.fn();
  const onOpenDisplayPanel = vi.fn();
  const onFullscreen = vi.fn();
  const onSelectionChange = vi.fn();
  const media = createMedia();
  const timeDisplay = options.timeDisplay ?? createTimeDisplay({
    primaryText: controller.state.displayTime,
    statusText: controller.state.statusLabel,
    modeStatusText: controller.state.modeStatusLabel,
  });

  const renderResult = render(
    <FocusMainCard
      controller={controller}
      media={media}
      timeDisplay={timeDisplay}
      activeSettingsPanel={null}
      onStartUnavailable={options.onStartUnavailable}
      onOpenAudioPanel={onOpenAudioPanel}
      onOpenBackgroundPanel={onOpenBackgroundPanel}
      onOpenDisplayPanel={onOpenDisplayPanel}
      onFullscreen={onFullscreen}
      contentPicker={(
        <FocusContentPicker
          selection={selection}
          tasks={[{ id: 'task-1', title: '写计划' }]}
          habits={[{ id: 'habit-1', title: '阅读' }]}
          disabled={false}
          onChange={onSelectionChange}
        />
      )}
      growthPanel={(
        <FocusGrowthPanel
          completedFocusCount={10}
          achievements={achievements}
          selection={selection}
        />
      )}
    />,
  );

  return {
    ...renderResult,
    controller,
    media,
    onOpenAudioPanel,
    onOpenBackgroundPanel,
    onOpenDisplayPanel,
    onFullscreen,
    onSelectionChange,
  };
};

describe('FocusTimer paper scene right card', () => {
  it('renders the shared display result instead of the raw controller display time', () => {
    renderRightCard(
      { type: 'task', taskId: 'task-1', label: '写计划' },
      createController({
        displayTime: '05:09',
        modeStatusLabel: '正计时 · 专注中',
        statusLabel: '专注中',
        selection: { type: 'task', taskId: 'task-1', label: '写计划' },
        canStart: true,
      }),
      {
        timeDisplay: createTimeDisplay({
          primaryText: '14:05',
          secondaryText: '05:09',
          statusText: '专注中',
          modeStatusText: '时钟 · 专注中',
          clockMode: 'clock',
          fontFamily: "'Georgia', 'Times New Roman', serif",
          timeSize: 'large',
        }),
      },
    );

    const timeNode = document.querySelector('.focus-main-card__time') as HTMLElement;
    const secondaryNode = document.querySelector('.focus-main-card__secondary-time') as HTMLElement;

    expect(timeNode).toHaveTextContent('14:05');
    expect(timeNode).not.toHaveTextContent('05:09');
    expect(timeNode).toHaveAttribute('data-time-size', 'large');
    expect(timeNode.style.fontFamily).toContain('Georgia');
    expect(secondaryNode).toHaveTextContent('05:09');
    expect(screen.getByText('时钟 · 专注中')).toBeInTheDocument();
  });

  it('renders the paper scene root without any shared greenhouse background or decor', () => {
    render(
      <FocusTimerGardenScene
        controller={createController({ selection: { type: 'task', taskId: 'task-1', label: '写计划' }, canStart: true })}
        media={createMedia()}
        timeDisplay={createTimeDisplay()}
        targets={createTargetsResult()}
        records={createRecordsResult()}
        allowManualEntry={false}
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onFullscreen={vi.fn()}
      />,
    );

    const scene = screen.getByTestId('focus-greenhouse-scene');
    expect(scene).toHaveAttribute('data-surface', 'paper');
    expect(scene).toHaveAttribute('data-background-source', 'none');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect((scene as HTMLElement).style.backgroundImage).toBe('');
    expect(scene.querySelectorAll('[data-figma-asset-name]')).toHaveLength(0);
    expect(screen.getByTestId('focus-goal-card')).toBeInTheDocument();
    expect(screen.getByTestId('focus-main-card')).toBeInTheDocument();
    expect(screen.queryByText(/小贴士/)).not.toBeInTheDocument();
  });

  it('keeps the paper workbench grid inside the 1180px visual QA viewport', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusGardenCss = readFileSync(
      'src/pages/focus-timer/FocusTimerGardenScene.css',
      'utf8',
    );
    const sceneBlock = focusGardenCss.match(/\.focus-greenhouse-scene\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
    const sceneContentBlock = focusGardenCss.match(
      /\.focus-greenhouse-scene__content\s*\{[\s\S]*?\n\}/,
    )?.[0] ?? '';

    expect(sceneBlock).toContain('background: var(--lm-paper-bg, #FBF9F6)');
    expect(sceneBlock).toContain('animation: focus-paper-enter');
    expect(sceneBlock).not.toContain('backdrop-filter');
    expect(sceneBlock).not.toContain('--greenhouse-');
    expect(sceneBlock).toContain('--focus-paper-gutter: 16px');
    expect(sceneBlock).toContain('--focus-paper-max-width: 1500px');
    expect(sceneContentBlock).toContain('width: min(calc(100% - (var(--focus-paper-gutter) * 2)), var(--focus-paper-max-width))');
    expect(sceneContentBlock).not.toContain('minmax(700px, 1fr)');
    expect(focusGardenCss).toContain('grid-template-columns: minmax(0, 1fr) minmax(240px, 280px)');
  });

  it('keeps every focus surface flat paper without glass, condensation, or greenhouse textures', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusGardenCss = readFileSync(
      'src/pages/focus-timer/FocusTimerGardenScene.css',
      'utf8',
    );

    expect(focusGardenCss).not.toContain('backdrop-filter');
    expect(focusGardenCss).not.toContain('condensation');
    expect(focusGardenCss).not.toContain('--greenhouse-');
    expect(focusGardenCss).not.toContain('text-shadow');
    expect(focusGardenCss).not.toContain('figma');
    expect(focusGardenCss).toContain('background: var(--focus-paper-surface)');

    const mainCardBlock = focusGardenCss.match(/^\.focus-main-card \{[\s\S]*?\n\}/m)?.[0] ?? '';
    const goalShellBlock = focusGardenCss.match(/^\.focus-goal-card__shell \{[\s\S]*?\n\}/m)?.[0] ?? '';
    const sidePanelBlock = focusGardenCss.match(/^\.focus-main-card__side-panel \{[\s\S]*?\n\}/m)?.[0] ?? '';

    expect(mainCardBlock).toContain('border-radius: var(--focus-paper-radius)');
    expect(goalShellBlock).toContain('border-radius: var(--focus-paper-radius)');
    expect(sidePanelBlock).toContain('border-radius: var(--focus-paper-radius)');
    expect(sidePanelBlock).toContain('scrollbar-gutter: stable');
  });

  it('renders no greenhouse decor images inside the focus scene', () => {
    render(
      <FocusTimerGardenScene
        controller={createController({ selection: { type: 'task', taskId: 'task-1', label: '写计划' }, canStart: true })}
        media={createMedia()}
        timeDisplay={createTimeDisplay()}
        targets={createTargetsResult()}
        records={createRecordsResult()}
        allowManualEntry={false}
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onFullscreen={vi.fn()}
      />,
    );

    const scene = screen.getByTestId('focus-greenhouse-scene');
    expect(scene.querySelector('.focus-greenhouse-scene__decor')).toBeNull();
    expect(scene.querySelector('.focus-goal-card__decor')).toBeNull();
    expect(scene.querySelectorAll('img')).toHaveLength(0);
  });

  it('uses flat paper feedback for ordinary Focus controls', async () => {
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

    expect(focusGardenCss).not.toContain('::after');
    expect(focusGardenCss).toContain('.focus-main-card__tool-button[aria-pressed=\'true\']');
    expect(focusGardenCss).toContain('.focus-mode-pill__option.is-active');
    expect(focusControlsCss).toContain('.focus-control-buttons__button::after');
    expect(focusControlsCss).toContain('.focus-control-buttons__button:not(:disabled):active::after');
    expect(focusControlsCss).not.toContain('backdrop-filter');
  });

  it('keeps the default card paper and applies an actively selected background image', () => {
    const { rerender } = renderRightCard();
    const defaultCard = screen.getByTestId('focus-main-card');
    expect(defaultCard.style.backgroundImage).toBe('');
    expect(defaultCard).toHaveAttribute('data-focus-background-asset', 'none');
    expect(screen.getByTestId('focus-timer-ring')).toHaveAttribute('data-surface', 'paper');
    expect(screen.queryByTestId('focus-control-dock')).not.toBeInTheDocument();
    expect(screen.queryByText(/Lv\.2|经验值|120\/200/)).not.toBeInTheDocument();

    const media = createMedia({
      selectedAtmosphereBackgroundUrl: '/media/my-focus.jpg',
      currentBg: 'my-focus',
    });
    rerender(
      <FocusMainCard
        controller={createController({ selection: { type: 'task', taskId: 'task-1', label: '写计划' }, canStart: true })}
        media={media}
        timeDisplay={createTimeDisplay()}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onFullscreen={vi.fn()}
        contentPicker={null}
        growthPanel={null}
      />,
    );
    const overridden = screen.getByTestId('focus-main-card');
    expect(overridden.style.backgroundImage).toContain('/media/my-focus.jpg');
    expect(overridden).toHaveAttribute('data-focus-background-asset', 'custom');
  });

  it('collapses and restores the right sidebar without removing the timer stage', () => {
    renderRightCard();

    const mainCard = screen.getByTestId('focus-main-card');
    const sidePanel = screen.getByTestId('focus-main-card-side-panel');
    const toggle = screen.getByRole('button', { name: '隐藏右侧栏' });

    expect(mainCard).toHaveAttribute('data-side-panel-state', 'expanded');
    expect(sidePanel).toHaveAttribute('aria-hidden', 'false');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(toggle);

    expect(mainCard).toHaveAttribute('data-side-panel-state', 'collapsed');
    expect(mainCard).toHaveClass('is-side-panel-collapsed');
    expect(sidePanel).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('button', { name: '展开右侧栏' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('专注时刻')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开右侧栏' }));

    expect(mainCard).toHaveAttribute('data-side-panel-state', 'expanded');
    expect(sidePanel).toHaveAttribute('aria-hidden', 'false');
  });

  it('keeps the right side card on stable responsive layout and scroll boundaries', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusGardenCss = readFileSync(
      'src/pages/focus-timer/FocusTimerGardenScene.css',
      'utf8',
    );
    const sidePanelBlock = focusGardenCss.match(/\.focus-main-card__side-panel\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
    const pickerBlock = focusGardenCss.match(/\.focus-content-picker\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
    const pickerListBlock = focusGardenCss.match(/\.focus-content-picker__list\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
    const growthPanelBlock = focusGardenCss.match(/\.focus-growth-panel\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
    const previewBlock = focusGardenCss.match(/\.focus-growth-panel__preview\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
    const previewCopyBlock = focusGardenCss.match(/\.focus-growth-panel__preview-copy\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
    const achievementsBlock = focusGardenCss.match(/\.focus-growth-panel__achievements\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
    const achievementListBlock = focusGardenCss.match(/\.focus-growth-panel__achievement-list\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
    const quoteBlock = focusGardenCss.match(/\.focus-growth-panel__quote\s*\{[\s\S]*?\n\}/)?.[0] ?? '';

    expect(sidePanelBlock).toContain('min-height: 0');
    expect(sidePanelBlock).toContain('height: calc(100% - 16px)');
    expect(sidePanelBlock).toContain('scrollbar-gutter: stable');
    expect(sidePanelBlock).not.toContain('max-height: calc(100% - 34px)');

    expect(pickerBlock).toContain('flex: 0 0 auto');
    expect(pickerBlock).toContain('min-height: clamp(136px, 20vh, 168px)');
    expect(pickerListBlock).toContain('min-height: 0');
    expect(pickerListBlock).toContain('max-height: clamp(72px, 13vh, 128px)');
    expect(pickerListBlock).not.toContain('max-height: 104px');

    expect(growthPanelBlock).toContain('overflow: visible');
    expect(previewBlock).toContain('grid-template-columns: minmax(0, 1fr) auto');
    expect(previewBlock).toContain('overflow: hidden');
    expect(previewCopyBlock).toContain('min-width: 0');
    expect(achievementsBlock).not.toContain('background-image');
    expect(achievementListBlock).toContain('gap: clamp(5px, 0.8vh, 8px)');
    expect(quoteBlock).not.toContain('margin: auto 0 0');
    expect(quoteBlock).toContain('margin: 0');
  });

  it('keeps the right side card compact enough for low-height desktop windows', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusGardenCss = readFileSync(
      'src/pages/focus-timer/FocusTimerGardenScene.css',
      'utf8',
    );
    const mediumCompactBlock = focusGardenCss.match(
      /@media \(max-height: 940px\) \{[\s\S]*?\n\}/,
    )?.[0] ?? '';
    const compactBlock = focusGardenCss.match(
      /@media \(max-height: 820px\) \{[\s\S]*?\n\}/,
    )?.[0] ?? '';

    expect(mediumCompactBlock).toContain('.focus-content-picker');
    expect(mediumCompactBlock).toContain('min-height: 148px');
    expect(mediumCompactBlock).toContain('.focus-growth-panel__preview');
    expect(mediumCompactBlock).toContain('min-height: 88px');
    expect(mediumCompactBlock).toContain('.focus-growth-panel__quote');
    expect(mediumCompactBlock).toContain('white-space: nowrap');
    expect(compactBlock).toContain('.focus-content-picker');
    expect(compactBlock).toContain('min-height: 124px');
    expect(compactBlock).toContain('.focus-growth-panel__preview');
    expect(compactBlock).toContain('min-height: 76px');
    expect(compactBlock).toContain('.focus-growth-panel__achievement svg');
    expect(compactBlock).toContain('width: 24px');
    expect(compactBlock).toContain('.focus-growth-panel__quote');
    expect(compactBlock).toContain('white-space: nowrap');
    expect(compactBlock).toContain('text-overflow: ellipsis');
  });

  it('exposes top tool buttons and uses shared visible control buttons with real actions', () => {
    const { onOpenAudioPanel, onOpenBackgroundPanel, onOpenDisplayPanel, controller, media } = renderRightCard();

    const topTools = screen.getByLabelText('专注设置');
    const toolButtons = within(topTools).getAllByRole('button');

    expect(toolButtons).toHaveLength(5);
    toolButtons.forEach((button) => {
      expect(button).toHaveClass('focus-main-card__tool-button');
      expect(button).not.toHaveClass('focus-main-card__tool-button--figma-shell');
    });

    fireEvent.click(screen.getByTitle('背景音设置'));
    fireEvent.click(screen.getByTitle('背景图设置'));
    fireEvent.click(screen.getByTitle('显示设置'));
    fireEvent.click(screen.getByTitle('打开悬浮窗'));
    fireEvent.click(screen.getByTitle('切换下一首背景音'));
    fireEvent.click(screen.getByTitle('开始专注'));
    fireEvent.click(screen.getByTitle('结束专注'));

    expect(onOpenAudioPanel).toHaveBeenCalled();
    expect(onOpenBackgroundPanel).toHaveBeenCalled();
    expect(onOpenDisplayPanel).toHaveBeenCalled();
    expect(controller.toggleFloating).toHaveBeenCalled();
    expect(media.nextTrack).toHaveBeenCalled();
    expect(controller.start).toHaveBeenCalled();
    expect(controller.requestStop).not.toHaveBeenCalled();
    expect(screen.getByTitle('开始专注')).toHaveClass('focus-control-buttons__button');
    expect(screen.getByTitle('开始专注')).not.toHaveClass('focus-main-card__control-hit-area');
    expect(screen.queryByTestId('focus-control-dock')).not.toBeInTheDocument();
  });

  it('uses the same shared focus control button surface in fullscreen mode', () => {
    const controller = createController({
      hasStarted: true,
      isActive: true,
      selection: { type: 'task', taskId: 'task-1', label: '写计划' },
      canStart: true,
    });
    const media = createMedia();

    render(
      <FocusFullscreenScene
        controller={controller}
        media={media}
        timeDisplay={createTimeDisplay({
          primaryText: '14:05',
          secondaryText: '05:09',
          statusText: '专注中',
          modeStatusText: '时钟 · 专注中',
          fontFamily: "'Georgia', 'Times New Roman', serif",
          timeSize: 'large',
        })}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onExitFullscreen={vi.fn()}
      />,
    );

    expect(screen.queryByTitle('背景音设置')).not.toBeInTheDocument();
    expect(screen.queryByTitle('背景图设置')).not.toBeInTheDocument();
    expect(screen.queryByTitle('显示设置')).not.toBeInTheDocument();
    expect(screen.getByTitle('退出全屏')).toBeInTheDocument();
    const fullscreenTime = document.querySelector('.focus-fullscreen-scene__time') as HTMLElement;
    expect(fullscreenTime).toHaveTextContent('14:05');
    expect(fullscreenTime).not.toHaveTextContent('05:09');
    expect(fullscreenTime).toHaveAttribute('data-time-size', 'large');
    expect(fullscreenTime.style.fontFamily).toContain('Georgia');
    expect(document.querySelector('.focus-fullscreen-scene__secondary-time')).toHaveTextContent('05:09');

    fireEvent.click(screen.getByTitle('展开设置抽屉'));
    const tools = screen.getByLabelText('专注设置');
    expect(screen.getByTestId('focus-fullscreen-settings-drawer')).toHaveAttribute('data-placement', 'left');
    expect(screen.getByTestId('focus-fullscreen-settings-drawer')).toHaveAttribute('data-orientation', 'horizontal');

    fireEvent.click(within(tools).getByTitle('背景音设置'));
    fireEvent.click(within(tools).getByTitle('背景图设置'));
    fireEvent.click(within(tools).getByTitle('显示设置'));
    expect(within(tools).queryByTitle('退出全屏')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle('退出全屏'));
    fireEvent.click(screen.getByTitle('切换下一首背景音'));
    fireEvent.click(screen.getByTitle('暂停计时'));
    fireEvent.click(screen.getByTitle('结束专注'));

    expect(media.nextTrack).toHaveBeenCalled();
    expect(controller.pause).toHaveBeenCalled();
    expect(controller.requestStop).toHaveBeenCalled();
    expect(screen.getByTitle('收起设置抽屉')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTitle('暂停计时')).toHaveClass('focus-control-buttons__button');
    expect(screen.getByLabelText('专注控制')).toHaveClass('focus-control-buttons');
  });

  it('opens the custom mode menu and changes timer modes through the paper pill', () => {
    const { controller } = renderRightCard();

    fireEvent.click(screen.getByRole('button', { name: /正计时/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '番茄钟' }));

    expect(controller.setMode).toHaveBeenCalledWith('pomodoro');
  });

  it('renders only a rotating dropdown SVG arrow inside the timer mode pill', () => {
    renderRightCard();

    const modeButton = screen.getByRole('button', { name: /正计时/ });
    const arrow = modeButton.querySelector('.focus-mode-pill__arrow');

    expect(modeButton.querySelectorAll('img')).toHaveLength(0);
    expect(arrow?.tagName.toLowerCase()).toBe('svg');
    expect(arrow).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(modeButton);

    expect(modeButton).toHaveAttribute('aria-expanded', 'true');
  });

  it('renders the custom minute input as a paper pill instead of a default form box', async () => {
    renderRightCard(
      { type: 'task', taskId: 'task-1', label: '写计划' },
      createController({
        mode: 'custom',
        customMinutes: 25,
        selection: { type: 'task', taskId: 'task-1', label: '写计划' },
        canStart: true,
      }),
    );

    const durationControl = screen.getByTestId('focus-custom-duration-control');
    const minuteInput = screen.getByRole('spinbutton', { name: '自定义倒计时分钟' });

    expect(durationControl).toHaveAttribute('data-variant', 'paper-minute-pill');
    expect(minuteInput).toHaveAttribute('inputMode', 'numeric');

    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusGardenCss = readFileSync(
      'src/pages/focus-timer/FocusTimerGardenScene.css',
      'utf8',
    );
    const durationInputBlock = focusGardenCss.match(
      /\.focus-main-card__duration-input\s*\{[^}]*\}/,
    )?.[0] ?? '';

    expect(durationInputBlock).toContain('appearance: textfield');
    expect(durationInputBlock).toContain('border-radius: 999px');
    expect(durationInputBlock).toContain('background: var(--focus-paper-fill)');
    expect(durationInputBlock).toContain('font-variant-numeric: tabular-nums');
    expect(durationInputBlock).not.toContain('rgba(232, 246, 208');
  });

  it('uses near-black paper headline and tabular clock text without shadows', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const focusGardenCss = readFileSync(
      'src/pages/focus-timer/FocusTimerGardenScene.css',
      'utf8',
    );
    const focusMainCardSource = readFileSync(
      'src/pages/focus-timer/FocusMainCard.tsx',
      'utf8',
    );
    const titleBlock = focusGardenCss.match(/\.focus-main-card__timer-copy h2\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
    const subtitleBlock = focusGardenCss.match(/\.focus-main-card__timer-copy p\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
    const timeBlock = focusGardenCss.match(/\.focus-main-card__time\s*\{[\s\S]*?\n\}/)?.[0] ?? '';

    expect(titleBlock).toContain('color: var(--focus-paper-text)');
    expect(subtitleBlock).toContain('color: var(--focus-paper-text-tertiary)');
    expect(timeBlock).toContain('color: var(--focus-paper-text)');
    expect(timeBlock).toContain('font-variant-numeric: tabular-nums');
    expect(timeBlock).not.toContain('text-shadow');
    expect(focusMainCardSource).not.toContain('figmaGreenhouseAssets');
  });

  it('keeps the mode menu mounted for its close animation', () => {
    vi.useFakeTimers();
    try {
      renderRightCard();

      fireEvent.click(screen.getByRole('button', { name: /正计时/ }));
      expect(screen.getByRole('menu', { name: '选择计时模式' })).toHaveAttribute('data-state', 'open');

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.getByRole('menu', { name: '选择计时模式' })).toHaveAttribute('data-state', 'closing');

      act(() => {
        vi.advanceTimersByTime(180);
      });
      expect(screen.queryByRole('menu', { name: '选择计时模式' })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders dynamic progress as empty while an idle stopwatch has no target progress', () => {
    renderRightCard();

    expect(screen.getByTestId('focus-progress-ring')).toHaveAttribute('data-progress-value', '0');
  });

  it('renders countdown progress from elapsed time instead of a static painted asset', () => {
    renderRightCard(
      { type: 'task', taskId: 'task-1', label: '写计划' },
      createController({
        mode: 'custom',
        hasStarted: true,
        isActive: true,
        initialTimeSeconds: 600,
        timeSeconds: 300,
        displayTime: '05:00',
        selection: { type: 'task', taskId: 'task-1', label: '写计划' },
        canStart: true,
      }),
    );

    expect(screen.getByTestId('focus-progress-ring')).toHaveAttribute('data-progress-value', '0.5');
  });

  it('keeps start reachable before selection and emits the no-content prompt instead of silently doing nothing', () => {
    const onStartUnavailable = vi.fn();
    const controller = createController({ selection: null, canStart: false });

    renderRightCard(null, controller, { onStartUnavailable });

    expect(screen.getByTitle('开始专注')).not.toBeDisabled();
    expect(screen.getByTitle('开始专注')).not.toHaveAttribute('aria-disabled');
    expect(screen.getByTitle('开始专注')).toHaveAttribute('data-unavailable', 'true');
    fireEvent.click(screen.getByTitle('开始专注'));

    expect(onStartUnavailable).toHaveBeenCalledTimes(1);
    expect(controller.start).not.toHaveBeenCalled();
    expect(screen.getByTitle('结束专注')).toBeDisabled();
  });

  it('keeps the floating window entry reachable but warns when no focus content is selected', () => {
    const onStartUnavailable = vi.fn();
    const controller = createController({ selection: null, canStart: false });

    renderRightCard(null, controller, { onStartUnavailable });

    fireEvent.click(screen.getByTitle('打开悬浮窗'));

    expect(onStartUnavailable).toHaveBeenCalledTimes(1);
    expect(controller.toggleFloating).not.toHaveBeenCalled();
  });

  it('renders content picker modes and emits task, habit, and custom selections', () => {
    const { onSelectionChange } = renderRightCard(null, createController({ selection: null, canStart: false }));

    fireEvent.click(screen.getByText('任务'));
    fireEvent.click(screen.getByText('写计划'));
    expect(onSelectionChange).toHaveBeenCalledWith({
      type: 'task',
      taskId: 'task-1',
      label: '写计划',
    });

    fireEvent.click(screen.getByText('习惯'));
    fireEvent.click(screen.getByText('阅读'));
    expect(onSelectionChange).toHaveBeenCalledWith({
      type: 'habit',
      habitId: 'habit-1',
      label: '阅读',
    });

    fireEvent.click(screen.getByText('自定义'));
    fireEvent.change(screen.getByPlaceholderText('输入你要专注的内容'), {
      target: { value: '整理资料' },
    });
    expect(onSelectionChange).toHaveBeenCalledWith({
      type: 'custom',
      label: '整理资料',
    });
  });

  it('renders growth preview and achievements from real focus log derivation copy', () => {
    renderRightCard();

    expect(screen.getByText('成长预览')).toBeInTheDocument();
    expect(screen.getByText('专注成就')).toBeInTheDocument();
    expect(screen.getByText('“专注是种子，时间是土壤，你的成长自有光芒”')).toBeInTheDocument();
    expect(screen.getByText('累计完成 10 次专注')).toBeInTheDocument();
    expect(screen.getByText('专注新芽')).toBeInTheDocument();
    expect(screen.getByText('成长之叶')).toBeInTheDocument();
    expect(screen.getByText('繁花似锦')).toBeInTheDocument();
    expect(document.querySelector('.focus-growth-panel img')).toBeNull();
  });
});

describe('FocusTimer paper scene left goal card', () => {
  it('exposes animated tab state and remounts the tab panel when switching goals', () => {
    const actions = createTargetActions();
    const GoalCardHarness: React.FC = () => {
      const [activeTab, setActiveTab] = React.useState<'tasks' | 'habits'>('tasks');
      return (
        <FocusGoalCard
          tasks={[]}
          habits={[]}
          recentRecords={[]}
          allowManualEntry={false}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onManualEntry={vi.fn()}
          onOpenRecord={vi.fn()}
          actions={actions}
        />
      );
    };

    render(<GoalCardHarness />);

    const tabs = screen.getByRole('tablist', { name: '今日目标类型' });
    expect(tabs).toHaveAttribute('data-active-tab', 'tasks');
    expect(document.querySelector('.focus-goal-card__tab-panel')).toHaveAttribute('data-active-tab', 'tasks');

    fireEvent.click(screen.getByText('习惯打卡'));

    expect(tabs).toHaveAttribute('data-active-tab', 'habits');
    expect(document.querySelector('.focus-goal-card__tab-panel')).toHaveAttribute('data-active-tab', 'habits');
    expect(screen.getByText('今天暂无习惯')).toBeInTheDocument();
  });

  it('renders goal title, tabs, task action buttons, and hides manual entry when disabled', () => {
    const actions = createTargetActions();

    render(
      <FocusGoalCard
        tasks={[createTaskView()]}
        habits={[]}
        recentRecords={[]}
        allowManualEntry={false}
        activeTab="tasks"
        onTabChange={actions.setActiveTab}
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        actions={actions}
      />,
    );

    expect(screen.getByText('今日目标')).toBeInTheDocument();
    expect(screen.getByText('今日任务')).toBeInTheDocument();
    expect(screen.getByText('习惯打卡')).toBeInTheDocument();
    expect(screen.queryByText('补录今日专注记录')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTitle('完成任务'));
    fireEvent.click(screen.getByTitle('开始专注'));
    fireEvent.click(screen.getByTitle('查看详情'));

    expect(actions.completeTask).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-1' }));
    expect(actions.startTaskFocus).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-1' }));
    expect(actions.openTaskDetail).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-1' }));
  });

  it('renders the goal card with linear icons instead of greenhouse plant textures', () => {
    render(
      <FocusGoalCard
        tasks={[createTaskView()]}
        habits={[]}
        recentRecords={[createRecentRecord(1)]}
        allowManualEntry
        activeTab="tasks"
        onTabChange={vi.fn()}
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        actions={createTargetActions()}
      />,
    );

    const goalCard = screen.getByTestId('focus-goal-card');
    expect(goalCard.querySelectorAll('img')).toHaveLength(0);
    expect(goalCard.querySelector('.focus-goal-card__decor')).toBeNull();
    expect(screen.getByText('今日目标')).toBeInTheDocument();
    expect(screen.getByText('补录今日专注记录')).toBeInTheDocument();
  });

  it('renders habit boolean, count, and time actions as independent row buttons', () => {
    const actions = createTargetActions();
    const booleanHabit = createHabitView({ id: 'habit-bool', title: '冥想', type: 'boolean' });
    const countHabit = createHabitView({
      id: 'habit-count',
      title: '喝水',
      type: 'count',
      currentValue: 3,
      goal: 8,
      unit: '杯',
      sourceHabit: {
        ...createHabitView().sourceHabit,
        id: 'habit-count',
        title: '喝水',
        type: 'count',
        goal: 8,
        unit: '杯',
      },
    });
    const timeHabit = createHabitView({
      id: 'habit-time',
      title: '阅读',
      type: 'time',
      unit: '分钟',
      goal: 30,
      sourceHabit: {
        ...createHabitView().sourceHabit,
        id: 'habit-time',
        title: '阅读',
        type: 'time',
        goal: 30,
        unit: '分钟',
      },
    });

    render(
      <FocusGoalCard
        tasks={[]}
        habits={[booleanHabit, countHabit, timeHabit]}
        recentRecords={[]}
        allowManualEntry
        activeTab="habits"
        onTabChange={actions.setActiveTab}
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        actions={actions}
      />,
    );

    fireEvent.click(screen.getByTitle('完成习惯'));
    fireEvent.click(screen.getByTitle('+1'));
    fireEvent.click(screen.getByTitle('开始阅读专注'));

    expect(actions.toggleBooleanHabit).toHaveBeenCalledWith(expect.objectContaining({ id: 'habit-bool' }));
    expect(actions.incrementCountHabit).toHaveBeenCalledWith(expect.objectContaining({ id: 'habit-count' }));
    expect(actions.startHabitFocus).toHaveBeenCalledWith(expect.objectContaining({ id: 'habit-time' }));
    expect(screen.getByText('3/8 杯')).toBeInTheDocument();
  });

  it('renders recent records at most five entries and opens the existing detail modal callback', () => {
    const actions = createTargetActions();
    const onOpenRecord = vi.fn();
    const records = Array.from({ length: 6 }, (_, index) => createRecentRecord(index + 1));

    render(
      <FocusGoalCard
        tasks={[]}
        habits={[]}
        recentRecords={records}
        allowManualEntry
        activeTab="tasks"
        onTabChange={actions.setActiveTab}
        onManualEntry={vi.fn()}
        onOpenRecord={onOpenRecord}
        actions={actions}
      />,
    );

    expect(screen.getByText('最近专注')).toBeInTheDocument();
    expect(screen.getAllByTestId('focus-recent-record')).toHaveLength(5);

    fireEvent.click(screen.getAllByTestId('focus-recent-record')[0]);

    expect(onOpenRecord).toHaveBeenCalledWith(records[0].log);
    expect(screen.getAllByTestId('focus-recent-record')[0]).toHaveAttribute('title', '专注记录 1 · 25 分钟');
  });
});
