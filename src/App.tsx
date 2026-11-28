// src/App.tsx
import React, { Suspense, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Layout,
  Avatar,
  Space,
  App as AntdApp,
  Drawer,
  FloatButton,
  Button,
} from 'antd';
import {
  RobotOutlined,
  SettingOutlined,
  CloseOutlined,
  EllipsisOutlined,
} from '@ant-design/icons';
import { ThemeProvider } from './context/ThemeProvider';
import './index.css';
import { homeV1Assets } from './assets/home-v1/homeV1AssetManifest';
import PageLoadingState from './components/PageLoadingState';
import SidebarMenuStatic from './components/SidebarMenuStatic';
import DailySummary from './pages/DailySummary';
import { DB_UPDATED_EVENT } from './services/dbEvents';
import { registerGlobalToastHandler } from './services/globalToast';
import { subscribeFocusCompletionReminder } from './services/focusCompletionReminder';
import { readSettingsSnapshot } from './services/settingsSnapshot';
import {
  isWeeklyReflectionDue,
  markWeeklyReflectionPrompted,
} from './services/weeklyReflectionSchedule';
import { WEEKLY_REFLECTION_COMMAND_TEXT } from './services/reflectionWindow';
import { markStartupTrace } from './services/startupTrace';
import { scheduleStartupPreload } from './startup/startupPreload';
import type { AppSettings } from './types';
import type {
  AIAssistantDailySummarySourceState,
  AIAssistantHealthRecordSourceState,
  AIAssistantDietRecordSourceState,
  AIAssistantEntryContext,
  AIAssistantLaunchRequest,
  AIAssistantSurfaceMode,
  AIAssistantTaskManagerSourceState,
  AIAssistantCalendarSourceState,
} from './types/ai';
import { DEFAULT_AVATAR } from './constants/assets';
import sharedGreenhouseBackgroundUrl from './assets/daily-summary-garden/garden-ground.png';
import {
  buildAIAssistantLaunchRequest,
  getAIAssistantEntrySourceUi,
} from './shared/ai/entrySourceUi';
import {
  buildCalendarAIContextSummary,
  buildHealthRecordAIContextSummary,
} from './shared/ai/entryContextSummary';
import { resolveAppAssetUrl } from './utils/urlUtils';
import { formatIsoDateLocal } from './utils/dateFormatting';
import type { SidebarDragResult } from './components/sidebarMenuTypes';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { greenhouseModalCompatClassNames } from './components/greenhouse-modal';

const loadTaskManagerPage = () => import('./pages/TaskManager');
const loadFocusTimerPage = () => import('./pages/FocusTimer');
const loadStatisticsPage = () => import('./pages/Statistics');
const loadCalendarPage = () => import('./pages/Calendar');
const loadNotesPage = () => import('./pages/Notes');
const loadProjectCompanionPage = () => import('./pages/ProjectCompanion');

const TaskManager = React.lazy(loadTaskManagerPage);
const FocusTimer = React.lazy(loadFocusTimerPage);
const Statistics = React.lazy(loadStatisticsPage);
const CalendarPage = React.lazy(loadCalendarPage);
const DietRecordPage = React.lazy(() => import('./pages/DietRecord'));
const NotesPage = React.lazy(loadNotesPage);
const ProjectCompanion = React.lazy(loadProjectCompanionPage);
const AIAssistantPage = React.lazy(() => import('./pages/AIAssistant'));
const UserOptionsModal = React.lazy(() => import('./components/UserOptionsModal'));
const SplashScreen = React.lazy(() => import('./components/SplashScreen'));
const UpdateNotification = React.lazy(() => import('./components/UpdateNotification'));
const SidebarMenuDnd = React.lazy(() => import('./components/SidebarMenuDnd'));

const { Header, Content, Sider } = Layout;

type MenuItem = {
  key: string;
  icon?: React.ReactNode;
  label: React.ReactNode;
  component: React.ReactNode;
};

const initialItems: MenuItem[] = [
  {
    key: '1',
    icon: <img className="sidebar-item__glyph" src={homeV1Assets.navBook} alt="" />,
    label: '每日总结',
    component: <DailySummary />,
  },
  {
    key: '7',
    icon: <img className="sidebar-item__glyph" src={homeV1Assets.navCalendarWeek} alt="" />,
    label: '周历面板',
    component: <CalendarPage />,
  },
  {
    key: '9',
    icon: <img className="sidebar-item__glyph" src={homeV1Assets.navNotebook} alt="" />,
    label: '笔记文档',
    component: <NotesPage />,
  },
  {
    key: '10',
    icon: <img className="sidebar-item__glyph" src={homeV1Assets.navNotebook} alt="" />,
    label: '日记库',
    component: <NotesPage libraryMode="journals" />,
  },
  {
    key: '11',
    icon: <img className="sidebar-item__glyph" src={homeV1Assets.navSparkle} alt="" />,
    label: 'AI 助手',
    component: null,
  },
  {
    key: '8',
    icon: <img className="sidebar-item__glyph" src={homeV1Assets.navForkKnife} alt="" />,
    label: '健康记录',
    component: <DietRecordPage />,
  },
  {
    key: '2',
    icon: <img className="sidebar-item__glyph" src={homeV1Assets.navSuccess} alt="" />,
    label: '任务管理',
    component: <TaskManager />,
  },
  {
    key: '12',
    icon: <img className="sidebar-item__glyph" src={homeV1Assets.navFire} alt="" />,
    label: '项目陪跑',
    component: <ProjectCompanion />,
  },
  {
    key: '3',
    icon: <img className="sidebar-item__glyph" src={homeV1Assets.navClock} alt="" />,
    label: '专注时钟',
    component: <FocusTimer />,
  },
  {
    key: '4',
    icon: <img className="sidebar-item__glyph" src={homeV1Assets.navWeekly} alt="" />,
    label: '数据统计',
    component: <Statistics />,
  },
];

const sidebarItems: MenuItem[] = initialItems
  .filter((item) => item.key !== '10')
  .map((item) => (item.key === '9' ? { ...item, label: '笔记/日记' } : item));

const isVisibleSidebarKey = (key: string) => sidebarItems.some((item) => item.key === key);

const pageLoadingFallback = <PageLoadingState size={48} />;
const scenicPageLoadingFallback = <PageLoadingState size={48} />;
const sharedGreenhousePageLoadingFallback = null;

