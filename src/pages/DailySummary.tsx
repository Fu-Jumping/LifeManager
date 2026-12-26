import React, { Suspense, lazy, useCallback, useEffect, useState, useRef, useMemo } from 'react';
import { App } from 'antd';
import { DSButton } from '../components/design-system';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { upsertJournalEntry } from '../commands/journals';
import { incrementHabitRecord, upsertHabitRecord } from '../commands/habits';
import { setTaskCompleted } from '../commands/tasks';
import type { DBData, DailyJournal, Habit, Task, FocusLog, SleepRecord, DietRecord, DailyWater } from '../types';
import { isProjectTask, getProjectStatus } from '../services/projectRules';
import { getDailyProjectCollections } from '../services/projectCollections';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import { resolveRecurringOccurrenceTask, resolveTasksForDate } from '../services/recurringTasks';
import { authorizeLocalMarkdownMedia, ensureLocalMediaAuthorized } from '../services/mediaAuthorization';
import {
  dedupeSleepRecordsByDate,
  findWaterRecordForDate,
  isNapOnlySleepRecord,
  resolveNetSleepDurationMinutes,
  resolveTotalNapDurationMinutes,
} from '../services/wellnessTrends';
import { QUALITY_OPTIONS } from '../components/Sleep/constants';
import { isRegularTaskVisibleOnDate } from '../utils/taskDateVisibility';
import { getGreetingMessage } from '../utils/timeUtils';
import { findActiveHabitRecord, isActiveFocusLog, isActiveHabit, isActiveSyncEntity } from '../utils/syncFilters';
import { isHabitDueOnDate } from '../utils/habitSchedule';
import { useDailyQuote } from '../hooks/useAphorism';
import { useLogicalToday } from '../hooks/useLogicalToday';
import { useTransientScrollbar } from '../hooks/useTransientScrollbar';
import { useTheme } from '../context/ThemeContext';
import { buildDailySummaryExportData, getTomorrowPlanTasks } from '../utils/dailySummaryExport';
import { buildDailySummaryAIContextSummary } from '../shared/ai/entryContextSummary';
import { DEFAULT_DAILY_SUMMARY_SECTIONS, mergeSettings } from '../shared/settings';
import HomeDailySummaryPage from './home/HomeDailySummaryPage';
import { formatLogicalDate, resolveLogicalDate, toLogicalDayMinutes } from '../utils/logicalDate';
import { sumSafePositive, toSafeFiniteNonNegative } from '../utils/numberSanitize';
import type {
  AIAssistantDailySummarySourceState,
  AIAssistantLaunchRequest,
} from '../types/ai';

import { PaperModal } from '../components/paper';
import PageLoadingState from '../components/PageLoadingState';
import { safeLocalStorageSetItem } from '../utils/storage';
import { showGlobalToast } from '../services/globalToast';
import { toAppUserFriendlyError } from '../shared/userFacingErrors';
import {
  clearRendererDirty,
  getExternalAgentWriteBlockedMessage,
  isExternalAgentWriteBlocked,
  markRendererDirty,
  subscribeExternalAgentLeaseState,
  trackInflightRendererFlush,
} from '../services/externalAgentLeaseState';

const DAILY_SUMMARY_UNSAVED_DRAFTS_KEY = 'lifemanager:daily-summary-unsaved-journal-drafts';
const DAILY_SUMMARY_CONFLICT_DRAFTS_KEY = 'lifemanager:daily-summary-conflict-journal-drafts';

const readJournalDraftMap = (storageKey: string): Record<string, DailyJournal> => {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, DailyJournal> = {};
    Object.entries(parsed as Record<string, unknown>).forEach(([, value]) => {
      if (
        value
        && typeof value === 'object'
        && typeof (value as DailyJournal).date === 'string'
        && typeof (value as DailyJournal).lifeLog === 'string'
      ) {
        const journal = value as DailyJournal;
        result[journal.date] = journal;
      }
    });
    return result;
  } catch {
    return {};
  }
};

const writeJournalDraftMap = (storageKey: string, drafts: Record<string, DailyJournal>) => {
  if (Object.keys(drafts).length === 0) {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore storage failure
    }
    return;
  }
  safeLocalStorageSetItem(storageKey, JSON.stringify(drafts));
};

const readUnsavedJournalDrafts = (): Record<string, DailyJournal> =>
  readJournalDraftMap(DAILY_SUMMARY_UNSAVED_DRAFTS_KEY);

const saveUnsavedJournalDraft = (journal: DailyJournal) => {
  const drafts = readUnsavedJournalDrafts();
  drafts[journal.date] = journal;
  writeJournalDraftMap(DAILY_SUMMARY_UNSAVED_DRAFTS_KEY, drafts);
};

const removeUnsavedJournalDraft = (date: string) => {
  const drafts = readUnsavedJournalDrafts();
  if (!Object.prototype.hasOwnProperty.call(drafts, date)) return;
  delete drafts[date];
  writeJournalDraftMap(DAILY_SUMMARY_UNSAVED_DRAFTS_KEY, drafts);
};

const readConflictJournalDrafts = (): Record<string, DailyJournal> =>
  readJournalDraftMap(DAILY_SUMMARY_CONFLICT_DRAFTS_KEY);

const stashConflictJournalDraft = (journal: DailyJournal) => {
  const drafts = readConflictJournalDrafts();
  drafts[journal.date] = journal;
  writeJournalDraftMap(DAILY_SUMMARY_CONFLICT_DRAFTS_KEY, drafts);
};

const removeConflictJournalDraft = (date: string) => {
  const drafts = readConflictJournalDrafts();
  if (!Object.prototype.hasOwnProperty.call(drafts, date)) return;
  delete drafts[date];
  writeJournalDraftMap(DAILY_SUMMARY_CONFLICT_DRAFTS_KEY, drafts);
};

const isExternalWriteLeaseError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; message?: unknown };
  if (record.code === 'EXTERNAL_WRITE_LEASE_ACTIVE' || record.code === 'EXTERNAL_AGENT_WRITE_LOCKED') {
    return true;
  }
  return typeof record.message === 'string' && record.message.includes('只读观战模式');
};

dayjs.locale('zh-cn');

const MarkdownEditor = lazy(() => import('../components/MarkdownEditor'));


const SupplementaryFocusModal = lazy(() => import('../components/SupplementaryFocusModal'));
const TomorrowPlanningModal = lazy(() => import('../components/TomorrowPlanningModal'));
const TaskEditModal = lazy(() => import('../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../components/ProgressTaskInfoModal'));

interface DailySummaryProps {
    onNavigate?: (key: string) => void;
    onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
    restoreState?: AIAssistantDailySummarySourceState | null;
    onRestoreStateApplied?: () => void;
    onAIContextStateChange?: (ctx: { date: string; summary: string } | null) => void;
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
  displayName?: string,
): { title: string; subtitle: string } => {
  const normalized = greeting.trim();
  if (!normalized) {
    return { title: '', subtitle: '' };
  }

  const sentenceMatch = normalized.match(/^(.+?[。！？!?])\s*(.*)$/u);
  if (sentenceMatch) {
    return {
      title: sentenceMatch[1].trim(),
      subtitle: sentenceMatch[2].trim(),
    };
  }

  const commaIndex = normalized.indexOf('，');
  if (commaIndex > 0 && commaIndex < normalized.length - 1) {
    const prefix = normalized.slice(0, commaIndex).trim();
    const trimmedName = displayName?.trim();
    if (!trimmedName || (prefix !== trimmedName && prefix !== `@${trimmedName}`)) {
      return {
        title: normalized.slice(0, commaIndex + 1).trim(),
        subtitle: normalized.slice(commaIndex + 1).trim(),
      };
    }
  }

  return {
    title: normalized,
    subtitle: '',
  };
};

