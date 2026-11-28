import React, { Suspense, lazy, useEffect, useState, useRef, useMemo } from 'react';
import { App, Button, Calendar, Checkbox, Popover, Progress, Space, Tag, Tooltip, Typography } from 'antd';
import { SmileOutlined, CheckCircleOutlined, ClockCircleOutlined, ExportOutlined, FireOutlined, CalendarOutlined, PlusCircleOutlined, PlayCircleFilled, InfoCircleOutlined, DownOutlined, UpOutlined, SettingOutlined, DeleteOutlined, RiseOutlined, MoonOutlined, CoffeeOutlined, RightOutlined } from '@ant-design/icons';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { updateDeviceSettings } from '../commands/settings';
import { upsertJournalEntry } from '../commands/journals';
import { upsertHabitRecord } from '../commands/habits';
import { setTaskCompleted } from '../commands/tasks';
import type { DBData, DailyJournal, Habit, Task, TaskScene, TaskQuadrant, FocusLog, SleepRecord, DietRecord, DailyWater } from '../types';
import ProgressTaskItem from '../components/ProgressTaskItem';
import { QUALITY_OPTIONS, SLEEP_TAGS, WAKE_ENERGY_OPTIONS } from '../components/Sleep/constants';
import { FEELING_LABELS, MEAL_LABELS, TAG_LABELS } from '../constants/diet';
import { getDailyProjectCollections } from '../services/projectCollections';
import { isProjectTask } from '../services/projectRules';
import { resolveTasksForDate } from '../services/recurringTasks';
import { authorizeLocalMarkdownMedia } from '../services/mediaAuthorization';
import { isRegularTaskVisibleOnDate } from '../utils/taskDateVisibility';
import { formatDuration, formatTimeRange, getGreetingMessage, formatDate, formatWeekday } from '../utils/timeUtils';
import { findActiveHabitRecord, isActiveFocusLog, isActiveHabit, isActiveSyncEntity } from '../utils/syncFilters';
import { useDailyQuote } from '../hooks/useAphorism';
import { useTransientScrollbar } from '../hooks/useTransientScrollbar';
import { useTheme } from '../context/ThemeContext';
import { runExportWithDefaultPath } from '../utils/defaultExportPathFlow';
import { buildExportHtml2CanvasOptions, captureElementToPngDataUrl, ExportTooLargeError } from '../utils/exportCapture';
import { waitForExportContainerReady } from '../utils/exportRender';
import { buildDailySummaryExportData } from '../utils/dailySummaryExport';
import { buildDailySummaryAIContextSummary } from '../shared/ai/entryContextSummary';
import {
  buildAIAssistantLaunchRequest,
  getAIAssistantEntrySourceUi,
} from '../shared/ai/entrySourceUi';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../shared/settings';
import DailySummaryGardenScene from './daily-summary/DailySummaryGardenScene';
import HomeDailySummaryPage from './home/HomeDailySummaryPage';
import { buildDailySummaryGardenLayout } from './daily-summary/gardenLayout';
import type { DailySummaryGardenCardKey } from './daily-summary/gardenLayout';
import type {
  AIAssistantDailySummarySourceState,
  AIAssistantLaunchRequest,
} from '../types/ai';
import { GreenhouseModal, greenhouseModalFloatingPanelClassNames } from '../components/greenhouse-modal';
import PageLoadingState from '../components/PageLoadingState';

dayjs.locale('zh-cn');

const MarkdownEditor = lazy(() => import('../components/MarkdownEditor'));

const { Text } = Typography;

const SupplementaryFocusModal = lazy(() => import('../components/SupplementaryFocusModal'));
const TomorrowPlanningModal = lazy(() => import('../components/TomorrowPlanningModal'));
const TaskEditModal = lazy(() => import('../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../components/ProgressTaskInfoModal'));
const FocusRecordDetailModal = lazy(() => import('../components/FocusRecordDetailModal'));

interface DailySummaryProps {
    layout?: 'garden' | 'home';
    onNavigate?: (key: string) => void;
    onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
    restoreState?: AIAssistantDailySummarySourceState | null;
    onRestoreStateApplied?: () => void;
}

const normalizeDailySummarySnapshot = (snapshot: DBData): DBData => ({
  ...snapshot,
  tasks: snapshot.tasks ?? [],
  taskOccurrences: snapshot.taskOccurrences ?? [],
  habits: snapshot.habits ?? [],
  habitRecords: snapshot.habitRecords ?? [],
  focusLogs: snapshot.focusLogs ?? [],
  progressRecords: snapshot.progressRecords ?? [],
  countdowns: snapshot.countdowns ?? [],
  journals: snapshot.journals ?? {},
  dailyStats: snapshot.dailyStats ?? [],
  courses: snapshot.courses ?? [],
  courseExceptions: snapshot.courseExceptions ?? [],
  semesters: snapshot.semesters ?? [],
  weeklyReviews: snapshot.weeklyReviews ?? [],
  sleepRecords: snapshot.sleepRecords ?? [],
  dietRecords: snapshot.dietRecords ?? [],
  waterRecords: snapshot.waterRecords ?? [],
  aiMemoryCards: snapshot.aiMemoryCards ?? [],
});

const resolveDailySummaryViewMode = (
  activeDate: string | undefined,
): 'today' | 'yesterday' | 'past' => {
  const today = dayjs().format('YYYY-MM-DD');
  const yesterday = dayjs().subtract(1, 'day').format('YYYY-MM-DD');

  if (!activeDate || activeDate === today) {
    return 'today';
  }

  if (activeDate === yesterday) {
    return 'yesterday';
  }

  return 'past';
};

const splitGreetingText = (
  greeting: string,
): { title: string; subtitle: string } => {
  const normalized = greeting.trim();
  if (!normalized) {
    return { title: '', subtitle: '' };
  }

  const sentenceMatch = normalized.match(/^(.+?[。！？!?])\s*(.+)$/u);
  if (sentenceMatch) {
    return {
      title: sentenceMatch[1].trim(),
      subtitle: sentenceMatch[2].trim(),
    };
  }

  const commaIndex = normalized.indexOf('，');
  if (commaIndex > 0 && commaIndex < normalized.length - 1) {
    return {
      title: normalized.slice(0, commaIndex + 1).trim(),
      subtitle: normalized.slice(commaIndex + 1).trim(),
    };
  }

  return {
    title: normalized,
    subtitle: '',
  };
};

type DailySummaryExportComponentType = (typeof import('../components/DailySummaryExport'))['default'];

type FocusDisplayEntry = {
  item: FocusLog;
  sessionRecord: FocusLog;
  displayLog: FocusLog;
};

function sortFocusLogsBySessionTime(a: FocusLog, b: FocusLog) {
  if (a.date !== b.date) {
    return a.date.localeCompare(b.date);
  }
  return a.startTime.localeCompare(b.startTime);
}

function mergeFocusSessionLogs(logs: FocusLog[]): FocusLog {
  const sorted = [...logs].sort(sortFocusLogsBySessionTime);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  return {
    ...first,
    endTime: last.endTime,
    duration: sorted.reduce((sum, log) => sum + log.duration, 0),
  };
}

const AI_SNACK_MEAL_LABEL = '加餐';
const sleepTagLabelMap = new Map(
  SLEEP_TAGS.map((item) => [item.value, item.label]),
);
const wakeEnergyLabelMap = new Map(
  WAKE_ENERGY_OPTIONS.map((item) => [item.value, item.label]),
);

const formatAISleepTagLabel = (tag: string): string => sleepTagLabelMap.get(tag) ?? tag.trim();
const formatAIWakeEnergyLabel = (value?: SleepRecord['wakeEnergy']): string | null =>
  value ? (wakeEnergyLabelMap.get(value) ?? null) : null;
const formatAIDietMealLabel = (mealType: DietRecord['type']): string => (
  mealType === 'snack'
    ? AI_SNACK_MEAL_LABEL
    : MEAL_LABELS[mealType] ?? mealType
);
const formatAIDietTagLabel = (tag: DietRecord['tags'][number]): string => TAG_LABELS[tag] ?? tag;
const formatAIDietFeelingLabel = (value?: DietRecord['feeling']): string | null =>
  value ? (FEELING_LABELS[value] ?? null) : null;
const formatAICurrency = (value?: number): string | null => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }

  return `￥${Number.isInteger(value) ? value : value.toString().replace(/(?:\.0+|(\.\d+?)0+)$/u, '$1')}`;
};
const formatAISleepNapHighlight = (nap: NonNullable<SleepRecord['naps']>[number]): string =>
  `${nap.startTime}-${nap.endTime}（${nap.duration} 分钟）`;

const formatCompactMinutes = (minutes: number): string => {
  const safeMinutes = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safeMinutes / 60);
  const remainderMinutes = safeMinutes % 60;

  if (hours > 0 && remainderMinutes > 0) {
    return `${hours}h ${remainderMinutes}m`;
  }
  if (hours > 0) {
    return `${hours}h`;
  }
  return `${remainderMinutes}m`;
};

interface DailySummaryGardenPanelProps {
  slot: DailySummaryGardenCardKey;
  panelTestId?: string;
  headerTestId?: string;
  titleWrapTestId?: string;
  actionsTestId?: string;
  bodyTestId?: string;
  title: React.ReactNode;
  actions?: React.ReactNode;
  bodyClassName?: string;
  children: React.ReactNode;
}