const AI_DRAWER_WIDTH = 560;
const FIGMA_GREENHOUSE_VISUAL_DATE = '2026-05-10';
const DEFAULT_TASK_MANAGER_AI_SOURCE_STATE: AIAssistantTaskManagerSourceState = {
  activeView: 'table',
  activeDate: '',
};
const SCENIC_PAGE_KEYS = new Set(['1', '2', '3', '4', '7', '8', '9', '10', '11', '12']);
const SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS = new Set<string>();
const PAGE_KEYS_WITH_CONTEXTUAL_AI_ENTRY = new Set(['7', '8']);
const SHARED_GREENHOUSE_PAGE_EXIT_MS = 900;
const SHARED_GREENHOUSE_PAGE_ENTER_MS = 1800;

const preloadSharedGreenhousePages = () => {
  const pageLoaders = [
    loadTaskManagerPage,
    loadFocusTimerPage,
    loadStatisticsPage,
    loadCalendarPage,
    loadNotesPage,
  ];

  pageLoaders.forEach((loadPage, index) => {
    scheduleStartupPreload(loadPage, {
      priority: 'background',
      delayMs: index * 120,
      concurrency: 2,
    });
  });
};

type SharedGreenhouseTransitionPhase = 'idle' | 'exiting' | 'entering';

// 包3 G9：本地时区日期（原 UTC 切片在东八区午夜 0–8 点会错日）。
const formatCurrentDate = (): string => formatIsoDateLocal(new Date());

const readVisualPreviewPage = (): string | null => {
  if (!import.meta.env.DEV || typeof window === 'undefined') {
    return null;
  }

  return new URLSearchParams(window.location.search).get('lmVisualPage');
};

const readVisualPreviewKind = (): string | null => {
  if (!import.meta.env.DEV || typeof window === 'undefined') {
    return null;
  }

  return new URLSearchParams(window.location.search).get('lmVisualPreview');
};

const readStartupSnapshotSplashPreference = (): boolean => {
  try {
    const snapshot = window.electronAPI?.getStartupSnapshot?.() ?? null;
    return snapshot?.showSplashScreen !== false;
  } catch {
    return true;
  }
};

