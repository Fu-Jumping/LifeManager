import React, { useState, useEffect, useRef, useMemo } from 'react';
import { App as AntdApp, Button, Space, Radio, InputNumber, Input, Card, Typography, Select, Tag, Empty, Tooltip, Slider, Popover, Tabs, Switch, Progress, Modal, Popconfirm } from 'antd';
import { 
    PlayCircleFilled, PauseCircleFilled, StopFilled, FullscreenOutlined, FullscreenExitOutlined, 
    PlusCircleOutlined, ClockCircleOutlined, CheckCircleOutlined, InfoCircleOutlined,
    MenuFoldOutlined, MenuUnfoldOutlined, PictureOutlined, SoundOutlined, RetweetOutlined,
    SettingOutlined, FireOutlined, UploadOutlined, SwapOutlined, FieldTimeOutlined, StepForwardOutlined, DeleteOutlined, FolderOpenOutlined
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { DB_UPDATED_EVENT, getDB, updateDB } from '../services/db';
import type { DBData, FocusLog, Task, TaskStatus, TaskScene, TaskQuadrant, Habit, HabitRecord, AppSettings } from '../types';
import SupplementaryFocusModal from '../components/SupplementaryFocusModal';
import FocusQuote from '../components/FocusQuote';
import TaskEditModal from '../components/TaskEditModal';
import TaskInfoModal from '../components/TaskInfoModal';
import ProgressTaskInfoModal from '../components/ProgressTaskInfoModal';
import { getDailyProjectCollections } from '../services/projectCollections';
import { applyManualProjectStatus, getProjectStatus, isProjectTask } from '../services/projectRules';
import { TASK_SCENES, TASK_QUADRANTS, TASK_STATUSES } from '../utils/constants';
import { computeFocusTimerState } from '../utils/focusTimer';
import {
  filePathToLifeManagerFileUrl,
  resolveAppAssetUrl,
  resolveLocalMediaDisplayUrl,
  toLifeManagerThumbnailUrl,
} from '../utils/urlUtils';
import { fromMinutes, toMinutes } from '../utils/progressTime';
import { applyFocusLogToDayProgress } from '../utils/focusToDayProgress';
import { isRegularTaskVisibleOnDate } from '../utils/taskDateVisibility';
import LocalMediaThumbnail from '../components/media/LocalMediaThumbnail';
import { ensureLocalMediaAuthorized, rememberAuthorizedLocalMedia } from '../services/mediaAuthorization';

import MarkdownEditor from '../components/MarkdownEditor';

const { Title, Text } = Typography;
const { Option } = Select;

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

type BackgroundGridProps = {
  backgrounds: BackgroundItem[];
  currentBg: string | null;
  onSelect: (bgId: string) => void;
  onRemove: (bgId: string) => void;
  makeThumbUrl: (src: string, size?: number) => string;
};

type BackgroundGridItemProps = {
  background: BackgroundItem;
  isSelected: boolean;
  onSelect: (bgId: string) => void;
  onRemove: (bgId: string) => void;
};

const BackgroundGridItem: React.FC<BackgroundGridItemProps> = React.memo(({ background, isSelected, onSelect, onRemove }) => {
  const itemHeight = 48;

  return (
    <div
      title={background.name}
      onClick={() => onSelect(background.id)}
      style={{
        height: itemHeight,
        borderRadius: 4,
        background: 'var(--color-bg-subtle)',
        cursor: 'pointer',
        border: isSelected ? '2px solid #10b981' : '1px solid var(--color-border)',
        opacity: isSelected ? 1 : 0.7,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <LocalMediaThumbnail
        source={background.path}
        alt={background.name}
        width="100%"
        height="100%"
        size={128}
        testId={`background-thumb-${background.id}`}
      />
      {background.isCustom && (
        <Popconfirm
          title="Remove Background?"
          description="Only remove it from the library."
          okText="Remove"
          cancelText="Cancel"
          okType="danger"
          onConfirm={(e) => {
            e?.stopPropagation();
            onRemove(background.id);
          }}
          onCancel={(e) => e?.stopPropagation()}
        >
          <Button
            type="text"
            size="small"
            icon={<DeleteOutlined />}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              padding: 0,
              width: 22,
              height: 22,
              color: '#fff',
              background: 'rgba(0,0,0,0.35)',
            }}
          />
        </Popconfirm>
      )}
      {isSelected && <div style={{ position: 'absolute', inset: 0, background: 'rgba(24,144,255,0.2)' }} />}
    </div>
  );
});

const BackgroundGrid: React.FC<BackgroundGridProps> = React.memo(({ backgrounds, currentBg, onSelect, onRemove, makeThumbUrl }) => {
  const containerHeight = 300;
  const itemHeight = 48;
  const gap = 8;

  // Simple flat list - let the browser handle scrolling natively via CSS overflow
  // No virtual scrolling state needed for ~100-300 items of tiny thumbnails
  return (
    <div style={{ height: containerHeight, overflowY: 'auto' }}>
      {backgrounds.length === 0 ? (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-tertiary)', fontSize: 12 }}>
          暂无背景图，请导入
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap }}>
          {backgrounds.map((background) => (
            <BackgroundGridItem
              key={background.id}
              background={background}
              isSelected={currentBg === background.id}
              onSelect={onSelect}
              onRemove={onRemove}
            />
          ))}
          {currentBg === '__legacy_disabled__' && backgrounds.map((bg) => (
            <div
              key={bg.id}
              title={bg.name}
              onClick={() => onSelect(bg.id)}
              style={{
                height: itemHeight,
                borderRadius: 4,
                background: 'var(--color-bg-subtle)',
                cursor: 'pointer',
                border: currentBg === bg.id ? '2px solid #10b981' : '1px solid var(--color-border)',
                opacity: currentBg === bg.id ? 1 : 0.7,
                position: 'relative',
                overflow: 'hidden',
              }}
            >
              <img
                src={makeThumbUrl(bg.path, 128)}
                alt={bg.name}
                loading="lazy"
                decoding="async"
                width={96}
                height={48}
                draggable={false}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
              {bg.isCustom && (
                <Popconfirm
                  title="Remove Background?"
                  description="Only remove it from the library."
                  okText="Remove"
                  cancelText="Cancel"
                  okType="danger"
                  onConfirm={(e) => {
                    e?.stopPropagation();
                    onRemove(bg.id);
                  }}
                  onCancel={(e) => e?.stopPropagation()}
                >
                  <Button
                    type="text"
                    size="small"
                    icon={<DeleteOutlined />}
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      position: 'absolute',
                      top: 0,
                      right: 0,
                      padding: 0,
                      width: 22,
                      height: 22,
                      color: '#fff',
                      background: 'rgba(0,0,0,0.35)',
                    }}
                  />
                </Popconfirm>
              )}
              {currentBg === bg.id && <div style={{ position: 'absolute', inset: 0, background: 'rgba(24,144,255,0.2)' }} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

// Constants for assets (Placeholders)
const DEFAULT_BACKGROUNDS: BackgroundItem[] = [];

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
            <Tooltip title="Exit Fullscreen" placement="left">
                <FullscreenExitOutlined style={{ fontSize: 20, color: '#fff', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />
            </Tooltip>
        </div>
    );
};

const FocusTimer: React.FC<FocusTimerProps> = ({ onFullscreenChange }) => {
  // Mode: 'pomodoro' (25min), 'custom' (countdown), 'stopwatch' (count up)
  const [mode, setMode] = useState<'pomodoro' | 'custom' | 'stopwatch'>('stopwatch');
  const [isActive, setIsActive] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [time, setTime] = useState(0); // seconds
  const [initialTime, setInitialTime] = useState(0);
  const [customMinutes, setCustomMinutes] = useState(25);
  
  const [tag, setTag] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState<string | undefined>(undefined);
  const [selectedHabitId, setSelectedHabitId] = useState<string | undefined>(undefined);
  const [focusType, setFocusType] = useState<'task' | 'habit' | 'custom' | undefined>(undefined);
  
  const [isFullScreen, setIsFullScreen] = useState(false);
  const { message: messageApi, modal: modalApi } = AntdApp.useApp();
  
  // UI State
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [sidebarTab, setSidebarTab] = useState('tasks');
  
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
  
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bgTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const bgDecodeSeqRef = useRef(0);
  const bgActiveLayerRef = useRef<'a' | 'b'>('a');
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef<string | null>(null);
  const runningSinceMsRef = useRef<number | null>(null);
  const elapsedMsRef = useRef(0);
  const didCompleteRef = useRef(false);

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
      messageApi.success(`${title}: imported ${added} item(s)`);
      return;
    }
    const maxLines = 200;
    const shown = skipped.slice(0, maxLines);
    const truncated = skipped.length > maxLines;
    if (added === 0 && skipped.length > 0) {
      modalApi.info({
        title: `${title}: no files were imported`,
        content: (
          <div style={{ maxHeight: 240, overflow: 'auto' }}>
            {shown.map((s, idx) => (
              <div key={`${s.name}-${idx}`} style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
                <div style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</div>
                <div style={{ color: '#888' }}>{s.reason}</div>
              </div>
            ))}
            {truncated && <div style={{ color: '#888', marginTop: 8 }}>Only showing first {maxLines} items</div>}
          </div>
        ),
      });
      return;
    }
    modalApi.info({
      title: `${title}: imported ${added}, skipped ${skipped.length}`,
      content: (
        <div style={{ maxHeight: 240, overflow: 'auto' }}>
          {shown.map((s, idx) => (
            <div key={`${s.name}-${idx}`} style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
              <div style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</div>
              <div style={{ color: '#888' }}>{s.reason}</div>
            </div>
          ))}
          {truncated && <div style={{ color: '#888', marginTop: 8 }}>Only showing first {maxLines} items</div>}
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
      messageApi.info('Please import background audio first');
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
                  const settings = JSON.parse(savedSettings);
                  if (settings.audioMode) setAudioMode(settings.audioMode);
                  if (settings.bgMode) setBgMode(settings.bgMode);
                  if (settings.bgTimerInterval) setBgTimerInterval(settings.bgTimerInterval);
                  if (settings.lastBgId) setCurrentBg(settings.lastBgId);
                  if (settings.lastAudioId) setCurrentNoise(settings.lastAudioId);
                  if (settings.volume) setVolume(settings.volume);
              } catch (e) {
                  console.error('Failed to load focus settings', e);
              }
          } else {
              // Defaults
               if (DEFAULT_BACKGROUNDS.length > 0) setCurrentBg(DEFAULT_BACKGROUNDS[0].id);
               // Default single loop for audio as per requirement, select first one
               if (DEFAULT_NOISES.length > 0) setCurrentNoise(DEFAULT_NOISES[0].id);
          }
      };

      void loadStoredMedia();

      return () => {
          cancelled = true;
      };
  }, []);

  // Save Settings
  useEffect(() => {
      const settings = {
          audioMode,
          bgMode,
          bgTimerInterval,
          lastBgId: currentBg,
          lastAudioId: currentNoise,
          volume
      };
      localStorage.setItem('focusSettings', JSON.stringify(settings));
  }, [audioMode, bgMode, bgTimerInterval, currentBg, currentNoise, volume]);

  // Manual Add Modal State
  const [isManualModalVisible, setIsManualModalVisible] = useState(false);
  const [selectedTaskForDetail, setSelectedTaskForDetail] = useState<Task | null>(null);
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  
  // Tasks & Habits Data
  const [tasks, setTasks] = useState<Task[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [habitRecords, setHabitRecords] = useState<HabitRecord[]>([]);
  const [dbLoaded, setDbLoaded] = useState(false);
  const [today] = useState(dayjs().format('YYYY-MM-DD'));

  const fetchTasks = async () => {
    const dbData = await getDB();
    if (dbData) {
        setTasks(dbData.tasks || []);
        setHabits(dbData.habits || []);
        setHabitRecords(dbData.habitRecords || []);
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
      if (detail.key === 'habits' && Array.isArray(detail.value)) {
        setHabits(detail.value as Habit[]);
      }
      if (detail.key === 'habitRecords' && Array.isArray(detail.value)) {
        setHabitRecords(detail.value as HabitRecord[]);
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
    if (selectedHabitId && !habits.some(h => h.id === selectedHabitId && !h.archived)) {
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
                            messageApi.error('Unable to play the selected background audio. Please re-import it.');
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
    const regularTasks = tasks.filter((task) => isRegularTaskVisibleOnDate(task, today));
    const projects = getDailyProjectCollections(tasks, today);
    return [...regularTasks, ...projects];
  }, [tasks, today]);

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
            getProjectStatus(latestTask, today) === 'completed' ? 'in_progress' : 'completed',
            today,
          )
        : { ...latestTask, status: (latestTask.status === 'completed' ? 'todo' : 'completed') as TaskStatus };
      const updatedTasks = latestTasks.map((t) => (t.id === task.id ? updatedTask : t));
      setTasks(updatedTasks);
      await updateDB('tasks', updatedTasks);
  };

  const isHabitDueToday = React.useCallback((habit: Habit) => {
      if (habit.archived) return false;
      const { type, days, interval } = habit.frequency;
      const date = dayjs(today);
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
  }, [today]);

  const todayHabits = useMemo(() => {
      return habits.filter(h => isHabitDueToday(h));
  }, [habits, isHabitDueToday]);

  const upsertHabitRecord = async (habit: Habit, value: number) => {
      const completed = value >= habit.goal;
      const existing = habitRecords.find(r => r.habitId === habit.id && r.date === today);
      const nextRecords = existing
          ? habitRecords.map(r => r.id === existing.id ? { ...r, value, completed } : r)
          : [...habitRecords, { id: uuidv4(), habitId: habit.id, date: today, value, completed }];
      setHabitRecords(nextRecords);
      await updateDB('habitRecords', nextRecords);
  };

  function handleQuickStart(task: Task) {
      if (hasStarted && isActive) {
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
          elapsedMsRef.current = 0;
          runningSinceMsRef.current = Date.now();
          didCompleteRef.current = false;
          startTimeRef.current = dayjs().format('HH:mm');
          setHasStarted(true);
          setIsActive(true);
          playSfx('start');
      }
  }

  function handleQuickStartHabit(habit: Habit) {
      if (hasStarted && isActive) {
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
          elapsedMsRef.current = 0;
          runningSinceMsRef.current = Date.now();
          didCompleteRef.current = false;
          startTimeRef.current = dayjs().format('HH:mm');
          setHasStarted(true);
          setIsActive(true);
          playSfx('start');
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
        const habit = habits.find(h => h.id === pendingHabitId);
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
    if (!startTimeRef.current) return;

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

    const endTime = dayjs().format('HH:mm');
    const logDate = dayjs().format('YYYY-MM-DD');

    const newLog: FocusLog = {
      id: uuidv4(),
      date: logDate,
      startTime: startTimeRef.current,
      endTime: endTime,
      duration: Math.max(1, duration), // At least 1 min
      tag: tag || '专注', // Fallback tag
      taskId: selectedTaskId
    };

    try {
      const dbData = await getDB();
      const updatedLogs = [...dbData.focusLogs, newLog];
      
      // Also update task timeSpent if associated
      let updatedTasks = dbData.tasks;
      let updatedProgressRecords = dbData.progressRecords || [];
      if (selectedTaskId) {
          updatedTasks = dbData.tasks.map(t => {
              if (t.id === selectedTaskId) {
                  return {
                      ...t,
                      timeSpent: (t.timeSpent || 0) + Math.max(1, duration),
                      updatedAt: new Date().toISOString()
                  };
              }
              return t;
          });

          const task = updatedTasks.find(t => t.id === selectedTaskId);
          if (task) {
            const { updatedTask, addedRecords } = applyFocusLogToDayProgress({ task, records: updatedProgressRecords, date: logDate });
            if (addedRecords.length > 0) {
              updatedProgressRecords = [...updatedProgressRecords, ...addedRecords];
            }
            if (updatedTask !== task) {
              updatedTasks = updatedTasks.map(t => (t.id === updatedTask.id ? updatedTask : t));
            }
          }
      }
      
      // Update habit record if associated
      let updatedHabitRecords = dbData.habitRecords;
      if (selectedHabitId) {
          const habit = habits.find(h => h.id === selectedHabitId);
          if (habit) {
              const todayRecord = dbData.habitRecords.find(r => r.habitId === selectedHabitId && r.date === logDate);
              const currentVal = todayRecord?.value || 0;
              const newValue = currentVal + Math.max(1, duration);
              const isCompleted = newValue >= habit.goal;
              
              if (todayRecord) {
                  updatedHabitRecords = dbData.habitRecords.map(r => r.id === todayRecord.id ? { ...r, value: newValue, completed: isCompleted } : r);
              } else {
                  updatedHabitRecords = [...dbData.habitRecords, {
                      id: uuidv4(),
                      habitId: selectedHabitId,
                      date: logDate,
                      value: newValue,
                      completed: isCompleted
                  }];
              }
          }
      }

      const dailyStats = dbData.dailyStats || [];
      const todayStat = dailyStats.find(s => s.date === logDate);
      let updatedDailyStats;
      const durationToAdd = Math.max(1, duration);
      
      if (todayStat) {
          updatedDailyStats = dailyStats.map(s => s.date === logDate ? { ...s, focusDuration: (s.focusDuration || 0) + durationToAdd } : s);
      } else {
          updatedDailyStats = [...dailyStats, { date: logDate, focusDuration: durationToAdd }];
      }

      await updateDB('focusLogs', updatedLogs);
      await updateDB('dailyStats', updatedDailyStats);
      if (selectedTaskId) {
          await updateDB('tasks', updatedTasks);
          await updateDB('progressRecords', updatedProgressRecords);
          setTasks(updatedTasks); // Update local state
      }
      if (selectedHabitId) {
          await updateDB('habitRecords', updatedHabitRecords);
          setHabitRecords(updatedHabitRecords);
      }
      
      messageApi.success('Focus log saved');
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
    messageApi.success('Focus session completed');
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
        messageApi.warning('Please enter a focus label');
        return;
    }
    if (focusType === 'task' && !selectedTaskId) {
        messageApi.warning('Please select a task');
        return;
    }
    if (focusType === 'habit' && !selectedHabitId) {
        messageApi.warning('Please select a habit');
        return;
    }

    if (!startTimeRef.current) {
        startTimeRef.current = dayjs().format('HH:mm');
        setHasStarted(true);
        elapsedMsRef.current = 0;
    }
    playSfx('start');
    if (runningSinceMsRef.current === null) {
      runningSinceMsRef.current = Date.now();
    }
    didCompleteRef.current = false;
    setIsActive(true);
  };

  const handlePause = () => {
    if (runningSinceMsRef.current !== null) {
      elapsedMsRef.current += Math.max(0, Date.now() - runningSinceMsRef.current);
      runningSinceMsRef.current = null;
    }
    setIsActive(false);
  };

  const handleStop = () => {
    modalApi.confirm({
      title: 'End Focus?',
      content: 'Are you sure you want to stop the current focus session?',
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

  const lastBreakReminderAtSecondsRef = useRef<number | null>(null);
  useEffect(() => {
    const enabled = appSettings?.notifications?.focusReminder?.enabled ?? true;
    const intervalMin = appSettings?.notifications?.focusReminder?.interval ?? 120;
    if (!hasStarted || !isActive || !enabled) return;
    if (!intervalMin || intervalMin <= 0) return;

    const elapsedSeconds = mode === 'stopwatch' ? time : Math.max(0, initialTime - time);
    if (elapsedSeconds <= 0) return;

    const threshold = intervalMin * 60;
    if (elapsedSeconds % threshold !== 0) return;

    if (lastBreakReminderAtSecondsRef.current === elapsedSeconds) return;
    lastBreakReminderAtSecondsRef.current = elapsedSeconds;
    playSfx('break');
    messageApi.info('专注一段时间了，休息一下吧');
  }, [appSettings?.notifications?.focusReminder?.enabled, appSettings?.notifications?.focusReminder?.interval, hasStarted, initialTime, isActive, messageApi, mode, time, volume]);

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
      const habit = habits.find(h => h.id === value);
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
      messageApi.error('Import is only available in the desktop app');
      return;
    }
    const res = await window.electronAPI?.selectMedia?.({ kind, mode, defaultPath });
    if (!res || res.canceled) return;
    rememberAuthorizedLocalMedia(res.filePaths);
    const result = kind === 'background'
      ? addBackgroundsFromPaths(res.filePaths, res.baseDir)
      : addNoisesFromPaths(res.filePaths, res.baseDir);
    showImportFeedback(kind === 'background' ? 'Background Import Result' : 'Audio Import Result', result.added, result.skipped);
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

  const displayPanel = useMemo(() => (
    <div style={{ padding: 16, width: 320, color: 'var(--color-text-main)', background: 'var(--color-bg-container)' }}>
        <div style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}><SettingOutlined /> 显示设置</span>
            </div>
        </div>
        
        <div style={{ marginBottom: 16 }}>
           <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>显示内容</div>
           <Radio.Group value={clockMode} onChange={e => setClockMode(e.target.value)} size="small" style={{ width: '100%' }}>
               <Radio.Button value="timer" style={{ width: '33%', textAlign: 'center' }}>Timer</Radio.Button>
               <Radio.Button value="clock" style={{ width: '33%', textAlign: 'center' }}>Clock</Radio.Button>
               <Radio.Button value="both" style={{ width: '33%', textAlign: 'center' }}>全部</Radio.Button>
           </Radio.Group>
        </div>

        <div style={{ marginBottom: 16 }}>
           <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>时间格式</div>
           <Select 
              value={clockFormat} 
              onChange={setClockFormat} 
              style={{ width: '100%' }} 
              size="small"
              options={[
                  { label: '24 小时制 (14:30:00)', value: 'HH:mm:ss' },
                  { label: '精简模式 (14:30)', value: 'HH:mm' },
                  { label: '12 小时制 (02:30 PM)', value: 'hh:mm A' },
              ]}
           />
        </div>

        <div style={{ marginBottom: 16 }}>
           <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>字体风格</div>
           <Select 
              value={fontFamily} 
              onChange={setFontFamily} 
              style={{ width: '100%' }} 
              size="small"
              options={[
                  { label: 'Monospace', value: "'JetBrains Mono', 'Roboto Mono', monospace" },
                  { label: 'Modern Sans', value: "'Inter', 'Helvetica Neue', Arial, sans-serif" },
                  { label: 'Classic Serif', value: "'Georgia', 'Times New Roman', serif" },
              ]}
           />
        </div>
    </div>
  ), [clockMode, clockFormat, fontFamily, setClockMode, setClockFormat, setFontFamily]);

  const backgroundPanel = useMemo(() => (
    <div style={{ padding: 16, width: 320, color: 'var(--color-text-main)', background: 'var(--color-bg-container)' }}>
      <div style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}><PictureOutlined /> 背景设置</span>
        </div>
        <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
          <Button style={{ flex: 1 }} size="small" icon={<UploadOutlined />} onClick={() => handleImportViaDialog('background', 'files')}>导入文件</Button>
          <Button style={{ flex: 1 }} size="small" icon={<FolderOpenOutlined />} onClick={() => handleImportViaDialog('background', 'folder')}>Import Folder</Button>
          <Button style={{ flex: 1 }} size="small" onClick={() => setCurrentBg(null)}>清除背景</Button>
        </div>
      </div>
      
      <div style={{ marginBottom: 12 }}>
        <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>切换模式</div>
        <Radio.Group value={bgMode} onChange={e => setBgMode(e.target.value as BgMode)} size="small" style={{ width: '100%' }}>
          <Radio.Button value="static" style={{ width: '50%', textAlign: 'center' }}>固定</Radio.Button>
          <Radio.Button value="random_timer" style={{ width: '50%', textAlign: 'center' }}>定时随机</Radio.Button>
        </Radio.Group>
      </div>

      {bgMode === 'random_timer' && (
        <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12 }}>切换间隔:</span>
          <Select 
            size="small" 
            style={{ width: 120 }}
            value={bgTimerInterval === 0.5 ? '0.5' : (bgTimerInterval === 1 ? '1' : (bgTimerInterval === 5 ? '5' : (bgTimerInterval === 10 ? '10' : 'custom')))}
            onChange={(val) => {
                if (val !== 'custom') {
                    setBgTimerInterval(parseFloat(val));
                }
            }}
            options={[
                { label: '30s', value: '0.5' },
                { label: '1 min', value: '1' },
                { label: '5 min', value: '5' },
                { label: '10 min', value: '10' },
                { label: 'Custom', value: 'custom' }
            ]}
          />
          {(bgTimerInterval !== 0.5 && bgTimerInterval !== 1 && bgTimerInterval !== 5 && bgTimerInterval !== 10) && (
              <InputNumber 
                size="small" 
                min={0.1} 
                max={60} 
                step={0.5}
                value={bgTimerInterval} 
                onChange={v => setBgTimerInterval(v || 1)} 
                style={{ width: 70 }}
                formatter={value => `${value} min`}
                parser={value => parseFloat(value!.replace(' min', ''))}
              />
          )}
        </div>
      )}

      <BackgroundGrid
        backgrounds={backgrounds}
        currentBg={currentBg}
        onSelect={setCurrentBg}
        onRemove={removeBackgroundFromLibrary}
        makeThumbUrl={makeThumbUrl}
      />
    </div>
  ), [backgrounds, bgMode, bgTimerInterval, currentBg, handleImportViaDialog, makeThumbUrl, removeBackgroundFromLibrary]);

  const audioPanel = useMemo(() => (
      <div style={{ padding: 16, width: 320, color: 'var(--color-text-main)', background: 'var(--color-bg-container)' }}>
          <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}><SoundOutlined /> Audio Settings</span>
                  <Switch
                      checked={isPlayingNoise}
                      onChange={(checked) => {
                        if (checked) startNoise();
                        else pauseNoise();
                      }}
                      checkedChildren="开"
                      unCheckedChildren="Off"
                  />
              </div>
              <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                  <Button style={{ flex: 1 }} size="small" icon={<UploadOutlined />} onClick={() => handleImportViaDialog('audio', 'files')}>导入文件</Button>
                  <Button style={{ flex: 1 }} size="small" icon={<FolderOpenOutlined />} onClick={() => handleImportViaDialog('audio', 'folder')}>Import Folder</Button>
              </div>
          </div>

          <div style={{ marginBottom: 12 }}>
             <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>播放模式</div>
             <Radio.Group value={audioMode} onChange={e => setAudioMode(e.target.value as AudioMode)} size="small" style={{ width: '100%' }}>
                 <Radio.Button value="sequence" style={{ width: '33%', textAlign: 'center' }}>
                    <Tooltip title="顺序播放">
                        <Space><SwapOutlined /> 顺序</Space>
                    </Tooltip>
                 </Radio.Button>
                 <Radio.Button value="random" style={{ width: '33%', textAlign: 'center' }}>
                    <Tooltip title="随机播放">
                        <Space><RetweetOutlined /> 随机</Space>
                    </Tooltip>
                 </Radio.Button>
                 <Radio.Button value="single" style={{ width: '33%', textAlign: 'center' }}>
                    <Tooltip title="单曲循环">
                        <Space>
                            <span role="img" aria-label="repeat-one" className="anticon anticon-repeat-one">
                                <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true">
                                    <path d="M7,7H17V10L21,6L17,2V5H5V11H7V7M17,17H7V14L3,18L7,22V19H19V13H17V17M13,15V9H12L10,10V11.5L11.5,10.5H12V15H13Z" />
                                </svg>
                            </span>
                            单曲循环
                        </Space>
                    </Tooltip>
                 </Radio.Button>
             </Radio.Group>
          </div>

          <div style={{ marginBottom: 16 }}>
              <Slider 
                  min={0} 
                  max={100} 
                  value={volume} 
                  onChange={setVolume}
                  onAfterChange={async (val) => {
                      // Persist volume to global settings
                      try {
                          const db = await getDB();
                          const settings = db.settings || {} as AppSettings;
                          const focus = settings.focus || {} as AppSettings['focus'];
                          const sounds = focus.sounds || {} as AppSettings['focus']['sounds'];
                          
                          const newSettings: AppSettings = {
                              ...settings,
                              focus: {
                                  ...focus,
                                  sounds: {
                                      ...sounds,
                                      volume: val
                                  }
                              }
                          } as AppSettings;
                          
                          await updateDB('settings', newSettings);
                      } catch (e) {
                          console.error('Failed to save volume setting', e);
                      }
                  }}
              />
          </div>

          <div style={{ maxHeight: 200, overflowY: 'auto', border: '1px solid var(--color-border-light)', borderRadius: 4 }}>
              {noises.length === 0 ? (
                  <div style={{ padding: 12, color: 'var(--color-text-tertiary)', fontSize: 12 }}>No background audio</div>
              ) : (
                  noises.map((item) => (
                      <div
                          key={item.id}
                          onClick={() => playNoise(item.id)}
                          style={{
                              cursor: 'pointer',
                              padding: '8px 12px',
                              display: 'flex',
                              alignItems: 'center',
                              background: currentNoise === item.id ? 'var(--color-item-hover)' : 'transparent',
                              color: currentNoise === item.id ? 'var(--color-primary)' : 'inherit',
                          }}
                      >
                          <div style={{ flex: 1, overflow: 'hidden', whiteSpace: 'nowrap', position: 'relative' }}>
                              <div 
                                className={currentNoise === item.id ? "scrolling-text" : ""}
                                style={{ 
                                    display: 'inline-block',
                                    paddingRight: currentNoise === item.id ? 20 : 0
                                }}
                              >
                                  {item.name}
                              </div>
                              <style>{`
                                @keyframes scrollText {
                                    0% { transform: translateX(0); }
                                    100% { transform: translateX(-50%); }
                                }
                                .scrolling-text {
                                    animation: scrollText 10s linear infinite;
                                    min-width: 100%;
                                    /* Duplicate content via CSS or JS needed for seamless loop, 
                                       but simple marquee works if we assume the container clips.
                                       Actually, standard CSS marquee is hard without duplication.
                                       Let's try a simple hover scroll or just text-overflow for now if complex.
                                       Wait, requirement says "Long song name will scroll".
                                       Let's use a simple transform translate.
                                    */
                                    white-space: nowrap;
                                }
                                .scrolling-text:hover {
                                   /* Pause on hover? */
                                }
                              `}</style>
                          </div>
                          {currentNoise === item.id && isPlayingNoise && <SoundOutlined />}
                          {item.isCustom && (
                              <Popconfirm
                                  title="移除该音频？"
                                  description="Only remove it from the library."
                                  okText="移除"
                                  cancelText="取消"
                                  okType="danger"
                                  onConfirm={(e) => {
                                      e?.stopPropagation();
                                      removeNoiseFromLibrary(item.id);
                                  }}
                                  onCancel={(e) => e?.stopPropagation()}
                              >
                                  <Button
                                      type="text"
                                      size="small"
                                      icon={<DeleteOutlined />}
                                      onClick={(e) => e.stopPropagation()}
                                  />
                              </Popconfirm>
                          )}
                      </div>
                  ))
              )}
          </div>
      </div>
  ), [isPlayingNoise, startNoise, pauseNoise, audioMode, volume, noises, currentNoise, playNoise, removeNoiseFromLibrary, handleImportViaDialog]);

  return (
    <div style={{
        height: isFullScreen ? '100vh' : '100%',
        width: isFullScreen ? '100vw' : '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: isFullScreen ? '#000' : 'transparent',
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
      <audio ref={audioRef} loop />

      <div
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 0,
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
      {currentBgPath && (
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 0 }} />
      )}

      {/* Removed Settings Button from here */}
      
      {/* Removed absolute positioned manual button */}
      
      <SupplementaryFocusModal
        visible={isManualModalVisible}
        onCancel={() => setIsManualModalVisible(false)}
        onSuccess={() => {
            setIsManualModalVisible(false);
            fetchTasks(); // Refresh tasks as timeSpent might have changed if we supported it in manual add
        }}
      />

      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: isFullScreen ? 'column' : 'row', gap: 24, padding: isFullScreen ? 0 : 24, zIndex: 1, overflow: 'hidden' }}>
          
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
                    title={<span>今日目标</span>}
                    extra={
                        <Tooltip title="收起今日目标">
                            <Button 
                                type="text" 
                                icon={<MenuFoldOutlined style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />} 
                                onClick={toggleSidebar} 
                                style={{ color: 'var(--color-text-main)' }}
                            />
                        </Tooltip>
                    }
                    className="liquid-glass focus-sidebar-card"
                    style={{ height: '100%', display: 'flex', flexDirection: 'column' }}
                    styles={{ body: { flex: 1, overflowY: 'auto', padding: '0 12px 12px 12px', display: 'flex', flexDirection: 'column' } }}
                  >
                      <Tabs 
                        className="focus-sidebar-tabs"
                        activeKey={sidebarTab} 
                        onChange={setSidebarTab}
                        items={[
                            {
                                key: 'tasks',
                                label: <span className="focus-sidebar-tab-label"><CheckCircleOutlined /> 今日任务</span>,
                                children: (
                    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                        {todayTasks.length > 0 ? (
                            <div style={{ flex: 1, overflowY: 'auto' }}>
                                {todayTasks.map((item) => (
                                    <div
                                        key={item.id}
                                        className="ant-list-item"
                                        style={{
                                            background: item.status === 'completed' ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.14)',
                                            borderRadius: 12,
                                            marginBottom: 8,
                                            padding: '12px 16px',
                                            border: item.status === 'completed' ? '1px solid var(--color-primary)' : '1px solid rgba(255,255,255,0.14)',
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
                                                    color: item.status === 'completed' ? 'var(--color-text-tertiary)' : 'var(--color-text-main)',
                                                    textDecoration: item.status === 'completed' ? 'line-through' : 'none',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                    whiteSpace: 'nowrap',
                                                    textShadow: item.status === 'completed' ? 'none' : '0 1px 3px rgba(0,0,0,0.8)'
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
                                                          const cfg = item.progressConfig!;
                                                          const isTime = cfg.type === 'time';
                                                          const isDayTime = isTime && cfg.unit === '\u5929';
                                                          const totalBase = isTime ? (isDayTime ? cfg.total : toMinutes(cfg.total, cfg.unit)) : cfg.total;
                                                          const currentBase = isTime ? (isDayTime ? (cfg.currentCount || 0) : Math.round(item.timeSpent || 0)) : (cfg.currentCount || 0);
                                                          const percent = totalBase > 0 ? Math.min(100, Math.round((currentBase / totalBase) * 100)) : 0;
                                                          const currentDisplay = isTime ? (isDayTime ? (cfg.currentCount || 0) : fromMinutes(currentBase, cfg.unit)) : (cfg.currentCount || 0);
                                                          const totalDisplay = cfg.total;
                                                          return (
                                                            <>
                                                              <Progress
                                                                percent={percent}
                                                                size="small"
                                                                showInfo={false}
                                                                strokeColor={item.status === 'completed' ? '#52c41a' : 'var(--color-primary)'}
                                                              />
                                                              <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.6)', marginTop: 2 }}>
                                                                进度: {currentDisplay} / {totalDisplay} {cfg.unit}
                                                              </div>
                                                            </>
                                                          );
                                                        })()}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                            <Tooltip title={item.status === 'completed' ? 'Mark Incomplete' : 'Mark Complete'}>
                                                <Button
                                                    type="text"
                                                    shape="circle"
                                                    icon={<CheckCircleOutlined style={{ color: item.status === 'completed' ? 'var(--color-primary)' : 'var(--color-text-tertiary)', fontSize: 20 }} />}
                                                    onClick={(e) => handleTaskComplete(item, e)}
                                                />
                                            </Tooltip>
                                            <Tooltip title="Start Now">
                                                <Button
                                                    type="text"
                                                    shape="circle"
                                                    icon={<PlayCircleFilled style={{ color: 'var(--color-primary)', fontSize: 20 }} />}
                                                    onClick={() => handleQuickStart(item)}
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
                                                    description={<span style={{ color: 'var(--color-text-secondary)', textShadow: '0 1px 2px rgba(0,0,0,0.5)' }}>今日暂无计划任务</span>} 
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
                                        color: 'var(--color-text-secondary)',
                                        borderColor: 'var(--color-border)'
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
                                label: <span className="focus-sidebar-tab-label"><FireOutlined /> 习惯打卡</span>,
                                children: (
                                    <div style={{ height: '100%', overflowY: 'auto' }}>
                                        {todayHabits.length > 0 ? (
                                            <div>
                                                {todayHabits.map((item) => {
                                                    const todayRecord = habitRecords.find(r => r.habitId === item.id && r.date === today);
                                                    const current = todayRecord?.value || 0;
                                                    const isCompleted = todayRecord?.completed || false;
                                                    const percent = Math.min(100, Math.round((current / item.goal) * 100));

                                                    return (
                                                        <div
                                                            key={item.id}
                                                            style={{
                                                                marginBottom: 12,
                                                                padding: '10px 12px',
                                                                background: isCompleted ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.14)',
                                                                borderRadius: 12,
                                                                border: isCompleted ? '1px solid var(--color-primary)' : '1px solid rgba(255,255,255,0.14)',
                                                                borderLeft: `4px solid ${item.color || '#1677ff'}`,
                                                                opacity: isCompleted ? 0.9 : 1
                                                            }}
                                                        >
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                                                                <span
                                                                    style={{
                                                                        fontWeight: 500,
                                                                        textDecoration: isCompleted ? 'line-through' : 'none',
                                                                        color: isCompleted ? 'var(--color-text-tertiary)' : 'var(--color-text-main)',
                                                                        flex: 1,
                                                                        cursor: item.type === 'boolean' ? 'pointer' : 'default',
                                                                        textShadow: isCompleted ? 'none' : '0 1px 3px rgba(0,0,0,0.8)'
                                                                    }}
                                                                    onClick={async () => {
                                                                        if (item.type !== 'boolean') return;
                                                                        const nextValue = isCompleted ? 0 : item.goal;
                                                                        await upsertHabitRecord(item, nextValue);
                                                                    }}
                                                                >
                                                                    {item.title}
                                                                </span>

                                                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                                    <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                                                                        {current}/{item.goal} {item.unit}
                                                                    </Text>

                                                                    {item.type === 'boolean' && (
                                                                        <Tooltip title={isCompleted ? "取消打卡" : "打卡"}>
                                                                            <Button
                                                                                type={isCompleted ? 'primary' : 'default'}
                                                                                size="small"
                                                                                shape="circle"
                                                                                icon={<CheckCircleOutlined />}
                                                                                onClick={async (e) => {
                                                                                    e.stopPropagation();
                                                                                    const nextValue = isCompleted ? 0 : item.goal;
                                                                                    await upsertHabitRecord(item, nextValue);
                                                                                }}
                                                                            />
                                                                        </Tooltip>
                                                                    )}

                                                                    {item.type === 'count' && (
                                                                        <Tooltip title="Add One">
                                                                            <Button
                                                                                type="text"
                                                                                size="small"
                                                                                shape="circle"
                                                                                icon={<PlusCircleOutlined />}
                                                                                onClick={async (e) => {
                                                                                    e.stopPropagation();
                                                                                    await upsertHabitRecord(item, current + 1);
                                                                                }}
                                                                            />
                                                                        </Tooltip>
                                                                    )}

                                                                    {item.type === 'time' && (
                                                                        <Tooltip title="Start Focus">
                                                                            <Button
                                                                                type="text"
                                                                                size="small"
                                                                                shape="circle"
                                                                                icon={<PlayCircleFilled style={{ color: 'var(--color-primary)' }} />}
                                                                                onClick={() => handleQuickStartHabit(item)}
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
                                                    description={<span style={{ color: 'var(--color-text-secondary)', textShadow: '0 1px 2px rgba(0,0,0,0.5)' }}>今日暂无习惯</span>} 
                                                />
                                            </div>
                                        )}
                                    </div>
                                )
                            }
                        ]}
                      />
                  </Card>
              </div>

          {/* Right Side: Focus Timer */}
          <div style={{ flex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%', overflow: 'hidden' }}>
            <Card 
                variant="borderless"
                className={!isFullScreen ? "liquid-glass" : ""}
                style={{ 
                        width: isFullScreen ? '100%' : '100%', 
                        maxWidth: isFullScreen ? 'none' : 600,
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
                        color: isFullScreen ? '#fff' : 'var(--color-text-main)',
                        border: isFullScreen ? 'none' : undefined,
                        backdropFilter: isFullScreen ? 'none' : undefined
                    }}
                styles={{ body: { padding: isFullScreen ? 0 : 40, overflow: 'visible' } }}
            >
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
                                        color: 'var(--color-text-main)',
                                        textShadow: '0 1px 2px rgba(0,0,0,0.5)',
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
                                        style={{ color: 'var(--color-text-main)' }}
                                    />
                                </Tooltip>
                             )}
                             
                             {/* Settings Button */}
                              <Popover content={backgroundPanel} trigger="click" placement="bottomLeft">
                                  <Tooltip title="Background Settings">
                                      <Button 
                                          type="text" 
                                          icon={<PictureOutlined style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />} 
                                          style={{ color: 'var(--color-text-main)', textShadow: '0 1px 2px rgba(0,0,0,0.5)' }}
                                      />
                                  </Tooltip>
                              </Popover>
                              <Popover content={audioPanel} trigger="click" placement="bottomLeft">
                                  <Tooltip title="Audio Settings">
                                      <Button 
                                          type="text" 
                                          icon={<SoundOutlined style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />} 
                                          style={{ color: 'var(--color-text-main)', textShadow: '0 1px 2px rgba(0,0,0,0.5)' }}
                                      />
                                  </Tooltip>
                              </Popover>
                              <Popover content={displayPanel} trigger="click" placement="bottomLeft">
                                  <Tooltip title="显示设置">
                                      <Button 
                                          type="text" 
                                          icon={<SettingOutlined style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />} 
                                          style={{ color: 'var(--color-text-main)', textShadow: '0 1px 2px rgba(0,0,0,0.5)' }}
                                      />
                                  </Tooltip>
                              </Popover>
                        </div>
                    )}
                    
                    {/* Fullscreen Settings Button (Top Left) */}
                    {isFullScreen && (
                         <div style={{ position: 'fixed', top: 16, left: 16, zIndex: 9999, display: 'flex', gap: 8 }}>
                              <Popover content={backgroundPanel} trigger="click" placement="bottomLeft">
                                  <Tooltip title="Background Settings">
                                      <Button 
                                          shape="circle" 
                                          icon={<PictureOutlined />} 
                                          style={{ 
                                              background: 'rgba(0,0,0,0.3)', 
                                              border: 'none', 
                                              color: '#fff' 
                                          }} 
                                      />
                                  </Tooltip>
                              </Popover>
                              <Popover content={audioPanel} trigger="click" placement="bottomLeft">
                                  <Tooltip title="Audio Settings">
                                      <Button 
                                          shape="circle" 
                                          icon={<SoundOutlined />} 
                                          style={{ 
                                              background: 'rgba(0,0,0,0.3)', 
                                              border: 'none', 
                                              color: '#fff' 
                                          }} 
                                      />
                                  </Tooltip>
                              </Popover>
                              <Popover content={displayPanel} trigger="click" placement="bottomLeft">
                                  <Tooltip title="显示设置">
                                      <Button 
                                          shape="circle" 
                                          icon={<SettingOutlined />} 
                                          style={{ 
                                              background: 'rgba(0,0,0,0.3)', 
                                              border: 'none', 
                                              color: '#fff' 
                                          }} 
                                      />
                                  </Tooltip>
                              </Popover>
                        </div>
                    )}

                    {!isFullScreen && (
                        <div style={{ marginBottom: 20 }}>
                            <Title level={3} style={{ marginBottom: 0, color: 'var(--color-text-main)', textShadow: '0 2px 4px rgba(0,0,0,0.5)' }}>
                                <ClockCircleOutlined style={{ marginRight: 10, color: 'var(--color-text-main)', filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.5))' }} />
                                专注时刻
                            </Title>
                            <Text style={{ textShadow: '0 1px 2px rgba(0,0,0,0.5)', color: 'var(--color-text-secondary)', opacity: 0.9 }}>保持专注，成就更好的自己</Text>
                        </div>
                    )}

                    {!hasStarted && (
                        <div style={{ 
                            padding: isFullScreen ? '10px 20px' : 0,
                            background: isFullScreen ? 'rgba(255,255,255,0.1)' : 'transparent',
                            borderRadius: isFullScreen ? 30 : 0
                        }}>
                            <Radio.Group 
                                value={mode} 
                                onChange={e => setMode(e.target.value)} 
                                buttonStyle="solid" 
                                size="large"
                                className={isFullScreen ? 'dark-mode-radio' : ''}
                            >
                                <Radio.Button value="pomodoro">番茄钟 (25m)</Radio.Button>
                                <Radio.Button value="custom">Custom</Radio.Button>
                                <Radio.Button value="stopwatch">Stopwatch</Radio.Button>
                            </Radio.Group>
                        </div>
                    )}

                    {hasStarted && !isActive && (
                         <div style={{ 
                            padding: isFullScreen ? '10px 20px' : 0,
                            color: isFullScreen ? '#fff' : 'var(--color-primary)',
                            fontSize: isFullScreen ? '2vw' : '1.5rem',
                            fontWeight: 600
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
                            <span>设置时长(分钟): </span>
                            <InputNumber 
                                min={1} 
                                max={180} 
                                value={customMinutes} 
                                onChange={v => setCustomMinutes(v || 25)} 
                                bordered={false}
                                style={{ background: isFullScreen ? 'rgba(255,255,255,0.2)' : 'var(--color-bg-container)', borderRadius: 6, width: 60, color: isFullScreen ? 'white' : 'var(--color-text-main)' }}
                            />
                        </div>
                    )}

                    {!hasStarted && (
                        <div style={{ width: 300, display: 'flex', flexDirection: 'column', gap: 12 }}>
                            <Select
                                style={{ width: '100%' }}
                                placeholder="选择专注内容"
                                value={focusType}
                                onChange={handleFocusTypeChange}
                                size="large"
                                popupMatchSelectWidth={false}
                            >
                                <Option value="task">今日行动</Option>
                                <Option value="custom">Custom</Option>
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
                                color: isFullScreen ? 'rgba(255,255,255,0.9)' : 'var(--color-primary)',
                                opacity: 0.8,
                                textShadow: isFullScreen ? '0 0 15px rgba(0,0,0,0.4)' : '0 2px 4px rgba(0,0,0,0.2)',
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
                                color: isFullScreen ? '#fff' : 'var(--color-primary)',
                                textShadow: isFullScreen ? '0 0 20px rgba(0,0,0,0.5)' : '0 4px 8px rgba(0,0,0,0.2)',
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
                                color: isFullScreen ? '#fff' : 'var(--color-primary)',
                                textShadow: isFullScreen ? '0 0 20px rgba(0,0,0,0.5)' : '0 4px 8px rgba(0,0,0,0.2)',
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
                            color: isFullScreen ? '#fff' : 'var(--color-primary)',
                            fontWeight: 600,
                            marginBottom: 20,
                            textShadow: isFullScreen ? '0 0 10px rgba(0,0,0,0.5)' : 'none'
                        }}>
                            {tag}
                        </div>
                    )}

                    <Space size={32}>
                        <Tooltip title={!hasStarted ? "Start Focus" : (isActive ? "Pause Timer" : "Resume Focus")}>
                            <Button 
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
                                    opacity: (!focusType) ? 0.5 : 1,
                                    cursor: (!focusType) ? 'not-allowed' : 'pointer'
                                }} 
                                onClick={() => {
                                    if (!hasStarted) {
                                        handleStart();
                                    } else if (isActive) {
                                        handlePause();
                                    } else {
                                        // Resume
                                        setIsActive(true);
                                    }
                                }} 
                                disabled={!focusType}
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
                                    icon={<StepForwardOutlined />} 
                                    size="large" 
                                    onClick={handleNextTrack}
                                    style={{ 
                                        width: 80, 
                                        height: 80, 
                                        fontSize: 32,
                                        background: isFullScreen ? 'rgba(255,255,255,0.2)' : 'var(--color-bg-subtle)',
                                        color: isFullScreen ? '#fff' : 'var(--color-text-secondary)',
                                        border: 'none',
                                        cursor: 'pointer'
                                    }}
                                />
                            </Tooltip>
                        </Space>
    
                        {/* Fullscreen button moved to top */}
                    </Space>
                    
                    <FocusQuote visible={hasStarted} color={isFullScreen ? 'rgba(255,255,255,0.7)' : 'var(--color-text-secondary)'} shadow={true} />
                </Card>
          </div>
      </div>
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

      {isProjectTask(selectedTaskForDetail) ? (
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
      ) : (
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
      )}
    </div>
  );
};

export default FocusTimer;

