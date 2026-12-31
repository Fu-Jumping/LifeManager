import React from 'react';
import { DSFocusIndicator, FigmaIcon } from '../../components/design-system';
import { useFocusPopover } from './focusPopover';
import { FocusContentPicker } from './FocusContentPicker';
import { FocusControlButtons } from './FocusControlButtons';
import { FocusDock } from './FocusDock';
import { FocusLockModeToggle } from './FocusLockModeToggle';
import { FocusTimerParamFields } from './FocusTimerParamFields';
import { FocusTimerProgressRing } from './FocusTimerProgressRing';
import { getFocusBackgroundAssetName } from './focusBackgroundAssets';
import { FocusBackgroundBackdrop } from './FocusBackgroundBackdrop';
import { useFocusToast } from './useFocusToast';
import { buildFocusClockSub } from './focusClockSub';
import { FocusIconImmersiveExitHint } from './prototypeIcons';
import { resolveFocusTimeFont, type FocusTimeDisplayState } from './focusDisplaySettings';
import { useFocusZenAndShortcuts } from './useFocusZenAndShortcuts';
import './FocusFullscreenScene.css';
import type {
  UseFocusTimerControllerResult,
  UseFocusTimerMediaResult,
} from './types';
import type { FocusLockMode, FocusLockSnapshot } from '../../shared/focusLockTypes';

export interface FocusFullscreenSceneProps {
  controller: UseFocusTimerControllerResult;
  media: UseFocusTimerMediaResult;
  timeDisplay: FocusTimeDisplayState;
  pomodoroMinutes: number;
  pomodoroRounds: number;
  pomodoroBreakMinutes: number;
  pomodoroEnabled?: boolean;
  onPomodoroMinutesChange?: (minutes: number) => void;
  onPomodoroRoundsChange?: (rounds: number) => void;
  onPomodoroBreakChange?: (minutes: number) => void;
  tasks?: Array<{ id: string; title: string; color?: string }>;
  habits?: Array<{ id: string; title: string }>;
  activeSettingsPanel: string | null;
  onOpenAudioPanel: (anchor: HTMLElement) => void;
  onOpenBackgroundPanel: (anchor: HTMLElement) => void;
  onOpenDisplayPanel: (anchor: HTMLElement) => void;
  onExitFullscreen: () => void;
  onStartUnavailable?: () => void;
  onPopoverOpenChange?: (open: boolean) => void;
  selectedLockMode?: FocusLockMode;
  lockSnapshot?: FocusLockSnapshot;
  onSelectLockMode?: (mode: FocusLockMode) => void;
  onOpenEmergencyUnlock?: () => void;
}

const getSelectionLabel = (controller: UseFocusTimerControllerResult): string => {
  const selection = controller.state.selection;
  return selection?.label?.trim() || '尚未选择专注内容';
};

/**
 * 沉浸场景（原型第十四轮 9596-9678 沉浸段 + is-dark-surface 反转 10409-10559）：
 * 顶栏隐藏、舞台 padding 28/32/96、环与数字放大、底部控制坞 + 右上「退出全屏 · Esc」hint；
 * 决策 F-5：左抽屉退役，全部入口由 dock + hint 承接。
 */
