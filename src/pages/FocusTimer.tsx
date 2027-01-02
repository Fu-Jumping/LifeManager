import React from 'react';
import dayjs from 'dayjs';
import { App as AntdApp } from 'antd';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { isProjectTask } from '../services/projectRules';
import type { AppSettings, FocusLog, Task } from '../types';
import { formatLogicalDate } from '../utils/logicalDate';
import { clampAudioVolume } from '../utils/audioVolume';
import { resolveAppAssetUrl } from '../utils/urlUtils';
import { normalizePomodoroSettings } from '../shared/pomodoroSettings';
import { mergeSettings } from '../shared/settings';
import type { FocusLockMode } from '../shared/focusLockTypes';
import type {
  FocusSelection,
  FocusSettingsPanelKey,
  FocusTimerControllerState,
} from './focus-timer/types';
import { getDefaultFocusBackgroundId } from './focus-timer/focusBackgroundAssets';
import { FocusFullscreenScene } from './focus-timer/FocusFullscreenScene';
import { FocusLockUnlockModal } from './focus-timer/FocusLockUnlockModal';
import { FocusTimerPaperScene } from './focus-timer/FocusTimerPaperScene';
import { buildFocusTimeDisplay } from './focus-timer/focusDisplaySettings';
import { useFocusDisplaySettings } from './focus-timer/useFocusDisplaySettings';
import { useFocusFloatingDisplaySettings } from './focus-timer/useFocusFloatingDisplaySettings';
import { useFocusLockBridge } from './focus-timer/useFocusLockBridge';
import { useFocusRecords } from './focus-timer/useFocusRecords';
import { useFocusTargets } from './focus-timer/useFocusTargets';
import { useFocusTimerController } from './focus-timer/useFocusTimerController';
import { useFocusTimerMedia } from './focus-timer/useFocusTimerMedia';
import { useFocusTodayStats } from './focus-timer/useFocusTodayStats';
import { hasVisibleAntdOverlay } from './focus-timer/useFocusZenAndShortcuts';
import { resolveFocusTaskTargetId } from '../commands/focus';
import { updateUserSettings } from '../commands/settings';

const { Suspense, lazy } = React;

const SupplementaryFocusModal = lazy(() => import('../components/SupplementaryFocusModal'));
const TaskEditModal = lazy(() => import('../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../components/ProgressTaskInfoModal'));
const FocusRecordDetailModal = lazy(() => import('../components/FocusRecordDetailModal'));
const FocusTimerBackgroundPanel = lazy(() => import('./focus-timer/FocusTimerBackgroundPanel'));
const FocusTimerAudioPanel = lazy(() => import('./focus-timer/FocusTimerAudioPanel'));
const FocusTimerDisplayPanel = lazy(() => import('./focus-timer/FocusTimerDisplayPanel'));

const dialogFallback = null;
const SETTINGS_PANEL_WIDTH = 380;
const SETTINGS_PANEL_MARGIN = 12;
const SETTINGS_PANEL_GAP = 10;
const SETTINGS_PANEL_MIN_VISIBLE_HEIGHT = 160;
const SETTINGS_PANEL_MAX_HEIGHT = 720;
const SETTINGS_PANEL_EXIT_TRANSITION_MS = 160;
const FULLSCREEN_ENTER_TRANSITION_MS = 320;
const FULLSCREEN_EXIT_TRANSITION_MS = 280;
const SETTINGS_PANEL_PORTAL_SELECTOR = [
  '.ant-select-dropdown',
  '.ant-picker-dropdown',
  '.ant-dropdown',
  '.ant-popover',
  '.ant-tooltip',
  '.ant-input-number-handler-wrap',
].join(',');

type FocusFullscreenTransitionState = 'idle' | 'entering' | 'exiting';
type FocusSettingsPanelMotionState = 'open' | 'closing';

interface FocusTimerProps {
  onFullscreenChange?: (isFullscreen: boolean) => void;
  onOpenEmergencyUnlock?: () => void;
}

const sameSelection = (left: FocusSelection, right: FocusSelection): boolean => {
  if (!left || !right || left.type !== right.type) return false;
  if (left.type === 'task' && right.type === 'task') return left.taskId === right.taskId;
  if (left.type === 'habit' && right.type === 'habit') return left.habitId === right.habitId;
  if (left.type === 'custom' && right.type === 'custom') return left.label === right.label;
  return false;
};

const resolveBaseTaskId = (task: Task, taskMap: ReadonlyMap<string, Task>): string =>
  task.occurrenceMeta?.taskId ?? resolveFocusTaskTargetId(task.id, taskMap) ?? task.id;

const isSamePomodoroSettings = (
  left: ReturnType<typeof normalizePomodoroSettings>,
  right: ReturnType<typeof normalizePomodoroSettings>,
): boolean => (
  left.enabled === right.enabled
  && left.rounds === right.rounds
  && left.shortBreakMinutes === right.shortBreakMinutes
  && left.longBreakMinutes === right.longBreakMinutes
  && left.sets === right.sets
  && left.autoStartNext === right.autoStartNext
);

const isSettingsPanelPortalTarget = (target: HTMLElement): boolean =>
  Boolean(target.closest(SETTINGS_PANEL_PORTAL_SELECTOR));

const getStopConfirmSessionKey = (
  state: Pick<FocusTimerControllerState, 'mode' | 'cycle'>,
  liveStartedAtMs: number | null,
): string => [
  state.mode,
  liveStartedAtMs ?? '',
  state.cycle?.phase ?? 'none',
  state.cycle?.roundInSet ?? 0,
  state.cycle?.setIndex ?? 0,
].join(':');

