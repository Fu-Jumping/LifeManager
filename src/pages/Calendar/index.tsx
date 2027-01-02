// src/pages/Calendar/index.tsx
import React, { Suspense, lazy, useCallback, useLayoutEffect, useState, useEffect, useMemo, useRef } from 'react';
import { App } from 'antd';
import dayjs from 'dayjs';
import weekOfYear from 'dayjs/plugin/weekOfYear';
import isoWeek from 'dayjs/plugin/isoWeek';
import advancedFormat from 'dayjs/plugin/advancedFormat';

import { getDB, DB_UPDATED_EVENT } from '../../services/db';
import { setProjectTaskStatus } from '../../commands/taskProgress';
import { patchTask, saveTask, setTaskCompleted, softDeleteTask, updateTaskFields } from '../../commands/tasks';
import {
  patchCourse,
  saveCourseException,
  softDeleteCourseException,
} from '../../commands/calendar';
import { applyManualProjectStatus, isProjectTask, resolveProjectStartDate } from '../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../services/taskProgressMetrics';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import { hasVisibleAntdOverlay } from '../../utils/overlayVisibility';
import type { DBData, Task, TaskStatus, TaskScene, Course, CourseSchedule, CourseException } from '../../types';
import { buildTaskOccurrenceRecordId, resolveRecurringOccurrenceTask, resolveTasksForDateRange } from '../../services/recurringTasks';
import WeekView from './components/WeekView';
import CalendarLeftRail from './components/CalendarLeftRail';
import { type CalendarLayerKey } from './components/calendarLayers';
import CalendarInspector, {
  type CalendarInspectorSelection,
} from './components/CalendarInspector';
import {
  buildCalendarTaskScheduleUpdate,
  computeTimeRangeDurationMinutes,
  computeWrappedEndTime,
  DEFAULT_CALENDAR_TASK_MINUTES,
  findFirstAvailableSlot,
  formatCalendarTime,
  getSemesterWeek,
  getWeekRange,
  isCourseVisibleInSemester,
  isOvernightTimeRange,
  normalizeSemesterTotalWeeks,
  pickActiveCurrentSemester,
  resolveActiveCourseSessionsForWeek,
  resolveCourseExceptionsForDate,
  resolveCourseSessionAnchorForWeek,
  resolveEffectiveTimeRange,
  resolveQuickSlotMinStartMinutes,
} from './utils';
import { formatLogicalDate, isValidCalendarDate, resolveLogicalDate } from '../../utils/logicalDate';
import { resolveSemesterForWeek } from '../../shared/courseVisibility';
import { mergeSettings } from '../../shared/settings';
import { safeLocalStorageSetItem } from '../../utils/storage';
import { useLogicalToday } from '../../hooks/useLogicalToday';
import { useResponsiveRailState } from '../../hooks/useResponsiveRailState';
import PageLoadingState from '../../components/PageLoadingState';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { PaperModal } from '../../components/paper';
import {
  DSCalendarWeek,
  DSButton,
  DSGhostButton,
  DSTag,
  FigmaIcon,
  getSidebarToggleIconName,
} from '../../components/design-system';
import type {
  AIAssistantCalendarSourceState,
  AIAssistantLaunchRequest,
} from '../../types/ai';
import { buildCalendarAIContextSummary } from '../../shared/ai/entryContextSummary';
import { buildAIAssistantLaunchRequest } from '../../shared/ai/entrySourceUi';
import calendarHero from '../../assets/decarding/calendar.png';
import './calendar-paper.css';
import './calendar-prototype.css';

dayjs.extend(weekOfYear);
dayjs.extend(isoWeek);
dayjs.extend(advancedFormat);

const TaskEditModal = lazy(() => import('../../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../../components/ProgressTaskInfoModal'));
const CourseEditModal = lazy(() => import('./components/CourseEditModal'));
const CourseDetailModal = lazy(() => import('./components/CourseDetailModal'));
const WeeklyReviewModal = lazy(() => import('./components/WeeklyReviewModal'));
const WeeklyReflectionLauncherModal = lazy(() => import('./components/WeeklyReflectionLauncherModal'));

const RECURRING_OCCURRENCE_ID_REGEX = /^(.+):(\d{4}-\d{2}-\d{2})$/;

const parseCalendarRecurringOccurrenceId = (
  taskId: string,
): { baseTaskId: string; occurrenceDate: string } | null => {
  const match = RECURRING_OCCURRENCE_ID_REGEX.exec(taskId);
  if (!match) return null;
  const [, baseTaskId, occurrenceDate] = match;
  if (!baseTaskId || !isValidCalendarDate(occurrenceDate)) return null;
  return { baseTaskId, occurrenceDate };
};
const SemesterConfigModal = lazy(() => import('./components/SemesterConfigModal'));

const LAYER_STORAGE_KEY = 'calendarLayerVisibility';

export interface CalendarAIContextState {
  activeDate: string;
  weekStart: string;
  weekEnd: string;
  contextSummary: string;
}

interface CalendarPageProps {
  onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
  onOpenTaskInManager?: (taskId: string) => void;
  restoreState?: AIAssistantCalendarSourceState | null;
  onRestoreStateApplied?: () => void;
  onAIContextStateChange?: (state: CalendarAIContextState | null) => void;
}

const DEFAULT_LAYERS: Record<CalendarLayerKey, boolean> = {
  courses: true,
  study: true,
  work: true,
  life: true,
};

const readLayers = (): Record<CalendarLayerKey, boolean> => {
  try {
    const raw = localStorage.getItem(LAYER_STORAGE_KEY);
    if (!raw) return DEFAULT_LAYERS;
    const parsed = JSON.parse(raw) as Partial<Record<CalendarLayerKey, boolean>>;
    return { ...DEFAULT_LAYERS, ...parsed };
  } catch {
    return DEFAULT_LAYERS;
  }
};