export const FocusFullscreenScene: React.FC<FocusFullscreenSceneProps> = ({
  controller,
  media,
  timeDisplay,
  pomodoroMinutes,
  pomodoroRounds,
  pomodoroBreakMinutes,
  pomodoroEnabled = true,
  onPomodoroMinutesChange,
  onPomodoroRoundsChange,
  onPomodoroBreakChange,
  tasks = [],
  habits = [],
  activeSettingsPanel,
  onOpenAudioPanel,
  onOpenBackgroundPanel,
  onOpenDisplayPanel,
  onExitFullscreen,
  onStartUnavailable,
  onPopoverOpenChange,
  selectedLockMode,
  lockSnapshot,
  onSelectLockMode,
  onOpenEmergencyUnlock,
}) => {
  const { state } = controller;
  const backgroundUrl = media.selectedAtmosphereBackgroundUrl;
  const backgroundAssetName = getFocusBackgroundAssetName(backgroundUrl);
  const selectionLabel = getSelectionLabel(controller);
  const { showToast, toast } = useFocusToast();
  const taskPopEl = React.useRef<HTMLDivElement | null>(null);
  const timerPopEl = React.useRef<HTMLDivElement | null>(null);
  const taskPopover = useFocusPopover(taskPopEl);
  const timerPopover = useFocusPopover(timerPopEl);
  const onExitFullscreenRef = React.useRef(onExitFullscreen);
  const lockSnapshotRef = React.useRef(lockSnapshot);

  React.useEffect(() => {
    onExitFullscreenRef.current = onExitFullscreen;
    lockSnapshotRef.current = lockSnapshot;
  }, [lockSnapshot, onExitFullscreen]);

  React.useEffect(() => {
    const unsubscribe = window.electronAPI?.onFullscreenChange?.((isFullscreen) => {
      if (!isFullscreen) {
        if (lockSnapshotRef.current?.enforcing) {
          return;
        }
        onExitFullscreenRef.current();
      }
    });
    return () => {
      unsubscribe?.();
    };
  }, []);

  React.useEffect(() => {
    onPopoverOpenChange?.(timerPopover.open || taskPopover.open);
  }, [onPopoverOpenChange, taskPopover.open, timerPopover.open]);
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

  useFocusZenAndShortcuts({
    hasStarted: state.hasStarted,
    isActive: state.isActive,
    mode: state.mode,
    customMinutes: state.customMinutes,
    immersive: true,
    isPopoverOpen: Boolean(activeSettingsPanel) || timerPopover.open || taskPopover.open,
    lockEnforcing: Boolean(lockSnapshot?.enforcing),
    onToggleImmersive: onExitFullscreen,
    onToggleRun: handleCenterControl,
    onToggleMute: handleMuteToggle,
    onCustomMinutesChange: controller.setCustomMinutes,
    onToast: showToast,
  });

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
    timerPopover.toggle(event);
  };

  const handleReset = React.useCallback(async () => {
    const didReset = await controller.reset();
    if (didReset) {
      showToast('已重置当前计时');
    }
  }, [controller, showToast]);

  const selectedTaskId = state.selection?.type === 'task' ? state.selection.taskId : null;
  const selectedTaskColor = selectedTaskId
    ? tasks.find((task) => task.id === selectedTaskId)?.color
    : undefined;
  const currentTrackName = media.noises.find((noise) => noise.id === media.currentNoise)?.name;
  const audioLabel = media.isMuted
    ? '已静音'
    : !media.isPlayingNoise
      ? (currentTrackName && media.noises.length > 0 ? currentTrackName : '背景音')
      : currentTrackName
        ? `${currentTrackName} · ${media.volume}%`
        : '背景音';
  const activeBackgroundName = backgroundUrl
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
    <section
      data-testid="focus-fullscreen-scene"
      data-focus-phase={state.cycle?.phase ?? 'none'}
      data-focus-background-asset={backgroundAssetName}
      data-focus-background-source={backgroundUrl || ''}
      className={`focus-fullscreen-scene${backgroundUrl ? ' has-photo-bg is-dark-surface' : ''}`}
      style={backgroundUrl ? { backgroundImage: `url("${backgroundUrl}")` } : undefined}
      aria-label="专注沉浸模式"
    >
      <FocusBackgroundBackdrop url={backgroundUrl} />
      <div className="focus-fullscreen-scene__stage">
        <div className="focus-fullscreen-scene__inner">
          <button
            type="button"
            className="focus-task-pill"
            data-testid="focus-fullscreen-task-pill"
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
              data-testid="focus-fullscreen-indicator"
            />
            <span
              className="focus-task-pill__dot"
              data-testid="focus-fullscreen-task-pill-dot"
              style={{ background: selectedTaskColor || 'var(--lm-paper-accent)' }}
              aria-hidden="true"
            />
            <span className="focus-task-pill__meta">
              {state.cycle
                ? (isOnBreak
                  ? `休息 · 第 ${state.cycle.roundInSet}/${state.cycle.roundsPerSet} 轮`
                  : `第 ${state.cycle.roundInSet}/${state.cycle.roundsPerSet} 轮`)
                : state.mode === 'pomodoro'
                  ? (pomodoroEnabled ? `第 1/${pomodoroRounds} 轮` : '单轮倒计时')
                  : state.mode === 'custom' ? '倒计时' : '自由计时'}
            </span>
            <span className="focus-task-pill__label" title={selectionLabel}>{selectionLabel}</span>
            <FigmaIcon name="chevron-down" size={12} className="i focus-task-pill__caret" aria-hidden={true} />
          </button>

          <div
            className="focus-ring-wrapper"
            data-testid="focus-fullscreen-ring"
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
                data-testid="focus-fullscreen-digits"
                data-size={timeDisplay.timeSize}
                data-font={resolveFocusTimeFont(timeDisplay.fontFamily)}
              >
                {timeDisplay.primaryText}
              </div>
              {timeDisplay.secondaryText ? (
                <div className="focus-clock-secondary">{timeDisplay.secondaryText}</div>
              ) : null}
              <div className="focus-clock-sub">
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
            showReset={state.hasStarted && !lockSnapshot?.enforcing}
            lockEnforcing={Boolean(lockSnapshot?.enforcing)}
            onEmergencyUnlock={onOpenEmergencyUnlock}
            onPrimary={handleCenterControl}
            onPrimaryUnavailable={onStartUnavailable}
            onStop={controller.requestStop}
            onSkipBreak={isOnBreak ? () => { void controller.skipBreak?.(); } : undefined}
            onReset={() => { void handleReset(); }}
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
        labels={{
          timerText,
          audioText: audioLabel,
          backgroundText: `${activeBackgroundName}${rotateLabel ? ` · ${rotateLabel}` : ''}`,
        }}
        media={media}
        onMuteToggle={handleMuteToggle}
        onOpenTimerParam={(event) => timerPopover.toggle(event)}
        timerParamOpen={timerPopover.open}
        onOpenAudioPanel={onOpenAudioPanel}
        onOpenBackgroundPanel={onOpenBackgroundPanel}
        onOpenDisplayPanel={onOpenDisplayPanel}
        activeSettingsPanel={activeSettingsPanel}
        onToggleFloating={() => {
          showToast('全屏沉浸模式下暂不支持打开悬浮窗，请先退出全屏');
        }}
        canOpenFloating={false}
        onFloatingUnavailable={() => {
          showToast('全屏沉浸模式下暂不支持打开悬浮窗，请先退出全屏');
        }}
      />

      {lockSnapshot?.enforcing && onOpenEmergencyUnlock ? (
        <button
          type="button"
          className="focus-immersive-hint"
          data-testid="focus-immersive-unlock-btn"
          title="打开紧急解锁"
          aria-label="打开紧急解锁"
          onClick={onOpenEmergencyUnlock}
        >
          <FigmaIcon name="unlock" size={14} className="i" aria-hidden={true} />
          <span>
            {(lockSnapshot.phase === 'grace' || lockSnapshot.phase === 'break-paused') && lockSnapshot.graceRemainingSeconds > 0
              ? '取消锁定'
              : '紧急解锁'}
          </span>
        </button>
      ) : (
        <button
          type="button"
          className="focus-immersive-hint"
          data-testid="focus-immersive-hint"
          title="退出沉浸模式"
          aria-label="退出沉浸模式"
          onClick={onExitFullscreen}
        >
          <FocusIconImmersiveExitHint className="i" />
          <span>退出全屏 · Esc</span>
        </button>
      )}

      <div
        className={`focus-toast${toast ? ' is-visible' : ''}`}
        role="status"
        aria-live="polite"
        data-testid="focus-fullscreen-toast"
      >
        {toast}
      </div>

      {/* 目标选择浮层（沉浸场景独立锚点实例，DOM 与普通画布互斥） */}
      <div
        popover="auto"
        id="focus-task-pop"
        className="focus-pop focus-task-pop"
        role="dialog"
        data-testid="focus-fullscreen-task-pop"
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

      {/* 计时参数浮层（沉浸场景独立锚点实例，DOM 与普通画布互斥，id 复用安全） */}
      <div
        popover="auto"
        id="focus-timer-pop"
        className="focus-pop focus-timer-pop"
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
    </section>
  );
};