const isSameResolvedTask = (left: Task, right: Task): boolean => (
  left === right || (
    left.id === right.id
    && left.title === right.title
    && (left.description ?? '') === (right.description ?? '')
    && left.status === right.status
    && left.planDate === right.planDate
    && left.startDate === right.startDate
    && left.endDate === right.endDate
    && left.dateMode === right.dateMode
    && left.startTime === right.startTime
    && left.endTime === right.endTime
    && left.scene === right.scene
    && left.quadrant === right.quadrant
    && left.estimatedTime === right.estimatedTime
    && left.timeSpent === right.timeSpent
    && left.isDailyPlan === right.isDailyPlan
    && left.color === right.color
    && left.createdAt === right.createdAt
    && left.updatedAt === right.updatedAt
    && left.deletedAt === right.deletedAt
    && left.archived === right.archived
    && left.occurrenceMeta?.taskId === right.occurrenceMeta?.taskId
    && left.occurrenceMeta?.occurrenceDate === right.occurrenceMeta?.occurrenceDate
    && left.occurrenceMeta?.effectiveDate === right.occurrenceMeta?.effectiveDate
    && left.occurrenceMeta?.source === right.occurrenceMeta?.source
  )
);

type DailySummaryExportComponentType = (typeof import('../components/DailySummaryExport'))['default'];

type PendingJournalSaveEntry = {
  journal: DailyJournal;
  timer?: ReturnType<typeof setTimeout>;
};

