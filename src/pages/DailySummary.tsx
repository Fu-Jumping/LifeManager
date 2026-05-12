import React, { Suspense, lazy, useEffect, useState, useRef, useMemo } from 'react';
import { App, Button, Calendar, Card, Checkbox, Col, Divider, Empty, Input, Modal, Popover, Progress, Row, Space, Statistic, Tag, Tooltip, Typography } from 'antd';
import { SmileOutlined, CheckCircleOutlined, ClockCircleOutlined, ExportOutlined, FireOutlined, CalendarOutlined, PlusCircleOutlined, PlayCircleFilled, InfoCircleOutlined, DownOutlined, UpOutlined, SettingOutlined, DeleteOutlined, RiseOutlined } from '@ant-design/icons';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { updateDeviceSettings } from '../commands/settings';
import { upsertJournalEntry } from '../commands/journals';
import { upsertHabitRecord } from '../commands/habits';
import { setTaskCompleted } from '../commands/tasks';
import type { DBData, DailyJournal, Habit, Task, TaskScene, TaskQuadrant, FocusLog, SleepRecord, DietRecord, DailyWater } from '../types';
import PageLoadingState from '../components/PageLoadingState';
import TaskEmptyState from '../components/TaskEmptyState';
import ProgressTaskItem from '../components/ProgressTaskItem';
import SleepCard from '../components/Sleep/SleepCard';
import { QUALITY_OPTIONS, SLEEP_TAGS, WAKE_ENERGY_OPTIONS } from '../components/Sleep/constants';
import DailyDietOverview from '../components/Diet/DailyDietOverview';
import { FEELING_LABELS, MEAL_LABELS, TAG_LABELS } from '../constants/diet';
import { getDailyProjectCollections } from '../services/projectCollections';
import { isProjectTask } from '../services/projectRules';
import { resolveTasksForDate } from '../services/recurringTasks';
import { isRegularTaskVisibleOnDate } from '../utils/taskDateVisibility';
import { formatDuration, formatTimeRange, getGreetingMessage, formatDate, formatWeekday } from '../utils/timeUtils';
import { findActiveHabitRecord, isActiveFocusLog, isActiveHabit, isActiveSyncEntity } from '../utils/syncFilters';
import { useDailyQuote } from '../hooks/useAphorism';
import { useTransientScrollbar } from '../hooks/useTransientScrollbar';
import { useTheme } from '../context/ThemeContext';
import { runExportWithDefaultPath } from '../utils/defaultExportPathFlow';
import { captureElementToPngDataUrl } from '../utils/exportCapture';
import { waitForExportContainerReady } from '../utils/exportRender';
import { buildDailySummaryExportData } from '../utils/dailySummaryExport';
import { buildDailySummaryAIContextSummary } from '../shared/ai/entryContextSummary';
import {
  buildAIAssistantLaunchRequest,
  getAIAssistantEntrySourceUi,
} from '../shared/ai/entrySourceUi';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../shared/settings';
import type {
  AIAssistantDailySummarySourceState,
  AIAssistantLaunchRequest,
} from '../types/ai';

dayjs.locale('zh-cn');

import MarkdownEditor from '../components/MarkdownEditor';

