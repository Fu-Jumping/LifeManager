import type React from 'react';
import type { FocusLog, Habit, HabitRecord, PomodoroSettings, Task } from '../../types';
import type {
  FocusCycleState,
  FocusSessionMode,
  FocusSessionSelection,
  FocusSessionStatus,
} from '../../shared/focusSessionTypes';
import type { FocusLockMode } from '../../shared/focusLockTypes';

export type FocusTimerMode = FocusSessionMode;

export type FocusSettingsPanelKey = 'audio' | 'background' | 'display';

export type FocusSelection = FocusSessionSelection;

export interface FocusTimerControllerState {
  status: FocusSessionStatus;
  mode: FocusTimerMode;
  customMinutes: number;
  hasStarted: boolean;
  isActive: boolean;
  timeSeconds: number;
  initialTimeSeconds: number;
  startedAtMs: number | null;
  elapsedMs: number;
  displayTime: string;
  statusLabel: '未开始' | '专注中' | '休息中' | '暂停中' | '已完成';
  modeStatusLabel: string;
  selection: FocusSelection;
  canStart: boolean;
  cycle: FocusCycleState | null;
  estimatedEndAtMs?: number;
}

export interface UseFocusTimerControllerOptions {
  defaultDurationMinutes: number;
  pomodoroSettings: PomodoroSettings;
  volume: number;
  soundsEnabled: boolean;
  selection: FocusSelection;
  onSelectionChange: (selection: FocusSelection) => void;
  onInfo: (message: string) => void;
  onWarning: (message: string) => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  confirmStop: (options: { onOk: () => Promise<void> }) => void;
  playSfx: (fileName: 'start' | 'end' | 'break') => void;
  onSessionCompleted?: () => void;
  lockMode?: FocusLockMode;
  lockEnforcing?: boolean;
  onRequireEmergencyUnlock?: () => void;
}

export interface UseFocusTimerControllerResult {
  state: FocusTimerControllerState;
  hydrated: boolean;
  setMode: (mode: FocusTimerMode) => void;
  setCustomMinutes: (minutes: number) => void;
  setSelection: (selection: FocusSelection) => void;
  start: () => void;
  startNew: () => void;
  pause: () => void;
  resume: () => void;
  requestStop: () => void;
  reset: () => Promise<boolean>;
  skipBreak: () => Promise<boolean>;
  rejectExternalStartIfBusy: () => boolean;
  showFloating: () => Promise<boolean>;
  toggleFloating: () => Promise<boolean>;
}

export type FocusRecentRecordPlantAsset =
  | 'mpnkv0zu-vhh5w3e.png'
  | 'mpnkv0zu-fu4329x.png'
  | 'mpnkv0zu-d1w8whw.png'
  | 'mpnkv0zu-v4qpckq.png';

export interface FocusRecentRecordView {
  id: string;
  date: string;
  label: string;
  duration: number;
  plantAssetName: FocusRecentRecordPlantAsset;
  log: FocusLog;
}

export interface FocusAchievementView {
  key: 'sprout' | 'growth' | 'bloom';
  title: string;
  threshold: 10 | 50 | 100;
  unlocked: boolean;
  progressText: string;
  assetName: 'mpnkv0zu-giaj6in.png' | 'mpnkv0zu-jjjualy.png' | 'mpnkv0zu-qggw76n.png';
}

export interface FocusTaskView {
  id: string;
  title: string;
  timeLabel?: string;
  /** 原型副行「场景 · 预估 xx 分钟」（原型 30771） */
  scene?: Task['scene'];
  estimatedMinutes?: number;
  color?: string;
  completed: boolean;
  sourceTask: Task;
}

export interface FocusHabitView {
  id: string;
  title: string;
  type: Habit['type'];
  unit?: string;
  goal?: number;
  currentValue: number;
  completed: boolean;
  sourceHabit: Habit;
}

export interface FocusTargetsState {
  tasks: FocusTaskView[];
  habits: FocusHabitView[];
  activeTab: 'tasks' | 'habits';
  dbLoaded: boolean;
}

export interface FocusTargetsActions {
  setActiveTab: (tab: 'tasks' | 'habits') => void;
  completeTask: (task: FocusTaskView) => Promise<void>;
  openTaskDetail: (task: FocusTaskView) => void;
  startTaskFocus: (task: FocusTaskView) => void;
  toggleBooleanHabit: (habit: FocusHabitView) => Promise<void>;
  incrementCountHabit: (habit: FocusHabitView) => Promise<void>;
  startHabitFocus: (habit: FocusHabitView) => void;
}

export interface UseFocusTargetsOptions {
  currentDate?: string;
  bridgeHydrated?: boolean;
  isSelectionLocked?: boolean;
  selection: FocusSelection;
  onSelectionChange: (selection: FocusSelection) => void;
  onRequestStartSelection: (selection: Exclude<FocusSelection, null>) => void;
  rejectExternalStartIfBusy: () => boolean;
  onOpenTaskDetail: (task: Task) => void;
  onError?: (message: string) => void;
}

export interface UseFocusTargetsResult {
  state: FocusTargetsState;
  actions: FocusTargetsActions;
  refreshTargets: () => Promise<void>;
  raw: {
    tasks: Task[];
    habits: Habit[];
    habitRecords: HabitRecord[];
  };
}

export interface UseFocusRecordsResult {
  focusLogs: FocusLog[];
  recentRecords: FocusRecentRecordView[];
  completedFocusCount: number;
  achievements: FocusAchievementView[];
  refreshFocusRecords: () => Promise<void>;
}

export interface FocusBackgroundItem {
  id: string;
  name: string;
  path: string;
  isCustom?: boolean;
}

export interface FocusNoiseItem {
  id: string;
  name: string;
  path: string;
  isCustom?: boolean;
}

export interface UseFocusTimerMediaResult {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  backgrounds: FocusBackgroundItem[];
  noises: FocusNoiseItem[];
  currentBg: string | null;
  currentNoise: string | null;
  isPlayingNoise: boolean;
  isMuted: boolean;
  volume: number;
  audioMode: 'sequence' | 'random' | 'single';
  bgMode: 'static' | 'random_timer';
  bgTimerInterval: number;
  cardOpacity: number;
  selectedAtmosphereBackgroundUrl: string | null;
  makeThumbUrl: (src: string, size?: number) => string;
  setCurrentBg: (id: string | null) => void;
  setCurrentNoise: (id: string | null) => void;
  setVolume: (volume: number, options?: { dragging?: boolean }) => void;
  commitVolume: (volume: number) => void;
  setAudioMode: (mode: 'sequence' | 'random' | 'single') => void;
  setBgMode: (mode: 'static' | 'random_timer') => void;
  setBgTimerInterval: (minutes: number) => void;
  setCardOpacity: (opacity: number) => void;
  startNoise: () => void;
  pauseNoise: () => void;
  toggleMute: () => 'muted' | 'unmuted' | 'started' | 'empty';
  playNoise: (noiseId: string) => void;
  nextTrack: () => void;
  randomBackground: () => void;
  randomNoise: () => void;
  importMedia: (kind: 'background' | 'audio', mode: 'files' | 'folder') => Promise<void>;
  removeBackground: (id: string) => void;
  removeNoise: (id: string) => void;
}
