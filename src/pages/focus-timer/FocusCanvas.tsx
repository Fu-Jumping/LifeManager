import React from 'react';
import { DSFocusIndicator, DSGhostButton, FigmaIcon, getSidebarToggleIconName } from '../../components/design-system';
import { useFocusPopover } from './focusPopover';
import { buildFocusClockSub } from './focusClockSub';
import { getFocusBackgroundAssetName } from './focusBackgroundAssets';
import { FocusBackgroundBackdrop } from './FocusBackgroundBackdrop';
import { FocusContentPicker } from './FocusContentPicker';
import { FocusControlButtons } from './FocusControlButtons';
import { FocusDock } from './FocusDock';
import { FocusGrowthPanel } from './FocusGrowthPanel';
import { FocusLockModeToggle } from './FocusLockModeToggle';
import { FocusTimerParamFields } from './FocusTimerParamFields';
import { FocusTimerProgressRing } from './FocusTimerProgressRing';
import { useSegmentedThumb } from './useSegmentedThumb';
import { FocusIconImmersiveEnter, FocusIconImmersiveExit } from './prototypeIcons';
import { resolveFocusTimeFont, type FocusTimeDisplayState } from './focusDisplaySettings';
import type {
  FocusAchievementView,
  FocusSettingsPanelKey,
  FocusTimerControllerState,
  FocusTimerMode,
  UseFocusTimerControllerResult,
  UseFocusTimerMediaResult,
} from './types';
import type { FocusTodayStats } from './useFocusTodayStats';
import type { FocusLockMode, FocusLockSnapshot } from '../../shared/focusLockTypes';

export interface FocusCanvasProps {
  state: FocusTimerControllerState;
  controller: Pick<UseFocusTimerControllerResult, 'setMode' | 'setCustomMinutes' | 'setSelection' | 'start' | 'pause' | 'resume' | 'requestStop' | 'reset'> & {
    skipBreak?: () => Promise<boolean>;
  };
  media: UseFocusTimerMediaResult;
  timeDisplay: FocusTimeDisplayState;
  todayStats: FocusTodayStats;
  achievements: FocusAchievementView[];
  /** 番茄钟单轮分钟与轮数（只读来源：设置页 settings.focus，决策 F-9） */
  pomodoroMinutes: number;
  pomodoroRounds: number;
  pomodoroBreakMinutes: number;
  pomodoroEnabled?: boolean;
  onPomodoroMinutesChange?: (minutes: number) => void;
  onPomodoroRoundsChange?: (rounds: number) => void;
  onPomodoroBreakChange?: (minutes: number) => void;
  tasks: Array<{ id: string; title: string; color?: string }>;
  habits: Array<{ id: string; title: string }>;
  leftHidden: boolean;
  onToggleLeftRail: () => void;
  onFullscreen: () => void;
  onToggleFloating: () => void;
  onStartUnavailable?: () => void;
  onOpenAudioPanel: (anchor: HTMLElement) => void;
  onOpenBackgroundPanel: (anchor: HTMLElement) => void;
  onOpenDisplayPanel: (anchor: HTMLElement) => void;
  activeSettingsPanel?: FocusSettingsPanelKey | null;
  toastMessage: string | null;
  onToast: (message: string) => void;
  onPopoverOpenChange?: (open: boolean) => void;
  onCanvasClick?: (event: React.MouseEvent<HTMLDivElement>) => void;
  selectedLockMode?: FocusLockMode;
  lockSnapshot?: FocusLockSnapshot;
  onSelectLockMode?: (mode: FocusLockMode) => void;
  onOpenEmergencyUnlock?: () => void;
}

