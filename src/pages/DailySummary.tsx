import React, { Suspense, lazy, useEffect, useState, useRef, useMemo } from 'react';
import { App } from 'antd';
import { DSButton } from '../components/design-system';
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
import { getGreetingMessage } from '../utils/timeUtils';
import { findActiveHabitRecord, isActiveFocusLog, isActiveSyncEntity } from '../utils/syncFilters';
import { useDailyQuote } from '../hooks/useAphorism';
import { useTransientScrollbar } from '../hooks/useTransientScrollbar';
import { useTheme } from '../context/ThemeContext';
import { runExportWithDefaultPath } from '../utils/defaultExportPathFlow';
import { buildExportHtml2CanvasOptions, captureElementToPngDataUrl, ExportTooLargeError } from '../utils/exportCapture';
import { waitForExportContainerReady } from '../utils/exportRender';
import { buildDailySummaryExportData } from '../utils/dailySummaryExport';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../shared/settings';
import { isHabitDueOnDate } from './home/homeModel';
import HomeDailySummaryPage from './home/HomeDailySummaryPage';
import { formatLogicalDate, resolveLogicalDate } from '../utils/logicalDate';
import type {
  AIAssistantDailySummarySourceState,
  AIAssistantLaunchRequest,
} from '../types/ai';

import { PaperModal } from '../components/paper';
import PageLoadingState from '../components/PageLoadingState';

dayjs.locale('zh-cn');

const MarkdownEditor = lazy(() => import('../components/MarkdownEditor'));


const SupplementaryFocusModal = lazy(() => import('../components/SupplementaryFocusModal'));
const TomorrowPlanningModal = lazy(() => import('../components/TomorrowPlanningModal'));
const TaskEditModal = lazy(() => import('../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../components/ProgressTaskInfoModal'));
const FocusRecordDetailModal = lazy(() => import('../components/FocusRecordDetailModal'));

