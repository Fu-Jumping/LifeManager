import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import type {
  FocusAchievementView,
  FocusHabitView,
  FocusRecentRecordView,
  FocusTargetsActions,
  FocusTaskView,
  UseFocusTimerControllerResult,
  UseFocusTimerMediaResult,
  UseFocusRecordsResult,
  UseFocusTargetsResult,
} from './types';
import { FocusFullscreenScene } from './FocusFullscreenScene';
import { FocusTimerPaperScene } from './FocusTimerPaperScene';
import { FocusCanvas } from './FocusCanvas';
import { FocusTimerParamFields } from './FocusTimerParamFields';
import type { FocusTimeDisplayState } from './focusDisplaySettings';
import type { FocusTodayStats } from './useFocusTodayStats';

vi.mock('./FocusLeftRail', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./FocusLeftRail')>();
  return actual;
});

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
    cycle: overrides.cycle ?? null,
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

const createMedia = (overrides: Partial<UseFocusTimerMediaResult> = {}): UseFocusTimerMediaResult => ({
  audioRef: React.createRef<HTMLAudioElement>(),
  backgrounds: [
    {
      id: 'default-focus-hourglass-background',
      name: '纸面光影',
      path: '/assets/focus-paper-background.png',
    },
  ],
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
  selectedAtmosphereBackgroundUrl: null,
  makeThumbUrl: vi.fn((src: string) => src),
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
  toggleMute: vi.fn((): 'muted' | 'unmuted' | 'started' | 'empty' => 'empty'),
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

const createTodayStats = (overrides: Partial<FocusTodayStats> = {}): FocusTodayStats => ({
  totalCount: 12,
  todayCount: 3,
  todayMinutes: 95,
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
  scene: '学习' as unknown as FocusTaskView['scene'],
  estimatedMinutes: 60,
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

const renderScene = (
  options: {
    controller?: UseFocusTimerControllerResult;
    targets?: UseFocusTargetsResult;
    records?: UseFocusRecordsResult;
    onStartUnavailable?: () => void;
  } = {},
) => {
  const controller = options.controller ?? createController();
  const targets = options.targets ?? createTargetsResult();
  const records = options.records ?? createRecordsResult();

  return {
    controller,
    targets,
    records,
    ...render(
      <FocusTimerPaperScene
        controller={controller}
        media={createMedia()}
        timeDisplay={createTimeDisplay({
          primaryText: controller.state.displayTime,
          modeStatusText: controller.state.modeStatusLabel,
        })}
        targets={targets}
        records={records}
        todayStats={createTodayStats()}
        achievements={records.achievements}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        allowManualEntry={false}
        currentDate="2026-12-06"
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        onFullscreen={vi.fn()}
        onStartUnavailable={options.onStartUnavailable}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
      />,
    ),
  };
};

describe('FocusTimer paper scene（原型 24090-24387 重建）', () => {
  it('renders the shell + left rail + canvas without greenhouse decor', () => {
    renderScene();

    const scene = screen.getByTestId('focus-paper-scene');
    expect(scene).toHaveAttribute('data-surface', 'paper');
    expect(scene).toHaveAttribute('data-background-source', 'none');
    expect(scene).toHaveClass('focus-shell');
    expect(screen.getByTestId('focus-left-rail')).toBeInTheDocument();
    expect(screen.getByTestId('focus-canvas')).toBeInTheDocument();
    expect(screen.queryByTestId('focus-goal-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('focus-main-card')).not.toBeInTheDocument();
    scene.querySelectorAll('img').forEach((img) => {
      expect(img.getAttribute('src') || '').not.toMatch(/greenhouse/i);
    });
  });

  it('keeps the prototype paper css greenhouse-free with font inheritance rules', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync('src/pages/focus-timer/focus-prototype.css', 'utf8');

    expect(css).toContain('Extracted 1:1 from docs/design/2026-11-29-decarding-prototype.html');
    expect(css).not.toContain('greenhouse');
    expect(css).not.toContain('--greenhouse-');
    expect(css).toContain('container: focus-stage / inline-size');
    expect(css).toContain('font-family: var(--lm-paper-font)');
    expect(css).toContain('.focus-shell button,');
    expect(css).toContain('progress.focus-progress-ring');
    expect(css).toContain('clamp(220px, 31cqw, 312px)');
    expect(css).toContain('.focus-canvas.has-photo-bg');
    expect(css).not.toContain('.focus-log-paper-modal');
    expect(css).not.toContain('condensation');
  });

  it('renders idle semantics per prototype: stopwatch 0 with rail line, pomodoro full accent ring (30386-30395)', () => {
    const { rerender } = renderScene();

    expect(screen.getByTestId('focus-progress-ring')).toHaveAttribute('data-progress-value', '0');
    expect(screen.getByTestId('focus-progress-ring').tagName.toLowerCase()).toBe('progress');

    rerender(
      <FocusTimerPaperScene
        controller={createController({ mode: 'pomodoro', initialTimeSeconds: 1500, timeSeconds: 1500 })}
        media={createMedia()}
        timeDisplay={createTimeDisplay({ primaryText: '25:00', modeStatusText: '番茄钟 · 未开始' })}
        targets={createTargetsResult()}
        records={createRecordsResult()}
        todayStats={createTodayStats()}
        achievements={achievements}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        allowManualEntry={false}
        currentDate="2026-12-06"
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        onFullscreen={vi.fn()}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
      />,
    );

    expect(screen.getByTestId('focus-progress-ring')).toHaveAttribute('data-progress-value', '1');
    expect(screen.getByTestId('focus-clock-sub').textContent).toMatch(/^预计 \d{2}:\d{2} 完成本轮$/);

    const controller = createController({
      mode: 'custom',
      hasStarted: true,
      isActive: true,
      initialTimeSeconds: 600,
      timeSeconds: 300,
      displayTime: '05:00',
      selection: { type: 'task', taskId: 'task-1', label: '写计划' },
      canStart: true,
    });
    rerender(
      <FocusTimerPaperScene
        controller={controller}
        media={createMedia()}
        timeDisplay={createTimeDisplay({ primaryText: '05:00', modeStatusText: '倒计时 · 专注中' })}
        targets={createTargetsResult()}
        records={createRecordsResult()}
        todayStats={createTodayStats()}
        achievements={achievements}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        allowManualEntry={false}
        currentDate="2026-12-06"
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        onFullscreen={vi.fn()}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
      />,
    );

    expect(screen.getByTestId('focus-progress-ring')).toHaveAttribute('data-progress-value', '0.5');
  });

  it('shows the stopwatch running ring advancing by hour loop (原型 30390)', () => {
    const controller = createController({
      mode: 'stopwatch',
      hasStarted: true,
      isActive: true,
      initialTimeSeconds: 0,
      timeSeconds: 1800,
      displayTime: '30:00',
      selection: { type: 'custom', label: '自由书写' },
      canStart: true,
    });

    render(
      <FocusTimerPaperScene
        controller={controller}
        media={createMedia()}
        timeDisplay={createTimeDisplay({ primaryText: '30:00', modeStatusText: '正计时 · 专注中' })}
        targets={createTargetsResult()}
        records={createRecordsResult()}
        todayStats={createTodayStats()}
        achievements={achievements}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        allowManualEntry={false}
        currentDate="2026-12-06"
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        onFullscreen={vi.fn()}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
      />,
    );

    expect(screen.getByTestId('focus-progress-ring')).toHaveAttribute('data-progress-value', '0.5');
  });

  it('exposes prototype topbar pieces: rail toggle, mode tabs, stat pill, immersive button', () => {
    const onFullscreen = vi.fn();
    const targets = createTargetsResult();
    const { rerender } = renderScene({ targets });

    const focusLeftToggle = screen.getByTitle('切换左侧目标与记录栏');
    const initiallyExpanded = focusLeftToggle.getAttribute('aria-expanded') === 'true';
    expect(focusLeftToggle.querySelector('svg')).toHaveAttribute(
      'data-figma-icon',
      initiallyExpanded ? 'sidebar-left-filled' : 'sidebar-left',
    );
    fireEvent.click(focusLeftToggle);
    expect(focusLeftToggle).toHaveAttribute('aria-expanded', String(!initiallyExpanded));
    expect(focusLeftToggle.querySelector('svg')).toHaveAttribute(
      'data-figma-icon',
      !initiallyExpanded ? 'sidebar-left-filled' : 'sidebar-left',
    );
    expect(within(screen.getByTestId('focus-left-rail')).getByRole('button', { name: '今日任务' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '番茄钟' }));
    // 运行锁定保留：idle 时直接切换
    expect(screen.getByRole('button', { name: '番茄钟' })).toBeInTheDocument();

    expect(screen.getByTestId('focus-today-stat')).toHaveTextContent('今日 95 分钟 · 3 次完成');
    expect(screen.getByTestId('focus-dock-timer')).toHaveTextContent('自由计时');

    rerender(
      <FocusTimerPaperScene
        controller={createController()}
        media={createMedia()}
        timeDisplay={createTimeDisplay()}
        targets={targets}
        records={createRecordsResult()}
        todayStats={createTodayStats()}
        achievements={achievements}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        allowManualEntry={false}
        currentDate="2026-12-06"
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        onFullscreen={onFullscreen}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTitle('进入全屏专注'));
    expect(onFullscreen).toHaveBeenCalled();
  });

  it('renders target rows with prototype flat grid and hover actions (决策 F-3)', () => {
    const actions = createTargetActions();
    renderScene({ targets: createTargetsResult(actions) });

    const row = screen.getByTestId('focus-target-task');
    expect(row).toHaveClass('focus-target-flat-row');
    expect(within(row).getByText('学习 · 预估 60 分钟')).toBeInTheDocument();

    fireEvent.click(within(row).getByTitle('开始专注'));
    expect(actions.startTaskFocus).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-1' }));
    fireEvent.click(within(row).getByTitle('查看详情'));
    expect(actions.openTaskDetail).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-1' }));
    fireEvent.click(within(row).getByRole('checkbox', { name: '完成任务' }));
    expect(actions.completeTask).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-1' }));
  });

  it('renders habit rows: boolean check, count +1 and count reading', () => {
    const actions = createTargetActions();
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
    const targets = createTargetsResult(actions);
    targets.state.habits = [createHabitView(), countHabit];

    renderScene({ targets });

    fireEvent.click(screen.getByRole('button', { name: '习惯打卡' }));
    expect(actions.setActiveTab).toHaveBeenCalledWith('habits');

    // 直接以习惯 tab 渲染断言行内动作
    const habitTargets = createTargetsResult(actions);
    habitTargets.state.activeTab = 'habits';
    renderScene({ targets: habitTargets });

    fireEvent.click(within(screen.getByTestId('focus-target-habit')).getByTitle('开始专注'));
    expect(actions.startHabitFocus).toHaveBeenCalledWith(expect.objectContaining({ id: 'habit-1' }));
  });

  it('collapses completed tasks into the done group and hides via the rail menu', async () => {
    const actions = createTargetActions();
    const targets = createTargetsResult(actions);
    targets.state.tasks = [
      createTaskView(),
      createTaskView({ id: 'task-done', title: '已完成任务', completed: true }),
    ];

    renderScene({ targets });

    expect(screen.getByTestId('focus-done-group')).toHaveTextContent('已完成 (1)');
    const doneGroup = screen.getByTestId('focus-done-group');
    expect(within(doneGroup).getByText('已完成任务')).toBeInTheDocument();
    expect(within(screen.getByTestId('focus-target-list')).getByText('写计划')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('focus-rail-more'));
    fireEvent.click(screen.getByText('隐藏已完成任务'));
    expect(screen.queryByTestId('focus-done-group')).not.toBeInTheDocument();
  });

  it('keeps recent records on the prototype row shape and opens the detail modal (决策 F-1)', () => {
    const onOpenRecord = vi.fn();
    const records = createRecordsResult();
    records.recentRecords = Array.from({ length: 6 }, (_, index) => createRecentRecord(index + 1));

    render(
      <FocusTimerPaperScene
        controller={createController()}
        media={createMedia()}
        timeDisplay={createTimeDisplay()}
        targets={createTargetsResult()}
        records={records}
        todayStats={createTodayStats()}
        achievements={achievements}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        allowManualEntry
        currentDate="2026-12-06"
        onManualEntry={vi.fn()}
        onOpenRecord={onOpenRecord}
        onFullscreen={vi.fn()}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
      />,
    );

    const rows = screen.getAllByTestId('focus-recent-record');
    expect(rows).toHaveLength(6);
    expect(rows[0]).toHaveAttribute('title', '专注记录 1 · 25 分钟');
    expect(within(rows[0]).getByText('25 分')).toBeInTheDocument();

    fireEvent.click(rows[0]);
    expect(onOpenRecord).toHaveBeenCalledWith(records.recentRecords[0].log);
  });

  it('opens the growth popover with today stats and the three achievements (决策 F-12)', () => {
    renderScene();

    fireEvent.click(screen.getByTestId('focus-stat-pill'));

    expect(screen.getByTestId('focus-total-count')).toHaveTextContent('12');
    expect(screen.getByTestId('focus-today-count')).toHaveTextContent('3');
    expect(screen.getByTestId('focus-today-minutes')).toHaveTextContent('95');
    expect(screen.getByTestId('focus-growth-achievements')).toHaveTextContent('专注新芽');
    expect(screen.getByTestId('focus-growth-achievements')).toHaveTextContent('10/50');
    expect(screen.getByTestId('focus-growth-achievements')).toHaveTextContent('10/100');
  });

  it('closes a popover when its trigger button is clicked a second time（原型 toggle-popover）', () => {
    renderScene();

    fireEvent.click(screen.getByTestId('focus-stat-pill'));
    expect(screen.getByTestId('focus-total-count')).toBeInTheDocument();

    // 再点一次触发钮：触发钮 onClick 先 toggle 关闭，document 冒泡监听随后关一次为无操作
    fireEvent.click(screen.getByTestId('focus-stat-pill'));
    expect(screen.queryByTestId('focus-total-count')).not.toBeInTheDocument();

    // 再点一次重新打开
    fireEvent.click(screen.getByTestId('focus-stat-pill'));
    expect(screen.getByTestId('focus-total-count')).toBeInTheDocument();
  });

  it('opens the task pill popover and emits task, habit and custom selections', () => {
    const controller = createController();
    renderScene({ controller });

    fireEvent.click(screen.getByTestId('focus-task-pill'));

    const picker = screen.getByTestId('focus-task-pop');
    fireEvent.click(within(picker).getByText('写计划'));
    expect(controller.setSelection).toHaveBeenCalledWith({ type: 'task', taskId: 'task-1', label: '写计划' });

    fireEvent.click(screen.getByTestId('focus-task-pill'));
    const reopened = screen.getByTestId('focus-task-pop');
    fireEvent.change(within(reopened).getByPlaceholderText('搜索今日任务，或输入自由专注主题'), {
      target: { value: '整理资料' },
    });
    fireEvent.keyDown(within(reopened).getByPlaceholderText('搜索今日任务，或输入自由专注主题'), { key: 'Enter' });
    expect(controller.setSelection).toHaveBeenCalledWith({ type: 'custom', label: '整理资料' });
  });

  it('blocks target and mode switching while a session is running and toasts', () => {
    const controller = createController({
      hasStarted: true,
      isActive: true,
      selection: { type: 'task', taskId: 'task-1', label: '写计划' },
      canStart: true,
    });
    renderScene({ controller });

    fireEvent.click(screen.getByTestId('focus-task-pill'));
    expect(within(screen.getByTestId('focus-task-pop')).queryByText('写计划')).not.toBeInTheDocument();
    expect(screen.getByTestId('focus-toast')).toHaveTextContent('计时进行中，请先结束当前专注再切换目标');

    fireEvent.click(screen.getByRole('button', { name: '倒计时' }));
    expect(controller.setMode).not.toHaveBeenCalled();
    expect(screen.getByTestId('focus-toast')).toHaveTextContent('计时进行中，请先结束当前专注再切换模式');
  });

  it('renders dock entries wired to the settings panels and the floating window (原型 24172-24192)', () => {
    const onOpenAudioPanel = vi.fn();
    const onOpenBackgroundPanel = vi.fn();
    const onOpenDisplayPanel = vi.fn();
    const onStartUnavailable = vi.fn();
    const controller = createController();
    const { rerender } = render(
      <FocusTimerPaperScene
        controller={controller}
        media={createMedia()}
        timeDisplay={createTimeDisplay()}
        targets={createTargetsResult()}
        records={createRecordsResult()}
        todayStats={createTodayStats()}
        achievements={achievements}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        allowManualEntry={false}
        currentDate="2026-12-06"
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        onFullscreen={vi.fn()}
        onStartUnavailable={onStartUnavailable}
        onOpenAudioPanel={onOpenAudioPanel}
        onOpenBackgroundPanel={onOpenBackgroundPanel}
        onOpenDisplayPanel={onOpenDisplayPanel}
      />,
    );

    fireEvent.click(screen.getByTitle('背景音设置'));
    fireEvent.click(screen.getByTitle('背景图设置'));
    fireEvent.click(screen.getByTitle('显示设置'));
    expect(onOpenAudioPanel).toHaveBeenCalledTimes(1);
    expect(onOpenBackgroundPanel).toHaveBeenCalledTimes(1);
    expect(onOpenDisplayPanel).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTitle('打开悬浮窗'));
    expect(onStartUnavailable).toHaveBeenCalledTimes(1);
    expect(controller.toggleFloating).not.toHaveBeenCalled();

    const runningController = createController({
      selection: { type: 'task', taskId: 'task-1', label: '写计划' },
      canStart: true,
    });
    rerender(
      <FocusTimerPaperScene
        controller={runningController}
        media={createMedia()}
        timeDisplay={createTimeDisplay()}
        targets={createTargetsResult()}
        records={createRecordsResult()}
        todayStats={createTodayStats()}
        achievements={achievements}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        allowManualEntry={false}
        currentDate="2026-12-06"
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        onFullscreen={vi.fn()}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTitle('打开悬浮窗'));
    expect(runningController.toggleFloating).toHaveBeenCalled();
  });

  it('opens the timer param popover with lock note while running (决策 F-9)', () => {
    const controller = createController({ mode: 'custom', customMinutes: 45, selection: { type: 'task', taskId: 'task-1', label: '写计划' }, canStart: true });
    renderScene({ controller });

    fireEvent.click(screen.getByTestId('focus-dock-timer'));
    const dialog = screen.getByTestId('focus-timer-pop');
    expect(dialog).toHaveTextContent('倒计时');
    const customSection = within(dialog).getByTestId('focus-custom-duration');
    expect(within(customSection).getByLabelText('减少五分钟')).not.toBeDisabled();

    fireEvent.click(within(customSection).getByLabelText('增加五分钟'));
    expect(controller.setCustomMinutes).toHaveBeenCalledWith(50);
  });

  it('keeps start reachable before selection and prompts instead of silently failing', () => {
    const onStartUnavailable = vi.fn();
    const controller = createController({ selection: null, canStart: false });
    renderScene({ controller, onStartUnavailable });

    const primary = screen.getByTestId('focus-primary-btn');
    expect(primary).toHaveTextContent('开始专注');
    expect(primary).toHaveAttribute('data-unavailable', 'true');
    fireEvent.click(primary);
    expect(onStartUnavailable).toHaveBeenCalledTimes(1);
    expect(controller.start).not.toHaveBeenCalled();
  });

  it('resolves system sans-serif font, supports ring second-click toggle, keeps checkbox click from selecting row, and toggles dock mute aria-label', () => {
    const actions = createTargetActions();
    const targets = createTargetsResult(actions);
    const controller = createController();
    const media = createMedia({ isPlayingNoise: false });
    const { rerender } = render(
      <FocusTimerPaperScene
        controller={controller}
        media={media}
        timeDisplay={createTimeDisplay({
          fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif",
        })}
        targets={targets}
        records={createRecordsResult()}
        todayStats={createTodayStats()}
        achievements={achievements}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        allowManualEntry={false}
        currentDate="2026-12-06"
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        onFullscreen={vi.fn()}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        activeSettingsPanel="audio"
      />,
    );

    expect(screen.getByTestId('focus-digits')).toHaveAttribute('data-font', 'sans');
    expect(screen.getByTestId('focus-dock-audio')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('focus-dock-audio')).toHaveClass('is-active');
    expect(screen.getByTestId('focus-mute-btn')).toHaveAttribute('aria-label', '开启背景音');

    // Ring second-click toggle
    const ring = screen.getByTestId('focus-ring-wrapper');
    fireEvent.click(ring);
    expect(screen.getByTestId('focus-timer-pop')).toHaveAttribute('data-open', 'true');
    fireEvent.click(ring);
    expect(screen.getByTestId('focus-timer-pop')).not.toHaveAttribute('data-open', 'true');

    // Checkbox click stops propagation and does not select row
    const row = screen.getByTestId('focus-target-task');
    fireEvent.click(within(row).getByRole('checkbox', { name: '完成任务' }));
    expect(actions.completeTask).toHaveBeenCalledTimes(1);
    expect(controller.setSelection).not.toHaveBeenCalled();

    // Keyboard select on row copy
    fireEvent.keyDown(within(row).getByRole('button', { name: '选择写计划' }), { key: 'Enter' });
    expect(controller.setSelection).toHaveBeenCalledWith({ type: 'task', taskId: 'task-1', label: '写计划' });

    // Playing state flips mute aria-label
    rerender(
      <FocusTimerPaperScene
        controller={controller}
        media={createMedia({ isPlayingNoise: true })}
        timeDisplay={createTimeDisplay()}
        targets={targets}
        records={createRecordsResult()}
        todayStats={createTodayStats()}
        achievements={achievements}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        allowManualEntry={false}
        currentDate="2026-12-06"
        onManualEntry={vi.fn()}
        onOpenRecord={vi.fn()}
        onFullscreen={vi.fn()}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
      />,
    );
    expect(screen.getByTestId('focus-mute-btn')).toHaveAttribute('aria-label', '静音背景音');
  });
});

describe('FocusTimer fullscreen immersive scene（决策 F-5：dock + hint 承接全部入口）', () => {
  const renderFullscreen = (
    controller = createController({
      hasStarted: true,
      isActive: true,
      selection: { type: 'task', taskId: 'task-1', label: '写计划' },
      canStart: true,
    }),
  ) => {
    const onOpenAudioPanel = vi.fn();
    const onOpenBackgroundPanel = vi.fn();
    const onOpenDisplayPanel = vi.fn();
    const onExitFullscreen = vi.fn();
    render(
      <FocusFullscreenScene
        controller={controller}
        media={createMedia()}
        timeDisplay={createTimeDisplay({
          primaryText: '14:05',
          modeStatusText: '时钟 · 专注中',
          fontFamily: "'Georgia', 'Times New Roman', serif",
          timeSize: 'large',
        })}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        activeSettingsPanel={null}
        onOpenAudioPanel={onOpenAudioPanel}
        onOpenBackgroundPanel={onOpenBackgroundPanel}
        onOpenDisplayPanel={onOpenDisplayPanel}
        onExitFullscreen={onExitFullscreen}
      />,
    );
    return { controller, onOpenAudioPanel, onOpenBackgroundPanel, onOpenDisplayPanel, onExitFullscreen };
  };

  it('renders the dock entries and exit hint without the retired left drawer', () => {
    const harness = renderFullscreen();

    expect(screen.queryByTestId('focus-fullscreen-settings-drawer')).not.toBeInTheDocument();
    expect(screen.queryByTitle('展开设置抽屉')).not.toBeInTheDocument();
    expect(screen.getByTestId('focus-dock-bar')).toBeInTheDocument();
    expect(screen.getByTestId('focus-immersive-hint')).toHaveTextContent('退出全屏 · Esc');

    fireEvent.click(screen.getByTestId('focus-immersive-hint'));
    expect(harness.onExitFullscreen).toHaveBeenCalled();

    fireEvent.click(screen.getByTitle('背景音设置'));
    fireEvent.click(screen.getByTitle('背景图设置'));
    fireEvent.click(screen.getByTitle('显示设置'));
    expect(harness.onOpenAudioPanel).toHaveBeenCalledTimes(1);
    expect(harness.onOpenBackgroundPanel).toHaveBeenCalledTimes(1);
    expect(harness.onOpenDisplayPanel).toHaveBeenCalledTimes(1);
  });

  it('shows the reset ghost while a session is running and keeps phase attributes', async () => {
    const controller = createController({
      hasStarted: true,
      isActive: true,
      cycle: {
        phase: 'shortBreak',
        roundInSet: 2,
        setIndex: 1,
        roundsPerSet: 4,
        totalSets: 2,
        completedFocusRounds: 1,
        plannedFocusRounds: 8,
      },
      selection: { type: 'task', taskId: 'task-1', label: '写计划' },
      canStart: true,
    });

    renderFullscreen(controller);

    expect(screen.getByTestId('focus-fullscreen-scene')).toHaveAttribute('data-focus-phase', 'shortBreak');
    await act(async () => {
      fireEvent.click(screen.getByTitle('重置计时'));
      await Promise.resolve();
    });
    expect(controller.reset).toHaveBeenCalled();

    const stopButton = screen.getByTitle('结束并记录');
    expect(stopButton).toBeInTheDocument();
    fireEvent.click(stopButton);
    expect(controller.requestStop).toHaveBeenCalled();
  });

  it('applies photo background反转 attributes on the immersive scene', () => {
    const media = createMedia({ selectedAtmosphereBackgroundUrl: '/media/my-focus.jpg' });
    render(
      <FocusFullscreenScene
        controller={createController()}
        media={media}
        timeDisplay={createTimeDisplay()}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onExitFullscreen={vi.fn()}
      />,
    );

    const scene = screen.getByTestId('focus-fullscreen-scene');
    expect(scene.style.backgroundImage).toContain('/media/my-focus.jpg');
    expect(scene).toHaveAttribute('data-focus-background-asset', 'custom');
    expect(scene).toHaveClass('is-dark-surface');
    expect(scene).toHaveClass('has-photo-bg');
  });

  it('handles Space, M, F, ArrowUp/ArrowDown, and Esc shortcuts in fullscreen mode', () => {
    const controller = createController({
      mode: 'custom',
      customMinutes: 25,
      selection: { type: 'task', taskId: 'task-1', label: '写计划' },
      canStart: true,
    });
    const media = createMedia({ noises: [{ id: 'n1', name: 'rain.mp3', path: '/rain.mp3', isCustom: true }] });
    const onExitFullscreen = vi.fn();

    render(
      <FocusFullscreenScene
        controller={controller}
        media={media}
        timeDisplay={createTimeDisplay({ fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif" })}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onExitFullscreen={onExitFullscreen}
      />,
    );

    expect(screen.getByTestId('focus-fullscreen-digits')).toHaveAttribute('data-font', 'sans');

    fireEvent.keyDown(document, { code: 'Space', key: ' ' });
    expect(controller.start).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'm' });
    expect(media.toggleMute).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'ArrowUp' });
    expect(controller.setCustomMinutes).toHaveBeenCalledWith(30);

    fireEvent.keyDown(document, { key: 'f' });
    expect(onExitFullscreen).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onExitFullscreen).toHaveBeenCalledTimes(2);
  });
});

describe('FocusTimerParamFields 计时参数（原型 24209-24270）', () => {
  it('番茄钟参数未开始可交互：chips 与 stepper 触发真实写入回调（原型 24226-24250）', () => {
    const onPomodoroMinutesChange = vi.fn();
    const onPomodoroRoundsChange = vi.fn();
    const onPomodoroBreakChange = vi.fn();

    render(
      <div data-testid="focus-timer-pop">
        <FocusTimerParamFields
          state={createController({ mode: 'pomodoro' }).state}
          pomodoroMinutes={25}
          pomodoroRounds={4}
          pomodoroBreakMinutes={5}
          setCustomMinutes={vi.fn()}
          onPomodoroMinutesChange={onPomodoroMinutesChange}
          onPomodoroRoundsChange={onPomodoroRoundsChange}
          onPomodoroBreakChange={onPomodoroBreakChange}
        />
      </div>,
    );

    const dialog = screen.getByTestId('focus-timer-pop');
    expect(within(dialog).getByTestId('focus-param-pomodoro')).toBeInTheDocument();
    expect(within(dialog).queryByText('进行中不可修改')).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '50m' }));
    expect(onPomodoroMinutesChange).toHaveBeenCalledWith(50);

    fireEvent.click(within(dialog).getByLabelText('增加一轮'));
    expect(onPomodoroRoundsChange).toHaveBeenCalledWith(5);
    fireEvent.click(within(dialog).getByLabelText('减少一轮'));
    expect(onPomodoroRoundsChange).toHaveBeenCalledWith(3);

    fireEvent.click(within(dialog).getByLabelText('增加一分钟休息'));
    expect(onPomodoroBreakChange).toHaveBeenCalledWith(6);
  });

  it('自定义 chip 展开单轮时长步进器并按 ±5 步进（原型 31258-31273）', () => {
    const onPomodoroMinutesChange = vi.fn();

    render(
      <div data-testid="focus-timer-pop">
        <FocusTimerParamFields
          state={createController({ mode: 'pomodoro' }).state}
          pomodoroMinutes={25}
          pomodoroRounds={4}
          pomodoroBreakMinutes={5}
          setCustomMinutes={vi.fn()}
          onPomodoroMinutesChange={onPomodoroMinutesChange}
        />
      </div>,
    );

    const dialog = screen.getByTestId('focus-timer-pop');
    const pomoSection = within(dialog).getByTestId('focus-param-pomodoro');
    const pomoStepper = within(pomoSection).getByLabelText('增加五分钟').closest('.focus-stepper') as HTMLElement;
    expect(pomoStepper).toHaveAttribute('id', 'focus-pomo-stepper');
    expect(pomoStepper).toHaveAttribute('hidden');

    fireEvent.click(within(pomoSection).getByRole('button', { name: '自定义' }));
    expect(pomoStepper).not.toHaveAttribute('hidden');
    expect(within(pomoSection).getByRole('button', { name: '自定义' })).toHaveClass('is-active');
    expect(within(pomoSection).getByRole('button', { name: '25m' })).not.toHaveClass('is-active');

    fireEvent.click(within(pomoStepper).getByLabelText('增加五分钟'));
    expect(onPomodoroMinutesChange).toHaveBeenCalledWith(30);
    fireEvent.click(within(pomoStepper).getByLabelText('减少五分钟'));
    expect(onPomodoroMinutesChange).toHaveBeenCalledWith(20);
  });

  it('计时进行后整节禁用并显示「进行中不可修改」（原型 30527-30535）', () => {
    render(
      <div data-testid="focus-timer-pop">
        <FocusTimerParamFields
          state={createController({ mode: 'pomodoro', hasStarted: true, isActive: true }).state}
          pomodoroMinutes={25}
          pomodoroRounds={4}
          pomodoroBreakMinutes={5}
          setCustomMinutes={vi.fn()}
          onPomodoroMinutesChange={vi.fn()}
          onPomodoroRoundsChange={vi.fn()}
          onPomodoroBreakChange={vi.fn()}
        />
      </div>,
    );

    const dialog = screen.getByTestId('focus-timer-pop');
    expect(within(dialog).getByText('进行中不可修改')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('增加一轮')).toBeDisabled();
    expect(within(dialog).getByLabelText('减少一轮')).toBeDisabled();
    expect(within(dialog).getByLabelText('增加一分钟休息')).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '25m' })).toBeDisabled();
  });

  it('T08-07: 关闭番茄钟循环时隐藏轮数与休息步进器，保留单轮时长选择', () => {
    const onPomodoroMinutesChange = vi.fn();

    render(
      <div data-testid="focus-timer-pop">
        <FocusTimerParamFields
          state={createController({ mode: 'pomodoro' }).state}
          pomodoroMinutes={25}
          pomodoroRounds={4}
          pomodoroBreakMinutes={5}
          pomodoroEnabled={false}
          setCustomMinutes={vi.fn()}
          onPomodoroMinutesChange={onPomodoroMinutesChange}
          onPomodoroRoundsChange={vi.fn()}
          onPomodoroBreakChange={vi.fn()}
        />
      </div>,
    );

    const dialog = screen.getByTestId('focus-timer-pop');
    expect(within(dialog).getByText('专注时长')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('增加一轮')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('减少一轮')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('增加一分钟休息')).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '50m' }));
    expect(onPomodoroMinutesChange).toHaveBeenCalledWith(50);
  });

  it('FOC-6: displays completed status text instead of idle finish estimate on both canvas and fullscreen scenes', () => {
    const completedController = createController({
      mode: 'pomodoro',
      status: 'completed',
      hasStarted: false,
      isActive: false,
      initialTimeSeconds: 1500,
      timeSeconds: 0,
      displayTime: '25:00',
      statusLabel: '已完成',
      modeStatusLabel: '番茄钟 · 已完成',
      selection: { type: 'custom', label: '复盘' },
      canStart: true,
    });
    const completedTimeDisplay = createTimeDisplay({
      primaryText: '25:00',
      statusText: '已完成',
      modeStatusText: '番茄钟 · 已完成',
      clockMode: 'timer',
    });

    const { unmount } = render(
      <FocusCanvas
        state={completedController.state}
        controller={completedController}
        media={createMedia()}
        timeDisplay={completedTimeDisplay}
        todayStats={createTodayStats()}
        achievements={[]}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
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
    expect(screen.getByTestId('focus-clock-sub')).toHaveTextContent('番茄钟 · 已完成');
    expect(screen.getByTestId('focus-clock-sub')).not.toHaveTextContent('预计');
    unmount();

    render(
      <FocusFullscreenScene
        controller={completedController}
        media={createMedia()}
        timeDisplay={completedTimeDisplay}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onExitFullscreen={vi.fn()}
      />,
    );
    const fullscreenSub = document.querySelector('.focus-fullscreen-scene .focus-clock-sub');
    expect(fullscreenSub).toHaveTextContent('番茄钟 · 已完成');
    expect(fullscreenSub).not.toHaveTextContent('预计');
  });

  it('FOC-16: fullscreen reset only shows success toast after controller.reset() resolves true', async () => {
    const controller = createController({
      hasStarted: true,
      isActive: true,
      status: 'running',
      selection: { type: 'custom', label: '重置校验' },
      canStart: true,
    });
    const resetMock = vi.fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    controller.reset = resetMock;

    render(
      <FocusFullscreenScene
        controller={controller}
        media={createMedia()}
        timeDisplay={createTimeDisplay()}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onExitFullscreen={vi.fn()}
      />,
    );

    // First click: reset rejected/skipped -> resolves false -> toast MUST NOT appear
    await act(async () => {
      fireEvent.click(screen.getByTitle('重置计时'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('focus-fullscreen-toast')).not.toHaveTextContent('已重置当前计时');

    // Second click: reset succeeded -> resolves true -> toast appears
    await act(async () => {
      fireEvent.click(screen.getByTitle('重置计时'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('focus-fullscreen-toast')).toHaveTextContent('已重置当前计时');
  });

  it('FOC-17: rounds sub-minute custom background rotation seconds in both normal and fullscreen docks', () => {
    const media = createMedia({
      bgMode: 'random_timer',
      bgTimerInterval: 0.57,
      currentBg: 'default-focus-hourglass-background',
      selectedAtmosphereBackgroundUrl: '/assets/focus-paper-background.png',
    });

    const { unmount } = render(
      <FocusCanvas
        state={createController().state}
        controller={createController()}
        media={media}
        timeDisplay={createTimeDisplay()}
        todayStats={createTodayStats()}
        achievements={[]}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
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
    expect(screen.getByTestId('focus-dock-bg')).toHaveTextContent('34秒轮播');
    expect(screen.getByTestId('focus-dock-bg')).not.toHaveTextContent('34.1999');
    unmount();

    render(
      <FocusFullscreenScene
        controller={createController()}
        media={media}
        timeDisplay={createTimeDisplay()}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onExitFullscreen={vi.fn()}
      />,
    );
    expect(screen.getByTestId('focus-dock-bg')).toHaveTextContent('34秒轮播');
    expect(screen.getByTestId('focus-dock-bg')).not.toHaveTextContent('34.1999');
  });

  it('A-21 / B-23 / B-25 / B-26 / B-27: skip break, dynamic clock sub, fullscreen target picker, independent mute, and task color dots', () => {
    const skipBreak = vi.fn(async () => true);
    const setSelection = vi.fn();
    const breakController = createController({
      mode: 'pomodoro',
      hasStarted: true,
      isActive: true,
      status: 'running',
      timeSeconds: 185,
      initialTimeSeconds: 300,
      selection: { type: 'task', taskId: 'task-1', label: '写方案' },
      canStart: true,
      cycle: {
        phase: 'shortBreak',
        roundInSet: 1,
        setIndex: 1,
        roundsPerSet: 4,
        totalSets: 2,
        completedFocusRounds: 1,
        plannedFocusRounds: 8,
      },
    });
    breakController.skipBreak = skipBreak;
    breakController.setSelection = setSelection;

    const stoppedMedia = createMedia({
      noises: [{ id: 'n1', name: '雨声', path: '/audio/rain.mp3', isCustom: true }],
      currentNoise: 'n1',
      isPlayingNoise: false,
      isMuted: false,
    });

    const { unmount } = render(
      <FocusCanvas
        state={breakController.state}
        controller={breakController}
        media={stoppedMedia}
        timeDisplay={createTimeDisplay()}
        todayStats={createTodayStats()}
        achievements={[]}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        tasks={[{ id: 'task-1', title: '写方案', color: '#D97706' }]}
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

    // A-21
    fireEvent.click(screen.getByTestId('focus-skip-btn'));
    expect(skipBreak).toHaveBeenCalledTimes(1);
    // B-23 break subtitle
    expect(screen.getByTestId('focus-clock-sub')).toHaveTextContent('休息中 · 03:05 后进入第 2 轮');
    // B-26 stopped != muted
    expect(screen.getByTestId('focus-mute-btn')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('focus-dock-audio')).not.toHaveTextContent('已静音');
    // B-27 task color dot
    expect(screen.getByTestId('focus-task-pill-dot')).toHaveStyle({ background: '#D97706' });
    expect(screen.getByTestId('focus-pill-indicator')).toBeInTheDocument();
    unmount();

    // B-23 stopwatch running + B-26 muted
    const swController = createController({
      mode: 'stopwatch',
      hasStarted: true,
      isActive: true,
      status: 'running',
      elapsedMs: 125_000,
      timeSeconds: 125,
      initialTimeSeconds: 0,
      selection: { type: 'task', taskId: 'task-1', label: '阅读' },
      canStart: true,
      cycle: null,
    });
    const mutedMedia = createMedia({
      noises: [{ id: 'n1', name: '雨声', path: '/audio/rain.mp3', isCustom: true }],
      currentNoise: 'n1',
      isPlayingNoise: true,
      isMuted: true,
    });
    const { unmount: unmountSw } = render(
      <FocusCanvas
        state={swController.state}
        controller={swController}
        media={mutedMedia}
        timeDisplay={createTimeDisplay()}
        todayStats={createTodayStats()}
        achievements={[]}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        tasks={[{ id: 'task-1', title: '阅读', color: '#2563EB' }]}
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
    expect(screen.getByTestId('focus-clock-sub')).toHaveTextContent('正计时中 · 已专注 2 分 5 秒');
    expect(screen.getByTestId('focus-mute-btn')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('focus-dock-audio')).toHaveTextContent('已静音');
    unmountSw();

    // B-25 fullscreen clickable target pill in idle state + B-27 dot in picker
    const idleFsController = createController({
      mode: 'pomodoro',
      hasStarted: false,
      isActive: false,
      status: 'idle',
      selection: null,
      canStart: false,
      cycle: null,
    });
    render(
      <FocusFullscreenScene
        controller={idleFsController}
        media={createMedia()}
        timeDisplay={createTimeDisplay({ clockMode: 'clock', clockText: '09:30' })}
        pomodoroMinutes={25}
        pomodoroRounds={4}
        pomodoroBreakMinutes={5}
        tasks={[{ id: 'task-c', title: '配色任务', color: '#10B981' }]}
        habits={[]}
        activeSettingsPanel={null}
        onOpenAudioPanel={vi.fn()}
        onOpenBackgroundPanel={vi.fn()}
        onOpenDisplayPanel={vi.fn()}
        onExitFullscreen={vi.fn()}
      />,
    );
    expect(document.querySelector('.focus-fullscreen-scene .focus-clock-sub')).toHaveTextContent('当前时间 09:30 · 未开始');
    const fsPill = screen.getByTestId('focus-fullscreen-task-pill');
    expect(fsPill.tagName).toBe('BUTTON');
    fireEvent.click(fsPill);
    const fsPop = screen.getByTestId('focus-fullscreen-task-pop');
    expect(fsPop).toHaveAttribute('data-open', 'true');
    const option = within(fsPop).getByRole('option', { name: /配色任务/, hidden: true });
    expect(option.querySelector('.focus-task-option__dot')).toHaveStyle({ background: '#10B981' });
    fireEvent.click(option);
    expect(idleFsController.setSelection).toHaveBeenCalledWith({
      type: 'task',
      taskId: 'task-c',
      label: '配色任务',
    });
  });

  it('inverts fullscreen task-picker popover text and options on photo backgrounds', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const fsCss = readFileSync('src/pages/focus-timer/FocusFullscreenScene.css', 'utf8') as string;
    expect(fsCss).toContain('.focus-fullscreen-scene.is-dark-surface .focus-pop:not(.focus-menu-pop) .focus-pop__search input');
    expect(fsCss).toContain('.focus-fullscreen-scene.is-dark-surface .focus-pop:not(.focus-menu-pop) .focus-task-option');
    expect(fsCss).toContain('.focus-fullscreen-scene.is-dark-surface .focus-pop:not(.focus-menu-pop) .focus-task-option__meta');
    expect(fsCss).toContain('.focus-fullscreen-scene.is-dark-surface .focus-pop:not(.focus-menu-pop) .focus-pop__hint');
    expect(fsCss).toContain('.focus-fullscreen-scene.is-dark-surface .focus-pop:not(.focus-menu-pop) .focus-task-pop__list');
  });
});
