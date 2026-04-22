import React, { Suspense, lazy, useEffect, useState, useRef, useMemo } from 'react';
import { Alert, App, Button, Calendar, Card, Checkbox, Col, Divider, Empty, Input, Modal, Popover, Progress, Row, Segmented, Space, Statistic, Tag, Tooltip, Typography } from 'antd';
import { SmileOutlined, CheckCircleOutlined, ClockCircleOutlined, ExportOutlined, FireOutlined, CalendarOutlined, PlusCircleOutlined, PlayCircleFilled, InfoCircleOutlined, DownOutlined, UpOutlined, SettingOutlined, DeleteOutlined, RiseOutlined, RobotOutlined } from '@ant-design/icons';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { v4 as uuidv4 } from 'uuid';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { updateDeviceSettings } from '../commands/settings';
import { upsertJournalEntry } from '../commands/journals';
import { upsertHabitRecord } from '../commands/habits';
import { saveTask, saveTasks } from '../commands/tasks';
import type { DBData, DailyJournal, Habit, Task, TaskScene, TaskQuadrant, FocusLog, SleepRecord, DietRecord, DailyWater } from '../types';
import CustomLoading from '../components/CustomLoading';
import TaskEmptyState from '../components/TaskEmptyState';
import ProgressTaskItem from '../components/ProgressTaskItem';
import SleepCard from '../components/Sleep/SleepCard';
import DailyDietOverview from '../components/Diet/DailyDietOverview';
import { getDailyProjectCollections } from '../services/projectCollections';
import { isProjectTask } from '../services/projectRules';
import { buildPendingMemoryReminder } from '../services/aiPendingMemoryReminder';
import { isRegularTaskVisibleOnDate } from '../utils/taskDateVisibility';
import { formatDuration, formatTimeRange, getGreetingMessage, formatDate, formatWeekday } from '../utils/timeUtils';
import { findActiveHabitRecord, isActiveFocusLog, isActiveHabit, isActiveSyncEntity } from '../utils/syncFilters';
import { useDailyQuote } from '../hooks/useAphorism';
import { useTheme } from '../context/ThemeContext';
import { runExportWithDefaultPath } from '../utils/defaultExportPathFlow';
import { captureElementToPngDataUrl } from '../utils/exportCapture';
import { waitForExportContainerReady } from '../utils/exportRender';
import { buildDailySummaryExportData } from '../utils/dailySummaryExport';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../shared/settings';
import {
  buildAIAssistantLaunchRequest,
  getAIAssistantEntrySourceUi,
} from '../shared/ai/entrySourceUi';
import { buildDailySummaryAIContextSummary } from '../shared/ai/entryContextSummary';
import type { AIAssistantLaunchRequest } from '../types/ai';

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
}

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

const TOMORROW_TASK_LIST_ITEM_PATTERN = /^\s*(?:[-*+]\s+|\d+\.\s+)(?:\[[ xX]\]\s*)?(.+)$/;

const normalizeDraftTaskTitle = (value: string): string => value.trim().replace(/\s+/g, ' ');

const extractDraftTaskTitles = (value?: string): string[] => {
  if (!value?.trim()) {
    return [];
  }

  const seen = new Set<string>();

  return value
    .split(/\r?\n/)
    .map((line) => {
      const match = line.match(TOMORROW_TASK_LIST_ITEM_PATTERN);
      return match?.[1]?.trim() || '';
    })
    .filter((title) => {
      if (!title) {
        return false;
      }

      const normalizedTitle = normalizeDraftTaskTitle(title);
      if (seen.has(normalizedTitle)) {
        return false;
      }

      seen.add(normalizedTitle);
      return true;
    });
};

const buildPlannedTaskTitleSet = (tasks: Task[], targetDate: string): Set<string> =>
  new Set(
    tasks
      .filter(
        (task) =>
          !task.deletedAt
          && (task.planDate === targetDate || task.startDate === targetDate),
      )
      .map((task) => normalizeDraftTaskTitle(task.title)),
  );