const DailySummaryExportVisualPreview: React.FC = () => {
  const [previewNode, setPreviewNode] = useState<React.ReactNode>(null);

  useEffect(() => {
    let cancelled = false;

    const loadPreview = async () => {
      const [{ default: DailySummaryExport }, fixtures] = await Promise.all([
        import('./components/DailySummaryExport'),
        import('./test/figmaGreenhouseFixtures'),
      ]);
      const params = new URLSearchParams(window.location.search);
      const longParam = params.get('long');
      const fixtureMode = longParam === '2' ? 'ultra' : longParam === '1';
      const props = fixtures.buildFigmaGreenhouseExportProps(fixtureMode);

      if (!cancelled) {
        setPreviewNode(<DailySummaryExport {...props} />);
      }
    };

    void loadPreview();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div
      data-testid="daily-summary-export-preview"
      style={{ minHeight: '100vh', background: '#fff', padding: 0, overflow: 'visible' }}
    >
      {previewNode || <PageLoadingState size={48} />}
    </div>
  );
};

const resolveInitialPageKey = (visualPage: string | null): string => {
  if (visualPage === 'calendar') {
    return '7';
  }

  if (visualPage === 'focus') {
    return '3';
  }

  if (visualPage === 'task-manager') {
    return '2';
  }

  if (visualPage === 'statistics') {
    return '4';
  }

  if (visualPage === 'notes' || visualPage === 'journals') {
    return '9';
  }

  if (visualPage === 'health-sleep' || visualPage === 'health-diet') {
    return '8';
  }

  if (visualPage === 'project-companion-progress') {
    return '12';
  }

  if (visualPage === 'project-companion-habits' || visualPage === 'project-companion-countdowns') {
    return '12';
  }

  return '1';
};

const resolveInitialProjectCompanionSection = (
  visualPage: string | null,
): 'progress' | 'habits' | 'countdowns' => {
  if (visualPage === 'project-companion-habits') return 'habits';
  if (visualPage === 'project-companion-countdowns') return 'countdowns';
  return 'progress';
};

const resolveInitialHealthRecordRestoreState = (
  visualPage: string | null,
): AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null => {
  if (visualPage === 'health-sleep') {
    return {
      selectedDate: FIGMA_GREENHOUSE_VISUAL_DATE,
      activeSection: 'sleep',
    };
  }

  if (visualPage === 'health-diet') {
    return {
      selectedDate: FIGMA_GREENHOUSE_VISUAL_DATE,
      activeSection: 'diet',
    };
  }

  return null;
};

const resolveInitialNotesEntryMode = (
  visualPage: string | null,
): 'notes' | 'journals' | undefined => {
  if (visualPage === 'notes') {
    return 'notes';
  }

  if (visualPage === 'journals') {
    return 'journals';
  }

  return undefined;
};

const resolveHealthRecordActiveSection = (
  restoreState: AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null,
): 'sleep' | 'diet' => (
  restoreState && 'activeSection' in restoreState
    ? restoreState.activeSection
    : 'sleep'
);

const AppInner: React.FC = () => {
  const visualPage = readVisualPreviewPage();
  const visualPreview = readVisualPreviewKind();
  // Splash Screen State
  const [showSplash, setShowSplash] = useState(() => {
      if (visualPage || visualPreview) {
        return false;
      }
      // Show only once per session and honour the startup snapshot preference.
      return readStartupSnapshotSplashPreference()
        && !sessionStorage.getItem('splashShown');
  });

  const [currentKey, setCurrentKey] = useState(() => resolveInitialPageKey(visualPage));
  const [renderedKey, setRenderedKey] = useState(() => resolveInitialPageKey(visualPage));
  const [sharedGreenhouseTransitionPhase, setSharedGreenhouseTransitionPhase] = useState<SharedGreenhouseTransitionPhase>('idle');
  const [aiAssistantEntry, setAiAssistantEntry] = useState<AIAssistantEntryContext | null>(null);
  const [aiSurfaceMode, setAiSurfaceMode] = useState<AIAssistantSurfaceMode>('drawer');
  const [isAIDrawerOpen, setIsAIDrawerOpen] = useState(false);
  const [dailySummaryRestoreState, setDailySummaryRestoreState] = useState<AIAssistantDailySummarySourceState | null>(null);
  const [taskManagerRestoreState, setTaskManagerRestoreState] = useState<AIAssistantTaskManagerSourceState | null>(null);
  const [calendarRestoreState, setCalendarRestoreState] = useState<AIAssistantCalendarSourceState | null>(() => (
    visualPage === 'calendar'
      ? { viewedDate: FIGMA_GREENHOUSE_VISUAL_DATE }
      : null
  ));
  const [healthRecordRestoreState, setHealthRecordRestoreState] = useState<
    AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null
  >(() => resolveInitialHealthRecordRestoreState(visualPage));
  const [healthRecordAIContextState, setHealthRecordAIContextState] = useState<
    AIAssistantHealthRecordSourceState | null
  >(null);
  const [notesEntryMode, setNotesEntryMode] = useState<'notes' | 'journals' | undefined>(() => (
    resolveInitialNotesEntryMode(visualPage)
  ));
  const [menuItems, setMenuItems] = useState<MenuItem[]>(() => {
    const savedOrder = localStorage.getItem('sidebarOrder');
    if (savedOrder) {
      const orderKeys = JSON.parse(savedOrder) as string[];
      const orderedItems = orderKeys.map(k => sidebarItems.find(i => i.key === k)).filter(Boolean) as MenuItem[];
      // Add any new items that weren't in saved order
      const newItems = sidebarItems.filter(i => !orderKeys.includes(i.key));
      return [...orderedItems, ...newItems];
    }
    return sidebarItems;
  });

  const [isFocusFullscreen, setIsFocusFullscreen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    const saved = localStorage.getItem('sidebarCollapsed');
    return saved === null ? true : saved === 'true'; // Default to true (collapsed)
  });

  const [isFocusActive, setIsFocusActive] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [isUserOptionsVisible, setIsUserOptionsVisible] = useState(false);
  const [userOptionsInitialTab, setUserOptionsInitialTab] = useState('profile');
  const [userSettings, setUserSettings] = useState<AppSettings | null>(null);
  const [sidebarMenuInteractive, setSidebarMenuInteractive] = useState(false);

  const { message: messageApi } = AntdApp.useApp();

  const buttonSfxEnabledRef = useRef(true);
  const sfxVolumeRef = useRef(0.5);
  const renderedKeyRef = useRef(renderedKey);
  const sharedGreenhouseTransitionTimersRef = useRef<number[]>([]);

  useEffect(() => {
    markStartupTrace('lm:renderer:react-commit');
  }, []);

  useEffect(() => {
    return registerGlobalToastHandler((payload) => {
      void messageApi.open({
        type: payload.type ?? 'info',
        content: payload.content,
        duration: payload.duration,
        key: payload.key,
      });
    });
  }, [messageApi]);

  useEffect(() => subscribeFocusCompletionReminder(), []);

  useEffect(() => {
    preloadSharedGreenhousePages();
  }, []);

  useEffect(() => {
    const clearSharedGreenhouseTransitionTimers = () => {
      sharedGreenhouseTransitionTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      sharedGreenhouseTransitionTimersRef.current = [];
    };

    clearSharedGreenhouseTransitionTimers();

    const activeRenderedKey = renderedKeyRef.current;
    if (currentKey === activeRenderedKey) {
      setSharedGreenhouseTransitionPhase('idle');
      return undefined;
    }

    const nextUsesSharedGreenhouse = SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS.has(currentKey);
    const currentRenderedUsesSharedGreenhouse = SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS.has(activeRenderedKey);

    if (isFocusFullscreen || !nextUsesSharedGreenhouse || !currentRenderedUsesSharedGreenhouse) {
      renderedKeyRef.current = currentKey;
      setRenderedKey(currentKey);
      setSharedGreenhouseTransitionPhase('idle');
      return undefined;
    }

    setSharedGreenhouseTransitionPhase('exiting');

    const exitTimer = window.setTimeout(() => {
      renderedKeyRef.current = currentKey;
      setRenderedKey(currentKey);
      setSharedGreenhouseTransitionPhase('entering');

      const enterTimer = window.setTimeout(() => {
        setSharedGreenhouseTransitionPhase('idle');
        sharedGreenhouseTransitionTimersRef.current = [];
      }, SHARED_GREENHOUSE_PAGE_ENTER_MS);

      sharedGreenhouseTransitionTimersRef.current = [enterTimer];
    }, SHARED_GREENHOUSE_PAGE_EXIT_MS);

    sharedGreenhouseTransitionTimersRef.current = [exitTimer];

    return undefined;
  }, [currentKey, isFocusFullscreen]);

  useEffect(() => () => {
    sharedGreenhouseTransitionTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    sharedGreenhouseTransitionTimersRef.current = [];
  }, []);

  useEffect(() => {
    // Initial fetch of settings
    const fetchSettings = async () => {
        const settings = await readSettingsSnapshot();
        setUserSettings(settings);
        // Check splash setting - if disabled, force close immediately
        if (settings.interface?.showSplashScreen === false) {
            setShowSplash(false);
        }
    };
    fetchSettings();

    // Listen for DB updates
    const handleDbUpdate = (e: Event) => {
        const detail = (e as CustomEvent).detail;
        if (detail.key === 'settings') {
            setUserSettings(detail.value);
        }
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
  }, []);

  useEffect(() => {
    buttonSfxEnabledRef.current = userSettings?.interface?.buttonSfxEnabled ?? true;
    const vol = userSettings?.focus?.sounds?.volume ?? 50;
    sfxVolumeRef.current = Math.max(0, Math.min(1, vol / 100));
  }, [userSettings]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSidebarMenuInteractive(true);
    }, 0);

    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (!buttonSfxEnabledRef.current) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const btn = target.closest('.ant-btn') as HTMLButtonElement | null;
      if (!btn) return;
      if (btn.classList.contains('ant-btn-disabled')) return;
      if (btn.getAttribute('aria-disabled') === 'true') return;
      if ('disabled' in btn && (btn as HTMLButtonElement).disabled) return;

      const text = (btn.textContent || '').trim();
      const hasIcon = (name: string) => !!btn.querySelector(`.anticon-${name}`);
      const isDanger = btn.classList.contains('ant-btn-dangerous');

      let key: string = 'tick';
      if (isDanger || hasIcon('delete') || text.includes('删除') || text.includes('清除')) key = 'delete';
      else if (hasIcon('close') || hasIcon('close-circle') || text === '取消' || text.includes('关闭')) key = 'gong';
      else if (hasIcon('plus') || text.includes('新建') || text.includes('新增') || text.includes('添加') || text.includes('创建')) key = 'bell';
      else if (hasIcon('download') || text.includes('导出')) key = 'nature';
      else if (hasIcon('upload') || text.includes('导入')) key = 'alarm';
      else if (hasIcon('filter') || text.includes('筛选') || text.includes('过滤')) key = 'nature';
      else if (btn.classList.contains('ant-btn-primary') || text === '确定' || text.includes('保存') || text.includes('完成')) key = 'bell';

      const audio = new Audio(resolveAppAssetUrl(`sounds/${key}.wav`));
      audio.volume = sfxVolumeRef.current;
      audio.play().catch(() => void 0);
    };
    document.addEventListener('click', handler, true);
    return () => document.removeEventListener('click', handler, true);
  }, []);

  useEffect(() => {
    const handleFocusStatus = (e: Event) => {
        const customEvent = e as CustomEvent;
        setIsFocusActive(customEvent.detail?.isActive || false);
    };
    window.addEventListener('focus-timer-status', handleFocusStatus);
    return () => window.removeEventListener('focus-timer-status', handleFocusStatus);
  }, []);

  useEffect(() => {
    const handleStartFocusTask = (e: Event) => {
        const isActiveNow = isFocusActive || localStorage.getItem('focus_active') === '1';
        if (isActiveNow) {
            messageApi.warning('请先结束当前专注');
            return;
        }
        const customEvent = e as CustomEvent;
        const task = customEvent.detail;
        if (task) {
            setCurrentKey('3');
            localStorage.setItem('focus_initial_task', JSON.stringify(task));
            window.dispatchEvent(new CustomEvent('focus-timer-start-task', { detail: task }));
        }
    };

    window.addEventListener('start-focus-task', handleStartFocusTask);
    return () => {
        window.removeEventListener('start-focus-task', handleStartFocusTask);
    };
  }, [isFocusActive, messageApi]);

  useEffect(() => {
    const handleStartFocusHabit = (e: Event) => {
        const isActiveNow = isFocusActive || localStorage.getItem('focus_active') === '1';
        if (isActiveNow) {
            messageApi.warning('请先结束当前专注');
            return;
        }
        const customEvent = e as CustomEvent;
        const habit = customEvent.detail;
        if (habit) {
            setCurrentKey('3');
            localStorage.setItem('focus_initial_habit', JSON.stringify(habit));
            window.dispatchEvent(new CustomEvent('focus-timer-start-habit', { detail: habit }));
        }
    };

    window.addEventListener('start-focus-habit', handleStartFocusHabit);
    return () => {
        window.removeEventListener('start-focus-habit', handleStartFocusHabit);
    };
  }, [isFocusActive, messageApi]);

  useEffect(() => {
    const api = (window as unknown as { electronAPI?: Window['electronAPI'] }).electronAPI;
    const cleanups: Array<() => void> = [];
    
    // Zoom handling
    if (api?.onZoomChanged) {
      const dispose = api.onZoomChanged(({ percent }) => {
        messageApi.open({
          key: 'zoom-percent',
          content: `缩放：${percent}%`,
          duration: 1.1,
        });
      });
      if (dispose) {
        cleanups.push(dispose);
      }
    }

    // Window maximization handling
    if (api?.onMaximizedChange) {
      const cleanup = api.onMaximizedChange((isMax) => {
        setIsMaximized(isMax);
      });
      if (cleanup) {
        cleanups.push(cleanup);
      }
    }

    return () => {
      cleanups.forEach((cleanup) => cleanup());
    };
  }, [messageApi]);

  useEffect(() => {
    const api = (window as unknown as { electronAPI?: Window['electronAPI'] }).electronAPI;
    if (!api?.onOpenPage) return;

    const cleanup = api.onOpenPage((page) => {
      if (page === 'daily-summary') {
        setCurrentKey('1');
        return;
      }

      if (page === 'focus-timer') {
        setCurrentKey('3');
      }
    });

    return () => {
      if (cleanup) cleanup();
    };
  }, []);

  const handleCollapse = (value: boolean) => {
      setCollapsed(value);
      localStorage.setItem('sidebarCollapsed', String(value));
  };

  const handleMinimize = () => {
    window.electronAPI?.minimize();
  };

  const handleMaximize = () => {
    window.electronAPI?.toggleMaximize();
  };

  const handleClose = () => {
    window.electronAPI?.close();
  };

  const onDragEnd = (result: SidebarDragResult) => {
    if (!result.destination) return;

    const items = Array.from(menuItems);
    const [reorderedItem] = items.splice(result.source.index, 1);
    items.splice(result.destination.index, 0, reorderedItem);

    setMenuItems(items);
    localStorage.setItem('sidebarOrder', JSON.stringify(items.map(i => i.key)));
  };

  const handleNavigate = (key: string) => {
    if (key === '10') {
      setNotesEntryMode('journals');
      setCurrentKey('9');
      return;
    }

    if (!isVisibleSidebarKey(key)) {
      return;
    }

    if (key === '9') {
      setNotesEntryMode(undefined);
    }

    if (key === '11') {
      if (!aiAssistantEntry) {
        setAiAssistantEntry(buildAutomaticAIAssistantEntry());
      }
      setAiSurfaceMode('workbench');
      setIsAIDrawerOpen(false);
    }

    setCurrentKey(key);
  };

  const handleOpenAIAssistant = (request: AIAssistantLaunchRequest) => {
    setAiAssistantEntry(createAIAssistantEntryContext(request));
    setAiSurfaceMode('drawer');
    setIsAIDrawerOpen(true);
  };

  const clearRestoreStates = () => {
    setDailySummaryRestoreState(null);
    setTaskManagerRestoreState(null);
    setCalendarRestoreState(null);
    setHealthRecordRestoreState(null);
  };

  const handleReturnFromAIAssistant = (entryContext?: AIAssistantEntryContext | null) => {
    const sourcePage = entryContext?.currentPage;
    clearRestoreStates();
    setAiAssistantEntry(null);
    setIsAIDrawerOpen(false);

    if (sourcePage === 'daily-summary') {
      if (entryContext?.source === 'daily-summary' && entryContext.sourceState) {
        setDailySummaryRestoreState(entryContext.sourceState);
      }
      setCurrentKey('1');
      return;
    }

    if (sourcePage === 'task-manager') {
      if (entryContext?.source === 'task-manager' && entryContext.sourceState) {
        setTaskManagerRestoreState(entryContext.sourceState);
      }
      setCurrentKey('2');
      return;
    }

    if (sourcePage === 'calendar') {
      if (entryContext?.source === 'calendar' && entryContext.sourceState) {
        setCalendarRestoreState(entryContext.sourceState);
      }
      setCurrentKey('7');
      return;
    }

    if (sourcePage === 'weekly-review') {
      if (entryContext?.source === 'weekly-review' && entryContext.sourceState) {
        setCalendarRestoreState({
          viewedDate: entryContext.sourceState.weekStartDate,
        });
      }
      setCurrentKey('7');
      return;
    }

    if (sourcePage === 'health-record') {
      if (entryContext?.source === 'health-record' && entryContext.sourceState) {
        setHealthRecordRestoreState(entryContext.sourceState);
        setHealthRecordAIContextState(entryContext.sourceState);
      }
      setCurrentKey('8');
      return;
    }

    if (sourcePage === 'diet-record') {
      if (entryContext?.source === 'diet-record' && entryContext.sourceState) {
        const nextHealthRestoreState: AIAssistantHealthRecordSourceState = {
          selectedDate: entryContext.sourceState.selectedDate,
          activeSection: 'diet',
        };
        setHealthRecordRestoreState(nextHealthRestoreState);
        setHealthRecordAIContextState(nextHealthRestoreState);
      }
      setCurrentKey('8');
      return;
    }
  };

  const openUserOptions = (initialTab: string = 'profile') => {
    setUserOptionsInitialTab(initialTab);
    setIsUserOptionsVisible(true);
  };

  const createAIAssistantEntryContext = (
    request: AIAssistantLaunchRequest,
  ): AIAssistantEntryContext => ({
    ...request,
    requestId: `ai-entry:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
  });

  const buildAutomaticAIAssistantEntry = (): AIAssistantEntryContext => {
    const activeDate = formatCurrentDate();

    if (currentKey === '1') {
      return createAIAssistantEntryContext(buildAIAssistantLaunchRequest('daily-summary', {
        activeDate,
        contextSummary: '已自动注入当前每日总结页面上下文。',
        sourceState: {
          activeDate: dailySummaryRestoreState?.activeDate ?? activeDate,
        },
      }));
    }

    if (currentKey === '2') {
      return createAIAssistantEntryContext(buildAIAssistantLaunchRequest('task-manager', {
        activeDate,
        contextSummary: '已自动注入当前任务管理页面上下文。',
        sourceState: {
          ...DEFAULT_TASK_MANAGER_AI_SOURCE_STATE,
          activeDate,
        },
      }));
    }

    if (currentKey === '7') {
      const viewedDate = calendarRestoreState?.viewedDate ?? activeDate;
      return createAIAssistantEntryContext(buildAIAssistantLaunchRequest('calendar', {
        initialIntent: 'coach',
        activeDate: viewedDate,
        contextSummary: buildCalendarAIContextSummary({
          weekStart: viewedDate,
          weekEnd: viewedDate,
          semesterName: null,
          currentWeekNumber: null,
          weeklyCourseCount: 0,
          weeklyTaskCount: 0,
          studyTaskCount: 0,
          upcomingAcademicDeadlines: [],
          hasWeeklyReview: false,
        }),
        sourceState: {
          viewedDate,
        },
      }));
    }

    if (currentKey === '8') {
      const selectedDate = (
        healthRecordAIContextState?.selectedDate
        ?? healthRecordRestoreState?.selectedDate
        ?? activeDate
      );
      const activeSection = healthRecordAIContextState?.activeSection
        ?? resolveHealthRecordActiveSection(healthRecordRestoreState);

      return createAIAssistantEntryContext(buildAIAssistantLaunchRequest('health-record', {
        activeDate: selectedDate,
        suggestedInput: activeSection === 'sleep'
          ? `请结合 ${selectedDate} 的睡眠记录上下文，帮我补记、回看或分析睡眠和恢复感：\n\n`
          : `请结合 ${selectedDate} 的饮食/饮水记录上下文，帮我补记、回看或分析健康线索：\n\n`,
        contextSummary: buildHealthRecordAIContextSummary({
          selectedDate,
          activeSection,
        }),
        sourceState: {
          selectedDate,
          activeSection,
        },
      }));
    }

    const currentMenuItem = menuItems.find((item) => item.key === currentKey);
    const sourceLabel = typeof currentMenuItem?.label === 'string'
      ? currentMenuItem.label
      : '当前页面';

    return {
      source: 'ai-assistant',
      currentPage: currentKey,
      sourceLabel,
      description: '已自动注入当前页面上下文，可直接开始对话。',
      contextSummary: `当前页面：${sourceLabel}`,
      suggestedInput: '',
      requestId: `ai-entry:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    };
  };

  const ensureAIAssistantEntry = (): AIAssistantEntryContext =>
    aiAssistantEntry ?? buildAutomaticAIAssistantEntry();

  const handleOpenGlobalAIDrawer = () => {
    const nextEntry = ensureAIAssistantEntry();
    setAiAssistantEntry(nextEntry);
    setAiSurfaceMode('drawer');
    setIsAIDrawerOpen(true);
  };

  // 周复盘定时提醒：到点检查（挂载时 + 每 30 分钟），命中即提示一次并记录当日已提示。
  const [weeklyReflectionDue, setWeeklyReflectionDue] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const checkWeeklyReflectionDue = async () => {
      try {
        // App 壳层启动路径禁止静态导入 services/db（架构守护测试），动态导入且延后首查。
        const [{ getDB }, { updateDeviceSettings }] = await Promise.all([
          import('./services/db'),
          import('./commands/settings'),
        ]);
        const [settings, snapshot] = await Promise.all([readSettingsSnapshot(), getDB()]);
        const today = new Date().toISOString().slice(0, 10);
        const schedule = settings.ai.weeklyReflectionSchedule;
        if (!isWeeklyReflectionDue(schedule, today, snapshot.reflectionLetters)) {
          return;
        }
        if (cancelled) {
          return;
        }
        setWeeklyReflectionDue(true);
        await updateDeviceSettings({
          ai: {
            weeklyReflectionSchedule: markWeeklyReflectionPrompted(schedule, today),
          },
        });
      } catch {
        // 提醒检查失败静默跳过，不影响主流程。
      }
    };

    const initialTimer = window.setTimeout(() => {
      void checkWeeklyReflectionDue();
    }, 5_000);
    const timer = window.setInterval(() => {
      void checkWeeklyReflectionDue();
    }, 30 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, []);

  const handleLaunchReflectionFromSchedule = () => {
    setWeeklyReflectionDue(false);
    setAiAssistantEntry(createAIAssistantEntryContext({
      source: 'ai-assistant',
      currentPage: 'ai-assistant',
      sourceLabel: 'AI 助手',
      description: '定时提醒：到设定的周复盘日了',
      initialIntent: 'weekly-reflection',
      suggestedInput: WEEKLY_REFLECTION_COMMAND_TEXT,
      contextSummary: '来自周复盘定时提醒：今天是设定的复盘日。',
      activeDate: formatCurrentDate(),
    }));
    setAiSurfaceMode('drawer');
    setIsAIDrawerOpen(true);
  };

  const handleCloseAIDrawer = () => {
    setIsAIDrawerOpen(false);
  };

  const handleOpenAIDrawerSettings = () => {
    setIsAIDrawerOpen(false);
    openUserOptions('ai');
  };

  const renderContent = (pageKey: string) => {
    if (pageKey === '1') {
      return (
        <DailySummary
          layout="home"
          onNavigate={handleNavigate}
          onOpenAIAssistant={handleOpenAIAssistant}
          restoreState={dailySummaryRestoreState}
          onRestoreStateApplied={() => setDailySummaryRestoreState(null)}
        />
      );
    }
    if (pageKey === '2') {
      return (
        <TaskManager
          onOpenAIAssistant={handleOpenAIAssistant}
          restoreState={taskManagerRestoreState}
          onRestoreStateApplied={() => setTaskManagerRestoreState(null)}
        />
      );
    }
    if (pageKey === '12') {
      return <ProjectCompanion initialSection={resolveInitialProjectCompanionSection(visualPage)} />;
    }
    if (pageKey === '3') {
      return <FocusTimer onFullscreenChange={setIsFocusFullscreen} />;
    }
    if (pageKey === '7') {
      return (
        <CalendarPage
          onOpenAIAssistant={handleOpenAIAssistant}
          restoreState={calendarRestoreState}
          onRestoreStateApplied={() => setCalendarRestoreState(null)}
        />
      );
    }
    if (pageKey === '8') {
      return (
        <DietRecordPage
          onOpenAIAssistant={handleOpenAIAssistant}
          restoreState={healthRecordRestoreState}
          onAIContextStateChange={setHealthRecordAIContextState}
          onRestoreStateApplied={() => setHealthRecordRestoreState(null)}
        />
      );
    }
    if (pageKey === '11') {
      return (
        <AIAssistantPage
          surfaceMode={aiSurfaceMode}
          entryContext={aiAssistantEntry}
          onOpenSettings={() => openUserOptions('ai')}
          onReturnToSource={handleReturnFromAIAssistant}
        />
      );
    }
    if (pageKey === '9') {
      return <NotesPage onNavigate={handleNavigate} requestedLibraryMode={notesEntryMode} />;
    }
    const component = menuItems.find(i => i.key === pageKey)?.component;
    return component || <DailySummary onNavigate={handleNavigate} />;
  };

  const isScenicPage = !isFocusFullscreen && SCENIC_PAGE_KEYS.has(currentKey);
  const usesSharedGreenhouseBackground = !isFocusFullscreen
    && SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS.has(currentKey);
  const renderedUsesSharedGreenhouseBackground = !isFocusFullscreen
    && SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS.has(renderedKey);
  const isPageScrollPage = !isFocusFullscreen && renderedKey === '1';
  const contentLoadingFallback = usesSharedGreenhouseBackground
    ? sharedGreenhousePageLoadingFallback
    : scenicPageLoadingFallback;
  const aiSurfaceSourceUi = getAIAssistantEntrySourceUi(aiAssistantEntry?.source ?? 'ai-assistant');
  const showGlobalAIFloat = !isFocusFullscreen
    && currentKey !== '11'
    && !PAGE_KEYS_WITH_CONTEXTUAL_AI_ENTRY.has(currentKey);
  const sidebarMenuFallback = (
    <SidebarMenuStatic
      items={menuItems}
      currentKey={currentKey}
      collapsed={collapsed}
      onNavigate={handleNavigate}
    />
  );

  // Window control button styles
  const controlButtonStyle: React.CSSProperties = {
    WebkitAppRegion: 'no-drag',
    height: 48,
    width: 48,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    transition: 'background-color 180ms ease, color 180ms ease',
    borderRadius: 0,
    border: 'none',
    background: 'transparent',
    color: 'var(--lm-frame-ink)',
    padding: 4,
  } as React.CSSProperties;

  const handleSplashFinish = () => {
      setShowSplash(false);
      sessionStorage.setItem('splashShown', 'true');
  };

  if (visualPreview === 'daily-summary-export') {
    return <DailySummaryExportVisualPreview />;
  }

  return (
      <>
        {showSplash ? (
          <Suspense fallback={null}>
            <SplashScreen onFinish={handleSplashFinish} />
          </Suspense>
        ) : null}
        {sidebarMenuInteractive ? (
          <Suspense fallback={null}>
            <UpdateNotification />
          </Suspense>
        ) : null}
        <Layout
          className={`lm-app-shell lm-app-shell--ambient-chrome${isMaximized ? ' lm-app-shell--maximized' : ''}${isFocusFullscreen ? ' lm-app-shell--fullscreen' : (collapsed ? ' lm-app-shell--sidebar-collapsed' : ' lm-app-shell--sidebar-expanded')}`}
          data-testid="lm-app-shell"
          style={{
            height: '100vh',
            overflow: 'hidden',
          } as React.CSSProperties}
        >
          {!isFocusFullscreen ? (
            <div className="lm-app-chrome" data-testid="lm-app-chrome">
              <Sider
                className={`lm-app-sidebar${isScenicPage ? ' lm-app-sidebar--figma-greenhouse' : ''}`}
                data-testid="lm-app-sidebar"
                collapsible
                collapsed={collapsed}
                onCollapse={handleCollapse}
                trigger={null}
                width={260}
                collapsedWidth={80}
                style={{
                  gridArea: 'sidebar',
                  zIndex: 10,
                  overflow: 'hidden',
                  display: 'block',
                }}
                theme="dark"
              >
                <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                  {/* Logo Area - Draggable */}
                  <div className={`lm-sidebar-logo ${collapsed ? 'lm-sidebar-logo--collapsed' : 'lm-sidebar-logo--expanded'}`} style={{
                    height: 54,
                    display: 'flex',
                    alignItems: 'center',
                    marginBottom: 0,
                    flexShrink: 0,
                    WebkitAppRegion: 'drag', // Allow dragging from sidebar top
                    userSelect: 'none',
                  } as React.CSSProperties}>
                    <div className="lm-sidebar-brand-shell">
                      <img
                        className="lm-sidebar-brand-icon"
                        src={homeV1Assets.appLogo}
                        alt="LifeManager Logo"
                        width={22}
                        height={22}
                        draggable={false}
                        style={{ display: 'block' }}
                      />
                      <span className="lm-sidebar-brand-text">
                        LifeManager
                      </span>
                    </div>
                  </div>

                  {/* Menu Area - Flex Grow to take available space */}
                  <div
                    className="lm-sidebar-menu-scroll"
                    data-testid="lm-sidebar-menu-scroll"
                    style={{
                      flex: 1,
                      overflowY: 'auto',
                      overflowX: 'hidden',
                      WebkitAppRegion: 'no-drag',
                    } as React.CSSProperties}
                  >
                    {sidebarMenuInteractive ? (
                      <Suspense fallback={sidebarMenuFallback}>
                        <SidebarMenuDnd
                          items={menuItems}
                          currentKey={currentKey}
                          collapsed={collapsed}
                          onNavigate={handleNavigate}
                          onDragEnd={onDragEnd}
                        />
                      </Suspense>
                    ) : sidebarMenuFallback}
                  </div>

                  {/* 底部：头像 + 设置 + 折叠 */}
                  <div className="lm-sidebar-footer">
                    <div
                      className="lm-sidebar-user-hitarea"
                      data-testid="lm-sidebar-user-entry"
                      style={{
                        flexShrink: 0,
                        cursor: 'pointer',
                        WebkitAppRegion: 'no-drag',
                      } as React.CSSProperties}
                      onClick={() => openUserOptions()}
                    >
                      <div
                        className={`lm-sidebar-user-entry ${collapsed ? 'lm-sidebar-user-entry--collapsed' : 'lm-sidebar-user-entry--expanded'}`}
                        style={{
                          WebkitAppRegion: 'no-drag',
                        } as React.CSSProperties}
                        title={userSettings?.general.username || '用户设置'}
                      >
                        <Avatar
                          size={32}
                          src={userSettings?.general.avatar || DEFAULT_AVATAR}
                          style={{ backgroundColor: 'var(--color-primary)', flexShrink: 0 }}
                        />
                        <div className="lm-sidebar-user-copy">
                          <div className="lm-sidebar-user-name">
                            {userSettings?.general.username || '用户'}
                          </div>
                          <div className="lm-sidebar-user-signature">
                            {userSettings?.general.signature?.trim() ? userSettings.general.signature.trim() : '设置个性签名'}
                          </div>
                        </div>
                        <div
                          className="lm-sidebar-user-options-indicator"
                          data-testid="sidebar-user-options-entry-hint"
                          aria-hidden="true"
                        >
                          <EllipsisOutlined style={{ fontSize: 12 }} />
                        </div>
                      </div>
                    </div>

                    <div className="lm-sidebar-footer-actions">
                      <button
                        type="button"
                        className="lm-sidebar-settings-button"
                        aria-label="打开设置"
                        title="设置"
                        onClick={() => openUserOptions()}
                        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                      >
                        <img src={homeV1Assets.settingsIcon} alt="" />
                      </button>
                      <button
                        type="button"
                        className="lm-sidebar-collapse-button"
                        aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
                        onClick={() => handleCollapse(!collapsed)}
                        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                      >
                        <span aria-hidden="true" className="lm-sidebar-collapse-button__chevron">
                          {collapsed ? (
                            <PanelLeftOpen size={18} strokeWidth={1.9} />
                          ) : (
                            <PanelLeftClose size={18} strokeWidth={1.9} />
                          )}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </Sider>

              <Header
                className={`lm-shell-titlebar lm-app-header${isScenicPage ? ' lm-app-header--figma-greenhouse' : ''}`}
                data-testid="lm-shell-titlebar"
                style={{
                  gridArea: 'titlebar',
                  padding: 0,
                  height: 48,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'flex-end',
                  flexShrink: 0,
                  WebkitAppRegion: 'drag', // Allow dragging
                  zIndex: 20,
                } as React.CSSProperties}
                onDoubleClick={() => window.electronAPI?.toggleMaximize()}
              >
                <div
                  className="lm-shell-titlebar__actions"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0,
                    minWidth: 0,
                  }}
                >
                  <div
                    className="window-controls"
                    style={{
                      display: 'flex',
                      alignItems: 'stretch',
                      gap: 0,
                      flexShrink: 0,
                      WebkitAppRegion: 'no-drag',
                    } as React.CSSProperties}
                  >
                    <button
                      onClick={handleMinimize}
                      className="window-control-btn"
                      style={{ ...controlButtonStyle, WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                      title="最小化"
                      aria-label="最小化"
                    >
                      <img src={homeV1Assets.windowMinimize} alt="" />
                    </button>

                    <button
                      onClick={handleMaximize}
                      className="window-control-btn"
                      style={{ ...controlButtonStyle, WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                      title={isMaximized ? "向下还原" : "最大化"}
                      aria-label={isMaximized ? "向下还原" : "最大化"}
                    >
                      <img
                        src={homeV1Assets.windowMaximize}
                        alt=""
                        style={isMaximized ? { transform: 'rotate(180deg)' } : undefined}
                      />
                    </button>

                    <button
                      onClick={handleClose}
                      className="window-control-close"
                      style={{ ...controlButtonStyle, WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                      title="关闭"
                      aria-label="关闭"
                    >
                      <img src={homeV1Assets.windowClose} alt="" />
                    </button>
                  </div>
                </div>
              </Header>
            </div>
          ) : null}

          <div
            className={`lm-content-surface${isFocusFullscreen ? ' lm-content-surface--fullscreen' : ' lm-content-surface--with-chrome'}${isScenicPage ? ' lm-content-surface--scenic' : ' lm-content-surface--standard'}`}
            data-testid="lm-content-surface"
          >
            <Content
              className={`lm-app-content${isScenicPage ? ' lm-app-content--scenic' : ''}`}
              data-testid="lm-app-content"
              style={{
                margin: 0,
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
                overflow: 'hidden',
              }}
            >
              <div
                className={`lm-page-viewport${isScenicPage ? ' lm-page-viewport--scenic' : ''}${usesSharedGreenhouseBackground ? ' lm-page-viewport--shared-greenhouse' : ''}${isPageScrollPage ? ' lm-page-viewport--page-scroll' : ''}`}
                data-testid="lm-page-viewport"
                style={{
                  flex: 1,
                  overflowY: isPageScrollPage ? 'auto' : ((isFocusFullscreen || isScenicPage) ? 'hidden' : 'auto'),
                  overflowX: 'hidden',
                  paddingRight: (isFocusFullscreen || isScenicPage) ? 0 : 8,
                  paddingTop: (isFocusFullscreen || isScenicPage) ? 0 : 16,
                  paddingBottom: (isFocusFullscreen || isScenicPage) ? 0 : 12,
                  minHeight: 0,
                }}
              >
                {usesSharedGreenhouseBackground ? (
                  <div
                    className="lm-shared-greenhouse-background"
                    data-testid="lm-shared-greenhouse-background"
                    data-background-asset="daily-summary-garden/garden-ground.png"
                    style={{ backgroundImage: `url(${sharedGreenhouseBackgroundUrl})` }}
                    aria-hidden="true"
                  />
                ) : null}
                <div
                  key={renderedKey}
                  className={`lm-page-transition-layer${renderedUsesSharedGreenhouseBackground ? ' lm-page-transition-layer--shared-greenhouse' : ''}${renderedUsesSharedGreenhouseBackground && sharedGreenhouseTransitionPhase !== 'idle' ? ` lm-page-transition-layer--shared-greenhouse-${sharedGreenhouseTransitionPhase}` : ''}${isPageScrollPage ? ' lm-page-transition-layer--page-scroll' : ''}`}
                  data-testid="lm-page-transition-layer"
                  data-page-key={renderedKey}
                  data-transition-phase={sharedGreenhouseTransitionPhase}
                >
                  <Suspense fallback={contentLoadingFallback}>
                    {renderContent(renderedKey)}
                  </Suspense>
                </div>
              </div>
            </Content>
          </div>
        </Layout>
      {weeklyReflectionDue ? (
        <div
          className="weekly-reflection-due-banner"
          data-testid="weekly-reflection-due-banner"
          style={{
            position: 'fixed',
            top: 52,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1200,
            width: 'min(620px, 92vw)',
          }}
        >
          <Alert
            type="info"
            showIcon
            message="今天是设定的周复盘日"
            description="可以花几分钟，让 AI 基于最近 7 天的记录陪你做一次周复盘。"
            action={(
              <Space size={8}>
                <Button
                  size="small"
                  type="primary"
                  onClick={handleLaunchReflectionFromSchedule}
                  data-testid="weekly-reflection-due-launch"
                >
                  发起复盘
                </Button>
                <Button
                  size="small"
                  onClick={() => setWeeklyReflectionDue(false)}
                  data-testid="weekly-reflection-due-dismiss"
                >
                  今天不再提醒
                </Button>
              </Space>
            )}
            closable
            onClose={() => setWeeklyReflectionDue(false)}
          />
        </div>
      ) : null}
      <Suspense fallback={null}>
        <UserOptionsModal
          visible={isUserOptionsVisible}
          onClose={() => setIsUserOptionsVisible(false)}
          initialTab={userOptionsInitialTab}
        />
      </Suspense>
      {showGlobalAIFloat ? (
        <FloatButton
          className="lm-global-ai-float"
          data-testid="global-ai-float-button"
          icon={<RobotOutlined />}
          tooltip="打开 AI 助手"
          onClick={handleOpenGlobalAIDrawer}
          style={{ right: 32, bottom: 32 }}
        />
      ) : null}
      <Drawer
        title={aiSurfaceSourceUi.sourceLabel || 'AI 助手'}
        placement="right"
        size={AI_DRAWER_WIDTH}
        open={isAIDrawerOpen}
        onClose={handleCloseAIDrawer}
        closable={false}
        destroyOnClose={false}
        rootClassName={greenhouseModalCompatClassNames.drawer}
        extra={(
          <Space size={8}>
            <Button
              data-testid="ai-drawer-settings-button"
              icon={<SettingOutlined />}
              onClick={handleOpenAIDrawerSettings}
            >
              设置
            </Button>
            <Button
              data-testid="ai-drawer-close-button"
              aria-label="关闭 AI 助手"
              icon={<CloseOutlined />}
              onClick={handleCloseAIDrawer}
            />
          </Space>
        )}
        styles={{
          body: {
            padding: 16,
          },
        }}
      >
        <Suspense fallback={pageLoadingFallback}>
          <AIAssistantPage
            surfaceMode="drawer"
            entryContext={aiAssistantEntry}
            onOpenSettings={() => openUserOptions('ai')}
            onReturnToSource={handleReturnFromAIAssistant}
          />
        </Suspense>
      </Drawer>
      </>
  );
};

const App: React.FC = () => {
  return (
    <ThemeProvider>
      <AntdApp>
        <div className="app-texture-overlay" />
        <AppInner />
      </AntdApp>
    </ThemeProvider>
  );
};

export default App;
