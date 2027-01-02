import React, { Suspense, lazy, useCallback, useEffect, useState, useRef, useMemo } from 'react';
import { App } from 'antd';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { upsertJournalEntry } from '../commands/journals';
import { getJournalLibraryAPI } from '../services/journalLibrary';
import { buildDailySummaryExportFileName } from '../shared/brand';
import type { JournalWriteConflict } from '../global';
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
import {
  buildDailySummaryPayload,
  getTomorrowPlanTasks,
  type DailySummaryExportPayload,
} from '../shared/summaryAggregation';
import { buildDailySummaryAIContextSummary } from '../shared/ai/entryContextSummary';
import { MAX_WATER_AMOUNT_ML } from '../commands/waterModel';
import { DEFAULT_DAILY_SUMMARY_SECTIONS, mergeSettings } from '../shared/settings';
import HomeDailySummaryPage from './home/HomeDailySummaryPage';
import HomeTemplateStudioModal, { type HomeTemplateDraftSeed } from './home/HomeTemplateStudioModal';
import HomeTemplateApplyModal from './home/HomeTemplateApplyModal';
import HomeExportPreviewModal, { type HomeExportPreviewSummary } from './home/HomeExportPreviewModal';
import { buildHomeDuration } from './home/homeModel';
import {
  buildJournalTemplateContextFromData,
  findJournalTemplateById,
  getOrderedQuickTemplates,
  resolveAutoApplyJournalContent,
  resolveJournalTemplateVariables,
  setAutoApplyOnNewDay,
  SKIP_AUTO_TEMPLATE_ONCE_KEY,
  type JournalTemplateItem,
  type JournalTemplateStore,
} from '../services/dailyJournalTemplates';
import { useDailyJournalTemplates } from '../hooks/useDailyJournalTemplates';
import { countMarkdownVisibleChars, stripMarkdownToPlainText } from '../utils/markdownPlainText';
import { formatLogicalDate, resolveLogicalDate, toLogicalDayMinutes } from '../utils/logicalDate';
import { sumSafePositive, toSafeFiniteNonNegative } from '../utils/numberSanitize';
import type {
  AIAssistantDailySummarySourceState,
  AIAssistantLaunchRequest,
} from '../types/ai';

import { safeLocalStorageSetItem, safeSessionStorageGetItem, safeSessionStorageRemoveItem } from '../utils/storage';
import { showGlobalToast } from '../services/globalToast';
import { toAppUserFriendlyError } from '../shared/userFacingErrors';
import {
  clearRendererDirty,
  getExternalAgentWriteBlockedMessage,
  isExternalAgentWriteBlocked,
  markRendererDirty,
  registerExternalForceUndoParticipant,
  subscribeExternalAgentLeaseState,
  trackInflightRendererFlush,
} from '../services/externalAgentLeaseState';

const DAILY_SUMMARY_UNSAVED_DRAFTS_KEY = 'lifemanager:daily-summary-unsaved-journal-drafts';
const DAILY_SUMMARY_CONFLICT_DRAFTS_KEY = 'lifemanager:daily-summary-conflict-journal-drafts';

interface StoredJournalDraft extends DailyJournal {
  baseLifeLog?: string;
  baseUpdatedAt?: string;
}

const readJournalDraftMap = (storageKey: string): Record<string, StoredJournalDraft> => {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, StoredJournalDraft> = {};
    Object.entries(parsed as Record<string, unknown>).forEach(([, value]) => {
      if (
        value
        && typeof value === 'object'
        && typeof (value as DailyJournal).date === 'string'
        && typeof (value as DailyJournal).lifeLog === 'string'
      ) {
        const record = value as StoredJournalDraft;
        result[record.date] = {
          date: record.date,
          lifeLog: record.lifeLog,
          ...(typeof record.updatedAt === 'string' ? { updatedAt: record.updatedAt } : {}),
          ...(typeof record.baseLifeLog === 'string' ? { baseLifeLog: record.baseLifeLog } : {}),
          ...(typeof record.baseUpdatedAt === 'string' ? { baseUpdatedAt: record.baseUpdatedAt } : {}),
        };
      }
    });
    return result;
  } catch {
    return {};
  }
};