export const FocusCanvas: React.FC<FocusCanvasProps> = React.memo(({
  state,
  controller,
  media,
  timeDisplay,
  todayStats,
  achievements,
  pomodoroMinutes,
  pomodoroRounds,
  pomodoroBreakMinutes,
  pomodoroEnabled = true,
  onPomodoroMinutesChange,
  onPomodoroRoundsChange,
  onPomodoroBreakChange,
  tasks,
  habits,
  leftHidden,
  onToggleLeftRail,
  onFullscreen,
  onToggleFloating,
  onStartUnavailable,
  onOpenAudioPanel,
  onOpenBackgroundPanel,
  onOpenDisplayPanel,
  activeSettingsPanel = null,
  toastMessage,
  onToast,
  onPopoverOpenChange,
  onCanvasClick,
  selectedLockMode,
  lockSnapshot,
  onSelectLockMode,
  onOpenEmergencyUnlock,
}) => {
  const showToast = onToast;
  const toast = toastMessage;
  const taskPopEl = React.useRef<HTMLDivElement | null>(null);
  const timerPopEl = React.useRef<HTMLDivElement | null>(null);
  const growthPopEl = React.useRef<HTMLDivElement | null>(null);
  const taskPopover = useFocusPopover(taskPopEl);
  const timerPopover = useFocusPopover(timerPopEl);
  const growthPopover = useFocusPopover(growthPopEl);

  const anyPopoverOpen = taskPopover.open || timerPopover.open || growthPopover.open;
  React.useEffect(() => {
    onPopoverOpenChange?.(anyPopoverOpen);
  }, [anyPopoverOpen, onPopoverOpenChange]);
  const [timerRingAnchored, setTimerRingAnchored] = React.useState(false);
  const modeTablistRef = React.useRef<HTMLDivElement | null>(null);
  const modeIndex = state.mode === 'stopwatch' ? 0 : state.mode === 'pomodoro' ? 1 : 2;
  const modeThumbStyle = useSegmentedThumb(modeTablistRef, modeIndex);
  const photoBackgroundUrl = media.selectedAtmosphereBackgroundUrl;
  const isOnBreak = Boolean(state.cycle && state.cycle.phase !== 'focus');

  const handleCenterControl = React.useCallback(() => {
    if (!state.hasStarted) {
      void controller.start();
      return;
    }
    if (state.isActive) {
      void controller.pause();
      return;
    }
    void controller.resume();
  }, [controller, state.hasStarted, state.isActive]);

  const handleMuteToggle = React.useCallback(() => {
    const result = media.toggleMute();
    if (result === 'empty') {
      showToast('暂无背景音，导入后可循环播放');
      return;
    }
    if (result === 'muted') {
      showToast('已静音背景音');
      return;
    }
    showToast('已开启背景音');
  }, [media, showToast]);

  const handleModeChange = (mode: FocusTimerMode) => {
    if (state.hasStarted) {
      showToast('计时进行中，请先结束当前专注再切换模式');
      return;
    }
    controller.setMode(mode);
  };

  const handleTaskPillClick = (event: React.MouseEvent) => {
    if (state.hasStarted) {
      showToast('计时进行中，请先结束当前专注再切换目标');
      return;
    }
    taskPopover.toggle(event);
  };

  const handleRingClick = (event?: { target: EventTarget | null; currentTarget?: EventTarget | null }) => {
    if (state.hasStarted) {
      showToast('计时进行中，可在底部查看计时设置');
      return;
    }
    setTimerRingAnchored(true);
    timerPopover.toggle(event);
  };

  const selectionLabel = state.selection?.label?.trim() || '选择专注目标';
  const selectedTaskId = state.selection?.type === 'task' ? state.selection.taskId : null;
  const selectedTaskColor = selectedTaskId
    ? tasks.find((task) => task.id === selectedTaskId)?.color
    : undefined;
  const pillMeta = state.cycle
    ? (isOnBreak
      ? `休息 · 第 ${state.cycle.roundInSet}/${state.cycle.roundsPerSet} 轮`
      : `第 ${state.cycle.roundInSet}/${state.cycle.roundsPerSet} 轮`)
    : state.mode === 'pomodoro'
      ? (pomodoroEnabled ? `第 1/${pomodoroRounds} 轮` : '单轮倒计时')
      : state.mode === 'custom'
        ? '倒计时'
        : '自由计时';
  const currentTrackName = media.noises.find((noise) => noise.id === media.currentNoise)?.name;
  const audioLabel = media.isMuted
    ? '已静音'
    : !media.isPlayingNoise
      ? (currentTrackName && media.noises.length > 0 ? currentTrackName : '背景音')
      : currentTrackName
        ? `${currentTrackName} · ${media.volume}%`
        : '背景音';
  const activeBackgroundName = photoBackgroundUrl
    ? (media.backgrounds.find((bg) => bg.id === media.currentBg)?.name ?? '纸面')
    : '纸面';
  const rotateSeconds = Math.max(1, Math.round(media.bgTimerInterval * 60));
  const rotateLabel = media.bgMode === 'random_timer'
    ? (rotateSeconds < 60 || rotateSeconds % 60 !== 0
      ? `${rotateSeconds}秒轮播`
      : `${rotateSeconds / 60} 分钟轮播`)
    : '';
  const timerText = state.mode === 'pomodoro'
    ? (pomodoroEnabled ? `${pomodoroMinutes}m · ${pomodoroRounds} 轮` : `${pomodoroMinutes}m`)
    : state.mode === 'custom'
      ? `${state.customMinutes}m`
      : '自由计时';

  return (
    <div
      className={`focus-canvas${photoBackgroundUrl ? ' has-photo-bg is-dark-surface' : ''}`}
      id="focus-canvas"
      data-testid="focus-canvas"
      data-focus-phase={state.cycle?.phase ?? 'none'}
      data-backdrop="paper"
      data-focus-background-asset={getFocusBackgroundAssetName(photoBackgroundUrl)}
      data-focus-background-source={photoBackgroundUrl || ''}
      style={photoBackgroundUrl ? { backgroundImage: `url("${photoBackgroundUrl}")` } : undefined}
      onClick={onCanvasClick}
    >
      <FocusBackgroundBackdrop url={photoBackgroundUrl} />
      <header className="focus-topbar">
        <div className="focus-topbar__left">
          <DSGhostButton
            size="sm"
            iconOnly
            icon={<FigmaIcon name={getSidebarToggleIconName(!leftHidden)} size={16} className="i" aria-hidden={true} />}
            className="focus-topbar__toggle sidebar-toggle"
            id="focus-toggle-left-btn"
            data-testid="focus-toggle-left"
            data-side="left"
            aria-expanded={!leftHidden}
            aria-label="切换左侧目标与记录栏"
            title="切换左侧目标与记录栏"
            onClick={onToggleLeftRail}
          />
        </div>
        <div className="focus-topbar__center">
          <div className="tm-tablist" role="group" aria-label="计时模式切换" ref={modeTablistRef} data-testid="focus-mode-tablist">
            <span className="seg-thumb" aria-hidden="true" style={modeThumbStyle} />
            <button type="button" className="tm-tab" data-focus-mode="stopwatch" aria-pressed={state.mode === 'stopwatch'} onClick={() => handleModeChange('stopwatch')}>
              <FigmaIcon name="clock" size={13} className="i" aria-hidden={true} />
              <span>正计时</span>
            </button>
            <button type="button" className="tm-tab" data-focus-mode="pomodoro" aria-pressed={state.mode === 'pomodoro'} onClick={() => handleModeChange('pomodoro')}>
              <FigmaIcon name="timer" size={13} className="i" aria-hidden={true} />
              <span>番茄钟</span>
            </button>
            <button type="button" className="tm-tab" data-focus-mode="custom" aria-pressed={state.mode === 'custom'} onClick={() => handleModeChange('custom')}>
              <FigmaIcon name="tweaks" size={13} className="i" aria-hidden={true} />
              <span>倒计时</span>
            </button>
          </div>
        </div>
        <div className="focus-topbar__right">
          <button
            type="button"
            className="focus-stat-pill"
            id="focus-stat-pill"
            data-testid="focus-stat-pill"
            aria-label="查看专注成长数据"
            aria-haspopup="dialog"
            aria-expanded={growthPopover.open}
            onClick={growthPopover.toggle}
          >
            <span id="focus-today-stat" data-testid="focus-today-stat">
              今日 {todayStats.todayMinutes} 分钟 · {todayStats.todayCount} 次完成
            </span>
          </button>
          <DSGhostButton
            size="sm"
            iconOnly
            icon={(
              <>
                <FocusIconImmersiveEnter className="i focus-immersive-enter" />
                <FocusIconImmersiveExit className="i focus-immersive-exit" />
              </>
            )}
            className="focus-immersive-btn"
            id="focus-immersive-btn"
            data-testid="focus-immersive-btn"
            aria-pressed="false"
            title="进入全屏专注"
            aria-label="进入全屏专注"
            onClick={onFullscreen}
          />
        </div>
      </header>

      <div className="focus-stage" id="focus-center-stage" data-testid="focus-stage">
        <div className="focus-stage__inner">
          <button
            type="button"
            className="focus-task-pill"
            id="focus-task-pill"
            data-testid="focus-task-pill"
            aria-haspopup="dialog"
            aria-expanded={taskPopover.open}
            aria-label="切换专注目标"
            onClick={handleTaskPillClick}
          >
            <DSFocusIndicator
              active={state.status === 'running'}
              size={10}
              className="focus-task-pill__state"
              aria-label={state.status === 'running' ? '专注进行中' : state.statusLabel}
              data-testid="focus-pill-indicator"
            />
            <span
              className="focus-task-pill__dot"
              data-testid="focus-task-pill-dot"
              style={{ background: selectedTaskColor || 'var(--lm-paper-accent)' }}
              aria-hidden="true"
            />
            <span className="focus-task-pill__meta">{pillMeta}</span>
            <span className="focus-task-pill__label" title={selectionLabel}>{selectionLabel}</span>
            <FigmaIcon name="chevron-down" size={12} className="i focus-task-pill__caret" aria-hidden={true} />
          </button>

          <div
            className="focus-ring-wrapper"
            data-testid="focus-ring-wrapper"
            role="button"
            tabIndex={0}
            aria-label="打开计时设置"
            aria-expanded={timerPopover.open}
            onClick={(event) => handleRingClick(event)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                handleRingClick();
              }
            }}
          >
            <FocusTimerProgressRing
              mode={state.mode}
              hasStarted={state.hasStarted}
              initialTimeSeconds={state.initialTimeSeconds}
              timeSeconds={state.timeSeconds}
              status={state.status}
            />
            <div className="focus-ring-center">
              <div
                className="focus-digits"
                id="focus-timer-digits"
                data-testid="focus-digits"
                data-size={timeDisplay.timeSize}
                data-font={resolveFocusTimeFont(timeDisplay.fontFamily)}
              >
                {timeDisplay.primaryText}
              </div>
              {timeDisplay.secondaryText ? (
                <div className="focus-clock-secondary" data-testid="focus-secondary-time">
                  {timeDisplay.secondaryText}
                </div>
              ) : null}
              <div className="focus-clock-sub" id="focus-clock-sub" data-testid="focus-clock-sub">
                {buildFocusClockSub({
                  state,
                  clockMode: timeDisplay.clockMode,
                  clockText: timeDisplay.clockText,
                  modeStatusText: timeDisplay.modeStatusText,
                  clockHourCycle: timeDisplay.clockHourCycle ?? '24h',
                })}
              </div>
            </div>
          </div>

          <FocusControlButtons
            hasStarted={state.hasStarted}
            isActive={state.isActive}
            canStart={state.canStart}
            isBreakPhase={isOnBreak}
            lockEnforcing={Boolean(lockSnapshot?.enforcing)}
            onEmergencyUnlock={onOpenEmergencyUnlock}
            onPrimary={handleCenterControl}
            onPrimaryUnavailable={onStartUnavailable}
            onStop={controller.requestStop}
            onSkipBreak={isOnBreak && controller.skipBreak ? () => { void controller.skipBreak?.(); } : undefined}
          />
          {selectedLockMode && lockSnapshot && onSelectLockMode && onOpenEmergencyUnlock ? (
            <FocusLockModeToggle
              selectedMode={selectedLockMode}
              lockSnapshot={lockSnapshot}
              hasStarted={state.hasStarted}
              onSelectMode={onSelectLockMode}
              onOpenEmergencyUnlock={onOpenEmergencyUnlock}
            />
          ) : null}
        </div>
      </div>

      <FocusDock
        labels={{ timerText, audioText: audioLabel, backgroundText: `${activeBackgroundName}${rotateLabel ? ` · ${rotateLabel}` : ''}` }}
        media={media}
        onMuteToggle={handleMuteToggle}
        onOpenTimerParam={(event) => {
          setTimerRingAnchored(false);
          timerPopover.toggle(event);
        }}
        timerParamOpen={timerPopover.open}
        onOpenAudioPanel={onOpenAudioPanel}
        onOpenBackgroundPanel={onOpenBackgroundPanel}
        onOpenDisplayPanel={onOpenDisplayPanel}
        activeSettingsPanel={activeSettingsPanel}
        onToggleFloating={onToggleFloating}
        onFloatingUnavailable={onStartUnavailable}
        canOpenFloating={state.hasStarted || state.canStart}
      />

      <div
        className={`focus-toast${toast ? ' is-visible' : ''}`}
        id="focus-toast"
        role="status"
        aria-live="polite"
        data-testid="focus-toast"
      >
        {toast}
      </div>

      {/* 计时参数浮层（原型 24209-24270；环形点击时以 is-ring-anchored 贴环） */}
      <div
        popover="auto"
        id="focus-timer-pop"
        className={`focus-pop focus-timer-pop${timerRingAnchored ? ' is-ring-anchored' : ''}`}
        role="dialog"
        aria-label="计时设置"
        data-testid="focus-timer-pop"
        ref={timerPopEl}
        data-open={timerPopover.open || undefined}
      >
        {timerPopover.open ? (
          <FocusTimerParamFields
            state={state}
            pomodoroMinutes={pomodoroMinutes}
            pomodoroRounds={pomodoroRounds}
            pomodoroBreakMinutes={pomodoroBreakMinutes}
            pomodoroEnabled={pomodoroEnabled}
            setCustomMinutes={controller.setCustomMinutes}
            onPomodoroMinutesChange={onPomodoroMinutesChange}
            onPomodoroRoundsChange={onPomodoroRoundsChange}
            onPomodoroBreakChange={onPomodoroBreakChange}
          />
        ) : null}
      </div>

      {/* 目标选择浮层 */}
      <div
        popover="auto"
        id="focus-task-pop"
        className="focus-pop focus-task-pop"
        role="dialog"
        data-testid="focus-task-pop"
        aria-label="选择专注目标"
        ref={taskPopEl}
        data-open={taskPopover.open || undefined}
      >
        {taskPopover.open ? (
          <FocusContentPicker
            selection={state.selection}
            tasks={tasks}
            habits={habits}
            disabled={state.hasStarted}
            onChange={controller.setSelection}
            onClose={taskPopover.hide}
          />
        ) : null}
      </div>

      {/* 专注成长浮层 */}
      <div
        popover="auto"
        id="focus-growth-pop"
        className="focus-pop focus-growth-pop"
        role="dialog"
        data-testid="focus-growth-pop"
        aria-label="专注成长数据"
        ref={growthPopEl}
        data-open={growthPopover.open || undefined}
      >
        {growthPopover.open ? (
          <FocusGrowthPanel
            totalCount={todayStats.totalCount}
            todayCount={todayStats.todayCount}
            todayMinutes={todayStats.todayMinutes}
            achievements={achievements}
          />
        ) : null}
      </div>
    </div>
  );
});

FocusCanvas.displayName = 'FocusCanvas';
