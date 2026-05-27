import React, { useState, useEffect, useRef, useMemo } from 'react';
import { App as AntdApp, Button, Space, InputNumber, Input, Card, Typography, Select, Tag, Empty, Tooltip, Popover, Tabs, Progress, Modal } from 'antd';
import { 
    PlayCircleFilled, PauseCircleFilled, StopFilled, FullscreenOutlined, FullscreenExitOutlined, 
    PlusCircleOutlined, ClockCircleOutlined, CheckCircleOutlined, InfoCircleOutlined,
    MenuFoldOutlined, MenuUnfoldOutlined, PictureOutlined, SoundOutlined,
    SettingOutlined, FireOutlined, FieldTimeOutlined, StepForwardOutlined
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { updateDeviceSettings } from '../commands/settings';
import type {
  DBData,
  FocusLog,
  Task,
  TaskStatus,
  TaskScene,
  TaskQuadrant,
  Habit,
  HabitRecord,
  AppSettings,
} from '../types';
import FocusQuote from '../components/FocusQuote';
import { getDailyProjectCollections } from '../services/projectCollections';
import { applyManualProjectStatus, getProjectStatus, isProjectTask } from '../services/projectRules';
import { resolveTasksForDate } from '../services/recurringTasks';
import { addFocusSession } from '../commands/focus';
import { upsertHabitRecord } from '../commands/habits';
import { saveTask } from '../commands/tasks';
import { computeFocusTimerState } from '../utils/focusTimer';
import {
  filePathToLifeManagerFileUrl,
  resolveAppAssetUrl,
  resolveLocalMediaDisplayUrl,
  toLifeManagerThumbnailUrl,
} from '../utils/urlUtils';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import { isRegularTaskVisibleOnDate } from '../utils/taskDateVisibility';
import { findActiveHabitRecord, isActiveFocusLog, isActiveHabit } from '../utils/syncFilters';
import { useTransientScrollbar } from '../hooks/useTransientScrollbar';
import { ensureLocalMediaAuthorized, rememberAuthorizedLocalMedia } from '../services/mediaAuthorization';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../assets/figma-greenhouse/figmaAssetManifest';
import './focus-timer/focusTimerGarden.css';

const { Suspense, lazy } = React;
const SupplementaryFocusModal = lazy(() => import('../components/SupplementaryFocusModal'));
const TaskEditModal = lazy(() => import('../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../components/ProgressTaskInfoModal'));
const FocusRecordDetailModal = lazy(() => import('../components/FocusRecordDetailModal'));
const FocusTimerBackgroundPanel = lazy(() => import('./focus-timer/FocusTimerBackgroundPanel'));
const FocusTimerAudioPanel = lazy(() => import('./focus-timer/FocusTimerAudioPanel'));
const FocusTimerDisplayPanel = lazy(() => import('./focus-timer/FocusTimerDisplayPanel'));
const { Title, Text } = Typography;
const { Option } = Select;
const dialogFallback = null;

interface FocusTimerProps {
  onFullscreenChange?: (isFullscreen: boolean) => void;
}

interface BackgroundItem {
    id: string;
    name: string;
    path: string;
    isCustom?: boolean;
}

interface NoiseItem {
    id: string;
    name: string;
    path: string;
    isCustom?: boolean;
}

type AudioMode = 'sequence' | 'random' | 'single';
type BgMode = 'static' | 'random_timer';

const DEFAULT_BACKGROUND_ID = 'default-focus-background';
const FOCUS_FOREGROUND_COLOR = '#fff';
const FOCUS_FOREGROUND_MUTED = 'rgba(255,255,255,0.88)';
const FOCUS_FOREGROUND_SUBTLE = 'rgba(255,255,255,0.72)';
const FOCUS_TEXT_SHADOW = '0 1px 3px rgba(0,0,0,0.8)';
const FOCUS_ICON_FILTER = 'drop-shadow(0 1px 2px rgba(0,0,0,0.65))';
const FOCUS_ICON_BUTTON_SURFACE = 'rgba(0,0,0,0.22)';
const FOCUS_ICON_BUTTON_SHADOW = '0 10px 24px rgba(0,0,0,0.18)';
const FOCUS_SIDEBAR_CARD_SURFACE = 'rgba(0,0,0,0.28)';
const FOCUS_SIDEBAR_CARD_SURFACE_ACTIVE = 'rgba(0,0,0,0.34)';
const FOCUS_SIDEBAR_CARD_BORDER = 'rgba(255,255,255,0.2)';
const FOCUS_SIDEBAR_CARD_SHADOW = '0 10px 24px rgba(0,0,0,0.18)';
type FocusTimerMode = 'pomodoro' | 'custom' | 'stopwatch';
type FocusContentType = 'task' | 'habit' | 'custom';

const readInitialFocusMode = (): FocusTimerMode => {
  if (typeof window === 'undefined') return 'stopwatch';
  const stored = window.localStorage.getItem('focusTimerMode');
  return stored === 'pomodoro' || stored === 'custom' || stored === 'stopwatch' ? stored : 'stopwatch';
};

const getFocusIconStyle = (color = FOCUS_FOREGROUND_COLOR): React.CSSProperties => ({
  color,
  filter: FOCUS_ICON_FILTER,
});

const focusOverlayIconButtonStyle: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  color: FOCUS_FOREGROUND_COLOR,
  boxShadow: 'none',
  textShadow: FOCUS_TEXT_SHADOW,
};

const focusOverlaySurfaceButtonStyle: React.CSSProperties = {
  background: FOCUS_ICON_BUTTON_SURFACE,
  border: 'none',
  color: FOCUS_FOREGROUND_COLOR,
  boxShadow: FOCUS_ICON_BUTTON_SHADOW,
  textShadow: FOCUS_TEXT_SHADOW,
};

const DEFAULT_BACKGROUNDS: BackgroundItem[] = [
  {
    id: DEFAULT_BACKGROUND_ID,
    name: '默认背景',
    path: resolveAppAssetUrl('Defaultpicture.jpg'),
  },
];

const DEFAULT_NOISES: NoiseItem[] = [];