const DailySummaryGardenPanel: React.FC<DailySummaryGardenPanelProps> = ({
  slot,
  panelTestId,
  headerTestId,
  titleWrapTestId,
  actionsTestId,
  bodyTestId,
  title,
  actions,
  bodyClassName,
  children,
}) => {
  return (
    <section
      data-testid={panelTestId}
      className={`daily-summary-garden-panel daily-summary-garden-panel--${slot}`}
    >
    <div className="daily-summary-garden-panel__inner">
      <span
        className="daily-summary-garden-panel__material"
        data-testid="daily-summary-card-material"
        aria-hidden="true"
      />
      <div
        data-testid={headerTestId}
        className="daily-summary-garden-panel__header"
      >
        <div
          data-testid={titleWrapTestId}
          className="daily-summary-garden-panel__title-wrap"
        >
          {title}
        </div>
        {actions ? (
          <div
            data-testid={actionsTestId}
            className="daily-summary-garden-panel__actions"
          >
            {actions}
          </div>
        ) : null}
      </div>
      <div
        data-testid={bodyTestId}
        className={`daily-summary-garden-panel__body${bodyClassName ? ` ${bodyClassName}` : ''}`}
      >
        {children}
      </div>
    </div>
    </section>
  );
};

function isHabitDueOnDate(habit: Habit, date: string) {
  if (!isActiveHabit(habit)) {
    return false;
  }

  const { type, days, interval } = habit.frequency;
  const targetDate = dayjs(date);

  if (type === 'daily') {
    return true;
  }
  if (type === 'weekly') {
    return days?.includes(targetDate.day()) ?? false;
  }
  if (type === 'monthly') {
    return days?.includes(targetDate.date()) ?? false;
  }
  if (type === 'custom' && interval) {
    const created = dayjs(habit.createdAt);
    const diff = targetDate.diff(created, 'day');
    return diff % interval === 0;
  }

  return false;
}

const dailySummaryAiEntryUi = getAIAssistantEntrySourceUi('daily-summary');

