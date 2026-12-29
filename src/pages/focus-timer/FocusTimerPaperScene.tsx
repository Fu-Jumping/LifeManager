import React from 'react';
import type {
  FocusAchievementView,
  FocusSettingsPanelKey,
  UseFocusRecordsResult,
  UseFocusTargetsResult,
  UseFocusTimerControllerResult,
  UseFocusTimerMediaResult,
} from './types';
import { FocusCanvas } from './FocusCanvas';
import { useFocusToast } from './useFocusToast';
import { FocusLeftRail } from './FocusLeftRail';
import { useFocusZenAndShortcuts } from './useFocusZenAndShortcuts';
import type { FocusTimeDisplayState } from './focusDisplaySettings';
import type { FocusTodayStats } from './useFocusTodayStats';
import type { FocusLockMode, FocusLockSnapshot } from '../../shared/focusLockTypes';
import './focus-prototype.css';

export interface FocusTimerPaperSceneProps {
  controller: UseFocusTimerControllerResult;
  media: UseFocusTimerMediaResult;
  timeDisplay: FocusTimeDisplayState;
  targets: UseFocusTargetsResult;
  records: UseFocusRecordsResult;
  todayStats: FocusTodayStats;
  achievements: FocusAchievementView[];
  pomodoroMinutes: number;
  pomodoroRounds: number;
  pomodoroBreakMinutes: number;
  pomodoroEnabled?: boolean;
  onPomodoroMinutesChange?: (minutes: number) => void;
  onPomodoroRoundsChange?: (rounds: number) => void;
  onPomodoroBreakChange?: (minutes: number) => void;
  allowManualEntry: boolean;
  currentDate: string;
  onManualEntry: () => void;
  onOpenRecord: (log: import('../../types').FocusLog) => void;
  onFullscreen: () => void;
  onStartUnavailable?: () => void;
  onOpenAudioPanel: (anchor: HTMLElement) => void;
  onOpenBackgroundPanel: (anchor: HTMLElement) => void;
  onOpenDisplayPanel: (anchor: HTMLElement) => void;
  activeSettingsPanel?: FocusSettingsPanelKey | null;
  isSettingsPanelOpen?: boolean;
  selectedLockMode?: FocusLockMode;
  lockSnapshot?: FocusLockSnapshot;
  onSelectLockMode?: (mode: FocusLockMode) => void;
  onOpenEmergencyUnlock?: () => void;
}

/**
 * 原型 #page-focus-timer 场景（原型 24090-24387）：
 * .focus-shell > aside.focus-left-rail + div.focus-canvas（顶栏 / 舞台 / 控制坞 / 浮层家族）。
 */