const ExitFullscreenIcon = ({ isFullscreen, onClick }: { isFullscreen: boolean, onClick: () => void }) => {
    if (!isFullscreen) return null;
    return (
        <div 
            style={{ 
                position: 'fixed', 
                top: 16, 
                right: 16, 
                zIndex: 9999, // Increased z-index
                cursor: 'pointer',
                opacity: 0.6,
                transition: 'opacity 0.2s',
                width: 32,
                height: 32,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(0,0,0,0.3)', // Added background for better visibility
                borderRadius: '50%'
            }}
            onMouseEnter={(e) => e.currentTarget.style.opacity = '1'}
            onMouseLeave={(e) => e.currentTarget.style.opacity = '0.6'}
            onClick={onClick}
        >
            <Tooltip title="退出全屏" placement="left">
                <FullscreenExitOutlined style={{ fontSize: 20, color: '#fff', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />
            </Tooltip>
        </div>
    );
};

const FocusTimer: React.FC<FocusTimerProps> = ({ onFullscreenChange }) => {
  // Mode: 'pomodoro' (25min), 'custom' (countdown), 'stopwatch' (count up)
  const [mode, setMode] = useState<FocusTimerMode>(() => readInitialFocusMode());
  const [isActive, setIsActive] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [time, setTime] = useState(0); // seconds
  const [initialTime, setInitialTime] = useState(0);
  const [customMinutes, setCustomMinutes] = useState(25);
  
  const [tag, setTag] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState<string | undefined>(undefined);
  const [selectedHabitId, setSelectedHabitId] = useState<string | undefined>(undefined);
  const [focusType, setFocusType] = useState<FocusContentType | undefined>(undefined);
  
  const [isFullScreen, setIsFullScreen] = useState(false);
  const { message: messageApi, modal: modalApi } = AntdApp.useApp();
  
  // UI State
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [sidebarTab, setSidebarTab] = useState('tasks');
  const [isBackgroundPanelOpen, setIsBackgroundPanelOpen] = useState(false);
  const [isAudioPanelOpen, setIsAudioPanelOpen] = useState(false);
  const [isDisplayPanelOpen, setIsDisplayPanelOpen] = useState(false);
  const sidebarScrollbar = useTransientScrollbar();
  
  // Ambient State
  const [backgrounds, setBackgrounds] = useState<BackgroundItem[]>(DEFAULT_BACKGROUNDS);
  const [noises, setNoises] = useState<NoiseItem[]>(DEFAULT_NOISES);
  
  const [currentBg, setCurrentBg] = useState<string | null>(null);
  const [currentNoise, setCurrentNoise] = useState<string | null>(null);
  const [isPlayingNoise, setIsPlayingNoise] = useState(false);
  const [volume, setVolume] = useState(50);
  
  const [audioMode, setAudioMode] = useState<AudioMode>('single');
  const [bgMode, setBgMode] = useState<BgMode>('static');
  const [bgTimerInterval, setBgTimerInterval] = useState(1);
  const [cardOpacity, setCardOpacity] = useState(80);
  const [mediaSettingsLoaded, setMediaSettingsLoaded] = useState(false);

  // Display Settings
  const [currentTime, setCurrentTime] = useState(dayjs());
  const [clockMode, setClockMode] = useState<'timer' | 'clock' | 'both'>('timer');
  const [clockFormat, setClockFormat] = useState('HH:mm:ss');
  const [fontFamily, setFontFamily] = useState<string>("'JetBrains Mono', 'Roboto Mono', monospace");
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);

  const playSfx = (fileName: 'start' | 'end' | 'break') => {
    if (appSettings?.focus?.sounds?.enabled === false) return;
    const audio = new Audio(resolveAppAssetUrl(`sounds/${fileName}.wav`));
    audio.volume = Math.max(0, Math.min(1, volume / 100));
    audio.play().catch(() => void 0);
  };

  useEffect(() => {
    const fetchSettings = async () => {
      const db = await getDB();
      if (db.settings) {
        setAppSettings(db.settings);
        if (db.settings.focus) {
           // Only set if not already set by local storage or user interaction? 
           // For now, let settings override on load to ensure consistency
           if (db.settings.focus.defaultDuration) {
               setCustomMinutes(db.settings.focus.defaultDuration);
           }
           if (db.settings.focus.sounds?.volume !== undefined) {
               setVolume(db.settings.focus.sounds.volume);
           }
        }
      }
    };
    fetchSettings();

    const handler = (event: Event) => {
        const detail = (event as CustomEvent).detail;
        if (detail.key === 'settings') {
            const newSettings = detail.value as AppSettings;
            setAppSettings(newSettings);
            // Sync runtime values
            if (newSettings.focus?.sounds?.volume !== undefined) {
                setVolume(newSettings.focus.sounds.volume);
            }
            if (newSettings.focus?.defaultDuration) {
                 // Update custom minutes if not currently running?
                 // Let's just update the state variable, effect will handle timer reset if needed
                 setCustomMinutes(newSettings.focus.defaultDuration);
            }
        }
    };
    window.addEventListener(DB_UPDATED_EVENT, handler);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler);
  }, []);

  useEffect(() => {
    const event = new CustomEvent('focus-timer-status', { detail: { isActive: hasStarted && isActive } });
    window.dispatchEvent(event);
    if (hasStarted && isActive) localStorage.setItem('focus_active', '1');
    else localStorage.removeItem('focus_active');
  }, [isActive, hasStarted]);

  useEffect(() => {
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const syncToSecond = () => {
      const now = dayjs();
      // Calculate delay to next second
      const ms = now.millisecond();
      const delay = 1000 - ms;
      
      timerId = setTimeout(() => {
        setCurrentTime(dayjs()); // Update at HH:mm:ss.000
        intervalId = setInterval(() => {
          setCurrentTime(dayjs());
        }, 1000);
      }, delay);
    };

    syncToSecond();

    return () => {
      if (timerId) clearTimeout(timerId);
      if (intervalId) clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
      const savedDisplaySettings = localStorage.getItem('focusDisplaySettings');
      if (savedDisplaySettings) {
          try {
              const settings = JSON.parse(savedDisplaySettings);
              if (settings.clockMode) setClockMode(settings.clockMode);
              if (settings.clockFormat) setClockFormat(settings.clockFormat);
              if (settings.fontFamily) setFontFamily(settings.fontFamily);
          } catch (e) { console.error('Failed to load display settings', e); }
      }
  }, []);

  useEffect(() => {
      const settings = {
          clockMode,
          clockFormat,
          fontFamily
      };
      localStorage.setItem('focusDisplaySettings', JSON.stringify(settings));
  }, [clockMode, clockFormat, fontFamily]);

  useEffect(() => {
    localStorage.setItem('focusTimerMode', mode);
  }, [mode]);
  
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bgTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const bgDecodeSeqRef = useRef(0);
  const bgActiveLayerRef = useRef<'a' | 'b'>('a');
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startDateRef = useRef<string | null>(null);
  const startTimeRef = useRef<string | null>(null);
  const runningSinceMsRef = useRef<number | null>(null);
  const elapsedMsRef = useRef(0);
  const didCompleteRef = useRef(false);

  const syncDisplayedTimeFromElapsed = React.useCallback((elapsedMs: number) => {
    const { timeSeconds } = computeFocusTimerState({
      mode,
      initialTimeSeconds: initialTime,
      elapsedMs,
    });
    setTime(timeSeconds);
  }, [initialTime, mode]);

  const startFreshSession = React.useCallback((options?: { playSound?: boolean }) => {
    const now = dayjs();
    elapsedMsRef.current = 0;
    runningSinceMsRef.current = Date.now();
    didCompleteRef.current = false;
    startDateRef.current = now.format('YYYY-MM-DD');
    startTimeRef.current = now.format('HH:mm');
    setHasStarted(true);
    setIsActive(true);
    if (options?.playSound !== false) {
      playSfx('start');
    }
  }, [playSfx]);

  const pauseSession = React.useCallback(() => {
    if (runningSinceMsRef.current !== null) {
      elapsedMsRef.current += Math.max(0, Date.now() - runningSinceMsRef.current);
      runningSinceMsRef.current = null;
    }
    didCompleteRef.current = false;
    syncDisplayedTimeFromElapsed(elapsedMsRef.current);
    setIsActive(false);
  }, [syncDisplayedTimeFromElapsed]);

  const resumeSession = React.useCallback(() => {
    if (!hasStarted || isActive) return;
    runningSinceMsRef.current = Date.now();
    didCompleteRef.current = false;
    syncDisplayedTimeFromElapsed(elapsedMsRef.current);
    setIsActive(true);
  }, [hasStarted, isActive, syncDisplayedTimeFromElapsed]);

  const resolveCustomMediaUrl = React.useCallback((p: unknown) => {
    if (typeof p !== 'string') return p as any;
    return resolveLocalMediaDisplayUrl(p);
  }, []);

  const makeThumbUrl = React.useCallback((src: string, size = 128) => {
    if (typeof src !== 'string') return src;
    return toLifeManagerThumbnailUrl(src, size);
  }, []);

  const isSupportedImagePath = React.useCallback((p: string) => {
    const m = /(?:\.([^.\\/]+))$/.exec(p);
    const ext = (m?.[1] || '').toLowerCase();
    return ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext);
  }, []);

  const isSupportedAudioPath = React.useCallback((p: string) => {
    const m = /(?:\.([^.\\/]+))$/.exec(p);
    const ext = (m?.[1] || '').toLowerCase();
    return ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'].includes(ext);
  }, []);

  const getBaseName = React.useCallback((p: string) => {
    const parts = String(p).split(/[\\/]/);
    return parts[parts.length - 1] || p;
  }, []);

  const filePathToMediaUrl = React.useCallback((filePath: string) => {
    return filePathToLifeManagerFileUrl(filePath);
  }, []);

  const uniqueName = React.useCallback((base: string, existingNames: Set<string>) => {
    if (!existingNames.has(base)) return base;
    let i = 2;
    while (existingNames.has(`${base} (${i})`)) i += 1;
    return `${base} (${i})`;
  }, []);

  const showImportFeedback = React.useCallback((title: string, added: number, skipped: Array<{ name: string; reason: string }>) => {
    if (added > 0 && skipped.length === 0) {
      messageApi.success(`${title}：已导入 ${added} 个项目`);
      return;
    }
    const maxLines = 200;
    const shown = skipped.slice(0, maxLines);
    const truncated = skipped.length > maxLines;
    if (added === 0 && skipped.length > 0) {
      modalApi.info({
        title: `${title}：没有可导入的文件`,
        content: (
          <div style={{ maxHeight: 240, overflow: 'auto' }}>
            {shown.map((s, idx) => (
              <div key={`${s.name}-${idx}`} style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
                <div style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</div>
                <div style={{ color: '#888' }}>{s.reason}</div>
              </div>
            ))}
            {truncated && <div style={{ color: '#888', marginTop: 8 }}>仅显示前 {maxLines} 项</div>}
          </div>
        ),
      });
      return;
    }
    modalApi.info({
      title: `${title}：已导入 ${added} 项，跳过 ${skipped.length} 项`,
      content: (
        <div style={{ maxHeight: 240, overflow: 'auto' }}>
          {shown.map((s, idx) => (
            <div key={`${s.name}-${idx}`} style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
              <div style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</div>
              <div style={{ color: '#888' }}>{s.reason}</div>
            </div>
          ))}
          {truncated && <div style={{ color: '#888', marginTop: 8 }}>仅显示前 {maxLines} 项</div>}
        </div>
      ),
    });
  }, [messageApi, modalApi]);

  const playNoise = React.useCallback((noiseId: string) => {
    setCurrentNoise(noiseId);
    setIsPlayingNoise(true);
  }, []);

  const pauseNoise = React.useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.pause();
    setIsPlayingNoise(false);
  }, []);

  const startNoise = React.useCallback(() => {
    if (noises.length === 0) {
      setIsPlayingNoise(false);
      messageApi.info('请先导入背景音');
      return;
    }
    const validCurrent = currentNoise && noises.some((n) => n.id === currentNoise);
    const nextId = validCurrent ? (currentNoise as string) : noises[0].id;
    setCurrentNoise(nextId);
    setIsPlayingNoise(true);
  }, [currentNoise, messageApi, noises]);

  // Initialize from LocalStorage
  useEffect(() => {
      let cancelled = false;

      const loadStoredMedia = async () => {
          let migratedBackgrounds: BackgroundItem[] = [];
          const savedCustomBgs = localStorage.getItem('customBackgrounds');
          if (savedCustomBgs) {
              try {
                  const parsed = JSON.parse(savedCustomBgs);
                  migratedBackgrounds = Array.isArray(parsed)
                    ? parsed.map((b: BackgroundItem) => ({
                        ...b,
                        path: b?.path,
                      }))
                    : [];
              } catch (e) {
                  console.error('Failed to load custom backgrounds', e);
              }
          }

          let migratedNoises: NoiseItem[] = [];
          const savedCustomNoises = localStorage.getItem('customNoises');
          if (savedCustomNoises) {
              try {
                  const parsed = JSON.parse(savedCustomNoises);
                  migratedNoises = Array.isArray(parsed)
                    ? parsed.map((n: NoiseItem) => ({
                        ...n,
                        path: n?.path,
                      }))
                    : [];
              } catch (e) {
                  console.error('Failed to load custom noises', e);
              }
          }

          const legacySources = [...migratedBackgrounds, ...migratedNoises]
            .map((item) => item?.path)
            .filter((source): source is string => typeof source === 'string' && source.trim().length > 0);

          if (legacySources.length > 0) {
              try {
                  await ensureLocalMediaAuthorized(legacySources);
              } catch (e) {
                  console.error('Failed to authorize stored custom media roots', e);
              }
          }

          if (cancelled) return;

          setBackgrounds([...DEFAULT_BACKGROUNDS, ...migratedBackgrounds]);
          setNoises([...DEFAULT_NOISES, ...migratedNoises]);

          const savedSettings = localStorage.getItem('focusSettings');
          if (savedSettings) {
              try {
                  const settings = JSON.parse(savedSettings) as {
                    audioMode?: AudioMode;
                    bgMode?: BgMode;
                    bgTimerInterval?: number;
                    lastBgId?: string | null;
                    lastAudioId?: string | null;
                    backgroundCleared?: boolean;
                  };
                  if (settings.audioMode) setAudioMode(settings.audioMode);
                  if (settings.bgMode) setBgMode(settings.bgMode);
                  if (settings.bgTimerInterval) setBgTimerInterval(settings.bgTimerInterval);
                  if ('lastBgId' in settings) {
                    if (typeof settings.lastBgId === 'string' && settings.lastBgId) {
                      setCurrentBg(settings.lastBgId);
                    } else if (settings.backgroundCleared) {
                      setCurrentBg(null);
                    } else if (DEFAULT_BACKGROUNDS.length > 0) {
                      setCurrentBg(DEFAULT_BACKGROUNDS[0].id);
                    } else {
                      setCurrentBg(null);
                    }
                  } else if (DEFAULT_BACKGROUNDS.length > 0) {
                    setCurrentBg(DEFAULT_BACKGROUNDS[0].id);
                  }
                  if ('lastAudioId' in settings && settings.lastAudioId) {
                    setCurrentNoise(settings.lastAudioId);
                  } else if (!('lastAudioId' in settings) && DEFAULT_NOISES.length > 0) {
                    setCurrentNoise(DEFAULT_NOISES[0].id);
                  }
              } catch (e) {
                  console.error('Failed to load focus settings', e);
                  if (DEFAULT_BACKGROUNDS.length > 0) setCurrentBg(DEFAULT_BACKGROUNDS[0].id);
                  if (DEFAULT_NOISES.length > 0) setCurrentNoise(DEFAULT_NOISES[0].id);
              }
          } else {
              // Defaults
               if (DEFAULT_BACKGROUNDS.length > 0) setCurrentBg(DEFAULT_BACKGROUNDS[0].id);
               // Default single loop for audio as per requirement, select first one
               if (DEFAULT_NOISES.length > 0) setCurrentNoise(DEFAULT_NOISES[0].id);
          }

          if (!cancelled) {
            setMediaSettingsLoaded(true);
          }
      };

      void loadStoredMedia();

      return () => {
          cancelled = true;
      };
  }, []);

  // Save Settings
  useEffect(() => {
      if (!mediaSettingsLoaded) return;
      const settings = {
          audioMode,
          bgMode,
          bgTimerInterval,
          lastBgId: currentBg,
          backgroundCleared: currentBg === null,
          lastAudioId: currentNoise,
      };
      localStorage.setItem('focusSettings', JSON.stringify(settings));
  }, [audioMode, bgMode, bgTimerInterval, currentBg, currentNoise, mediaSettingsLoaded]);

  // Manual Add Modal State
  const [isManualModalVisible, setIsManualModalVisible] = useState(false);
  const [selectedTaskForDetail, setSelectedTaskForDetail] = useState<Task | null>(null);
  const [selectedFocusLog, setSelectedFocusLog] = useState<FocusLog | null>(null);
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  
  // Tasks & Habits Data
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskOccurrences, setTaskOccurrences] = useState<NonNullable<DBData['taskOccurrences']>>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [habitRecords, setHabitRecords] = useState<HabitRecord[]>([]);
  const [focusLogs, setFocusLogs] = useState<FocusLog[]>([]);
  const [dbLoaded, setDbLoaded] = useState(false);
  const currentDate = currentTime.format('YYYY-MM-DD');

  const fetchTasks = async () => {
    const dbData = await getDB();
    if (dbData) {
        setTasks(dbData.tasks || []);
        setTaskOccurrences(dbData.taskOccurrences || []);
        setHabits(dbData.habits || []);
        setHabitRecords(dbData.habitRecords || []);
        setFocusLogs(dbData.focusLogs || []);
    }
    setDbLoaded(true);
  };

  useEffect(() => {
    fetchTasks();
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;

      if (detail.key === 'tasks' && Array.isArray(detail.value)) {
        setTasks(detail.value as Task[]);
      }
      if (detail.key === 'taskOccurrences' && Array.isArray(detail.value)) {
        setTaskOccurrences(detail.value as NonNullable<DBData['taskOccurrences']>);
      }
      if (detail.key === 'habits' && Array.isArray(detail.value)) {
        setHabits(detail.value as Habit[]);
      }
      if (detail.key === 'habitRecords' && Array.isArray(detail.value)) {
        setHabitRecords(detail.value as HabitRecord[]);
      }
      if (detail.key === 'focusLogs' && Array.isArray(detail.value)) {
        setFocusLogs(detail.value as FocusLog[]);
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  useEffect(() => {
    if (!dbLoaded) return;
    if (selectedTaskId && !tasks.some(t => t.id === selectedTaskId && !t.deletedAt)) {
      setSelectedTaskId(undefined);
      if (focusType === 'task') setFocusType(undefined);
    }
  }, [tasks, selectedTaskId, focusType, dbLoaded]);

  useEffect(() => {
    if (!dbLoaded) return;
    if (selectedHabitId && !habits.some(h => h.id === selectedHabitId && isActiveHabit(h))) {
      setSelectedHabitId(undefined);
      if (focusType === 'habit') setFocusType(undefined);
    }
  }, [habits, selectedHabitId, focusType, dbLoaded]);

  // Volume Control Effect
  useEffect(() => {
      if (audioRef.current) {
          audioRef.current.volume = volume / 100;
      }
  }, [volume]);

  // Audio Playback Control Effect
  useEffect(() => {
      if (audioRef.current) {
          if (isPlayingNoise && currentNoise) {
              const noisePath = noises.find(n => n.id === currentNoise)?.path;
              if (noisePath) {
                   const desiredSrc = String(resolveCustomMediaUrl(noisePath));
                   if (audioRef.current.src !== desiredSrc) {
                       audioRef.current.src = desiredSrc;
                   }
                   if (audioRef.current.paused) {
                       audioRef.current.play().catch((e: any) => {
                           const name = (e && typeof e === 'object' && 'name' in e) ? String((e as any).name) : '';
                           if (name === 'AbortError') return;
                           console.log('Autoplay prevented:', e);
                           setIsPlayingNoise(false);
                            messageApi.error('无法播放所选背景音，请重新导入。');
                       });
                   }
              }
          } else {
              audioRef.current.pause();
          }
      }
  }, [currentNoise, isPlayingNoise, messageApi, noises, resolveCustomMediaUrl]);

  // Audio Ended Handler
  const handleAudioEnded = () => {
      if (!audioRef.current || !currentNoise) return;
      
      if (audioMode === 'single') {
          audioRef.current.currentTime = 0;
          audioRef.current.play();
      } else if (audioMode === 'sequence') {
          const currentIndex = noises.findIndex(n => n.id === currentNoise);
          const nextIndex = (currentIndex + 1) % noises.length;
          setCurrentNoise(noises[nextIndex].id);
      } else if (audioMode === 'random') {
          const randomIndex = Math.floor(Math.random() * noises.length);
          setCurrentNoise(noises[randomIndex].id);
      }
  };

  useEffect(() => {
      const audio = audioRef.current;
      if (audio) {
          audio.addEventListener('ended', handleAudioEnded);
          return () => audio.removeEventListener('ended', handleAudioEnded);
      }
  }, [audioMode, currentNoise, noises]);

  // Background Timer Effect
  useEffect(() => {
      if (bgTimerRef.current) clearInterval(bgTimerRef.current);
      
      if (bgMode === 'random_timer' && bgTimerInterval > 0) {
          bgTimerRef.current = setInterval(() => {
              if (backgrounds.length === 0) return;
              const randomIndex = Math.floor(Math.random() * backgrounds.length);
              const next = backgrounds[randomIndex];
              if (!next) return;
              setCurrentBg(next.id);
          }, bgTimerInterval * 60 * 1000);
      }
      
      return () => {
          if (bgTimerRef.current) clearInterval(bgTimerRef.current);
      };
  }, [bgMode, bgTimerInterval, backgrounds]);

  useEffect(() => {
    if (currentBg && !backgrounds.some((b) => b.id === currentBg)) {
      setCurrentBg(backgrounds[0]?.id || null);
    }
  }, [backgrounds, currentBg]);

  useEffect(() => {
    if (currentNoise && !noises.some((n) => n.id === currentNoise)) {
      setCurrentNoise(noises[0]?.id || null);
      pauseNoise();
    }
  }, [currentNoise, noises, pauseNoise]);

  const toggleSidebar = () => {
      setIsSidebarCollapsed(!isSidebarCollapsed);
  };

  const handleRandomBg = () => {
      if (backgrounds.length === 0) return;
      const randomBg = backgrounds[Math.floor(Math.random() * backgrounds.length)];
      setCurrentBg(randomBg.id);
  };

  const handleRandomNoise = () => {
      if (noises.length === 0) return;
      const randomNoise = noises[Math.floor(Math.random() * noises.length)];
      playNoise(randomNoise.id);
  };

  const handleNextTrack = () => {
      if (!noises || noises.length === 0) return;
      
      let nextIndex = 0;
      if (currentNoise) {
          const currentIndex = noises.findIndex(n => n.id === currentNoise);
          
          if (audioMode === 'random') {
              // Pick a random index different from current if possible
              if (noises.length > 1) {
                  do {
                      nextIndex = Math.floor(Math.random() * noises.length);
                  } while (nextIndex === currentIndex);
              }
          } else {
              // Sequence or Single (manual next goes to next)
              nextIndex = (currentIndex + 1) % noises.length;
          }
      } else {
          // If no noise playing, start with first or random
          if (audioMode === 'random') {
              nextIndex = Math.floor(Math.random() * noises.length);
          }
      }
      
      setCurrentNoise(noises[nextIndex].id);
      playNoise(noises[nextIndex].id);
  };

  const todayTasks = useMemo(() => {
    const regularTasks = [
      ...tasks.filter(
        (task) =>
          task.dateMode !== 'recurring'
          && isRegularTaskVisibleOnDate(task, currentDate),
      ),
      ...resolveTasksForDate({ tasks, taskOccurrences }, currentDate),
    ];
    const projects = getDailyProjectCollections(tasks, currentDate);
    return [...regularTasks, ...projects];
  }, [currentDate, taskOccurrences, tasks]);

  const handleTaskComplete = async (task: Task, e: React.MouseEvent) => {
      e.stopPropagation();
      const dbData = await getDB();
      const latestTasks = dbData.tasks || [];
      const latestTask = latestTasks.find(t => t.id === task.id);
      if (!latestTask || latestTask.deletedAt) {
        setTasks(latestTasks);
        return;
      }

      const updatedTask = isProjectTask(latestTask)
        ? applyManualProjectStatus(
            latestTask,
            getProjectStatus(latestTask, currentDate) === 'completed' ? 'in_progress' : 'completed',
            currentDate,
          )
        : { ...latestTask, status: (latestTask.status === 'completed' ? 'todo' : 'completed') as TaskStatus };
      const saveResult = await saveTask(updatedTask);
      setTasks(saveResult.tasks);
  };

  const isHabitDueToday = React.useCallback((habit: Habit) => {
      if (!isActiveHabit(habit)) return false;
      const { type, days, interval } = habit.frequency;
      const date = dayjs(currentDate);
      if (type === 'daily') return true;
      if (type === 'weekly') return !days || days.length === 0 ? true : days.includes(date.day());
      if (type === 'monthly') return !days || days.length === 0 ? true : days.includes(date.date());
      if (type === 'custom') {
          if (!interval) return true;
          const created = dayjs(habit.createdAt);
          const diff = date.diff(created, 'day');
          return diff % interval === 0;
      }
      return true;
  }, [currentDate]);

  const todayHabits = useMemo(() => {
      return habits.filter(h => isHabitDueToday(h));
  }, [habits, isHabitDueToday]);

  const persistHabitValue = async (habit: Habit, value: number) => {
      const existing = findActiveHabitRecord(habitRecords, habit.id, currentDate);
      const result = await upsertHabitRecord({
          id: existing?.id,
          habitId: habit.id,
          date: currentDate,
          value,
      });
      setHabitRecords(result.records);
  };

  function handleQuickStart(task: Task) {
      if (hasStarted) {
          messageApi.info('请先结束当前专注');
          return;
      }
      setFocusType('task');
      setSelectedTaskId(task.id);
      setSelectedHabitId(undefined);
      setTag(task.title);
      
      if (mode !== 'stopwatch') {
          setMode('stopwatch');
          setTime(0);
          setInitialTime(0);
      }
      
      if (!isActive && !hasStarted) {
          startFreshSession();
      }
  }

  function handleQuickStartHabit(habit: Habit) {
      if (hasStarted) {
          messageApi.info('请先结束当前专注');
          return;
      }
      setFocusType('habit');
      setSelectedHabitId(habit.id);
      setSelectedTaskId(undefined);
      setTag(habit.title);
      
      if (mode !== 'stopwatch') {
          setMode('stopwatch');
          setTime(0);
          setInitialTime(0);
      }
      
      if (!isActive && !hasStarted) {
          startFreshSession();
      }
  }

  const handlersRef = useRef<{ 
    handleQuickStart: (task: Task) => void; 
    handleQuickStartHabit: (habit: Habit) => void; 
  } | null>(null);

  useEffect(() => {
    handlersRef.current = { handleQuickStart, handleQuickStartHabit };
  }, [handleQuickStart, handleQuickStartHabit]);

  useEffect(() => {
    const handleStartFocusTask = (e: Event) => {
        const customEvent = e as CustomEvent;
        const task = customEvent.detail;
        if (task && handlersRef.current) {
            handlersRef.current.handleQuickStart(task);
            localStorage.removeItem('focus_initial_task');
        }
    };

    window.addEventListener('focus-timer-start-task', handleStartFocusTask);

    const handleStartFocusHabit = (e: Event) => {
        const customEvent = e as CustomEvent;
        const habit = customEvent.detail;
        if (habit && handlersRef.current) {
            handlersRef.current.handleQuickStartHabit(habit);
            localStorage.removeItem('focus_initial_habit');
        }
    };

    window.addEventListener('focus-timer-start-habit', handleStartFocusHabit);
    
    const initialTaskStr = localStorage.getItem('focus_initial_task');
    if (initialTaskStr) {
        try {
            const task = JSON.parse(initialTaskStr);
            if (handlersRef.current) {
                handlersRef.current.handleQuickStart(task);
                localStorage.removeItem('focus_initial_task');
            }
        } catch (e) {
            console.error('Failed to parse initial focus task', e);
        }
    }

    const initialHabitStr = localStorage.getItem('focus_initial_habit');
    if (initialHabitStr) {
        try {
            const habit = JSON.parse(initialHabitStr);
            if (handlersRef.current) {
                handlersRef.current.handleQuickStartHabit(habit);
                localStorage.removeItem('focus_initial_habit');
            }
        } catch (e) {
            console.error('Failed to parse initial focus habit', e);
        }
    }

    return () => {
        window.removeEventListener('focus-timer-start-task', handleStartFocusTask);
        window.removeEventListener('focus-timer-start-habit', handleStartFocusHabit);
    };
  }, []);

  useEffect(() => {
    const pendingTaskId = localStorage.getItem('pendingFocusTaskId');
    if (pendingTaskId && tasks.length > 0) {
        const task = tasks.find(t => t.id === pendingTaskId && !t.deletedAt);
        if (task) {
            if (hasStarted && isActive) {
                messageApi.info('请先结束当前专注');
            } else {
                handleQuickStart(task);
            }
            localStorage.removeItem('pendingFocusTaskId');
        }
    }
    
    const pendingHabitId = localStorage.getItem('pendingFocusHabitId');
    if (pendingHabitId && habits.length > 0) {
        const habit = habits.find(h => h.id === pendingHabitId && isActiveHabit(h));
        if (habit) {
            if (hasStarted && isActive) {
                messageApi.info('请先结束当前专注');
            } else {
                handleQuickStartHabit(habit);
            }
            localStorage.removeItem('pendingFocusHabitId');
        }
    }
  }, [tasks, habits, isActive, hasStarted]);

  const resetTimer = React.useCallback(() => {
    setIsActive(false);
    setHasStarted(false);
    startDateRef.current = null;
    startTimeRef.current = null;
    runningSinceMsRef.current = null;
    elapsedMsRef.current = 0;
    didCompleteRef.current = false;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mode === 'pomodoro') {
      setTime(25 * 60);
      setInitialTime(25 * 60);
    } else if (mode === 'custom') {
      setTime(customMinutes * 60);
      setInitialTime(customMinutes * 60);
    } else {
      setTime(0);
      setInitialTime(0);
    }
  }, [mode, customMinutes]);

  useEffect(() => {
    // Only reset timer when mode or customMinutes change
    const updateTimer = () => {
        setIsActive(false);
        setHasStarted(false);
        startDateRef.current = null;
        startTimeRef.current = null;
        runningSinceMsRef.current = null;
        elapsedMsRef.current = 0;
        didCompleteRef.current = false;
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        if (mode === 'pomodoro') {
          setTime(25 * 60);
          setInitialTime(25 * 60);
        } else if (mode === 'custom') {
          setTime(customMinutes * 60);
          setInitialTime(customMinutes * 60);
        } else {
          setTime(0);
          setInitialTime(0);
        }
    };
    
    updateTimer();
    
    if (timerRef.current) clearInterval(timerRef.current);
  }, [mode, customMinutes]);

  const saveRecord = async (completed = false) => {
    if (!startDateRef.current || !startTimeRef.current) return;

    const nowMs = Date.now();
    const extraMs = runningSinceMsRef.current !== null ? nowMs - runningSinceMsRef.current : 0;
    const elapsedMs = Math.max(0, elapsedMsRef.current + extraMs);
    const elapsedSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
    const timeSeconds = mode === 'stopwatch' ? elapsedSeconds : Math.max(0, initialTime - elapsedSeconds);

    let duration = 0;
    if (mode === 'stopwatch') {
      duration = Math.round(timeSeconds / 60);
    } else {
      // For countdown, duration is how much time passed
      duration = Math.round((initialTime - timeSeconds) / 60);
    }

    if (duration < 1 && !completed) {
        messageApi.info('时间太短，不保存记录');
        return;
    }

    const endAt = dayjs();
    const newLog: Omit<FocusLog, 'id'> = {
      date: startDateRef.current,
      startTime: startTimeRef.current,
      endTime: endAt.format('HH:mm'),
      duration: Math.max(1, duration), // At least 1 min
      tag: tag || '专注', // Fallback tag
      taskId: selectedTaskId,
      habitId: selectedHabitId,
    };

    try {
      await addFocusSession(newLog);
      await fetchTasks();
      messageApi.success('专注记录已保存');
    } catch (err) {
      console.error(err);
      messageApi.error('保存失败');
    }
  };

  const handleComplete = () => {
    if (runningSinceMsRef.current !== null) {
      elapsedMsRef.current += Math.max(0, Date.now() - runningSinceMsRef.current);
      runningSinceMsRef.current = null;
    }
    setIsActive(false);
    didCompleteRef.current = true;
    if (timerRef.current) clearInterval(timerRef.current);
    playSfx('end');
    messageApi.success('本次专注已完成');
    saveRecord(true);
    resetTimer();
  };

  // Use a ref to access the latest handleComplete in setInterval without re-triggering effect
  const handleCompleteRef = useRef(handleComplete);
  useEffect(() => {
    handleCompleteRef.current = handleComplete;
  });

  const computeTimeSecondsAt = React.useCallback((nowMs: number) => {
    const extraMs = isActive && runningSinceMsRef.current !== null ? nowMs - runningSinceMsRef.current : 0;
    const elapsedMs = Math.max(0, elapsedMsRef.current + extraMs);
    const { elapsedSeconds, timeSeconds } = computeFocusTimerState({ mode, initialTimeSeconds: initialTime, elapsedMs });
    return { timeSeconds, elapsedSeconds };
  }, [initialTime, isActive, mode]);

  const syncTimerFromNow = React.useCallback(() => {
    if (!hasStarted) return;
    const nowMs = Date.now();
    const { timeSeconds, elapsedSeconds } = computeTimeSecondsAt(nowMs);
    setTime(timeSeconds);
    if (mode !== 'stopwatch' && isActive && timeSeconds <= 0 && elapsedSeconds >= initialTime) {
      if (!didCompleteRef.current) {
        didCompleteRef.current = true;
        setTimeout(() => handleCompleteRef.current(), 0);
      }
    }
  }, [computeTimeSecondsAt, hasStarted, initialTime, isActive, mode]);

  useEffect(() => {
    if (!hasStarted) return;
    const handler = () => syncTimerFromNow();
    document.addEventListener('visibilitychange', handler);
    window.addEventListener('focus', handler);
    return () => {
      document.removeEventListener('visibilitychange', handler);
      window.removeEventListener('focus', handler);
    };
  }, [hasStarted, syncTimerFromNow]);

  useEffect(() => {
    if (!hasStarted) return;
    syncTimerFromNow();
    if (!isActive) return;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    const delay = 1000 - (Date.now() % 1000);
    timeoutId = setTimeout(() => {
      syncTimerFromNow();
      intervalId = setInterval(syncTimerFromNow, 1000);
      timerRef.current = intervalId;
    }, delay);
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [hasStarted, isActive, syncTimerFromNow]);

  const handleStart = () => {
    if (!focusType && !tag && !selectedTaskId && !selectedHabitId) {
        messageApi.warning('请先选择专注内容');
        return;
    }
    if (focusType === 'custom' && !tag) {
        messageApi.warning('请输入专注标签');
        return;
    }
    if (focusType === 'task' && !selectedTaskId) {
        messageApi.warning('请选择任务');
        return;
    }
    if (focusType === 'habit' && !selectedHabitId) {
        messageApi.warning('请选择习惯');
        return;
    }

    if (!hasStarted && !startTimeRef.current) {
      startFreshSession();
      return;
    }

    resumeSession();
  };

  const handlePause = () => {
    pauseSession();
  };

  const handleStop = () => {
    const confirm = typeof modalApi.confirm === 'function' ? modalApi.confirm : Modal.confirm;
    confirm({
      title: '结束本次专注？',
      content: '确认要停止当前专注并结束计时吗？',
      okText: '确定结束',
      cancelText: '继续',
      onOk: async () => {
        playSfx('end');
        syncTimerFromNow();
        if (runningSinceMsRef.current !== null) {
          elapsedMsRef.current += Math.max(0, Date.now() - runningSinceMsRef.current);
          runningSinceMsRef.current = null;
        }
        await saveRecord();
        resetTimer();
      },
    });
  };

  const syncFocusReminderState = React.useCallback(() => {
    window.electronAPI?.syncFocusReminderState?.({
      enabled: appSettings?.notifications?.focusReminder?.enabled ?? true,
      intervalMinutes: appSettings?.notifications?.focusReminder?.interval ?? 120,
      isRunning: hasStarted && isActive,
      startedAtMs: hasStarted && isActive ? runningSinceMsRef.current : null,
      elapsedMs: elapsedMsRef.current,
      pageVisible: !document.hidden,
    });
  }, [
    appSettings?.notifications?.focusReminder?.enabled,
    appSettings?.notifications?.focusReminder?.interval,
    hasStarted,
    isActive,
  ]);

  useEffect(() => {
    syncFocusReminderState();
  }, [syncFocusReminderState]);

  useEffect(() => {
    return () => {
      window.electronAPI?.syncFocusReminderState?.({
        enabled: appSettings?.notifications?.focusReminder?.enabled ?? true,
        intervalMinutes: appSettings?.notifications?.focusReminder?.interval ?? 120,
        isRunning: false,
        startedAtMs: null,
        elapsedMs: 0,
        pageVisible: !document.hidden,
      });
    };
  }, [appSettings?.notifications?.focusReminder?.enabled, appSettings?.notifications?.focusReminder?.interval]);

  useEffect(() => {
    const handler = () => {
      const next = !!document.fullscreenElement;
      setIsFullScreen(next);
      onFullscreenChange?.(next);
    };
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, [onFullscreenChange]);

  const toggleFullScreen = () => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen().catch(() => void 0);
      return;
    }
    if (document.exitFullscreen) {
      void document.exitFullscreen().catch(() => void 0);
    }
  };

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    
    if (h > 0) {
        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const handleFocusTypeChange = (value: string) => {
      if (value === 'custom') {
          setFocusType('custom');
          setSelectedTaskId(undefined);
          setSelectedHabitId(undefined);
          setTag('');
      } else if (value === 'habit') {
          setFocusType('habit');
          setSelectedTaskId(undefined);
          setTag('');
      } else {
          setFocusType('task');
          setSelectedHabitId(undefined);
          setTag(''); // Will be set when task is selected
      }
  };

  const handleTaskSelect = (value: string) => {
      const task = tasks.find(t => t.id === value);
      if (task) {
          setSelectedTaskId(task.id);
          setTag(task.title);
      }
  };

  const handleHabitSelect = (value: string) => {
      const habit = habits.find(h => h.id === value && isActiveHabit(h));
      if (habit) {
          setSelectedHabitId(habit.id);
          setTag(habit.title);
      }
  };

  const getDirName = React.useCallback((p: string) => {
    const s = String(p);
    const out = s.replace(/[\\/][^\\/]*$/, '');
    return out === s ? '' : out;
  }, []);

  const addBackgroundsFromPaths = React.useCallback((filePaths: string[], baseDir: string | null) => {
    const skipped: Array<{ name: string; reason: string }> = [];
    const existingPaths = new Set(backgrounds.map((b) => String(resolveCustomMediaUrl(b.path))));
    const existingNames = new Set(backgrounds.map((b) => String(b.name)));
    const next = [...backgrounds];
    let added = 0;

    for (const p of filePaths) {
      const name = getBaseName(p);
      if (!isSupportedImagePath(p)) {
        skipped.push({ name, reason: '不支持的图片格式' });
        continue;
      }
      const storedUrl = filePathToMediaUrl(p);
      const displayUrl = String(resolveCustomMediaUrl(storedUrl));
      if (existingPaths.has(displayUrl)) {
        skipped.push({ name, reason: '已在素材库中' });
        continue;
      }
      const finalName = uniqueName(name, existingNames);
      existingNames.add(finalName);
      existingPaths.add(displayUrl);
      next.push({ id: uuidv4(), name: finalName, path: storedUrl, isCustom: true });
      added += 1;
    }

    setBackgrounds(next);
    const customBgs = next.filter((b) => b.isCustom);
    localStorage.setItem('customBackgrounds', JSON.stringify(customBgs));

    if (baseDir) localStorage.setItem('focusImportLastPathBg', baseDir);
    else if (filePaths.length > 0) {
      const dir = getDirName(filePaths[0]);
      if (dir) localStorage.setItem('focusImportLastPathBg', dir);
    }

    return { added, skipped };
  }, [backgrounds, filePathToMediaUrl, getBaseName, getDirName, isSupportedImagePath, resolveCustomMediaUrl, uniqueName]);

  const addNoisesFromPaths = React.useCallback((filePaths: string[], baseDir: string | null) => {
    const skipped: Array<{ name: string; reason: string }> = [];
    const existingPaths = new Set(noises.map((n) => String(resolveCustomMediaUrl(n.path))));
    const existingNames = new Set(noises.map((n) => String(n.name)));
    const next = [...noises];
    let added = 0;

    for (const p of filePaths) {
      const name = getBaseName(p);
      if (!isSupportedAudioPath(p)) {
        skipped.push({ name, reason: '不支持的音频格式' });
        continue;
      }
      const storedUrl = filePathToMediaUrl(p);
      const displayUrl = String(resolveCustomMediaUrl(storedUrl));
      if (existingPaths.has(displayUrl)) {
        skipped.push({ name, reason: '已在素材库中' });
        continue;
      }
      const finalName = uniqueName(name, existingNames);
      existingNames.add(finalName);
      existingPaths.add(displayUrl);
      next.push({ id: uuidv4(), name: finalName, path: storedUrl, isCustom: true });
      added += 1;
    }

    setNoises(next);
    const customNoises = next.filter((n) => n.isCustom);
    localStorage.setItem('customNoises', JSON.stringify(customNoises));

    if (baseDir) localStorage.setItem('focusImportLastPathAudio', baseDir);
    else if (filePaths.length > 0) {
      const dir = getDirName(filePaths[0]);
      if (dir) localStorage.setItem('focusImportLastPathAudio', dir);
    }

    return { added, skipped };
  }, [filePathToMediaUrl, getBaseName, getDirName, isSupportedAudioPath, noises, resolveCustomMediaUrl, uniqueName]);

  const handleImportViaDialog = React.useCallback(async (kind: 'background' | 'audio', mode: 'files' | 'folder') => {
    const lastKey = kind === 'background' ? 'focusImportLastPathBg' : 'focusImportLastPathAudio';
    const defaultPath = localStorage.getItem(lastKey) || undefined;
    if (!window.electronAPI?.selectMedia) {
      messageApi.error('导入功能仅在桌面端可用');
      return;
    }
    const res = await window.electronAPI?.selectMedia?.({ kind, mode, defaultPath });
    if (!res || res.canceled) return;
    rememberAuthorizedLocalMedia(res.filePaths);
    const result = kind === 'background'
      ? addBackgroundsFromPaths(res.filePaths, res.baseDir)
      : addNoisesFromPaths(res.filePaths, res.baseDir);
    showImportFeedback(kind === 'background' ? '背景图导入结果' : '背景音导入结果', result.added, result.skipped);
  }, [addBackgroundsFromPaths, addNoisesFromPaths, showImportFeedback]);

  const removeBackgroundFromLibrary = React.useCallback((bgId: string) => {
    setBackgrounds((prev) => {
      const next = prev.filter((b) => b.id !== bgId);
      const customBgs = next.filter((b) => b.isCustom);
      localStorage.setItem('customBackgrounds', JSON.stringify(customBgs));
      return next;
    });
    setCurrentBg((prev) => prev === bgId ? null : prev);
  }, []);

  const removeNoiseFromLibrary = React.useCallback((noiseId: string) => {
    setNoises((prev) => {
      const next = prev.filter((n) => n.id !== noiseId);
      const customNoises = next.filter((n) => n.isCustom);
      localStorage.setItem('customNoises', JSON.stringify(customNoises));
      return next;
    });
    setCurrentNoise((prev) => {
      if (prev !== noiseId) return prev;
      pauseNoise();
      return null;
    });
  }, [pauseNoise]);

  const currentBgPath = useMemo(() => {
    if (!currentBg) return null;
    const item = backgrounds.find(b => b.id === currentBg);
    if (!item?.path) return null;
    return String(resolveCustomMediaUrl(item.path));
  }, [backgrounds, currentBg, resolveCustomMediaUrl]);

  const [bgLayerA, setBgLayerA] = useState<string | null>(null);
  const [bgLayerB, setBgLayerB] = useState<string | null>(null);
  const [bgActiveLayer, setBgActiveLayer] = useState<'a' | 'b'>('a');

  useEffect(() => {
    bgActiveLayerRef.current = bgActiveLayer;
  }, [bgActiveLayer]);

  useEffect(() => {
    const nextUrl = currentBgPath;
    const seq = ++bgDecodeSeqRef.current;

    if (!nextUrl) {
      setBgLayerA(null);
      setBgLayerB(null);
      return;
    }

    const img = new Image();
    img.decoding = 'async';
    img.src = nextUrl;

    (async () => {
      try {
        if (img.decode) await img.decode();
      } catch {
        void 0;
      }
      if (bgDecodeSeqRef.current !== seq) return;

      const active = bgActiveLayerRef.current;
      if (active === 'a') {
        setBgLayerB(nextUrl);
        requestAnimationFrame(() => {
          if (bgDecodeSeqRef.current === seq) setBgActiveLayer('b');
        });
      } else {
        setBgLayerA(nextUrl);
        requestAnimationFrame(() => {
          if (bgDecodeSeqRef.current === seq) setBgActiveLayer('a');
        });
      }
    })();
  }, [currentBgPath]);

  const settingsPanelFallback = (
    <div style={{ width: 320, minHeight: 120, padding: 16, background: 'var(--color-bg-container)' }} />
  );

  const displayPanelContent = (
    <Suspense fallback={settingsPanelFallback}>
      <FocusTimerDisplayPanel
        clockMode={clockMode}
        clockFormat={clockFormat}
        fontFamily={fontFamily}
        onClockModeChange={setClockMode}
        onClockFormatChange={setClockFormat}
        onFontFamilyChange={setFontFamily}
      />
    </Suspense>
  );

  const backgroundPanelContent = (
    <Suspense fallback={settingsPanelFallback}>
      <FocusTimerBackgroundPanel
        backgrounds={backgrounds}
        currentBg={currentBg}
        bgMode={bgMode}
        bgTimerInterval={bgTimerInterval}
        onBgModeChange={setBgMode}
        onBgTimerIntervalChange={setBgTimerInterval}
        onImportFiles={() => handleImportViaDialog('background', 'files')}
        onImportFolder={() => handleImportViaDialog('background', 'folder')}
        onClearBackground={() => setCurrentBg(null)}
        onSelectBackground={setCurrentBg}
        onRemoveBackground={removeBackgroundFromLibrary}
        makeThumbUrl={makeThumbUrl}
      />
    </Suspense>
  );

  const persistVolume = async (value: number) => {
    try {
      await updateDeviceSettings({
        focus: {
          sounds: {
            volume: value,
          },
        },
      });
    } catch (error) {
      console.error('Failed to save volume setting', error);
    }
  };

  const audioPanelContent = (
    <Suspense fallback={settingsPanelFallback}>
      <FocusTimerAudioPanel
        isPlayingNoise={isPlayingNoise}
        audioMode={audioMode}
        volume={volume}
        noises={noises}
        currentNoise={currentNoise}
        onTogglePlayback={(checked) => {
          if (checked) startNoise();
          else pauseNoise();
        }}
        onImportFiles={() => handleImportViaDialog('audio', 'files')}
        onImportFolder={() => handleImportViaDialog('audio', 'folder')}
        onAudioModeChange={setAudioMode}
        onVolumeChange={setVolume}
        onVolumeCommit={persistVolume}
        onSelectNoise={playNoise}
        onRemoveNoise={removeNoiseFromLibrary}
      />
    </Suspense>
  );

  const hasFocusContent = focusType === 'custom'
    ? tag.trim().length > 0
    : focusType === 'task'
      ? !!selectedTaskId
      : focusType === 'habit'
        ? !!selectedHabitId
        : false;
  const modeLabel = mode === 'pomodoro'
    ? '番茄钟'
    : mode === 'custom'
      ? '自定义倒计时'
      : '正计时';
  const focusStatusLabel = hasStarted ? (isActive ? '专注中' : '暂停中') : '未开始';
  const activeFocusLogs = focusLogs.filter(isActiveFocusLog);
  const recentFocusLogs = [...activeFocusLogs]
    .sort((a, b) => `${b.date} ${b.startTime}`.localeCompare(`${a.date} ${a.startTime}`))
    .slice(0, 5);
  const completedFocusCount = activeFocusLogs.length;
  const achievementItems = [
    { threshold: 10, title: '专注新芽', asset: figmaGreenhouseAssetGroups.focus.growthPanel.achievementSprout },
    { threshold: 50, title: '成长之叶', asset: figmaGreenhouseAssetGroups.focus.growthPanel.achievementGrowth },
    { threshold: 100, title: '繁花似锦', asset: figmaGreenhouseAssetGroups.focus.growthPanel.achievementBloom },
  ] as const;
  const focusSceneBackground = figmaGreenhouseAssets.focus[figmaGreenhouseAssetGroups.focus.sceneBackground];
  const glassDomeAsset = figmaGreenhouseAssets.focus[figmaGreenhouseAssetGroups.focus.timerScene.glassDome];
  const previewPlantAsset = figmaGreenhouseAssets.focus[figmaGreenhouseAssetGroups.focus.growthPanel.plant];
  const leftTitlePlantAsset = figmaGreenhouseAssets.focus[figmaGreenhouseAssetGroups.focus.leftCardDecor.titlePlant];
  const wateringCanAsset = figmaGreenhouseAssets.focus[figmaGreenhouseAssetGroups.focus.leftCardDecor.wateringCan];

  return (
    <div
      data-testid={!isFullScreen ? 'focus-garden-scene' : 'focus-fullscreen-scene'}
      className={`focus-timer-root${isFullScreen ? ' focus-timer-root--fullscreen' : ' focus-timer-root--garden'}`}
      style={{
        height: isFullScreen ? '100vh' : '100%',
        width: isFullScreen ? '100vw' : '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: isFullScreen ? '#000' : 'transparent',
        backgroundImage: !isFullScreen ? `url("${focusSceneBackground}")` : undefined,
        backgroundRepeat: 'no-repeat',
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        color: isFullScreen ? '#fff' : 'inherit',
        position: isFullScreen ? 'fixed' : 'relative',
        top: isFullScreen ? 0 : 'auto',
        left: isFullScreen ? 0 : 'auto',
        zIndex: isFullScreen ? 50 : 1,
        borderRadius: isFullScreen ? 0 : 16,
        overflow: 'hidden',
    }}>
      <audio ref={audioRef} loop={audioMode === 'single'} />
      <span className="focus-screen-reader-title">专注时刻</span>

      <div
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 0,
          display: isFullScreen ? 'block' : 'none',
          backgroundImage: bgLayerA ? `url("${bgLayerA}")` : 'none',
          backgroundRepeat: 'no-repeat',
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          opacity: bgActiveLayer === 'a' ? 1 : 0,
          transition: 'opacity 1000ms ease-in-out',
          willChange: 'opacity',
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 0,
          display: isFullScreen ? 'block' : 'none',
          backgroundImage: bgLayerB ? `url("${bgLayerB}")` : 'none',
          backgroundRepeat: 'no-repeat',
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          opacity: bgActiveLayer === 'b' ? 1 : 0,
          transition: 'opacity 1000ms ease-in-out',
          willChange: 'opacity',
        }}
      />
      
      {/* Background Overlay for readability if image is set */}
      {isFullScreen && currentBgPath && (
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 0 }} />
      )}

      {/* Removed Settings Button from here */}
      
      {/* Removed absolute positioned manual button */}
      
      {isManualModalVisible ? (
        <Suspense fallback={dialogFallback}>
          <SupplementaryFocusModal
            visible={isManualModalVisible}
            onCancel={() => setIsManualModalVisible(false)}
            onSuccess={() => {
              setIsManualModalVisible(false);
              fetchTasks(); // Refresh tasks as timeSpent might have changed if we supported it in manual add
            }}
          />
        </Suspense>
      ) : null}

      <div
        className={isFullScreen ? 'focus-fullscreen-layout' : 'focus-garden-layout'}
        style={{ width: '100%', height: '100%', display: 'flex', flexDirection: isFullScreen ? 'column' : 'row', gap: 24, padding: isFullScreen ? 0 : 24, zIndex: 1, overflow: 'hidden' }}
      >
          
          {/* Left Side: Sidebar with Tabs */}
          <div style={{ 
              display: isFullScreen ? 'none' : 'flex',
              flex: isSidebarCollapsed ? 0 : 1, 
              maxWidth: isSidebarCollapsed ? 0 : 400, 
              minWidth: isSidebarCollapsed ? 0 : 300,
              flexDirection: 'column', 
              height: '100%',
              transition: 'all 0.3s ease',
              overflow: 'hidden',
              opacity: isSidebarCollapsed ? 0 : 1,
              marginRight: isSidebarCollapsed ? -24 : 0, // Remove gap visually
              background: 'transparent',
          }}>
                <Card 
                    title={(
                      <span className="focus-card-title">
                        <img src={leftTitlePlantAsset} alt="" aria-hidden="true" />
                        今日目标
                      </span>
                    )}
                    extra={
                        <Tooltip title="收起今日目标">
                            <Button 
                                type="text" 
                                icon={<MenuFoldOutlined style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />} 
                                onClick={toggleSidebar} 
                                style={{ color: FOCUS_FOREGROUND_COLOR, textShadow: FOCUS_TEXT_SHADOW }}
                            />
                        </Tooltip>
                    }
                    className="focus-garden-card focus-goal-card"
                    style={{ height: '100%', display: 'flex', flexDirection: 'column' }}
                    styles={{ body: { flex: 1, minHeight: 0, padding: '0 12px 12px 12px', display: 'flex', flexDirection: 'column' } }}
                  >
                      <div
                        className={sidebarScrollbar.scrollbarClassName}
                        onScroll={sidebarScrollbar.handleScroll}
                        style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 2 }}
                      >
                      <Tabs 
                        className="focus-sidebar-tabs"
                        activeKey={sidebarTab} 
                        onChange={setSidebarTab}
                        tabBarStyle={{ color: 'var(--greenhouse-text-strong)' }}
                        items={[
                            {
                                key: 'tasks',
                                label: (
                                  <span className="focus-sidebar-tab-label">
                                    <CheckCircleOutlined /> 今日任务
                                  </span>
                                ),
                                children: (
                    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                        {todayTasks.length > 0 ? (
                            <div style={{ flex: 1 }}>
                                {todayTasks.map((item) => (
                                    <div
                                        key={item.id}
                                        className="ant-list-item"
                                        style={{
                                            background: item.status === 'completed' ? FOCUS_SIDEBAR_CARD_SURFACE : FOCUS_SIDEBAR_CARD_SURFACE_ACTIVE,
                                            borderRadius: 12,
                                            marginBottom: 8,
                                            padding: '12px 16px',
                                            border: item.status === 'completed' ? '1px solid var(--color-primary)' : `1px solid ${FOCUS_SIDEBAR_CARD_BORDER}`,
                                            boxShadow: FOCUS_SIDEBAR_CARD_SHADOW,
                                            transition: 'all 0.2s',
                                            opacity: item.status === 'completed' ? 0.8 : 1,
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 12,
                                        }}
                                    >
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div
                                                style={{
                                                    fontWeight: 500,
                                                    cursor: 'pointer',
                                                    color: item.status === 'completed' ? 'rgba(255,255,255,0.52)' : FOCUS_FOREGROUND_COLOR,
                                                    textDecoration: item.status === 'completed' ? 'line-through' : 'none',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                    whiteSpace: 'nowrap',
                                                    textShadow: item.status === 'completed' ? 'none' : FOCUS_TEXT_SHADOW
                                                }}
                                                onClick={() => setSelectedTaskForDetail(item)}
                                            >
                                                {item.title}
                                            </div>
                                            <div style={{ marginTop: 6 }}>
                                                <Space size={4} style={{ fontSize: 12 }}>
                                                    {item.startTime && <Tag style={{ margin: 0 }}>{item.startTime}-{item.endTime}</Tag>}
                                                    {item.timeSpent > 0 && <Tag color="blue" style={{ margin: 0 }}>已投入 {Math.round(item.timeSpent)} min</Tag>}
                                                </Space>
                                                {isProjectTask(item) && item.progressConfig && (
                                                    <div style={{ marginTop: 4 }}>
                                                        {(() => {
                                                          const metrics = resolveTaskProgressMetrics(item, dayjs().format('YYYY-MM-DD'));
                                                          if (!metrics) return null;
                                                          return (
                                                            <>
                                                              <Progress
                                                                percent={metrics.percent}
                                                                size="small"
                                                                showInfo={false}
                                                                strokeColor={item.status === 'completed' ? '#52c41a' : 'var(--color-primary)'}
                                                              />
                                                                <div style={{ fontSize: 10, color: FOCUS_FOREGROUND_SUBTLE, marginTop: 2, textShadow: FOCUS_TEXT_SHADOW }}>
                                                                进度: {metrics.currentDisplay} / {metrics.totalDisplay} {metrics.unit}
                                                              </div>
                                                            </>
                                                          );
                                                        })()}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                            <Tooltip title={item.status === 'completed' ? '标记为未完成' : '标记为已完成'}>
                                                <Button
                                                    type="text"
                                                    shape="circle"
                                                    icon={<CheckCircleOutlined style={{ color: item.status === 'completed' ? 'var(--color-primary)' : 'var(--color-text-tertiary)', fontSize: 20 }} />}
                                                    onClick={(e) => handleTaskComplete(item, e)}
                                                />
                                            </Tooltip>
                                            <Tooltip title="立即开始专注">
                                                <Button
                                                    type="text"
                                                    shape="circle"
                                                    icon={<PlayCircleFilled style={{ color: 'var(--color-primary)', fontSize: 20 }} />}
                                                    onClick={() => handleQuickStart(item)}
                                                />
                                            </Tooltip>
                                            <Tooltip title="查看详情">
                                                <Button
                                                    type="text"
                                                    shape="circle"
                                                    icon={<InfoCircleOutlined style={{ color: 'var(--greenhouse-text-strong)', fontSize: 18 }} />}
                                                    onClick={() => setSelectedTaskForDetail(item)}
                                                    aria-label={`查看 ${item.title} 详情`}
                                                />
                                            </Tooltip>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                <Empty 
                                    image={Empty.PRESENTED_IMAGE_SIMPLE} 
                                                    description={<span style={{ color: FOCUS_FOREGROUND_MUTED, textShadow: FOCUS_TEXT_SHADOW }}>今日暂无计划任务</span>} 
                                />
                            </div>
                        )}
                        
                        {appSettings?.focus.allowManualEntry !== false && (
                            <div style={{ marginTop: 12 }}>
                                <Button 
                                    type="dashed"
                                    icon={<PlusCircleOutlined />} 
                                    onClick={() => setIsManualModalVisible(true)}
                                    block
                                    style={{
                                        background: 'rgba(0,0,0,0.22)',
                                        color: FOCUS_FOREGROUND_MUTED,
                                        borderColor: 'rgba(255,255,255,0.32)',
                                        textShadow: FOCUS_TEXT_SHADOW
                                    }}
                                >
                                    补录今日专注记录
                                </Button>
                            </div>
                        )}
                    </div>
                                )
                            },
                            {
                                key: 'habits',
                                label: (
                                  <span className="focus-sidebar-tab-label">
                                    <FireOutlined /> 习惯打卡
                                  </span>
                                ),
                                children: (
                                    <div style={{ height: '100%' }}>
                                        {todayHabits.length > 0 ? (
                                            <div>
                                                {todayHabits.map((item) => {
                                                    const todayRecord = findActiveHabitRecord(habitRecords, item.id, currentDate);
                                                    const current = todayRecord?.value || 0;
                                                    const isCompleted = todayRecord?.completed || false;
                                                    const percent = Math.min(100, Math.round((current / item.goal) * 100));

                                                    return (
                                                        <div
                                                            key={item.id}
                                                            style={{
                                                                marginBottom: 12,
                                                                padding: '10px 12px',
                                                                background: isCompleted ? FOCUS_SIDEBAR_CARD_SURFACE : FOCUS_SIDEBAR_CARD_SURFACE_ACTIVE,
                                                                borderRadius: 12,
                                                                border: isCompleted ? '1px solid var(--color-primary)' : `1px solid ${FOCUS_SIDEBAR_CARD_BORDER}`,
                                                                borderLeft: `4px solid ${item.color || '#1677ff'}`,
                                                                boxShadow: FOCUS_SIDEBAR_CARD_SHADOW,
                                                                opacity: isCompleted ? 0.9 : 1
                                                            }}
                                                        >
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                                                                <span
                                                                    style={{
                                                                        fontWeight: 500,
                                                                        textDecoration: isCompleted ? 'line-through' : 'none',
                                                                        color: isCompleted ? 'rgba(255,255,255,0.52)' : FOCUS_FOREGROUND_COLOR,
                                                                        flex: 1,
                                                                        cursor: item.type === 'boolean' ? 'pointer' : 'default',
                                                                        textShadow: isCompleted ? 'none' : FOCUS_TEXT_SHADOW
                                                                    }}
                                                                    onClick={async () => {
                                                                        if (item.type !== 'boolean') return;
                                                                        const nextValue = isCompleted ? 0 : item.goal;
                                                                        await persistHabitValue(item, nextValue);
                                                                    }}
                                                                >
                                                                    {item.title}
                                                                </span>

                                                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                                    <Text style={{ fontSize: 12, whiteSpace: 'nowrap', color: FOCUS_FOREGROUND_MUTED, textShadow: FOCUS_TEXT_SHADOW }}>
                                                                        {current}/{item.goal} {item.unit}
                                                                    </Text>

                                                                    {item.type === 'boolean' && (
                                                                        <Tooltip title={isCompleted ? "取消打卡" : "打卡"}>
                                                                            <Button
                                                                                type="text"
                                                                                size="small"
                                                                                shape="circle"
                                                                                icon={<CheckCircleOutlined style={getFocusIconStyle()} />}
                                                                                onClick={async (e) => {
                                                                                    e.stopPropagation();
                                                                                    const nextValue = isCompleted ? 0 : item.goal;
                                                                                    await persistHabitValue(item, nextValue);
                                                                                }}
                                                                                style={{
                                                                                  ...focusOverlayIconButtonStyle,
                                                                                  opacity: isCompleted ? 0.82 : 1,
                                                                                }}
                                                                            />
                                                                        </Tooltip>
                                                                    )}

                                                                    {item.type === 'count' && (
                                                                        <Tooltip title="加一">
                                                                            <Button
                                                                                type="text"
                                                                                size="small"
                                                                                shape="circle"
                                                                                icon={<PlusCircleOutlined style={getFocusIconStyle()} />}
                                                                                onClick={async (e) => {
                                                                                    e.stopPropagation();
                                                                                    await persistHabitValue(item, current + 1);
                                                                                }}
                                                                                style={focusOverlayIconButtonStyle}
                                                                            />
                                                                        </Tooltip>
                                                                    )}

                                                                    {item.type === 'time' && (
                                                                        <Tooltip title="开始专注">
                                                                            <Button
                                                                                type="text"
                                                                                size="small"
                                                                                shape="circle"
                                                                                icon={<PlayCircleFilled style={getFocusIconStyle()} />}
                                                                                onClick={() => handleQuickStartHabit(item)}
                                                                                style={focusOverlayIconButtonStyle}
                                                                            />
                                                                        </Tooltip>
                                                                    )}
                                                                </div>
                                                            </div>

                                                            <Progress percent={percent} size="small" strokeColor={item.color || "#f59e0b"} showInfo={false} />
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        ) : (
                                            <div style={{ padding: 24 }}>
                                                <Empty 
                                                    image={Empty.PRESENTED_IMAGE_SIMPLE} 
                                                    description={<span style={{ color: FOCUS_FOREGROUND_MUTED, textShadow: FOCUS_TEXT_SHADOW }}>今日暂无习惯</span>} 
                                                />
                                            </div>
                                        )}
                                    </div>
                                )
                            }
                        ]}
                      />
                      <section className="focus-recent-panel" aria-label="最近专注">
                        <div className="focus-recent-panel__title">最近专注</div>
                        {recentFocusLogs.length > 0 ? (
                          <div className="focus-recent-panel__list">
                            {recentFocusLogs.map((record) => (
                              <button
                                key={record.id}
                                type="button"
                                className="focus-recent-record"
                                title={`${record.date} ${record.startTime}-${record.endTime} · ${record.duration} min`}
                                onClick={() => setSelectedFocusLog(record)}
                              >
                                <span className="focus-recent-record__tag">{record.tag || '专注'}</span>
                                <span className="focus-recent-record__meta">{record.date.slice(5)} · {record.duration} min</span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="focus-recent-panel__empty">暂无专注记录</div>
                        )}
                      </section>
                      </div>
                      <img className="focus-goal-card__watering-can" src={wateringCanAsset} alt="" aria-hidden="true" />
                  </Card>
              </div>

          {/* Right Side: Focus Timer */}
          <div className="focus-garden-main-column" style={{ flex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%', overflow: 'hidden' }}>
            <Card 
                variant="borderless"
                className={!isFullScreen ? "focus-garden-card focus-main-card" : "focus-fullscreen-card"}
                style={{ 
                        width: isFullScreen ? '100%' : '100%', 
                        maxWidth: isFullScreen ? 'none' : 1080,
                        background: isFullScreen ? 'transparent' : undefined,
                        boxShadow: isFullScreen ? 'none' : undefined,
                        borderRadius: isFullScreen ? 0 : undefined,
                        textAlign: 'center',
                        height: isFullScreen ? '100%' : 'auto',
                        maxHeight: isFullScreen ? 'none' : '100%',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'center',
                        overflowY: isFullScreen ? 'visible' : 'hidden', // Hide scrollbar in non-fullscreen too
                        color: FOCUS_FOREGROUND_COLOR,
                        border: isFullScreen ? 'none' : undefined,
                        backdropFilter: isFullScreen ? 'none' : undefined
                    }}
                styles={{ body: { padding: isFullScreen ? 0 : 40, overflow: 'visible' } }}
            >
                {!isFullScreen && (
                  <>
                    <div
                      className="focus-main-card__atmosphere"
                      style={{
                        backgroundImage: currentBgPath
                          ? `linear-gradient(rgba(249, 248, 235, 0.18), rgba(249, 248, 235, 0.34)), url("${currentBgPath}")`
                          : `url("${glassDomeAsset}")`,
                      }}
                    />
                    <img className="focus-main-card__glass" src={glassDomeAsset} alt="" aria-hidden="true" />
                  </>
                )}
                <Space orientation="vertical" align="center" size="large" style={{ width: '100%', position: 'relative' }}>
                    {/* Replaced old button with new component */}
                    <ExitFullscreenIcon isFullscreen={isFullScreen} onClick={toggleFullScreen} />
                    
                    {!isFullScreen && (
                         <div style={{ position: 'absolute', top: 0, right: 0, zIndex: 20 }}>
                            <Tooltip title="全屏模式">
                                <Button
                                    type="text"
                                    icon={<FullscreenOutlined style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />}
                                    onClick={toggleFullScreen}
                                    style={{ 
                                        color: FOCUS_FOREGROUND_COLOR,
                                        textShadow: FOCUS_TEXT_SHADOW,
                                        borderRadius: 20,
                                    }}
                                />
                            </Tooltip>
                        </div>
                    )}

                    {!isFullScreen && (
                         <div style={{ position: 'absolute', top: 0, left: 0, zIndex: 20, display: 'flex', gap: 8 }}>
                             {/* Sidebar Toggle Button (Only when collapsed) */}
                             {isSidebarCollapsed && (
                                <Tooltip title="展开今日目标">
                                    <Button 
                                        type="text" 
                                        icon={<MenuUnfoldOutlined style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />} 
                                        onClick={toggleSidebar} 
                                        style={{ color: FOCUS_FOREGROUND_COLOR, textShadow: FOCUS_TEXT_SHADOW }}
                                    />
                                </Tooltip>
                             )}
                             
                             {/* Settings Button */}
                              <Popover
                                  content={backgroundPanelContent}
                                  trigger="click"
                                  placement="bottomLeft"
                                  destroyOnHidden
                                  open={isBackgroundPanelOpen}
                                  onOpenChange={setIsBackgroundPanelOpen}
                              >
                                  <Button
                                      type="text"
                                      title="背景图设置"
                                      icon={<PictureOutlined style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />}
                                      style={{ color: FOCUS_FOREGROUND_COLOR, textShadow: FOCUS_TEXT_SHADOW }}
                                  />
                              </Popover>
                              <Popover
                                  content={audioPanelContent}
                                  trigger="click"
                                  placement="bottomLeft"
                                  destroyOnHidden
                                  open={isAudioPanelOpen}
                                  onOpenChange={setIsAudioPanelOpen}
                              >
                                  <Button
                                      type="text"
                                      title="背景音设置"
                                      icon={<SoundOutlined style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />}
                                      style={{ color: FOCUS_FOREGROUND_COLOR, textShadow: FOCUS_TEXT_SHADOW }}
                                  />
                              </Popover>
                              <Popover
                                  content={displayPanelContent}
                                  trigger="click"
                                  placement="bottomLeft"
                                  destroyOnHidden
                                  open={isDisplayPanelOpen}
                                  onOpenChange={setIsDisplayPanelOpen}
                              >
                                  <Button
                                      type="text"
                                      title="显示设置"
                                      icon={<SettingOutlined style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />}
                                      style={{ color: FOCUS_FOREGROUND_COLOR, textShadow: FOCUS_TEXT_SHADOW }}
                                  />
                              </Popover>
                        </div>
                    )}
                    
                    {/* Fullscreen Settings Button (Top Left) */}
                    {isFullScreen && (
                         <div style={{ position: 'fixed', top: 16, left: 16, zIndex: 9999, display: 'flex', gap: 8 }}>
                              <Popover
                                  content={backgroundPanelContent}
                                  trigger="click"
                                  placement="bottomLeft"
                                  destroyOnHidden
                                  open={isBackgroundPanelOpen}
                                  onOpenChange={setIsBackgroundPanelOpen}
                              >
                                  <Button
                                      shape="circle"
                                      title="背景图设置"
                                      icon={<PictureOutlined />}
                                      style={{
                                          background: 'rgba(0,0,0,0.3)',
                                          border: 'none',
                                          color: '#fff'
                                      }}
                                  />
                              </Popover>
                              <Popover
                                  content={audioPanelContent}
                                  trigger="click"
                                  placement="bottomLeft"
                                  destroyOnHidden
                                  open={isAudioPanelOpen}
                                  onOpenChange={setIsAudioPanelOpen}
                              >
                                  <Button
                                      shape="circle"
                                      title="背景音设置"
                                      icon={<SoundOutlined />}
                                      style={{
                                          background: 'rgba(0,0,0,0.3)',
                                          border: 'none',
                                          color: '#fff'
                                      }}
                                  />
                              </Popover>
                              <Popover
                                  content={displayPanelContent}
                                  trigger="click"
                                  placement="bottomLeft"
                                  destroyOnHidden
                                  open={isDisplayPanelOpen}
                                  onOpenChange={setIsDisplayPanelOpen}
                              >
                                  <Button
                                      shape="circle"
                                      title="显示设置"
                                      icon={<SettingOutlined />}
                                      style={{
                                          background: 'rgba(0,0,0,0.3)',
                                          border: 'none',
                                          color: '#fff'
                                      }}
                                  />
                              </Popover>
                        </div>
                    )}

                    {!isFullScreen && (
                        <div style={{ marginBottom: 20 }}>
                            <Title level={3} className="focus-main-title" style={{ marginBottom: 0 }}>
                                <ClockCircleOutlined style={{ marginRight: 10, color: FOCUS_FOREGROUND_COLOR, filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.5))' }} />
                                {modeLabel} · {focusStatusLabel}
                            </Title>
                            <Text className="focus-main-subtitle">保持专注，成就更好的自己</Text>
                        </div>
                    )}

                    {!hasStarted && (
                        <div className={isFullScreen ? 'focus-mode-shell focus-mode-shell--fullscreen' : 'focus-mode-shell'}>
                            <Select
                              value={mode}
                              onChange={(value: FocusTimerMode) => setMode(value)}
                              size="large"
                              className="focus-mode-select"
                              popupMatchSelectWidth={false}
                              aria-label="计时模式"
                              options={[
                                { value: 'pomodoro', label: '番茄钟(25min)' },
                                { value: 'custom', label: `自定义倒计时(${customMinutes}min)` },
                                { value: 'stopwatch', label: '正计时' },
                              ]}
                            />
                        </div>
                    )}

                    {hasStarted && !isActive && (
                         <div style={{ 
                            padding: isFullScreen ? '10px 20px' : 0,
                            color: FOCUS_FOREGROUND_COLOR,
                            fontSize: isFullScreen ? '2vw' : '1.5rem',
                            fontWeight: 600,
                            textShadow: FOCUS_TEXT_SHADOW
                        }}>
                            暂停中
                        </div>
                    )}

                    {mode === 'custom' && !hasStarted && (
                        <div style={{ 
                            display: 'flex', 
                            alignItems: 'center', 
                            gap: 10, 
                            background: isFullScreen ? 'rgba(255,255,255,0.1)' : 'var(--color-bg-subtle)', 
                            padding: '10px 20px', 
                            borderRadius: 12,
                            color: isFullScreen ? '#fff' : 'var(--color-text-main)'
                        }}>
                            <span>时长(分钟)</span>
                            <InputNumber 
                                min={1} 
                                max={180} 
                                value={customMinutes} 
                                onChange={v => setCustomMinutes(v || 25)} 
                                variant="borderless"
                                style={{ background: isFullScreen ? 'rgba(255,255,255,0.2)' : 'var(--color-bg-container)', borderRadius: 6, width: 60, color: isFullScreen ? 'white' : 'var(--color-text-main)' }}
                            />
                        </div>
                    )}

                    {!hasStarted && (
                        <div className="focus-content-picker">
                            <Select
                                style={{ width: '100%' }}
                                placeholder="选择专注内容"
                                value={focusType}
                                onChange={handleFocusTypeChange}
                                size="large"
                                popupMatchSelectWidth={false}
                            >
                                <Option value="task">今日行动</Option>
                                <Option value="habit">习惯打卡</Option>
                                <Option value="custom">自定义内容</Option>
                            </Select>

                            {focusType === 'task' && (
                                <Select
                                    style={{ width: '100%' }}
                                    placeholder="选择任务..."
                                    value={selectedTaskId}
                                    onChange={handleTaskSelect}
                                    size="large"
                                    popupMatchSelectWidth={false}
                                >
                                    {todayTasks.map(task => (
                                        <Option key={task.id} value={task.id}>
                                            <Space>
                                                {task.title}
                                            </Space>
                                        </Option>
                                    ))}
                                </Select>
                            )}

                            {focusType === 'habit' && (
                                <Select
                                    style={{ width: '100%' }}
                                    placeholder="选择习惯..."
                                    value={selectedHabitId}
                                    onChange={handleHabitSelect}
                                    size="large"
                                    popupMatchSelectWidth={false}
                                >
                                    {todayHabits.map(habit => (
                                        <Option key={habit.id} value={habit.id}>
                                            {habit.title}
                                        </Option>
                                    ))}
                                </Select>
                            )}
                            
                            {focusType === 'custom' && (
                                <Input
                                    placeholder="输入自定义内容..."
                                    value={tag}
                                    onChange={e => setTag(e.target.value)}
                                    size="large"
                                    style={{ borderRadius: 8 }}
                                />
                            )}
                        </div>
                    )}

                    <div style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        margin: '20px 0',
                    }}>
                        {/* Real-time Clock (Top) - Only for 'both' mode */}
                        {clockMode === 'both' && (
                            <div style={{
                                fontSize: isFullScreen ? '8vw' : (!hasStarted ? '2.5rem' : '3rem'),
                                fontFamily: fontFamily,
                                fontWeight: 600,
                                lineHeight: 1.2,
                                color: FOCUS_FOREGROUND_COLOR,
                                opacity: 0.8,
                                textShadow: FOCUS_TEXT_SHADOW,
                                fontVariantNumeric: 'tabular-nums',
                                transition: 'all 0.3s ease'
                            }}>
                                {currentTime.format(clockFormat)}
                            </div>
                        )}

                        {/* Main Display Area */}
                        {clockMode === 'clock' ? (
                            // Real-time Clock as Main
                            <div style={{
                                fontSize: isFullScreen ? '20vw' : '7rem',
                                fontFamily: fontFamily,
                                fontWeight: 700,
                                lineHeight: 1,
                                color: FOCUS_FOREGROUND_COLOR,
                                textShadow: FOCUS_TEXT_SHADOW,
                                fontVariantNumeric: 'tabular-nums',
                                transition: 'all 0.3s ease'
                            }}>
                                {currentTime.format(clockFormat)}
                            </div>
                        ) : (
                            // Timer as Main (for 'timer' and 'both')
                            <div style={{
                                fontSize: isFullScreen ? (clockMode === 'both' ? '15vw' : '20vw') : (clockMode === 'both' ? (!hasStarted ? '4rem' : '5rem') : '7rem'),
                                fontFamily: fontFamily,
                                fontWeight: 700,
                                lineHeight: 1,
                                color: FOCUS_FOREGROUND_COLOR,
                                textShadow: FOCUS_TEXT_SHADOW,
                                fontVariantNumeric: 'tabular-nums',
                                transition: 'all 0.3s ease'
                            }}>
                                {formatTime(time)}
                            </div>
                        )}
                    </div>

                    {/* Show focused task name when timer is running */}
                    {isActive && tag && (
                        <div style={{ 
                            fontSize: isFullScreen ? '3vw' : '1.5rem', 
                            color: FOCUS_FOREGROUND_COLOR,
                            fontWeight: 600,
                            marginBottom: 20,
                            textShadow: FOCUS_TEXT_SHADOW
                        }}>
                            {tag}
                        </div>
                    )}

                    <Space size={32}>
                        <Tooltip title={!hasStarted ? "开始专注" : (isActive ? "暂停计时" : "继续专注")}>
                            <Button 
                                aria-label={!hasStarted ? "开始专注" : (isActive ? "暂停计时" : "继续专注")}
                                type="primary" 
                                shape="circle" 
                                icon={!hasStarted || !isActive ? <PlayCircleFilled /> : <PauseCircleFilled />} 
                                size="large" 
                                style={{ 
                                    width: 80, 
                                    height: 80, 
                                    fontSize: 32, 
                                    boxShadow: (!hasStarted || isActive) ? '0 10px 20px rgba(16, 185, 129, 0.3)' : 'none',
                                    background: (!hasStarted || isActive) ? 'linear-gradient(135deg, var(--color-primary) 0%, var(--color-primary-hover) 100%)' : 'var(--color-bg-subtle)',
                                    color: (!hasStarted || isActive) ? '#fff' : 'var(--color-text-tertiary)',
                                    border: 'none',
                                    opacity: (!hasFocusContent) ? 0.5 : 1,
                                    cursor: (!hasFocusContent) ? 'not-allowed' : 'pointer'
                                }} 
                                onClick={() => {
                                    if (!hasStarted) {
                                        handleStart();
                                    } else if (isActive) {
                                        handlePause();
                                    } else {
                                        resumeSession();
                                    }
                                }} 
                                disabled={!hasFocusContent}
                            />
                        </Tooltip>

                        <Tooltip title="结束专注">
                            <Button 
                                danger 
                                shape="circle" 
                                icon={<StopFilled />} 
                                size="large" 
                                style={{ 
                                    width: 80, 
                                    height: 80, 
                                    fontSize: 32, 
                                    background: hasStarted ? '#fee2e2' : 'var(--color-bg-subtle)',
                                    color: hasStarted ? '#ef4444' : 'var(--color-text-tertiary)',
                                    border: 'none',
                                    cursor: hasStarted ? 'pointer' : 'not-allowed',
                                    opacity: hasStarted ? 1 : 0.5
                                }} 
                                onClick={handleStop} 
                                disabled={!hasStarted} 
                            />
                        </Tooltip>

                            <Tooltip title="切换下一首背景音">
                                <Button 
                                    shape="circle" 
                                    icon={<StepForwardOutlined style={getFocusIconStyle()} />} 
                                    size="large" 
                                    onClick={handleNextTrack}
                                    style={{ 
                                        ...focusOverlaySurfaceButtonStyle,
                                        width: 80, 
                                        height: 80, 
                                        fontSize: 32,
                                        cursor: 'pointer'
                                    }}
                                />
                            </Tooltip>
                        </Space>
    
                        {/* Fullscreen button moved to top */}
                    </Space>

                    {!isFullScreen && (
                      <aside className="focus-growth-panel" aria-label="成长预览和专注成就">
                        <section>
                          <h3>选择专注内容</h3>
                          <div className="focus-growth-panel__hint">
                            {tag || '输入你要专注的内容'}
                          </div>
                        </section>
                        <section>
                          <h3>成长预览</h3>
                          <div className="focus-growth-preview">
                            <img src={previewPlantAsset} alt="" aria-hidden="true" />
                            <div>
                              <strong>薄荷幼苗</strong>
                              <span>累计专注 {completedFocusCount} 次</span>
                            </div>
                          </div>
                        </section>
                        <section>
                          <h3>专注成就</h3>
                          <div className="focus-achievement-grid">
                            {achievementItems.map((item) => {
                              const unlocked = completedFocusCount >= item.threshold;
                              return (
                                <div
                                  key={item.threshold}
                                  className={`focus-achievement${unlocked ? ' focus-achievement--unlocked' : ''}`}
                                >
                                  <img src={figmaGreenhouseAssets.focus[item.asset]} alt="" aria-hidden="true" />
                                  <strong>{item.title}</strong>
                                  <span>累计{item.threshold}次</span>
                                </div>
                              );
                            })}
                          </div>
                        </section>
                        <p className="focus-growth-quote">“专注是种子，时间是土壤，你的成长自有光芒”</p>
                      </aside>
                    )}
                    
                    {isFullScreen && <FocusQuote visible={hasStarted} color={FOCUS_FOREGROUND_COLOR} shadow={true} />}
                </Card>
          </div>
      </div>
      {selectedFocusLog ? (
        <Suspense fallback={dialogFallback}>
          <FocusRecordDetailModal
            visible={!!selectedFocusLog}
            record={selectedFocusLog}
            onCancel={() => setSelectedFocusLog(null)}
            onSuccess={() => {
              setSelectedFocusLog(null);
              fetchTasks();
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
              fetchTasks();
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
              onClose={() => setSelectedTaskForDetail(null)}
              onEdit={(t) => {
                setSelectedTaskForDetail(null);
                setEditingTask(t);
                setIsTaskEditModalVisible(true);
              }}
              onChanged={() => {
                fetchTasks();
              }}
            />
          </Suspense>
        ) : (
          <Suspense fallback={dialogFallback}>
            <TaskInfoModal
              open={!!selectedTaskForDetail}
              task={selectedTaskForDetail}
              onClose={() => setSelectedTaskForDetail(null)}
              onEdit={(t) => {
                setSelectedTaskForDetail(null);
                setEditingTask(t);
                setIsTaskEditModalVisible(true);
              }}
              onChanged={() => {
                fetchTasks();
              }}
            />
          </Suspense>
        )
      ) : null}
    </div>
  );
};

export default FocusTimer;