const FocusTimer: React.FC<FocusTimerProps> = ({
  onFullscreenChange,
  onOpenEmergencyUnlock,
}) => {
  const { message: messageApi, modal: modalApi } = AntdApp.useApp();
  const [appSettings, setAppSettings] = React.useState<AppSettings | null>(null);
  const [settingsLoaded, setSettingsLoaded] = React.useState(false);
  const [selection, setSelection] = React.useState<FocusSelection>(null);
  const [isFullScreen, setIsFullScreen] = React.useState(false);
  const [fullscreenTransition, setFullscreenTransition] =
    React.useState<FocusFullscreenTransitionState>('idle');
  const [isManualModalVisible, setIsManualModalVisible] = React.useState(false);
  const [selectedTaskForDetail, setSelectedTaskForDetail] = React.useState<Task | null>(null);
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = React.useState(false);
  const [editingTask, setEditingTask] = React.useState<Task | null>(null);
  const [selectedFocusLog, setSelectedFocusLog] = React.useState<FocusLog | null>(null);
  const [activeSettingsPanel, setActiveSettingsPanel] = React.useState<FocusSettingsPanelKey | null>(null);
  const [renderedSettingsPanel, setRenderedSettingsPanel] = React.useState<FocusSettingsPanelKey | null>(null);
  const [settingsPanelMotion, setSettingsPanelMotion] =
    React.useState<FocusSettingsPanelMotionState>('open');
  const [settingsPanelPosition, setSettingsPanelPosition] = React.useState({
    bottom: 84,
    left: 32,
    maxHeight: 560,
  });
  const [currentTime, setCurrentTime] = React.useState(dayjs());
  const lockBridge = useFocusLockBridge();
  const [selectedLockMode, setSelectedLockMode] = React.useState<FocusLockMode>('off');
  const [isUnlockModalOpen, setIsUnlockModalOpen] = React.useState(false);
  const userPickedLockModeRef = React.useRef(false);
  const autoFullscreenByLockRef = React.useRef(false);
  const lockEnforcingRef = React.useRef(false);
  lockEnforcingRef.current = Boolean(lockBridge.snapshot.enforcing);
  const offscreenLockEnforcingRef = React.useRef(false);
  offscreenLockEnforcingRef.current = Boolean(
    lockBridge.snapshot.enforcing && lockBridge.snapshot.mode === 'offscreen',
  );

  const pendingStartSelectionRef = React.useRef<Exclude<FocusSelection, null> | null>(null);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const settingsPanelRef = React.useRef<HTMLDivElement | null>(null);
  const settingsAnchorRef = React.useRef<HTMLElement | null>(null);
  const settingsPanelCloseTimerRef = React.useRef<number | null>(null);
  const fullscreenTransitionTimerRef = React.useRef<number | null>(null);
  const nativeFullscreenRequestedRef = React.useRef(false);
  const onFullscreenChangeRef = React.useRef(onFullscreenChange);
  const refreshAfterSessionCompletedRef = React.useRef<() => void>(() => {});
  const stopConfirmOpenRef = React.useRef(false);
  const stopConfirmRef = React.useRef<ReturnType<typeof modalApi.confirm> | null>(null);
  const stopConfirmSessionKeyRef = React.useRef<string | null>(null);
  const latestControllerStateRef = React.useRef<FocusTimerControllerState | null>(null);
  const latestLiveStartedAtMsRef = React.useRef<number | null>(null);
  const stopActionInFlightRef = React.useRef(false);
  const pomodoroMinutesSeqRef = React.useRef(0);
  const pomodoroMinutesInFlightRef = React.useRef(0);
  const confirmedPomodoroMinutesSeqRef = React.useRef(0);
  const pomodoroRoundsSeqRef = React.useRef(0);
  const pomodoroRoundsInFlightRef = React.useRef(0);
  const confirmedPomodoroRoundsSeqRef = React.useRef(0);
  const pendingPomodoroRoundsRef = React.useRef<number | null>(null);
  const pomodoroBreakSeqRef = React.useRef(0);
  const pomodoroBreakInFlightRef = React.useRef(0);
  const confirmedPomodoroBreakSeqRef = React.useRef(0);
  const pendingPomodoroBreakRef = React.useRef<number | null>(null);
  const initialPomodoroMinutes = appSettings?.focus?.defaultDuration ?? 25;
  const initialPomodoroSettings = normalizePomodoroSettings(appSettings?.focus?.pomodoro);
  const pomodoroMinutesRef = React.useRef(initialPomodoroMinutes);
  const latestAppPomodoroMinutesRef = React.useRef(initialPomodoroMinutes);
  const confirmedPomodoroMinutesRef = React.useRef(initialPomodoroMinutes);
  const pomodoroSettingsRef = React.useRef(initialPomodoroSettings);
  const latestAppPomodoroSettingsRef = React.useRef(initialPomodoroSettings);
  const confirmedPomodoroSettingsRef = React.useRef(initialPomodoroSettings);
  const [optimisticPomodoroMinutes, setOptimisticPomodoroMinutes] = React.useState<number | null>(null);
  const [optimisticPomodoroSettings, setOptimisticPomodoroSettings] = React.useState<ReturnType<typeof normalizePomodoroSettings> | null>(null);

  React.useEffect(() => {
    onFullscreenChangeRef.current = onFullscreenChange;
  }, [onFullscreenChange]);

  const clearFullscreenTransitionTimer = React.useCallback(() => {
    if (fullscreenTransitionTimerRef.current === null) return;
    window.clearTimeout(fullscreenTransitionTimerRef.current);
    fullscreenTransitionTimerRef.current = null;
  }, []);

  const clearSettingsPanelCloseTimer = React.useCallback(() => {
    if (settingsPanelCloseTimerRef.current === null) return;
    window.clearTimeout(settingsPanelCloseTimerRef.current);
    settingsPanelCloseTimerRef.current = null;
  }, []);

  const requestWindowFullscreen = React.useCallback((enabled: boolean) => {
    nativeFullscreenRequestedRef.current = enabled;
    const api = (window as unknown as { electronAPI?: Window['electronAPI'] }).electronAPI;
    if (!api?.setWindowFullscreen) {
      return Promise.resolve(false);
    }

    return api.setWindowFullscreen(enabled).catch(() => false);
  }, []);

  React.useEffect(() => () => {
    clearFullscreenTransitionTimer();
    clearSettingsPanelCloseTimer();
    if (nativeFullscreenRequestedRef.current && !offscreenLockEnforcingRef.current) {
      void requestWindowFullscreen(false);
      onFullscreenChangeRef.current?.(false);
    }
    stopConfirmRef.current?.destroy();
    stopConfirmRef.current = null;
    stopConfirmOpenRef.current = false;
    stopConfirmSessionKeyRef.current = null;
  }, [clearFullscreenTransitionTimer, clearSettingsPanelCloseTimer, requestWindowFullscreen]);

  React.useEffect(() => {
    let cancelled = false;
    let settingsSeq = 0;

    const fetchSettings = async () => {
      const seq = ++settingsSeq;
      try {
        const db = await getDB();
        if (!cancelled && seq === settingsSeq) {
          const rawSettings = db.settings;
          const nextSettings =
            rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings)
              ? rawSettings
              : null;
          setAppSettings(nextSettings);
          const defaultLockMode = nextSettings?.focus?.lock?.defaultMode;
          if (!userPickedLockModeRef.current && defaultLockMode) {
            setSelectedLockMode(defaultLockMode);
          }
          setSettingsLoaded(true);
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to load focus timer settings:', error);
          if (seq === settingsSeq) {
            setSettingsLoaded(true);
          }
        }
      }
    };

    void fetchSettings();

    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string; value?: unknown } | undefined;
      if (!detail?.key || detail.key === 'all') {
        void fetchSettings();
        return;
      }
      if (detail.key === 'settings') {
        if (detail.value === undefined || detail.value === null) {
          settingsSeq += 1;
          const nextSettings = mergeSettings();
          setAppSettings(nextSettings);
          const defaultLockMode = nextSettings?.focus?.lock?.defaultMode;
          if (!userPickedLockModeRef.current && defaultLockMode) {
            setSelectedLockMode(defaultLockMode);
          }
          setSettingsLoaded(true);
          return;
        }
        if (typeof detail.value !== 'object' || Array.isArray(detail.value)) {
          void fetchSettings();
          return;
        }
        settingsSeq += 1;
        const nextSettings = detail.value as AppSettings;
        setAppSettings(nextSettings);
        const defaultLockMode = nextSettings?.focus?.lock?.defaultMode;
        if (!userPickedLockModeRef.current && defaultLockMode) {
          setSelectedLockMode(defaultLockMode);
        }
        setSettingsLoaded(true);
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handler);
    return () => {
      cancelled = true;
      window.removeEventListener(DB_UPDATED_EVENT, handler);
    };
  }, []);

  const media = useFocusTimerMedia({
    initialVolume: appSettings?.focus?.sounds?.volume ?? 50,
    onError: (message) => messageApi.error(message),
    onImportFeedback: (title, added, skipped) => {
      modalApi.info({
        title,
        content: (
          <div>
            <div>已添加 {added} 个素材</div>
            {skipped.length > 0 ? (
              <div>
                <div>已跳过 {skipped.length} 个重复或不支持素材</div>
                <ul style={{ margin: '8px 0 0', paddingInlineStart: 18 }}>
                  {skipped.map((item, index) => (
                    <li key={`${index}-${item.name}-${item.reason}`}>
                      {item.name}：{item.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ),
      });
    },
  });
  const focusDisplay = useFocusDisplaySettings(appSettings);
  const { displaySettings } = focusDisplay;
  const focusFloatingDisplay = useFocusFloatingDisplaySettings();
  const {
    audioRef,
    backgrounds,
    noises,
    currentBg,
    currentNoise,
    isPlayingNoise,
    isMuted,
    volume,
    audioMode,
    bgMode,
    bgTimerInterval,
    setCurrentBg,
    setVolume,
    commitVolume,
    setAudioMode,
    setBgMode,
    setBgTimerInterval,
    startNoise,
    pauseNoise,
    toggleMute,
    playNoise,
    importMedia,
    removeBackground,
    removeNoise,
    makeThumbUrl,
    nextTrack,
    randomBackground,
  } = media;

  const sfxAudioCacheRef = React.useRef<Partial<Record<'start' | 'end' | 'break', HTMLAudioElement>>>({});

  React.useEffect(() => () => {
    const cache = sfxAudioCacheRef.current;
    for (const key of Object.keys(cache) as Array<'start' | 'end' | 'break'>) {
      const audio = cache[key];
      if (audio) {
        audio.pause?.();
        audio.removeAttribute?.('src');
        audio.load?.();
        delete cache[key];
      }
    }
  }, []);

  const playSfx = React.useCallback((fileName: 'start' | 'end' | 'break') => {
    if (appSettings?.focus?.sounds?.enabled === false) return;
    try {
      let audio = sfxAudioCacheRef.current[fileName];
      if (!audio) {
        audio = new Audio(resolveAppAssetUrl(`sounds/${fileName}.ogg`));
        sfxAudioCacheRef.current[fileName] = audio;
      }
      audio.currentTime = 0;
      audio.volume = clampAudioVolume(volume, 50);
      audio.play().catch(() => void 0);
    } catch (error) {
      console.warn('Failed to play focus SFX:', error);
    }
  }, [appSettings?.focus?.sounds?.enabled, volume]);

  const pomodoroSettings = React.useMemo(
    () => optimisticPomodoroSettings ?? normalizePomodoroSettings(appSettings?.focus?.pomodoro),
    [appSettings?.focus?.pomodoro, optimisticPomodoroSettings],
  );
  const effectivePomodoroMinutes = optimisticPomodoroMinutes ?? (appSettings?.focus?.defaultDuration ?? 25);

  React.useEffect(() => {
    const nextDuration = appSettings?.focus?.defaultDuration ?? 25;
    latestAppPomodoroMinutesRef.current = nextDuration;
    if (pomodoroMinutesInFlightRef.current > 0) return;
    confirmedPomodoroMinutesRef.current = nextDuration;
    pomodoroMinutesRef.current = nextDuration;
    setOptimisticPomodoroMinutes(null);
  }, [appSettings?.focus?.defaultDuration]);

  const syncPomodoroSettingsView = React.useCallback(() => {
    const base = normalizePomodoroSettings({
      ...latestAppPomodoroSettingsRef.current,
      rounds: confirmedPomodoroSettingsRef.current.rounds,
      shortBreakMinutes: confirmedPomodoroSettingsRef.current.shortBreakMinutes,
    });
    const noInFlight =
      pomodoroRoundsInFlightRef.current === 0
      && pomodoroBreakInFlightRef.current === 0;
    if (noInFlight) {
      pomodoroSettingsRef.current = base;
      setOptimisticPomodoroSettings(
        isSamePomodoroSettings(base, latestAppPomodoroSettingsRef.current) ? null : base,
      );
      return;
    }
    const next = normalizePomodoroSettings({
      ...base,
      ...(pendingPomodoroRoundsRef.current !== null ? { rounds: pendingPomodoroRoundsRef.current } : {}),
      ...(pendingPomodoroBreakRef.current !== null ? { shortBreakMinutes: pendingPomodoroBreakRef.current } : {}),
    });
    pomodoroSettingsRef.current = next;
    setOptimisticPomodoroSettings(
      isSamePomodoroSettings(next, latestAppPomodoroSettingsRef.current) ? null : next,
    );
  }, []);

  React.useEffect(() => {
    const prevAppSettings = latestAppPomodoroSettingsRef.current;
    const nextSettings = normalizePomodoroSettings(appSettings?.focus?.pomodoro);
    latestAppPomodoroSettingsRef.current = nextSettings;
    if (pomodoroRoundsInFlightRef.current === 0 && pomodoroBreakInFlightRef.current === 0) {
      confirmedPomodoroSettingsRef.current = nextSettings;
      pomodoroSettingsRef.current = nextSettings;
      setOptimisticPomodoroSettings(null);
      return;
    }
    if (
      pomodoroRoundsInFlightRef.current === 0
      && nextSettings.rounds !== prevAppSettings.rounds
    ) {
      confirmedPomodoroSettingsRef.current = normalizePomodoroSettings({
        ...confirmedPomodoroSettingsRef.current,
        rounds: nextSettings.rounds,
      });
    }
    if (
      pomodoroBreakInFlightRef.current === 0
      && nextSettings.shortBreakMinutes !== prevAppSettings.shortBreakMinutes
    ) {
      confirmedPomodoroSettingsRef.current = normalizePomodoroSettings({
        ...confirmedPomodoroSettingsRef.current,
        shortBreakMinutes: nextSettings.shortBreakMinutes,
      });
    }
    syncPomodoroSettingsView();
  }, [appSettings?.focus?.pomodoro, syncPomodoroSettingsView]);

  React.useEffect(() => {
    const defaultMode = appSettings?.focus?.lock?.defaultMode;
    if (!userPickedLockModeRef.current && defaultMode) {
      setSelectedLockMode(defaultMode);
    }
  }, [appSettings?.focus?.lock?.defaultMode]);

  const handleSelectLockMode = React.useCallback((mode: FocusLockMode) => {
    userPickedLockModeRef.current = true;
    setSelectedLockMode(mode);
  }, []);

  const handleOpenEmergencyUnlock = React.useCallback(() => {
    if (onOpenEmergencyUnlock) {
      onOpenEmergencyUnlock();
      return;
    }
    setIsUnlockModalOpen(true);
  }, [onOpenEmergencyUnlock]);

  // 独立渲染（无外层 App 壳层托管）时也响应主进程直达解锁事件
  React.useEffect(() => {
    if (onOpenEmergencyUnlock) return undefined;
    const unsub = lockBridge.onOpenUnlockModal(() => {
      setIsUnlockModalOpen(true);
    });
    return () => {
      unsub?.();
    };
  }, [lockBridge, onOpenEmergencyUnlock]);

  const controller = useFocusTimerController({
    defaultDurationMinutes: effectivePomodoroMinutes,
    pomodoroSettings,
    volume,
    soundsEnabled: appSettings?.focus?.sounds?.enabled !== false,
    selection,
    onSelectionChange: setSelection,
    lockMode: selectedLockMode,
    lockEnforcing: lockBridge.snapshot.enforcing,
    onRequireEmergencyUnlock: handleOpenEmergencyUnlock,
    onInfo: (message) => messageApi.info({ key: 'focus-info', content: message }),
    onWarning: (message) => messageApi.warning({ key: 'focus-warning', content: message }),
    onSuccess: (message) => messageApi.success({ key: 'focus-success', content: message }),
    onError: (message) => messageApi.error({ key: 'focus-error', content: message }),
    confirmStop: ({ onOk }) => {
      if (stopConfirmOpenRef.current) return;
      const openingState = latestControllerStateRef.current;
      if (
        !openingState
        || (openingState.status !== 'running' && openingState.status !== 'paused')
      ) {
        return;
      }
      const openedKey = getStopConfirmSessionKey(openingState, latestLiveStartedAtMsRef.current);
      stopConfirmOpenRef.current = true;
      stopConfirmSessionKeyRef.current = openedKey;
      stopConfirmRef.current = modalApi.confirm({
        title: '结束本次专注？',
        content: '结束后会保存当前专注段，休息时长不会计入。',
        okText: '结束',
        cancelText: '继续专注',
        onOk: async () => {
          const latestState = latestControllerStateRef.current;
          if (
            !latestState
            || (latestState.status !== 'running' && latestState.status !== 'paused')
            || getStopConfirmSessionKey(latestState, latestLiveStartedAtMsRef.current) !== openedKey
          ) {
            stopConfirmOpenRef.current = false;
            stopConfirmRef.current = null;
            stopConfirmSessionKeyRef.current = null;
            return;
          }
          if (stopActionInFlightRef.current) return;
          stopActionInFlightRef.current = true;
          try {
            await onOk();
          } finally {
            stopActionInFlightRef.current = false;
            stopConfirmOpenRef.current = false;
            stopConfirmRef.current = null;
            stopConfirmSessionKeyRef.current = null;
          }
        },
        onCancel: () => {
          stopConfirmOpenRef.current = false;
          stopConfirmRef.current = null;
          stopConfirmSessionKeyRef.current = null;
        },
        afterClose: () => {
          stopConfirmOpenRef.current = false;
          stopConfirmRef.current = null;
          stopConfirmSessionKeyRef.current = null;
        },
      });
    },
    playSfx,
    onSessionCompleted: () => refreshAfterSessionCompletedRef.current(),
  });
  latestControllerStateRef.current = controller.state;

  const showsLiveClock = controller.state.status !== 'completed'
    && (displaySettings.clockMode === 'clock' || displaySettings.clockMode === 'both');
  const showClockSeconds = displaySettings.showClockSeconds !== false;

  React.useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const tick = () => {
      if (disposed) return;
      // 非秒级显示态按分钟边界更新，避免每秒触发整页 React 重渲染（UX-03）。
      const intervalMs = showsLiveClock && showClockSeconds ? 1000 : 60_000;
      const delay = Math.max(250, intervalMs - (Date.now() % intervalMs));
      timeoutId = setTimeout(() => {
        if (disposed) return;
        setCurrentTime(dayjs());
        tick();
      }, delay);
    };

    setCurrentTime(dayjs());
    tick();

    return () => {
      disposed = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [showsLiveClock, showClockSeconds]);

  const controllerStateWithGap = controller.state as typeof controller.state & {
    rawStartedAtMs?: number | null;
    pendingClockJumpGapMs?: number;
    seq?: number;
  };
  const clockJumpNoticeKeyRef = React.useRef<string | null>(null);
  const liveStartedAtMs =
    controllerStateWithGap.rawStartedAtMs !== undefined
      ? controllerStateWithGap.rawStartedAtMs
      : controllerStateWithGap.startedAtMs;
  latestLiveStartedAtMsRef.current = liveStartedAtMs;

  const controllerStatus = controller.state.status;
  const controllerMode = controller.state.mode;
  const controllerCyclePhase = controller.state.cycle?.phase;
  const controllerCycleRoundInSet = controller.state.cycle?.roundInSet;
  const controllerCycleSetIndex = controller.state.cycle?.setIndex;

  React.useEffect(() => {
    if (!stopConfirmOpenRef.current) return;
    const isRunningOrPaused =
      controllerStatus === 'running' || controllerStatus === 'paused';
    const currentKey = getStopConfirmSessionKey(
      {
        mode: controllerMode,
        cycle: controllerCyclePhase
          ? {
              phase: controllerCyclePhase,
              roundInSet: controllerCycleRoundInSet ?? 0,
              setIndex: controllerCycleSetIndex ?? 0,
              roundsPerSet: 0,
              totalSets: 0,
              completedFocusRounds: 0,
              plannedFocusRounds: 0,
            }
          : null,
      },
      liveStartedAtMs,
    );
    if (!isRunningOrPaused || currentKey !== stopConfirmSessionKeyRef.current) {
      stopConfirmRef.current?.destroy();
      stopConfirmRef.current = null;
      stopConfirmOpenRef.current = false;
      stopConfirmSessionKeyRef.current = null;
    }
  }, [
    controllerCyclePhase,
    controllerCycleRoundInSet,
    controllerCycleSetIndex,
    controllerMode,
    controllerStatus,
    liveStartedAtMs,
  ]);

  const pendingClockJumpGapMs = controllerStateWithGap.pendingClockJumpGapMs;
  const clockJumpStatus = controllerStateWithGap.status;
  const clockJumpSeq = controllerStateWithGap.seq;
  const clockJumpElapsedMs = controllerStateWithGap.elapsedMs;

  React.useEffect(() => {
    if (
      clockJumpStatus !== 'paused'
      || typeof pendingClockJumpGapMs !== 'number'
      || pendingClockJumpGapMs <= 0
    ) {
      clockJumpNoticeKeyRef.current = null;
      return;
    }

    const dedupeKey = clockJumpSeq !== undefined
      ? `seq:${clockJumpSeq}:${pendingClockJumpGapMs}`
      : `elapsed:${clockJumpElapsedMs}:${pendingClockJumpGapMs}`;
    if (clockJumpNoticeKeyRef.current === dedupeKey) {
      return;
    }
    clockJumpNoticeKeyRef.current = dedupeKey;
    messageApi.warning({
      key: 'focus-clock-jump',
      content: '检测到系统时间向前跳变或长时间休眠，已为你自动暂停计时，确认后可继续。',
    });
  }, [clockJumpElapsedMs, clockJumpSeq, clockJumpStatus, messageApi, pendingClockJumpGapMs]);

  const timeDisplay = React.useMemo(
    () => buildFocusTimeDisplay(controller.state, displaySettings, currentTime),
    [controller.state, displaySettings, currentTime],
  );

  const records = useFocusRecords();
  const { setSelection: selectFocusTarget } = controller;

  const requestStartSelection = React.useCallback((nextSelection: Exclude<FocusSelection, null>) => {
    pendingStartSelectionRef.current = nextSelection;
    selectFocusTarget(nextSelection);
  }, [selectFocusTarget]);

  const currentDate = formatLogicalDate(currentTime, appSettings?.schedule?.dayStartHour ?? 0);
  const isSessionSelectionLocked =
    controller.state.status === 'running' || controller.state.status === 'paused';
  const targets = useFocusTargets({
    currentDate,
    bridgeHydrated: controller.hydrated,
    isSelectionLocked: isSessionSelectionLocked,
    selection,
    onSelectionChange: setSelection,
    onRequestStartSelection: requestStartSelection,
    rejectExternalStartIfBusy: controller.rejectExternalStartIfBusy,
    onOpenTaskDetail: setSelectedTaskForDetail,
    onError: (msg) => messageApi.error({ key: 'focus-error', content: msg }),
  });

  React.useEffect(() => {
    const taskMap = new Map(targets.raw.tasks.map((item) => [item.id, item]));
    if (selectedTaskForDetail) {
      const baseTaskId = resolveBaseTaskId(selectedTaskForDetail, taskMap);
      const baseTask = taskMap.get(baseTaskId);
      if (!baseTask || baseTask.deletedAt) {
        setSelectedTaskForDetail(null);
      }
    }
    if (editingTask) {
      const baseTaskId = resolveBaseTaskId(editingTask, taskMap);
      const baseTask = taskMap.get(baseTaskId);
      if (!baseTask || baseTask.deletedAt) {
        setEditingTask(null);
        setIsTaskEditModalVisible(false);
      }
    }
    if (selectedFocusLog && !records.focusLogs.some((item) => item.id === selectedFocusLog.id && !item.deletedAt)) {
      setSelectedFocusLog(null);
    }
  }, [editingTask, records.focusLogs, selectedFocusLog, selectedTaskForDetail, targets.raw.tasks]);

  const { refreshFocusRecords } = records;
  const { refreshTargets } = targets;

  React.useEffect(() => {
    refreshAfterSessionCompletedRef.current = () => {
      void refreshFocusRecords();
      void refreshTargets();
    };
  }, [refreshFocusRecords, refreshTargets]);

  React.useEffect(() => {
    const pendingSelection = pendingStartSelectionRef.current;
    if (!pendingSelection) return;
    if (!settingsLoaded) return;
    if (controller.state.status === 'running' || controller.state.status === 'paused') {
      pendingStartSelectionRef.current = null;
      return;
    }
    if (!sameSelection(selection, pendingSelection)) {
      pendingStartSelectionRef.current = null;
      return;
    }

    if (controller.state.mode !== 'stopwatch') {
      controller.setMode('stopwatch');
      return;
    }

    pendingStartSelectionRef.current = null;
    if (controller.startNew) {
      controller.startNew();
    } else {
      controller.start();
    }
  }, [controller, selection, settingsLoaded]);

  React.useEffect(() => {
    const isBusy = controller.state.status === 'running' || controller.state.status === 'paused';
    const event = new CustomEvent('focus-timer-status', {
      detail: { isActive: isBusy },
    });
    window.dispatchEvent(event);
    try {
      localStorage.removeItem('focus_active');
    } catch {
      // 忽略存储受限环境异常
    }
  }, [controller.state.status]);

  const handleEnterFullscreen = React.useCallback(() => {
    if (isFullScreen && fullscreenTransition !== 'exiting') return;

    setActiveSettingsPanel(null);
    setRenderedSettingsPanel(null);
    settingsAnchorRef.current = null;
    clearSettingsPanelCloseTimer();
    clearFullscreenTransitionTimer();
    setFullscreenTransition('entering');
    setIsFullScreen(true);
    onFullscreenChangeRef.current?.(true);
    void requestWindowFullscreen(true);

    fullscreenTransitionTimerRef.current = window.setTimeout(() => {
      fullscreenTransitionTimerRef.current = null;
      setFullscreenTransition('idle');
    }, FULLSCREEN_ENTER_TRANSITION_MS);
  }, [
    clearFullscreenTransitionTimer,
    clearSettingsPanelCloseTimer,
    fullscreenTransition,
    isFullScreen,
    requestWindowFullscreen,
  ]);

  const handleExitFullscreen = React.useCallback(() => {
    if (lockEnforcingRef.current) {
      handleOpenEmergencyUnlock();
      return;
    }
    if ((!isFullScreen && fullscreenTransition !== 'entering') || fullscreenTransition === 'exiting') return;

    autoFullscreenByLockRef.current = false;
    setActiveSettingsPanel(null);
    setRenderedSettingsPanel(null);
    settingsAnchorRef.current = null;
    clearSettingsPanelCloseTimer();
    clearFullscreenTransitionTimer();
    setFullscreenTransition('exiting');

    fullscreenTransitionTimerRef.current = window.setTimeout(() => {
      fullscreenTransitionTimerRef.current = null;
      setIsFullScreen(false);
      setFullscreenTransition('idle');
      onFullscreenChangeRef.current?.(false);
      void requestWindowFullscreen(false);
    }, FULLSCREEN_EXIT_TRANSITION_MS);
  }, [
    clearFullscreenTransitionTimer,
    clearSettingsPanelCloseTimer,
    fullscreenTransition,
    handleOpenEmergencyUnlock,
    isFullScreen,
    requestWindowFullscreen,
  ]);

  React.useEffect(() => {
    if (lockBridge.snapshot.enforcing && lockBridge.snapshot.mode === 'offscreen') {
      if (fullscreenTransition === 'exiting') {
        autoFullscreenByLockRef.current = true;
        clearFullscreenTransitionTimer();
        setFullscreenTransition('idle');
        setIsFullScreen(true);
        onFullscreenChangeRef.current?.(true);
        void requestWindowFullscreen(true);
        return;
      }
      if (!isFullScreen) {
        autoFullscreenByLockRef.current = true;
        handleEnterFullscreen();
      }
      return;
    }

    if (!lockBridge.snapshot.enforcing) {
      const isBreakGraceWindow =
        lockBridge.snapshot.active
        && lockBridge.snapshot.phase === 'break-paused'
        && lockBridge.snapshot.graceRemainingSeconds > 0;
      if (!isBreakGraceWindow) {
        setIsUnlockModalOpen(false);
      }
      if (autoFullscreenByLockRef.current && isFullScreen) {
        autoFullscreenByLockRef.current = false;
        handleExitFullscreen();
      }
    }
  }, [
    clearFullscreenTransitionTimer,
    fullscreenTransition,
    handleEnterFullscreen,
    handleExitFullscreen,
    isFullScreen,
    lockBridge.snapshot.active,
    lockBridge.snapshot.enforcing,
    lockBridge.snapshot.graceRemainingSeconds,
    lockBridge.snapshot.mode,
    lockBridge.snapshot.phase,
    requestWindowFullscreen,
  ]);

  const closeSettingsPanel = React.useCallback(() => {
    if (!renderedSettingsPanel) {
      setActiveSettingsPanel(null);
      return;
    }

    clearSettingsPanelCloseTimer();
    setActiveSettingsPanel(null);
    setSettingsPanelMotion('closing');
    settingsPanelCloseTimerRef.current = window.setTimeout(() => {
      settingsPanelCloseTimerRef.current = null;
      setRenderedSettingsPanel(null);
      settingsAnchorRef.current = null;
      setSettingsPanelMotion('open');
    }, SETTINGS_PANEL_EXIT_TRANSITION_MS);
  }, [clearSettingsPanelCloseTimer, renderedSettingsPanel]);

  const computeSettingsPanelPosition = React.useCallback((
    anchor: HTMLElement,
    panelEl?: HTMLElement | null,
  ) => {
    const rootBox = rootRef.current?.getBoundingClientRect();
    const anchorBox = anchor.getBoundingClientRect();
    const rootLeft = rootBox?.left ?? 0;
    const rootTop = rootBox?.top ?? 0;
    const rootWidth = rootBox && rootBox.width > 0 ? rootBox.width : window.innerWidth;
    const rootHeight = rootBox && rootBox.height > 0 ? rootBox.height : window.innerHeight;
    const measuredWidth = panelEl && panelEl.offsetWidth > 0 ? panelEl.offsetWidth : SETTINGS_PANEL_WIDTH;
    const panelWidth = Math.min(measuredWidth, Math.max(0, rootWidth - SETTINGS_PANEL_MARGIN * 2));
    const maxLeft = Math.max(SETTINGS_PANEL_MARGIN, rootWidth - panelWidth - SETTINGS_PANEL_MARGIN);
    const nextLeft = Math.max(
      SETTINGS_PANEL_MARGIN,
      Math.min(anchorBox.left - rootLeft, maxLeft),
    );
    const rawBottom = rootHeight - (anchorBox.top - rootTop) + SETTINGS_PANEL_GAP;
    const maxBottom = Math.max(
      SETTINGS_PANEL_MARGIN,
      rootHeight - SETTINGS_PANEL_MIN_VISIBLE_HEIGHT - SETTINGS_PANEL_MARGIN,
    );
    const nextBottom = Math.max(
      SETTINGS_PANEL_MARGIN,
      Math.min(rawBottom, maxBottom),
    );
    const nextMaxHeight = Math.max(
      SETTINGS_PANEL_MIN_VISIBLE_HEIGHT,
      Math.min(SETTINGS_PANEL_MAX_HEIGHT, rootHeight - nextBottom - SETTINGS_PANEL_MARGIN),
    );

    return {
      bottom: Math.round(nextBottom),
      left: Math.round(nextLeft),
      maxHeight: Math.round(nextMaxHeight),
    };
  }, []);

  const toggleSettingsPanel = React.useCallback((
    panel: FocusSettingsPanelKey,
    anchor: HTMLElement,
  ) => {
    if (activeSettingsPanel === panel) {
      closeSettingsPanel();
      return;
    }

    clearSettingsPanelCloseTimer();
    settingsAnchorRef.current = anchor;
    setSettingsPanelPosition(computeSettingsPanelPosition(anchor, settingsPanelRef.current));
    setRenderedSettingsPanel(panel);
    setSettingsPanelMotion('open');
    setActiveSettingsPanel(panel);
  }, [activeSettingsPanel, clearSettingsPanelCloseTimer, closeSettingsPanel, computeSettingsPanelPosition]);

  React.useLayoutEffect(() => {
    if (!activeSettingsPanel || !renderedSettingsPanel) return undefined;

    const updatePosition = () => {
      const anchor = settingsAnchorRef.current;
      if (!anchor || !anchor.isConnected) return;
      const next = computeSettingsPanelPosition(anchor, settingsPanelRef.current);
      setSettingsPanelPosition((previous) => (
        previous.bottom === next.bottom
        && previous.left === next.left
        && previous.maxHeight === next.maxHeight
          ? previous
          : next
      ));
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updatePosition);
      if (rootRef.current) observer.observe(rootRef.current);
      if (settingsPanelRef.current) observer.observe(settingsPanelRef.current);
    }
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updatePosition);
    };
  }, [activeSettingsPanel, computeSettingsPanelPosition, isFullScreen, renderedSettingsPanel]);

  const showMissingSelectionWarning = React.useCallback(() => {
    messageApi.warning({ key: 'focus-missing-selection', content: '请先选择专注内容' });
  }, [messageApi]);

  React.useEffect(() => {
    if (!activeSettingsPanel) return undefined;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (settingsPanelRef.current?.contains(target)) return;
      if (target instanceof HTMLElement && target.closest('[data-focus-settings-trigger="true"]')) return;
      if (target instanceof HTMLElement && isSettingsPanelPortalTarget(target)) return;
      closeSettingsPanel();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.repeat || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (hasVisibleAntdOverlay()) return;
      event.preventDefault();
      event.stopPropagation();
      closeSettingsPanel();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeSettingsPanel, closeSettingsPanel]);

  const allowManualEntry = appSettings?.focus?.allowManualEntry !== false;
  const todayStats = useFocusTodayStats(records.focusLogs, currentDate);

  /* 番茄钟参数浮层（未开始可调）：维护乐观 ref 与在途计数并走 updateUserSettings 最小 patch 合并，避免连续点击被旧回报覆写并在失败时回退。 */
  const changePomodoroMinutes = React.useCallback(async (minutes: number) => {
    const seq = ++pomodoroMinutesSeqRef.current;
    pomodoroMinutesInFlightRef.current += 1;
    pomodoroMinutesRef.current = minutes;
    setOptimisticPomodoroMinutes(minutes);
    try {
      const result = await updateUserSettings({
        focus: {
          defaultDuration: minutes,
        },
      });
      const savedMinutes = result?.settings?.focus?.defaultDuration ?? minutes;
      if (seq > confirmedPomodoroMinutesSeqRef.current) {
        confirmedPomodoroMinutesSeqRef.current = seq;
        confirmedPomodoroMinutesRef.current = savedMinutes;
      }
      if (seq === pomodoroMinutesSeqRef.current) {
        pomodoroMinutesRef.current = savedMinutes;
      }
    } catch (error) {
      if (seq === pomodoroMinutesSeqRef.current) {
        const rollbackMinutes = confirmedPomodoroMinutesRef.current;
        pomodoroMinutesRef.current = rollbackMinutes;
        setOptimisticPomodoroMinutes(
          rollbackMinutes === latestAppPomodoroMinutesRef.current ? null : rollbackMinutes,
        );
      }
      console.error('Failed to update pomodoro duration:', error);
      messageApi.error({ key: 'focus-error', content: '保存番茄钟时长失败，已恢复原设置' });
    } finally {
      pomodoroMinutesInFlightRef.current = Math.max(0, pomodoroMinutesInFlightRef.current - 1);
      if (pomodoroMinutesInFlightRef.current === 0) {
        const confirmedMinutes = confirmedPomodoroMinutesRef.current;
        pomodoroMinutesRef.current = confirmedMinutes;
        setOptimisticPomodoroMinutes(
          latestAppPomodoroMinutesRef.current === confirmedMinutes ? null : confirmedMinutes,
        );
      }
    }
  }, [messageApi]);
  const changePomodoroRounds = React.useCallback(async (rounds: number) => {
    const seq = ++pomodoroRoundsSeqRef.current;
    pomodoroRoundsInFlightRef.current += 1;
    const nextRounds = normalizePomodoroSettings({
      ...pomodoroSettingsRef.current,
      rounds,
    }).rounds;
    pendingPomodoroRoundsRef.current = nextRounds;
    syncPomodoroSettingsView();
    try {
      const result = await updateUserSettings({
        focus: {
          pomodoro: { rounds: nextRounds },
        },
      });
      const savedRounds = result?.settings?.focus?.pomodoro
        ? normalizePomodoroSettings(result.settings.focus.pomodoro).rounds
        : nextRounds;
      if (seq > confirmedPomodoroRoundsSeqRef.current) {
        confirmedPomodoroRoundsSeqRef.current = seq;
        confirmedPomodoroSettingsRef.current = normalizePomodoroSettings({
          ...confirmedPomodoroSettingsRef.current,
          rounds: savedRounds,
        });
      }
      if (seq === pomodoroRoundsSeqRef.current) {
        pendingPomodoroRoundsRef.current = null;
      }
    } catch (error) {
      if (seq === pomodoroRoundsSeqRef.current) {
        pendingPomodoroRoundsRef.current = null;
      }
      console.error('Failed to update pomodoro rounds:', error);
      messageApi.error({ key: 'focus-error', content: '保存番茄钟轮数失败，已恢复原设置' });
    } finally {
      pomodoroRoundsInFlightRef.current = Math.max(0, pomodoroRoundsInFlightRef.current - 1);
      syncPomodoroSettingsView();
    }
  }, [messageApi, syncPomodoroSettingsView]);
  const changePomodoroBreak = React.useCallback(async (minutes: number) => {
    const seq = ++pomodoroBreakSeqRef.current;
    pomodoroBreakInFlightRef.current += 1;
    const nextBreak = normalizePomodoroSettings({
      ...pomodoroSettingsRef.current,
      shortBreakMinutes: minutes,
    }).shortBreakMinutes;
    pendingPomodoroBreakRef.current = nextBreak;
    syncPomodoroSettingsView();
    try {
      const result = await updateUserSettings({
        focus: {
          pomodoro: { shortBreakMinutes: nextBreak },
        },
      });
      const savedBreak = result?.settings?.focus?.pomodoro
        ? normalizePomodoroSettings(result.settings.focus.pomodoro).shortBreakMinutes
        : nextBreak;
      if (seq > confirmedPomodoroBreakSeqRef.current) {
        confirmedPomodoroBreakSeqRef.current = seq;
        confirmedPomodoroSettingsRef.current = normalizePomodoroSettings({
          ...confirmedPomodoroSettingsRef.current,
          shortBreakMinutes: savedBreak,
        });
      }
      if (seq === pomodoroBreakSeqRef.current) {
        pendingPomodoroBreakRef.current = null;
      }
    } catch (error) {
      if (seq === pomodoroBreakSeqRef.current) {
        pendingPomodoroBreakRef.current = null;
      }
      console.error('Failed to update pomodoro break:', error);
      messageApi.error({ key: 'focus-error', content: '保存休息时长失败，已恢复原设置' });
    } finally {
      pomodoroBreakInFlightRef.current = Math.max(0, pomodoroBreakInFlightRef.current - 1);
      syncPomodoroSettingsView();
    }
  }, [messageApi, syncPomodoroSettingsView]);

  const handleToggleMute = React.useCallback(() => {
    const result = toggleMute();
    if (result === 'empty') {
      messageApi.info({ key: 'focus-audio-mute', content: '暂无背景音，导入后可循环播放' });
    }
  }, [messageApi, toggleMute]);

  const handleGuardedImportMedia = React.useCallback((
    kind: 'audio' | 'background',
    mode: 'files' | 'folder',
  ) => {
    if (offscreenLockEnforcingRef.current) {
      messageApi.warning({
        key: 'focus-lock-import-blocked',
        content: '离屏锁屏中暂不支持导入本地文件',
      });
      return;
    }
    void importMedia(kind, mode);
  }, [importMedia, messageApi]);

  const isOffscreenLockEnforcing = Boolean(
    lockBridge.snapshot.enforcing && lockBridge.snapshot.mode === 'offscreen',
  );

  const fullscreenTasks = React.useMemo(
    () => targets.state.tasks
      .filter((task) => !task.completed)
      .map((task) => ({ id: task.id, title: task.title, color: task.color ?? task.sourceTask.color })),
    [targets.state.tasks],
  );
  const fullscreenHabits = React.useMemo(
    () => targets.state.habits
      .filter((habit) => !habit.completed)
      .map((habit) => ({ id: habit.id, title: habit.title })),
    [targets.state.habits],
  );

  return (
    <div
      className="focus-timer-root"
      data-fullscreen-transition={fullscreenTransition}
      ref={rootRef}
    >
      <audio ref={audioRef} loop={audioMode === 'single'} />

      {isFullScreen ? (
        <FocusFullscreenScene
          controller={controller}
          media={media}
          timeDisplay={timeDisplay}
          pomodoroMinutes={effectivePomodoroMinutes}
          pomodoroRounds={pomodoroSettings.rounds}
          pomodoroBreakMinutes={pomodoroSettings.shortBreakMinutes}
          pomodoroEnabled={pomodoroSettings.enabled}
          onPomodoroMinutesChange={changePomodoroMinutes}
          onPomodoroRoundsChange={changePomodoroRounds}
          onPomodoroBreakChange={changePomodoroBreak}
          tasks={fullscreenTasks}
          habits={fullscreenHabits}
          activeSettingsPanel={activeSettingsPanel}
          onOpenAudioPanel={(anchor) => toggleSettingsPanel('audio', anchor)}
          onOpenBackgroundPanel={(anchor) => toggleSettingsPanel('background', anchor)}
          onOpenDisplayPanel={(anchor) => toggleSettingsPanel('display', anchor)}
          onExitFullscreen={handleExitFullscreen}
          onStartUnavailable={showMissingSelectionWarning}
          selectedLockMode={selectedLockMode}
          lockSnapshot={lockBridge.snapshot}
          onSelectLockMode={handleSelectLockMode}
          onOpenEmergencyUnlock={handleOpenEmergencyUnlock}
        />
      ) : (
        <FocusTimerPaperScene
          controller={controller}
          media={media}
          timeDisplay={timeDisplay}
          targets={targets}
          records={records}
          todayStats={todayStats}
          achievements={records.achievements}
          pomodoroMinutes={effectivePomodoroMinutes}
          pomodoroRounds={pomodoroSettings.rounds}
          pomodoroBreakMinutes={pomodoroSettings.shortBreakMinutes}
          pomodoroEnabled={pomodoroSettings.enabled}
          onPomodoroMinutesChange={changePomodoroMinutes}
          onPomodoroRoundsChange={changePomodoroRounds}
          onPomodoroBreakChange={changePomodoroBreak}
          allowManualEntry={allowManualEntry}
          currentDate={currentDate}
          onManualEntry={() => setIsManualModalVisible(true)}
          onOpenRecord={setSelectedFocusLog}
          onFullscreen={handleEnterFullscreen}
          onStartUnavailable={showMissingSelectionWarning}
          onOpenAudioPanel={(anchor) => toggleSettingsPanel('audio', anchor)}
          onOpenBackgroundPanel={(anchor) => toggleSettingsPanel('background', anchor)}
          onOpenDisplayPanel={(anchor) => toggleSettingsPanel('display', anchor)}
          activeSettingsPanel={activeSettingsPanel}
          isSettingsPanelOpen={Boolean(activeSettingsPanel)}
          selectedLockMode={selectedLockMode}
          lockSnapshot={lockBridge.snapshot}
          onSelectLockMode={handleSelectLockMode}
          onOpenEmergencyUnlock={handleOpenEmergencyUnlock}
        />
      )}

      {!onOpenEmergencyUnlock ? (
        <FocusLockUnlockModal
          open={isUnlockModalOpen}
          lockSnapshot={lockBridge.snapshot}
          onClose={() => setIsUnlockModalOpen(false)}
          onConfirmUnlock={lockBridge.requestUnlock}
          onBeginUnlockChallenge={lockBridge.beginUnlockChallenge}
          onCancelUnlockChallenge={lockBridge.cancelUnlockChallenge}
        />
      ) : null}

      {renderedSettingsPanel ? (
        <div
          ref={settingsPanelRef}
          className={`focus-timer-panel focus-timer-panel--${renderedSettingsPanel}`}
          data-testid="focus-settings-popover"
          data-active-panel={renderedSettingsPanel}
          data-state={settingsPanelMotion}
          data-dark-surface={media.selectedAtmosphereBackgroundUrl ? 'true' : undefined}
          role="dialog"
          aria-label={
            renderedSettingsPanel === 'audio'
              ? '背景音设置'
              : renderedSettingsPanel === 'background'
                ? '背景图设置'
                : '显示设置'
          }
          style={{
            bottom: settingsPanelPosition.bottom,
            left: settingsPanelPosition.left,
            maxHeight: settingsPanelPosition.maxHeight,
          }}
        >
          {renderedSettingsPanel === 'display' ? (
            <Suspense fallback={dialogFallback}>
              <FocusTimerDisplayPanel
                clockMode={displaySettings.clockMode}
                clockHourCycle={displaySettings.clockHourCycle}
                showClockSeconds={displaySettings.showClockSeconds}
                timeSize={displaySettings.timeSize}
                fontFamily={displaySettings.fontFamily}
                floatingLayoutPreset={focusFloatingDisplay.displaySettings.layoutPreset}
                floatingShowTargetName={focusFloatingDisplay.displaySettings.showTargetName}
                floatingWidth={focusFloatingDisplay.displaySettings.width}
                floatingHeight={focusFloatingDisplay.displaySettings.height}
                onClockModeChange={focusDisplay.setClockMode}
                onClockHourCycleChange={focusDisplay.setClockHourCycle}
                onShowClockSecondsChange={focusDisplay.setShowClockSeconds}
                onTimeSizeChange={focusDisplay.setTimeSize}
                onFontFamilyChange={focusDisplay.setFontFamily}
                onFloatingLayoutPresetChange={focusFloatingDisplay.setLayoutPreset}
                onFloatingShowTargetNameChange={focusFloatingDisplay.setShowTargetName}
                onFloatingWidthChange={focusFloatingDisplay.setWidth}
                onFloatingHeightChange={focusFloatingDisplay.setHeight}
              />
            </Suspense>
          ) : null}

          {renderedSettingsPanel === 'audio' ? (
            <Suspense fallback={dialogFallback}>
              <FocusTimerAudioPanel
                isPlayingNoise={isPlayingNoise}
                isMuted={isMuted}
                audioMode={audioMode}
                volume={volume}
                noises={noises}
                currentNoise={currentNoise}
                importDisabled={isOffscreenLockEnforcing}
                onTogglePlayback={(checked) => {
                  if (checked) startNoise();
                  else pauseNoise();
                }}
                onToggleMute={handleToggleMute}
                onImportFiles={() => handleGuardedImportMedia('audio', 'files')}
                onImportFolder={() => handleGuardedImportMedia('audio', 'folder')}
                onNextTrack={nextTrack}
                onAudioModeChange={setAudioMode}
                onVolumeChange={setVolume}
                onVolumeCommit={commitVolume}
                onSelectNoise={playNoise}
                onRemoveNoise={removeNoise}
              />
            </Suspense>
          ) : null}

          {renderedSettingsPanel === 'background' ? (
            <Suspense fallback={dialogFallback}>
              <FocusTimerBackgroundPanel
                backgrounds={backgrounds}
                currentBg={currentBg}
                bgMode={bgMode}
                bgTimerInterval={bgTimerInterval}
                importDisabled={isOffscreenLockEnforcing}
                onBgModeChange={setBgMode}
                onBgTimerIntervalChange={setBgTimerInterval}
                onImportFiles={() => handleGuardedImportMedia('background', 'files')}
                onImportFolder={() => handleGuardedImportMedia('background', 'folder')}
                onNextBackground={randomBackground}
                onClearBackground={() => setCurrentBg(getDefaultFocusBackgroundId())}
                onSelectBackground={setCurrentBg}
                onRemoveBackground={removeBackground}
                makeThumbUrl={makeThumbUrl}
              />
            </Suspense>
          ) : null}
        </div>
      ) : null}

      {isManualModalVisible && allowManualEntry ? (
        <Suspense fallback={dialogFallback}>
          <SupplementaryFocusModal
            visible={isManualModalVisible}
            onCancel={() => setIsManualModalVisible(false)}
            onSuccess={() => {
              setIsManualModalVisible(false);
              void records.refreshFocusRecords();
              void targets.refreshTargets();
            }}
          />
        </Suspense>
      ) : null}

      {selectedFocusLog ? (
        <Suspense fallback={dialogFallback}>
          <FocusRecordDetailModal
            visible={!!selectedFocusLog}
            record={selectedFocusLog}
            onCancel={() => setSelectedFocusLog(null)}
            onSuccess={() => {
              setSelectedFocusLog(null);
              void records.refreshFocusRecords();
              void targets.refreshTargets();
            }}
          />
        </Suspense>
      ) : null}

      {isTaskEditModalVisible ? (
        <Suspense fallback={dialogFallback}>
          <TaskEditModal
            visible={isTaskEditModalVisible}
            task={editingTask}
            onCancel={() => {
              setIsTaskEditModalVisible(false);
              setEditingTask(null);
            }}
            onSuccess={() => {
              setIsTaskEditModalVisible(false);
              setEditingTask(null);
              void targets.refreshTargets();
            }}
          />
        </Suspense>
      ) : null}

      {selectedTaskForDetail ? (
        isProjectTask(selectedTaskForDetail) ? (
          <Suspense fallback={dialogFallback}>
            <ProgressTaskInfoModal
              open={!!selectedTaskForDetail}
              task={selectedTaskForDetail}
              todayDate={currentDate}
              dayStartHour={appSettings?.schedule?.dayStartHour}
              onClose={() => setSelectedTaskForDetail(null)}
              onEdit={(task) => {
                setSelectedTaskForDetail(null);
                setEditingTask(task);
                setIsTaskEditModalVisible(true);
              }}
              onChanged={() => void targets.refreshTargets()}
            />
          </Suspense>
        ) : (
          <Suspense fallback={dialogFallback}>
            <TaskInfoModal
              open={!!selectedTaskForDetail}
              task={selectedTaskForDetail}
              todayDate={currentDate}
              onClose={() => setSelectedTaskForDetail(null)}
              onEdit={(task) => {
                setSelectedTaskForDetail(null);
                setEditingTask(task);
                setIsTaskEditModalVisible(true);
              }}
              onChanged={() => void targets.refreshTargets()}
            />
          </Suspense>
        )
      ) : null}
    </div>
  );
};

export default FocusTimer;