interface DailySummaryProps {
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
  dayStartHour = 0,
  now: dayjs.ConfigType = Date.now(),
): 'today' | 'yesterday' | 'past' => {
  const today = formatLogicalDate(now, dayStartHour);
  const yesterday = resolveLogicalDate(now, dayStartHour).subtract(1, 'day').format('YYYY-MM-DD');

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

type PendingJournalSaveEntry = {
  journal: DailyJournal;
  timer?: ReturnType<typeof setTimeout>;
};

const DailySummary: React.FC<DailySummaryProps> = ({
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
  const [clockTick, setClockTick] = useState(() => Date.now());
  const allowManualFocusEntry = data?.settings?.focus?.allowManualEntry ?? true;
  const dayStartHour = data?.settings?.schedule?.dayStartHour ?? 0;
  const initialRestoreDate = restoreState?.activeDate;
  
  type ViewMode = 'today' | 'yesterday' | 'past';
  const [viewMode, setViewMode] = useState<ViewMode>(() => resolveDailySummaryViewMode(initialRestoreDate, 0));
  const [pastDate, setPastDate] = useState(() => initialRestoreDate ?? resolveLogicalDate(undefined, 0).subtract(2, 'day').format('YYYY-MM-DD'));

  // Refs - must be declared before useEffect to maintain Hooks order
  const pageRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const dailySummaryExportComponentRef = useRef<DailySummaryExportComponentType | null>(null);
  const dataRef = useRef<DBData | null>(null);
  const pendingJournalSaveRef = useRef<Map<string, PendingJournalSaveEntry>>(new Map());
  const inFlightJournalSavesRef = useRef<Map<string, DailyJournal>>(new Map());
  const fetchRequestIdRef = useRef(0);
  const isProcessingRef = useRef(false);
  const defaultViewModeInitializedRef = useRef(Boolean(initialRestoreDate));
  const appliedRestoreDateRef = useRef<string | null>(initialRestoreDate ?? null);
  const restoreViewAlignedRef = useRef(false);
  const pageScrollbar = useTransientScrollbar();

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

  const logicalToday = useMemo(
    () => formatLogicalDate(clockTick, dayStartHour),
    [clockTick, dayStartHour],
  );
  const logicalYesterday = useMemo(
    () => resolveLogicalDate(clockTick, dayStartHour).subtract(1, 'day').format('YYYY-MM-DD'),
    [clockTick, dayStartHour],
  );

  const currentDate = useMemo(() => {
    if (viewMode === 'today') {
      return logicalToday;
    }

    if (viewMode === 'yesterday') {
      return logicalYesterday;
    }

    return pastDate;
  }, [logicalToday, logicalYesterday, pastDate, viewMode]);

  useEffect(() => {
    const checkLogicalDayRollover = () => {
      const nowMs = Date.now();
      if (formatLogicalDate(nowMs, dayStartHour) !== logicalToday) {
        setClockTick(nowMs);
      }
    };

    const intervalId = window.setInterval(checkLogicalDayRollover, 60_000);
    window.addEventListener('focus', checkLogicalDayRollover);
    document.addEventListener('visibilitychange', checkLogicalDayRollover);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', checkLogicalDayRollover);
      document.removeEventListener('visibilitychange', checkLogicalDayRollover);
    };
  }, [dayStartHour, logicalToday]);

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
      restoreViewAlignedRef.current = Boolean(dataRef.current);
      defaultViewModeInitializedRef.current = true;
      setViewMode(resolveDailySummaryViewMode(restoreDate, dayStartHour));
      setPastDate(restoreDate);
    }

    onRestoreStateApplied?.();
  }, [dayStartHour, onRestoreStateApplied, restoreState]);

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

  const mergeJournalsPreservingPending = React.useCallback(
    (incomingJournals: DBData['journals']): DBData['journals'] => {
      const merged: DBData['journals'] = { ...incomingJournals };

      inFlightJournalSavesRef.current.forEach((journal, date) => {
        if (merged[date]?.lifeLog !== journal.lifeLog) {
          merged[date] = journal;
        }
      });

      pendingJournalSaveRef.current.forEach((entry, date) => {
        merged[date] = entry.journal;
      });

      return merged;
    },
    [],
  );

  const persistJournalEntry = React.useCallback(async (journal: DailyJournal) => {
    inFlightJournalSavesRef.current.set(journal.date, journal);
    try {
      const result = await upsertJournalEntry({
        date: journal.date,
        lifeLog: journal.lifeLog,
      });

      if (!result.success) {
        throw new Error(result.error || 'Failed to save journal entry');
      }

      if (inFlightJournalSavesRef.current.get(journal.date) === journal) {
        inFlightJournalSavesRef.current.delete(journal.date);
      }

      if (result.journals) {
        emitJournalsUpdated(result.journals);
      }

      return result;
    } catch (error) {
      if (inFlightJournalSavesRef.current.get(journal.date) === journal) {
        inFlightJournalSavesRef.current.delete(journal.date);
      }
      throw error;
    }
  }, [emitJournalsUpdated]);

  const flushJournalSave = React.useCallback(async () => {
    const pendingEntries = Array.from(pendingJournalSaveRef.current.values());
    if (pendingEntries.length === 0) return;

    pendingJournalSaveRef.current.clear();
    const journalsToFlush: DailyJournal[] = [];

    pendingEntries.forEach((entry) => {
      if (entry.timer) {
        clearTimeout(entry.timer);
      }
      journalsToFlush.push(entry.journal);
    });

    const results = await Promise.allSettled(
      journalsToFlush.map((journal) => persistJournalEntry(journal)),
    );
    const failed = results.find((item): item is PromiseRejectedResult => item.status === 'rejected');
    if (failed) {
      console.error('Failed to flush journal save:', failed.reason);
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
    const requestId = ++fetchRequestIdRef.current;
    const shouldShowPageLoading = !dataRef.current;
    try {
      if (shouldShowPageLoading) {
        setLoading(true);
      }
      const rawSnapshot = normalizeDailySummarySnapshot(await getDB());
      if (requestId !== fetchRequestIdRef.current) {
        return;
      }

      const dbData: DBData = {
        ...rawSnapshot,
        journals: mergeJournalsPreservingPending(rawSnapshot.journals),
      };

      const resolvedDayStartHour = dbData.settings?.schedule?.dayStartHour ?? 0;
      if (!defaultViewModeInitializedRef.current) {
        defaultViewModeInitializedRef.current = true;
        setViewMode('today');
      } else if (appliedRestoreDateRef.current && !restoreViewAlignedRef.current) {
        restoreViewAlignedRef.current = true;
        setViewMode(resolveDailySummaryViewMode(appliedRestoreDateRef.current, resolvedDayStartHour));
      }

      dataRef.current = dbData;
      setData(dbData);

    } catch (error) {
      if (requestId === fetchRequestIdRef.current) {
        console.error('Failed to fetch data:', error);
        message.error('数据加载失败');
      }
    } finally {
      if (shouldShowPageLoading && requestId === fetchRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [mergeJournalsPreservingPending, message]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;
      if (detail.key === 'tasks' && Array.isArray(detail.value)) {
        const nextTasks = detail.value as Task[];
        setData((prev) => (prev ? { ...prev, tasks: nextTasks } : prev));
        if (dataRef.current) {
          dataRef.current = { ...dataRef.current, tasks: nextTasks };
        }
      }
      if (detail.key === 'taskOccurrences' && Array.isArray(detail.value)) {
        const nextOccurrences = detail.value as NonNullable<DBData['taskOccurrences']>;
        setData((prev) => (
          prev
            ? {
                ...prev,
                taskOccurrences: nextOccurrences,
              }
            : prev
        ));
        if (dataRef.current) {
          dataRef.current = { ...dataRef.current, taskOccurrences: nextOccurrences };
        }
      }
      if (detail.key === 'habits' && Array.isArray(detail.value)) {
        const nextHabits = detail.value as Habit[];
        setData((prev) => (prev ? { ...prev, habits: nextHabits } : prev));
        if (dataRef.current) {
          dataRef.current = { ...dataRef.current, habits: nextHabits };
        }
      }
      if (detail.key === 'habitRecords' && Array.isArray(detail.value)) {
        const nextHabitRecords = detail.value as DBData['habitRecords'];
        setData((prev) => (prev ? { ...prev, habitRecords: nextHabitRecords } : prev));
        if (dataRef.current) {
          dataRef.current = { ...dataRef.current, habitRecords: nextHabitRecords };
        }
      }
      if (detail.key === 'journals' && detail.value) {
        const nextJournals = mergeJournalsPreservingPending(detail.value as DBData['journals']);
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
  }, [mergeJournalsPreservingPending]);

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
      const pendingEntries = Array.from(pendingJournalSaveRef.current.values());
      if (pendingEntries.length === 0) return;
      pendingJournalSaveRef.current.clear();
      pendingEntries.forEach((entry) => {
        if (entry.timer) {
          clearTimeout(entry.timer);
        }
        void persistJournalEntry(entry.journal).catch((e) => {
          console.error('Failed to persist journals on unmount', e);
        });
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
    const existing = pendingJournalSaveRef.current.get(journal.date);
    if (existing?.timer) {
      clearTimeout(existing.timer);
    }
    const entry: PendingJournalSaveEntry = { journal };
    entry.timer = setTimeout(async () => {
      try {
        const currentEntry = pendingJournalSaveRef.current.get(journal.date);
        if (currentEntry !== entry) return;
        pendingJournalSaveRef.current.delete(journal.date);
        await persistJournalEntry(entry.journal);
      } catch (error) {
        console.error('Failed to update journals:', error);
        message.error('保存失败，请重试');
      }
    }, 400);
    pendingJournalSaveRef.current.set(journal.date, entry);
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
    await fetchData();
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

  const logicalTomorrowDate = useMemo(
    () => dayjs(currentDate).add(1, 'day').format('YYYY-MM-DD'),
    [currentDate],
  );

  const tomorrowTasks = useMemo(() => {
    if (!data) return [];
    return [
      ...data.tasks.filter((task) => {
        if (task.deletedAt || task.dateMode === 'recurring') return false;
        return task.planDate === logicalTomorrowDate;
      }),
      ...resolveTasksForDate(data, logicalTomorrowDate),
    ];
  }, [data, logicalTomorrowDate]);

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
  const greetingMeta = getGreetingMessage(data.settings?.general.username, data.settings, {
    plannedCount: displayRegularTasks.length,
    focusMinutes: totalFocusTime,
  });
  const { title: heroGreetingTitle } = splitGreetingText(greetingMeta.greeting);

  return (
    <div
      ref={pageRef}
      data-testid="daily-summary-scroll-container"
      className={pageScrollbar.scrollbarClassName}
      onScroll={pageScrollbar.handleScroll}
      style={{
        minHeight: '100%',
        height: 'auto',
        display: 'block',
        overflow: 'visible',
        padding: 0,
        boxSizing: 'border-box',
      }}
    >
      <HomeDailySummaryPage
          data={data}
          currentDate={currentDate}
          viewMode={viewMode}
          pastDate={pastDate}
          greetingTitle={heroGreetingTitle}
          quote={quote}
          sectionVisibility={sectionVisibility}
          allowManualFocusEntry={allowManualFocusEntry}
          onSelectToday={() => {
            void flushJournalSave();
            setViewMode('today');
          }}
          onSelectYesterday={() => {
            void flushJournalSave();
            setViewMode('yesterday');
          }}
          onSelectPast={(date) => {
            void flushJournalSave();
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
          onOpenTomorrowPlan={() => setIsPlanningModalVisible(true)}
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
            targetDate={logicalTomorrowDate}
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

      <PaperModal
        title="今日记录模板设置"
        open={isTemplateModalVisible}
        subtitle="新的一天开始时自动填充"
        onClose={() => setIsTemplateModalVisible(false)}
        kind="form"
        size="wide"
        width={800}
        fixedFooter
        closeLabel="关闭今日记录模板设置"
        dataTestId="daily-summary-template-paper-modal"
        footer={[
          <DSButton key="cancel" mode="outlined" onClick={() => setIsTemplateModalVisible(false)}>
            取消
          </DSButton>,
          <DSButton key="save" onClick={handleSaveTemplate}>
            保存
          </DSButton>,
        ]}
      >
        <div className="paper-form-stack">
        <section className="paper-section-card">
            <span style={{ color: 'var(--lm-paper-text-secondary)' }}>在此设置今日记录的默认模板。新的一天开始时，今日记录将自动填充此内容。</span>
        </section>
        <section className="paper-section-card">
        <div className="paper-field-preview" style={{ overflow: 'hidden' }}>
            <Suspense
              fallback={(
                <div
                  data-testid="daily-summary-template-editor-loading"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    height: 400,
                    color: 'var(--lm-paper-text-tertiary)',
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
      </PaperModal>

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