const DailySummary: React.FC<DailySummaryProps> = ({ onNavigate, onOpenAIAssistant }) => {
  const { currentTheme } = useTheme();
  const { message, modal } = App.useApp();
  const quote = useDailyQuote();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<DBData | null>(null);
  const allowManualFocusEntry = data?.settings?.focus?.allowManualEntry ?? true;
  
  type ViewMode = 'today' | 'yesterday' | 'past';
  const [viewMode, setViewMode] = useState<ViewMode>('today');
  const [pastDate, setPastDate] = useState(() => dayjs().subtract(2, 'day').format('YYYY-MM-DD'));
  const [isPastPickerOpen, setIsPastPickerOpen] = useState(false);
  const [currentDate, setCurrentDate] = useState(() => dayjs().format('YYYY-MM-DD'));

  // Refs - must be declared before useEffect to maintain Hooks order
  const pageRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const dailySummaryExportComponentRef = useRef<DailySummaryExportComponentType | null>(null);
  const dataRef = useRef<DBData | null>(null);
  const journalsUpdateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingJournalSaveRef = useRef<DailyJournal | null>(null);
  const isProcessingRef = useRef(false);
  const defaultViewModeInitializedRef = useRef(false);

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

  useEffect(() => {
      // Load template on mount
      const savedTemplate = localStorage.getItem('dailyJournalTemplate') || '';
      setTemplateContent(savedTemplate);
  }, []);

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
      tomorrowPlan: journal.tomorrowPlan,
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
    try {
      setLoading(true);
      const dbData = await getDB();

      const dayStartHour = dbData.settings?.schedule.dayStartHour || 0;
      const now = dayjs();

      let effectiveViewMode: ViewMode = viewMode;
      if (!defaultViewModeInitializedRef.current) {
        effectiveViewMode = now.hour() < dayStartHour ? 'yesterday' : 'today';
        defaultViewModeInitializedRef.current = true;
        if (effectiveViewMode !== viewMode) setViewMode(effectiveViewMode);
      }

      const todayStr = now.format('YYYY-MM-DD');
      const yesterdayStr = now.subtract(1, 'day').format('YYYY-MM-DD');
      const targetDate =
        effectiveViewMode === 'today'
          ? todayStr
          : effectiveViewMode === 'yesterday'
            ? yesterdayStr
            : pastDate;

      if (targetDate !== currentDate) {
        setCurrentDate(targetDate);
      }

      const updatedData = { ...dbData };

      // 1. Initialize today's journal if not exists (using logicalDate)
      // Only initialize if viewMode is TODAY. We shouldn't auto-create yesterday's journal if viewing yesterday?
      // Or maybe we should if it's missing? 
      // Requirement: "If user forgot to export yesterday... switch to yesterday... display yesterday data".
      // So we just fetch/display. Initialization usually happens on "Today".
      
      // However, if we are viewing "Today", we must initialize.
      if (effectiveViewMode === 'today' && !updatedData.journals[targetDate]) {
        // Check for yesterday's "tomorrow plan"
        const yesterday = dayjs(targetDate).subtract(1, 'day').format('YYYY-MM-DD');
        const yesterdayJournal = updatedData.journals[yesterday];

        if (yesterdayJournal?.tomorrowPlan) {
            const existingTitleSet = buildPlannedTaskTitleSet(updatedData.tasks, targetDate);
            const listLines = extractDraftTaskTitles(yesterdayJournal.tomorrowPlan)
              .filter((title) => !existingTitleSet.has(normalizeDraftTaskTitle(title)));

            if (listLines.length > 0) {
                const newTasks: Task[] = listLines.map(line => ({
                    id: uuidv4(),
                    title: line,
                    status: 'todo',
                    isDailyPlan: true,
                    planDate: targetDate,
                    timeSpent: 0,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                }));

                const saveResult = await saveTasks(newTasks);
                updatedData.tasks = saveResult.tasks;
                message.info(`已将昨日计划的 ${newTasks.length} 项内容转为今日待办任务`);
            }
        }

        const template = localStorage.getItem('dailyJournalTemplate') || '';
        const newJournal: DailyJournal = {
          date: targetDate,
          lifeLog: template,
          tomorrowPlan: '',
          updatedAt: new Date().toISOString(),
        };
        const persistResult = await persistJournalEntry(newJournal);
        updatedData.journals = persistResult.journals || { ...updatedData.journals, [targetDate]: newJournal };
      }

      setData(updatedData);

    } catch (error) {
      console.error('Failed to fetch data:', error);
      message.error('数据加载失败');
    } finally {
      setLoading(false);
    }
  }, [currentDate, pastDate, persistJournalEntry, viewMode]);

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

  const updateCurrentJournal = (patch: Partial<Pick<DailyJournal, 'lifeLog' | 'tomorrowPlan'>>) => {
    const currentData = dataRef.current;
    if (!currentData) return;
    const currentJournal = currentData.journals[currentDate] || {
      date: currentDate,
      lifeLog: '',
      tomorrowPlan: '',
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

  const handleTomorrowPlanChange = (val: string) => {
    updateCurrentJournal({ tomorrowPlan: val });
  };

  const handleGenerateTomorrowTasksFromDraft = async () => {
    const currentData = dataRef.current;
    if (!currentData) {
      return;
    }

    const draft = currentData.journals[currentDate]?.tomorrowPlan ?? '';
    const draftTitles = extractDraftTaskTitles(draft);

    if (draftTitles.length === 0) {
      message.warning('草稿里没有可生成的列表任务');
      return;
    }

    const targetDate = dayjs(currentDate).add(1, 'day').format('YYYY-MM-DD');
    const existingTitleSet = buildPlannedTaskTitleSet(currentData.tasks, targetDate);
    const nextTitles = draftTitles.filter(
      (title) => !existingTitleSet.has(normalizeDraftTaskTitle(title)),
    );

    if (nextTitles.length === 0) {
      message.info('草稿中的列表任务已在明日计划中');
      return;
    }

    const nowIso = new Date().toISOString();
    const newTasks: Task[] = nextTitles.map((title) => ({
      id: uuidv4(),
      title,
      status: 'todo',
      isDailyPlan: true,
      planDate: targetDate,
      timeSpent: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    }));

    const saveResult = await saveTasks(newTasks, nowIso);
    const nextData = { ...currentData, tasks: saveResult.tasks };
    dataRef.current = nextData;
    setData(nextData);
    message.success(`已生成 ${nextTitles.length} 项明日任务`);
  };

  const handleTaskCheck = async (taskId: string, checked: boolean) => {
    const dbData = await getDB();
    const latestTasks = dbData.tasks || [];
    const latestTask = latestTasks.find(t => t.id === taskId);

    if (!latestTask || latestTask.deletedAt) {
      setData((prev) => (prev ? { ...prev, tasks: latestTasks } : prev));
      if (dataRef.current) dataRef.current = { ...dataRef.current, tasks: latestTasks };
      return;
    }

    const saveResult = await saveTask({
      ...latestTask,
      status: checked ? 'completed' : 'todo',
    });
    setData((prev) => (prev ? { ...prev, tasks: saveResult.tasks } : prev));
    if (dataRef.current) dataRef.current = { ...dataRef.current, tasks: saveResult.tasks };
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
    return data.tasks.filter((task) => isRegularTaskVisibleOnDate(task, currentDate));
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
    return data.tasks.filter(t => {
      if (t.deletedAt) return false;
      return t.planDate === tomorrow;
    });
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
  const dailySummaryExportData = useMemo(
    () => (data ? buildDailySummaryExportData(data, currentDate) : null),
    [currentDate, data],
  );
  const dailySummaryMemoryReminder = useMemo(() => buildPendingMemoryReminder(
    data?.aiMemoryCards,
    {
      surface: 'daily-summary',
      activeDate: currentDate,
    },
  ), [currentDate, data?.aiMemoryCards]);

  if (loading || !data) {
    return (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
            <CustomLoading size={48} />
        </div>
    );
  }

  const sectionVisibility = {
    ...DEFAULT_DAILY_SUMMARY_SECTIONS,
    ...data.settings?.dailySummary?.sections,
  };
  const dailySummarySourceUi = getAIAssistantEntrySourceUi('daily-summary');
  const currentJournal = data.journals[currentDate];
  const completedTodayTasks = displayRegularTasks.filter((task) => task.status === 'completed');
  const openTodayTasks = displayRegularTasks.filter((task) => task.status !== 'completed');
  const formatTaskPromptSection = (
    title: string,
    taskTitles: string[],
  ): string | null => (
    taskTitles.length > 0
      ? `${title}：\n${taskTitles.map((item) => `- ${item}`).join('\n')}`
      : null
  );
  const dailySummaryBaseContextSummary = buildDailySummaryAIContextSummary({
    currentDate,
    todayTaskTotal: displayRegularTasks.length,
    todayTaskCompleted: completedTodayTasks.length,
    tomorrowTaskCount: tomorrowTasks.length,
    lifeLogText: currentJournal?.lifeLog,
    tomorrowPlanText: currentJournal?.tomorrowPlan,
  });

  const handleOpenDailySummaryAI = (
    mode: 'capture' | 'wrap-up' | 'tomorrow-plan' | 'pending-memory' = 'capture',
  ) => {
    const sections: string[] = [];
    const completedTaskTitles = completedTodayTasks.slice(0, 5).map((task) => task.title);
    const openTaskTitles = openTodayTasks.slice(0, 5).map((task) => task.title);
    const tomorrowTaskTitles = tomorrowTasks.slice(0, 5).map((task) => task.title);
    const pendingReminderItems = dailySummaryMemoryReminder?.items ?? [];

    if (currentJournal?.lifeLog?.trim()) {
      sections.push(`今日记录：\n${currentJournal.lifeLog.trim()}`);
    }

    if (currentJournal?.tomorrowPlan?.trim()) {
      sections.push(`明日计划草稿：\n${currentJournal.tomorrowPlan.trim()}`);
    }

    const suggestedInput = sections.length > 0
      ? `${sections.join('\n\n')}\n\n请帮我整理成任务、今日总结补充和明日计划候选。`
      : dailySummarySourceUi.defaultSuggestedInput;
    const wrapUpInput = [
      currentJournal?.lifeLog?.trim()
        ? `今日记录：\n${currentJournal.lifeLog.trim()}`
        : '今天还没有写今日记录，请围绕今天已完成和仍待推进的事情帮我补一版收口草稿。',
      formatTaskPromptSection('今天已完成的任务', completedTaskTitles),
      formatTaskPromptSection('今天仍在推进的任务', openTaskTitles),
      '请帮我补一段今日总结，提炼需要进入周回顾的线索，并把明天要继续推进的事项整理成候选。',
    ].filter(Boolean).join('\n\n');
    const tomorrowPlanningInput = [
      currentJournal?.tomorrowPlan?.trim()
        ? `当前明日计划草稿：\n${currentJournal.tomorrowPlan.trim()}`
        : '当前明日计划还是空白，请帮我先整理一版可执行的明日计划。',
      formatTaskPromptSection('今天未完成、需要延续的事项', openTaskTitles),
      formatTaskPromptSection('明天已排进计划的任务', tomorrowTaskTitles),
      '请帮我补齐明日计划，并把需要单独追踪的事项拆成任务候选。',
    ].filter(Boolean).join('\n\n');
    const pendingMemoryInput = [
      pendingReminderItems.length > 0
        ? [
          '待确认记忆线索：',
          pendingReminderItems.map((item) => {
            const sourceSuffix = item.sourceLabel
              ? `（来源：${item.sourceLabel}${item.sourceDate ? `，${item.sourceDate}` : ''}）`
              : '';
            return `- ${item.title}：${item.summary}${sourceSuffix}`;
          }).join('\n'),
        ].join('\n')
        : '当前有待确认记忆，但线索信息暂不完整，请先补全可确认内容。',
      formatTaskPromptSection('今天仍在推进的任务', openTaskTitles),
      currentJournal?.lifeLog?.trim()
        ? `今日记录片段：\n${currentJournal.lifeLog.trim()}`
        : '今日记录还比较空，请优先帮我补充能支撑记忆确认的事实线索。',
      '请先给出需要追问的关键问题，再整理可确认的记忆草稿和对应任务候选。',
    ].filter(Boolean).join('\n\n');

    const nextSuggestedInput = mode === 'wrap-up'
      ? wrapUpInput
      : mode === 'tomorrow-plan'
        ? tomorrowPlanningInput
        : mode === 'pending-memory'
          ? pendingMemoryInput
        : suggestedInput;
    const nextContextSummary = mode === 'wrap-up'
      ? [
        dailySummaryBaseContextSummary,
        completedTaskTitles.length > 0
          ? `今日完成重点：${completedTaskTitles.join(' / ')}`
          : '今日完成重点仍为空',
        '当前入口：晚间收口',
      ].join('；')
      : mode === 'tomorrow-plan'
        ? [
          dailySummaryBaseContextSummary,
          openTaskTitles.length > 0
            ? `需要延续的事项：${openTaskTitles.join(' / ')}`
            : '当前没有明显需要延续的事项',
          '当前入口：明日规划',
        ].join('；')
        : mode === 'pending-memory'
          ? [
            dailySummaryBaseContextSummary,
            dailySummaryMemoryReminder?.headline ?? '当前待确认记忆线索需要补全',
            '当前入口：待确认记忆补全',
          ].join('；')
        : [
          dailySummaryBaseContextSummary,
          openTaskTitles.length > 0
            ? `今日未完成重点：${openTaskTitles.join(' / ')}`
            : '今日未完成重点为空',
        ].join('；');

    onOpenAIAssistant?.(buildAIAssistantLaunchRequest('daily-summary', {
      suggestedInput: nextSuggestedInput,
      contextSummary: nextContextSummary,
    }));
  };
  const visibleColumnCount = Math.max(
    [
      sectionVisibility.sleep || sectionVisibility.focus,
      sectionVisibility.diet || sectionVisibility.journal,
      sectionVisibility.tasks || sectionVisibility.projectProgress || sectionVisibility.habits,
      sectionVisibility.tomorrowPlan,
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
    <div ref={pageRef} style={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }}>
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
                    backdropFilter: 'blur(10px)'
                        }}
                    >
                    <Segmented
                        value={viewMode === 'past' ? null : viewMode}
                        onChange={(val) => {
                          setIsPastPickerOpen(false);
                          setViewMode(val as 'today' | 'yesterday');
                        }}
                        options={[
                            { 
                                label: (
                                    <div style={{ padding: '0 12px', fontWeight: viewMode === 'today' ? 600 : 400 }}>今日</div>
                                ), 
                                value: 'today' 
                            },
                            { 
                                label: (
                                    <div style={{ padding: '0 12px', fontWeight: viewMode === 'yesterday' ? 600 : 400 }}>昨日</div>
                                ), 
                                value: 'yesterday' 
                            }
                        ]}
                        style={{ 
                            background: 'transparent', 
                            color: 'white', 
                            border: 'none',
                        }}
                        className="custom-segmented-capsule"
                    />
                    <Popover
                      open={isPastPickerOpen}
                      onOpenChange={(open) => setIsPastPickerOpen(open)}
                      trigger="click"
                      placement="bottomRight"
                      styles={{
                        container: {
                          background: 'var(--color-bg-module)',
                          border: '1px solid var(--color-border-light)',
                          borderRadius: 12,
                          boxShadow: '0 10px 25px -5px var(--color-shadow)',
                        },
                      }}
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
                      <Button
                        type="text"
                        size="small"
                        onClick={() => {
                          setViewMode('past');
                          setIsPastPickerOpen(true);
                        }}
                        style={{
                          height: 32,
                          padding: '0 12px',
                          borderRadius: 999,
                          marginLeft: 4,
                          color: viewMode === 'past' ? 'var(--color-primary)' : 'rgba(255,255,255,0.8)',
                          background: viewMode === 'past' ? 'white' : 'transparent',
                          fontWeight: viewMode === 'past' ? 600 : 400,
                        }}
                      >
                        自选
                      </Button>
                    </Popover>
                    <style>
                    {`
                        .custom-segmented-capsule .ant-segmented-item-selected {
                            background: white !important;
                            color: var(--color-primary) !important;
                            border-radius: 999px !important;
                            box-shadow: 0 2px 8px rgba(0,0,0,0.15) !important;
                        }
                        .custom-segmented-capsule .ant-segmented-item {
                            color: rgba(255,255,255,0.8);
                            transition: all 0.3s;
                        }
                        .custom-segmented-capsule .ant-segmented-item:hover {
                            color: white;
                            background: rgba(255,255,255,0.1);
                            border-radius: 999px;
                        }
                    `}
                    </style>
                    </div>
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
                    <Button
                        data-testid="daily-summary-topbar-ai-button"
                        type="default"
                        size="large"
                        shape="round"
                        icon={<RobotOutlined />}
                        style={topBarJournalLibraryEntryButtonStyle}
                        onClick={() => handleOpenDailySummaryAI('capture')}
                    >
                        {dailySummarySourceUi.entryButtonLabel}
                    </Button>
                    <Button
                        data-testid="daily-summary-topbar-ai-wrap-up-button"
                        type="default"
                        size="large"
                        shape="round"
                        style={topBarJournalLibraryEntryButtonStyle}
                        onClick={() => handleOpenDailySummaryAI('wrap-up')}
                    >
                        AI 晚间收口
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
      {dailySummaryMemoryReminder ? (
        <Alert
          data-testid="daily-summary-pending-memory-reminder"
          type="info"
          showIcon
          style={{ marginTop: 12, marginBottom: 12, borderRadius: 12 }}
          title={dailySummaryMemoryReminder.headline}
          description={(
            <Space orientation="vertical" size={8} style={{ width: '100%' }}>
              <Text type="secondary">
                {dailySummaryMemoryReminder.detail}
              </Text>
              {dailySummaryMemoryReminder.items.map((item) => (
                <div key={item.id}>
                  <Text strong>{item.title}</Text>
                  <Text type="secondary">{`：${item.summary}`}</Text>
                  {item.sourceLabel ? (
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {item.sourceDate
                          ? `最近线索：${item.sourceLabel} · ${item.sourceDate}`
                          : `最近线索：${item.sourceLabel}`}
                      </Text>
                    </div>
                  ) : null}
                </div>
              ))}
              <div>
                <Button
                  data-testid="daily-summary-pending-memory-ai-button"
                  size="small"
                  icon={<RobotOutlined />}
                  onClick={() => handleOpenDailySummaryAI('pending-memory')}
                >
                  带着这些线索去 AI
                </Button>
              </div>
            </Space>
          )}
        />
      ) : null}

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
            dietRecords={data.dietRecords || []}
            waterRecord={(data.waterRecords || []).find(
              (r) => r.date === currentDate && isActiveSyncEntity(r),
            )}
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
                        <Button
                            type="text"
                            size="small"
                            icon={<RobotOutlined />}
                            data-testid="daily-summary-journal-ai-wrap-up"
                            onClick={() => handleOpenDailySummaryAI('wrap-up')}
                        >
                            AI 收口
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
            title={<Space><CheckCircleOutlined style={{ color: 'var(--color-primary)' }} /> 今日目标</Space>} 
            extra={
                <Tooltip title="添加任务">
                    <Button 
                        type="text" 
                        icon={<PlusCircleOutlined />} 
                        onClick={() => {
                            setEditingTask(null);
                            setIsTaskEditModalVisible(true);
                        }}
                    />
                </Tooltip>
            }
            style={cardStyle}
            styles={{ header: headerStyle, body: { padding: 24, display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'auto' } }}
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
                        
                        // Check if habit is due today
                        const isDue = (() => {
                            if (!isActiveHabit(item)) return false;
                            const { type, days, interval } = item.frequency;
                            const date = dayjs(currentDate);
                            if (type === 'daily') return true;
                            if (type === 'weekly') return days?.includes(date.day());
                            if (type === 'monthly') return days?.includes(date.date());
                            if (type === 'custom' && interval) {
                                const created = dayjs(item.createdAt);
                                const diff = date.diff(created, 'day');
                                return diff % interval === 0;
                            }
                            return false;
                        })();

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
        {sectionVisibility.tomorrowPlan && (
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
                        <Button size="small" onClick={handleGenerateTomorrowTasksFromDraft}>
                            从草稿生成任务
                        </Button>
                        <Button
                            size="small"
                            icon={<RobotOutlined />}
                            data-testid="daily-summary-tomorrow-ai-planning"
                            onClick={() => handleOpenDailySummaryAI('tomorrow-plan')}
                        >
                            AI 规划明天
                        </Button>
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
                <div style={{ marginBottom: 12 }}>
                    <Input.TextArea
                        data-testid="daily-summary-tomorrow-plan-input"
                        value={data.journals[currentDate]?.tomorrowPlan || ''}
                        onChange={(event) => handleTomorrowPlanChange(event.target.value)}
                        placeholder="先写自由想法；如需次日自动转待办，请使用 - 或 1. 列表格式"
                        autoSize={{ minRows: 4, maxRows: 8 }}
                    />
                </div>
                <Divider style={{ margin: '0 0 12px' }} />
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