export const FocusTimerPaperScene: React.FC<FocusTimerPaperSceneProps> = ({
  controller,
  media,
  timeDisplay,
  targets,
  records,
  todayStats,
  achievements,
  pomodoroMinutes,
  pomodoroRounds,
  pomodoroBreakMinutes,
  pomodoroEnabled = true,
  onPomodoroMinutesChange,
  onPomodoroRoundsChange,
  onPomodoroBreakChange,
  allowManualEntry,
  currentDate,
  onManualEntry,
  onOpenRecord,
  onFullscreen,
  onStartUnavailable,
  onOpenAudioPanel,
  onOpenBackgroundPanel,
  onOpenDisplayPanel,
  activeSettingsPanel = null,
  isSettingsPanelOpen = false,
  selectedLockMode,
  lockSnapshot,
  onSelectLockMode,
  onOpenEmergencyUnlock,
}) => {
  const { toast, showToast } = useFocusToast();
  const shellEl = React.useRef<HTMLDivElement | null>(null);
  const [canvasPopoverOpen, setCanvasPopoverOpen] = React.useState(false);
  const [railPopoverOpen, setRailPopoverOpen] = React.useState(false);
  const isPopoverOpen = isSettingsPanelOpen || Boolean(activeSettingsPanel) || canvasPopoverOpen || railPopoverOpen;
  const zen = useFocusZenAndShortcuts({
    shellEl,
    hasStarted: controller.state.hasStarted,
    isActive: controller.state.isActive,
    mode: controller.state.mode,
    customMinutes: controller.state.customMinutes,
    immersive: false,
    isPopoverOpen,
    lockEnforcing: Boolean(lockSnapshot?.enforcing),
    onToggleImmersive: onFullscreen,
    onToggleRun: () => {
      if (!controller.state.hasStarted) {
        void controller.start();
        return;
      }
      if (controller.state.isActive) {
        void controller.pause();
        return;
      }
      void controller.resume();
    },
    onToggleMute: () => {
      const result = media.toggleMute();
      if (result === 'empty') {
        showToast('暂无背景音，导入后可循环播放');
      } else if (result === 'muted') {
        showToast('已静音背景音');
      } else {
        showToast('已开启背景音');
      }
    },
    onCustomMinutesChange: controller.setCustomMinutes,
    onToast: showToast,
  });

  const pickerTasks = React.useMemo(
    () => targets.state.tasks
      .filter((task) => !task.completed)
      .map((task) => ({ id: task.id, title: task.title, color: task.color ?? task.sourceTask.color })),
    [targets.state.tasks],
  );
  const pickerHabits = React.useMemo(
    () => targets.state.habits
      .filter((habit) => !habit.completed)
      .map((habit) => ({ id: habit.id, title: habit.title })),
    [targets.state.habits],
  );

  const handleCanvasClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (!zen.leftOpen) return;
    const width = shellEl.current?.clientWidth || window.innerWidth;
    if (width >= 900) return;
    const target = event.target;
    if (
      target instanceof HTMLElement
      && target.closest('#focus-toggle-left-btn, button, a, input, select, textarea, [role="button"], .focus-pop, .focus-dock, .focus-mode-seg')
    ) {
      return;
    }
    zen.collapseLeftRail();
  }, [zen]);

  return (
    <div
      data-testid="focus-paper-scene"
      data-surface="paper"
      data-background-source="none"
      className={`focus-shell${zen.leftOpen ? '' : ' is-rail-hidden'}${zen.railWake ? ' is-rail-wake' : ''}${zen.isNarrow ? ' is-rail-narrow' : ''}`}
      ref={shellEl}
      onPointerMove={zen.handleShellPointerMove}
      onPointerLeave={zen.handleShellPointerLeave}
    >
      <FocusLeftRail
        targets={targets.state}
        rawTasks={targets.raw.tasks}
        actions={targets.actions}
        refreshTargets={targets.refreshTargets}
        selection={controller.state.selection}
        setSelection={controller.setSelection}
        recentRecords={records.recentRecords}
        allowManualEntry={allowManualEntry}
        onManualEntry={onManualEntry}
        onOpenRecord={onOpenRecord}
        hasStarted={controller.state.hasStarted}
        onToast={showToast}
        currentDate={currentDate}
        onRailClick={zen.handleRailClick}
        onPopoverOpenChange={setRailPopoverOpen}
        showCloseButton={zen.isNarrow}
        onClose={zen.collapseLeftRail}
      />
      <button
        type="button"
        className="focus-rail-backdrop"
        data-testid="focus-rail-backdrop"
        aria-label="收起左侧栏"
        hidden={!(zen.isNarrow && zen.leftOpen)}
        onClick={zen.collapseLeftRail}
      />
      <FocusCanvas
        state={controller.state}
        controller={controller}
        media={media}
        timeDisplay={timeDisplay}
        todayStats={todayStats}
        achievements={achievements}
        pomodoroMinutes={pomodoroMinutes}
        pomodoroRounds={pomodoroRounds}
        pomodoroBreakMinutes={pomodoroBreakMinutes}
        pomodoroEnabled={pomodoroEnabled}
        onPomodoroMinutesChange={onPomodoroMinutesChange}
        onPomodoroRoundsChange={onPomodoroRoundsChange}
        onPomodoroBreakChange={onPomodoroBreakChange}
        tasks={pickerTasks}
        habits={pickerHabits}
        leftHidden={!zen.leftOpen}
        onToggleLeftRail={zen.toggleLeftRail}
        onFullscreen={onFullscreen}
        onToggleFloating={() => {
          void controller.toggleFloating();
        }}
        onStartUnavailable={onStartUnavailable}
        onOpenAudioPanel={onOpenAudioPanel}
        onOpenBackgroundPanel={onOpenBackgroundPanel}
        onOpenDisplayPanel={onOpenDisplayPanel}
        activeSettingsPanel={activeSettingsPanel}
        toastMessage={toast}
        onToast={showToast}
        onPopoverOpenChange={setCanvasPopoverOpen}
        onCanvasClick={handleCanvasClick}
        selectedLockMode={selectedLockMode}
        lockSnapshot={lockSnapshot}
        onSelectLockMode={onSelectLockMode}
        onOpenEmergencyUnlock={onOpenEmergencyUnlock}
      />
    </div>
  );
};
