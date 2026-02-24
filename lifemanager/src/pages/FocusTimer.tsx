import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Button, Space, Radio, InputNumber, Input, message, Modal, Card, Typography, Select, List, Tag, Empty, Row, Col, Tooltip, Slider, Popover, Tabs, Upload, Switch, Progress } from 'antd';
import { 
    PlayCircleFilled, PauseCircleFilled, StopFilled, FullscreenOutlined, FullscreenExitOutlined, 
    PlusCircleOutlined, ClockCircleOutlined, CheckCircleOutlined, InfoCircleOutlined,
    MenuFoldOutlined, MenuUnfoldOutlined, PictureOutlined, SoundOutlined, RetweetOutlined,
    SettingOutlined, FireOutlined, UploadOutlined, SwapOutlined, FieldTimeOutlined, StepForwardOutlined
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { DB_UPDATED_EVENT, getDB, updateDB } from '../services/db';
import type { DBData, FocusLog, Task, TaskStatus, TaskScene, TaskQuadrant, Habit, HabitRecord } from '../types';
import SupplementaryFocusModal from '../components/SupplementaryFocusModal';
import { TASK_SCENES, TASK_QUADRANTS, TASK_STATUSES } from '../utils/constants';

import MarkdownEditor from '../components/MarkdownEditor';

const { Title, Text } = Typography;
const { Option } = Select;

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
            <FullscreenExitOutlined style={{ fontSize: 20, color: '#fff' }} />
        </div>
    );
};