const { Title, Text } = Typography;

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
  SLEEP_TAGS.map((item) => [item.value, item.label.replace(/^[^\s]+\s+/u, '').trim()]),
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
    try {
      const exportElement = await ensureExportTargetReady();
      const url = await captureElementToPngDataUrl(exportElement, {
        html2canvas: {
          useCORS: true,
          scale: 2,
          height: exportElement.scrollHeight,
          windowHeight: exportElement.scrollHeight,
          backgroundColor: null,
        },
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
      message.error('导出失败');
    } finally {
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

    const sleepQualityLabel = todaySleepRecord
      ? QUALITY_OPTIONS.find((option) => option.value === todaySleepRecord.quality)?.label ?? null
      : null;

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
          qualityLabel: sleepQualityLabel,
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
      return <PageLoadingState size={48} />;
  }

  const sectionVisibility = {
    ...DEFAULT_DAILY_SUMMARY_SECTIONS,
    ...data.settings?.dailySummary?.sections,
  };
  const currentJournal = data.journals[currentDate];
  const visibleColumnCount = Math.max(
    [
      sectionVisibility.sleep || sectionVisibility.focus,
      sectionVisibility.diet || sectionVisibility.journal,
      sectionVisibility.tasks || sectionVisibility.projectProgress || sectionVisibility.habits,
      sectionVisibility.tomorrowTasks,
    ].filter(Boolean).length,
    1,
  );
  const dynamicColumnSpan = 24 / visibleColumnCount;
  const sharedColumnProps = {
    xs: 24,
    sm: visibleColumnCount === 1 ? 24 : 12,
    md: dynamicColumnSpan,
    lg: dynamicColumnSpan,
  } as const;

  const cardStyle = {
    // height: '100%', // Removed fixed height to allow flex-grow
    flex: 1, // Let the card grow to fill the column
    borderRadius: 16,
    boxShadow: '0 4px 20px var(--color-shadow)',
    border: 'none',
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    background: 'var(--color-bg-module)'
  } satisfies React.CSSProperties;

  const headerStyle = {
    background: 'var(--color-bg-header)',
    borderBottom: '1px solid var(--color-border-light)',
    padding: '16px 24px',
  } satisfies React.CSSProperties;

  const topBarLayoutStyle = {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 24,
    flexWrap: 'wrap',
    color: 'white',
  } satisfies React.CSSProperties;

  const topBarMainContentStyle = {
    flex: '1 1 360px',
    minWidth: 0,
  } satisfies React.CSSProperties;

  const topBarMetaRowStyle = {
    marginTop: 8,
    opacity: 0.9,
    fontSize: 16,
    display: 'flex',
    alignItems: 'center',
    gap: 16,
    flexWrap: 'wrap',
  } satisfies React.CSSProperties;

  const topBarControlsColumnStyle = {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 12,
    marginLeft: 'auto',
    maxWidth: '100%',
  } satisfies React.CSSProperties;

  const topBarPrimaryControlsStyle = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 12,
    flexWrap: 'wrap',
    maxWidth: '100%',
  } satisfies React.CSSProperties;

  const topBarJournalLibraryEntryButtonStyle = {
    height: 40,
    paddingInline: 16,
    borderRadius: 999,
    border: '1px solid rgba(255,255,255,0.45)',
    background: 'rgba(255,255,255,0.16)',
    color: '#ffffff',
    fontWeight: 600,
    boxShadow: '0 8px 20px -12px rgba(0,0,0,0.45)',
    backdropFilter: 'blur(4px)',
  } satisfies React.CSSProperties;

  const topBarAIAssistantEntryButtonStyle = {
    height: 40,
    paddingInline: 16,
    borderRadius: 999,
    border: '1px solid rgba(255,255,255,0.85)',
    background: '#ffffff',
    color: 'var(--color-primary)',
    fontWeight: 700,
    boxShadow: '0 8px 20px -12px rgba(0,0,0,0.45)',
  } satisfies React.CSSProperties;

  const journalLibraryEntryButtonStyle = {
    display: 'none',
  } satisfies React.CSSProperties;

  const responsiveCardHeaderRowStyle = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    rowGap: 10,
    flexWrap: 'wrap',
    width: '100%',
    minWidth: 0,
  } satisfies React.CSSProperties;

  const responsiveCardHeaderTitleStyle = {
    display: 'flex',
    alignItems: 'center',
    minWidth: 0,
    flex: '1 1 0',
    lineHeight: 1,
  } satisfies React.CSSProperties;

  const responsiveCardHeaderActionsStyle = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
    rowGap: 6,
    flexWrap: 'wrap',
    minWidth: 0,
    marginLeft: 'auto',
  } satisfies React.CSSProperties;

  const responsiveCardTitleWrapperStyle = {
    display: 'block',
    flex: 1,
    minWidth: 0,
    overflow: 'visible',
    whiteSpace: 'normal',
  } satisfies React.CSSProperties;

  const dateControlIndex = viewMode === 'today' ? 0 : viewMode === 'yesterday' ? 1 : 2;
  const dateControlButtonStyle = (selected: boolean): React.CSSProperties => ({
    appearance: 'none',
    position: 'relative',
    zIndex: 1,
    flex: '1 1 0',
    width: '100%',
    minWidth: 0,
    height: 36,
    padding: '0 14px',
    border: 'none',
    borderRadius: 999,
    background: 'transparent',
    color: selected ? 'var(--color-primary)' : 'rgba(255,255,255,0.84)',
    fontWeight: selected ? 600 : 500,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    fontSize: 14,
    lineHeight: '36px',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    transition: 'color 180ms ease',
  });

  const dateControlItemStyle = {
    flex: '1 1 0',
    minWidth: 0,
    display: 'flex',
  } satisfies React.CSSProperties;

  const getGreeting = () => {
    const settings = data?.settings;
    const { greeting, icon } = getGreetingMessage(settings?.general.username, settings, {
      plannedCount: displayRegularTasks.length,
      focusMinutes: totalFocusTime,
    });
    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ fontSize: 32 }}>{icon}</span>
            <span>{greeting}</span>
        </span>
    );
  };

  // Format displayed date
  // If currentDate != actual calendar today, maybe we should indicate it?
  // User request: "titles... still show today's correct date"
  // But "Daily Summary content shows yesterday's content".
  // So the header "今天是 MM月DD日" should show actual calendar date?
  // User said: "header... still show today's correct date".
  // BUT, if we are showing data for "Yesterday", saying "Today is [Today]" might be confusing if the data is from [Yesterday].
  // However, the user explicit instruction: "regardless of title bar... still show today's correct date".
  // "Only daily summary panel content... is yesterday's".
  
  // So we keep `dayjs().format(...)` for the header.

  return (
    <div
      ref={pageRef}
      data-testid="daily-summary-scroll-container"
      className={pageScrollbar.scrollbarClassName}
      onScroll={pageScrollbar.handleScroll}
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflowY: 'auto',
        overflowX: 'hidden',
        padding: '16px 16px 28px',
        boxSizing: 'border-box',
      }}
    >
      <Card
        style={{ 
          marginBottom: 24, 
          background: 'var(--color-bg-spotlight)', 
          border: 'none', 
          borderRadius: 16,
          boxShadow: '0 10px 25px -5px var(--color-shadow)'
        }}
        styles={{ body: { padding: '24px 32px' } }}
      >
        <div style={topBarLayoutStyle}>
            <div style={topBarMainContentStyle}>
                <Title level={2} style={{ margin: 0, color: 'white', fontWeight: 700, fontSize: 28 }}>
                    {getGreeting()}
                </Title>
                <div style={{ margin: '8px 0 16px', color: 'rgba(255,255,255,0.9)', fontSize: 16, fontStyle: 'italic', fontFamily: '"Georgia", "Times New Roman", serif' }}>
                    “{quote}”
                </div>
                <div style={topBarMetaRowStyle}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <CalendarOutlined />
                        <span>{formatDate(dayjs(currentDate), data?.settings)} {formatWeekday(dayjs(currentDate))}</span>
                    </div>
                    <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.4)' }} />
                    <Space size={16}>
                        <span>专注: {todayStats.focus}</span>
                        <span>记录: {todayStats.words}字</span>
                        <span>完成: {todayStats.completion}</span>
                        <span>计划: {todayStats.tomorrow}个</span>
                    </Space>
                </div>
            </div>
            <div style={topBarControlsColumnStyle}>
                <div
                    data-testid="daily-summary-topbar-primary-controls"
                    style={topBarPrimaryControlsStyle}
                >
                    <div
                        data-testid="daily-summary-date-controls"
                        style={{ 
                    background: 'rgba(255,255,255,0.15)', 
                    borderRadius: 999, 
                    padding: 4, 
                    border: '1px solid rgba(255,255,255,0.2)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0,
                    backdropFilter: 'blur(10px)',
                    position: 'relative',
                    minWidth: 0,
                    width: 252,
                    maxWidth: '100%',
                        }}
                    >
                    <div
                      data-testid="daily-summary-date-slider"
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: 4,
                        left: 4,
                        width: 'calc((100% - 8px) / 3)',
                        height: 'calc(100% - 8px)',
                        borderRadius: 999,
                        background: '#ffffff',
                        boxShadow: '0 8px 20px -12px rgba(0,0,0,0.45)',
                        transform: `translateX(${dateControlIndex * 100}%)`,
                        transition: 'transform 220ms ease',
                      }}
                    />
                    <div style={dateControlItemStyle}>
                      <button
                        type="button"
                        aria-pressed={viewMode === 'today'}
                        data-testid="daily-summary-view-today"
                        onClick={() => {
                          setIsPastPickerOpen(false);
                          setViewMode('today');
                        }}
                        style={dateControlButtonStyle(viewMode === 'today')}
                      >
                        今日
                      </button>
                    </div>
                    <div style={dateControlItemStyle}>
                      <button
                        type="button"
                        aria-pressed={viewMode === 'yesterday'}
                        data-testid="daily-summary-view-yesterday"
                        onClick={() => {
                          setIsPastPickerOpen(false);
                          setViewMode('yesterday');
                        }}
                        style={dateControlButtonStyle(viewMode === 'yesterday')}
                      >
                        昨日
                      </button>
                    </div>
                    <div style={dateControlItemStyle}>
                      <Popover
                        open={isPastPickerOpen}
                        onOpenChange={(open) => setIsPastPickerOpen(open)}
                        trigger="click"
                        placement="bottomRight"
                        content={
                          <div style={{ width: 320 }}>
                            <Calendar
                              fullscreen={false}
                              value={dayjs(pastDate)}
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
                        }
                      >
                        <span style={{ display: 'flex', width: '100%', minWidth: 0 }}>
                          <button
                            type="button"
                            aria-pressed={viewMode === 'past'}
                            data-testid="daily-summary-view-past"
                            onClick={() => {
                              setViewMode('past');
                              setIsPastPickerOpen(true);
                            }}
                            style={dateControlButtonStyle(viewMode === 'past')}
                          >
                            自选
                          </button>
                        </span>
                      </Popover>
                    </div>
                    </div>
                    <Button
                        data-testid="daily-summary-topbar-ai-button"
                        type="default"
                        size="large"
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
                        size="large"
                        shape="round"
                        style={topBarJournalLibraryEntryButtonStyle}
                        onClick={() => onNavigate?.('10')}
                    >
                        查看日记库
                    </Button>
                </div>
                <Button 
                    data-testid="daily-summary-export-button"
                    ghost 
                    icon={<ExportOutlined />} 
                    onClick={handleExport}
                    size="large"
                    shape="round"
                    style={{ 
                        height: 44, 
                        padding: '0 24px', 
                        border: '2px solid rgba(255,255,255,0.6)',
                        color: '#ffffff',
                        fontWeight: 600,
                        backdropFilter: 'blur(4px)',
                        background: 'rgba(255,255,255,0.1)'
                    }}
                >
                    导出图片
                </Button>
            </div>
        </div>
      </Card>
      <Row gutter={[24, 24]} style={{ flex: 1, minHeight: 0 }}>
        {/* Column 1: 今日学习 & 专注 */}
        {(sectionVisibility.sleep || sectionVisibility.focus) && (
        <Col {...sharedColumnProps} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {sectionVisibility.sleep && <SleepCard 
            currentDate={currentDate}
            sleepData={data.sleepRecords || []}
            onDataChange={fetchData}
          />}
          {sectionVisibility.focus && <Card 
            title={<Space><ClockCircleOutlined style={{ color: 'var(--color-primary)' }} /> 今日专注</Space>}  
            extra={
              allowManualFocusEntry ? (
                <Button 
                  type="dashed" 
                  size="small"
                  icon={<PlusCircleOutlined />} 
                  onClick={() => setIsManualModalVisible(true)}
                  style={{ 
                    color: 'var(--color-primary)', 
                    borderColor: 'var(--color-primary)', 
                    background: 'var(--color-item-hover)',
                    fontSize: '12px'
                  }}
                >
                  补录
                </Button>
              ) : null
            }
            style={cardStyle}
            styles={{ header: headerStyle, body: { padding: 24, flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column' } }}
          >
             <div style={{ textAlign: 'center', marginBottom: 32, flexShrink: 0 }}>
                <div style={{ fontWeight: 800, color: 'var(--color-primary)', lineHeight: 1, whiteSpace: 'nowrap' }}>
                    {(() => {
                        const d = formatDuration(totalFocusTime);
                        if (d.unit === 'h') {
                            return (
                                <span>
                                    <span style={{ fontSize: 46 }}>{d.value}</span>
                                    <span style={{ fontSize: 16, fontWeight: 700, marginLeft: 6, letterSpacing: 1 }}>H</span>
                                </span>
                            );
                        }
                        if (d.value.includes('h ')) {
                            const [h, m] = d.value.split('h ');
                            return (
                                <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 10 }}>
                                    <span>
                                        <span style={{ fontSize: 38 }}>{h}</span>
                                        <span style={{ fontSize: 14, fontWeight: 700, marginLeft: 4, letterSpacing: 1 }}>小时</span>
                                    </span>
                                    <span>
                                        <span style={{ fontSize: 38 }}>{m}</span>
                                        <span style={{ fontSize: 14, fontWeight: 700, marginLeft: 4, letterSpacing: 1 }}>分钟</span>
                                    </span>
                                </span>
                            );
                        }
                        return (
                            <span>
                                <span style={{ fontSize: 46 }}>{d.value}</span>
                                <span style={{ fontSize: 14, fontWeight: 700, marginLeft: 6, letterSpacing: 1 }}>分钟</span>
                            </span>
                        );
                    })()}
                </div>
                <Text type="secondary">今日总专注时长</Text>
             </div>
             
             {todayFocusDisplayEntries.length > 0 ? (
               <div style={{ display: 'flex', flexDirection: 'column', overflowY: 'auto', flex: 1, paddingRight: 4 }}>
                  {todayFocusDisplayEntries.map(({ item, sessionRecord, displayLog }) => (
                      <div
                          key={item.id}
                          style={{
                              padding: '12px 0',
                              borderBottom: '1px solid var(--color-border-light)',
                              background: 'transparent',
                              borderLeft: 'none',
                              paddingLeft: 0,
                              cursor: 'pointer'
                          }}
                          onClick={() => {
                              setSelectedFocusLog(sessionRecord);
                              setIsFocusDetailVisible(true);
                          }}
                      >
                          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                      <Tag color="blue">
                                          {formatTimeRange(displayLog.startTime, displayLog.endTime, data?.settings)}
                                      </Tag>
                                  </div>
                                  <span style={{ fontWeight: 500, color: 'var(--color-text-main)', wordBreak: 'break-word' }}>{item.tag}</span>
                              </div>
                              <span style={{ color: 'var(--color-text-secondary)', whiteSpace: 'nowrap', marginLeft: 8 }}>
                                  {formatDurationText(item.duration)}
                              </span>
                          </div>
                      </div>
                  ))}
               </div>
             ) : (
               <div style={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
                 <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无专注记录，开始学习吧！" />
               </div>
             )}
          </Card>}
        </Col>)}

        {/* Column 2: 今日生活 (Markdown) */}
        {(sectionVisibility.diet || sectionVisibility.journal) && (
        <Col {...sharedColumnProps} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {sectionVisibility.diet && <DailyDietOverview 
            date={currentDate}
            dietRecords={todayDietRecords}
            waterRecord={todayWaterRecord ?? undefined}
            onNavigate={() => onNavigate?.('8')}
          />}
          {sectionVisibility.journal && <Card 
            title={
                <div
                    data-testid="daily-summary-journal-header"
                    style={responsiveCardHeaderRowStyle}
                >
                    <div style={responsiveCardHeaderTitleStyle}>
                        <Space size={8} style={{ minWidth: 0 }}>
                            <SmileOutlined style={{ color: 'var(--color-primary)' }} />
                            <span style={{ minWidth: 0 }}>今日记录</span>
                        </Space>
                    </div>
                    <div
                        data-testid="daily-summary-journal-actions"
                        style={responsiveCardHeaderActionsStyle}
                    >
                        <Button
                            type="default"
                            size="small"
                            style={journalLibraryEntryButtonStyle}
                            onClick={() => onNavigate?.('10')}
                        >
                            查看日记库
                        </Button>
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
                        <Tooltip title={editorToolbarCollapsed ? "展开工具栏" : "收起工具栏"}>
                            <Button 
                                type="text" 
                                size="small" 
                                icon={editorToolbarCollapsed ? <DownOutlined /> : <UpOutlined />} 
                                onClick={toggleEditorToolbar}
                            />
                        </Tooltip>
                    </div>
                </div>
            } 
            style={cardStyle}
            styles={{
              header: headerStyle,
              title: responsiveCardTitleWrapperStyle,
              body: { padding: 0, display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'auto' },
            }}
          >
            <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                <style>
                    {`
                        .daily-journal-card .block-editor-toolbar {
                            transition: height 0.15s ease, opacity 0.15s ease, overflow 0.15s ease;
                            overflow: hidden;
                            height: ${editorToolbarCollapsed ? '0 !important' : 'auto'};
                            opacity: ${editorToolbarCollapsed ? '0' : '1'};
                            padding: ${editorToolbarCollapsed ? '0 !important' : 'initial'};
                            border-bottom: ${editorToolbarCollapsed ? 'none !important' : 'initial'};
                            display: ${editorToolbarCollapsed ? 'none !important' : 'flex'};
                            border-radius: 0 !important;
                        }
                        .daily-journal-card .block-editor-container {
                            border: none !important;
                            border-radius: 0 !important;
                            background: transparent !important;
                        }
                        .daily-journal-card .ProseMirror {
                            border-radius: 0 !important;
                        }
                    `}
                </style>
                <div className="daily-journal-card" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                    <MarkdownEditor
                        value={data.journals[currentDate]?.lifeLog || ''}
                        onChange={(val) => handleLifeLogChange(val || '')}
                        placeholder="记录今天发生的趣事、感悟..."
                        height="100%"
                        preview="live"
                        focusToEndOnContainerClick
                    />
                </div>
            </div>
          </Card>}
        </Col>)}

        {/* Column 3: 今日计划 (Tasks & Habits) */}
        {(sectionVisibility.tasks || sectionVisibility.projectProgress || sectionVisibility.habits) && (
        <Col {...sharedColumnProps} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <Card 
            title={
              <div style={responsiveCardHeaderRowStyle}>
                <div style={responsiveCardHeaderTitleStyle}>
                  <Space size={8} style={{ minWidth: 0 }}>
                    <CheckCircleOutlined style={{ color: 'var(--color-primary)' }} />
                    <span style={{ minWidth: 0 }}>今日目标</span>
                  </Space>
                </div>
                <div style={responsiveCardHeaderActionsStyle}>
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
                </div>
              </div>
            }
            style={cardStyle}
            styles={{
              header: headerStyle,
              title: responsiveCardTitleWrapperStyle,
              body: { padding: 24, display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'auto' },
            }}
          >
             <div style={{ flex: 1, overflowY: 'auto', paddingRight: 4 }}>
                {sectionVisibility.tasks && <div>
                    <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
                        <CheckCircleOutlined style={{ color: 'var(--color-primary)', marginRight: 8 }} />
                        <span style={{ fontWeight: 600, color: 'var(--color-text-main)' }}>待办清单</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                        {displayRegularTasks.map(item => {
                            return (
                            <div 
                                key={item.id}
                                style={{ 
                                    padding: '12px 0',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between'
                                }}
                            >
                                <div style={{ flex: 1, display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0 }}>
                                  <Checkbox
                                    checked={item.status === 'completed'}
                                    onChange={e => handleTaskCheck(item.id, e.target.checked)}
                                    style={{ marginTop: 2, flexShrink: 0 }}
                                  />
                                  <span
                                    style={{ 
                                      textDecoration: item.status === 'completed' ? 'line-through' : 'none', 
                                      color: item.status === 'completed' ? 'var(--color-text-tertiary)' : 'var(--color-text-main)',
                                      transition: 'all 0.2s',
                                      wordBreak: 'break-all',
                                      whiteSpace: 'normal',
                                      display: 'inline-block',
                                      width: '100%',
                                      cursor: 'pointer'
                                    }}
                                    onClick={() => setViewingTask(item)}
                                  >
                                    {item.title}
                                  </span>
                                </div>
                                <Space size={4}>
                                    <Tooltip title="查看详情">
                                        <Button 
                                            type="text" 
                                            size="small"
                                            icon={<InfoCircleOutlined style={{ color: 'var(--color-text-tertiary)' }} />} 
                                            onClick={() => {
                                                setViewingTask(item);
                                            }}
                                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                                        />
                                    </Tooltip>
                                    <Tooltip title="开始专注">
                                        <Button 
                                            type="text" 
                                            size="small"
                                            icon={<PlayCircleFilled style={{ color: 'var(--color-primary)' }} />} 
                                            onClick={() => {
                                                if (localStorage.getItem('focus_active') === '1') {
                                                    message.warning('请先结束当前专注');
                                                    return;
                                                }
                                                window.dispatchEvent(new CustomEvent('start-focus-task', { detail: item }));
                                            }}
                                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                                        />
                                    </Tooltip>
                                </Space>
                            </div>
                        );
                        })}
                    </div>
                     {displayRegularTasks.length === 0 && (
                         <TaskEmptyState onAction={() => {
                             setEditingTask(null);
                             setIsTaskEditModalVisible(true);
                         }} />
                     )}
                </div>}

                {sectionVisibility.tasks && (sectionVisibility.projectProgress || sectionVisibility.habits) && (
                  <Divider style={{ margin: '12px 0' }} />
                )}

                {sectionVisibility.projectProgress && <div style={{ marginBottom: 24 }}>
                    <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
                        <RiseOutlined style={{ color: '#1890ff', marginRight: 8 }} />
                        <span style={{ fontWeight: 600, color: 'var(--color-text-main)' }}>项目进度</span>
                    </div>
                    {displayProjects.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                            {displayProjects.map(item => (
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
                            ))}
                        </div>
                    ) : (
                        <div style={{ textAlign: 'center', padding: 20 }}>
                             <div style={{ color: 'var(--color-text-tertiary)' }}>暂无进行中的子项目</div>
                        </div>
                    )}
                </div>}

                {sectionVisibility.projectProgress && sectionVisibility.habits && (
                  <Divider style={{ margin: '12px 0' }} />
                )}

                {sectionVisibility.habits && <div style={{ marginBottom: 24 }}>
                    <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
                        <FireOutlined style={{ color: '#f59e0b', marginRight: 8 }} />
                        <span style={{ fontWeight: 600, color: 'var(--color-text-main)' }}>习惯打卡</span>
                    </div>
                    {data.habits.map((item: Habit) => {
                        // Find today's record (using logical currentDate)
                        const todayRecord = findActiveHabitRecord(data.habitRecords, item.id, currentDate);
                        const current = todayRecord?.value || 0;
                        const isCompleted = todayRecord?.completed || false;
                        const percent = Math.min(100, Math.round((current / item.goal) * 100));
                        const isDue = isHabitDueOnDate(item, currentDate);

                        if (!isDue) return null;

                        return (
                            <div key={item.id} style={{ marginBottom: 16, padding: '8px 12px', background: 'var(--color-bg-subtle)', borderRadius: 8, borderLeft: `4px solid ${item.color || '#10b981'}` }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, alignItems: 'center' }}>
                                    <span style={{ 
                                        fontSize: 14, 
                                        fontWeight: 500, 
                                        textDecoration: isCompleted ? 'line-through' : 'none', 
                                        color: isCompleted ? 'var(--color-text-tertiary)' : 'var(--color-text-main)', 
                                        flex: 1,
                                        cursor: item.type === 'boolean' ? 'pointer' : 'default'
                                    }} onClick={async () => {
                                        if (item.type === 'boolean') {
                                            const newValue = isCompleted ? 0 : item.goal;
                                            await persistHabitValue(item, newValue, todayRecord?.id);
                                        }
                                    }}>{item.title}</span>
                                    
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{current}/{item.goal} {item.unit}</span>
                                        
                                        {item.type === 'boolean' && (
                                            <Button
                                                type={isCompleted ? 'primary' : 'default'}
                                                size="small"
                                                icon={<CheckCircleOutlined />}
                                                onClick={async (e) => {
                                                    e.stopPropagation();
                                                    const newValue = isCompleted ? 0 : item.goal;
                                                    await persistHabitValue(item, newValue, todayRecord?.id);
                                                }}
                                            />
                                        )}

                                        {item.type === 'count' && (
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
                                        )}
                                        
                                        {item.type === 'time' && (
                                            <Button 
                                                type="text" 
                                                size="small" 
                                                icon={<PlayCircleFilled style={{ color: 'var(--color-primary)' }} />} 
                                                onClick={() => {
                                                    if (localStorage.getItem('focus_active') === '1') {
                                                        message.warning('请先结束当前专注');
                                                        return;
                                                    }
                                                    window.dispatchEvent(new CustomEvent('start-focus-habit', { detail: item }));
                                                }}
                                            />
                                        )}
                                    </div>
                                </div>
                                <Progress percent={percent} size="small" strokeColor={item.color || "#f59e0b"} showInfo={false} />
                            </div>
                        );
                    })}
                    {data.habits.length === 0 && (
                        <div style={{ textAlign: 'center', padding: 20 }}>
                             <ClockCircleOutlined style={{ fontSize: 24, color: 'var(--color-text-tertiary)', marginBottom: 8 }} />
                             <div style={{ color: 'var(--color-text-tertiary)' }}>今日暂无计时习惯</div>
                        </div>
                    )}
                </div>}
             </div>
          </Card>
        </Col>)}

        {/* Column 4: 明日计划 */}
        {sectionVisibility.tomorrowTasks && (
        <Col {...sharedColumnProps} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <Card 
            title={
                <div
                    data-testid="daily-summary-tomorrow-header"
                    style={responsiveCardHeaderRowStyle}
                >
                    <div style={responsiveCardHeaderTitleStyle}>
                        <Space size={8} style={{ minWidth: 0 }}>
                            <CalendarOutlined style={{ color: 'var(--color-primary)' }} />
                            <span style={{ minWidth: 0 }}>明日计划</span>
                        </Space>
                    </div>
                    <div
                        data-testid="daily-summary-tomorrow-actions"
                        style={responsiveCardHeaderActionsStyle}
                    >
                        <Button 
                            type="primary" 
                            size="small"
                            shape="round"
                            icon={<PlusCircleOutlined />}
                            onClick={() => setIsPlanningModalVisible(true)}
                        >
                            开始计划
                        </Button>
                    </div>
                </div>
            } 
            style={cardStyle}
            styles={{
              header: headerStyle,
              title: responsiveCardTitleWrapperStyle,
              body: { padding: 24, display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'auto' },
            }}
          >
             <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
                <div style={{ flex: 1 }}>
                    {tomorrowTasks.map(item => (
                        <div 
                            key={item.id} 
                            style={{ padding: '8px 0', borderBottom: '1px solid var(--color-border-light)' }}
                        >
                            <div 
                                style={{ display: 'flex', alignItems: 'center', width: '100%', cursor: 'pointer' }}
                                onClick={() => {
                                    setViewingTask(item);
                                }}
                            >
                                <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--color-primary)', marginRight: 8, flexShrink: 0 }}></span>
                                <span style={{ color: 'var(--color-text-main)', flex: 1 }}>{item.title}</span>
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
                        </div>
                    ))}
                    {tomorrowTasks.length === 0 && (
                         <Empty 
                            image={Empty.PRESENTED_IMAGE_SIMPLE} 
                            description="暂无明日计划" 
                            style={{ margin: '24px 0' }}
                        />
                    )}
                </div>
            </div>
          </Card>
        </Col>)}
      </Row>
      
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

      <Modal
        title="今日记录模板设置"
        open={isTemplateModalVisible}
        onOk={handleSaveTemplate}
        onCancel={() => setIsTemplateModalVisible(false)}
        width={800}
      >
        <div style={{ marginBottom: 16 }}>
            <Text type="secondary">在此设置今日记录的默认模板。新的一天开始时，今日记录将自动填充此内容。</Text>
        </div>
        <div style={{ border: '1px solid var(--color-border)', borderRadius: 8, overflow: 'hidden' }}>
            <MarkdownEditor
                value={templateContent}
                onChange={(val) => setTemplateContent(val || '')}
                placeholder="输入Markdown格式的模板内容..."
                height={400}
                preview="live"
            />
        </div>
      </Modal>

      {/* Hidden Export Component */}
      {showExportContent && dailySummaryExportData && DailySummaryExportComponent && (
        <div
          data-export-capture-host="true"
          style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: 800 }}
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