const DailySummary: React.FC<DailySummaryProps> = ({
  onNavigate,
  onOpenAIAssistant: _onOpenAIAssistant,
  restoreState,
  onRestoreStateApplied,
  onAIContextStateChange,
}) => {
  const { currentTheme, resolvedColorMode } = useTheme();
  const { message, modal } = App.useApp();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<DBData | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const allowManualFocusEntry = data?.settings?.focus?.allowManualEntry ?? true;
  const dayStartHour = data?.settings?.schedule?.dayStartHour ?? 0;
  const initialRestoreDate = restoreState?.activeDate;
  const initialRestoreDateRef = useRef(initialRestoreDate);
  initialRestoreDateRef.current = initialRestoreDate;
  const [templateInitialContent, setTemplateInitialContent] = useState('');
  const templateDiscardConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const [externalLeaseBlocked, setExternalLeaseBlocked] = useState(() => isExternalAgentWriteBlocked());
  const onAIContextStateChangeRef = useRef(onAIContextStateChange);
  onAIContextStateChangeRef.current = onAIContextStateChange;
  
  type ViewMode = 'today' | 'yesterday' | 'past';
  const [viewMode, setViewMode] = useState<ViewMode>(() => resolveDailySummaryViewMode(initialRestoreDate, dayStartHour));
  const [pastDate, setPastDate] = useState(() => initialRestoreDate ?? resolveLogicalDate(undefined, dayStartHour).subtract(2, 'day').format('YYYY-MM-DD'));

  // Refs - must be declared before useEffect to maintain Hooks order
  const pageRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const dailySummaryExportComponentRef = useRef<DailySummaryExportComponentType | null>(null);
  const dataRef = useRef<DBData | null>(null);
  const lastPersistedJournalByDateRef = useRef<Record<string, DailyJournal>>({});
  const pendingJournalSaveRef = useRef<Map<string, PendingJournalSaveEntry>>(new Map());
  const inFlightJournalSavesRef = useRef<Map<string, DailyJournal>>(new Map());
  const journalSaveQueueRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const flushJournalSaveRef = useRef<(options?: { suppressErrorToast?: boolean }) => Promise<void>>(async () => undefined);
  const scheduleJournalsUpdateRef = useRef<(journal: DailyJournal) => void>(() => undefined);
  const conflictConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const activeConflictPromptDateRef = useRef<string | null>(null);
  const prevExternalLeaseBlockedRef = useRef(externalLeaseBlocked);
  const currentDateRef = useRef('');
  const mountedRef = useRef(true);
  const fetchRequestIdRef = useRef(0);
  const isProcessingRef = useRef(false);
  const clearConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const isTemplateModalVisibleRef = useRef(false);
  const pendingTaskIdsRef = useRef<Set<string>>(new Set());
  const pendingHabitIdsRef = useRef<Set<string>>(new Set());
  const failedAutoInitDatesRef = useRef<Set<string>>(new Set());
  const [pendingTaskIds, setPendingTaskIds] = useState<ReadonlySet<string>>(() => new Set());
  const [pendingHabitIds, setPendingHabitIds] = useState<ReadonlySet<string>>(() => new Set());
  const [exportingDate, setExportingDate] = useState<string | null>(null);
  const defaultViewModeInitializedRef = useRef(Boolean(initialRestoreDate));
  const appliedRestoreDateRef = useRef<string | null>(initialRestoreDate ?? null);
  const pendingAlignRestoreDateRef = useRef<string | null>(initialRestoreDate ?? null);
  const restoreViewAlignedRef = useRef(false);
  const aiContextTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEmittedAIContextRef = useRef<{ date: string; summary: string } | null>(null);
  const pageScrollbar = useTransientScrollbar();

  const [isManualModalVisible, setIsManualModalVisible] = useState(false);
  const [isPlanningModalVisible, setIsPlanningModalVisible] = useState(false);
  
  // Task Edit Modal
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [viewingTask, setViewingTask] = useState<Task | null>(null);

  // Template States
  const [isTemplateModalVisible, setIsTemplateModalVisible] = useState(false);
  isTemplateModalVisibleRef.current = isTemplateModalVisible;
  const [templateContent, setTemplateContent] = useState('');
  const [showExportContent, setShowExportContent] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fetchRequestIdRef.current += 1;
      clearConfirmRef.current?.destroy();
      clearConfirmRef.current = null;
      templateDiscardConfirmRef.current?.destroy();
      templateDiscardConfirmRef.current = null;
      conflictConfirmRef.current?.destroy();
      conflictConfirmRef.current = null;
      activeConflictPromptDateRef.current = null;
      if (aiContextTimerRef.current) {
        clearTimeout(aiContextTimerRef.current);
        aiContextTimerRef.current = null;
      }
      lastEmittedAIContextRef.current = null;
      onAIContextStateChangeRef.current?.(null);
    };
  }, []);

  useEffect(() => {
    return subscribeExternalAgentLeaseState(() => {
      setExternalLeaseBlocked(isExternalAgentWriteBlocked());
    });
  }, []);

  const logicalToday = useLogicalToday(dayStartHour, {
    onBeforeDateChange: () => {
      // NOTES-10: 跨逻辑日（含 dayStartHour 切换及休眠唤醒）前先冲洗待保存的日记草稿，再推进逻辑日期。
      if (pendingJournalSaveRef.current.size > 0 || journalSaveQueueRef.current.size > 0) {
        void flushJournalSaveRef.current().catch(() => undefined);
      }
    },
  });
  const quote = useDailyQuote(logicalToday);
  const logicalYesterday = useMemo(
    () => dayjs(logicalToday).subtract(1, 'day').format('YYYY-MM-DD'),
    [logicalToday],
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
  currentDateRef.current = currentDate;

  useEffect(() => {
    setNowMs(Date.now());
  }, [logicalToday]);

  useEffect(() => {
    const refreshNow = () => {
      if (document.visibilityState === 'hidden') return;
      setNowMs(Date.now());
    };
    window.addEventListener('focus', refreshNow);
    document.addEventListener('visibilitychange', refreshNow);
    const intervalId = window.setInterval(refreshNow, 60_000);
    const unsubscribePowerResume = window.electronAPI?.onPowerResume?.(refreshNow);
    return () => {
      window.clearInterval(intervalId);
      unsubscribePowerResume?.();
      window.removeEventListener('focus', refreshNow);
      document.removeEventListener('visibilitychange', refreshNow);
    };
  }, []);

  useEffect(() => {
      // Load template on mount
      const savedTemplate = localStorage.getItem('dailyJournalTemplate') || '';
      setTemplateContent(savedTemplate);
  }, []);

  useEffect(() => {
    const restoreDate = restoreState?.activeDate;
    if (!restoreDate) {
      appliedRestoreDateRef.current = null;
      return;
    }

    if (appliedRestoreDateRef.current !== restoreDate) {
      appliedRestoreDateRef.current = restoreDate;
      const hasLoadedSettings = Boolean(dataRef.current);
      restoreViewAlignedRef.current = hasLoadedSettings;
      pendingAlignRestoreDateRef.current = hasLoadedSettings ? null : restoreDate;
      defaultViewModeInitializedRef.current = true;
      setViewMode(resolveDailySummaryViewMode(restoreDate, dayStartHour));
      setPastDate(restoreDate);
    }

    onRestoreStateApplied?.();
  }, [dayStartHour, onRestoreStateApplied, restoreState]);

  const handleOpenTemplateModal = useCallback(() => {
    const saved = localStorage.getItem('dailyJournalTemplate') || '';
    setTemplateInitialContent(saved);
    setTemplateContent(saved);
    setIsTemplateModalVisible(true);
  }, []);

  const closeTemplateModalNow = () => {
    setIsTemplateModalVisible(false);
    const saved = localStorage.getItem('dailyJournalTemplate') || '';
    setTemplateInitialContent(saved);
    setTemplateContent(saved);
  };

  const confirmCloseTemplateModal = (): boolean => {
    if (templateContent === templateInitialContent) {
      return true;
    }
    if (!templateDiscardConfirmRef.current) {
      templateDiscardConfirmRef.current = modal.confirm({
        title: '尚未保存模板修改，是否直接关闭？',
        content: '关闭后将丢失当前未保存的模板内容。',
        okText: '直接关闭',
        cancelText: '继续编辑',
        okType: 'danger',
        onOk: () => {
          templateDiscardConfirmRef.current = null;
          closeTemplateModalNow();
        },
        onCancel: () => {
          templateDiscardConfirmRef.current = null;
        },
      });
    }
    return false;
  };

  const handleCloseTemplateModal = () => {
    if (confirmCloseTemplateModal()) {
      closeTemplateModalNow();
    }
  };

  const handleSaveTemplate = () => {
      if (!isTemplateModalVisibleRef.current) return;
      if (!safeLocalStorageSetItem('dailyJournalTemplate', templateContent)) {
        message.error('模板保存失败，本地存储空间可能已满');
        return;
      }
      isTemplateModalVisibleRef.current = false;
      setTemplateInitialContent(templateContent);
      setIsTemplateModalVisible(false);
      message.success('模板已保存');
  };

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

  const clearRendererDirtyIfClean = React.useCallback(() => {
    if (
      pendingJournalSaveRef.current.size === 0
      && inFlightJournalSavesRef.current.size === 0
      && Object.keys(readUnsavedJournalDrafts()).length === 0
    ) {
      clearRendererDirty('daily-summary-journal');
    }
  }, []);

  const stashConflictJournalDraftIfChanged = React.useCallback((journal: DailyJournal): boolean => {
    const persistedLifeLog = lastPersistedJournalByDateRef.current[journal.date]?.lifeLog ?? '';
    if (journal.lifeLog === persistedLifeLog) {
      return false;
    }
    stashConflictJournalDraft(journal);
    return true;
  }, []);

  const persistJournalEntry = React.useCallback((
    journal: DailyJournal,
    options?: { createIfMissing?: boolean },
  ) => {
    inFlightJournalSavesRef.current.set(journal.date, journal);
    const previous = journalSaveQueueRef.current.get(journal.date) ?? Promise.resolve();

    const task = previous
      .catch(() => undefined)
      .then(async () => {
        let saveSucceeded = false;
        try {
          const result = await upsertJournalEntry({
            date: journal.date,
            lifeLog: journal.lifeLog,
            ...(options?.createIfMissing ? { createIfMissing: true } : {}),
          });

          if (!result.success) {
            throw new Error(result.error || 'Failed to save journal entry');
          }

          saveSucceeded = true;
          lastPersistedJournalByDateRef.current[journal.date] = result.journal ?? journal;
          if (
            !pendingJournalSaveRef.current.has(journal.date)
            && inFlightJournalSavesRef.current.get(journal.date) === journal
          ) {
            removeUnsavedJournalDraft(journal.date);
          }
          return result;
        } finally {
          if (inFlightJournalSavesRef.current.get(journal.date) === journal) {
            inFlightJournalSavesRef.current.delete(journal.date);
          }
          if (saveSucceeded) {
            clearRendererDirtyIfClean();
          }
        }
      });

    journalSaveQueueRef.current.set(journal.date, task);
    void task.catch(() => undefined).finally(() => {
      if (journalSaveQueueRef.current.get(journal.date) === task) {
        journalSaveQueueRef.current.delete(journal.date);
      }
    });

    return task;
  }, [clearRendererDirtyIfClean]);

  const flushJournalSave = React.useCallback(async (options?: { suppressErrorToast?: boolean }) => {
    const suppressErrorToast = options?.suppressErrorToast === true;
    const pendingEntries = Array.from(pendingJournalSaveRef.current.values());
    if (pendingEntries.length === 0) {
      const activeSaves = Array.from(journalSaveQueueRef.current.values());
      if (activeSaves.length === 0) return;
      const activeJournals = Array.from(inFlightJournalSavesRef.current.entries());
      const activeResults = await Promise.allSettled(activeSaves);
      const activeFailed = activeResults.find((item): item is PromiseRejectedResult => item.status === 'rejected');
      if (activeFailed) {
        if (isExternalWriteLeaseError(activeFailed.reason) || isExternalAgentWriteBlocked()) {
          let stashed = false;
          activeJournals.forEach(([, journal]) => {
            if (stashConflictJournalDraftIfChanged(journal)) {
              stashed = true;
            }
            pendingJournalSaveRef.current.delete(journal.date);
            removeUnsavedJournalDraft(journal.date);
          });
          clearRendererDirtyIfClean();
          message.warning({
            key: 'external-agent-write-blocked',
            content: stashed
              ? '当前处于只读观战模式，未能保存的日记草稿已暂存，恢复可写后可在「每日总结」恢复'
              : getExternalAgentWriteBlockedMessage(),
          });
          return;
        }
        console.error('Failed to await in-flight journal save:', activeFailed.reason);
        if (!suppressErrorToast) {
          message.error('保存失败，请重试');
        }
        throw activeFailed.reason;
      }
      return;
    }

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
    let firstFailure: unknown = null;
    let stashedOnLeaseBlock = false;
    results.forEach((item, index) => {
      if (item.status === 'rejected') {
        if (firstFailure === null) {
          firstFailure = item.reason;
        }
        const failedJournal = journalsToFlush[index];
        if (isExternalWriteLeaseError(item.reason) || isExternalAgentWriteBlocked()) {
          if (stashConflictJournalDraftIfChanged(failedJournal)) {
            stashedOnLeaseBlock = true;
          }
          pendingJournalSaveRef.current.delete(failedJournal.date);
          removeUnsavedJournalDraft(failedJournal.date);
          clearRendererDirtyIfClean();
        } else if (!pendingJournalSaveRef.current.has(failedJournal.date)) {
          pendingJournalSaveRef.current.set(failedJournal.date, { journal: failedJournal });
          saveUnsavedJournalDraft(failedJournal);
          markRendererDirty('daily-summary-journal', '今日记录');
        }
      }
    });
    if (firstFailure !== null) {
      if (isExternalWriteLeaseError(firstFailure) || isExternalAgentWriteBlocked()) {
        message.warning({
          key: 'external-agent-write-blocked',
          content: stashedOnLeaseBlock
            ? '当前处于只读观战模式，未能保存的日记草稿已暂存，恢复可写后可在「每日总结」恢复'
            : getExternalAgentWriteBlockedMessage(),
        });
        return;
      }
      console.error('Failed to flush journal save:', firstFailure);
      if (!suppressErrorToast) {
        message.error('保存失败，请重试');
      }
      throw firstFailure;
    }
  }, [clearRendererDirtyIfClean, message, persistJournalEntry, stashConflictJournalDraftIfChanged]);
  flushJournalSaveRef.current = flushJournalSave;

  const handleStartHabitFocus = React.useCallback((habit: Habit) => {
    window.dispatchEvent(new CustomEvent('start-focus-habit', { detail: habit }));
  }, []);

  const patchData = React.useCallback((updater: (prev: DBData) => DBData) => {
    if (!dataRef.current) return;
    fetchRequestIdRef.current += 1;
    dataRef.current = updater(dataRef.current);
    setData((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      dataRef.current = next;
      return next;
    });
  }, []);

  const applyHabitRecords = React.useCallback((nextRecords: DBData['habitRecords']) => {
    patchData((prev) => ({ ...prev, habitRecords: nextRecords }));
  }, [patchData]);

  const persistHabitValue = React.useCallback(async (
    habit: Habit,
    value: number,
    existingRecordId?: string,
  ) => {
    if (pendingHabitIdsRef.current.has(habit.id)) return null;
    pendingHabitIdsRef.current.add(habit.id);
    setPendingHabitIds(new Set(pendingHabitIdsRef.current));
    try {
      const persistedRecordId = existingRecordId?.startsWith('optimistic:')
        ? undefined
        : existingRecordId;
      const result = await upsertHabitRecord({
        id: persistedRecordId,
        habitId: habit.id,
        date: currentDate,
        value,
      });

      applyHabitRecords(result.records);
      return result;
    } catch (error) {
      console.error('Failed to persist habit record:', error);
      message.error('更新习惯记录失败，请重试');
      return null;
    } finally {
      pendingHabitIdsRef.current.delete(habit.id);
      setPendingHabitIds(new Set(pendingHabitIdsRef.current));
    }
  }, [applyHabitRecords, currentDate, message]);

  const promptNextConflictDraft = React.useCallback(() => {
    if (!mountedRef.current || isExternalAgentWriteBlocked()) return;
    if (activeConflictPromptDateRef.current !== null || conflictConfirmRef.current) return;

    const conflictDrafts = readConflictJournalDrafts();
    const pendingCandidates: DailyJournal[] = [];

    Object.values(conflictDrafts).forEach((draft) => {
      const persistedLifeLog = lastPersistedJournalByDateRef.current[draft.date]?.lifeLog ?? '';
      if (draft.lifeLog === persistedLifeLog) {
        removeConflictJournalDraft(draft.date);
        return;
      }
      pendingCandidates.push(draft);
    });

    if (pendingCandidates.length === 0) return;

    pendingCandidates.sort((a, b) => {
      if (a.date === currentDateRef.current) return -1;
      if (b.date === currentDateRef.current) return 1;
      return b.date.localeCompare(a.date);
    });

    const targetDraft = pendingCandidates[0];
    activeConflictPromptDateRef.current = targetDraft.date;

    conflictConfirmRef.current = modal.confirm({
      title: `发现 ${targetDraft.date} 未保存的暂存草稿`,
      content: `此前在只读观战模式期间，${targetDraft.date} 的日记有未保存的编辑内容（共 ${targetDraft.lifeLog.length} 字）。是否恢复这份暂存草稿？`,
      okText: '恢复暂存草稿',
      cancelText: '放弃暂存草稿',
      onOk: () => {
        conflictConfirmRef.current = null;
        activeConflictPromptDateRef.current = null;
        if (!mountedRef.current) return;
        if (isExternalAgentWriteBlocked()) {
          message.warning({
            key: 'external-agent-write-blocked',
            content: getExternalAgentWriteBlockedMessage(),
          });
          return;
        }
        removeConflictJournalDraft(targetDraft.date);
        const restoredJournal: DailyJournal = {
          ...targetDraft,
          updatedAt: new Date().toISOString(),
        };
        patchData((prev) => ({
          ...prev,
          journals: {
            ...prev.journals,
            [restoredJournal.date]: restoredJournal,
          },
        }));
        scheduleJournalsUpdateRef.current(restoredJournal);
        promptNextConflictDraft();
      },
      onCancel: () => {
        conflictConfirmRef.current = null;
        activeConflictPromptDateRef.current = null;
        removeConflictJournalDraft(targetDraft.date);
        if (mountedRef.current) {
          promptNextConflictDraft();
        }
      },
    });
  }, [message, modal, patchData]);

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

      lastPersistedJournalByDateRef.current = { ...rawSnapshot.journals };

      const recoverableDrafts = readUnsavedJournalDrafts();
      Object.values(recoverableDrafts).forEach((draft) => {
        if (rawSnapshot.journals[draft.date]?.lifeLog === draft.lifeLog) {
          removeUnsavedJournalDraft(draft.date);
        } else if (
          !pendingJournalSaveRef.current.has(draft.date)
          && !inFlightJournalSavesRef.current.has(draft.date)
        ) {
          pendingJournalSaveRef.current.set(draft.date, { journal: draft });
          markRendererDirty('daily-summary-journal', '今日记录');
        }
      });

      const dbData: DBData = {
        ...rawSnapshot,
        journals: mergeJournalsPreservingPending(rawSnapshot.journals),
      };

      const resolvedDayStartHour = dbData.settings?.schedule?.dayStartHour ?? 0;
      if (!defaultViewModeInitializedRef.current) {
        defaultViewModeInitializedRef.current = true;
        setViewMode('today');
        if (!initialRestoreDateRef.current) {
          setPastDate(resolveLogicalDate(undefined, resolvedDayStartHour).subtract(2, 'day').format('YYYY-MM-DD'));
        }
      } else if (pendingAlignRestoreDateRef.current && !restoreViewAlignedRef.current) {
        const restoreDateToAlign = pendingAlignRestoreDateRef.current;
        pendingAlignRestoreDateRef.current = null;
        restoreViewAlignedRef.current = true;
        setViewMode(resolveDailySummaryViewMode(restoreDateToAlign, resolvedDayStartHour));
      }

      failedAutoInitDatesRef.current.clear();
      dataRef.current = dbData;
      setData(dbData);

      if (!isExternalAgentWriteBlocked()) {
        promptNextConflictDraft();
      }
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
  }, [mergeJournalsPreservingPending, message, promptNextConflictDraft]);

  const handleIncrementHabit = React.useCallback(async (habit: Habit) => {
    if (pendingHabitIdsRef.current.has(habit.id)) return;
    pendingHabitIdsRef.current.add(habit.id);
    setPendingHabitIds(new Set(pendingHabitIdsRef.current));
    const targetDate = currentDate;
    patchData((prev) => {
      const existing = findActiveHabitRecord(prev.habitRecords, habit.id, targetDate);
      const baseValue = toSafeFiniteNonNegative(existing?.value, 0);
      const nextValue = baseValue + 1;
      const completed = nextValue >= Math.max(1, habit.goal || 1);
      const nextRecords = existing
        ? prev.habitRecords.map((item) => (
            item === existing || (Boolean(existing.id) && item.id === existing.id)
              ? { ...item, value: nextValue, completed }
              : item
          ))
        : [
            ...prev.habitRecords,
            {
              id: `optimistic:${habit.id}:${targetDate}`,
              habitId: habit.id,
              date: targetDate,
              value: nextValue,
              completed,
            },
          ];
      return { ...prev, habitRecords: nextRecords };
    });
    try {
      const result = await incrementHabitRecord({
        habitId: habit.id,
        date: targetDate,
        delta: 1,
      });
      applyHabitRecords(result.records);
    } catch (error) {
      console.error('Failed to increment habit record:', error);
      message.error('更新习惯记录失败，请重试');
      await fetchData();
    } finally {
      pendingHabitIdsRef.current.delete(habit.id);
      setPendingHabitIds(new Set(pendingHabitIdsRef.current));
    }
  }, [applyHabitRecords, currentDate, fetchData, message, patchData]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    const wasBlocked = prevExternalLeaseBlockedRef.current;
    prevExternalLeaseBlockedRef.current = externalLeaseBlocked;
    if (wasBlocked && !externalLeaseBlocked && mountedRef.current) {
      failedAutoInitDatesRef.current.clear();
      void fetchData();
    }
  }, [externalLeaseBlocked, fetchData]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;
      if (detail.key === 'tasks' && Array.isArray(detail.value)) {
        const nextTasks = detail.value as Task[];
        patchData((prev) => ({ ...prev, tasks: nextTasks }));
      }
      if (detail.key === 'taskOccurrences' && Array.isArray(detail.value)) {
        const nextOccurrences = detail.value as NonNullable<DBData['taskOccurrences']>;
        patchData((prev) => ({ ...prev, taskOccurrences: nextOccurrences }));
      }
      if (detail.key === 'habits' && Array.isArray(detail.value)) {
        const nextHabits = detail.value as Habit[];
        patchData((prev) => ({ ...prev, habits: nextHabits }));
      }
      if (detail.key === 'habitRecords' && Array.isArray(detail.value)) {
        const nextHabitRecords = detail.value as DBData['habitRecords'];
        patchData((prev) => ({ ...prev, habitRecords: nextHabitRecords }));
      }
      if (detail.key === 'journals' && detail.value) {
        const incomingJournals = detail.value as DBData['journals'];
        lastPersistedJournalByDateRef.current = { ...incomingJournals };
        const nextJournals = mergeJournalsPreservingPending(incomingJournals);
        patchData((prev) => ({ ...prev, journals: nextJournals }));
      }
      if (detail.key === 'focusLogs' && Array.isArray(detail.value)) {
        const nextFocusLogs = detail.value as FocusLog[];
        patchData((prev) => ({ ...prev, focusLogs: nextFocusLogs }));
      }
      if (detail.key === 'sleepRecords' && Array.isArray(detail.value)) {
        const nextSleepRecords = detail.value as SleepRecord[];
        patchData((prev) => ({ ...prev, sleepRecords: nextSleepRecords }));
      }
      if (detail.key === 'settings') {
        const nextSettings = (
          detail.value && typeof detail.value === 'object'
            ? detail.value
            : mergeSettings()
        ) as DBData['settings'];
        patchData((prev) => ({ ...prev, settings: nextSettings }));
      }
      if (detail.key === 'dietRecords' && Array.isArray(detail.value)) {
        const nextDietRecords = detail.value as DietRecord[];
        patchData((prev) => ({ ...prev, dietRecords: nextDietRecords }));
      }
      if (detail.key === 'waterRecords' && Array.isArray(detail.value)) {
        const nextWaterRecords = detail.value as DailyWater[];
        patchData((prev) => ({ ...prev, waterRecords: nextWaterRecords }));
      }
      if (detail.key === 'aiMemoryCards' && Array.isArray(detail.value)) {
        const nextCards = detail.value as DBData['aiMemoryCards'];
        patchData((prev) => ({ ...prev, aiMemoryCards: nextCards }));
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, [mergeJournalsPreservingPending, patchData]);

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

  const sectionVisibility = useMemo(
    () => ({
      ...DEFAULT_DAILY_SUMMARY_SECTIONS,
      ...data?.settings?.dailySummary?.sections,
    }),
    [data?.settings?.dailySummary?.sections],
  );

  useEffect(() => {
    if (!sectionVisibility.journal) {
      failedAutoInitDatesRef.current.delete(currentDate);
    }
  }, [currentDate, sectionVisibility.journal]);

  useEffect(() => {
    if (
      !data
      || viewMode !== 'today'
      || !sectionVisibility.journal
      || data.journals[currentDate]
      || isExternalAgentWriteBlocked()
      || failedAutoInitDatesRef.current.has(currentDate)
    ) {
      return;
    }

    const template = localStorage.getItem('dailyJournalTemplate') || '';
    const newJournal: DailyJournal = {
      date: currentDate,
      lifeLog: template,
      updatedAt: new Date().toISOString(),
    };

    setData((prev) => {
      if (!prev || prev.journals[currentDate]) return prev;
      const merged = {
        ...prev,
        journals: {
          ...prev.journals,
          [currentDate]: newJournal,
        },
      };
      dataRef.current = merged;
      return merged;
    });
    if (dataRef.current && !dataRef.current.journals[currentDate]) {
      dataRef.current = {
        ...dataRef.current,
        journals: {
          ...dataRef.current.journals,
          [currentDate]: newJournal,
        },
      };
    }

    void persistJournalEntry(newJournal, { createIfMissing: true })
      .then((result) => {
        failedAutoInitDatesRef.current.delete(newJournal.date);
        const persisted = result?.journal;
        if (!persisted || persisted.date !== newJournal.date || persisted.lifeLog === newJournal.lifeLog) {
          return;
        }
        // NOTES-10: 自动初始化返回时，若用户在途已有新输入或待落盘写入，绝不覆写并发草稿。
        if (
          pendingJournalSaveRef.current.has(persisted.date)
          || inFlightJournalSavesRef.current.has(persisted.date)
        ) {
          return;
        }
        patchData((prev) => ({
          ...prev,
          journals: mergeJournalsPreservingPending({
            ...prev.journals,
            [persisted.date]: persisted,
          }),
        }));
      })
      .catch((error) => {
        console.error('Failed to initialize today journal', error);
        if (!(isExternalWriteLeaseError(error) || isExternalAgentWriteBlocked())) {
          failedAutoInitDatesRef.current.add(newJournal.date);
        }
        if (
          pendingJournalSaveRef.current.has(newJournal.date)
          || inFlightJournalSavesRef.current.has(newJournal.date)
        ) {
          return;
        }
        if (!mountedRef.current) return;
        patchData((prev) => {
          if (prev.journals[newJournal.date] !== newJournal) {
            return prev;
          }
          const nextJournals = { ...prev.journals };
          delete nextJournals[newJournal.date];
          return {
            ...prev,
            journals: nextJournals,
          };
        });
      });
  }, [
    currentDate,
    data,
    externalLeaseBlocked,
    mergeJournalsPreservingPending,
    patchData,
    persistJournalEntry,
    sectionVisibility.journal,
    viewMode,
  ]);

  // Sync viewingTask with data.tasks (including resolved recurring task occurrences)
  useEffect(() => {
    if (!viewingTask || !data) return;

    if (viewingTask.occurrenceMeta?.source === 'resolved-recurring-occurrence') {
      const updatedOccurrence = resolveRecurringOccurrenceTask(
        data,
        viewingTask.occurrenceMeta.taskId,
        viewingTask.occurrenceMeta.occurrenceDate,
      );
      if (!updatedOccurrence || updatedOccurrence.deletedAt) {
        setViewingTask(null);
      } else if (!isSameResolvedTask(updatedOccurrence, viewingTask)) {
        setViewingTask(updatedOccurrence);
      }
      return;
    }

    const updated = data.tasks.find((t) => t.id === viewingTask.id);
    if (!updated || updated.deletedAt) {
      setViewingTask(null);
    } else if (updated !== viewingTask) {
      setViewingTask(updated);
    }
  }, [data, viewingTask]);

  useEffect(() => {
    const unsubscribeBeforeQuit = window.electronAPI?.onBeforeQuitFlush?.(async () => {
      if (isExternalAgentWriteBlocked()) {
        return;
      }
      await flushJournalSave().catch(() => undefined);
    });
    const handlePageHide = () => {
      if (isExternalAgentWriteBlocked()) {
        return;
      }
      if (pendingJournalSaveRef.current.size > 0 || journalSaveQueueRef.current.size > 0) {
        void flushJournalSave().catch(() => undefined);
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      unsubscribeBeforeQuit?.();
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [flushJournalSave]);

  useEffect(() => {
    const pendingJournalSaves = pendingJournalSaveRef.current;
    const inFlightJournalSaves = inFlightJournalSavesRef.current;
    const journalSaveQueues = journalSaveQueueRef.current;
    return () => {
      const pendingEntries = Array.from(pendingJournalSaves.values());
      const inFlightEntries = Array.from(inFlightJournalSaves.values());
      const activeQueues = Array.from(journalSaveQueues.entries());
      const preExistingUnsaved = Object.values(readUnsavedJournalDrafts());

      if (
        pendingEntries.length === 0
        && inFlightEntries.length === 0
        && activeQueues.length === 0
        && preExistingUnsaved.length === 0
      ) {
        clearRendererDirty('daily-summary-journal');
        return;
      }

      if (isExternalAgentWriteBlocked()) {
        const handledDates = new Set<string>();
        let stashedCount = 0;

        pendingEntries.forEach((entry) => {
          if (entry.timer) clearTimeout(entry.timer);
          handledDates.add(entry.journal.date);
          if (stashConflictJournalDraftIfChanged(entry.journal)) {
            stashedCount += 1;
          }
          removeUnsavedJournalDraft(entry.journal.date);
        });
        inFlightEntries.forEach((journal) => {
          if (!handledDates.has(journal.date)) {
            handledDates.add(journal.date);
            if (stashConflictJournalDraftIfChanged(journal)) {
              stashedCount += 1;
            }
          }
          removeUnsavedJournalDraft(journal.date);
        });
        preExistingUnsaved.forEach((draft) => {
          if (!handledDates.has(draft.date)) {
            handledDates.add(draft.date);
            if (stashConflictJournalDraftIfChanged(draft)) {
              stashedCount += 1;
            }
          }
          removeUnsavedJournalDraft(draft.date);
        });
        pendingJournalSaves.clear();
        if (
          pendingJournalSaves.size === 0
          && Object.keys(readUnsavedJournalDrafts()).length === 0
        ) {
          clearRendererDirty('daily-summary-journal');
        }
        if (stashedCount > 0) {
          showGlobalToast({
            type: 'warning',
            key: 'external-agent-write-blocked',
            content: '当前处于只读观战模式，未能保存的日记草稿已暂存，恢复可写后可在「每日总结」恢复',
          });
        }
        return;
      }

      pendingJournalSaves.clear();

      const handleUnmountPersistFailure = (journal: DailyJournal, error: unknown) => {
        if (isExternalWriteLeaseError(error) || isExternalAgentWriteBlocked()) {
          const stashed = stashConflictJournalDraftIfChanged(journal);
          pendingJournalSaves.delete(journal.date);
          removeUnsavedJournalDraft(journal.date);
          clearRendererDirtyIfClean();
          showGlobalToast({
            type: 'warning',
            key: 'external-agent-write-blocked',
            content: stashed
              ? '当前处于只读观战模式，未能保存的日记草稿已暂存，恢复可写后可在「每日总结」恢复'
              : getExternalAgentWriteBlockedMessage(),
          });
          return;
        }

        console.error('Failed to persist journals on unmount', error);
        if (!pendingJournalSaves.has(journal.date)) {
          pendingJournalSaves.set(journal.date, { journal });
        }
        saveUnsavedJournalDraft(journal);
        markRendererDirty('daily-summary-journal', '今日记录');
        showGlobalToast({
          type: 'warning',
          key: 'daily-summary-unmount-save-failed',
          content: '今日记录保存失败，已暂存草稿，请返回「每日总结」页面检查并重试保存',
          duration: 5,
        });
      };

      const flushedDates = new Set<string>();
      pendingEntries.forEach((entry) => {
        if (entry.timer) {
          clearTimeout(entry.timer);
        }
        flushedDates.add(entry.journal.date);
        saveUnsavedJournalDraft(entry.journal);
        void trackInflightRendererFlush(
          'daily-summary-journal',
          persistJournalEntry(entry.journal),
        ).catch((error) => {
          handleUnmountPersistFailure(entry.journal, error);
        });
      });

      activeQueues.forEach(([date, promise]) => {
        if (flushedDates.has(date)) {
          return;
        }
        const inFlightJournal = inFlightJournalSaves.get(date);
        if (!inFlightJournal) {
          void trackInflightRendererFlush('daily-summary-journal', promise);
          return;
        }
        saveUnsavedJournalDraft(inFlightJournal);
        void trackInflightRendererFlush('daily-summary-journal', promise).catch((error) => {
          handleUnmountPersistFailure(inFlightJournal, error);
        });
      });
    };
  }, [clearRendererDirtyIfClean, persistJournalEntry, stashConflictJournalDraftIfChanged]);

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

  const scheduleJournalsUpdate = useCallback((journal: DailyJournal) => {
    const existing = pendingJournalSaveRef.current.get(journal.date);
    if (existing?.timer) {
      clearTimeout(existing.timer);
    }
    saveUnsavedJournalDraft(journal);
    markRendererDirty('daily-summary-journal', '今日记录');
    const entry: PendingJournalSaveEntry = { journal };
    entry.timer = setTimeout(async () => {
      try {
        const currentEntry = pendingJournalSaveRef.current.get(journal.date);
        if (currentEntry !== entry) return;
        pendingJournalSaveRef.current.delete(journal.date);
        await persistJournalEntry(entry.journal);
      } catch (error) {
        if (isExternalWriteLeaseError(error) || isExternalAgentWriteBlocked()) {
          const stashed = stashConflictJournalDraftIfChanged(entry.journal);
          pendingJournalSaveRef.current.delete(journal.date);
          removeUnsavedJournalDraft(journal.date);
          clearRendererDirtyIfClean();
          message.warning({
            key: 'external-agent-write-blocked',
            content: stashed
              ? '当前处于只读观战模式，未能保存的日记草稿已暂存，恢复可写后可在「每日总结」恢复'
              : getExternalAgentWriteBlockedMessage(),
          });
          return;
        }
        if (!pendingJournalSaveRef.current.has(journal.date)) {
          pendingJournalSaveRef.current.set(journal.date, { journal: entry.journal });
          saveUnsavedJournalDraft(entry.journal);
          markRendererDirty('daily-summary-journal', '今日记录');
        }
        console.error('Failed to update journals:', error);
        message.error('保存失败，请重试');
      }
    }, 400);
    pendingJournalSaveRef.current.set(journal.date, entry);
  }, [clearRendererDirtyIfClean, message, persistJournalEntry, stashConflictJournalDraftIfChanged]);
  scheduleJournalsUpdateRef.current = scheduleJournalsUpdate;

  const updateCurrentJournal = useCallback((
    patch: Partial<Pick<DailyJournal, 'lifeLog'>>,
    targetDateOverride?: string,
  ) => {
    if (isExternalAgentWriteBlocked()) {
      message.warning({
        key: 'external-agent-write-blocked',
        content: getExternalAgentWriteBlockedMessage(),
      });
      return;
    }
    const currentData = dataRef.current;
    if (!currentData) return;
    const targetDate = targetDateOverride || currentDate;
    const currentJournal = currentData.journals[targetDate] || {
      date: targetDate,
      lifeLog: '',
      updatedAt: new Date().toISOString(),
    };
    const nextJournal: DailyJournal = {
      ...currentJournal,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    patchData((prev) => ({
      ...prev,
      journals: {
        ...prev.journals,
        [targetDate]: nextJournal,
      },
    }));
    scheduleJournalsUpdate(nextJournal);
  }, [currentDate, message, patchData, scheduleJournalsUpdate]);

  const handleLifeLogChange = useCallback((val: string, targetDate?: string) => {
    updateCurrentJournal({ lifeLog: val }, targetDate);
  }, [updateCurrentJournal]);

  const handleClearContent = useCallback(() => {
    if (isExternalAgentWriteBlocked()) {
      message.warning({
        key: 'external-agent-write-blocked',
        content: getExternalAgentWriteBlockedMessage(),
      });
      return;
    }
    if (clearConfirmRef.current) return;
    const currentContent = dataRef.current?.journals[currentDate]?.lifeLog ?? '';
    if (!currentContent) {
      message.info('当前记录已经是空的');
      return;
    }
    const targetDate = currentDate;
    const targetLabel = viewMode === 'today'
      ? '今日'
      : viewMode === 'yesterday'
        ? '昨日'
        : targetDate;
    clearConfirmRef.current = modal.confirm({
      title: `确定清空${targetLabel}记录？`,
      content: '此操作将清除当前输入的所有内容。',
      onOk: () => {
        clearConfirmRef.current = null;
        handleLifeLogChange('', targetDate);
      },
      onCancel: () => {
        clearConfirmRef.current = null;
      },
    });
  }, [currentDate, handleLifeLogChange, message, modal, viewMode]);

  const handleTaskCheck = useCallback(async (taskId: string, checked: boolean) => {
    if (pendingTaskIdsRef.current.has(taskId)) return;
    pendingTaskIdsRef.current.add(taskId);
    setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    try {
      const result = await setTaskCompleted(taskId, checked);
      if (result.task) {
        if (result.task.occurrenceMeta) {
          void fetchData();
        } else {
          patchData((prev) => ({
            ...prev,
            tasks: prev.tasks.map((item) => (item.id === result.task!.id ? result.task! : item)),
          }));
        }
      }
    } catch (error) {
      console.error('Failed to update task status:', error);
      message.error('更新任务状态失败，请重试');
    } finally {
      pendingTaskIdsRef.current.delete(taskId);
      setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    }
  }, [fetchData, message, patchData]);

  const ensureExportTargetReady = useCallback(async () => {
    const [, { waitForExportContainerReady }] = await Promise.all([
      dailySummaryExportComponentRef.current
        ? Promise.resolve(dailySummaryExportComponentRef.current)
        : import('../components/DailySummaryExport').then((module) => {
            dailySummaryExportComponentRef.current = module.default;
            return module.default;
          }),
      import('../utils/exportRender'),
    ]);

    flushSync(() => {
      setShowExportContent(true);
    });

    return waitForExportContainerReady(exportRef, { selector: '#daily-summary-export, [data-testid="daily-summary-export"]' });
  }, []);

  const handleExport = useCallback(async () => {
    if (isProcessingRef.current) return;
    const exportDate = currentDate;
    let loadingClose: (() => void) | null = message.loading ? message.loading('正在生成导出图片…', 0) : null;
    isProcessingRef.current = true;
    setExportingDate(exportDate);
    try {
      await flushJournalSave({ suppressErrorToast: true });
      const activeMealImages = (dataRef.current?.dietRecords ?? [])
        .filter((record) => !record.deletedAt && record.date === exportDate && record.image?.trim())
        .map((record) => record.image!.trim());
      await Promise.all([
        authorizeLocalMarkdownMedia(dataRef.current?.journals[exportDate]?.lifeLog),
        activeMealImages.length > 0
          ? ensureLocalMediaAuthorized(activeMealImages).catch(() => undefined)
          : Promise.resolve(),
      ]);
      const [exportElement, { buildExportHtml2CanvasOptions, captureElementToPngDataUrl }] = await Promise.all([
        ensureExportTargetReady(),
        import('../utils/exportCapture'),
      ]);
      const url = await captureElementToPngDataUrl(exportElement, {
        html2canvas: buildExportHtml2CanvasOptions(exportElement),
      });
      loadingClose?.();
      loadingClose = null;
      flushSync(() => {
        setShowExportContent(false);
      });
      const fileName = `LifeManager_DailySummary_${exportDate}.png`;
      
      if (
        window.electronAPI?.saveImage
        && (
          window.electronAPI?.selectDirectory
          || window.electronAPI?.selectMedia
          || dataRef.current?.settings?.general?.exportPath?.trim()
        )
      ) {
        const persistExportPath = async (dir: string) => {
          const { updateDeviceSettings } = await import('../commands/settings');
          const result = await updateDeviceSettings({
            general: { exportPath: dir },
          });
          patchData((prev) => ({ ...prev, settings: result.settings }));
        };

        const { runExportWithDefaultPath } = await import('../utils/defaultExportPathFlow');
        await runExportWithDefaultPath({
          exportPath: dataRef.current?.settings?.general?.exportPath,
          confirm: (config) => modal.confirm(config),
          selectFolder: () => (
            window.electronAPI?.selectDirectory
              ? window.electronAPI.selectDirectory()
              : window.electronAPI?.selectMedia
                ? window.electronAPI.selectMedia({ mode: 'folder' })
                : Promise.resolve({ canceled: true, filePaths: [], baseDir: null })
          ),
          persistExportPath,
          saveImage: (dataUrl, name, defaultDir) => window.electronAPI!.saveImage!(dataUrl, name, defaultDir),
          notify: (type, msg) => {
            if (type === 'success') message.success(msg);
            if (type === 'error') message.error(msg);
            if (type === 'info') message.info(msg);
          },
          dataUrl: url,
          fileName,
          awaitConfirm: true,
        });
      } else {
        const link = document.createElement('a');
        link.download = fileName;
        link.href = url;
        link.click();
        message.success('导出成功！');
      }
    } catch (err) {
      const errorName = err !== null && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined;
      if (errorName === 'ExportCancelledError') {
        return;
      }
      console.error(err);
      if (errorName === 'ExportTooLargeError') {
        message.error((err instanceof Error ? err.message : '') || '导出内容过长，请精简内容或分段导出后重试');
      } else {
        message.error(toAppUserFriendlyError(err, '导出失败'));
      }
    } finally {
      isProcessingRef.current = false;
      setExportingDate(null);
      loadingClose?.();
      loadingClose = null;
      flushSync(() => {
        setShowExportContent(false);
      });
    }
  }, [currentDate, ensureExportTargetReady, flushJournalSave, message, modal, patchData]);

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

  const logicalTomorrowDate = useMemo(
    () => dayjs(logicalToday).add(1, 'day').format('YYYY-MM-DD'),
    [logicalToday],
  );

  const DailySummaryExportComponent = dailySummaryExportComponentRef.current;

  const todayFocusLogs = useMemo(() => {
    if (!data) return [];
    return data.focusLogs
      .filter((log) => log.date === currentDate && isActiveFocusLog(log))
      .sort((a, b) => toLogicalDayMinutes(a.startTime, dayStartHour) - toLogicalDayMinutes(b.startTime, dayStartHour));
  }, [data, currentDate, dayStartHour]);

  const totalFocusTime = useMemo(() => {
    return sumSafePositive(todayFocusLogs.map((cur) => cur.duration));
  }, [todayFocusLogs]);

  const aiContextSummary = useMemo(() => {
    if (!data) return null;

    const dedupedSleep = dedupeSleepRecordsByDate(
      (data.sleepRecords ?? []).filter(isActiveSyncEntity),
    );
    const sleepRecord = dedupedSleep.find((item) => item.date === currentDate);
    const sleepSummary = sleepRecord
      ? isNapOnlySleepRecord(sleepRecord)
        ? {
            highlights: [
              `午睡 ${(sleepRecord.naps ?? []).length} 次（${resolveTotalNapDurationMinutes(sleepRecord)} 分钟）`,
            ],
          }
        : {
            bedTime: sleepRecord.bedTime,
            wakeTime: sleepRecord.wakeTime,
            durationMinutes: resolveNetSleepDurationMinutes(sleepRecord),
            qualityLabel: QUALITY_OPTIONS.find((q) => q.value === sleepRecord.quality)?.label ?? null,
          }
      : null;

    const todayMeals = (data.dietRecords ?? [])
      .filter((record) => record.date === currentDate && isActiveSyncEntity(record));
    const dietSummary = todayMeals.length > 0
      ? {
          mealCount: todayMeals.length,
          highlights: todayMeals.slice(0, 5).map((meal) => meal.name).filter(Boolean),
        }
      : null;

    const waterRecord = findWaterRecordForDate(data.waterRecords, currentDate);
    const waterSummary = waterRecord
      ? {
          totalAmount: waterRecord.amount,
          goalAmount: waterRecord.goal,
          intakeCount: (waterRecord.intakes ?? []).filter((item) => !item.deletedAt).length,
        }
      : null;

    const focusSummary = todayFocusLogs.length > 0
      ? {
          totalMinutes: totalFocusTime,
          sessionCount: todayFocusLogs.length,
          highlights: Array.from(
            new Set(todayFocusLogs.map((item) => item.tag?.trim()).filter((tag): tag is string => Boolean(tag))),
          ).slice(0, 5),
        }
      : null;

    const activeHabitRecords = (data.habitRecords ?? []).filter((record) => !record.deletedAt);
    const dueHabits = (data.habits ?? [])
      .filter(isActiveHabit)
      .filter((habit) => isHabitDueOnDate(habit, currentDate, dayStartHour));
    const completedHabits = dueHabits.filter((habit) => findActiveHabitRecord(activeHabitRecords, habit.id, currentDate)?.completed);
    const pendingHabitTitles = dueHabits
      .filter((habit) => !findActiveHabitRecord(activeHabitRecords, habit.id, currentDate)?.completed)
      .map((habit) => habit.title);
    const habitSummary = dueHabits.length > 0
      ? {
          completedCount: completedHabits.length,
          dueCount: dueHabits.length,
          pendingTitles: pendingHabitTitles.slice(0, 5),
        }
      : null;

    const dailyProjects = getDailyProjectCollections(data.tasks, currentDate, dayStartHour)
      .filter((task) => resolveTaskProgressMetrics(task, currentDate, dayStartHour) !== null);
    const completedProjectCount = dailyProjects.filter(
      (task) => getProjectStatus(task, currentDate, dayStartHour) === 'completed',
    ).length;
    const projectProgressSummary = dailyProjects.length > 0
      ? {
          activeCount: Math.max(0, dailyProjects.length - completedProjectCount),
          completedCount: completedProjectCount,
          highlights: dailyProjects.slice(0, 5).map((task) => task.title),
        }
      : null;

    return buildDailySummaryAIContextSummary({
      currentDate,
      todayTaskTotal: displayRegularTasks.length,
      todayTaskCompleted: displayRegularTasks.filter((task) => task.status === 'completed').length,
      tomorrowTaskCount: getTomorrowPlanTasks(data, logicalToday).length,
      sleepSummary,
      dietSummary,
      waterSummary,
      focusSummary,
      habitSummary,
      projectProgressSummary,
      lifeLogText: data.journals[currentDate]?.lifeLog ?? '',
    });
  }, [currentDate, data, dayStartHour, displayRegularTasks, logicalToday, todayFocusLogs, totalFocusTime]);

  const hasAIContextListener = Boolean(onAIContextStateChange);

  useEffect(() => {
    if (aiContextTimerRef.current) {
      clearTimeout(aiContextTimerRef.current);
      aiContextTimerRef.current = null;
    }
    if (!hasAIContextListener) {
      lastEmittedAIContextRef.current = null;
      return;
    }
    if (loading || !data || aiContextSummary === null) {
      if (lastEmittedAIContextRef.current !== null) {
        lastEmittedAIContextRef.current = null;
        onAIContextStateChangeRef.current?.(null);
      }
      return;
    }
    const nextContext = {
      date: currentDate,
      summary: aiContextSummary,
    };
    if (lastEmittedAIContextRef.current?.date !== currentDate) {
      lastEmittedAIContextRef.current = nextContext;
      onAIContextStateChangeRef.current?.(nextContext);
      return;
    }
    if (lastEmittedAIContextRef.current.summary === aiContextSummary) {
      return;
    }
    aiContextTimerRef.current = setTimeout(() => {
      aiContextTimerRef.current = null;
      lastEmittedAIContextRef.current = nextContext;
      onAIContextStateChangeRef.current?.(nextContext);
    }, 400);
    return () => {
      if (aiContextTimerRef.current) {
        clearTimeout(aiContextTimerRef.current);
        aiContextTimerRef.current = null;
      }
    };
  }, [aiContextSummary, currentDate, data, hasAIContextListener, loading]);

  const handleSelectToday = useCallback(() => {
    pendingAlignRestoreDateRef.current = null;
    restoreViewAlignedRef.current = true;
    void flushJournalSave().catch(() => undefined);
    setViewMode('today');
  }, [flushJournalSave]);

  const handleSelectYesterday = useCallback(() => {
    pendingAlignRestoreDateRef.current = null;
    restoreViewAlignedRef.current = true;
    void flushJournalSave().catch(() => undefined);
    setViewMode('yesterday');
  }, [flushJournalSave]);

  const handleSelectPast = useCallback((date: string) => {
    pendingAlignRestoreDateRef.current = null;
    restoreViewAlignedRef.current = true;
    void flushJournalSave().catch(() => undefined);
    setPastDate(date);
    setViewMode('past');
  }, [flushJournalSave]);

  const handleToggleTask = useCallback((taskId: string, completed: boolean) => {
    void handleTaskCheck(taskId, completed);
  }, [handleTaskCheck]);

  const handleOpenTask = useCallback((task: Task) => {
    setViewingTask(task);
  }, []);

  const handleAddTask = useCallback(() => {
    setEditingTask(null);
    setIsTaskEditModalVisible(true);
  }, []);

  const handleOpenTomorrowPlan = useCallback(() => {
    setIsPlanningModalVisible(true);
  }, []);

  const handleSetHabitValue = useCallback((habit: Habit, value: number, recordId?: string) => {
    void persistHabitValue(habit, value, recordId);
  }, [persistHabitValue]);

  const handleIncrementHabitProp = useCallback((habit: Habit) => {
    void handleIncrementHabit(habit);
  }, [handleIncrementHabit]);

  const handleOpenFocusRecord = useCallback(() => {
    setIsManualModalVisible(true);
  }, []);

  const handleExportJournal = useCallback(() => {
    void handleExport();
  }, [handleExport]);

  const dailySummaryExportData = useMemo(
    () => (
      showExportContent && data
        ? buildDailySummaryExportData(data, exportingDate ?? currentDate, dayStartHour)
        : null
    ),
    [currentDate, data, dayStartHour, exportingDate, showExportContent],
  );

  if (loading || !data) {
      return <div data-testid="daily-summary-initial-surface" className="daily-summary-initial-surface" />;
  }

  const hasCustomCompanionName = Boolean(
    data.settings?.companion?.useCustomName && data.settings.companion.customName?.trim(),
  );
  const resolvedDisplayName = (
    hasCustomCompanionName
      ? data.settings?.companion?.customName?.trim()
      : data.settings?.general.username?.trim()
  ) ?? '';
  const formattedCompanionName = resolvedDisplayName
    ? (resolvedDisplayName.startsWith('@') ? resolvedDisplayName : `@${resolvedDisplayName}`)
    : '';
  const greetingSettings = formattedCompanionName && hasCustomCompanionName && data.settings?.companion
    ? {
        ...data.settings,
        companion: {
          ...data.settings.companion,
          customName: formattedCompanionName,
        },
      }
    : data.settings;
  const greetingMeta = getGreetingMessage(
    formattedCompanionName || data.settings?.general.username,
    greetingSettings,
    {
      now: new Date(nowMs),
      plannedCount: displayRegularTasks.length,
      focusMinutes: totalFocusTime,
    },
  );
  const { title: heroGreetingTitle } = splitGreetingText(greetingMeta.greeting, resolvedDisplayName);

  return (
    <div
      ref={pageRef}
      data-testid="daily-summary-scroll-container"
      className={pageScrollbar.scrollbarClassName}
      onScroll={pageScrollbar.handleScroll}
      style={{
        height: '100%',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        padding: 0,
        boxSizing: 'border-box',
      }}
    >
      <HomeDailySummaryPage
          data={data}
          currentDate={currentDate}
          logicalToday={logicalToday}
          nowMs={nowMs}
          viewMode={viewMode}
          pastDate={pastDate}
          greetingTitle={heroGreetingTitle}
          quote={quote}
          sectionVisibility={sectionVisibility}
          allowManualFocusEntry={allowManualFocusEntry}
          journalReadOnly={externalLeaseBlocked}
          onSelectToday={handleSelectToday}
          onSelectYesterday={handleSelectYesterday}
          onSelectPast={handleSelectPast}
          onNavigate={onNavigate}
          pendingTaskIds={pendingTaskIds}
          pendingHabitIds={pendingHabitIds}
          onToggleTask={handleToggleTask}
          onOpenTask={handleOpenTask}
          onAddTask={handleAddTask}
          onOpenTomorrowPlan={handleOpenTomorrowPlan}
          onSetHabitValue={handleSetHabitValue}
          onIncrementHabit={handleIncrementHabitProp}
          onStartHabitFocus={handleStartHabitFocus}
          onOpenFocusRecord={handleOpenFocusRecord}
          onExportJournal={handleExportJournal}
          exporting={Boolean(exportingDate)}
          onClearJournal={handleClearContent}
          onOpenJournalTemplate={handleOpenTemplateModal}
          onJournalChange={handleLifeLogChange}
          onFlushJournalSave={flushJournalSave}
        />

      <Suspense fallback={null}>
        {isManualModalVisible ? (
          <SupplementaryFocusModal
            visible={isManualModalVisible}
            defaultDate={currentDate}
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
              todayDate={logicalToday}
              dayStartHour={dayStartHour}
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
              todayDate={logicalToday}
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
      </Suspense>

      <PaperModal
        title="今日记录模板设置"
        open={isTemplateModalVisible}
        subtitle="新的一天开始时自动填充"
        onBeforeClose={confirmCloseTemplateModal}
        onClose={closeTemplateModalNow}
        kind="form"
        size="wide"
        width={800}
        fixedFooter
        closeLabel="关闭今日记录模板设置"
        dataTestId="daily-summary-template-paper-modal"
        footer={[
          <DSButton key="cancel" intent="solid" mode="secondary" onClick={handleCloseTemplateModal}>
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
                  placeholder="输入每日记录模板内容..."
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
          style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: 1080 }}
        >
          <div ref={exportRef} style={{ width: '100%' }}>
              <DailySummaryExportComponent
                  {...dailySummaryExportData}
                  dayStartHour={dayStartHour}
                  theme={currentTheme}
                  colorMode={resolvedColorMode}
              />
          </div>
        </div>
      )}
    </div>
  );
};

export default DailySummary;