const writeJournalDraftMap = (storageKey: string, drafts: Record<string, StoredJournalDraft>) => {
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

const readUnsavedJournalDrafts = (): Record<string, StoredJournalDraft> =>
  readJournalDraftMap(DAILY_SUMMARY_UNSAVED_DRAFTS_KEY);

const saveUnsavedJournalDraft = (journal: DailyJournal, baseline?: DailyJournal) => {
  const drafts = readUnsavedJournalDrafts();
  const existing = drafts[journal.date];
  const resolvedBaseLifeLog = baseline
    ? baseline.lifeLog
    : (typeof existing?.baseLifeLog === 'string' ? existing.baseLifeLog : undefined);
  const resolvedBaseUpdatedAt = baseline
    ? baseline.updatedAt
    : (typeof existing?.baseLifeLog === 'string' ? existing.baseUpdatedAt : undefined);
  drafts[journal.date] = {
    date: journal.date,
    lifeLog: journal.lifeLog,
    ...(typeof journal.updatedAt === 'string' ? { updatedAt: journal.updatedAt } : {}),
    ...(resolvedBaseLifeLog !== undefined ? { baseLifeLog: resolvedBaseLifeLog } : {}),
    ...(resolvedBaseUpdatedAt !== undefined ? { baseUpdatedAt: resolvedBaseUpdatedAt } : {}),
  };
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

const SupplementaryFocusModal = lazy(() => import('../components/SupplementaryFocusModal'));
const TomorrowPlanningModal = lazy(() => import('../components/TomorrowPlanningModal'));
const TaskEditModal = lazy(() => import('../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../components/ProgressTaskInfoModal'));

interface DailySummaryProps {
    onNavigate?: (key: string) => void;
    onOpenFocus?: () => void;
    onOpenHealth?: (tab?: 'sleep' | 'diet') => void;
    onOpenTaskManager?: () => void;
    /** 保留给宿主与导航测试接线；每日总结页当前统一使用全局右下角 AI 悬浮入口。 */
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
  onOpenFocus,
  onOpenHealth,
  onOpenTaskManager,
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
  const journalForceReloadEpochRef = useRef(0);
  const journalForceUndoInProgressRef = useRef(false);
  const flushJournalSaveRef = useRef<(options?: { suppressErrorToast?: boolean }) => Promise<void>>(async () => undefined);
  const scheduleJournalsUpdateRef = useRef<(journal: DailyJournal) => void>(() => undefined);
  const conflictConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const activeConflictPromptDateRef = useRef<string | null>(null);
  const journalWriteConflictRef = useRef<{
    date: string;
    localContent: string;
    conflict: JournalWriteConflict;
  } | null>(null);
  const resolvingJournalConflictRef = useRef(false);
  const journalConflictEpochByDateRef = useRef<Map<string, number>>(new Map());
  const prevExternalLeaseBlockedRef = useRef(externalLeaseBlocked);
  const currentDateRef = useRef('');
  const mountedRef = useRef(true);
  const fetchRequestIdRef = useRef(0);
  const isProcessingRef = useRef(false);
  const waterSavingRef = useRef(false);
  const pendingTaskIdsRef = useRef<Set<string>>(new Set());
  const pendingHabitIdsRef = useRef<Set<string>>(new Set());
  const failedAutoInitDatesRef = useRef<Set<string>>(new Set());
  const [pendingTaskIds, setPendingTaskIds] = useState<ReadonlySet<string>>(() => new Set());
  const [pendingHabitIds, setPendingHabitIds] = useState<ReadonlySet<string>>(() => new Set());
  const [waterSaving, setWaterSaving] = useState(false);
  const [exportingDate, setExportingDate] = useState<string | null>(null);
  const [exportPreviewOpen, setExportPreviewOpen] = useState(false);
  const [exportPreviewDate, setExportPreviewDate] = useState<string | null>(null);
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

  // Template Studio & Apply States
  const [isTemplateModalVisible, setIsTemplateModalVisible] = useState(false);
  const [templateModalTargetDate, setTemplateModalTargetDate] = useState<string | null>(null);
  const [templateModalInitialActiveId, setTemplateModalInitialActiveId] = useState<string | null>(null);
  const [templateModalInitialDraft, setTemplateModalInitialDraft] = useState<HomeTemplateDraftSeed | null>(null);
  const {
    store: templateStore,
    saveStore: persistTemplateStore,
    refresh: refreshTemplateStore,
  } = useDailyJournalTemplates(
    data?.settings?.dailySummary?.journalTemplates,
    { skipInitialLoad: true },
  );
  const [pendingTemplateApply, setPendingTemplateApply] = useState<{
    name: string;
    content: string;
    targetDate: string;
    existingChars: number;
  } | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [journalUndoState, setJournalUndoState] = useState<{
    date: string;
    previousContent: string;
    message: string;
  } | null>(null);
  const [journalWriteConflict, setJournalWriteConflict] = useState<{
    date: string;
    localContent: string;
    conflict: JournalWriteConflict;
  } | null>(null);
  const syncJournalWriteConflict = useCallback(
    (
      next: {
        date: string;
        localContent: string;
        conflict: JournalWriteConflict;
      } | null,
    ) => {
      journalWriteConflictRef.current = next;
      setJournalWriteConflict(next);
    },
    [],
  );
  const [activeExportPayload, setActiveExportPayload] = useState<DailySummaryExportPayload | null>(null);
  const exportAbortControllerRef = useRef<AbortController | null>(null);
  const exportConfirmDestroyRef = useRef<(() => void) | null>(null);
  const exportLoadingCloseRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fetchRequestIdRef.current += 1;
      exportAbortControllerRef.current?.abort();
      exportAbortControllerRef.current = null;
      exportConfirmDestroyRef.current?.();
      exportConfirmDestroyRef.current = null;
      exportLoadingCloseRef.current?.();
      exportLoadingCloseRef.current = null;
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
        return flushJournalSaveRef.current().catch(() => undefined);
      }
      return undefined;
    },
  });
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
  const quote = useDailyQuote(currentDate, dayStartHour);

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
    setClearConfirmOpen(false);
  }, [currentDate]);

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

  const handleOpenTemplateModal = useCallback((targetDate?: string) => {
    setTemplateModalTargetDate(targetDate ?? currentDate);
    setTemplateModalInitialActiveId(null);
    setTemplateModalInitialDraft(null);
    void refreshTemplateStore();
    setIsTemplateModalVisible(true);
  }, [currentDate, refreshTemplateStore]);

  const handleSaveCurrentJournalAsTemplate = useCallback(async (targetDate?: string) => {
    if (isExternalAgentWriteBlocked()) {
      message.warning({
        key: 'external-agent-write-blocked',
        content: getExternalAgentWriteBlockedMessage(),
      });
      return;
    }
    const resolvedDate = targetDate ?? currentDate;
    const rawContent = dataRef.current?.journals[resolvedDate]?.lifeLog ?? '';
    if (!rawContent.trim()) {
      message.warning('当前记录正文为空，无法存为模板');
      return;
    }
    setTemplateModalTargetDate(resolvedDate);
    setTemplateModalInitialActiveId(null);
    setTemplateModalInitialDraft({
      name: `${resolvedDate} 模板`,
      content: rawContent,
      sourceLabel: `${resolvedDate} 记录`,
    });
    void refreshTemplateStore();
    setIsTemplateModalVisible(true);
  }, [currentDate, message, refreshTemplateStore]);

  const handleToggleAutoApplyTemplate = useCallback(async (nextEnabled: boolean) => {
    if (isExternalAgentWriteBlocked()) {
      message.warning({
        key: 'external-agent-write-blocked',
        content: getExternalAgentWriteBlockedMessage(),
      });
      return;
    }
    const nextStore = setAutoApplyOnNewDay(templateStore, nextEnabled);
    if (nextEnabled && !nextStore.defaultTemplateId) {
      message.warning('暂无可用模板，请先在模板库中新建或恢复模板');
      handleOpenTemplateModal(currentDate);
      return;
    }
    const ok = await persistTemplateStore(nextStore);
    if (!ok) {
      message.error('更新自动套用设置失败，请重试');
      return;
    }
    if (nextEnabled) {
      const defaultTpl = findJournalTemplateById(nextStore, nextStore.defaultTemplateId);
      message.success(defaultTpl
        ? `已开启新的一天自动套用（默认：${defaultTpl.name}）`
        : '已开启新的一天自动套用');
    } else {
      message.success('已关闭自动套用，新的一天将空白开始');
    }
  }, [currentDate, handleOpenTemplateModal, message, persistTemplateStore, templateStore]);

  const handleSaveTemplateStore = useCallback(async (nextStore: JournalTemplateStore): Promise<boolean> => {
    const ok = await persistTemplateStore(nextStore);
    if (!ok) {
      message.error('模板保存失败，请检查是否处于只读模式或重试');
      return false;
    }
    return true;
  }, [message, persistTemplateStore]);

  const preserveActiveJournalBaselines = React.useCallback(
    (incomingJournals: DBData['journals']): Record<string, DailyJournal> => {
      const nextBaseline: Record<string, DailyJournal> = { ...incomingJournals };
      const protectedDates = new Set<string>([
        ...pendingJournalSaveRef.current.keys(),
        ...inFlightJournalSavesRef.current.keys(),
      ]);
      if (journalWriteConflictRef.current?.date) {
        protectedDates.add(journalWriteConflictRef.current.date);
      }
      protectedDates.forEach((date) => {
        nextBaseline[date] = lastPersistedJournalByDateRef.current[date] ?? { date, lifeLog: '' };
      });
      return nextBaseline;
    },
    [],
  );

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

      const activeConflict = journalWriteConflictRef.current;
      if (activeConflict) {
        const existing = merged[activeConflict.date] ?? dataRef.current?.journals[activeConflict.date];
        merged[activeConflict.date] = {
          ...(existing ?? { date: activeConflict.date }),
          date: activeConflict.date,
          lifeLog: activeConflict.localContent,
        };
      }

      return merged;
    },
    [],
  );

  const clearRendererDirtyIfClean = React.useCallback(() => {
    if (
      pendingJournalSaveRef.current.size === 0
      && inFlightJournalSavesRef.current.size === 0
      && journalWriteConflictRef.current === null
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
    options?: { createIfMissing?: boolean; forceOverwrite?: boolean },
  ) => {
    const capturedConflictEpoch = journalConflictEpochByDateRef.current.get(journal.date) ?? 0;
    const writeEpoch = journalForceReloadEpochRef.current;
    inFlightJournalSavesRef.current.set(journal.date, journal);
    const previous = journalSaveQueueRef.current.get(journal.date) ?? Promise.resolve();

    const task = previous
      .catch(() => undefined)
      .then(async () => {
        if (writeEpoch !== journalForceReloadEpochRef.current) {
          return { success: false, code: 'FORCE_RELOAD_ABORTED' };
        }
        let saveSucceeded = false;
        let conflicted = false;
        try {
          if (
            !options?.forceOverwrite
            && (journalConflictEpochByDateRef.current.get(journal.date) ?? 0) !== capturedConflictEpoch
          ) {
            return {
              success: false,
              code: 'JOURNAL_CONFLICT_SUPERSEDED',
              error: 'Journal write superseded by conflict resolution',
            };
          }
          if (
            !options?.forceOverwrite
            && journalWriteConflictRef.current?.date === journal.date
          ) {
            conflicted = true;
            const latestLocalJournal =
              dataRef.current?.journals[journal.date]?.lifeLog !== undefined
                ? dataRef.current.journals[journal.date]
                : journal;
            saveUnsavedJournalDraft(latestLocalJournal);
            markRendererDirty('daily-summary-journal', '今日记录');
            syncJournalWriteConflict({
              ...journalWriteConflictRef.current,
              localContent: latestLocalJournal.lifeLog,
            });
            return {
              success: false,
              code: 'JOURNAL_CONFLICT',
              error: 'Journal conflict pending resolution',
              writeConflict: journalWriteConflictRef.current.conflict,
            };
          }

          const baseline = lastPersistedJournalByDateRef.current[journal.date];
          const shouldAttachOcc = !options?.createIfMissing && !options?.forceOverwrite;
          const result = await upsertJournalEntry({
            date: journal.date,
            lifeLog: journal.lifeLog,
            ...(options?.createIfMissing ? { createIfMissing: true } : {}),
            ...(options?.forceOverwrite ? { forceOverwrite: true } : {}),
            ...(shouldAttachOcc && baseline
              ? {
                  expectedBaseLifeLog: baseline.lifeLog,
                  ...(baseline.updatedAt ? { expectedUpdatedAt: baseline.updatedAt } : {}),
                }
              : shouldAttachOcc && dataRef.current !== null
                ? { expectedBaseLifeLog: '' }
                : {}),
          });

          if (writeEpoch !== journalForceReloadEpochRef.current) {
            return result;
          }

          if (!result.success) {
            if (result.code === 'JOURNAL_CONFLICT' && result.writeConflict) {
              conflicted = true;
              const pendingEntry = pendingJournalSaveRef.current.get(journal.date);
              if (pendingEntry?.timer) {
                clearTimeout(pendingEntry.timer);
              }
              pendingJournalSaveRef.current.delete(journal.date);
              const latestLocalJournal =
                pendingEntry?.journal
                ?? (dataRef.current?.journals[journal.date]?.lifeLog !== undefined
                  ? dataRef.current.journals[journal.date]
                  : journal);
              saveUnsavedJournalDraft(latestLocalJournal);
              markRendererDirty('daily-summary-journal', '今日记录');
              syncJournalWriteConflict({
                date: journal.date,
                localContent: latestLocalJournal.lifeLog,
                conflict: result.writeConflict,
              });
              if (!journalForceUndoInProgressRef.current) {
                message.warning('今日记录已在其他位置被修改，请选择保留外部新版或覆盖为当前草稿');
              }
              return result;
            }
            throw new Error(result.error || 'Failed to save journal entry');
          }

          saveSucceeded = true;
          if (journalWriteConflictRef.current?.date === journal.date) {
            syncJournalWriteConflict(null);
          }
          lastPersistedJournalByDateRef.current[journal.date] = result.journal ?? journal;
          if (
            !pendingJournalSaveRef.current.has(journal.date)
            && inFlightJournalSavesRef.current.get(journal.date) === journal
            && dataRef.current?.journals[journal.date]?.lifeLog === journal.lifeLog
          ) {
            removeUnsavedJournalDraft(journal.date);
          }
          return result;
        } finally {
          if (inFlightJournalSavesRef.current.get(journal.date) === journal) {
            inFlightJournalSavesRef.current.delete(journal.date);
          }
          if (writeEpoch === journalForceReloadEpochRef.current && saveSucceeded && !conflicted) {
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
  }, [clearRendererDirtyIfClean, message, syncJournalWriteConflict]);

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

      lastPersistedJournalByDateRef.current = preserveActiveJournalBaselines(rawSnapshot.journals);

      const recoverableDrafts = readUnsavedJournalDrafts();
      Object.values(recoverableDrafts).forEach((draft) => {
        const rawLatest = rawSnapshot.journals[draft.date];
        if (rawLatest?.lifeLog === draft.lifeLog) {
          removeUnsavedJournalDraft(draft.date);
        } else if (
          !pendingJournalSaveRef.current.has(draft.date)
          && !inFlightJournalSavesRef.current.has(draft.date)
          && journalWriteConflictRef.current?.date !== draft.date
        ) {
          const cleanDraft: DailyJournal = {
            date: draft.date,
            lifeLog: draft.lifeLog,
            ...(typeof draft.updatedAt === 'string' ? { updatedAt: draft.updatedAt } : {}),
          };
          const latestLifeLog = rawLatest?.lifeLog ?? '';
          const latestUpdatedAt = rawLatest?.updatedAt;
          const hasValidBase =
            typeof draft.baseLifeLog === 'string'
            && draft.baseLifeLog === latestLifeLog
            && (draft.baseUpdatedAt === undefined || draft.baseUpdatedAt === latestUpdatedAt);

          if (!hasValidBase) {
            markRendererDirty('daily-summary-journal', '今日记录');
            syncJournalWriteConflict({
              date: draft.date,
              localContent: draft.lifeLog,
              conflict: {
                kind: 'concurrent-edit',
                date: draft.date,
                latestContent: latestLifeLog,
                ...(latestUpdatedAt ? { latestUpdatedAt } : {}),
                latestSha256: '',
                detectedAt: new Date().toISOString(),
              },
            });
            return;
          }

          pendingJournalSaveRef.current.set(draft.date, { journal: cleanDraft });
          markRendererDirty('daily-summary-journal', '今日记录');
          // TPL-37: 崩溃恢复的未落盘草稿在可写状态下必须立刻排期落盘，避免滞留内存
          if (!isExternalAgentWriteBlocked()) {
            scheduleJournalsUpdateRef.current(cleanDraft);
          }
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
  }, [mergeJournalsPreservingPending, message, preserveActiveJournalBaselines, promptNextConflictDraft, syncJournalWriteConflict]);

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
      pendingJournalSaveRef.current.forEach((entry, date) => {
        if (!entry.timer && journalWriteConflictRef.current?.date !== date) {
          scheduleJournalsUpdateRef.current(entry.journal);
        }
      });
      void fetchData();
    }
  }, [externalLeaseBlocked, fetchData]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: keyof DBData | 'all'; value?: unknown }>).detail;
      if (!detail?.key) return;
      if (detail.key === 'all') {
        void fetchData();
        return;
      }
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
        lastPersistedJournalByDateRef.current = preserveActiveJournalBaselines(incomingJournals);
        const nextJournals = mergeJournalsPreservingPending(incomingJournals);
        patchData((prev) => ({ ...prev, journals: nextJournals }));
      }
      if (detail.key === 'focusLogs' && Array.isArray(detail.value)) {
        const nextFocusLogs = detail.value as FocusLog[];
        patchData((prev) => ({ ...prev, focusLogs: nextFocusLogs }));
      }
      if (detail.key === 'progressRecords' && Array.isArray(detail.value)) {
        const nextProgressRecords = detail.value as DBData['progressRecords'];
        patchData((prev) => ({ ...prev, progressRecords: nextProgressRecords }));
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
  }, [fetchData, mergeJournalsPreservingPending, patchData, preserveActiveJournalBaselines]);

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
      || logicalToday !== formatLogicalDate(undefined, dayStartHour)
      || !sectionVisibility.journal
      || data.journals[currentDate]
      || isExternalAgentWriteBlocked()
      || failedAutoInitDatesRef.current.has(currentDate)
    ) {
      return;
    }

    if (safeSessionStorageGetItem(SKIP_AUTO_TEMPLATE_ONCE_KEY) === '1') {
      safeSessionStorageRemoveItem(SKIP_AUTO_TEMPLATE_ONCE_KEY);
      failedAutoInitDatesRef.current.add(currentDate);
      return;
    }

    const template = resolveAutoApplyJournalContent(data, currentDate, nowMs);
    // TPL-03 / TPL-09: 无有效默认模板或关闭自动套用时，绝不落盘空 `{ lifeLog: '' }` 幽灵记录
    if (!template || template.trim().length === 0) {
      return;
    }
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
    dayStartHour,
    externalLeaseBlocked,
    logicalToday,
    mergeJournalsPreservingPending,
    nowMs,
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
        const baseline = lastPersistedJournalByDateRef.current[journal.date] ?? { date: journal.date, lifeLog: '' };
        saveUnsavedJournalDraft(journal, baseline);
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
    const baseline = lastPersistedJournalByDateRef.current[journal.date] ?? { date: journal.date, lifeLog: '' };
    saveUnsavedJournalDraft(journal, baseline);
    markRendererDirty('daily-summary-journal', '今日记录');
    const entry: PendingJournalSaveEntry = { journal };
    entry.timer = setTimeout(async () => {
      try {
        if (journalForceUndoInProgressRef.current) return;
        const currentEntry = pendingJournalSaveRef.current.get(journal.date);
        if (currentEntry !== entry) return;
        pendingJournalSaveRef.current.delete(journal.date);
        await persistJournalEntry(entry.journal);
      } catch (error) {
        if (journalForceUndoInProgressRef.current) return;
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

  useEffect(() => {
    return registerExternalForceUndoParticipant('daily-summary-journal', {
      prepareBeforeForceUndo: async () => {
        journalForceUndoInProgressRef.current = true;
        pendingJournalSaveRef.current.forEach((entry) => {
          if (entry.timer) {
            clearTimeout(entry.timer);
            entry.timer = undefined;
          }
        });
        const inflight = Array.from(journalSaveQueueRef.current.values());
        if (inflight.length > 0) {
          let timer: ReturnType<typeof setTimeout> | null = null;
          try {
            await Promise.race([
              Promise.allSettled(inflight),
              new Promise<void>((resolve) => {
                timer = setTimeout(resolve, 4_000);
              }),
            ]);
          } finally {
            if (timer !== null) {
              clearTimeout(timer);
            }
          }
        }
      },
      finishAfterForceUndo: (succeeded) => {
        journalForceUndoInProgressRef.current = false;
        if (succeeded) {
          journalForceReloadEpochRef.current += 1;
          pendingJournalSaveRef.current.forEach((entry) => {
            if (entry.timer) {
              clearTimeout(entry.timer);
            }
          });
          pendingJournalSaveRef.current.clear();
          inFlightJournalSavesRef.current.clear();
          journalSaveQueueRef.current.clear();
          Object.keys(readUnsavedJournalDrafts()).forEach((date) => {
            removeUnsavedJournalDraft(date);
          });
          syncJournalWriteConflict(null);
          clearRendererDirty('daily-summary-journal');
          void fetchData();
          return;
        }
        if (pendingJournalSaveRef.current.size > 0) {
          markRendererDirty('daily-summary-journal', '今日记录');
          pendingJournalSaveRef.current.forEach((entry) => {
            if (!entry.timer) {
              scheduleJournalsUpdateRef.current(entry.journal);
            }
          });
        }
      },
    });
  }, [fetchData, syncJournalWriteConflict]);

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
    if (journalWriteConflictRef.current?.date === targetDate) {
      saveUnsavedJournalDraft(nextJournal);
      markRendererDirty('daily-summary-journal', '今日记录');
      syncJournalWriteConflict({
        ...journalWriteConflictRef.current,
        localContent: nextJournal.lifeLog,
      });
      return;
    }
    scheduleJournalsUpdate(nextJournal);
  }, [currentDate, message, patchData, scheduleJournalsUpdate, syncJournalWriteConflict]);

  const handleResolveJournalConflict = useCallback(
    async (choice: 'keep-external' | 'overwrite-local') => {
      const current = journalWriteConflictRef.current;
      if (!current || resolvingJournalConflictRef.current) return;
      resolvingJournalConflictRef.current = true;
      const targetDate = current.date;
      const localContent = current.localContent;

      try {
        if (choice === 'keep-external') {
          journalConflictEpochByDateRef.current.set(
            targetDate,
            (journalConflictEpochByDateRef.current.get(targetDate) ?? 0) + 1,
          );
          if (localContent !== current.conflict.latestContent) {
            const saveConflictBackup = getJournalLibraryAPI().saveConflictBackup;
            if (saveConflictBackup) {
              try {
                const backupResult = await saveConflictBackup({
                  date: targetDate,
                  content: localContent,
                  label: 'daily-summary-local-draft',
                });
                if (!backupResult?.success) {
                  console.warn('[daily-summary] conflict backup reported failure:', backupResult?.error);
                  if (mountedRef.current) {
                    message.warning('原草稿备份失败，已暂不丢弃当前草稿，请重试');
                  }
                  return;
                }
              } catch (backupError) {
                console.warn('[daily-summary] failed to backup discarded local draft:', backupError);
                if (mountedRef.current) {
                  message.warning('原草稿备份失败，已暂不丢弃当前草稿，请重试');
                }
                return;
              }
            }
          }
          const latestEditorContent = dataRef.current?.journals[targetDate]?.lifeLog;
          if (latestEditorContent !== undefined && latestEditorContent !== localContent) {
            if (mountedRef.current) {
              syncJournalWriteConflict({
                ...current,
                localContent: latestEditorContent,
              });
              message.info('备份期间草稿有新改动，已保留最新草稿供你确认');
            }
            return;
          }
          const existing = dataRef.current?.journals[targetDate];
          const nextExternalJournal: DailyJournal = {
            ...(existing ?? { date: targetDate }),
            date: targetDate,
            lifeLog: current.conflict.latestContent,
            updatedAt: current.conflict.latestUpdatedAt ?? new Date().toISOString(),
          };
          const pendingEntry = pendingJournalSaveRef.current.get(targetDate);
          if (pendingEntry?.timer) {
            clearTimeout(pendingEntry.timer);
          }
          pendingJournalSaveRef.current.delete(targetDate);
          lastPersistedJournalByDateRef.current[targetDate] = nextExternalJournal;
          removeUnsavedJournalDraft(targetDate);
          if (!mountedRef.current) {
            journalWriteConflictRef.current = null;
            clearRendererDirtyIfClean();
            return;
          }
          syncJournalWriteConflict(null);
          patchData((prev) => ({
            ...prev,
            journals: {
              ...prev.journals,
              [targetDate]: nextExternalJournal,
            },
          }));
          clearRendererDirtyIfClean();
          message.success('已保留外部新版，原草稿已另存至冲突备份');
          return;
        }

        const existing = dataRef.current?.journals[targetDate];
        const overwriteJournal: DailyJournal = {
          ...(existing ?? { date: targetDate }),
          date: targetDate,
          lifeLog: localContent,
          updatedAt: new Date().toISOString(),
        };
        try {
          const res = await persistJournalEntry(overwriteJournal, { forceOverwrite: true });
          if (res?.success) {
            if (!mountedRef.current) {
              return;
            }
            const latestAfterOverwrite = dataRef.current?.journals[targetDate];
            if (latestAfterOverwrite && latestAfterOverwrite.lifeLog !== localContent) {
              scheduleJournalsUpdateRef.current(latestAfterOverwrite);
            }
            message.success('已用当前草稿覆盖保存，外部旧版已保留在冲突备份中');
          }
        } catch (error) {
          console.error('Failed to overwrite journal conflict:', error);
          if (!mountedRef.current) {
            return;
          }
          const latestLocalContent =
            dataRef.current?.journals[targetDate]?.lifeLog
            ?? journalWriteConflictRef.current?.localContent
            ?? localContent;
          syncJournalWriteConflict({
            ...current,
            localContent: latestLocalContent,
          });
          message.error('覆盖保存失败，请重试');
        }
      } finally {
        resolvingJournalConflictRef.current = false;
      }
    },
    [clearRendererDirtyIfClean, message, patchData, persistJournalEntry, syncJournalWriteConflict],
  );

  const handleLifeLogChange = useCallback((val: string, targetDate?: string) => {
    const resolvedDate = targetDate ?? currentDate;
    // TPL-11: 用户继续手写后自动收起上次套用/清空遗留的撤销条，避免误点抹掉新内容
    setJournalUndoState((prev) => (prev && prev.date === resolvedDate ? null : prev));
    updateCurrentJournal({ lifeLog: val }, targetDate);
  }, [currentDate, updateCurrentJournal]);

  const handleClearContent = useCallback(() => {
    if (isExternalAgentWriteBlocked()) {
      message.warning({
        key: 'external-agent-write-blocked',
        content: getExternalAgentWriteBlockedMessage(),
      });
      return;
    }
    const currentContent = dataRef.current?.journals[currentDate]?.lifeLog ?? '';
    if (!currentContent) {
      message.info('当前记录已经是空的');
      return;
    }
    setClearConfirmOpen(true);
  }, [currentDate, message]);

  const handleConfirmClearContent = useCallback(() => {
    if (isExternalAgentWriteBlocked()) {
      message.warning({
        key: 'external-agent-write-blocked',
        content: getExternalAgentWriteBlockedMessage(),
      });
      setClearConfirmOpen(false);
      return;
    }
    const targetDate = currentDate;
    const previousContent = dataRef.current?.journals[targetDate]?.lifeLog ?? '';
    setClearConfirmOpen(false);
    if (!previousContent) {
      return;
    }
    handleLifeLogChange('', targetDate);
    setJournalUndoState({
      date: targetDate,
      previousContent,
      message: '已清空当前记录',
    });
  }, [currentDate, handleLifeLogChange, message]);

  const handleCancelClearContent = useCallback(() => {
    setClearConfirmOpen(false);
  }, []);

  const handleUndoJournalChange = useCallback(() => {
    if (!journalUndoState) return;
    if (isExternalAgentWriteBlocked()) {
      message.warning({
        key: 'external-agent-write-blocked',
        content: getExternalAgentWriteBlockedMessage(),
      });
      return;
    }
    handleLifeLogChange(journalUndoState.previousContent, journalUndoState.date);
    setJournalUndoState(null);
    message.success('已恢复之前的内容');
  }, [handleLifeLogChange, journalUndoState, message]);

  const handleDismissJournalUndo = useCallback(() => {
    setJournalUndoState(null);
  }, []);

  const executeApplyTemplate = useCallback((
    templateName: string,
    resolvedContent: string,
    targetDate: string,
    mode: 'append' | 'replace',
  ) => {
    if (isExternalAgentWriteBlocked()) {
      message.warning({
        key: 'external-agent-write-blocked',
        content: getExternalAgentWriteBlockedMessage(),
      });
      return;
    }
    const existing = dataRef.current?.journals[targetDate]?.lifeLog ?? '';
    // TPL-04: 追加模式仅裁掉末尾多余换行，保留末行 `- ` / `- [ ] ` 必要的尾随空格
    const trimmedExistingTail = existing.replace(/\r?\n+$/, '');
    const nextValue = mode === 'append' && existing.trim().length > 0
      ? `${trimmedExistingTail}\n\n${resolvedContent}`
      : resolvedContent;
    setClearConfirmOpen(false);
    handleLifeLogChange(nextValue, targetDate);
    setPendingTemplateApply(null);
    setIsTemplateModalVisible(false);
    setTemplateModalTargetDate(null);
    setJournalUndoState({
      date: targetDate,
      previousContent: existing,
      message: `已套用模板「${templateName}」`,
    });
    message.success(`已套用模板「${templateName}」`);
  }, [handleLifeLogChange, message]);

  const handleRequestApplyTemplate = useCallback((
    template: { name: string; content: string },
    targetDate?: string,
  ) => {
    if (isExternalAgentWriteBlocked()) {
      message.warning({
        key: 'external-agent-write-blocked',
        content: getExternalAgentWriteBlockedMessage(),
      });
      return;
    }
    if (!template.content.trim()) {
      message.warning('当前模板内容为空，请先编辑后再套用');
      return;
    }
    const resolvedDate = targetDate ?? currentDate;
    const existing = dataRef.current?.journals[resolvedDate]?.lifeLog ?? '';
    const existingChars = countMarkdownVisibleChars(existing);
    if (existing.trim().length === 0) {
      executeApplyTemplate(template.name, template.content, resolvedDate, 'replace');
      return;
    }
    if (existing.trim() === template.content.trim()) {
      message.info('当前内容与该模板完全一致，无需重复套用');
      return;
    }
    setPendingTemplateApply({
      name: template.name,
      content: template.content,
      targetDate: resolvedDate,
      existingChars,
    });
  }, [currentDate, executeApplyTemplate, message]);

  const handleQuickApplyTemplate = useCallback((
    template: JournalTemplateItem,
    targetDate?: string,
  ) => {
    const resolvedDate = targetDate ?? currentDate;
    const context = buildJournalTemplateContextFromData(dataRef.current, resolvedDate, nowMs);
    const resolved = resolveJournalTemplateVariables(template.content, context);
    handleRequestApplyTemplate({ name: template.name, content: resolved }, resolvedDate);
  }, [currentDate, handleRequestApplyTemplate, nowMs]);

  const handleSetWaterCups = useCallback(async (cupCount: number, goalMl: number) => {
    if (waterSavingRef.current) return;
    if (isExternalAgentWriteBlocked()) {
      message.warning({
        key: 'external-agent-write-blocked',
        content: getExternalAgentWriteBlockedMessage(),
      });
      return;
    }
    const safeCups = Math.max(0, Math.min(10, Math.round(cupCount)));
    const rawTargetMl = Math.round((goalMl / 10) * safeCups);
    const targetMl = Math.min(MAX_WATER_AMOUNT_ML, rawTargetMl);
    const targetDate = currentDate;
    waterSavingRef.current = true;
    setWaterSaving(true);
    try {
      const { setDailyWaterAmount } = await import('../commands/wellness');
      const result = await setDailyWaterAmount(targetDate, targetMl, {
        defaultGoal: goalMl,
      });
      if (mountedRef.current) {
        patchData((prev) => ({
          ...prev,
          waterRecords: result.records,
        }));
      }
      if (rawTargetMl > MAX_WATER_AMOUNT_ML) {
        message.warning(`单日饮水量上限为 ${MAX_WATER_AMOUNT_ML} mL，已按上限保存`);
      } else {
        message.success(targetMl > 0 ? `已记录饮水 ${targetMl} mL` : '已清空今日饮水记录');
      }
    } catch (error) {
      message.error(toAppUserFriendlyError(error, '更新饮水记录失败，请重试'));
    } finally {
      waterSavingRef.current = false;
      if (mountedRef.current) {
        setWaterSaving(false);
      }
    }
  }, [currentDate, message, patchData]);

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

  const ensureExportTargetReady = useCallback(async (
    payload: DailySummaryExportPayload,
    abortSignal?: AbortSignal,
  ) => {
    const [, { waitForExportContainerReady }] = await Promise.all([
      dailySummaryExportComponentRef.current
        ? Promise.resolve(dailySummaryExportComponentRef.current)
        : import('../components/DailySummaryExport').then((module) => {
            dailySummaryExportComponentRef.current = module.default;
            return module.default;
          }),
      import('../utils/exportRender'),
    ]);

    if (!mountedRef.current || abortSignal?.aborted) {
      return null;
    }

    flushSync(() => {
      setActiveExportPayload(payload);
    });

    return waitForExportContainerReady(exportRef, { selector: '#daily-summary-export, [data-testid="daily-summary-export"]' });
  }, []);

  const handleExport = useCallback(async (targetDateOverride?: string) => {
    if (isProcessingRef.current) return;
    const exportDate = targetDateOverride ?? currentDate;
    const abortController = new AbortController();
    exportAbortControllerRef.current = abortController;
    const loadingClose = message.loading ? message.loading('正在生成导出图片…', 0) : null;
    exportLoadingCloseRef.current = loadingClose;
    isProcessingRef.current = true;
    setExportingDate(exportDate);

    const closeLoadingToast = () => {
      exportLoadingCloseRef.current?.();
      exportLoadingCloseRef.current = null;
    };

    try {
      const hadLocalDraftBeforeFlush =
        pendingJournalSaveRef.current.has(exportDate)
        || inFlightJournalSavesRef.current.has(exportDate)
        || journalWriteConflictRef.current?.date === exportDate;
      const localDraftLifeLog = dataRef.current?.journals[exportDate]?.lifeLog;

      await flushJournalSave({ suppressErrorToast: true });
      if (!mountedRef.current || abortController.signal.aborted) {
        return;
      }

      // XV-01：导出前强刷主进程权威 DB 快照，并保留尚未保存/冲突中的手写日记草稿
      invalidateRawDbSnapshot();
      const freshRawSnapshot = normalizeDailySummarySnapshot(await getDB());
      if (!mountedRef.current || abortController.signal.aborted) {
        return;
      }

      lastPersistedJournalByDateRef.current = preserveActiveJournalBaselines(freshRawSnapshot.journals);

      const mergedJournals = mergeJournalsPreservingPending(freshRawSnapshot.journals);
      const activeConflict = journalWriteConflictRef.current;
      if (activeConflict && dataRef.current?.journals[activeConflict.date]) {
        mergedJournals[activeConflict.date] = dataRef.current.journals[activeConflict.date];
      }
      const freshDb: DBData = {
        ...freshRawSnapshot,
        journals: mergedJournals,
      };
      fetchRequestIdRef.current += 1;
      dataRef.current = freshDb;
      setData(freshDb);

      const freshDayStartHour = freshDb.settings?.schedule?.dayStartHour ?? 0;
      const freshStartOfWeek = (freshDb.settings?.schedule?.startOfWeek ?? 1) as 0 | 1;
      const exportPayload = buildDailySummaryPayload(freshDb, exportDate, {
        dayStartHour: freshDayStartHour,
        startOfWeek: freshStartOfWeek,
        ...(hadLocalDraftBeforeFlush && localDraftLifeLog !== undefined
          ? { overrides: { journalLifeLog: localDraftLifeLog } }
          : {}),
      });

      const activeMealImages = exportPayload.dietRecords
        .filter((record) => record.image?.trim())
        .map((record) => record.image!.trim());
      await Promise.all([
        authorizeLocalMarkdownMedia(exportPayload.journal).catch(() => undefined),
        activeMealImages.length > 0
          ? ensureLocalMediaAuthorized(activeMealImages).catch(() => undefined)
          : Promise.resolve(),
      ]);
      if (!mountedRef.current || abortController.signal.aborted) {
        return;
      }
      const [exportElement, { buildExportHtml2CanvasOptions, captureElementToPngDataUrl }] = await Promise.all([
        ensureExportTargetReady(exportPayload, abortController.signal),
        import('../utils/exportCapture'),
      ]);
      if (!exportElement || !mountedRef.current || abortController.signal.aborted) {
        return;
      }

      const url = await captureElementToPngDataUrl(exportElement, {
        html2canvas: buildExportHtml2CanvasOptions(exportElement),
      });
      if (!mountedRef.current || abortController.signal.aborted) {
        return;
      }

      closeLoadingToast();
      setExportPreviewOpen(false);
      setExportPreviewDate(null);
      flushSync(() => {
        setActiveExportPayload(null);
      });
      const fileName = buildDailySummaryExportFileName(exportDate);

      if (
        window.electronAPI?.saveImage
        && (
          window.electronAPI?.selectDirectory
          || window.electronAPI?.selectMedia
          || freshDb.settings?.general?.exportPath?.trim()
        )
      ) {
        const persistExportPath = async (dir: string) => {
          const { updateDeviceSettings } = await import('../commands/settings');
          const result = await updateDeviceSettings({
            general: { exportPath: dir },
          });
          if (mountedRef.current) {
            patchData((prev) => ({ ...prev, settings: result.settings }));
          }
        };

        const { runExportWithDefaultPath } = await import('../utils/defaultExportPathFlow');
        if (!mountedRef.current || abortController.signal.aborted) {
          return;
        }
        await runExportWithDefaultPath({
          exportPath: freshDb.settings?.general?.exportPath,
          abortSignal: abortController.signal,
          isCancelled: () => !mountedRef.current || abortController.signal.aborted,
          onConfirmRef: (destroy) => {
            exportConfirmDestroyRef.current = destroy;
          },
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
            if (!mountedRef.current || abortController.signal.aborted) return;
            if (type === 'success') message.success(msg);
            if (type === 'error') message.error(msg);
            if (type === 'info') message.info(msg);
          },
          dataUrl: url,
          fileName,
          awaitConfirm: true,
        });
      } else {
        if (!mountedRef.current || abortController.signal.aborted) {
          return;
        }
        const link = document.createElement('a');
        link.download = fileName;
        link.href = url;
        link.click();
        message.success('导出成功！');
      }
    } catch (err) {
      if (!mountedRef.current || abortController.signal.aborted) {
        return;
      }
      const errorName = err !== null && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined;
      if (errorName === 'ExportCancelledError' || !mountedRef.current) {
        return;
      }
      console.error(err);
      if (errorName === 'ExportTooLargeError') {
        message.error((err instanceof Error ? err.message : '') || '导出内容过长，请精简内容或分段导出后重试');
      } else {
        message.error(toAppUserFriendlyError(err, '导出失败'));
      }
    } finally {
      closeLoadingToast();
      exportConfirmDestroyRef.current = null;
      if (exportAbortControllerRef.current === abortController) {
        exportAbortControllerRef.current = null;
      }
      isProcessingRef.current = false;
      if (mountedRef.current) {
        setExportingDate(null);
        setExportPreviewOpen(false);
        setExportPreviewDate(null);
        flushSync(() => {
          setActiveExportPayload(null);
        });
      }
    }
  }, [currentDate, ensureExportTargetReady, flushJournalSave, mergeJournalsPreservingPending, message, modal, patchData, preserveActiveJournalBaselines]);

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
      .filter((habit) => isHabitDueOnDate(habit, currentDate, dayStartHour, {
        respectCreatedAt: true,
        hasRecord: Boolean(findActiveHabitRecord(activeHabitRecords, habit.id, currentDate)),
      }));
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
      tomorrowTaskCount: getTomorrowPlanTasks(data, currentDate).length,
      sleepSummary,
      dietSummary,
      waterSummary,
      focusSummary,
      habitSummary,
      projectProgressSummary,
      lifeLogText: data.journals[currentDate]?.lifeLog ?? '',
    });
  }, [currentDate, data, dayStartHour, displayRegularTasks, todayFocusLogs, totalFocusTime]);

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
    if (isProcessingRef.current) return;
    setExportPreviewDate(currentDate);
    setExportPreviewOpen(true);
  }, [currentDate]);

  const handleConfirmExportSave = useCallback(() => {
    const targetDate = exportPreviewDate ?? currentDate;
    void handleExport(targetDate);
  }, [currentDate, exportPreviewDate, handleExport]);

  const templateMenuItems = useMemo(
    () => getOrderedQuickTemplates(templateStore, 0),
    [templateStore],
  );

  const effectiveTemplateTargetDate = templateModalTargetDate ?? currentDate;
  const templateContext = useMemo(
    () => buildJournalTemplateContextFromData(data, effectiveTemplateTargetDate, nowMs),
    [data, effectiveTemplateTargetDate, nowMs],
  );

  const journalUndoBannerForDate = useCallback((targetDate: string) => (
    journalUndoState && journalUndoState.date === targetDate
      ? {
          message: journalUndoState.message,
          onUndo: handleUndoJournalChange,
          onDismiss: handleDismissJournalUndo,
        }
      : null
  ), [handleDismissJournalUndo, handleUndoJournalChange, journalUndoState]);

  const journalConflictBannerForDate = useCallback((targetDate: string) => (
    journalWriteConflict && journalWriteConflict.date === targetDate
      ? {
          message: journalWriteConflict.conflict.backupPath
            ? '今日记录已在其他位置被修改，外部新版已自动备份，请选择处理方式。'
            : '今日记录已在其他位置被修改，请选择保留外部新版或覆盖为当前草稿。',
          onKeepExternal: () => { void handleResolveJournalConflict('keep-external'); },
          onOverwriteLocal: () => { void handleResolveJournalConflict('overwrite-local'); },
        }
      : null
  ), [handleResolveJournalConflict, journalWriteConflict]);

  const journalUndoBanner = useMemo(
    () => journalUndoBannerForDate(currentDate),
    [currentDate, journalUndoBannerForDate],
  );

  const journalConflictBanner = useMemo(
    () => journalConflictBannerForDate(currentDate),
    [currentDate, journalConflictBannerForDate],
  );

  const exportPreviewSummary = useMemo<HomeExportPreviewSummary | null>(() => {
    if (!exportPreviewOpen || !data) return null;
    const previewDate = exportPreviewDate ?? currentDate;
    const previewTasks = previewDate === currentDate
      ? displayRegularTasks
      : [
          ...data.tasks.filter(
            (task) =>
              task.dateMode !== 'recurring'
              && isRegularTaskVisibleOnDate(task, previewDate),
          ),
          ...resolveTasksForDate(data, previewDate),
        ];
    const previewFocusMinutes = previewDate === currentDate
      ? totalFocusTime
      : sumSafePositive(
          data.focusLogs
            .filter((log) => log.date === previewDate && isActiveFocusLog(log))
            .map((cur) => cur.duration),
        );
    const waterRecord = findWaterRecordForDate(data.waterRecords, previewDate);
    const sleepRecord = dedupeSleepRecordsByDate(
      data.sleepRecords.filter(isActiveSyncEntity),
    ).find((item) => item.date === previewDate);
    const isNapOnly = Boolean(sleepRecord && isNapOnlySleepRecord(sleepRecord));
    const sleepMinutes = sleepRecord
      ? (isNapOnly ? resolveTotalNapDurationMinutes(sleepRecord) : resolveNetSleepDurationMinutes(sleepRecord))
      : 0;
    const journalText = data.journals[previewDate]?.lifeLog ?? '';
    const plainJournal = stripMarkdownToPlainText(journalText);
    const journalChars = countMarkdownVisibleChars(journalText);
    const plainJournalChars = Array.from(plainJournal);
    const journalSnippet = plainJournalChars.length > 140
      ? `${plainJournalChars.slice(0, 140).join('')}…`
      : plainJournal;
    return {
      date: previewDate,
      title: '每日总结',
      focusText: buildHomeDuration(previewFocusMinutes).text,
      taskText: `${previewTasks.filter((task) => task.status === 'completed').length}/${previewTasks.length} 项`,
      sleepText: sleepMinutes > 0
        ? (isNapOnly ? `午睡 ${buildHomeDuration(sleepMinutes).text}` : buildHomeDuration(sleepMinutes).text)
        : '无记录',
      waterText: `${waterRecord?.amount ?? 0} mL`,
      journalSnippet,
      journalChars,
      sectionVisibility,
    };
  }, [currentDate, data, displayRegularTasks, exportPreviewDate, exportPreviewOpen, sectionVisibility, totalFocusTime]);

  const activeExportComponentProps = useMemo(() => {
    if (!activeExportPayload) return null;
    const { mediaPaths: _mediaPaths, ...exportProps } = activeExportPayload;
    return exportProps;
  }, [activeExportPayload]);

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
          onOpenFocus={onOpenFocus}
          onOpenHealth={onOpenHealth}
          pendingTaskIds={pendingTaskIds}
          pendingHabitIds={pendingHabitIds}
          onToggleTask={handleToggleTask}
          onOpenTask={handleOpenTask}
          onAddTask={handleAddTask}
          onOpenTomorrowPlan={handleOpenTomorrowPlan}
          onSetHabitValue={handleSetHabitValue}
          onIncrementHabit={handleIncrementHabitProp}
          onSetWaterCups={(cupCount, goalMl) => { void handleSetWaterCups(cupCount, goalMl); }}
          waterSaving={waterSaving}
          onStartHabitFocus={handleStartHabitFocus}
          onOpenFocusRecord={handleOpenFocusRecord}
          onExportJournal={handleExportJournal}
          exporting={Boolean(exportingDate)}
          onClearJournal={handleClearContent}
          clearConfirmOpen={clearConfirmOpen}
          onConfirmClearJournal={handleConfirmClearContent}
          onCancelClearJournal={handleCancelClearContent}
          journalUndoBanner={journalUndoBanner}
          journalConflictBanner={journalConflictBanner}
          journalUndoBannerForDate={journalUndoBannerForDate}
          journalConflictBannerForDate={journalConflictBannerForDate}
          templateMenuItems={templateMenuItems}
          defaultTemplateId={templateStore.defaultTemplateId}
          autoApplyOnNewDay={templateStore.autoApplyOnNewDay}
          onQuickApplyTemplate={handleQuickApplyTemplate}
          onToggleAutoApplyTemplate={(nextEnabled) => {
            void handleToggleAutoApplyTemplate(nextEnabled);
          }}
          onOpenJournalTemplate={handleOpenTemplateModal}
          onSaveCurrentJournalAsTemplate={(targetDate) => {
            void handleSaveCurrentJournalAsTemplate(targetDate);
          }}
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
            onOpenTaskManager={onOpenTaskManager ?? (onNavigate ? () => onNavigate('2') : undefined)}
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

      <HomeTemplateStudioModal
        open={isTemplateModalVisible}
        store={templateStore}
        context={templateContext}
        targetDate={effectiveTemplateTargetDate}
        contextKind="daily"
        entryMode="manage"
        initialActiveTemplateId={templateModalInitialActiveId}
        initialDraft={templateModalInitialDraft}
        onSaveStore={handleSaveTemplateStore}
        onApplyTemplate={(tpl) => handleRequestApplyTemplate(tpl, effectiveTemplateTargetDate)}
        onClose={() => {
          setIsTemplateModalVisible(false);
          setTemplateModalTargetDate(null);
          setTemplateModalInitialActiveId(null);
          setTemplateModalInitialDraft(null);
        }}
      />

      <HomeTemplateApplyModal
        open={Boolean(pendingTemplateApply)}
        templateName={pendingTemplateApply?.name ?? ''}
        previewText={pendingTemplateApply?.content ?? ''}
        targetDate={pendingTemplateApply?.targetDate ?? currentDate}
        existingChars={pendingTemplateApply?.existingChars ?? 0}
        onAppend={() => {
          if (!pendingTemplateApply) return;
          executeApplyTemplate(
            pendingTemplateApply.name,
            pendingTemplateApply.content,
            pendingTemplateApply.targetDate,
            'append',
          );
        }}
        onReplace={() => {
          if (!pendingTemplateApply) return;
          executeApplyTemplate(
            pendingTemplateApply.name,
            pendingTemplateApply.content,
            pendingTemplateApply.targetDate,
            'replace',
          );
        }}
        onCancel={() => setPendingTemplateApply(null)}
      />

      <HomeExportPreviewModal
        open={exportPreviewOpen}
        summary={exportPreviewSummary}
        exporting={Boolean(exportingDate)}
        onConfirmSave={handleConfirmExportSave}
        onCancel={() => {
          if (!isProcessingRef.current) {
            setExportPreviewOpen(false);
            setExportPreviewDate(null);
          }
        }}
      />

      {/* Hidden Export Component */}
      {activeExportComponentProps && DailySummaryExportComponent && (
        <div
          data-export-capture-host="true"
          style={{ position: 'fixed', top: 0, left: -9999, zIndex: -1, width: 1080 }}
        >
          <div ref={exportRef} style={{ width: '100%' }}>
              <DailySummaryExportComponent
                  {...activeExportComponentProps}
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