const DailySummary: React.FC<DailySummaryProps> = ({
  layout = 'garden',
  onNavigate,
  onOpenAIAssistant,
  restoreState,
  onRestoreStateApplied,
}) => {
  const { currentTheme } = useTheme();
  const { message, modal } = App.useApp();
  const quote = useDailyQuote();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<DBData | null>(null);
  const allowManualFocusEntry = data?.settings?.focus?.allowManualEntry ?? true;
  const initialRestoreDate = restoreState?.activeDate;
  
  type ViewMode = 'today' | 'yesterday' | 'past';
  const [viewMode, setViewMode] = useState<ViewMode>(() => resolveDailySummaryViewMode(initialRestoreDate));
  const [pastDate, setPastDate] = useState(() => initialRestoreDate ?? dayjs().subtract(2, 'day').format('YYYY-MM-DD'));
  const [isPastPickerOpen, setIsPastPickerOpen] = useState(false);

  // Refs - must be declared before useEffect to maintain Hooks order
  const pageRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const dailySummaryExportComponentRef = useRef<DailySummaryExportComponentType | null>(null);
  const dataRef = useRef<DBData | null>(null);
  const journalsUpdateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingJournalSaveRef = useRef<DailyJournal | null>(null);
  const isProcessingRef = useRef(false);
  const defaultViewModeInitializedRef = useRef(Boolean(initialRestoreDate));
  const appliedRestoreDateRef = useRef<string | null>(initialRestoreDate ?? null);
  const pageScrollbar = useTransientScrollbar();
  const focusListScrollbar = useTransientScrollbar();
  const goalsScrollbar = useTransientScrollbar();
  const tomorrowScrollbar = useTransientScrollbar();

  const [isManualModalVisible, setIsManualModalVisible] = useState(false);
  const [isPlanningModalVisible, setIsPlanningModalVisible] = useState(false);
  
  // Task Edit Modal
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [viewingTask, setViewingTask] = useState<Task | null>(null);

  // Focus Detail Modal
  const [selectedFocusLog, setSelectedFocusLog] = useState<FocusLog | null>(null);
  const [isFocusDetailVisible, setIsFocusDetailVisible] = useState(false);

  // Template States
  const [isTemplateModalVisible, setIsTemplateModalVisible] = useState(false);
  const [templateContent, setTemplateContent] = useState('');
  const [showExportContent, setShowExportContent] = useState(false);
  
  const [editorToolbarCollapsed, setEditorToolbarCollapsed] = useState(() => {
    const saved = localStorage.getItem('editorToolbarCollapsed');
    return saved === 'true';
  });

  const currentDate = useMemo(() => {
    const now = dayjs();
    if (viewMode === 'today') {
      return now.format('YYYY-MM-DD');
    }

    if (viewMode === 'yesterday') {
      return now.subtract(1, 'day').format('YYYY-MM-DD');
    }

    return pastDate;
  }, [pastDate, viewMode]);

  useEffect(() => {
      // Load template on mount
      const savedTemplate = localStorage.getItem('dailyJournalTemplate') || '';
      setTemplateContent(savedTemplate);
  }, []);

  useEffect(() => {
    const restoreDate = restoreState?.activeDate;
    if (!restoreDate) {
      return;
    }

    if (appliedRestoreDateRef.current !== restoreDate) {
      appliedRestoreDateRef.current = restoreDate;
      defaultViewModeInitializedRef.current = true;
      setViewMode(resolveDailySummaryViewMode(restoreDate));
      setPastDate(restoreDate);
    }

    onRestoreStateApplied?.();
  }, [onRestoreStateApplied, restoreState]);

  const handleSaveTemplate = () => {
      localStorage.setItem('dailyJournalTemplate', templateContent);
      setIsTemplateModalVisible(false);
      message.success('模板已保存');
  };

  const handleClearContent = () => {
      modal.confirm({
          title: '确定清空今日记录？',
          content: '此操作将清除当前输入的所有内容。',
          onOk: () => handleLifeLogChange(''),
      });
  };

  const toggleEditorToolbar = () => {
    const newValue = !editorToolbarCollapsed;
    setEditorToolbarCollapsed(newValue);
    localStorage.setItem('editorToolbarCollapsed', String(newValue));
  };

  const emitJournalsUpdated = React.useCallback((journals: DBData['journals']) => {
    window.dispatchEvent(
      new CustomEvent(DB_UPDATED_EVENT, {
        detail: { key: 'journals', value: journals },
      }),
    );
  }, []);

  const persistJournalEntry = React.useCallback(async (journal: DailyJournal) => {
    const result = await upsertJournalEntry({
      date: journal.date,
      lifeLog: journal.lifeLog,
    });

    if (!result.success) {
      throw new Error(result.error || 'Failed to save journal entry');
    }

    if (result.journals) {
      emitJournalsUpdated(result.journals);
    }

    return result;
  }, [emitJournalsUpdated]);

  const flushJournalSave = React.useCallback(async () => {
    if (journalsUpdateTimer.current) {
      clearTimeout(journalsUpdateTimer.current);
      journalsUpdateTimer.current = null;
    }
    const pending = pendingJournalSaveRef.current;
    pendingJournalSaveRef.current = null;
    if (!pending) return;
    try {
      await persistJournalEntry(pending);
    } catch (error) {
      console.error('Failed to flush journal save:', error);
      message.error('保存失败，请重试');
    }
  }, [message, persistJournalEntry]);

  const handleStartHabitFocus = React.useCallback((habit: Habit) => {
    if (localStorage.getItem('focus_active') === '1') {
      message.warning('请先结束当前专注');
      return;
    }
    window.dispatchEvent(new CustomEvent('start-focus-habit', { detail: habit }));
  }, [message]);

  const applyHabitRecords = React.useCallback((nextRecords: DBData['habitRecords']) => {
    setData((prev) => (prev ? { ...prev, habitRecords: nextRecords } : prev));
    if (dataRef.current) {
      dataRef.current = { ...dataRef.current, habitRecords: nextRecords };
    }
  }, []);

  const persistHabitValue = React.useCallback(async (
    habit: Habit,
    value: number,
    existingRecordId?: string,
  ) => {
    const result = await upsertHabitRecord({
      id: existingRecordId,
      habitId: habit.id,
      date: currentDate,
      value,
    });

    applyHabitRecords(result.records);
    return result;
  }, [applyHabitRecords, currentDate]);

  const fetchData = React.useCallback(async () => {
    const shouldShowPageLoading = !dataRef.current;
    try {
      if (shouldShowPageLoading) {
        setLoading(true);
      }
      const dbData = normalizeDailySummarySnapshot(await getDB());

      const dayStartHour = dbData.settings?.schedule.dayStartHour || 0;
      if (!defaultViewModeInitializedRef.current) {
        defaultViewModeInitializedRef.current = true;
        setViewMode(dayjs().hour() < dayStartHour ? 'yesterday' : 'today');
      }

      dataRef.current = dbData;
      setData(dbData);

    } catch (error) {
      console.error('Failed to fetch data:', error);
      message.error('数据加载失败');
    } finally {
      if (shouldShowPageLoading) {
        setLoading(false);
      }
    }
  }, [message]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;
      if (detail.key === 'tasks' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, tasks: detail.value as Task[] } : prev));
      }
      if (detail.key === 'taskOccurrences' && Array.isArray(detail.value)) {
        setData((prev) => (
          prev
            ? {
                ...prev,
                taskOccurrences: detail.value as NonNullable<DBData['taskOccurrences']>,
              }
            : prev
        ));
      }
      if (detail.key === 'journals' && detail.value) {
        const nextJournals = detail.value as DBData['journals'];
        setData((prev) => (prev ? { ...prev, journals: nextJournals } : prev));
        if (dataRef.current) {
          dataRef.current = { ...dataRef.current, journals: nextJournals };
        }
      }
      if (detail.key === 'focusLogs' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, focusLogs: detail.value as FocusLog[] } : prev));
      }
      if (detail.key === 'sleepRecords' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, sleepRecords: detail.value as SleepRecord[] } : prev));
      }
      if (detail.key === 'settings' && detail.value) {
        setData((prev) => (prev ? { ...prev, settings: detail.value as DBData['settings'] } : prev));
      }
      if (detail.key === 'dietRecords' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, dietRecords: detail.value as DietRecord[] } : prev));
      }
      if (detail.key === 'waterRecords' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, waterRecords: detail.value as DailyWater[] } : prev));
      }
      if (detail.key === 'aiMemoryCards' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, aiMemoryCards: detail.value as DBData['aiMemoryCards'] } : prev));
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  useEffect(() => {
    const handleOpenDetail = (e: Event) => {
        const customEvent = e as CustomEvent;
        const task = customEvent.detail;
        if (task) {
            setViewingTask(task);
        }
    };
    window.addEventListener('open-task-detail', handleOpenDetail);
    return () => window.removeEventListener('open-task-detail', handleOpenDetail);
  }, []);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  useEffect(() => {
    if (!data || viewMode !== 'today' || data.journals[currentDate]) {
      return;
    }

    const template = localStorage.getItem('dailyJournalTemplate') || '';
    const newJournal: DailyJournal = {
      date: currentDate,
      lifeLog: template,
      updatedAt: new Date().toISOString(),
    };

    const nextJournals = {
      ...data.journals,
      [currentDate]: newJournal,
    };

    setData((prev) => (
      prev
        ? {
            ...prev,
            journals: nextJournals,
          }
        : prev
    ));
    if (dataRef.current) {
      dataRef.current = {
        ...dataRef.current,
        journals: nextJournals,
      };
    }

    void persistJournalEntry(newJournal).catch((error) => {
      console.error('Failed to initialize today journal', error);
    });
  }, [currentDate, data, persistJournalEntry, viewMode]);

  // Sync viewingTask with data.tasks
  useEffect(() => {
      if (viewingTask && data) {
          const updated = data.tasks.find(t => t.id === viewingTask.id);
          if (updated && updated !== viewingTask) {
              setViewingTask(updated);
          }
      }
  }, [data, viewingTask]);

  useEffect(() => {
    return () => {
      if (journalsUpdateTimer.current) {
        clearTimeout(journalsUpdateTimer.current);
        journalsUpdateTimer.current = null;
      }
      const pendingJournal = pendingJournalSaveRef.current;
      if (!pendingJournal) return;
      pendingJournalSaveRef.current = null;
      void persistJournalEntry(pendingJournal).catch((e) => {
        console.error('Failed to persist journals on unmount', e);
      });
    };
  }, [persistJournalEntry]);

  useEffect(() => {
    const handleFocus = () => {
        // Don't refresh if we're in the middle of processing
        if (isProcessingRef.current) return;
        fetchData();
    };
    window.addEventListener('focus', handleFocus);
    return () => {
        window.removeEventListener('focus', handleFocus);
    };
  }, [fetchData]);

  const scheduleJournalsUpdate = (journal: DailyJournal) => {
    if (journalsUpdateTimer.current) {
      clearTimeout(journalsUpdateTimer.current);
    }
    pendingJournalSaveRef.current = journal;
    journalsUpdateTimer.current = setTimeout(async () => {
      try {
        const pendingJournal = pendingJournalSaveRef.current;
        pendingJournalSaveRef.current = null;
        journalsUpdateTimer.current = null;
        if (!pendingJournal) return;
        await persistJournalEntry(pendingJournal);
      } catch (error) {
        console.error('Failed to update journals:', error);
        message.error('保存失败，请重试');
      }
    }, 400);
  };

  const updateCurrentJournal = (patch: Partial<Pick<DailyJournal, 'lifeLog'>>) => {
    const currentData = dataRef.current;
    if (!currentData) return;
    const currentJournal = currentData.journals[currentDate] || {
      date: currentDate,
      lifeLog: '',
      updatedAt: new Date().toISOString(),
    };
    const nextJournal: DailyJournal = {
      ...currentJournal,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    const updatedJournals = {
      ...currentData.journals,
      [currentDate]: nextJournal
    };
    const nextData = { ...currentData, journals: updatedJournals };
    dataRef.current = nextData;
    setData(nextData);
    scheduleJournalsUpdate(nextJournal);
  };

  const handleLifeLogChange = (val: string) => {
    updateCurrentJournal({ lifeLog: val });
  };

  const handleTaskCheck = async (taskId: string, checked: boolean) => {
    await setTaskCompleted(taskId, checked);

    const latestSnapshot = normalizeDailySummarySnapshot(await getDB());
    setData((prev) => (prev ? { ...prev, ...latestSnapshot } : latestSnapshot));
    dataRef.current = latestSnapshot;
  };

  const ensureExportTargetReady = React.useCallback(async () => {
    if (!dailySummaryExportComponentRef.current) {
      const module = await import('../components/DailySummaryExport');
      dailySummaryExportComponentRef.current = module.default;
    }

    flushSync(() => {
      setShowExportContent(true);
    });

    return waitForExportContainerReady(exportRef, { selector: '#daily-summary-export, [data-testid="daily-summary-export"]' });
  }, []);

  const handleExport = async () => {
    const loadingClose = message.loading ? message.loading('正在生成导出图片…', 0) : null;
    try {
      await authorizeLocalMarkdownMedia(data?.journals[currentDate]?.lifeLog);
      const exportElement = await ensureExportTargetReady();
      const url = await captureElementToPngDataUrl(exportElement, {
        html2canvas: buildExportHtml2CanvasOptions(exportElement),
      });
      const fileName = `LifeManager_DailySummary_${currentDate}.png`;
      
      if (window.electronAPI?.saveImage && window.electronAPI?.selectMedia) {
        const persistExportPath = async (dir: string) => {
          const result = await updateDeviceSettings({
            general: { exportPath: dir },
          });
          setData((prev) => (prev ? { ...prev, settings: result.settings } : prev));
          if (dataRef.current) {
            dataRef.current = { ...dataRef.current, settings: result.settings };
          }
        };

        await runExportWithDefaultPath({
          exportPath: data?.settings?.general?.exportPath,
          confirm: (config) => modal.confirm(config),
          selectFolder: () => window.electronAPI!.selectMedia!({ mode: 'folder' }),
          persistExportPath,
          saveImage: (dataUrl, name, defaultDir) => window.electronAPI!.saveImage!(dataUrl, name, defaultDir),
          notify: (type, msg) => {
            if (type === 'success') message.success(msg);
            if (type === 'error') message.error(msg);
            if (type === 'info') message.info(msg);
          },
          dataUrl: url,
          fileName,
        });
      } else {
        const link = document.createElement('a');
        link.download = fileName;
        link.href = url;
        link.click();
        message.success('导出成功！');
      }
    } catch (err) {
      console.error(err);
      if (err instanceof ExportTooLargeError) {
        message.error(err.message);
      } else {
        message.error('导出失败');
      }
    } finally {
      loadingClose?.();
      flushSync(() => {
        setShowExportContent(false);
      });
    }
  };

  // Derived Data - must be before early return to maintain Hooks order
  const displayRegularTasks = useMemo(() => {
    if (!data) return [];
    return [
      ...data.tasks.filter(
        (task) =>
          task.dateMode !== 'recurring'
          && isRegularTaskVisibleOnDate(task, currentDate),
      ),
      ...resolveTasksForDate(data, currentDate),
    ];
  }, [data, currentDate]);

  const displayProjects = useMemo(() => {
    if (!data) return [];
    return getDailyProjectCollections(data.tasks, currentDate);
  }, [data, currentDate]);

  const displayTasks = useMemo(
    () => [...displayRegularTasks, ...displayProjects],
    [displayProjects, displayRegularTasks],
  );

  const tomorrowTasks = useMemo(() => {
    if (!data) return [];
    const tomorrow = dayjs(currentDate).add(1, 'day').format('YYYY-MM-DD');
    return [
      ...data.tasks.filter((task) => {
        if (task.deletedAt || task.dateMode === 'recurring') return false;
        return task.planDate === tomorrow;
      }),
      ...resolveTasksForDate(data, tomorrow),
    ];
  }, [data, currentDate]);

  const DailySummaryExportComponent = dailySummaryExportComponentRef.current;

  const todayFocusLogs = useMemo(() => {
    if (!data) return [];
    return data.focusLogs
      .filter((log) => log.date === currentDate && isActiveFocusLog(log))
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  }, [data, currentDate]);

  const focusSessionRecordMap = useMemo(() => {
    if (!data) return new Map<string, FocusLog>();

    const grouped = new Map<string, FocusLog[]>();
    data.focusLogs.filter(isActiveFocusLog).forEach((log) => {
      const key = log.sessionId || log.id;
      const existing = grouped.get(key);
      if (existing) {
        existing.push(log);
      } else {
        grouped.set(key, [log]);
      }
    });

    return new Map(
      [...grouped.entries()].map(([key, logs]) => [key, mergeFocusSessionLogs(logs)]),
    );
  }, [data]);

  const todayFocusDisplayEntries = useMemo<FocusDisplayEntry[]>(() => {
    return todayFocusLogs.map((item) => {
      const sessionRecord = focusSessionRecordMap.get(item.sessionId || item.id) || item;
      return {
        item,
        sessionRecord,
        displayLog: {
          ...item,
          startTime: sessionRecord.startTime,
          endTime: sessionRecord.endTime,
        },
      };
    });
  }, [focusSessionRecordMap, todayFocusLogs]);

  const todayFocusDisplayLogs = useMemo(
    () => todayFocusDisplayEntries.map((entry) => entry.displayLog),
    [todayFocusDisplayEntries],
  );

  const totalFocusTime = useMemo(() => {
    return todayFocusLogs.reduce((acc, cur) => acc + cur.duration, 0);
  }, [todayFocusLogs]);

  const todaySleepRecord = useMemo(() => {
    if (!data) return null;
    return data.sleepRecords.find((record) => record.date === currentDate && isActiveSyncEntity(record)) ?? null;
  }, [currentDate, data]);

  const todayDietRecords = useMemo(() => {
    if (!data) return [];
    return data.dietRecords
      .filter((record) => record.date === currentDate && isActiveSyncEntity(record))
      .sort((a, b) => a.time.localeCompare(b.time));
  }, [currentDate, data]);

  const todayWaterRecord = useMemo(() => {
    if (!data) return null;
    return data.waterRecords.find((record) => record.date === currentDate && isActiveSyncEntity(record)) ?? null;
  }, [currentDate, data]);

  const todaySleepQualityLabel = useMemo(() => {
    if (!todaySleepRecord) {
      return null;
    }

    return QUALITY_OPTIONS.find((option) => option.value === todaySleepRecord.quality)?.label ?? null;
  }, [todaySleepRecord]);

  const todayHabitSummary = useMemo(() => {
    if (!data) {
      return {
        completedCount: 0,
        dueCount: 0,
        pendingTitles: [] as string[],
      };
    }

    const dueHabits = data.habits.filter((habit) => isHabitDueOnDate(habit, currentDate));
    const completedCount = dueHabits.filter((habit) => {
      const record = findActiveHabitRecord(data.habitRecords, habit.id, currentDate);
      return record?.completed ?? false;
    }).length;

    return {
      completedCount,
      dueCount: dueHabits.length,
      pendingTitles: dueHabits
        .filter((habit) => {
          const record = findActiveHabitRecord(data.habitRecords, habit.id, currentDate);
          return !(record?.completed ?? false);
        })
        .map((habit) => habit.title),
    };
  }, [currentDate, data]);
  
  const formatDurationText = (minutes: number) => {
    const d = formatDuration(minutes);
    return d.unit === 'h' ? `${d.value}h` : `${d.value}min`;
  };

  const todayStats = useMemo(() => {
    if (!data) return { focus: '0min', words: 0, completion: '0/0', tomorrow: 0 };
    
    // Focus
    const focus = formatDurationText(totalFocusTime);
    
    // Words
    const words = data.journals[currentDate]?.lifeLog?.length || 0;
    
    // Completion
    const completed = displayRegularTasks.filter(t => t.status === 'completed').length;
    const total = displayRegularTasks.length;
    const completion = `${completed}/${total}`;
    
    // Tomorrow
    const tomorrowCount = tomorrowTasks.length;
    
    return { focus, words, completion, tomorrow: tomorrowCount };
  }, [data, currentDate, totalFocusTime, displayRegularTasks, tomorrowTasks]);

  const dailySummaryAIContextSummary = useMemo(() => {
    if (!data) return '';

    return buildDailySummaryAIContextSummary({
      currentDate,
      todayTaskTotal: displayRegularTasks.length,
      todayTaskCompleted: displayRegularTasks.filter((task) => task.status === 'completed').length,
      tomorrowTaskCount: tomorrowTasks.length,
      sleepSummary: todaySleepRecord
        ? {
          bedTime: todaySleepRecord.bedTime,
          wakeTime: todaySleepRecord.wakeTime,
          durationMinutes: todaySleepRecord.duration,
          qualityLabel: todaySleepQualityLabel,
          highlights: [
            todaySleepRecord.tags.length > 0
              ? `标签：${todaySleepRecord.tags.map((tag) => formatAISleepTagLabel(tag)).join(' / ')}`
              : '',
            todaySleepRecord.sleepLatencyMinutes !== undefined
              ? `入睡耗时 ${todaySleepRecord.sleepLatencyMinutes} 分钟`
              : '',
            todaySleepRecord.nightAwakenings !== undefined
              ? `夜醒 ${todaySleepRecord.nightAwakenings} 次`
              : '',
            formatAIWakeEnergyLabel(todaySleepRecord.wakeEnergy)
              ? `起床精力${formatAIWakeEnergyLabel(todaySleepRecord.wakeEnergy)}`
              : '',
            todaySleepRecord.naps && todaySleepRecord.naps.length > 0
              ? `午睡：${todaySleepRecord.naps.slice(0, 2).map((nap) => formatAISleepNapHighlight(nap)).join(' / ')}`
              : '',
          ],
        }
        : null,
      dietSummary: todayDietRecords.length > 0
        ? {
          mealCount: todayDietRecords.length,
          highlights: todayDietRecords.slice(0, 3).map((record) => ({
            title: `${formatAIDietMealLabel(record.type)} ${record.name.trim()}`,
            meta: [
              formatAIDietFeelingLabel(record.feeling) ?? '',
              ...record.tags.slice(0, 2).map((tag) => formatAIDietTagLabel(tag)),
              formatAICurrency(record.cost) ?? '',
            ],
          })),
        }
        : null,
      waterSummary: todayWaterRecord || data.settings?.diet?.dailyWaterGoal
        ? {
          totalAmount: todayWaterRecord?.amount ?? null,
          goalAmount: todayWaterRecord?.goal ?? data.settings?.diet?.dailyWaterGoal ?? null,
          intakeCount: todayWaterRecord?.intakes.filter((intake) => !intake.deletedAt).length ?? null,
        }
        : null,
      focusSummary: todayFocusDisplayLogs.length > 0
        ? {
          totalMinutes: totalFocusTime,
          sessionCount: todayFocusDisplayLogs.length,
          highlights: todayFocusDisplayLogs
            .slice(0, 3)
            .map((log) => log.tag?.trim())
            .filter((tag): tag is string => Boolean(tag)),
        }
        : null,
      habitSummary: todayHabitSummary.dueCount > 0
        ? {
          completedCount: todayHabitSummary.completedCount,
          dueCount: todayHabitSummary.dueCount,
          pendingTitles: todayHabitSummary.pendingTitles,
        }
        : null,
      projectProgressSummary: displayProjects.length > 0
        ? {
          activeCount: displayProjects.length,
          highlights: displayProjects.slice(0, 3).map((project) => project.title),
        }
        : null,
      lifeLogText: data.journals[currentDate]?.lifeLog ?? '',
    });
  }, [
    currentDate,
    data,
    displayProjects,
    displayRegularTasks,
    todayDietRecords,
    todayFocusDisplayLogs,
    todayHabitSummary,
    todaySleepQualityLabel,
    todaySleepRecord,
    todayWaterRecord,
    tomorrowTasks,
    totalFocusTime,
  ]);

  const handleOpenDailySummaryAIAssistant = () => {
    if (!onOpenAIAssistant) {
      return;
    }

    onOpenAIAssistant(buildAIAssistantLaunchRequest('daily-summary', {
      activeDate: currentDate,
      suggestedInput: '',
      contextSummary: dailySummaryAIContextSummary,
      sourceState: {
        activeDate: currentDate,
      },
    }));
  };

  const dailySummaryExportData = useMemo(
    () => (data ? buildDailySummaryExportData(data, currentDate) : null),
    [currentDate, data],
  );

  if (loading || !data) {
      return <div data-testid="daily-summary-initial-surface" className="daily-summary-initial-surface" />;
  }

  const sectionVisibility = {
    ...DEFAULT_DAILY_SUMMARY_SECTIONS,
    ...data.settings?.dailySummary?.sections,
  };
  const gardenLayout = buildDailySummaryGardenLayout(sectionVisibility);
  const hasGoalsCard = sectionVisibility.tasks || sectionVisibility.projectProgress || sectionVisibility.habits;
  const hasTomorrowCard = sectionVisibility.tomorrowTasks;

  const dateControlIndex = viewMode === 'today' ? 0 : viewMode === 'yesterday' ? 1 : 2;
  const greetingMeta = getGreetingMessage(data.settings?.general.username, data.settings, {
    plannedCount: displayRegularTasks.length,
    focusMinutes: totalFocusTime,
  });
  const { title: heroGreetingTitle, subtitle: heroGreetingSubtitle } = splitGreetingText(greetingMeta.greeting);

  const dateControlNode = (
    <div
      data-testid="daily-summary-date-controls"
      className="daily-summary-date-tabs"
      style={{
        '--daily-summary-date-index': dateControlIndex,
        '--daily-summary-date-count': 3,
      } as React.CSSProperties}
    >
      <span
        data-testid="daily-summary-date-slider"
        className="daily-summary-date-tabs__thumb"
        aria-hidden="true"
      />
      <button
        type="button"
        aria-pressed={viewMode === 'today'}
        data-testid="daily-summary-view-today"
        className={`daily-summary-date-tabs__button${viewMode === 'today' ? ' is-active' : ''}`}
        onClick={() => {
          setIsPastPickerOpen(false);
          setViewMode('today');
        }}
      >
        今日
      </button>
      <button
        type="button"
        aria-pressed={viewMode === 'yesterday'}
        data-testid="daily-summary-view-yesterday"
        className={`daily-summary-date-tabs__button${viewMode === 'yesterday' ? ' is-active' : ''}`}
        onClick={() => {
          setIsPastPickerOpen(false);
          setViewMode('yesterday');
        }}
      >
        昨日
      </button>
      <Popover
        open={isPastPickerOpen}
        onOpenChange={(open) => setIsPastPickerOpen(open)}
        trigger="click"
        placement="bottomRight"
        classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}
        content={(
          <div style={{ width: 320 }}>
            <Calendar
              fullscreen={false}
              value={dayjs(viewMode === 'past' ? pastDate : currentDate)}
              onSelect={(d) => {
                const selected = d;
                const today = dayjs();
                const yesterday = dayjs().subtract(1, 'day');

                if (selected.isSame(today, 'day')) {
                  setViewMode('today');
                } else if (selected.isSame(yesterday, 'day')) {
                  setViewMode('yesterday');
                } else {
                  setPastDate(selected.format('YYYY-MM-DD'));
                  setViewMode('past');
                }
                setIsPastPickerOpen(false);
              }}
            />
          </div>
        )}
      >
        <button
          type="button"
          aria-pressed={viewMode === 'past'}
          aria-expanded={isPastPickerOpen}
          data-testid="daily-summary-view-past"
          className={`daily-summary-date-tabs__button${viewMode === 'past' ? ' is-active' : ''}`}
          onClick={() => {
            setIsPastPickerOpen(true);
          }}
        >
          自选
        </button>
      </Popover>
    </div>
  );

  const topBarControlsColumnStyle = {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 8,
    maxWidth: '100%',
  } satisfies React.CSSProperties;

  const topBarPrimaryControlsStyle = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    flexWrap: 'wrap',
    maxWidth: '100%',
  } satisfies React.CSSProperties;

  const topBarJournalLibraryEntryButtonStyle = {
    height: 42,
    paddingInline: 16,
    borderRadius: 999,
    border: '1px solid var(--daily-summary-garden-button-subtle-border)',
    background: 'var(--daily-summary-garden-button-subtle-bg)',
    color: 'var(--daily-summary-garden-button-subtle-text)',
    fontWeight: 600,
    boxShadow: '0 8px 20px rgba(90, 105, 73, 0.12)',
  } satisfies React.CSSProperties;

  const topBarAIAssistantEntryButtonStyle = {
    height: 42,
    paddingInline: 16,
    borderRadius: 999,
    border: '1px solid var(--daily-summary-garden-button-subtle-border)',
    background: 'var(--daily-summary-garden-button-subtle-bg)',
    color: 'var(--daily-summary-garden-button-subtle-text)',
    fontWeight: 700,
    boxShadow: '0 8px 20px rgba(90, 105, 73, 0.12)',
  } satisfies React.CSSProperties;

  const heroMetaNode = (
    <div className="daily-summary-hero-meta-row">
      <div className="daily-summary-hero-meta-row__date">
        <CalendarOutlined />
        <span>{formatDate(dayjs(currentDate), data?.settings)} {formatWeekday(dayjs(currentDate))}</span>
      </div>
      <div className="daily-summary-hero-meta-row__divider" />
      <Space size={18} wrap>
        <span>专注: {todayStats.focus}</span>
        <span>记录: {todayStats.words}字</span>
        <span>完成: {todayStats.completion}</span>
        <span>计划: {todayStats.tomorrow}个</span>
      </Space>
    </div>
  );

  const heroControlsNode = (
    <div style={topBarControlsColumnStyle}>
      <div
        data-testid="daily-summary-topbar-primary-controls"
        style={topBarPrimaryControlsStyle}
      >
        {dateControlNode}
        <Button
          data-testid="daily-summary-topbar-ai-button"
          type="default"
          size="middle"
          shape="round"
          icon={<SmileOutlined />}
          disabled={!onOpenAIAssistant}
          style={topBarAIAssistantEntryButtonStyle}
          onClick={handleOpenDailySummaryAIAssistant}
        >
          {dailySummaryAiEntryUi.entryButtonLabel}
        </Button>
        <Button
          data-testid="daily-summary-topbar-journal-button"
          type="default"
          size="middle"
          shape="round"
          style={topBarJournalLibraryEntryButtonStyle}
          onClick={() => onNavigate?.('10')}
        >
          查看日记库
        </Button>
        <Button
          data-testid="daily-summary-export-button"
          type="primary"
          icon={<ExportOutlined />}
          onClick={handleExport}
          size="middle"
          shape="round"
          style={{
            height: 42,
            padding: '0 18px',
            border: '1px solid var(--daily-summary-garden-button-solid)',
            background: 'var(--daily-summary-garden-button-solid)',
            color: 'var(--daily-summary-garden-button-solid-text)',
            fontWeight: 700,
            boxShadow: '0 10px 24px rgba(74, 91, 58, 0.18)',
          }}
        >
          导出图片
        </Button>
      </div>
    </div>
  );

  const sleepTagLabels = todaySleepRecord?.tags.slice(0, 2).map(formatAISleepTagLabel) ?? [];
  const waterSummaryText = todayWaterRecord
    ? `${todayWaterRecord.amount} / ${todayWaterRecord.goal} ml`
    : '暂无记录';
  const latestDietRecord = todayDietRecords[todayDietRecords.length - 1] ?? null;
  const dietMealSummary = latestDietRecord
    ? `${formatAIDietMealLabel(latestDietRecord.type)} · ${latestDietRecord.name.trim() || '未命名餐次'}`
    : todayDietRecords.length > 0
      ? `已记录 ${todayDietRecords.length} 餐`
      : '暂无饮食记录';

  const sleepCardNode = sectionVisibility.sleep ? (
    <DailySummaryGardenPanel
      slot="sleep"
      panelTestId="daily-summary-sleep-panel"
      bodyTestId="daily-summary-sleep-body"
      bodyClassName="daily-summary-garden-panel__body--compact daily-summary-garden-panel__body--sleep"
      title={(
        <div className="daily-summary-garden-panel__title">
          <MoonOutlined style={{ color: 'var(--daily-summary-garden-accent)' }} />
          <span>昨夜睡眠</span>
        </div>
      )}
      actions={(
        <Tooltip title="进入健康记录">
          <Button
            type="text"
            size="small"
            aria-label="进入睡眠记录"
            icon={<RightOutlined />}
            onClick={() => onNavigate?.('8')}
          />
        </Tooltip>
      )}
    >
      <div className={`daily-summary-sleep-card ${todaySleepRecord ? 'daily-summary-sleep-card--filled' : 'daily-summary-sleep-card--empty-state'}`}>
        {todaySleepRecord ? (
          <>
            <div className="daily-summary-sleep-card__main">
              <div className="daily-summary-sleep-card__duration">
                {formatCompactMinutes(todaySleepRecord.duration)}
              </div>
              {todaySleepQualityLabel ? (
                <span className="daily-summary-sleep-card__quality">{todaySleepQualityLabel}</span>
              ) : null}
            </div>
            <div className="daily-summary-sleep-card__times">
              <span>入睡 {todaySleepRecord.bedTime}</span>
              <span>起床 {todaySleepRecord.wakeTime}</span>
            </div>
            {sleepTagLabels.length > 0 ? (
              <div className="daily-summary-sleep-card__tags">
                {sleepTagLabels.map((tag) => (
                  <span key={tag} className="daily-summary-compact-tag">{tag}</span>
                ))}
              </div>
            ) : null}
          </>
        ) : (
          <div className="daily-summary-sleep-card__empty">
            <div className="daily-summary-sleep-card__empty-visual" aria-hidden="true" />
            <div className="daily-summary-sleep-card__empty-copy">昨晚睡得好吗？记录睡眠开启活力一天</div>
            <Button
              type="primary"
              size="small"
              shape="round"
              onClick={() => onNavigate?.('8')}
            >
              记录睡眠
            </Button>
          </div>
        )}
      </div>
    </DailySummaryGardenPanel>
  ) : null;

  const dietCardNode = sectionVisibility.diet ? (
    <DailySummaryGardenPanel
      slot="diet"
      panelTestId="daily-summary-diet-panel"
      bodyTestId="daily-summary-diet-body"
      bodyClassName="daily-summary-garden-panel__body--compact daily-summary-garden-panel__body--diet"
      title={(
        <div className="daily-summary-garden-panel__title">
          <CoffeeOutlined style={{ color: 'var(--daily-summary-garden-accent)' }} />
          <span>今日饮食</span>
        </div>
      )}
      actions={(
        <Tooltip title="进入健康记录">
          <Button
            type="text"
            size="small"
            aria-label="进入饮食记录"
            icon={<RightOutlined />}
            onClick={() => onNavigate?.('8')}
          />
        </Tooltip>
      )}
    >
      <div className="daily-summary-diet-card">
        <div className="daily-summary-diet-card__water">
          <span className="daily-summary-diet-card__water-label">饮水</span>
          <span className="daily-summary-diet-card__water-value">{waterSummaryText}</span>
        </div>
        <div className="daily-summary-diet-card__meal">
          <span className="daily-summary-diet-card__meal-count">
            {todayDietRecords.length > 0 ? `${todayDietRecords.length} 餐` : '未记录'}
          </span>
          <span className="daily-summary-diet-card__meal-title">{dietMealSummary}</span>
        </div>
        <Button
          type="link"
          size="small"
          className="daily-summary-diet-card__entry"
          onClick={() => onNavigate?.('8')}
        >
          去补充
        </Button>
      </div>
    </DailySummaryGardenPanel>
  ) : null;

  const focusCardNode = sectionVisibility.focus ? (
    <DailySummaryGardenPanel
      slot="focus"
      panelTestId="daily-summary-focus-panel"
      bodyTestId="daily-summary-focus-body"
      title={(
        <div className="daily-summary-garden-panel__title">
          <ClockCircleOutlined style={{ color: 'var(--daily-summary-garden-accent)' }} />
          <span>今日专注</span>
        </div>
      )}
      actions={allowManualFocusEntry ? (
        <Button
          type="default"
          size="small"
          shape="round"
          icon={<PlusCircleOutlined />}
          onClick={() => setIsManualModalVisible(true)}
          style={{
            color: 'var(--daily-summary-garden-button-subtle-text)',
            borderColor: 'var(--daily-summary-garden-button-subtle-border)',
            background: 'var(--daily-summary-garden-button-subtle-bg)',
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          补录
        </Button>
      ) : null}
      bodyClassName="daily-summary-garden-panel__body--focus"
    >
      <div className="daily-summary-focus-card">
        {todayFocusDisplayEntries.length > 0 ? (
          <>
            <div className="daily-summary-focus-card__compact-summary">
              <div className="daily-summary-focus-card__compact-caption">今日总专注</div>
              <div className="daily-summary-focus-card__compact-value">
                {(() => {
                  const d = formatDuration(totalFocusTime);
                  if (d.unit === 'h') {
                    return (
                      <>
                        <span className="daily-summary-focus-card__compact-value-number">{d.value}</span>
                        <span className="daily-summary-focus-card__compact-value-unit">小时</span>
                      </>
                    );
                  }
                  if (d.value.includes('h ')) {
                    const [h, m] = d.value.split('h ');
                    return (
                      <>
                        <span className="daily-summary-focus-card__compact-value-number">{h}</span>
                        <span className="daily-summary-focus-card__compact-value-unit">小时</span>
                        <span className="daily-summary-focus-card__compact-value-number" style={{ marginLeft: 6 }}>{m}</span>
                        <span className="daily-summary-focus-card__compact-value-unit">分钟</span>
                      </>
                    );
                  }
                  return (
                    <>
                      <span className="daily-summary-focus-card__compact-value-number">{d.value}</span>
                      <span className="daily-summary-focus-card__compact-value-unit">分钟</span>
                    </>
                  );
                })()}
              </div>
            </div>
            <div
              className={`daily-summary-focus-card__list ${focusListScrollbar.scrollbarClassName}`}
              onScroll={focusListScrollbar.handleScroll}
            >
              {todayFocusDisplayEntries.map(({ item, sessionRecord, displayLog }) => (
                <button
                  key={item.id}
                  type="button"
                  className="daily-summary-focus-card__list-item"
                  onClick={() => {
                    setSelectedFocusLog(sessionRecord);
                    setIsFocusDetailVisible(true);
                  }}
                >
                  <div className="daily-summary-focus-card__list-copy">
                    <Tag color="blue">
                      {formatTimeRange(displayLog.startTime, displayLog.endTime, data?.settings)}
                    </Tag>
                    <span className="daily-summary-focus-card__list-title">{item.tag}</span>
                  </div>
                  <span className="daily-summary-focus-card__list-duration">
                    {formatDurationText(item.duration)}
                  </span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="daily-summary-focus-card__summary">
              <div className="daily-summary-focus-card__value">
                {(() => {
                  const d = formatDuration(totalFocusTime);
                  if (d.unit === 'h') {
                    return (
                      <>
                        <span className="daily-summary-focus-card__value-number">{d.value}</span>
                        <span className="daily-summary-focus-card__value-unit">H</span>
                      </>
                    );
                  }
                  if (d.value.includes('h ')) {
                    const [h, m] = d.value.split('h ');
                    return (
                      <span className="daily-summary-focus-card__value-pair">
                        <span>
                          <span className="daily-summary-focus-card__value-number daily-summary-focus-card__value-number--split">{h}</span>
                          <span className="daily-summary-focus-card__value-unit daily-summary-focus-card__value-unit--split">小时</span>
                        </span>
                        <span>
                          <span className="daily-summary-focus-card__value-number daily-summary-focus-card__value-number--split">{m}</span>
                          <span className="daily-summary-focus-card__value-unit daily-summary-focus-card__value-unit--split">分钟</span>
                        </span>
                      </span>
                    );
                  }
                  return (
                    <>
                      <span className="daily-summary-focus-card__value-number">{d.value}</span>
                      <span className="daily-summary-focus-card__value-unit">分钟</span>
                    </>
                  );
                })()}
              </div>
              <div className="daily-summary-focus-card__caption">今日总专注时长</div>
            </div>
            <div
              data-testid="daily-summary-focus-empty-state"
              className="daily-summary-focus-card__empty"
            >
              <div>暂无专注记录，</div>
              <div>开始学习吧！</div>
            </div>
          </>
        )}
      </div>
    </DailySummaryGardenPanel>
  ) : null;

  const journalCardNode = sectionVisibility.journal ? (
    <DailySummaryGardenPanel
      slot="journal"
      panelTestId="daily-summary-journal-panel"
      headerTestId="daily-summary-journal-header"
      titleWrapTestId="daily-summary-journal-title-wrap"
      actionsTestId="daily-summary-journal-actions"
      bodyClassName="daily-summary-garden-panel__body--journal"
      title={(
        <div className="daily-summary-garden-panel__title">
          <SmileOutlined style={{ color: 'var(--daily-summary-garden-accent)' }} />
          <span>今日记录</span>
        </div>
      )}
      actions={(
        <>
          <Tooltip title="清空内容">
            <Button
              type="text"
              size="small"
              icon={<DeleteOutlined />}
              onClick={handleClearContent}
            />
          </Tooltip>
          <Tooltip title="模板设置">
            <Button
              type="text"
              size="small"
              icon={<SettingOutlined />}
              onClick={() => setIsTemplateModalVisible(true)}
            />
          </Tooltip>
          <Tooltip title={editorToolbarCollapsed ? '展开工具栏' : '收起工具栏'}>
            <Button
              type="text"
              size="small"
              icon={editorToolbarCollapsed ? <DownOutlined /> : <UpOutlined />}
              onClick={toggleEditorToolbar}
            />
          </Tooltip>
        </>
      )}
    >
      <div className="daily-summary-journal-card">
        <style>
          {`
            .daily-summary-journal-editor .block-editor-container {
              border: none !important;
              border-radius: 0 !important;
              overflow: hidden !important;
              background: transparent !important;
              box-shadow: none !important;
              height: 100% !important;
              display: flex !important;
              flex-direction: column !important;
            }
            .daily-summary-journal-editor .block-editor-toolbar {
              transition: height 0.15s ease, opacity 0.15s ease, overflow 0.15s ease;
              overflow: hidden;
              height: ${editorToolbarCollapsed ? '0 !important' : 'auto'};
              opacity: ${editorToolbarCollapsed ? '0' : '1'};
              padding: ${editorToolbarCollapsed ? '0 !important' : '4px 6px !important'};
              border-bottom: ${editorToolbarCollapsed ? 'none !important' : '1px solid rgba(213, 219, 189, 0.92)'};
              display: ${editorToolbarCollapsed ? 'none !important' : 'flex'};
              gap: 2px !important;
              flex-wrap: nowrap !important;
              background: rgba(255, 255, 255, 0.35) !important;
            }
            .daily-summary-journal-editor .block-editor-toolbar .ant-btn-sm {
              width: 22px !important;
              min-width: 22px !important;
              height: 22px !important;
              padding: 0 !important;
              font-size: 11px !important;
              line-height: 20px !important;
              border-radius: 7px !important;
            }
            .daily-summary-journal-editor .block-editor-toolbar .ant-btn-sm .anticon {
              font-size: 12px !important;
            }
            .daily-summary-journal-editor .block-editor-content {
              min-height: 0 !important;
              padding: calc(var(--daily-summary-scroll-fade-size, 18px) + 8px) 0 24px !important;
              background: transparent !important;
              flex: 1 1 auto !important;
              overflow: auto !important;
              box-sizing: border-box !important;
              position: relative !important;
            }
            .daily-summary-journal-editor .block-editor-content .mdxeditor-content-editable {
              min-height: 100% !important;
            }
            .daily-summary-journal-editor .block-editor-content::before {
              content: attr(data-placeholder);
              position: absolute;
              left: 50%;
              top: 42%;
              transform: translate(-50%, -50%);
              width: min(320px, calc(100% - 32px));
              max-width: calc(100% - 32px);
              color: var(--daily-summary-garden-text-muted);
              pointer-events: none;
              font-style: normal;
              font-size: clamp(15px, 1.1vw, 17px);
              line-height: 1.7;
              letter-spacing: 0.02em;
              text-align: center;
              opacity: 0;
              white-space: normal;
              overflow-wrap: break-word;
              text-wrap: balance;
              z-index: 10;
              transition: opacity 0.18s ease;
            }
            .daily-summary-journal-editor .block-editor-content:has(.block-item:first-child .block-content-editable[data-empty="true"])::before {
              opacity: 0.92;
            }
            .daily-summary-journal-editor .block-editor-content .block-item:first-child .block-content-editable[data-empty="true"]::before {
              content: none;
            }
            .daily-summary-journal-editor .ProseMirror,
            .daily-summary-journal-editor .block-content-editable,
            .daily-summary-journal-editor .block-editor-container,
            .daily-summary-journal-editor .block-editor-content {
              background: transparent !important;
            }
          `}
        </style>
        <div className="daily-summary-journal-editor-shell">
          <div className="daily-summary-journal-editor">
            <Suspense
              fallback={(
                <div
                  data-testid="daily-summary-markdown-editor-loading"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minHeight: '100%',
                    color: 'var(--daily-summary-garden-text-muted)',
                  }}
                >
                  正在准备今日记录编辑器…
                </div>
              )}
            >
              <MarkdownEditor
                value={data.journals[currentDate]?.lifeLog || ''}
                onChange={(val) => handleLifeLogChange(val || '')}
                placeholder="记录今天发生的趣事、感悟..."
                height="100%"
                preview="live"
                focusToEndOnContainerClick
              />
            </Suspense>
          </div>
        </div>
      </div>
    </DailySummaryGardenPanel>
  ) : null;

  const goalsCardNode = hasGoalsCard ? (
    <DailySummaryGardenPanel
      slot="goals"
      panelTestId="daily-summary-goals-panel"
      title={(
        <div className="daily-summary-garden-panel__title">
          <CheckCircleOutlined style={{ color: 'var(--daily-summary-garden-accent)' }} />
          <span>今日目标</span>
        </div>
      )}
      actions={(
        <Tooltip title="添加任务">
          <Button
            type="text"
            size="small"
            icon={<PlusCircleOutlined />}
            onClick={() => {
              setEditingTask(null);
              setIsTaskEditModalVisible(true);
            }}
          />
        </Tooltip>
      )}
      bodyClassName="daily-summary-garden-panel__body--scroll"
    >
      <div
        className={`daily-summary-goals-card ${goalsScrollbar.scrollbarClassName}`}
        onScroll={goalsScrollbar.handleScroll}
      >
        {sectionVisibility.tasks ? (
          <section className="daily-summary-goals-card__section">
            <div className="daily-summary-goals-card__section-title">
              <CheckCircleOutlined style={{ color: '#22c58b' }} />
              <span>待办清单</span>
            </div>
            <div className="daily-summary-goals-card__section-content">
              {displayRegularTasks.length > 0 ? (
                displayRegularTasks.map((item) => (
                  <div key={item.id} className="daily-summary-goals-card__task-row">
                    <div className="daily-summary-goals-card__task-main">
                      <Checkbox
                        checked={item.status === 'completed'}
                        onChange={(e) => handleTaskCheck(item.id, e.target.checked)}
                        style={{ marginTop: 2, flexShrink: 0 }}
                      />
                      <button
                        type="button"
                        className="daily-summary-goals-card__task-title"
                        data-completed={item.status === 'completed' ? 'true' : 'false'}
                        onClick={() => setViewingTask(item)}
                      >
                        {item.title}
                      </button>
                    </div>
                    <div className="daily-summary-goals-card__task-actions">
                      <Tooltip title="查看详情">
                        <Button
                          type="text"
                          size="small"
                          icon={<InfoCircleOutlined style={{ color: 'var(--color-text-tertiary)' }} />}
                          onClick={() => {
                            setViewingTask(item);
                          }}
                        />
                      </Tooltip>
                      <Tooltip title="开始专注">
                        <Button
                          type="text"
                          size="small"
                          icon={<PlayCircleFilled style={{ color: 'var(--daily-summary-garden-accent)' }} />}
                          onClick={() => {
                            if (localStorage.getItem('focus_active') === '1') {
                              message.warning('请先结束当前专注');
                              return;
                            }
                            window.dispatchEvent(new CustomEvent('start-focus-task', { detail: item }));
                          }}
                        />
                      </Tooltip>
                    </div>
                  </div>
                ))
              ) : (
                <div className="daily-summary-goals-card__empty-block">
                  <span>还没有待办任务，先种下一件今天要完成的小事。</span>
                  <Button
                    type="default"
                    size="small"
                    shape="round"
                    icon={<PlusCircleOutlined />}
                    onClick={() => {
                      setEditingTask(null);
                      setIsTaskEditModalVisible(true);
                    }}
                  >
                    新建任务
                  </Button>
                </div>
              )}
            </div>
          </section>
        ) : null}

        {sectionVisibility.projectProgress ? (
          <section className="daily-summary-goals-card__section">
            <div className="daily-summary-goals-card__section-title">
              <RiseOutlined style={{ color: '#5d8df4' }} />
              <span>项目进度</span>
            </div>
            <div className="daily-summary-goals-card__section-content">
              {displayProjects.length > 0 ? (
                displayProjects.map((item) => (
                  <ProgressTaskItem
                    key={item.id}
                    task={item}
                    onUpdate={fetchData}
                    onStartFocus={(task) => {
                      if (localStorage.getItem('focus_active') === '1') {
                        message.warning('请先结束当前专注');
                        return;
                      }
                      window.dispatchEvent(new CustomEvent('start-focus-task', { detail: task }));
                    }}
                  />
                ))
              ) : (
                <div className="daily-summary-goals-card__inline-tip">暂无进行中的子项目</div>
              )}
            </div>
          </section>
        ) : null}

        {sectionVisibility.habits ? (
          <section className="daily-summary-goals-card__section">
            <div className="daily-summary-goals-card__section-title">
              <FireOutlined style={{ color: '#f5a623' }} />
              <span>习惯打卡</span>
            </div>
            <div className="daily-summary-goals-card__section-content">
              {data.habits.filter((item) => isHabitDueOnDate(item, currentDate)).length > 0 ? (
                data.habits.map((item: Habit) => {
                  const todayRecord = findActiveHabitRecord(data.habitRecords, item.id, currentDate);
                  const current = todayRecord?.value || 0;
                  const isCompleted = todayRecord?.completed || false;
                  const percent = Math.min(100, Math.round((current / item.goal) * 100));
                  const isDue = isHabitDueOnDate(item, currentDate);

                  if (!isDue) {
                    return null;
                  }

                  return (
                    <div key={item.id} className="daily-summary-goals-card__habit-row">
                      <div className="daily-summary-goals-card__habit-top">
                        <button
                          type="button"
                          className="daily-summary-goals-card__habit-title"
                          data-completed={isCompleted ? 'true' : 'false'}
                          onClick={async () => {
                            if (item.type === 'boolean') {
                              const newValue = isCompleted ? 0 : item.goal;
                              await persistHabitValue(item, newValue, todayRecord?.id);
                            }
                          }}
                        >
                          {item.title}
                        </button>
                        <div className="daily-summary-goals-card__habit-actions">
                          <span className="daily-summary-goals-card__habit-count">{current}/{item.goal} {item.unit}</span>
                          {item.type === 'boolean' ? (
                            <Button
                              type={isCompleted ? 'primary' : 'default'}
                              size="small"
                              shape="circle"
                              icon={<CheckCircleOutlined />}
                              onClick={async (e) => {
                                e.stopPropagation();
                                const newValue = isCompleted ? 0 : item.goal;
                                await persistHabitValue(item, newValue, todayRecord?.id);
                              }}
                            />
                          ) : null}
                          {item.type === 'count' ? (
                            <Button
                              type="text"
                              size="small"
                              icon={<PlusCircleOutlined />}
                              onClick={async (e) => {
                                e.stopPropagation();
                                const newValue = current + 1;
                                await persistHabitValue(item, newValue, todayRecord?.id);
                              }}
                            />
                          ) : null}
                          {item.type === 'time' ? (
                            <Button
                              type="text"
                              size="small"
                              icon={<PlayCircleFilled style={{ color: 'var(--daily-summary-garden-accent)' }} />}
                              onClick={() => {
                                if (localStorage.getItem('focus_active') === '1') {
                                  message.warning('请先结束当前专注');
                                  return;
                                }
                                window.dispatchEvent(new CustomEvent('start-focus-habit', { detail: item }));
                              }}
                            />
                          ) : null}
                        </div>
                      </div>
                      <Progress percent={percent} size="small" strokeColor={item.color || '#f5a623'} showInfo={false} />
                    </div>
                  );
                })
              ) : (
                <div className="daily-summary-goals-card__inline-tip">今日暂无计时习惯</div>
              )}
            </div>
          </section>
        ) : null}
      </div>
    </DailySummaryGardenPanel>
  ) : null;

  const tomorrowCardNode = hasTomorrowCard ? (
    <DailySummaryGardenPanel
      slot="tomorrow"
      panelTestId="daily-summary-tomorrow-panel"
      headerTestId="daily-summary-tomorrow-header"
      titleWrapTestId="daily-summary-tomorrow-title-wrap"
      actionsTestId="daily-summary-tomorrow-actions"
      bodyClassName="daily-summary-garden-panel__body--scroll"
      title={(
        <div className="daily-summary-garden-panel__title">
          <CalendarOutlined style={{ color: 'var(--daily-summary-garden-accent)' }} />
          <span>明日计划</span>
        </div>
      )}
      actions={(
        <Button
          type="primary"
          size="small"
          shape="round"
          icon={<PlusCircleOutlined />}
          onClick={() => setIsPlanningModalVisible(true)}
        >
          开始计划
        </Button>
      )}
    >
      <div
        className={`daily-summary-tomorrow-card ${tomorrowScrollbar.scrollbarClassName}`}
        onScroll={tomorrowScrollbar.handleScroll}
      >
        {tomorrowTasks.length > 0 ? (
          tomorrowTasks.map((item) => (
            <div
              key={item.id}
              role="button"
              tabIndex={0}
              className="daily-summary-tomorrow-card__item"
              onClick={() => {
                setViewingTask(item);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setViewingTask(item);
                }
              }}
            >
              <span className="daily-summary-tomorrow-card__dot" />
              <span className="daily-summary-tomorrow-card__title">{item.title}</span>
              <Button
                type="text"
                size="small"
                icon={<InfoCircleOutlined style={{ color: 'var(--color-text-tertiary)', fontSize: 12 }} />}
                onClick={(e) => {
                  e.stopPropagation();
                  setViewingTask(item);
                }}
              />
            </div>
          ))
        ) : (
          <div className="daily-summary-tomorrow-card__empty">
            <div className="daily-summary-tomorrow-card__empty-copy">暂无明日计划</div>
            <div className="daily-summary-tomorrow-card__empty-subtitle">先给明天留下一颗计划的种子。</div>
          </div>
        )}
      </div>
    </DailySummaryGardenPanel>
  ) : null;

  const gardenCards: Partial<Record<DailySummaryGardenCardKey, React.ReactNode>> = {
    sleep: sleepCardNode,
    focus: focusCardNode,
    diet: dietCardNode,
    journal: journalCardNode,
    goals: goalsCardNode,
    tomorrow: tomorrowCardNode,
  };

  return (
    <div
      ref={pageRef}
      data-testid="daily-summary-scroll-container"
      className={pageScrollbar.scrollbarClassName}
      onScroll={pageScrollbar.handleScroll}
      style={layout === 'home' ? {
        minHeight: '100%',
        height: 'auto',
        display: 'block',
        overflow: 'visible',
        padding: 0,
        boxSizing: 'border-box',
      } : {
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflow: 'hidden',
        padding: 0,
        boxSizing: 'border-box',
      }}
    >
      {layout === 'home' ? (
        <HomeDailySummaryPage
          data={data}
          currentDate={currentDate}
          viewMode={viewMode}
          pastDate={pastDate}
          greetingTitle={heroGreetingTitle}
          quote={quote}
          sectionVisibility={sectionVisibility}
          allowManualFocusEntry={allowManualFocusEntry}
          onSelectToday={() => setViewMode('today')}
          onSelectYesterday={() => setViewMode('yesterday')}
          onSelectPast={(date) => {
            setPastDate(date);
            setViewMode('past');
          }}
          onNavigate={onNavigate}
          onToggleTask={(taskId, completed) => {
            void handleTaskCheck(taskId, completed);
          }}
          onOpenTask={(task) => setViewingTask(task)}
          onAddTask={() => {
            setEditingTask(null);
            setIsTaskEditModalVisible(true);
          }}
          onSetHabitValue={(habit, value, recordId) => {
            void persistHabitValue(habit, value, recordId);
          }}
          onStartHabitFocus={handleStartHabitFocus}
          onOpenFocusRecord={() => setIsManualModalVisible(true)}
          onExportJournal={handleExport}
          onClearJournal={handleClearContent}
          onOpenJournalTemplate={() => setIsTemplateModalVisible(true)}
          onJournalChange={handleLifeLogChange}
          onFlushJournalSave={flushJournalSave}
        />
      ) : (
        <DailySummaryGardenScene
          heroTitle={heroGreetingTitle}
          heroSubtitle={heroGreetingSubtitle || undefined}
          heroQuote={`“${quote}”`}
          heroMeta={heroMetaNode}
          heroControls={heroControlsNode}
          columns={gardenLayout.columns}
          cards={gardenCards}
          decorVisibility={{
            focus: todayFocusDisplayEntries.length === 0,
          }}
        />
      )}
      
      <Suspense fallback={null}>
        {isManualModalVisible ? (
          <SupplementaryFocusModal
            visible={isManualModalVisible}
            onCancel={() => setIsManualModalVisible(false)}
            onSuccess={() => {
                setIsManualModalVisible(false);
                fetchData();
            }}
          />
        ) : null}

        {isPlanningModalVisible ? (
          <TomorrowPlanningModal
            visible={isPlanningModalVisible}
            onCancel={() => {
                setIsPlanningModalVisible(false);
                fetchData();
            }}
            onSuccess={() => {
                setIsPlanningModalVisible(false);
                fetchData();
            }}
          />
        ) : null}

        {isTaskEditModalVisible ? (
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
                fetchData();
            }}
            initialDate={currentDate}
          />
        ) : null}

        {viewingTask ? (
          isProjectTask(viewingTask) ? (
            <ProgressTaskInfoModal
              open={!!viewingTask}
              task={viewingTask}
              todayDate={currentDate}
              onClose={() => setViewingTask(null)}
              onEdit={(t) => {
                setViewingTask(null);
                setEditingTask(t);
                setIsTaskEditModalVisible(true);
              }}
              onChanged={() => {
                fetchData();
              }}
            />
          ) : (
            <TaskInfoModal
              open={!!viewingTask}
              task={viewingTask}
              todayDate={currentDate}
              onClose={() => setViewingTask(null)}
              onEdit={(t) => {
                setViewingTask(null);
                setEditingTask(t);
                setIsTaskEditModalVisible(true);
              }}
              onChanged={() => {
                fetchData();
              }}
            />
          )
        ) : null}

        {isFocusDetailVisible ? (
          <FocusRecordDetailModal
            visible={isFocusDetailVisible}
            record={selectedFocusLog}
            onCancel={() => {
                setIsFocusDetailVisible(false);
                setSelectedFocusLog(null);
            }}
            onSuccess={() => {
                setIsFocusDetailVisible(false);
                setSelectedFocusLog(null);
                fetchData();
            }}
          />
        ) : null}
      </Suspense>

      <GreenhouseModal
        title="今日记录模板设置"
        open={isTemplateModalVisible}
        subtitle="新的一天开始时自动填充"
        onClose={() => setIsTemplateModalVisible(false)}
        kind="form"
        size="wide"
        width={800}
        fixedFooter
        closeLabel="关闭今日记录模板设置"
        dataTestId="daily-summary-template-greenhouse-modal"
        footer={[
          <Button key="cancel" onClick={() => setIsTemplateModalVisible(false)}>
            取消
          </Button>,
          <Button key="save" type="primary" onClick={handleSaveTemplate}>
            保存
          </Button>,
        ]}
      >
        <div className="greenhouse-modal-form-stack">
        <section className="greenhouse-modal-section-card">
            <Text type="secondary">在此设置今日记录的默认模板。新的一天开始时，今日记录将自动填充此内容。</Text>
        </section>
        <section className="greenhouse-modal-section-card">
        <div className="greenhouse-modal-field-preview" style={{ overflow: 'hidden' }}>
            <Suspense
              fallback={(
                <div
                  data-testid="daily-summary-template-editor-loading"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    height: 400,
                    color: 'var(--daily-summary-garden-text-muted)',
                  }}
                >
                  <PageLoadingState size={32} />
                </div>
              )}
            >
              <MarkdownEditor
                  value={templateContent}
                  onChange={(val) => setTemplateContent(val || '')}
                  placeholder="输入Markdown格式的模板内容..."
                  height={400}
                  preview="live"
              />
            </Suspense>
        </div>
        </section>
        </div>
      </GreenhouseModal>

      {/* Hidden Export Component */}
      {showExportContent && dailySummaryExportData && DailySummaryExportComponent && (
        <div
          data-export-capture-host="true"
          style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: 1600 }}
        >
          <div ref={exportRef} style={{ width: '100%' }}>
              <DailySummaryExportComponent
                  {...dailySummaryExportData}
                  theme={currentTheme}
              />
          </div>
        </div>
      )}
    </div>
  );
};

export default DailySummary;