const FocusTimer: React.FC = () => {
  // Mode: 'pomodoro' (25min), 'custom' (countdown), 'stopwatch' (count up)
  const [mode, setMode] = useState<'pomodoro' | 'custom' | 'stopwatch'>('stopwatch');
  const [isActive, setIsActive] = useState(false);
  const [time, setTime] = useState(0); // seconds
  const [initialTime, setInitialTime] = useState(0);
  const [customMinutes, setCustomMinutes] = useState(25);
  
  const [tag, setTag] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState<string | undefined>(undefined);
  const [selectedHabitId, setSelectedHabitId] = useState<string | undefined>(undefined);
  const [focusType, setFocusType] = useState<'task' | 'habit' | 'custom' | undefined>(undefined);
  
  const [isFullScreen, setIsFullScreen] = useState(false);
  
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
  
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bgTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Initialize from LocalStorage
  useEffect(() => {
      const savedCustomBgs = localStorage.getItem('customBackgrounds');
      if (savedCustomBgs) {
          try {
              const parsed = JSON.parse(savedCustomBgs);
              setBackgrounds([...DEFAULT_BACKGROUNDS, ...parsed]);
          } catch (e) { console.error('Failed to load custom backgrounds', e); }
      }

      const savedCustomNoises = localStorage.getItem('customNoises');
      if (savedCustomNoises) {
          try {
              const parsed = JSON.parse(savedCustomNoises);
              setNoises([...DEFAULT_NOISES, ...parsed]);
          } catch (e) { console.error('Failed to load custom noises', e); }
      }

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
          } catch (e) { console.error('Failed to load focus settings', e); }
      } else {
          // Defaults
           if (DEFAULT_BACKGROUNDS.length > 0) setCurrentBg(DEFAULT_BACKGROUNDS[0].id);
           // Default single loop for audio as per requirement, select first one
           if (DEFAULT_NOISES.length > 0) setCurrentNoise(DEFAULT_NOISES[0].id);
      }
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

  const [hasStarted, setHasStarted] = useState(false);
  const [selectedTaskForDetail, setSelectedTaskForDetail] = useState<Task | null>(null);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef<string | null>(null);
  
  // Tasks & Habits Data
  const [tasks, setTasks] = useState<Task[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [habitRecords, setHabitRecords] = useState<HabitRecord[]>([]);
  const [today] = useState(dayjs().format('YYYY-MM-DD'));

  const fetchTasks = async () => {
    const dbData = await getDB();
    if (dbData) {
        setTasks(dbData.tasks || []);
        setHabits(dbData.habits || []);
        setHabitRecords(dbData.habitRecords || []);
    }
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
    if (selectedTaskId && !tasks.some(t => t.id === selectedTaskId && !t.deletedAt)) {
      setSelectedTaskId(undefined);
      if (focusType === 'task') setFocusType(undefined);
    }
  }, [tasks, selectedTaskId, focusType]);

  useEffect(() => {
    if (selectedHabitId && !habits.some(h => h.id === selectedHabitId && !h.archived)) {
      setSelectedHabitId(undefined);
      if (focusType === 'habit') setFocusType(undefined);
    }
  }, [habits, selectedHabitId, focusType]);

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
                   // Handle potential URL encoding differences
                   const isSameSrc = audioRef.current.src.includes(encodeURI(noisePath).replace(/#/g, '%23')) || 
                                   audioRef.current.src === noisePath ||
                                   audioRef.current.src.endsWith(noisePath) ||
                                   decodeURIComponent(audioRef.current.src) === noisePath ||
                                   decodeURIComponent(audioRef.current.src).endsWith(noisePath);
                                   
                   if (!isSameSrc) {
                       audioRef.current.src = noisePath;
                       audioRef.current.play().catch(e => {
                           console.log('Autoplay prevented:', e);
                           setIsPlayingNoise(false);
                       });
                   } else if (audioRef.current.paused) {
                       audioRef.current.play().catch(e => {
                           console.log('Resume prevented:', e);
                           setIsPlayingNoise(false);
                       });
                   }
              }
          } else {
              audioRef.current.pause();
          }
      }
  }, [currentNoise, isPlayingNoise, noises]);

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
  }, [audioRef.current, audioMode, currentNoise, noises]);

  // Background Timer Effect
  useEffect(() => {
      if (bgTimerRef.current) clearInterval(bgTimerRef.current);
      
      if (bgMode === 'random_timer' && bgTimerInterval > 0) {
          bgTimerRef.current = setInterval(() => {
              const randomIndex = Math.floor(Math.random() * backgrounds.length);
              setCurrentBg(backgrounds[randomIndex].id);
          }, bgTimerInterval * 60 * 1000);
      }
      
      return () => {
          if (bgTimerRef.current) clearInterval(bgTimerRef.current);
      };
  }, [bgMode, bgTimerInterval, backgrounds]);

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
      setCurrentNoise(randomNoise.id);
      setIsPlayingNoise(true);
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
      setIsPlayingNoise(true);
  };

  const todayTasks = useMemo(() => {
    return tasks.filter(t => {
      if (t.deletedAt) return false;
      // Same logic as DailySummary
      const targetDate = today;
      
      if (t.dateMode === 'range' && t.startDate && t.endDate) {
          return dayjs(targetDate).isSame(t.startDate, 'day') || 
                 dayjs(targetDate).isSame(t.endDate, 'day') || 
                 (dayjs(targetDate).isAfter(t.startDate) && dayjs(targetDate).isBefore(t.endDate));
      }

      // Fallback for range tasks that might be missing dateMode but have dates
      if (t.startDate && t.endDate && t.startDate !== t.endDate) {
           return dayjs(targetDate).isSame(t.startDate, 'day') || 
                 dayjs(targetDate).isSame(t.endDate, 'day') || 
                 (dayjs(targetDate).isAfter(t.startDate) && dayjs(targetDate).isBefore(t.endDate));
      }
      
      if (t.startDate) {
          return t.startDate === targetDate;
      }
      
      return t.planDate === targetDate;
    });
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

      const newStatus: TaskStatus = latestTask.status === 'completed' ? 'todo' : 'completed';
      const updatedTasks = latestTasks.map(t => t.id === task.id ? { ...t, status: newStatus } : t);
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

  useEffect(() => {
    const pendingTaskId = localStorage.getItem('pendingFocusTaskId');
    if (pendingTaskId && tasks.length > 0) {
        const task = tasks.find(t => t.id === pendingTaskId && !t.deletedAt);
        if (task) {
            handleQuickStart(task);
            localStorage.removeItem('pendingFocusTaskId');
        }
    }
    
    const pendingHabitId = localStorage.getItem('pendingFocusHabitId');
    if (pendingHabitId && habits.length > 0) {
        const habit = habits.find(h => h.id === pendingHabitId);
        if (habit) {
            handleQuickStartHabit(habit);
            localStorage.removeItem('pendingFocusHabitId');
        }
    }
  }, [tasks, habits, isActive, hasStarted]);

  const resetTimer = React.useCallback(() => {
    setIsActive(false);
    setHasStarted(false);
    startTimeRef.current = null;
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

    let duration = 0;
    if (mode === 'stopwatch') {
      duration = Math.round(time / 60);
    } else {
      // For countdown, duration is how much time passed
      duration = Math.round((initialTime - time) / 60);
    }

    if (duration < 1 && !completed) {
        message.info('时间太短，不保存记录');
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

      // Update daily stats (accumulator for persistent statistics)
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
          setTasks(updatedTasks); // Update local state
      }
      if (selectedHabitId) {
          await updateDB('habitRecords', updatedHabitRecords);
          setHabitRecords(updatedHabitRecords);
      }
      
      message.success('专注记录已保存');
    } catch (err) {
      console.error(err);
      message.error('保存失败');
    }
  };

  const handleComplete = () => {
    setIsActive(false);
    if (timerRef.current) clearInterval(timerRef.current);
    message.success('专注完成！休息一下吧。');
    saveRecord(true);
    resetTimer();
  };

  // Use a ref to access the latest handleComplete in setInterval without re-triggering effect
  const handleCompleteRef = useRef(handleComplete);
  useEffect(() => {
    handleCompleteRef.current = handleComplete;
  });
  useEffect(() => {
    if (isActive) {
      timerRef.current = setInterval(() => {
        setTime((prevTime) => {
          if (mode === 'stopwatch') {
            return prevTime + 1;
          } else {
            if (prevTime <= 0) {
              handleCompleteRef.current();
              return 0;
            }
            return prevTime - 1;
          }
        });
      }, 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isActive, mode]);

  const handleStart = () => {
    if (!focusType && !tag && !selectedTaskId && !selectedHabitId) {
        message.warning('请先选择专注内容');
        return;
    }
    if (focusType === 'custom' && !tag) {
        message.warning('请输入专注内容');
        return;
    }
    if (focusType === 'task' && !selectedTaskId) {
        message.warning('请选择一个任务');
        return;
    }
    if (focusType === 'habit' && !selectedHabitId) {
        message.warning('请选择一个习惯');
        return;
    }

    if (!startTimeRef.current) {
        startTimeRef.current = dayjs().format('HH:mm');
        setHasStarted(true);
    }
    setIsActive(true);
  };

  const handlePause = () => {
    setIsActive(false);
  };

  const handleStop = () => {
    Modal.confirm({
      title: '结束专注?',
      content: '确定要结束当前的专注计时吗？这将保存当前的记录。',
      okText: '确定结束',
      cancelText: '继续',
      onOk: () => {
        saveRecord();
        resetTimer();
      }
    });
  };

  const toggleFullScreen = () => {
    if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen();
        setIsFullScreen(true);
    } else {
        if (document.exitFullscreen) {
            document.exitFullscreen();
            setIsFullScreen(false);
        }
    }
  };

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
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

  const handleQuickStart = (task: Task) => {
      setFocusType('task');
      setSelectedTaskId(task.id);
      setSelectedHabitId(undefined);
      setTag(task.title);
      
      // Ensure mode is stopwatch for quick start (or respect user pref, but requirement says default to stopwatch)
      if (mode !== 'stopwatch') {
          setMode('stopwatch');
          setTime(0);
          setInitialTime(0);
      }
      
      if (!isActive && !hasStarted) {
          startTimeRef.current = dayjs().format('HH:mm');
          setHasStarted(true);
          setIsActive(true);
      } else {
          message.info('专注已开始，请先结束当前专注');
      }
  };

  const handleQuickStartHabit = (habit: Habit) => {
      setFocusType('habit');
      setSelectedHabitId(habit.id);
      setSelectedTaskId(undefined);
      setTag(habit.title);
      
      // Ensure mode is stopwatch for quick start
      if (mode !== 'stopwatch') {
          setMode('stopwatch');
          setTime(0);
          setInitialTime(0);
      }
      
      if (!isActive && !hasStarted) {
          startTimeRef.current = dayjs().format('HH:mm');
          setHasStarted(true);
          setIsActive(true);
      } else {
          message.info('专注已开始，请先结束当前专注');
      }
  };

  useEffect(() => {
    const pendingTaskId = localStorage.getItem('pendingFocusTaskId');
    if (pendingTaskId && tasks.length > 0) {
        const task = tasks.find(t => t.id === pendingTaskId);
        if (task) {
            handleQuickStart(task);
            localStorage.removeItem('pendingFocusTaskId');
        }
    }
  }, [tasks, isActive, hasStarted]);

  const handleImportBg = (file: File) => {
      // Use electronAPI to get path if available, or try file.path
      let filePath = '';
      if (window.electronAPI && window.electronAPI.getPathForFile) {
          filePath = window.electronAPI.getPathForFile(file);
      } else {
          // @ts-ignore
          filePath = file.path;
      }

      if (!filePath) {
          // Fallback: try to see if it's in originFileObj (Antd specific)
          // @ts-ignore
          if (file.originFileObj && file.originFileObj.path) {
             // @ts-ignore
             filePath = file.originFileObj.path;
          }
      }

      if (!filePath) {
          message.error('无法获取文件路径，请确保在Electron环境下运行');
          return false;
      }

      // Convert Windows path to URL format (file:///)
      const normalizedPath = filePath.replace(/\\/g, '/');
      // Encode path to handle special characters (like spaces, #)
      const encodedPath = encodeURI(normalizedPath).replace(/#/g, '%23');
      const fileUrl = `file:///${encodedPath}`;

      const newBg: BackgroundItem = {
          id: uuidv4(),
          name: file.name,
          path: fileUrl,
          isCustom: true
      };
      
      const updated = [...backgrounds, newBg];
      setBackgrounds(updated);
      
      const customBgs = updated.filter(b => b.isCustom);
      localStorage.setItem('customBackgrounds', JSON.stringify(customBgs));
      
      return false;
  };

  const handleImportNoise = (file: File) => {
      let filePath = '';
      if (window.electronAPI && window.electronAPI.getPathForFile) {
          filePath = window.electronAPI.getPathForFile(file);
      } else {
          // @ts-ignore
          filePath = file.path;
      }

      if (!filePath) {
          // @ts-ignore
          if (file.originFileObj && file.originFileObj.path) {
             // @ts-ignore
             filePath = file.originFileObj.path;
          }
      }

      if (!filePath) {
          message.error('无法获取文件路径，请确保在Electron环境下运行');
          return false;
      }

      // Convert Windows path to URL format (file:///)
      const normalizedPath = filePath.replace(/\\/g, '/');
      const encodedPath = encodeURI(normalizedPath).replace(/#/g, '%23');
      const fileUrl = `file:///${encodedPath}`;

      const newNoise: NoiseItem = {
          id: uuidv4(),
          name: file.name,
          path: fileUrl,
          isCustom: true
      };
      
      const updated = [...noises, newNoise];
      setNoises(updated);
      
      const customNoises = updated.filter(n => n.isCustom);
      localStorage.setItem('customNoises', JSON.stringify(customNoises));
      
      return false;
  };

  const backgroundPanel = (
      <div style={{ padding: 16, width: 320, color: '#000', background: '#fff' }}>
          <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 600 }}><PictureOutlined /> 背景设置</span>
              <Space>
                  <Upload beforeUpload={handleImportBg} showUploadList={false} accept="image/*">
                      <Button size="small" icon={<UploadOutlined />}>导入</Button>
                  </Upload>
                  <Button size="small" onClick={() => setCurrentBg(null)}>清除</Button>
              </Space>
          </div>
          
          <div style={{ marginBottom: 12 }}>
             <div style={{ marginBottom: 8, fontSize: 12, color: '#666' }}>切换模式</div>
             <Radio.Group value={bgMode} onChange={e => setBgMode(e.target.value as BgMode)} size="small" style={{ width: '100%' }}>
                 <Radio.Button value="static" style={{ width: '50%', textAlign: 'center' }}>固定</Radio.Button>
                 <Radio.Button value="random_timer" style={{ width: '50%', textAlign: 'center' }}>定时随机</Radio.Button>
             </Radio.Group>
          </div>

          {bgMode === 'random_timer' && (
              <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12 }}>切换间隔(分):</span>
                  <InputNumber size="small" min={1} max={60} value={bgTimerInterval} onChange={v => setBgTimerInterval(v || 15)} />
              </div>
          )}

          <div style={{ marginBottom: 12 }}>
             <div style={{ marginBottom: 8, fontSize: 12, color: '#666' }}>面板不透明度 (%)</div>
             <Slider 
                 min={0} 
                 max={100} 
                 value={cardOpacity} 
                 onChange={setCardOpacity} 
             />
          </div>

          <div style={{ maxHeight: 300, overflowY: 'auto' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                  {backgrounds.map(bg => (
                      <Tooltip key={bg.id} title={bg.name}>
                          <div 
                              onClick={() => setCurrentBg(bg.id)}
                              style={{ 
                                  height: 48, 
                                  borderRadius: 4, 
                                  background: `url("${bg.path}") center/cover`,
                                  cursor: 'pointer',
                                  border: currentBg === bg.id ? '2px solid #1890ff' : '1px solid #ddd',
                                  opacity: currentBg === bg.id ? 1 : 0.7,
                                  position: 'relative'
                              }}
                          >
                              {currentBg === bg.id && (
                                  <div style={{ position: 'absolute', inset: 0, background: 'rgba(24,144,255,0.2)' }} />
                              )}
                          </div>
                      </Tooltip>
                  ))}
              </div>
          </div>
      </div>
  );

  const audioPanel = (
      <div style={{ padding: 16, width: 320, color: '#000', background: '#fff' }}>
          <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 600 }}><SoundOutlined /> 背景音设置</span>
              <Space>
                  <Upload beforeUpload={handleImportNoise} showUploadList={false} accept="audio/*">
                      <Button size="small" icon={<UploadOutlined />}>导入</Button>
                  </Upload>
                  <Switch 
                      checked={isPlayingNoise} 
                      onChange={setIsPlayingNoise} 
                      checkedChildren="开" 
                      unCheckedChildren="关" 
                  />
              </Space>
          </div>

          <div style={{ marginBottom: 12 }}>
             <div style={{ marginBottom: 8, fontSize: 12, color: '#666' }}>播放模式</div>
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
                        <Space>1 单曲</Space>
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
              />
          </div>

          <List
              size="small"
              dataSource={noises}
              style={{ maxHeight: 200, overflowY: 'auto', border: '1px solid #f0f0f0', borderRadius: 4 }}
              renderItem={item => (
                  <List.Item 
                      onClick={() => {
                          setCurrentNoise(item.id);
                          setIsPlayingNoise(true);
                      }}
                      style={{ 
                          cursor: 'pointer',
                          background: currentNoise === item.id ? '#e6f7ff' : 'transparent',
                          color: currentNoise === item.id ? '#1890ff' : 'inherit'
                      }}
                  >
                      <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
                           <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                               {item.name}
                           </span>
                           {currentNoise === item.id && isPlayingNoise && <SoundOutlined />}
                      </div>
                  </List.Item>
              )}
          />
      </div>
  );

  return (
    <div style={{
        height: isFullScreen ? '100vh' : '100%',
        width: isFullScreen ? '100vw' : '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundImage: currentBg ? `url("${backgrounds.find(b => b.id === currentBg)?.path}")` : 'none',
        backgroundColor: isFullScreen ? '#000' : 'transparent',
        backgroundRepeat: 'no-repeat',
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        color: isFullScreen || currentBg ? '#fff' : 'inherit',
        transition: 'all 0.3s',
        position: isFullScreen ? 'fixed' : 'relative',
        top: isFullScreen ? 0 : 'auto',
        left: isFullScreen ? 0 : 'auto',
        zIndex: isFullScreen ? 50 : 1,
        borderRadius: isFullScreen ? 0 : 16,
        overflow: 'hidden',
    }}>
      <audio ref={audioRef} loop />
      
      {/* Background Overlay for readability if image is set */}
      {currentBg && (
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
                    title="今日目标"
                    extra={
                        <Button type="text" icon={<MenuFoldOutlined />} onClick={toggleSidebar} />
                    }
                    style={{ height: '100%', display: 'flex', flexDirection: 'column', borderRadius: 16, border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.05)', background: `rgba(255, 255, 255, ${cardOpacity / 100})` }}
                    styles={{ body: { flex: 1, overflowY: 'auto', padding: '0 12px 12px 12px', display: 'flex', flexDirection: 'column' } }}
                  >
                      <Tabs 
                        activeKey={sidebarTab} 
                        onChange={setSidebarTab}
                        items={[
                            {
                                key: 'tasks',
                                label: <span><CheckCircleOutlined /> 今日任务</span>,
                                children: (
                    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                        {todayTasks.length > 0 ? (
                            <List
                                style={{ flex: 1, overflowY: 'auto' }}
                                dataSource={todayTasks}
                                renderItem={item => (
                                    <List.Item 
                                        style={{ 
                                            background: item.status === 'completed' ? '#f0fdf4' : '#f9fafb', 
                                            borderRadius: 12, 
                                            marginBottom: 8, 
                                            padding: '12px 16px',
                                            border: item.status === 'completed' ? '1px solid #bbf7d0' : '1px solid #f0f0f0',
                                            cursor: 'pointer',
                                            transition: 'all 0.2s',
                                            opacity: item.status === 'completed' ? 0.8 : 1
                                        }}
                                        actions={[
                                            <Tooltip title={item.status === 'completed' ? "标记为未完成" : "标记为完成"}>
                                                <Button 
                                                    type="text" 
                                                    shape="circle"
                                                    icon={<CheckCircleOutlined style={{ color: item.status === 'completed' ? '#10b981' : '#d1d5db', fontSize: 20 }} />} 
                                                    onClick={(e) => handleTaskComplete(item, e)}
                                                />
                                            </Tooltip>,
                                            <Tooltip title="直接开始">
                                                <Button 
                                                    type="text" 
                                                    shape="circle"
                                                    icon={<PlayCircleFilled style={{ color: '#6366f1', fontSize: 20 }} />} 
                                                    onClick={() => handleQuickStart(item)}
                                                />
                                            </Tooltip>
                                        ]}
                                    >
                                        <List.Item.Meta
                                            title={
                                                <span 
                                                    style={{ 
                                                        fontWeight: 500, 
                                                        cursor: 'pointer', 
                                                        color: item.status === 'completed' ? '#9ca3af' : '#1890ff',
                                                        textDecoration: item.status === 'completed' ? 'line-through' : 'none'
                                                    }}
                                                    onClick={() => setSelectedTaskForDetail(item)}
                                                >
                                                    {item.title}
                                                </span>
                                            }
                                            description={
                                                <Space size={4} style={{ fontSize: 12 }}>
                                                    {item.startTime && <Tag style={{ margin: 0 }}>{item.startTime}-{item.endTime}</Tag>}
                                                    {item.timeSpent > 0 && <Tag color="blue" style={{ margin: 0 }}>已投入 {Math.round(item.timeSpent)} min</Tag>}
                                                </Space>
                                            }
                                        />
                                    </List.Item>
                                )}
                            />
                        ) : (
                            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                <Empty description="今日暂无计划任务" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                            </div>
                        )}
                        
                        <div style={{ marginTop: 12 }}>
                            <Button 
                                type="dashed"
                                icon={<PlusCircleOutlined />} 
                                onClick={() => setIsManualModalVisible(true)}
                                block
                            >
                                补录今日专注记录
                            </Button>
                        </div>
                    </div>
                                )
                            },
                            {
                                key: 'habits',
                                label: <span><FireOutlined /> 习惯打卡</span>,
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
                                                                background: isCompleted ? '#f0fdf4' : '#f9fafb',
                                                                borderRadius: 12,
                                                                border: isCompleted ? '1px solid #bbf7d0' : '1px solid #f0f0f0',
                                                                borderLeft: `4px solid ${item.color || '#1677ff'}`,
                                                                opacity: isCompleted ? 0.9 : 1
                                                            }}
                                                        >
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                                                                <span
                                                                    style={{
                                                                        fontWeight: 500,
                                                                        textDecoration: isCompleted ? 'line-through' : 'none',
                                                                        color: isCompleted ? '#6b7280' : 'inherit',
                                                                        flex: 1,
                                                                        cursor: item.type === 'boolean' ? 'pointer' : 'default'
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
                                                                        <Tooltip title="增加一次">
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
                                                                        <Tooltip title="开始专注">
                                                                            <Button
                                                                                type="text"
                                                                                size="small"
                                                                                shape="circle"
                                                                                icon={<PlayCircleFilled style={{ color: '#1890ff' }} />}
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
                                                <Empty description="今日暂无习惯" image={Empty.PRESENTED_IMAGE_SIMPLE} />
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
                style={{ 
                    width: isFullScreen ? '100%' : '100%', 
                    maxWidth: isFullScreen ? 'none' : 600,
                    background: isFullScreen ? 'transparent' : `rgba(255, 255, 255, ${cardOpacity / 100})`,
                    boxShadow: isFullScreen ? 'none' : '0 10px 40px rgba(0,0,0,0.05)',
                    borderRadius: 24,
                    textAlign: 'center',
                    height: isFullScreen ? '100%' : 'auto',
                    maxHeight: isFullScreen ? 'none' : '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    overflowY: isFullScreen ? 'visible' : 'hidden' // Hide scrollbar in non-fullscreen too
                }}
                styles={{ body: { padding: isFullScreen ? 0 : 40, overflow: 'visible' } }}
            >
                <Space orientation="vertical" align="center" size="large" style={{ width: '100%', position: 'relative' }}>
                    {/* Replaced old button with new component */}
                    <ExitFullscreenIcon isFullscreen={isFullScreen} onClick={toggleFullScreen} />
                    
                    {!isFullScreen && (
                         <div style={{ position: 'absolute', top: 0, right: 0, zIndex: 20 }}>
                            <Button
                                type="text"
                                icon={<FullscreenOutlined />}
                                onClick={toggleFullScreen}
                                style={{ 
                                    color: '#6b7280',
                                    borderRadius: 20,
                                }}
                            >
                            </Button>
                        </div>
                    )}

                    {!isFullScreen && (
                         <div style={{ position: 'absolute', top: 0, left: 0, zIndex: 20, display: 'flex', gap: 8 }}>
                             {/* Sidebar Toggle Button (Only when collapsed) */}
                             {isSidebarCollapsed && (
                                <Tooltip title="展开今日目标">
                                    <Button 
                                        type="text" 
                                        icon={<MenuUnfoldOutlined />} 
                                        onClick={toggleSidebar} 
                                        style={{ color: '#6b7280' }}
                                    />
                                </Tooltip>
                             )}
                             
                             {/* Settings Button */}
                              <Popover content={backgroundPanel} trigger="click" placement="bottomLeft">
                                  <Button 
                                      type="text" 
                                      icon={<PictureOutlined />} 
                                      style={{ color: '#6b7280' }}
                                  />
                              </Popover>
                              <Popover content={audioPanel} trigger="click" placement="bottomLeft">
                                  <Button 
                                      type="text" 
                                      icon={<SoundOutlined />} 
                                      style={{ color: '#6b7280' }}
                                  />
                              </Popover>
                        </div>
                    )}
                    
                    {/* Fullscreen Settings Button (Top Left) */}
                    {isFullScreen && (
                         <div style={{ position: 'fixed', top: 16, left: 16, zIndex: 9999, display: 'flex', gap: 8 }}>
                              <Popover content={backgroundPanel} trigger="click" placement="bottomLeft">
                                  <Button 
                                      shape="circle" 
                                      icon={<PictureOutlined />} 
                                      style={{ 
                                          background: 'rgba(0,0,0,0.3)', 
                                          border: 'none', 
                                          color: '#fff' 
                                      }} 
                                  />
                              </Popover>
                              <Popover content={audioPanel} trigger="click" placement="bottomLeft">
                                  <Button 
                                      shape="circle" 
                                      icon={<SoundOutlined />} 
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
                            <Title level={3} style={{ marginBottom: 0 }}>
                                <ClockCircleOutlined style={{ marginRight: 10, color: '#6366f1' }} />
                                专注时刻
                            </Title>
                            <Text type="secondary">保持专注，成就更好的自己</Text>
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
                                <Radio.Button value="custom">自定义</Radio.Button>
                                <Radio.Button value="stopwatch">正计时</Radio.Button>
                            </Radio.Group>
                        </div>
                    )}

                    {hasStarted && !isActive && (
                         <div style={{ 
                            padding: isFullScreen ? '10px 20px' : 0,
                            color: isFullScreen ? '#fff' : '#4f46e5',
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
                            background: isFullScreen ? 'rgba(255,255,255,0.1)' : '#f9fafb', 
                            padding: '10px 20px', 
                            borderRadius: 12,
                            color: isFullScreen ? '#fff' : 'inherit'
                        }}>
                            <span>设置时长(分): </span>
                            <InputNumber 
                                min={1} 
                                max={180} 
                                value={customMinutes} 
                                onChange={v => setCustomMinutes(v || 25)} 
                                bordered={false}
                                style={{ background: isFullScreen ? 'rgba(255,255,255,0.2)' : 'white', borderRadius: 6, width: 60, color: isFullScreen ? 'white' : 'inherit' }}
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
                        fontSize: isFullScreen ? '20vw' : '7rem',
                        fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
                        fontWeight: 700,
                        lineHeight: 1,
                        color: isFullScreen ? '#fff' : '#4f46e5',
                        margin: '20px 0',
                        textShadow: isFullScreen ? '0 0 20px rgba(0,0,0,0.5)' : 'none',
                        fontVariantNumeric: 'tabular-nums'
                    }}>
                        {formatTime(time)}
                    </div>

                    {/* Show focused task name when timer is running */}
                    {isActive && tag && (
                        <div style={{ 
                            fontSize: isFullScreen ? '3vw' : '1.5rem', 
                            color: isFullScreen ? '#fff' : '#4f46e5',
                            fontWeight: 600,
                            marginBottom: 20,
                            textShadow: isFullScreen ? '0 0 10px rgba(0,0,0,0.5)' : 'none'
                        }}>
                            {tag}
                        </div>
                    )}

                    <Space size={32}>
                        <Button 
                            type="primary" 
                            shape="circle" 
                            icon={!hasStarted || !isActive ? <PlayCircleFilled /> : <PauseCircleFilled />} 
                            size="large" 
                            style={{ 
                                width: 80, 
                                height: 80, 
                                fontSize: 32, 
                                boxShadow: (!hasStarted || isActive) ? '0 10px 20px rgba(79, 70, 229, 0.3)' : 'none',
                                background: (!hasStarted || isActive) ? 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)' : '#f3f4f6',
                                color: (!hasStarted || isActive) ? '#fff' : '#4b5563',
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

                        <Button 
                            danger 
                            shape="circle" 
                            icon={<StopFilled />} 
                            size="large" 
                            style={{ 
                                width: 80, 
                                    height: 80, 
                                    fontSize: 32,
                                    background: hasStarted ? '#fee2e2' : '#f3f4f6',
                                    color: hasStarted ? '#ef4444' : '#d1d5db',
                                    border: 'none',
                                    cursor: hasStarted ? 'pointer' : 'not-allowed',
                                    opacity: hasStarted ? 1 : 0.5
                                }} 
                                onClick={handleStop} 
                                disabled={!hasStarted} 
                            />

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
                                        background: isFullScreen ? 'rgba(255,255,255,0.2)' : '#f3f4f6',
                                        color: isFullScreen ? '#fff' : '#4b5563',
                                        border: 'none',
                                        cursor: 'pointer'
                                    }}
                                />
                            </Tooltip>
                        </Space>
    
                        {/* Fullscreen button moved to top */}
                    </Space>
                </Card>
          </div>
      </div>
      <Modal
        title="任务详情"
        open={!!selectedTaskForDetail}
        onCancel={() => setSelectedTaskForDetail(null)}
        footer={[
            <Button key="close" onClick={() => setSelectedTaskForDetail(null)}>关闭</Button>
        ]}
      >
        {selectedTaskForDetail && (
            <div>
                <Title level={4}>{selectedTaskForDetail.title}</Title>
                <div style={{ marginBottom: 16 }}>
                    <Tag color={TASK_STATUSES[selectedTaskForDetail.status || 'todo'].color}>
                        {TASK_STATUSES[selectedTaskForDetail.status || 'todo'].emoji} {TASK_STATUSES[selectedTaskForDetail.status || 'todo'].label}
                    </Tag>
                    {selectedTaskForDetail.scene && (
                        <Tag color={TASK_SCENES[selectedTaskForDetail.scene]?.color}>
                            {TASK_SCENES[selectedTaskForDetail.scene]?.emoji} {TASK_SCENES[selectedTaskForDetail.scene]?.label}
                        </Tag>
                    )}
                    {selectedTaskForDetail.quadrant && (
                        <Tag color={TASK_QUADRANTS[selectedTaskForDetail.quadrant]?.color}>
                            {TASK_QUADRANTS[selectedTaskForDetail.quadrant]?.emoji} {TASK_QUADRANTS[selectedTaskForDetail.quadrant]?.label}
                        </Tag>
                    )}
                    {selectedTaskForDetail.startTime && (
                        <Tag color="blue">{selectedTaskForDetail.startTime} - {selectedTaskForDetail.endTime}</Tag>
                    )}
                </div>
                
                <div style={{ marginBottom: 16 }}>
                    <Text type="secondary">计划日期: {selectedTaskForDetail.planDate || '未设置'}</Text>
                    <br />
                    <Text type="secondary">已投入时间: {selectedTaskForDetail.timeSpent || 0} 分钟</Text>
                </div>

                {selectedTaskForDetail.description && (
                    <Card size="small" title="任务描述">
                        <MarkdownEditor
                            value={selectedTaskForDetail.description}
                            onChange={() => {}}
                            preview="preview"
                            height={200}
                        />
                    </Card>
                )}
            </div>
        )}
      </Modal>
    </div>
  );
};

export default FocusTimer;