const clampNumber = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const CalendarPage: React.FC<CalendarPageProps> = ({
  onOpenAIAssistant,
  onOpenTaskInManager,
  restoreState,
  onRestoreStateApplied,
  onAIContextStateChange,
}) => {
  const initialRestoredDate = restoreState?.viewedDate && isValidCalendarDate(restoreState.viewedDate)
    ? restoreState.viewedDate
    : undefined;
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<DBData | null>(null);
  const [now, setNow] = useState(() => dayjs());
  const [currentDate, setCurrentDate] = useState(() => dayjs(initialRestoredDate));
  const [weeklyReviewDate, setWeeklyReviewDate] = useState(() => dayjs(initialRestoredDate));
  const [rightOpen, setRightOpen] = useState(false);
  const [selection, setSelection] = useState<CalendarInspectorSelection>({ type: 'summary' });
  const [miniMonth, setMiniMonth] = useState(() => dayjs(initialRestoredDate).startOf('month'));
  const [layers, setLayers] = useState<Record<CalendarLayerKey, boolean>>(readLayers);

  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = useState(false);
  const [viewingTask, setViewingTask] = useState<Task | null>(null);
  const [taskEditInitialDate, setTaskEditInitialDate] = useState<string | undefined>();
  const [taskEditInitialStartTime, setTaskEditInitialStartTime] = useState<string | undefined>();
  const [taskEditInitialEndTime, setTaskEditInitialEndTime] = useState<string | undefined>();

  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [detailCourse, setDetailCourse] = useState<Course | null>(null);
  const [detailSchedule, setDetailSchedule] = useState<CourseSchedule | null>(null);
  const [detailDate, setDetailDate] = useState<string | null>(null);
  const [detailOriginalDate, setDetailOriginalDate] = useState<string | null>(null);
  const [isCourseEditModalVisible, setIsCourseEditModalVisible] = useState(false);
  const [isCourseListModalVisible, setIsCourseListModalVisible] = useState(false);
  const [isCourseDetailModalVisible, setIsCourseDetailModalVisible] = useState(false);

  const [isWeeklyReviewModalVisible, setIsWeeklyReviewModalVisible] = useState(false);
  const [isReflectionLauncherVisible, setIsReflectionLauncherVisible] = useState(false);
  const [isSemesterConfigModalVisible, setIsSemesterConfigModalVisible] = useState(false);
  const [isNarrowStage, setIsNarrowStage] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const { message } = App.useApp();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  const rightOpenRef = useRef(rightOpen);
  rightOpenRef.current = rightOpen;
  const prevNarrowStageRef = useRef<boolean | null>(null);
  const prevWindowNarrowRef = useRef<boolean | null>(null);
  const rightOpenAnchorWidthRef = useRef<number | null>(null);
  const restoreRightOnWideRef = useRef(false);
  const [gridScrollCue, setGridScrollCue] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const leftRail = useResponsiveRailState({ isNarrow: isNarrowStage, defaultWideOpen: true });
  const {
    open: leftOpen,
    setOpen: setLeftRailOpen,
    closeNarrow: closeLeftNarrow,
  } = leftRail;
  const closeRightInspector = useCallback(() => {
    restoreRightOnWideRef.current = false;
    setRightOpen(false);
  }, []);
  const toastTimerRef = useRef<number | null>(null);
  const hasInitialDateAlignedRef = useRef(Boolean(initialRestoredDate));
  const hasUserNavigatedRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const checkingTaskIdsRef = useRef<Set<string>>(new Set());
  const deletingTaskIdsRef = useRef<Set<string>>(new Set());
  const togglingSkipKeysRef = useRef<Set<string>>(new Set());
  const [togglingSkipKeys, setTogglingSkipKeys] = useState<Set<string>>(() => new Set());
  const updatingCourseIdsRef = useRef<Set<string>>(new Set());
  const [updatingCourseIds, setUpdatingCourseIds] = useState<Set<string>>(() => new Set());
  const quickScheduleQueueRef = useRef<Promise<void>>(Promise.resolve());
  const quickSchedulingIdsRef = useRef<Set<string>>(new Set());
  const [quickSchedulingIds, setQuickSchedulingIds] = useState<Set<string>>(() => new Set());
  const restoringExceptionIdsRef = useRef<Set<string>>(new Set());
  const [restoringExceptionIds, setRestoringExceptionIds] = useState<Set<string>>(() => new Set());

  const showToast = (text: string) => {
    const toast = document.getElementById('cal-toast');
    if (!toast) return;
    toast.textContent = text;
    toast.classList.add('is-show');
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toast.classList.remove('is-show');
    }, 2200);
  };

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    if (!restoreState?.viewedDate || !isValidCalendarDate(restoreState.viewedDate)) return;
    const restoredDate = dayjs(restoreState.viewedDate);
    if (!restoredDate.isValid()) return;
    hasInitialDateAlignedRef.current = true;
    setCurrentDate(restoredDate);
    setWeeklyReviewDate(restoredDate);
    setMiniMonth(restoredDate.startOf('month'));
    onRestoreStateApplied?.();
  }, [onRestoreStateApplied, restoreState]);

  useEffect(() => {
    safeLocalStorageSetItem(LAYER_STORAGE_KEY, JSON.stringify(layers));
  }, [layers]);

  const fetchData = async () => {
    const seq = ++fetchSeqRef.current;
    try {
      if (!hasLoadedOnceRef.current) {
        setLoadError(null);
        setLoading(true);
      }
      const dbData = await getDB();
      if (seq !== fetchSeqRef.current) return;
      hasLoadedOnceRef.current = true;
      setLoadError(null);
      setData(dbData);
      if (!hasInitialDateAlignedRef.current && !hasUserNavigatedRef.current) {
        hasInitialDateAlignedRef.current = true;
        const initialLogicalToday = resolveLogicalDate(undefined, dbData.settings?.schedule?.dayStartHour);
        setCurrentDate(initialLogicalToday);
        setWeeklyReviewDate(initialLogicalToday);
        setMiniMonth(initialLogicalToday.startOf('month'));
      }
      if (prevLogicalTodayRef.current === null) {
        prevLogicalTodayRef.current = formatLogicalDate(undefined, dbData.settings?.schedule?.dayStartHour);
      }
    } catch (error) {
      if (seq !== fetchSeqRef.current) return;
      console.error(error);
      const userError = toAppUserFriendlyError(error, '加载日历数据失败，请稍后重试');
      if (!hasLoadedOnceRef.current) {
        setLoadError(userError);
      }
      message.error(userError);
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const fetchDataRef = useRef<() => Promise<void>>(async () => {});
  fetchDataRef.current = fetchData;

  useEffect(() => {
    void fetchDataRef.current();
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData | 'all'; value?: unknown } | undefined;
      if (!detail?.key) return;
      if (!hasLoadedOnceRef.current) return;
      if (detail.key === 'all') {
        void fetchDataRef.current();
        return;
      }
      if (detail.key === 'settings') {
        if (
          detail.value !== undefined
          && detail.value !== null
          && (typeof detail.value !== 'object' || Array.isArray(detail.value))
        ) {
          void fetchDataRef.current();
          return;
        }
        fetchSeqRef.current += 1;
        const nextSettings = (
          detail.value && typeof detail.value === 'object'
            ? detail.value
            : mergeSettings()
        ) as DBData['settings'];
        setData((prev) => (prev ? { ...prev, settings: nextSettings } : prev));
        return;
      }
      if (detail.key === 'tasks') {
        if (!Array.isArray(detail.value)) {
          void fetchDataRef.current();
          return;
        }
        fetchSeqRef.current += 1;
        setData((prev) => (prev ? { ...prev, tasks: detail.value as Task[] } : prev));
        return;
      }
      if (detail.key === 'taskOccurrences') {
        if (!Array.isArray(detail.value)) {
          void fetchDataRef.current();
          return;
        }
        fetchSeqRef.current += 1;
        setData((prev) => (prev ? { ...prev, taskOccurrences: detail.value as NonNullable<DBData['taskOccurrences']> } : prev));
        return;
      }
      if (detail.key === 'courses') {
        if (!Array.isArray(detail.value)) {
          void fetchDataRef.current();
          return;
        }
        fetchSeqRef.current += 1;
        setData((prev) => (prev ? { ...prev, courses: detail.value as Course[] } : prev));
        return;
      }
      if (detail.key === 'courseExceptions') {
        if (!Array.isArray(detail.value)) {
          void fetchDataRef.current();
          return;
        }
        fetchSeqRef.current += 1;
        setData((prev) => (prev ? { ...prev, courseExceptions: detail.value as CourseException[] } : prev));
        return;
      }
      if (detail.key === 'semesters') {
        if (!Array.isArray(detail.value)) {
          void fetchDataRef.current();
          return;
        }
        fetchSeqRef.current += 1;
        setData((prev) => (prev ? { ...prev, semesters: detail.value as DBData['semesters'] } : prev));
        return;
      }
      if (detail.key === 'weeklyReviews') {
        if (!Array.isArray(detail.value)) {
          void fetchDataRef.current();
          return;
        }
        fetchSeqRef.current += 1;
        setData((prev) => (prev ? { ...prev, weeklyReviews: detail.value as DBData['weeklyReviews'] } : prev));
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  useLayoutEffect(() => {
    if (rightOpen) {
      const shell = shellRef.current;
      const rectWidth = shell?.getBoundingClientRect().width ?? 0;
      const width = rectWidth > 0 ? rectWidth : (shell?.clientWidth ?? 0);
      rightOpenAnchorWidthRef.current = width > 0 ? width : null;
    } else {
      rightOpenAnchorWidthRef.current = null;
    }
  }, [rightOpen]);

  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const readShellWidth = () => {
      const rectWidth = shell.getBoundingClientRect().width;
      return rectWidth > 0 ? rectWidth : shell.clientWidth;
    };
    const syncNarrow = (width: number) => {
      if (width <= 0) return;
      const nextNarrow = width < 980;
      const prevNarrow = prevNarrowStageRef.current;
      const winWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
      const winNarrow = winWidth > 0 && winWidth < 1024;
      const crossedIntoNarrowViewport = winNarrow && prevWindowNarrowRef.current === false;
      if (rightOpenRef.current) {
        rightOpenAnchorWidthRef.current = rightOpenAnchorWidthRef.current === null
          ? width
          : Math.max(rightOpenAnchorWidthRef.current, width);
      }
      const shrankMateriallyInNarrow = nextNarrow
        && prevNarrow === true
        && rightOpenRef.current
        && (
          (rightOpenAnchorWidthRef.current !== null
            && rightOpenAnchorWidthRef.current - width >= 80)
          || crossedIntoNarrowViewport
        );
      prevNarrowStageRef.current = nextNarrow;
      if (winWidth > 0) {
        prevWindowNarrowRef.current = winNarrow;
      }
      setIsNarrowStage(nextNarrow);
      if ((nextNarrow && prevNarrow !== true && rightOpenRef.current) || shrankMateriallyInNarrow) {
        restoreRightOnWideRef.current = prevNarrow === false;
        rightOpenAnchorWidthRef.current = null;
        setRightOpen(false);
      } else if (!nextNarrow && prevNarrow === true && restoreRightOnWideRef.current) {
        restoreRightOnWideRef.current = false;
        setRightOpen(true);
      }
    };
    syncNarrow(readShellWidth());
    const onResize = () => syncNarrow(readShellWidth());
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const entryWidth = entry?.borderBoxSize?.[0]?.inlineSize ?? entry?.contentRect?.width;
      const width = typeof entryWidth === 'number' && entryWidth > 0 ? entryWidth : readShellWidth();
      syncNarrow(width);
    });
    observer.observe(shell);
    window.addEventListener('resize', onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [loading]);

  const syncGridScrollCue = useCallback(() => {
    const el = gridScrollRef.current;
    if (!el) return;
    const canScrollLeft = el.scrollLeft > 4;
    const canScrollRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setGridScrollCue((prev) => (
      prev.left === canScrollLeft && prev.right === canScrollRight
        ? prev
        : { left: canScrollLeft, right: canScrollRight }
    ));
  }, []);

  useEffect(() => {
    const el = gridScrollRef.current;
    if (!el) return undefined;
    syncGridScrollCue();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', syncGridScrollCue);
      return () => window.removeEventListener('resize', syncGridScrollCue);
    }
    const observer = new ResizeObserver(syncGridScrollCue);
    observer.observe(el);
    return () => observer.disconnect();
  }, [loading, syncGridScrollCue, leftOpen, rightOpen]);

  const hasOpenModal = isTaskEditModalVisible
    || Boolean(viewingTask)
    || isCourseEditModalVisible
    || isCourseListModalVisible
    || isCourseDetailModalVisible
    || isWeeklyReviewModalVisible
    || isReflectionLauncherVisible
    || isSemesterConfigModalVisible;

  useEffect(() => {
    if (hasOpenModal || (!rightOpen && !(isNarrowStage && leftOpen))) return;
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || isImeComposingEvent(event)) return;
      if (hasVisibleAntdOverlay()) return;
      event.preventDefault();
      if (rightOpen) {
        closeRightInspector();
        return;
      }
      if (isNarrowStage && leftOpen) {
        closeLeftNarrow();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [closeLeftNarrow, closeRightInspector, hasOpenModal, isNarrowStage, leftOpen, rightOpen]);

  useEffect(() => {
    const syncNow = () => setNow(dayjs());
    const timer = window.setInterval(syncNow, 60_000);
    window.addEventListener('focus', syncNow);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncNow();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', syncNow);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const dayStartHour = data?.settings?.schedule?.dayStartHour;
  const timeFormat = data?.settings?.schedule?.timeFormat;
  const logicalTodayStr = useLogicalToday(dayStartHour);
  const logicalToday = useMemo(
    () => dayjs(logicalTodayStr),
    [logicalTodayStr],
  );
  const prevLogicalTodayRef = useRef<string | null>(null);
  useEffect(() => {
    if (!hasLoadedOnceRef.current) {
      return;
    }
    if (prevLogicalTodayRef.current && prevLogicalTodayRef.current !== logicalTodayStr && !hasUserNavigatedRef.current) {
      const nextToday = dayjs(logicalTodayStr);
      setCurrentDate(nextToday);
      setWeeklyReviewDate(nextToday);
      setMiniMonth(nextToday.startOf('month'));
    }
    prevLogicalTodayRef.current = logicalTodayStr;
  }, [logicalTodayStr]);
  const weekStartDay = (data?.settings?.schedule.startOfWeek ?? 1) as 0 | 1;
  const weekRange = useMemo(() => getWeekRange(currentDate, weekStartDay), [currentDate, weekStartDay]);
  const weekStart = weekRange.start;
  const weekEnd = weekRange.end;
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, index) => weekStart.add(index, 'day')), [weekStart]);
  const weekDaysRef = useRef<dayjs.Dayjs[]>(weekDays);
  weekDaysRef.current = weekDays;
  const globalCurrentSemester = useMemo(
    () => pickActiveCurrentSemester(data?.semesters),
    [data?.semesters],
  );
  const currentSemester = useMemo(
    () => resolveSemesterForWeek(data?.semesters, weekStart.format('YYYY-MM-DD'), weekStartDay),
    [data?.semesters, weekStart, weekStartDay],
  );
  const weekNum = getSemesterWeek(weekStart, currentSemester, weekStartDay);
  const semesterWeeks = normalizeSemesterTotalWeeks(currentSemester?.totalWeeks);
  const inSemester = Boolean(currentSemester) && weekNum >= 1 && weekNum <= semesterWeeks;

  const setMiniMonthForDate = (date: dayjs.Dayjs) => {
    setMiniMonth(date.startOf('month'));
  };

  const clearCourseSessionDateOnWeekChange = (nextDate: dayjs.Dayjs) => {
    if (!getWeekRange(nextDate, weekStartDay).start.isSame(weekStart, 'day')) {
      setSelection((prev) => (
        prev.type === 'course' && prev.sessionDate
          ? { ...prev, sessionDate: undefined }
          : prev
      ));
    }
  };

  const goPrevWeek = () => {
    hasUserNavigatedRef.current = true;
    const next = currentDate.subtract(1, 'week');
    clearCourseSessionDateOnWeekChange(next);
    setCurrentDate(next);
    setMiniMonthForDate(next);
  };
  const goNextWeek = () => {
    hasUserNavigatedRef.current = true;
    const next = currentDate.add(1, 'week');
    clearCourseSessionDateOnWeekChange(next);
    setCurrentDate(next);
    setMiniMonthForDate(next);
  };
  const goToday = () => {
    hasUserNavigatedRef.current = false;
    const today = resolveLogicalDate(undefined, dayStartHour);
    clearCourseSessionDateOnWeekChange(today);
    setCurrentDate(today);
    setMiniMonthForDate(today);
  };

  const openInspector = (nextSelection: CalendarInspectorSelection) => {
    if (isNarrowStage) {
      closeLeftNarrow();
    }
    setSelection(nextSelection);
    setRightOpen(true);
  };

  const handleSelectDate = (date: string) => {
    if (!isValidCalendarDate(date)) return;
    hasUserNavigatedRef.current = true;
    const next = dayjs(date);
    clearCourseSessionDateOnWeekChange(next);
    setCurrentDate(next);
    setMiniMonthForDate(next);
    if (isNarrowStage) {
      closeLeftNarrow();
    }
  };

  const handleLayerToggle = (layer: CalendarLayerKey) => {
    setLayers((previous) => ({ ...previous, [layer]: !previous[layer] }));
  };

  const resolveCalendarTask = useCallback((taskId: string): Task | undefined => {
    if (!data) return undefined;
    const directTask = data.tasks.find((task) => task.id === taskId && !task.deletedAt);
    if (directTask) return directTask;
    const parsed = parseCalendarRecurringOccurrenceId(taskId);
    if (!parsed) return undefined;
    return resolveRecurringOccurrenceTask(data, parsed.baseTaskId, parsed.occurrenceDate, {
      startOfWeek: weekStartDay,
    });
  }, [data, weekStartDay]);

  const handleTaskCheck = async (taskId: string, checked: boolean) => {
    if (!data || checkingTaskIdsRef.current.has(taskId)) return;
    const nowIso = new Date().toISOString();
    const targetTask = data.tasks.find((task) => task.id === taskId && !task.deletedAt);
    const parsedOccurrence = !targetTask ? parseCalendarRecurringOccurrenceId(taskId) : null;
    const isRecurring = Boolean(parsedOccurrence);
    const baseTaskId = parsedOccurrence?.baseTaskId ?? '';
    const occurrenceDate = parsedOccurrence?.occurrenceDate ?? '';
    const optimisticOccurrenceId = isRecurring && baseTaskId && occurrenceDate
      ? buildTaskOccurrenceRecordId(baseTaskId, occurrenceDate)
      : '';
    const isTargetProject = Boolean(targetTask && isProjectTask(targetTask));
    let projectReopenStatus: 'in_progress' | 'not_started' = 'in_progress';

    if (isTargetProject && targetTask) {
      const metrics = resolveTaskProgressMetrics(targetTask, logicalTodayStr, dayStartHour);
      const hasReachedTarget = Boolean(
        metrics && metrics.totalBase > 0 && metrics.currentBase >= metrics.totalBase,
      );
      if (!checked && hasReachedTarget) {
        message.warning('进度已满，如需重新开启请先调低进度或调大目标');
        return;
      }
      const projectStart = resolveProjectStartDate(targetTask, dayStartHour);
      if (!checked && projectStart && dayjs(logicalTodayStr).isBefore(dayjs(projectStart), 'day')) {
        projectReopenStatus = 'not_started';
      }
    }

    checkingTaskIdsRef.current.add(taskId);
    let previousTask: Task | undefined;
    let previousOccurrence: NonNullable<DBData['taskOccurrences']>[number] | undefined;

    const revertOptimistic = () => {
      setData((prev) => {
        if (!prev) return prev;
        if (isRecurring && baseTaskId && occurrenceDate) {
          const occurrences = prev.taskOccurrences ?? [];
          if (previousOccurrence) {
            return {
              ...prev,
              taskOccurrences: occurrences.map((item) => (
                item.taskId === baseTaskId && item.occurrenceDate === occurrenceDate ? previousOccurrence! : item
              )),
            };
          }
          return {
            ...prev,
            taskOccurrences: occurrences.filter(
              (item) => item.id !== optimisticOccurrenceId,
            ),
          };
        }
        if (!previousTask) return prev;
        return {
          ...prev,
          tasks: prev.tasks.map((task) => (task.id === taskId ? previousTask! : task)),
        };
      });
    };

    fetchSeqRef.current += 1;
    setData((prev) => {
      if (!prev) return prev;
      if (isRecurring && baseTaskId && occurrenceDate) {
        const occurrences = [...(prev.taskOccurrences ?? [])];
        const idx = occurrences.findIndex(
          (item) => (
            item.id === optimisticOccurrenceId
            || (item.taskId === baseTaskId && item.occurrenceDate === occurrenceDate)
          ),
        );
        if (idx >= 0) {
          previousOccurrence = occurrences[idx];
          const { deletedAt: _clearedDeletedAt, ...restExisting } = occurrences[idx];
          occurrences[idx] = {
            ...restExisting,
            statusOverride: checked ? 'completed' : 'todo',
            updatedAt: nowIso,
          };
        } else {
          occurrences.push({
            id: optimisticOccurrenceId,
            taskId: baseTaskId,
            occurrenceDate,
            statusOverride: checked ? 'completed' : 'todo',
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
        return { ...prev, taskOccurrences: occurrences };
      }
      return {
        ...prev,
        tasks: prev.tasks.map((task) => {
          if (task.id !== taskId) return task;
          previousTask = task;
          if (isProjectTask(task)) {
            return {
              ...applyManualProjectStatus(
                task,
                checked ? 'completed' : projectReopenStatus,
                logicalTodayStr,
                dayStartHour,
              ),
              updatedAt: nowIso,
            };
          }
          return {
            ...task,
            status: (checked ? 'completed' : 'todo') as TaskStatus,
            updatedAt: nowIso,
          };
        }),
      };
    });

    try {
      if (isTargetProject && targetTask) {
        let result = await setProjectTaskStatus({
          taskId,
          date: logicalTodayStr,
          status: checked ? 'completed' : 'in_progress',
        });
        if (!checked && !result?.changed && projectReopenStatus === 'not_started') {
          result = await setProjectTaskStatus({
            taskId,
            date: logicalTodayStr,
            status: 'not_started',
          });
        }
        if (!result?.changed) {
          revertOptimistic();
        } else if (Array.isArray(result.tasks)) {
          fetchSeqRef.current += 1;
          setData((prev) => (prev ? { ...prev, tasks: result.tasks } : prev));
        }
        return;
      }
      const result = await setTaskCompleted(taskId, checked);
      if (result && !result.changed) {
        revertOptimistic();
      }
    } catch (error) {
      revertOptimistic();
      console.error(error);
      message.error(toAppUserFriendlyError(error, '更新任务状态失败，请稍后重试'));
    } finally {
      checkingTaskIdsRef.current.delete(taskId);
    }
  };

  const handleStartFocus = (task: Task) => {
    const today = resolveLogicalDate(now, dayStartHour);
    const baseDateStr = task.startDate || task.planDate;
    if (baseDateStr && isValidCalendarDate(baseDateStr)) {
      const hasValidEndDate = Boolean(task.endDate && isValidCalendarDate(task.endDate));
      const isContinuousProgress = task.dateMode === 'progress' && !hasValidEndDate;
      if (!isContinuousProgress) {
        let effectiveEndDate = dayjs(baseDateStr);
        if ((task.dateMode === 'range' || task.dateMode === 'progress') && hasValidEndDate) {
          const parsedEnd = dayjs(task.endDate!);
          if (parsedEnd.isAfter(effectiveEndDate, 'day')) {
            effectiveEndDate = parsedEnd;
          }
        } else if (resolveEffectiveTimeRange(task.startTime, task.endTime, task.estimatedTime)?.isOvernight) {
          effectiveEndDate = effectiveEndDate.add(1, 'day');
        }
        if (effectiveEndDate.isBefore(today, 'day')) {
          message.warning('无法对今日之前的任务进行计时，请先将任务移至今天或以后');
          return;
        }
      }
    }
    window.dispatchEvent(new CustomEvent('start-focus-task', { detail: task }));
  };

  const handleTaskMove = async (taskId: string, date: string, startTime: string, endTime: string) => {
    try {
      const result = await patchTask(taskId, (latest) => buildCalendarTaskScheduleUpdate(latest, {
        date,
        startTime,
        endTime,
      }));
      if (result.changed) {
        showToast('任务已移动');
      } else {
        await fetchData();
        message.warning('该日程已变更或不存在，已刷新最新状态');
      }
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '移动任务失败，请稍后重试'));
    }
  };

  const handleTaskDrop = async (taskId: string, date: string, time?: string) => {
    try {
      const result = await patchTask(taskId, (latest) => {
        if (time) {
          const durationMin = (latest.startTime && latest.endTime)
            ? Math.max(1, computeTimeRangeDurationMinutes(latest.startTime, latest.endTime))
            : (typeof latest.estimatedTime === 'number' && latest.estimatedTime > 0 ? latest.estimatedTime : DEFAULT_CALENDAR_TASK_MINUTES);
          return buildCalendarTaskScheduleUpdate(latest, {
            date,
            startTime: time,
            endTime: computeWrappedEndTime(time, durationMin),
          });
        }
        return buildCalendarTaskScheduleUpdate(latest, {
          date,
          startTime: undefined,
          endTime: undefined,
        });
      });
      if (result.changed) {
        showToast('任务已更新');
      } else {
        await fetchData();
        message.warning('该日程已变更或不存在，已刷新最新状态');
      }
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '更新任务失败，请稍后重试'));
    }
  };

  const handleTaskResize = async (taskId: string, newStartTime: string, newEndTime: string) => {
    try {
      const result = await patchTask(taskId, (latest) => ({
        ...latest,
        startTime: newStartTime,
        endTime: newEndTime,
        updatedAt: new Date().toISOString(),
      }));
      if (result.changed) {
        showToast('任务时间已更新');
      } else {
        await fetchData();
        message.warning('该日程已变更或不存在，已刷新最新状态');
      }
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '调整任务时间失败，请稍后重试'));
    }
  };

  const isRecurringTaskRef = (task: Task): boolean => {
    if (task.occurrenceMeta) return true;
    if (data?.tasks.some((item) => item.id === task.id && !item.deletedAt)) {
      return false;
    }
    return Boolean(parseCalendarRecurringOccurrenceId(task.id));
  };

  const handleTaskRename = async (task: Task, title: string) => {
    try {
      const result = isRecurringTaskRef(task)
        ? await patchTask(task.id, (latest) => ({ ...latest, title, updatedAt: new Date().toISOString() }))
        : await updateTaskFields(task.id, { title });
      await fetchData();
      if (result?.changed === false) {
        if (!result.task) {
          message.warning('该日程已不存在或已被跳过');
        }
        return;
      }
      showToast('已更新日程标题');
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '更新日程标题失败，请稍后重试'));
    }
  };

  const handleTaskSceneChange = async (task: Task, scene: NonNullable<Task['scene']>) => {
    try {
      const result = isRecurringTaskRef(task)
        ? await patchTask(task.id, (latest) => ({ ...latest, scene, updatedAt: new Date().toISOString() }))
        : await updateTaskFields(task.id, { scene });
      await fetchData();
      if (result?.changed === false) {
        if (!result.task) {
          message.warning('该日程已不存在或已被跳过');
        }
        return;
      }
      showToast('已更新任务分类');
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '更新任务分类失败，请稍后重试'));
    }
  };

  const handleTaskUnslot = async (task: Task) => {
    const isAllDayOnly = Boolean(
      task.occurrenceMeta || task.dateMode === 'recurring' || task.dateMode === 'progress',
    );
    try {
      const result = await patchTask(task.id, (latest) => ({
        ...latest,
        startTime: undefined,
        endTime: undefined,
        updatedAt: new Date().toISOString(),
      }));
      await fetchData();
      if (result?.changed === false) {
        if (!result.task) {
          message.warning('该日程已不存在或已被跳过');
        }
        return;
      }
      setSelection({ type: 'task', id: task.id });
      showToast(isAllDayOnly ? '已设为全天（已清除具体时段）' : '已移回待排任务');
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '移回待排失败，请稍后重试'));
    }
  };

  const handleTaskDateTimeUpdate = async (
    task: Task,
    next: { date?: string; startTime?: string; endTime?: string },
  ): Promise<boolean> => {
    try {
      const targetDate = next.date ?? task.startDate ?? task.planDate ?? logicalTodayStr;
      const result = await patchTask(task.id, (latest) => buildCalendarTaskScheduleUpdate(latest, {
        date: next.date ?? (latest.startDate || latest.planDate || logicalTodayStr),
        startTime: next.startTime !== undefined ? next.startTime : latest.startTime,
        endTime: next.endTime !== undefined ? next.endTime : latest.endTime,
      }));
      if (result?.changed === false) {
        await fetchData();
        if (!result.task) {
          message.warning('该日程已不存在或已被跳过');
        }
        return false;
      }
      if (next.date && isValidCalendarDate(targetDate) && (targetDate < weekStartStr || targetDate > weekEndStr)) {
        hasUserNavigatedRef.current = true;
        const targetDay = dayjs(targetDate);
        setCurrentDate(targetDay);
        setMiniMonth(targetDay.startOf('month'));
      }
      await fetchData();
      showToast('已更新日程时间');
      return true;
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '更新日程时间失败，请稍后重试'));
      return false;
    }
  };

  const handleTaskDelete = async (task: Task) => {
    if (deletingTaskIdsRef.current.has(task.id)) return;
    deletingTaskIdsRef.current.add(task.id);
    const isRecurringOccurrence = Boolean(task.occurrenceMeta);
    try {
      const result = await softDeleteTask(task.id);
      if (!result.changed) return;
      setSelection({ type: 'summary' });
      closeRightInspector();
      await fetchData();
      showToast(isRecurringOccurrence ? '已跳过此次重复日程' : '已移入回收站');
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '删除日程失败，请稍后重试'));
    } finally {
      deletingTaskIdsRef.current.delete(task.id);
    }
  };

  const handleCoursePatch = async (courseId: string, updater: (latest: Course) => Course) => {
    if (updatingCourseIdsRef.current.has(courseId)) return;
    updatingCourseIdsRef.current.add(courseId);
    setUpdatingCourseIds(new Set(updatingCourseIdsRef.current));
    try {
      const result = await patchCourse(courseId, updater);
      if (result.changed) {
        fetchSeqRef.current += 1;
        setData((prev) => (prev ? { ...prev, courses: result.courses } : prev));
        showToast('课程信息已更新');
      }
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '更新课程信息失败，请稍后重试'));
    } finally {
      updatingCourseIdsRef.current.delete(courseId);
      setUpdatingCourseIds(new Set(updatingCourseIdsRef.current));
    }
  };

  const handleCourseUpdate = async (course: Course) => {
    await handleCoursePatch(course.id, (latest) => ({
      ...latest,
      ...(course.note !== undefined ? { note: course.note } : {}),
      ...(course.linkedTaskIds !== undefined ? { linkedTaskIds: course.linkedTaskIds } : {}),
    }));
  };

  const handleStartFocusCourse = (course: Course) => {
    const today = formatLogicalDate(undefined, dayStartHour);
    const nowIso = new Date().toISOString();
    handleStartFocus({
      id: `course-focus-${course.id}`,
      title: `复习：${course.name}`,
      status: 'todo',
      scene: 'study',
      dateMode: 'single',
      planDate: today,
      startDate: today,
      estimatedTime: 45,
      timeSpent: 0,
      isDailyPlan: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  };

  const handleToggleCourseSkip = async (
    course: Course,
    date: string,
    skipped: boolean,
    exception?: CourseException,
    originalStartTime?: string,
  ) => {
    const normalizedOriginalStart = typeof originalStartTime === 'string' && originalStartTime.trim()
      ? originalStartTime.trim()
      : undefined;
    const lockKey = `${course.id}::${date}::${normalizedOriginalStart ?? ''}`;
    if (togglingSkipKeysRef.current.has(lockKey)) return;
    togglingSkipKeysRef.current.add(lockKey);
    setTogglingSkipKeys(new Set(togglingSkipKeysRef.current));
    try {
      if (skipped && exception) {
        const result = await softDeleteCourseException(exception.id);
        await fetchData();
        if (result.changed) {
          showToast('已恢复本周行课');
        }
        return;
      }
      await saveCourseException({
        id: globalThis.crypto?.randomUUID?.() ?? `course-exception-${Date.now()}`,
        courseId: course.id,
        originalDate: date,
        ...(normalizedOriginalStart ? { originalStartTime: normalizedOriginalStart } : {}),
        type: 'cancel',
        reason: '本周调休',
        deletedAt: null,
      });
      await fetchData();
      showToast('本周已标记调休');
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '更新调休状态失败，请稍后重试'));
    } finally {
      togglingSkipKeysRef.current.delete(lockKey);
      setTogglingSkipKeys(new Set(togglingSkipKeysRef.current));
    }
  };

  const handleCreateRange = (date: string, startTime: string, endTime: string) => {
    setEditingTask(null);
    setTaskEditInitialDate(date);
    setTaskEditInitialStartTime(startTime);
    setTaskEditInitialEndTime(endTime);
    setIsTaskEditModalVisible(true);
  };

  const handleCreateAllDay = (date: string) => {
    setEditingTask(null);
    setTaskEditInitialDate(date);
    setTaskEditInitialStartTime(undefined);
    setTaskEditInitialEndTime(undefined);
    setIsTaskEditModalVisible(true);
  };

  const handleQuickCreate = async (input: {
    title: string;
    date: string;
    startTime?: string;
    endTime?: string;
  }) => {
    const nowIso = new Date().toISOString();
    const targetScene: TaskScene = layers.life
      ? 'life'
      : layers.study
        ? 'study'
        : layers.work
          ? 'internship'
          : 'life';
    if (!layers.life && !layers.study && !layers.work) {
      setLayers((previous) => ({ ...previous, life: true }));
    }
    try {
      await saveTask({
        id: globalThis.crypto?.randomUUID?.() ?? `task-${Date.now()}`,
        title: input.title,
        status: 'todo',
        scene: targetScene,
        quadrant: 'q3',
        dateMode: 'single',
        planDate: input.date,
        startDate: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
        estimatedTime: input.startTime && input.endTime
          ? Math.max(15, computeTimeRangeDurationMinutes(input.startTime, input.endTime))
          : 30,
        timeSpent: 0,
        isDailyPlan: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      await fetchData();
      showToast(input.startTime ? '已添加日程' : '已添加全天事项');
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '创建日程失败，请稍后重试'));
      throw error;
    }
  };

  const activeCourses = useMemo(() => (
    (data?.courses ?? []).filter((course) => isCourseVisibleInSemester(course, currentSemester, data?.semesters))
  ), [currentSemester, data?.courses, data?.semesters]);

  const activeCourseExceptions = useMemo(() => {
    const activeCourseMap = new Map(activeCourses.map((item) => [item.id, item] as const));
    return (data?.courseExceptions ?? [])
      .filter((item) => (
        !item.deletedAt
        && (item.type === 'cancel' || item.type === 'modify')
        && activeCourseMap.has(item.courseId)
      ))
      .map((item) => ({
        exception: item,
        course: activeCourseMap.get(item.courseId)!,
      }))
      .sort((left, right) => {
        const dateCmp = String(left.exception.originalDate ?? '').localeCompare(String(right.exception.originalDate ?? ''));
        if (dateCmp !== 0) return dateCmp;
        return String(left.exception.originalStartTime ?? '').localeCompare(String(right.exception.originalStartTime ?? ''));
      });
  }, [activeCourses, data?.courseExceptions]);

  const handleRestoreCourseException = async (exceptionId: string) => {
    if (restoringExceptionIdsRef.current.has(exceptionId)) {
      return;
    }
    restoringExceptionIdsRef.current.add(exceptionId);
    setRestoringExceptionIds(new Set(restoringExceptionIdsRef.current));
    try {
      const result = await softDeleteCourseException(exceptionId);
      await fetchData();
      if (result.changed) {
        showToast('已恢复行课');
      }
    } catch (error) {
      console.error(error);
      message.error(toAppUserFriendlyError(error, '恢复行课失败，请稍后重试'));
    } finally {
      restoringExceptionIdsRef.current.delete(exceptionId);
      setRestoringExceptionIds(new Set(restoringExceptionIdsRef.current));
    }
  };

  const weekTasks = useMemo(() => {
    if (!data) return [];
    const startStr = weekStart.format('YYYY-MM-DD');
    const endStr = weekEnd.format('YYYY-MM-DD');
    const prevDayStr = weekStart.subtract(1, 'day').format('YYYY-MM-DD');
    const baseTasks = data.tasks.filter((task) => {
      if (task.deletedAt || task.dateMode === 'recurring') return false;
      const taskDate = task.startDate || task.planDate;
      if (!taskDate) return false;
      if (taskDate >= startStr && taskDate <= endStr) return true;
      if (task.dateMode === 'range' && task.endDate) {
        return taskDate <= endStr && task.endDate >= startStr;
      }
      return false;
    });
    const recurring = resolveTasksForDateRange(data, { startDate: startStr, endDate: endStr, startOfWeek: weekStartDay });
    const prevDayBase = data.tasks.filter((task) => {
      if (task.deletedAt || task.dateMode === 'recurring' || !task.startTime) return false;
      const matchesPrev = task.dateMode === 'range' && task.startDate && task.endDate
        ? (prevDayStr >= task.startDate && prevDayStr <= task.endDate)
        : ((task.startDate || task.planDate) === prevDayStr);
      if (!matchesPrev) return false;
      const range = resolveEffectiveTimeRange(task.startTime, task.endTime, task.estimatedTime);
      return Boolean(range?.isOvernight && range.endMin > 0);
    });
    const prevDayRecurring = resolveTasksForDateRange(data, {
      startDate: prevDayStr,
      endDate: prevDayStr,
      startOfWeek: weekStartDay,
    }).filter((task) => {
      if (!task.startTime) return false;
      const range = resolveEffectiveTimeRange(task.startTime, task.endTime, task.estimatedTime);
      return Boolean(range?.isOvernight && range.endMin > 0);
    });
    const combined = [...baseTasks, ...recurring, ...prevDayBase, ...prevDayRecurring];
    return Array.from(new Map(combined.map((item) => [item.id, item])).values());
  }, [data, weekStart, weekEnd, weekStartDay]);

  const backlogTasks = useMemo(() => (
    (data?.tasks ?? [])
      .filter((task) => (
        !task.deletedAt
        && task.status !== 'completed'
        && !task.startTime
        && task.dateMode !== 'recurring'
        && task.dateMode !== 'progress'
      ))
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
  ), [data?.tasks]);

  useEffect(() => {
    if (!data) return;
    if (selection.type === 'course' && selection.id) {
      if (!activeCourses.some((courseItem) => courseItem.id === selection.id)) {
        setSelection({ type: 'summary' });
      }
      return;
    }
    if (selection.type === 'task' && selection.id) {
      const existsInWeek = weekTasks.some((taskItem) => taskItem.id === selection.id && !taskItem.deletedAt);
      const existsResolved = Boolean(resolveCalendarTask(selection.id));
      if (!existsInWeek && !existsResolved) {
        setSelection({ type: 'summary' });
      }
    }
  }, [activeCourses, data, resolveCalendarTask, selection, weekTasks]);

  useEffect(() => {
    if (!data) return;
    if (editingCourse && !data.courses.some((item) => item.id === editingCourse.id && !item.deletedAt)) {
      setIsCourseEditModalVisible(false);
      setEditingCourse(null);
    }
    if (detailCourse && !data.courses.some((item) => item.id === detailCourse.id && !item.deletedAt)) {
      setIsCourseDetailModalVisible(false);
      setDetailCourse(null);
      setDetailSchedule(null);
      setDetailDate(null);
      setDetailOriginalDate(null);
    }
    if (editingTask) {
      const exists = Boolean(resolveCalendarTask(editingTask.id));
      if (!exists) {
        setIsTaskEditModalVisible(false);
        setEditingTask(null);
      }
    }
    if (viewingTask) {
      const exists = Boolean(resolveCalendarTask(viewingTask.id));
      if (!exists) {
        setViewingTask(null);
      }
    }
  }, [data, detailCourse, editingCourse, editingTask, resolveCalendarTask, viewingTask]);

  const weeklyReviewRange = useMemo(
    () => getWeekRange(weeklyReviewDate, weekStartDay),
    [weeklyReviewDate, weekStartDay],
  );

  const monthTitle = useMemo(() => {
    const first = weekDays[0];
    const last = weekDays[6];
    if (first.year() === last.year()) {
      if (first.month() === last.month()) return `${first.year()} 年 ${first.month() + 1} 月`;
      return `${first.year()} 年 ${first.month() + 1}–${last.month() + 1} 月`;
    }
    return `${first.year()}/${first.month() + 1}–${last.year()}/${last.month() + 1}`;
  }, [weekDays]);

  const openWeeklyReflection = () => {
    if (!data) {
      setIsReflectionLauncherVisible(true);
      return;
    }
    const configuredStartOfWeek = data.settings?.schedule?.startOfWeek ?? 1;
    const configuredDayStartHour = data.settings?.schedule?.dayStartHour;
    const logicalNow = resolveLogicalDate(undefined, configuredDayStartHour);
    const currentWeekRange = getWeekRange(logicalNow, configuredStartOfWeek);
    const viewedWeekRange = getWeekRange(currentDate, configuredStartOfWeek);
    const isFirstDayOfWeek = logicalNow.day() === configuredStartOfWeek;
    const isViewingCurrentWeek = viewedWeekRange.start.isSame(currentWeekRange.start, 'day');
    const isViewingFutureWeek = viewedWeekRange.start.isAfter(currentWeekRange.start, 'day');
    const targetDate = isViewingFutureWeek
      ? (isFirstDayOfWeek ? logicalNow.subtract(1, 'week') : logicalNow)
      : (isFirstDayOfWeek && isViewingCurrentWeek)
        ? logicalNow.subtract(1, 'week')
        : currentDate;
    setWeeklyReviewDate(targetDate);
    setIsReflectionLauncherVisible(true);
  };

  const calendarAIContextState = useMemo<CalendarAIContextState | null>(() => {
    if (!data) return null;
    const studyTasks = weekTasks.filter((task) => task.scene === 'study');
    const weekStartText = weekStart.format('YYYY-MM-DD');
    const weekEndText = weekEnd.format('YYYY-MM-DD');
    return {
      activeDate: currentDate.format('YYYY-MM-DD'),
      weekStart: weekStartText,
      weekEnd: weekEndText,
      contextSummary: buildCalendarAIContextSummary({
        weekStart: weekStartText,
        weekEnd: weekEndText,
        semesterName: currentSemester?.name,
        currentWeekNumber: inSemester ? weekNum : null,
        weeklyCourseCount: activeCourses.length,
        weeklyTaskCount: weekTasks.length,
        studyTaskCount: studyTasks.length,
        upcomingAcademicDeadlines: studyTasks
          .slice()
          .sort((a, b) => (a.planDate ?? a.startDate ?? '').localeCompare(b.planDate ?? b.startDate ?? ''))
          .slice(0, 3)
          .map((task) => `${task.title}（${task.planDate ?? task.startDate}）`),
        hasWeeklyReview: Boolean(data.weeklyReviews.some((review) => (
          !review.deletedAt
          && review.startDate === weekStartText
          && review.endDate === weekEndText
        ))),
      }),
    };
  }, [activeCourses.length, currentDate, currentSemester?.name, data, inSemester, weekEnd, weekNum, weekStart, weekTasks]);

  useEffect(() => {
    onAIContextStateChange?.(calendarAIContextState);
  }, [calendarAIContextState, onAIContextStateChange]);

  const openAIAssistant = () => {
    if (!onOpenAIAssistant || !data || !calendarAIContextState) return;
    onOpenAIAssistant(buildAIAssistantLaunchRequest('calendar', {
      initialIntent: 'coach',
      activeDate: logicalTodayStr,
      suggestedInput: '请结合本周课程、任务和周回顾，帮我分析安排、找风险并给后续建议：\n\n',
      contextSummary: calendarAIContextState.contextSummary,
      sourceState: { viewedDate: currentDate.format('YYYY-MM-DD') },
    }));
  };

  const handleQuickSchedule = (task: Task) => {
    if (quickSchedulingIdsRef.current.has(task.id)) return Promise.resolve();
    quickSchedulingIdsRef.current.add(task.id);
    setQuickSchedulingIds(new Set(quickSchedulingIdsRef.current));

    const run = quickScheduleQueueRef.current.then(async () => {
      try {
        const latestDb = await getDB();
        const latestWeekStartDay = (latestDb.settings?.schedule?.startOfWeek ?? 1) as 0 | 1;
        const latestTask = (() => {
          if (task.occurrenceMeta?.source === 'resolved-recurring-occurrence') {
            return resolveRecurringOccurrenceTask(
              latestDb,
              task.occurrenceMeta.taskId,
              task.occurrenceMeta.occurrenceDate,
              { startOfWeek: latestWeekStartDay },
            );
          }
          const directTask = latestDb.tasks.find((item) => item.id === task.id && !item.deletedAt);
          if (directTask) {
            return directTask;
          }
          const parsedOccurrence = parseCalendarRecurringOccurrenceId(task.id);
          if (parsedOccurrence) {
            return resolveRecurringOccurrenceTask(
              latestDb,
              parsedOccurrence.baseTaskId,
              parsedOccurrence.occurrenceDate,
              { startOfWeek: latestWeekStartDay },
            );
          }
          return undefined;
        })();
        if (!latestTask) {
          message.warning('该任务已被删除');
          return;
        }
        if (latestTask.startTime) return;
        const latestWeekDays = weekDaysRef.current;
        const weekDateSet = new Set(latestWeekDays.map((day) => day.format('YYYY-MM-DD')));
        const currentLogicalToday = resolveLogicalDate(undefined, latestDb.settings?.schedule?.dayStartHour);
        const currentLogicalTodayStr = currentLogicalToday.format('YYYY-MM-DD');
        const isViewingPastWeek = Boolean(latestWeekDays[6] && latestWeekDays[6].format('YYYY-MM-DD') < currentLogicalTodayStr);
        const plannedDateStr = latestTask.occurrenceMeta
          ? (latestTask.planDate || latestTask.startDate || latestTask.occurrenceMeta.effectiveDate || latestTask.occurrenceMeta.occurrenceDate)
          : (latestTask.startDate || latestTask.planDate);
        const canUsePlannedDate = Boolean(
          plannedDateStr
          && isValidCalendarDate(plannedDateStr)
          && weekDateSet.has(plannedDateStr)
          && (latestTask.occurrenceMeta || plannedDateStr >= currentLogicalTodayStr),
        );
        const targetDate = canUsePlannedDate && plannedDateStr
          ? dayjs(plannedDateStr)
          : (latestWeekDays.some((day) => day.isSame(currentLogicalToday, 'day')) || isViewingPastWeek
              ? currentLogicalToday
              : latestWeekDays[0]);
        const duration = clampNumber(Math.round(latestTask.estimatedTime || DEFAULT_CALENDAR_TASK_MINUTES), 15, 180);
        const startHour = latestDb.settings?.schedule.startHour ?? 8;
        const endHour = latestDb.settings?.schedule.endHour ?? 22;
        const dateStr = targetDate.format('YYYY-MM-DD');
        const prevDateStr = targetDate.subtract(1, 'day').format('YYYY-MM-DD');
        const targetWeekRange = getWeekRange(targetDate, latestWeekStartDay);
        const targetWeekStart = targetWeekRange.start;
        const targetWeekEnd = targetWeekRange.end;
        const targetWeekDays = Array.from({ length: 7 }, (_, index) => targetWeekStart.add(index, 'day'));
        const targetWeekStartStr = targetWeekStart.format('YYYY-MM-DD');
        const targetWeekEndStr = targetWeekEnd.format('YYYY-MM-DD');
        const isTargetLogicalToday = dateStr === currentLogicalTodayStr;

        const latestSemester = resolveSemesterForWeek(latestDb.semesters, targetWeekStartStr, latestWeekStartDay);
        const latestWeekNum = getSemesterWeek(targetWeekStart, latestSemester, latestWeekStartDay);
        const latestCourses = (latestDb.courses ?? []).filter((course) => (
          isCourseVisibleInSemester(course, latestSemester, latestDb.semesters)
        ));
        const activeSessions = resolveActiveCourseSessionsForWeek(
          latestCourses,
          targetWeekDays,
          latestWeekNum,
          latestDb.courseExceptions || [],
          latestSemester,
          latestDb.semesters,
          latestWeekStartDay,
        );
        if (prevDateStr < targetWeekStartStr) {
          const prevDayObj = targetDate.subtract(1, 'day');
          const prevSemester = resolveSemesterForWeek(latestDb.semesters, prevDateStr, latestWeekStartDay);
          const prevWeekNum = getSemesterWeek(prevDayObj, prevSemester, latestWeekStartDay);
          const prevCourses = (latestDb.courses ?? []).filter((course) => (
            isCourseVisibleInSemester(course, prevSemester, latestDb.semesters)
          ));
          const prevOvernightSessions = resolveActiveCourseSessionsForWeek(
            prevCourses,
            [prevDayObj],
            prevWeekNum,
            latestDb.courseExceptions || [],
            prevSemester,
            latestDb.semesters,
            latestWeekStartDay,
          ).filter((session) => isOvernightTimeRange(session.startTime, session.endTime));
          activeSessions.push(...prevOvernightSessions);
        }
        const latestWeekBaseTasks = latestDb.tasks.filter((entry) => {
          if (entry.deletedAt || entry.dateMode === 'recurring') return false;
          const taskDate = entry.startDate || entry.planDate;
          if (!taskDate) return false;
          if (taskDate >= targetWeekStartStr && taskDate <= targetWeekEndStr) return true;
          if (entry.dateMode === 'range' && entry.endDate) {
            return taskDate <= targetWeekEndStr && entry.endDate >= targetWeekStartStr;
          }
          return false;
        });
        const latestWeekRecurring = resolveTasksForDateRange(latestDb, {
          startDate: targetWeekStartStr,
          endDate: targetWeekEndStr,
          startOfWeek: latestWeekStartDay,
        });
        const prevDayTasks = prevDateStr < targetWeekStartStr
          ? [
              ...latestDb.tasks.filter((entry) => !entry.deletedAt && entry.dateMode !== 'recurring'),
              ...resolveTasksForDateRange(latestDb, { startDate: prevDateStr, endDate: prevDateStr, startOfWeek: latestWeekStartDay }),
            ]
          : [];
        const combinedTasks = Array.from(
          new Map([...prevDayTasks, ...latestWeekBaseTasks, ...latestWeekRecurring].filter((item) => !item.deletedAt).map((item) => [item.id, item])).values(),
        );
        const minStartMinutes = resolveQuickSlotMinStartMinutes({
          dateStr,
          logicalTodayStr: currentLogicalTodayStr,
          now: dayjs(),
          startHour,
        });

        const slot = findFirstAvailableSlot({
          dateStr,
          durationMinutes: duration,
          startHour,
          endHour,
          courseSessions: activeSessions,
          tasks: combinedTasks,
          minStartMinutes,
        });

        if (!slot) {
          message.warning(
            isTargetLogicalToday
              ? '今日剩余时段已排满，请手动换一天或调整时间'
              : '该日已排满，请手动换一天或调整时间',
          );
          return;
        }

        const updatedTask = buildCalendarTaskScheduleUpdate(latestTask, {
          date: slot.date,
          startTime: slot.start,
          endTime: slot.end,
        });
        const result = await saveTask(updatedTask);
        if (result?.changed === false) {
          await fetchData();
          message.warning('该日程已不存在或已被跳过');
          return;
        }
        fetchSeqRef.current += 1;
        setData((prev) => {
          if (!prev) return prev;
          if (latestTask.occurrenceMeta) {
            const occMeta = latestTask.occurrenceMeta;
            const nowIso = updatedTask.updatedAt;
            const nextOccurrences = [...(prev.taskOccurrences ?? [])];
            const idx = nextOccurrences.findIndex((item) => item.id === latestTask.id);
            const { effectiveDate: _oldEff, ...restExisting } = idx >= 0
              ? nextOccurrences[idx]
              : {
                  id: latestTask.id,
                  taskId: occMeta.taskId,
                  occurrenceDate: occMeta.occurrenceDate,
                  createdAt: nowIso,
                  updatedAt: nowIso,
                };
            const nextOcc = {
              ...restExisting,
              ...(slot.date !== occMeta.occurrenceDate ? { effectiveDate: slot.date } : {}),
              startTimeOverride: slot.start,
              endTimeOverride: slot.end,
              updatedAt: nowIso,
            };
            if (idx >= 0) nextOccurrences[idx] = nextOcc;
            else nextOccurrences.push(nextOcc);
            return { ...prev, tasks: result.tasks, taskOccurrences: nextOccurrences };
          }
          return { ...prev, tasks: result.tasks };
        });
        if (!weekDateSet.has(slot.date)) {
          hasUserNavigatedRef.current = true;
          const slotDay = dayjs(slot.date);
          setCurrentDate(slotDay);
          setMiniMonth(slotDay.startOf('month'));
        }
        showToast(`已排入 ${slot.date.slice(5).replace('-', '/')} ${formatCalendarTime(slot.start, timeFormat)}–${formatCalendarTime(slot.end, timeFormat)}`);
        openInspector({ type: 'task', id: latestTask.id });
      } catch (error) {
        console.error(error);
        message.error(toAppUserFriendlyError(error, '排期失败，请稍后重试'));
      } finally {
        quickSchedulingIdsRef.current.delete(task.id);
        setQuickSchedulingIds(new Set(quickSchedulingIdsRef.current));
      }
    });
    quickScheduleQueueRef.current = run.catch(() => undefined);
    return run;
  };

  if (loadError && !data) {
    return (
      <div
        className="cal-shell calendar-paper-scene"
        id="page-calendar"
        role="alert"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          height: '100%',
        }}
      >
        <p>{loadError}</p>
        <DSButton mode="primary" intent="themed" size="md" onClick={() => void fetchData()}>
          重试加载
        </DSButton>
      </div>
    );
  }

  if (loading || !data) {
    return <PageLoadingState size={48} />;
  }

  const weekStartStr = weekStart.format('YYYY-MM-DD');
  const weekEndStr = weekEnd.format('YYYY-MM-DD');
  const currentWeekStart = getWeekRange(logicalToday, weekStartDay).start;
  const isCurrentWeek = weekStart.isSame(currentWeekStart, 'day');
  const defaultNewEventDate = weekDays.some((day) => day.isSame(logicalToday, 'day'))
    ? logicalToday.format('YYYY-MM-DD')
    : weekStartStr;
  const weekBadgeText = currentSemester ? (inSemester ? `第 ${weekNum} 周` : '学期外') : '未设置学期';
  const weekBadgeTip = currentSemester
    ? `${currentSemester.name}（共 ${semesterWeeks} 周）· ${weekDays[0].format('M月D日')} - ${weekDays[6].format('M月D日')}`
    : `未设置学期（点击配置）· ${weekDays[0].format('M月D日')} - ${weekDays[6].format('M月D日')}`;

  return (
    <div ref={shellRef} className="cal-shell calendar-paper-scene" id="page-calendar" data-testid="calendar-paper-scene">
      <header
        className="wb-topbar cal-topbar"
        role="toolbar"
        aria-label="日历工具栏"
        data-testid="calendar-paper-toolbar"
      >
        <div className="cal-topbar__left">
          <DSGhostButton
            size="md"
            iconOnly
            className="sidebar-toggle"
            id="cal-toggle-left-btn"
            data-side="left"
            aria-expanded={leftOpen}
            aria-label="切换侧边日期与待排栏"
            title="切换侧边日期与待排栏"
            icon={<FigmaIcon name={getSidebarToggleIconName(leftOpen)} size={16} className="i" />}
            onClick={() => {
              const next = !leftOpen;
              if (next && isNarrowStage) {
                closeRightInspector();
              }
              setLeftRailOpen(next);
            }}
          />

          <div className="cal-title-block">
            <img className="cal-hero-glyph" src={calendarHero} alt="" aria-hidden="true" />
            <h1 className="cal-month" id="cal-month-title">{monthTitle}</h1>
            <button
              type="button"
              className="cal-week-badge"
              id="cal-week-badge"
              aria-label={`${weekBadgeText}，${currentSemester?.name || '点击配置学期'}，点击修改学期设置`}
              onClick={() => setIsSemesterConfigModalVisible(true)}
            >
              <DSCalendarWeek
                size={16}
                label={<span id="cal-week-label">{weekBadgeText}</span>}
              />
              <span className="cal-week-badge__tip" id="cal-week-tip">
                {weekBadgeTip}
              </span>
            </button>
          </div>

          <div className="cal-week-nav" role="group" aria-label="切换周次">
            <button type="button" className="cal-nav-btn" id="cal-prev-week-btn" aria-label="上一周" title="上一周" data-testid="calendar-prev-week-button" onClick={goPrevWeek}>
              <FigmaIcon name="chevron-left" size={15} className="i" />
            </button>
            <button type="button" className={`cal-nav-btn cal-nav-btn--today${isCurrentWeek ? ' is-current' : ''}`} id="cal-today-btn" aria-label="回到本周" title="回到本周" data-testid="calendar-today-button" onClick={goToday}>本周</button>
            <button type="button" className="cal-nav-btn" id="cal-next-week-btn" aria-label="下一周" title="下一周" data-testid="calendar-next-week-button" onClick={goNextWeek}>
              <FigmaIcon name="chevron-right" size={15} className="i" />
            </button>
          </div>
        </div>

        <div className="cal-topbar__actions">
          <button
            type="button"
            className={`cal-tool-btn${rightOpen && selection.type === 'summary' ? ' is-active' : ''}`}
            id="cal-overview-btn"
            aria-label="本周概览"
            title="本周概览"
            onClick={() => {
              if (rightOpen && selection.type === 'summary') {
                closeRightInspector();
                return;
              }
              openInspector({ type: 'summary' });
            }}
          >
            <FigmaIcon name="bar-chart" size={14} className="i" />
            <span>本周概览</span>
          </button>
          <button type="button" className="cal-tool-btn" id="cal-course-manage-btn" aria-label="课程表管理" title="课程表管理" onClick={() => setIsCourseListModalVisible(true)}>
            <FigmaIcon name="book" size={14} className="i" />
            <span>课程表</span>
          </button>
          <button type="button" className="cal-tool-btn" id="cal-semester-btn" aria-label="学期设置" title="学期设置" onClick={() => setIsSemesterConfigModalVisible(true)}>
            <FigmaIcon name="calendar" size={14} className="i" />
            <span>学期</span>
          </button>
          <DSButton
            mode="primary"
            intent="themed"
            size="md"
            className="cal-new-btn"
            id="cal-new-event-btn"
            icon={<FigmaIcon name="plus" size={13} className="i" />}
            onClick={() => {
              setEditingTask(null);
              setTaskEditInitialDate(defaultNewEventDate);
              setTaskEditInitialStartTime(undefined);
              setTaskEditInitialEndTime(undefined);
              setIsTaskEditModalVisible(true);
            }}
          >
            新建日程
          </DSButton>
        </div>
      </header>

      <div className="cal-workbench" data-testid="calendar-paper-workbench">
        <div
          className="cal-rail-backdrop"
          id="cal-rail-backdrop"
          hidden={!(isNarrowStage && leftOpen)}
          onClick={closeLeftNarrow}
        />
        <CalendarLeftRail
          open={leftOpen}
          month={miniMonth}
          startOfWeek={weekStartDay}
          dayStartHour={dayStartHour}
          logicalToday={logicalToday}
          weekNum={weekNum}
          weekDays={weekDays}
          courses={activeCourses}
          allCourses={data.courses}
          weekTasks={weekTasks}
          backlogTasks={backlogTasks}
          allTasks={data.tasks}
          taskOccurrences={data.taskOccurrences || []}
          currentSemester={currentSemester}
          semesters={data.semesters}
          courseExceptions={data.courseExceptions || []}
          layers={layers}
          quickSchedulingTaskId={selection.type === 'task' ? selection.id : null}
          quickSchedulingIds={quickSchedulingIds}
          onMonthChange={(nextMonth) => {
            hasUserNavigatedRef.current = true;
            setMiniMonth(nextMonth);
          }}
          onSelectDate={handleSelectDate}
          onToggleLayer={handleLayerToggle}
          onResetLayers={() => setLayers(DEFAULT_LAYERS)}
          onBacklogClick={(task) => {
            openInspector({ type: 'task', id: task.id });
          }}
          onQuickSchedule={(task) => void handleQuickSchedule(task)}
          onCreateBacklogTask={() => {
            setEditingTask(null);
            setTaskEditInitialDate(undefined);
            setTaskEditInitialStartTime(undefined);
            setTaskEditInitialEndTime(undefined);
            setIsTaskEditModalVisible(true);
          }}
        />

        <div className="cal-canvas" id="cal-canvas" data-testid="calendar-paper-week-board">
          <div
            ref={gridScrollRef}
            className="cal-grid-scroll scroll-hint-y"
            id="cal-grid-scroll"
            data-can-scroll-left={gridScrollCue.left ? 'true' : 'false'}
            data-can-scroll-right={gridScrollCue.right ? 'true' : 'false'}
            onScroll={syncGridScrollCue}
          >
            <WeekView
              date={currentDate}
              data={data}
              startHour={data.settings?.schedule.startHour}
              endHour={data.settings?.schedule.endHour}
              startOfWeek={data.settings?.schedule.startOfWeek}
              dayStartHour={dayStartHour}
              logicalToday={logicalToday}
              now={now}
              hiddenLayers={(Object.keys(layers) as CalendarLayerKey[]).filter((key) => !layers[key])}
              showTasks
              onTaskCheck={handleTaskCheck}
              onTaskClick={(task) => {
                openInspector({ type: 'task', id: task.id });
              }}
              onTaskEdit={(task) => {
                setEditingTask(task);
                setTaskEditInitialDate(undefined);
                setTaskEditInitialStartTime(undefined);
                setTaskEditInitialEndTime(undefined);
                setIsTaskEditModalVisible(true);
              }}
              onCourseClick={(nextCourse, schedule, sessionDate) => {
                openInspector({ type: 'course', id: nextCourse.id, scheduleId: schedule.id, sessionDate });
              }}
              onTaskDrop={handleTaskDrop}
              onTaskMove={handleTaskMove}
              onStartFocus={handleStartFocus}
              onTaskResize={handleTaskResize}
              onCreateRange={handleCreateRange}
              onCreateAllDay={handleCreateAllDay}
              onQuickCreate={handleQuickCreate}
              selected={selection.type === 'task' || selection.type === 'course'
                ? {
                    type: selection.type,
                    id: selection.id ?? '',
                    scheduleId: selection.scheduleId,
                    sessionDate: selection.sessionDate,
                  }
                : null}
            />
          </div>
          <div className={`cal-scrim${rightOpen ? ' is-on' : ''}`} id="cal-scrim" aria-hidden="true" onClick={closeRightInspector} />
          <CalendarInspector
            open={rightOpen}
            weekDays={weekDays}
            weekNum={weekNum}
            startHour={data.settings?.schedule.startHour ?? 8}
            endHour={data.settings?.schedule.endHour ?? 22}
            currentSemester={currentSemester}
            semesters={data.semesters}
            allCourses={data.courses}
            startOfWeek={weekStartDay}
            dayStartHour={dayStartHour}
            logicalToday={logicalToday}
            now={now}
            timeFormat={timeFormat}
            courses={activeCourses}
            weekTasks={weekTasks}
            allTasks={data.tasks}
            taskOccurrences={data.taskOccurrences || []}
            courseExceptions={data.courseExceptions || []}
            layers={layers}
            selected={selection}
            onClose={closeRightInspector}
            onSelect={setSelection}
            onCourseEdit={(nextCourse) => {
              setEditingCourse(nextCourse);
              setIsCourseEditModalVisible(true);
            }}
            onCourseDetail={(nextCourse) => {
              const resolvedAnchor = resolveCourseSessionAnchorForWeek({
                course: nextCourse,
                scheduleId: selection.scheduleId,
                sessionDate: selection.sessionDate,
                weekDays,
                weekNum,
                courseExceptions: data.courseExceptions || [],
                semester: currentSemester,
                semesters: data.semesters,
                startOfWeek: weekStartDay,
              });
              const targetSchedule = resolvedAnchor.schedule ?? null;
              const anchorDate = resolvedAnchor.sessionDate
                ? resolvedAnchor.sessionDate.format('YYYY-MM-DD')
                : weekStartStr;
              const resolved = resolveCourseExceptionsForDate(
                data.courseExceptions || [],
                nextCourse.id,
                anchorDate,
                targetSchedule?.startTime,
              );
              const displayDate = resolved.modify?.newDate && isValidCalendarDate(resolved.modify.newDate)
                ? resolved.modify.newDate
                : anchorDate;
              setDetailCourse(nextCourse);
              setDetailSchedule(targetSchedule);
              setDetailDate(displayDate);
              setDetailOriginalDate(anchorDate);
              setIsCourseDetailModalVisible(true);
            }}
            onCourseUpdate={(nextCourse) => void handleCourseUpdate(nextCourse)}
            onCoursePatch={handleCoursePatch}
            courseUpdating={selection.type === 'course' && Boolean(selection.id && updatingCourseIds.has(selection.id))}
            courseSkipPendingKeys={togglingSkipKeys}
            quickSchedulingIds={quickSchedulingIds}
            onToggleCourseSkip={(nextCourse, date, skipped, exception, originalStartTime) => {
              void handleToggleCourseSkip(nextCourse, date, skipped, exception, originalStartTime);
            }}
            onStartFocusCourse={handleStartFocusCourse}
            onTaskEdit={(nextTask) => {
              setEditingTask(nextTask);
              setTaskEditInitialDate(undefined);
              setTaskEditInitialStartTime(undefined);
              setTaskEditInitialEndTime(undefined);
              setIsTaskEditModalVisible(true);
            }}
            onTaskOpen={(nextTask) => setViewingTask(nextTask)}
            onTaskCheck={(taskId, checked) => void handleTaskCheck(taskId, checked)}
            onTaskRename={(nextTask, title) => void handleTaskRename(nextTask, title)}
            onTaskSceneChange={(nextTask, scene) => void handleTaskSceneChange(nextTask, scene)}
            onTaskDateTimeUpdate={handleTaskDateTimeUpdate}
            onTaskDelete={(nextTask) => void handleTaskDelete(nextTask)}
            onTaskUnslot={(nextTask) => void handleTaskUnslot(nextTask)}
            onOpenTaskInManager={onOpenTaskInManager}
            onStartFocus={handleStartFocus}
            onQuickSchedule={(nextTask) => void handleQuickSchedule(nextTask)}
            onOpenWeeklyReview={openWeeklyReflection}
            onOpenAIAssistant={onOpenAIAssistant ? openAIAssistant : undefined}
          />
        </div>
      </div>

      <Suspense fallback={null}>
        {isTaskEditModalVisible ? (
          <TaskEditModal
            visible={isTaskEditModalVisible}
            task={editingTask}
            onCancel={() => {
              setIsTaskEditModalVisible(false);
              setEditingTask(null);
              setTaskEditInitialDate(undefined);
              setTaskEditInitialStartTime(undefined);
              setTaskEditInitialEndTime(undefined);
            }}
            onSuccess={() => {
              setIsTaskEditModalVisible(false);
              setEditingTask(null);
              setTaskEditInitialDate(undefined);
              setTaskEditInitialStartTime(undefined);
              setTaskEditInitialEndTime(undefined);
              fetchData();
            }}
            initialDate={taskEditInitialDate || currentDate.format('YYYY-MM-DD')}
            initialStartTime={taskEditInitialStartTime}
            initialEndTime={taskEditInitialEndTime}
            dayStartHour={dayStartHour}
          />
        ) : null}

        {viewingTask ? (
          isProjectTask(viewingTask) ? (
            <ProgressTaskInfoModal
              open={!!viewingTask}
              task={viewingTask}
              todayDate={logicalTodayStr}
              dayStartHour={dayStartHour}
              onClose={() => setViewingTask(null)}
              onEdit={(task) => {
                setViewingTask(null);
                setEditingTask(task);
                setIsTaskEditModalVisible(true);
              }}
              onChanged={fetchData}
            />
          ) : (
            <TaskInfoModal
              open={!!viewingTask}
              task={viewingTask}
              todayDate={logicalTodayStr}
              dayStartHour={dayStartHour}
              onClose={() => setViewingTask(null)}
              onEdit={(task) => {
                setViewingTask(null);
                setEditingTask(task);
                setIsTaskEditModalVisible(true);
              }}
              onChanged={fetchData}
            />
          )
        ) : null}

        {isCourseEditModalVisible ? (
          <CourseEditModal
            visible={isCourseEditModalVisible}
            course={editingCourse}
            courseExceptions={data.courseExceptions || []}
            semesters={data.semesters}
            defaultSemester={currentSemester}
            onExceptionChanged={fetchData}
            timeFormat={timeFormat}
            onCancel={() => {
              setIsCourseEditModalVisible(false);
              setEditingCourse(null);
            }}
            onSuccess={() => {
              setIsCourseEditModalVisible(false);
              setEditingCourse(null);
              fetchData();
            }}
          />
        ) : null}

        {isCourseDetailModalVisible ? (() => {
          const liveDetailCourse = detailCourse
            ? (data.courses.find((item) => item.id === detailCourse.id && !item.deletedAt) ?? detailCourse)
            : null;
          const liveDetailSchedule = liveDetailCourse && detailSchedule
            ? (liveDetailCourse.schedule.find((slot) => slot.id === detailSchedule.id) ?? detailSchedule)
            : detailSchedule;
          return (
          <CourseDetailModal
            visible={isCourseDetailModalVisible}
            onCancel={() => {
              setIsCourseDetailModalVisible(false);
              setDetailCourse(null);
              setDetailSchedule(null);
              setDetailDate(null);
              setDetailOriginalDate(null);
            }}
            course={liveDetailCourse}
            schedule={liveDetailSchedule}
            date={detailDate}
            originalDate={detailOriginalDate}
            exceptions={data.courseExceptions || []}
            tasks={data.tasks}
            taskOccurrences={data.taskOccurrences || []}
            startOfWeek={weekStartDay}
            dayStartHour={dayStartHour}
            timeFormat={timeFormat}
            onEditCourse={(course) => {
              setIsCourseDetailModalVisible(false);
              setDetailCourse(null);
              setDetailSchedule(null);
              setDetailDate(null);
              setDetailOriginalDate(null);
              setEditingCourse(course);
              setIsCourseEditModalVisible(true);
            }}
            onAddTask={(date, startTime, endTime) => {
              setIsCourseDetailModalVisible(false);
              setTaskEditInitialDate(date);
              setTaskEditInitialStartTime(startTime);
              setTaskEditInitialEndTime(endTime);
              setEditingTask(null);
              setIsTaskEditModalVisible(true);
            }}
            onRefresh={fetchData}
          />
          );
        })() : null}

        {isSemesterConfigModalVisible ? (
          <SemesterConfigModal
            visible={isSemesterConfigModalVisible}
            currentSemester={globalCurrentSemester}
            viewedSemester={currentSemester}
            semesters={data.semesters}
            startOfWeek={weekStartDay}
            dayStartHour={dayStartHour}
            onCancel={() => setIsSemesterConfigModalVisible(false)}
            onSemestersChanged={fetchData}
            onSuccess={() => {
              setIsSemesterConfigModalVisible(false);
              fetchData();
            }}
          />
        ) : null}

        {isWeeklyReviewModalVisible ? (
          <WeeklyReviewModal
            visible={isWeeklyReviewModalVisible}
            onCancel={() => setIsWeeklyReviewModalVisible(false)}
            startDate={weeklyReviewRange.start}
            endDate={weeklyReviewRange.end}
            dayStartHour={dayStartHour}
            startOfWeek={weekStartDay}
            onOpenAIAssistant={onOpenAIAssistant}
          />
        ) : null}

        {isReflectionLauncherVisible ? (
          <WeeklyReflectionLauncherModal
            visible={isReflectionLauncherVisible}
            onClose={() => setIsReflectionLauncherVisible(false)}
            viewedWeekStart={weeklyReviewRange.start.format('YYYY-MM-DD')}
            viewedWeekEnd={weeklyReviewRange.end.format('YYYY-MM-DD')}
            viewedDate={currentDate.format('YYYY-MM-DD')}
            dayStartHour={dayStartHour}
            onOpenAIAssistant={onOpenAIAssistant}
            onOpenHandwrittenReview={() => setIsWeeklyReviewModalVisible(true)}
          />
        ) : null}
      </Suspense>

      <PaperModal
        className="calendar-paper-modal calendar-paper-course-list"
        title="课程列表"
        open={isCourseListModalVisible}
        subtitle={`当前共 ${activeCourses.length} 门课程`}
        onClose={() => setIsCourseListModalVisible(false)}
        kind="detail"
        size="standard"
        footer={[
          <DSButton key="close" mode="secondary" size="md" onClick={() => setIsCourseListModalVisible(false)}>
            关闭
          </DSButton>,
        ]}
        width={600}
        fixedFooter
        closeLabel="关闭课程列表"
        dataTestId="course-list-paper-modal"
      >
        <div className="paper-form-stack">
          <div className="cal-course-list-head">
            <DSButton
              mode="primary"
              intent="themed"
              size="sm"
              icon={<FigmaIcon name="plus" size={13} />}
              data-testid="course-list-add-button"
              onClick={() => {
                setEditingCourse(null);
                setIsCourseEditModalVisible(true);
                setIsCourseListModalVisible(false);
              }}
            >
              添加新课程
            </DSButton>
          </div>
          <section className="paper-section-card">
            {activeCourses.length === 0 ? (
              <p className="cal-course-list-empty">暂无课程，快去添加吧</p>
            ) : (
              <ul className="cal-course-list">
                {activeCourses.map((item) => (
                  <li key={item.id} className="cal-course-list__row" data-testid={`course-list-row-${item.id}`}>
                    <span
                      className="cal-course-list__swatch"
                      style={{ background: item.color }}
                      aria-hidden="true"
                    />
                    <span className="cal-course-list__meta">
                      <span className="cal-course-list__name">{item.name}</span>
                      <span className="cal-course-list__desc">
                        {item.teacher || '无老师'} · {item.schedule.length} 个时间段
                      </span>
                    </span>
                    <DSGhostButton
                      size="sm"
                      icon={<FigmaIcon name="edit" size={13} />}
                      aria-label={`编辑课程 ${item.name}`}
                      data-testid={`course-list-edit-${item.id}`}
                      onClick={() => {
                        setEditingCourse(item);
                        setIsCourseEditModalVisible(true);
                        setIsCourseListModalVisible(false);
                      }}
                    >
                      编辑
                    </DSGhostButton>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {activeCourseExceptions.length > 0 ? (
            <section className="paper-section-card" data-testid="course-list-exceptions-section">
              <div className="course-edit-exceptions-head">
                <span className="course-edit-exceptions-title">调休与调课记录</span>
                <span className="course-edit-exceptions-count">{activeCourseExceptions.length} 条</span>
              </div>
              <ul className="course-edit-exception-list">
                {activeCourseExceptions.map(({ exception: ex, course: ownerCourse }) => {
                  const originDateText = ex.originalDate.slice(5).replace('-', '/');
                  const trimmedOriginalStart = typeof ex.originalStartTime === 'string'
                    ? ex.originalStartTime.trim()
                    : '';
                  const originTimeText = trimmedOriginalStart
                    ? ` ${formatCalendarTime(trimmedOriginalStart, timeFormat)}`
                    : ' 整日该课程';
                  const detailText = ex.type === 'modify'
                    ? `改至 ${(ex.newDate || ex.originalDate).slice(5).replace('-', '/')}${
                        ex.newStartTime && ex.newEndTime
                          ? ` ${formatCalendarTime(ex.newStartTime, timeFormat)}–${formatCalendarTime(ex.newEndTime, timeFormat)}`
                          : ''
                      }${ex.newLocation ? ` · ${ex.newLocation}` : ''}`
                    : (ex.reason && ex.reason !== '本周调休' ? ex.reason : '暂停行课');
                  const restoring = restoringExceptionIds.has(ex.id);
                  return (
                    <li
                      key={ex.id}
                      className="course-edit-exception-row"
                      data-testid={`course-list-exception-row-${ex.id}`}
                    >
                      <span
                        className="cal-course-list__swatch"
                        style={{ background: ownerCourse.color }}
                        aria-hidden="true"
                      />
                      <div className="course-edit-exception-main">
                        <div className="course-edit-exception-top">
                          <span className="course-edit-exception-course">{ownerCourse.name}</span>
                          <DSTag color={ex.type === 'cancel' ? 'yellow' : 'blue'} size="sm">
                            {ex.type === 'cancel' ? '已调休' : '已调课'}
                          </DSTag>
                          <span className="course-edit-exception-date">
                            {originDateText}{originTimeText}
                          </span>
                        </div>
                        <span className="course-edit-exception-detail">{detailText}</span>
                      </div>
                      <DSButton
                        size="sm"
                        mode="outlined"
                        icon={<FigmaIcon name="undo" size={12} />}
                        loading={restoring}
                        disabled={restoring}
                        data-testid={`course-list-restore-exception-${ex.id}`}
                        onClick={() => void handleRestoreCourseException(ex.id)}
                      >
                        恢复行课
                      </DSButton>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>
      </PaperModal>

      <div className="cal-toast" id="cal-toast" role="status" aria-live="polite" />
    </div>
  );
};

export default CalendarPage;
