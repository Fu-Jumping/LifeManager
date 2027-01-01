import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import type { Course, CourseSchedule, DBData, Task } from '../../../../types';
import { resolveTasksForDateRange } from '../../../../services/recurringTasks';
import { resolveLogicalDate } from '../../../../utils/logicalDate';
import { isImeComposingEvent } from '../../../../utils/interactionGuards';
import {
  classifyCrossDayClockRange,
  computeTimeRangeDurationMinutes,
  computeWrappedEndTime,
  DEFAULT_CALENDAR_TASK_MINUTES,
  formatCalendarHourTick,
  formatCalendarTime,
  formatEdgeMinutes,
  formatMinutesToHHMM,
  getSemesterWeek,
  getWeekRange,
  isOvernightTimeRange,
  resolveActiveCourseSessionsForWeek,
  resolveEffectiveTimeRange,
  taskMatchesDate,
} from '../../utils';
import { resolveSemesterForWeek } from '../../../../shared/courseVisibility';
import { type CalendarLayerKey, layerOfTask, sceneColor } from '../calendarLayers';
import {
  clearActiveTaskDragPayload,
  getActiveTaskDragPayload,
  setActiveTaskDragPayload,
} from '../../utils/taskDragState';
import { DSGhostButton, FigmaIcon } from '../../../../components/design-system';
import { PaperPopover } from '../../../../components/paper';

dayjs.extend(isoWeek);

const HOUR_HEIGHT = 52;
const MIN_BLOCK_HEIGHT_PX = 20;
const MIN_VISUAL_DURATION_MIN = Math.ceil((MIN_BLOCK_HEIGHT_PX / HOUR_HEIGHT) * 60);
const MIN_CLUSTER_BLOCK_WIDTH_PX = 64;
const SNAP_MINUTES = 15;
const END_OF_DAY_MINUTES = (24 * 60) - 1;
const PROTOTYPE_START_HOUR = 8;
const PROTOTYPE_END_HOUR = 22;
const TASK_DRAG_MIME = 'application/x-lifemanager-task';

type CalendarSelection = {
  type: 'course' | 'task';
  id: string;
  scheduleId?: string;
  sessionDate?: string;
};

type QuickComposer = {
  kind: 'timed' | 'allday';
  date: string;
  startMin?: number;
  endMin?: number;
};

interface WeekViewProps {
  date: dayjs.Dayjs;
  data: DBData;
  onTaskCheck: (taskId: string, checked: boolean) => void;
  onTaskClick: (task: Task) => void;
  onTaskEdit?: (task: Task) => void;
  onCourseClick: (course: Course, schedule: CourseSchedule, date: string) => void;
  onTaskDrop: (taskId: string, date: string, time?: string) => void;
  onTaskMove?: (taskId: string, date: string, startTime: string, endTime: string) => void;
  onStartFocus?: (task: Task) => void;
  onTaskResize?: (taskId: string, newStartTime: string, newEndTime: string) => void;
  startHour?: number;
  endHour?: number;
  startOfWeek?: 0 | 1;
  dayStartHour?: number;
  logicalToday?: dayjs.Dayjs;
  now?: dayjs.Dayjs;
  hiddenLayers?: CalendarLayerKey[];
  showTasks?: boolean;
  onCreateRange?: (date: string, startTime: string, endTime: string) => void;
  onCreateAllDay?: (date: string) => void;
  onQuickCreate?: (input: {
    title: string;
    date: string;
    startTime?: string;
    endTime?: string;
  }) => void | Promise<void>;
  selected?: CalendarSelection | null;
}

type BlockItem = {
  kind: 'course' | 'task';
  id: string;
  title: string;
  color: string;
  startMin: number;
  endMin: number;
  sub: string;
  weekTag: string;
  task?: Task;
  course?: Course;
  schedule?: CourseSchedule;
  date: string;
  col: number;
  colCount: number;
  isOvernight?: boolean;
  overnightSegment?: 'start' | 'end';
  displayTimeText?: string;
  compactTimeText?: string;
  overnightLabel?: string;
  sessionDate?: string;
};

const formatMinutes = formatMinutesToHHMM;

const snapMinutes = (value: number): number => Math.round(value / SNAP_MINUTES) * SNAP_MINUTES;
const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const layoutItems = (items: BlockItem[]): BlockItem[] => {
  const sorted = items.slice().sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const clusters: Array<{ end: number; items: BlockItem[] }> = [];
  let cluster: { end: number; items: BlockItem[] } | null = null;

  sorted.forEach((item) => {
    const effectiveEnd = Math.max(item.endMin, item.startMin + MIN_VISUAL_DURATION_MIN);
    if (!cluster || item.startMin >= cluster.end) {
      cluster = { end: effectiveEnd, items: [] };
      clusters.push(cluster);
    }
    cluster.items.push(item);
    cluster.end = Math.max(cluster.end, effectiveEnd);
  });

  clusters.forEach((group) => {
    const columnEnds: number[] = [];
    group.items.forEach((item) => {
      const effectiveEnd = Math.max(item.endMin, item.startMin + MIN_VISUAL_DURATION_MIN);
      let column = columnEnds.findIndex((end) => end <= item.startMin);
      if (column === -1) {
        columnEnds.push(effectiveEnd);
        column = columnEnds.length - 1;
      } else {
        columnEnds[column] = effectiveEnd;
      }
      item.col = column;
    });
    group.items.forEach((item) => {
      item.colCount = columnEnds.length;
    });
  });

  return sorted;
};

const WeekView: React.FC<WeekViewProps> = ({
  date,
  data,
  onTaskCheck,
  onTaskClick,
  onTaskEdit,
  onCourseClick,
  onTaskDrop,
  onTaskMove,
  onTaskResize,
  startHour = PROTOTYPE_START_HOUR,
  endHour = PROTOTYPE_END_HOUR,
  startOfWeek: weekStartDay = 1,
  dayStartHour,
  logicalToday: logicalTodayProp,
  now: nowProp,
  hiddenLayers = [],
  showTasks = true,
  onCreateRange,
  onCreateAllDay,
  onQuickCreate,
  selected = null,
}) => {
  const [expandedDays, setExpandedDays] = useState<Set<string>>(() => new Set());
  const [internalNow, setInternalNow] = useState(() => dayjs());
  const [draftGhost, setDraftGhost] = useState<{ date: string; start: number; end: number } | null>(null);
  const [dropGhost, setDropGhost] = useState<{
    date: string;
    start: number;
    end: number;
    endLabel?: string;
    crossesLogicalDayBoundary?: boolean;
    isOvernight?: boolean;
    title: string;
  } | null>(null);
  const [composer, setComposer] = useState<QuickComposer | null>(null);
  const [composerTitle, setComposerTitle] = useState('');
  const [isWeekEntering, setIsWeekEntering] = useState(false);
  const [resizingPreview, setResizingPreview] = useState<{ taskId: string; startMin: number; endMin: number } | null>(null);
  const [expandBeforeHours, setExpandBeforeHours] = useState(false);
  const [expandAfterHours, setExpandAfterHours] = useState(false);
  const [openOverlapClusterKey, setOpenOverlapClusterKey] = useState<string | null>(null);
  const openOverlapClusterKeyRef = useRef<string | null>(null);
  const setActiveOverlapClusterKey = useCallback((nextKey: string | null) => {
    openOverlapClusterKeyRef.current = nextKey;
    setOpenOverlapClusterKey(nextKey);
  }, []);
  const composerClosingRef = useRef(false);
  const composerSessionRef = useRef(0);
  const mountedRef = useRef(true);
  const isResizingRef = useRef(false);
  const suppressNextClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const draftCleanupRef = useRef<(() => void) | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const daysOverlayRef = useRef<HTMLDivElement | null>(null);
  const stickyRef = useRef<HTMLDivElement | null>(null);
  const stickySentinelRef = useRef<HTMLDivElement | null>(null);
  const [dayLaneWidth, setDayLaneWidth] = useState(0);
  const [isStickyStuck, setIsStickyStuck] = useState(false);
  const hasAutoScrolledRef = useRef(false);

  useEffect(() => {
    const overlay = daysOverlayRef.current;
    if (!overlay) {
      return undefined;
    }
    const measure = () => {
      const nextWidth = overlay.getBoundingClientRect().width / 7;
      setDayLaneWidth(nextWidth > 0 ? nextWidth : 0);
    };
    measure();
    if (typeof ResizeObserver !== 'function') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(overlay);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const sentinel = stickySentinelRef.current;
    if (!sentinel || typeof IntersectionObserver !== 'function') {
      setIsStickyStuck(false);
      return undefined;
    }
    const scrollContainer = stickyRef.current?.closest('.cal-grid-scroll') ?? null;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setIsStickyStuck(!entry.isIntersecting);
      },
      { root: scrollContainer, threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (hasAutoScrolledRef.current || startHour >= 7) return;
    const scrollContainer = gridRef.current?.closest('.cal-grid-scroll') as HTMLElement | null;
    if (!scrollContainer) return;
    hasAutoScrolledRef.current = true;
    scrollContainer.scrollTop = Math.round((7.5 - startHour) * HOUR_HEIGHT);
  }, [startHour]);

  useEffect(() => {
    const clearDragVisuals = () => {
      clearActiveTaskDragPayload();
      setDropGhost(null);
      document.body.classList.remove('is-cal-dragging');
      gridRef.current?.querySelectorAll('.is-drop-target').forEach((el) => {
        el.classList.remove('is-drop-target');
      });
      gridRef.current?.querySelectorAll('.is-dragging-ev').forEach((el) => {
        el.classList.remove('is-dragging-ev');
      });
    };
    window.addEventListener('dragend', clearDragVisuals);
    window.addEventListener('drop', clearDragVisuals);
    return () => {
      window.removeEventListener('dragend', clearDragVisuals);
      window.removeEventListener('drop', clearDragVisuals);
    };
  }, []);

  useEffect(() => {
    if (nowProp) return undefined;
    const syncNow = () => setInternalNow(dayjs());
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncNow();
      }
    };
    const timer = window.setInterval(syncNow, 60_000);
    window.addEventListener('focus', syncNow);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', syncNow);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [nowProp]);

  const now = nowProp ?? internalNow;
  const timeFormat = data.settings?.schedule?.timeFormat;
  const resolvedDayStartHour = dayStartHour ?? data.settings?.schedule?.dayStartHour;
  const logicalToday = useMemo(
    () => logicalTodayProp ?? resolveLogicalDate(now, resolvedDayStartHour),
    [logicalTodayProp, now, resolvedDayStartHour],
  );

  const startOfWeek = useMemo(() => getWeekRange(date, weekStartDay).start, [date, weekStartDay]);
  const startOfWeekKey = startOfWeek.format('YYYY-MM-DD');
  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => {
    const day = startOfWeek.add(index, 'day');
    const jsDay = day.day();
    return {
      dateObj: day,
      dateStr: day.format('YYYY-MM-DD'),
      isoDay: jsDay === 0 ? 7 : jsDay,
      dow: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][jsDay],
      dowShort: ['日', '一', '二', '三', '四', '五', '六'][jsDay],
      dayNum: day.date(),
      monthNum: day.month() + 1,
      isToday: day.isSame(logicalToday, 'day'),
      isWallToday: day.isSame(now, 'day'),
      isWeekend: jsDay === 0 || jsDay === 6,
    };
  }), [startOfWeek, logicalToday, now]);

  useEffect(() => {
    setActiveOverlapClusterKey(null);
    composerSessionRef.current += 1;
    composerClosingRef.current = true;
    setComposer(null);
    setComposerTitle('');
    setIsWeekEntering(true);
    const timer = window.setTimeout(() => setIsWeekEntering(false), 220);
    return () => window.clearTimeout(timer);
  }, [setActiveOverlapClusterKey, startOfWeekKey]);

  const currentSemester = useMemo(
    () => resolveSemesterForWeek(data.semesters, startOfWeekKey, weekStartDay),
    [data.semesters, startOfWeekKey, weekStartDay],
  );
  const weekNumber = useMemo(() => getSemesterWeek(startOfWeek, currentSemester, weekStartDay), [startOfWeek, currentSemester, weekStartDay]);

  useEffect(() => {
    setExpandBeforeHours(false);
  }, [startHour]);

  useEffect(() => {
    setExpandAfterHours(false);
  }, [endHour]);

  const visibleLayers = useMemo(() => new Set(
    (['courses', 'study', 'work', 'life'] as CalendarLayerKey[]).filter((key) => !hiddenLayers.includes(key)),
  ), [hiddenLayers]);

  const tasksInWeek = useMemo(() => {
    if (!showTasks) return [];
    const prevDayStr = startOfWeek.subtract(1, 'day').format('YYYY-MM-DD');
    const endStr = startOfWeek.add(6, 'day').format('YYYY-MM-DD');
    const baseTasks = data.tasks.filter((task) => {
      if (task.deletedAt || task.dateMode === 'recurring') return false;
      const taskDate = task.startDate || task.planDate;
      if (!taskDate) return false;
      if (taskDate >= prevDayStr && taskDate <= endStr) return true;
      if (task.dateMode === 'range' && task.endDate) {
        return taskDate <= endStr && task.endDate >= prevDayStr;
      }
      return false;
    });
    const recurring = resolveTasksForDateRange(data, { startDate: prevDayStr, endDate: endStr, startOfWeek: weekStartDay });
    return [...baseTasks, ...recurring].filter((task) => visibleLayers.has(layerOfTask(task)));
  }, [data, startOfWeek, showTasks, visibleLayers, weekStartDay]);

  const timedTasks = useMemo(() => tasksInWeek.filter((task) => Boolean(task.startTime)), [tasksInWeek]);
  const allDayTasks = useMemo(() => tasksInWeek.filter((task) => !task.startTime), [tasksInWeek]);

  const weekDateObjs = useMemo(() => days.map((day) => day.dateObj), [days]);

  const allWeekCourseSessions = useMemo(() => {
    if (!visibleLayers.has('courses')) return [];
    const currentSessions = resolveActiveCourseSessionsForWeek(
      data.courses,
      weekDateObjs,
      weekNumber,
      data.courseExceptions || [],
      currentSemester,
      data.semesters,
      weekStartDay,
    );
    const prevDateObj = startOfWeek.subtract(1, 'day');
    const prevSemester = resolveSemesterForWeek(data.semesters, prevDateObj.format('YYYY-MM-DD'), weekStartDay);
    const prevWeekNumber = getSemesterWeek(prevDateObj, prevSemester, weekStartDay);
    const prevOvernightSessions = resolveActiveCourseSessionsForWeek(
      data.courses,
      [prevDateObj],
      prevWeekNumber,
      data.courseExceptions || [],
      prevSemester,
      data.semesters,
      weekStartDay,
    ).filter((session) => isOvernightTimeRange(session.startTime, session.endTime));
    return [...prevOvernightSessions, ...currentSessions];
  }, [
    visibleLayers,
    data.courses,
    data.courseExceptions,
    data.semesters,
    weekDateObjs,
    weekNumber,
    currentSemester,
    startOfWeek,
    weekStartDay,
  ]);

  const dayBlockItemsList = useMemo(() => {
    return days.map((day) => {
      const prevDate = day.dateObj.subtract(1, 'day');
      const prevDateStr = prevDate.format('YYYY-MM-DD');
      const items: BlockItem[] = [];

      allWeekCourseSessions.forEach((session) => {
        const { course, schedule } = session;
        const courseRange = resolveEffectiveTimeRange(session.startTime, session.endTime);
        if (!courseRange) return;
        const sessionOriginDate = session.originalDate ?? session.dateStr;
        const baseId = `${course.id}-${schedule.id || `${schedule.startTime}-${schedule.dayOfWeek}`}-${sessionOriginDate}${session.isRescheduledIn ? `-moved-${session.dateStr}` : ''}`;
        const sub = session.location;
        const weekTag = session.isRescheduledIn
          ? '调课'
          : (schedule.weekType === 'odd' ? '单周' : schedule.weekType === 'even' ? '双周' : '');

        if (session.dateStr === day.dateStr) {
          if (courseRange.isOvernight) {
            const startDisplay = formatCalendarTime(session.startTime, timeFormat);
            const endDisplay = formatCalendarTime(courseRange.endTimeDisplay, timeFormat);
            const midnightDisplay = formatCalendarTime('24:00', timeFormat);
            items.push({
              kind: 'course',
              id: `${baseId}::overnight-start::${day.dateStr}`,
              title: course.name,
              color: course.color || '#5B8DEF',
              startMin: courseRange.startMin,
              endMin: 24 * 60,
              sub,
              weekTag,
              course,
              schedule,
              date: day.dateStr,
              sessionDate: sessionOriginDate,
              col: 0,
              colCount: 1,
              isOvernight: true,
              overnightSegment: 'start',
              displayTimeText: `${startDisplay} – ${midnightDisplay}`,
              overnightLabel: `跨夜 ${startDisplay}–${endDisplay}`,
            });
            return;
          }
          items.push({
            kind: 'course',
            id: baseId,
            title: course.name,
            color: course.color || '#5B8DEF',
            startMin: courseRange.startMin,
            endMin: courseRange.endMin,
            sub,
            weekTag,
            course,
            schedule,
            date: day.dateStr,
            sessionDate: sessionOriginDate,
            col: 0,
            colCount: 1,
          });
          return;
        }

        if (session.dateStr === prevDateStr && courseRange.isOvernight && courseRange.endMin > 0) {
          const startDisplay = formatCalendarTime(session.startTime, timeFormat);
          const endDisplay = formatCalendarTime(courseRange.endTimeDisplay, timeFormat);
          const zeroDisplay = formatCalendarTime('00:00', timeFormat);
          items.push({
            kind: 'course',
            id: `${baseId}::overnight-end::${day.dateStr}`,
            title: course.name,
            color: course.color || '#5B8DEF',
            startMin: 0,
            endMin: courseRange.endMin,
            sub,
            weekTag,
            course,
            schedule,
            date: day.dateStr,
            sessionDate: sessionOriginDate,
            col: 0,
            colCount: 1,
            isOvernight: true,
            overnightSegment: 'end',
            displayTimeText: `${zeroDisplay} – ${endDisplay}`,
            overnightLabel: `跨夜 ${startDisplay}–${endDisplay}`,
          });
        }
      });

      timedTasks.forEach((task) => {
        const range = resolveEffectiveTimeRange(task.startTime, task.endTime, task.estimatedTime);
        if (range?.isOvernight) {
          const startDisplay = formatCalendarTime(task.startTime || '00:00', timeFormat);
          const endDisplay = formatCalendarTime(range.endTimeDisplay, timeFormat);
          const midnightDisplay = formatCalendarTime('24:00', timeFormat);
          const zeroDisplay = formatCalendarTime('00:00', timeFormat);
          const overnightLabel = `跨夜 ${startDisplay}–${endDisplay}`;
          if (taskMatchesDate(task, day.dateStr)) {
            items.push({
              kind: 'task',
              id: `${task.id}::overnight-start::${day.dateStr}`,
              title: task.title,
              color: sceneColor(task),
              startMin: range.startMin,
              endMin: 24 * 60,
              sub: '',
              weekTag: '',
              task,
              date: day.dateStr,
              col: 0,
              colCount: 1,
              isOvernight: true,
              overnightSegment: 'start',
              displayTimeText: `${startDisplay} – ${midnightDisplay}`,
              overnightLabel,
            });
          }
          if (taskMatchesDate(task, prevDateStr) && range.endMin > 0) {
            items.push({
              kind: 'task',
              id: `${task.id}::overnight-end::${day.dateStr}`,
              title: task.title,
              color: sceneColor(task),
              startMin: 0,
              endMin: range.endMin,
              sub: '',
              weekTag: '',
              task,
              date: day.dateStr,
              col: 0,
              colCount: 1,
              isOvernight: true,
              overnightSegment: 'end',
              displayTimeText: `${zeroDisplay} – ${endDisplay}`,
              overnightLabel,
            });
          }
          return;
        }

        if (!taskMatchesDate(task, day.dateStr)) return;
        if (!range) return;
        const isResizing = resizingPreview?.taskId === task.id;
        const startMin = isResizing ? resizingPreview.startMin : range.startMin;
        const endMin = isResizing ? resizingPreview.endMin : range.endMin;
        items.push({
          kind: 'task',
          id: task.id,
          title: task.title,
          color: sceneColor(task),
          startMin,
          endMin,
          sub: '',
          weekTag: '',
          task,
          date: day.dateStr,
          col: 0,
          colCount: 1,
        });
      });

      return { day, items };
    });
  }, [allWeekCourseSessions, days, resizingPreview, timeFormat, timedTasks]);

  const outOfHoursSummary = useMemo(() => {
    const baseGridStart = startHour * 60;
    const baseGridEnd = endHour * 60;
    let earlyCount = 0;
    let lateCount = 0;
    let minEarlyMin = baseGridStart;
    let maxLateMin = baseGridEnd;

    dayBlockItemsList.forEach(({ items }) => {
      items.forEach((item) => {
        if (item.startMin < baseGridStart) {
          earlyCount += 1;
          minEarlyMin = Math.min(minEarlyMin, item.startMin);
        }
        if (item.endMin > baseGridEnd) {
          lateCount += 1;
          maxLateMin = Math.max(maxLateMin, item.endMin);
        }
      });
    });

    return {
      earlyCount,
      lateCount,
      minEarlyHour: Math.max(0, Math.floor(minEarlyMin / 60)),
      maxLateHour: Math.min(24, Math.ceil(maxLateMin / 60)),
    };
  }, [dayBlockItemsList, endHour, startHour]);

  const displayStartHour = expandBeforeHours && outOfHoursSummary.earlyCount > 0
    ? Math.min(startHour, outOfHoursSummary.minEarlyHour)
    : startHour;
  const displayEndHour = expandAfterHours && outOfHoursSummary.lateCount > 0
    ? Math.max(endHour, outOfHoursSummary.maxLateHour)
    : endHour;

  const dayLayoutList = useMemo(() => {
    const gridStart = displayStartHour * 60;
    const gridEnd = displayEndHour * 60;
    return dayBlockItemsList.map(({ day, items }) => {
      const visibleItems = items
        .filter((item) => item.endMin > gridStart && item.startMin < gridEnd)
        .map((item) => ({
          ...item,
          displayTimeText: item.displayTimeText ?? `${formatCalendarTime(formatEdgeMinutes(item.startMin), timeFormat)} – ${formatCalendarTime(formatEdgeMinutes(item.endMin), timeFormat)}`,
          compactTimeText: item.compactTimeText ?? formatCalendarTime(formatEdgeMinutes(item.startMin), timeFormat),
          startMin: Math.max(gridStart, item.startMin),
          endMin: Math.min(gridEnd, item.endMin),
        }));
      const laidOut = layoutItems(visibleItems);
      const crowdedItems = laidOut.filter((entry) => entry.colCount >= 3);
      const crowdedClusters: Array<{ key: string; top: number; items: typeof laidOut }> = [];
      if (crowdedItems.length > 0) {
        const sorted = [...crowdedItems].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
        let group: typeof laidOut = [];
        let groupEnd = -1;
        sorted.forEach((entry) => {
          const effectiveEnd = Math.max(entry.endMin, entry.startMin + MIN_VISUAL_DURATION_MIN);
          if (group.length === 0 || entry.startMin < groupEnd) {
            group.push(entry);
            groupEnd = Math.max(groupEnd, effectiveEnd);
          } else {
            if (group.length >= 3) {
              crowdedClusters.push({
                key: `${day.dateStr}-${group[0].startMin}`,
                top: Math.max(2, ((group[0].startMin - gridStart) / 60) * HOUR_HEIGHT - 4),
                items: group,
              });
            }
            group = [entry];
            groupEnd = effectiveEnd;
          }
        });
        if (group.length >= 3) {
          crowdedClusters.push({
            key: `${day.dateStr}-${group[0].startMin}`,
            top: Math.max(2, ((group[0].startMin - gridStart) / 60) * HOUR_HEIGHT - 4),
            items: group,
          });
        }
      }
      return { day, laidOut, crowdedClusters };
    });
  }, [dayBlockItemsList, displayEndHour, displayStartHour, timeFormat]);

  useEffect(() => {
    if (!openOverlapClusterKey) return;
    const stillExists = dayLayoutList.some(({ crowdedClusters }) =>
      crowdedClusters.some((cluster) => cluster.key === openOverlapClusterKey),
    );
    if (!stillExists) {
      setActiveOverlapClusterKey(null);
    }
  }, [dayLayoutList, openOverlapClusterKey, setActiveOverlapClusterKey]);

  const minutesFromY = (lane: HTMLElement, clientY: number): number => {
    const rect = lane.getBoundingClientRect();
    const safeClientY = Number.isFinite(clientY) ? clientY : rect.top;
    const y = clamp(safeClientY - rect.top, 0, rect.height);
    return (displayStartHour * 60) + ((y / HOUR_HEIGHT) * 60);
  };

  const handleLaneDrop = (event: React.DragEvent<HTMLDivElement>, dateStr: string) => {
    event.preventDefault();
    setDropGhost(null);
    event.currentTarget.classList.remove('is-drop-target');
    document.body.classList.remove('is-cal-dragging');
    const activePayload = getActiveTaskDragPayload();
    const raw = event.dataTransfer.getData(TASK_DRAG_MIME);
    clearActiveTaskDragPayload();
    if (!raw && !activePayload) return;
    let payload: { taskId?: string; duration?: number } | null = null;
    if (raw) {
      try {
        payload = JSON.parse(raw);
      } catch {
        payload = null;
      }
    }
    const resolvedPayload = payload?.taskId ? payload : activePayload;
    const taskId = typeof resolvedPayload?.taskId === 'string' ? resolvedPayload.taskId.trim() : '';
    if (!taskId) return;
    const duration = clamp(snapMinutes(Number(resolvedPayload?.duration) || DEFAULT_CALENDAR_TASK_MINUTES), 15, (24 * 60) - 15);
    const anchor = snapMinutes(minutesFromY(event.currentTarget, event.clientY));
    const maxStart = Math.max(displayStartHour * 60, (displayEndHour * 60) - SNAP_MINUTES);
    const start = clamp(anchor, displayStartHour * 60, maxStart);
    const startText = formatMinutes(start);
    const endText = computeWrappedEndTime(startText, duration);
    if (onTaskMove) {
      onTaskMove(taskId, dateStr, startText, endText);
    } else {
      onTaskDrop(taskId, dateStr, startText);
    }
  };

  const handleLaneDragOver = (event: React.DragEvent<HTMLDivElement>, dateStr: string) => {
    const types = Array.from(event.dataTransfer.types);
    const activePayload = getActiveTaskDragPayload();
    if (!types.includes(TASK_DRAG_MIME) && !activePayload) return;
    event.preventDefault();
    event.currentTarget.classList.add('is-drop-target');
    let duration = activePayload?.duration ?? DEFAULT_CALENDAR_TASK_MINUTES;
    let title = activePayload?.title || '任务';
    if (!activePayload) {
      try {
        const payload = JSON.parse(event.dataTransfer.getData(TASK_DRAG_MIME));
        duration = clamp(snapMinutes(Number(payload.duration) || DEFAULT_CALENDAR_TASK_MINUTES), 15, (24 * 60) - 15);
        title = payload.title || title;
      } catch {
        // 拖拽数据在 dragover 阶段可能不可读，使用默认值。
      }
    } else {
      duration = clamp(snapMinutes(Number(duration) || DEFAULT_CALENDAR_TASK_MINUTES), 15, (24 * 60) - 15);
    }
    const anchor = snapMinutes(minutesFromY(event.currentTarget, event.clientY));
    const maxStart = Math.max(displayStartHour * 60, (displayEndHour * 60) - SNAP_MINUTES);
    const start = clamp(anchor, displayStartHour * 60, maxStart);
    const ghostEnd = Math.min(displayEndHour * 60, start + duration);
    const endLabel = computeWrappedEndTime(formatMinutes(start), duration);
    const clockRangeInfo = classifyCrossDayClockRange(formatMinutes(start), endLabel, resolvedDayStartHour);
    const isOvernight = start + duration > 24 * 60 || clockRangeInfo.isOvernight;
    const crossesLogicalDayBoundary = !isOvernight && clockRangeInfo.crossesLogicalDayBoundary;
    setDropGhost({ date: dateStr, start, end: ghostEnd, endLabel, crossesLogicalDayBoundary, isOvernight, title });
  };

  const handleLanePointerDown = (event: React.PointerEvent<HTMLDivElement>, dateStr: string) => {
    if (event.button !== 0) return;
    if (!onCreateRange && !onQuickCreate) return;
    const target = event.target as HTMLElement;
    if (target.closest('.cal-event-block, .cal-ghost, .cal-composer')) return;

    const lane = event.currentTarget;
    const activePointerId = event.pointerId;
    const originY = event.clientY;
    const anchor = snapMinutes(minutesFromY(lane, event.clientY));
    let drafting = false;
    let currentDraft: { start: number; end: number } | null = null;

    const isForeignPointer = (pointerEvent: PointerEvent) => (
      typeof activePointerId === 'number'
      && typeof pointerEvent.pointerId === 'number'
      && pointerEvent.pointerId !== activePointerId
    );

    const onMove = (moveEvent: PointerEvent) => {
      if (isForeignPointer(moveEvent)) return;
      if (!drafting && Math.abs(moveEvent.clientY - originY) < 6) return;
      drafting = true;
      const current = snapMinutes(minutesFromY(lane, moveEvent.clientY));
      const start = clamp(Math.min(anchor, current), displayStartHour * 60, (displayEndHour * 60) - SNAP_MINUTES);
      const end = clamp(Math.max(anchor, current), start + SNAP_MINUTES, displayEndHour * 60);
      currentDraft = { start, end };
      setDraftGhost({ date: dateStr, start, end });
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onBlurCancel);
      window.removeEventListener('keydown', onKeyDown);
      if (draftCleanupRef.current === cleanup) {
        draftCleanupRef.current = null;
      }
    };

    const onBlurCancel = () => {
      cleanup();
      setDraftGhost(null);
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape') {
        keyEvent.preventDefault();
        onBlurCancel();
      }
    };

    const onCancel = (cancelEvent: PointerEvent) => {
      if (isForeignPointer(cancelEvent)) return;
      onBlurCancel();
    };

    const onUp = (upEvent: PointerEvent) => {
      if (isForeignPointer(upEvent)) return;
      cleanup();
      if (drafting && currentDraft) {
        if (onQuickCreate) {
          composerSessionRef.current += 1;
          composerClosingRef.current = false;
          setComposer({ kind: 'timed', date: dateStr, startMin: currentDraft.start, endMin: currentDraft.end });
          setComposerTitle('');
        } else {
          onCreateRange?.(dateStr, formatMinutes(currentDraft.start), formatEdgeMinutes(currentDraft.end));
        }
      }
      setDraftGhost(null);
    };

    draftCleanupRef.current?.();
    draftCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onBlurCancel);
    window.addEventListener('keydown', onKeyDown);
  };

  const openAllDayComposer = (dateStr: string) => {
    if (!onQuickCreate) {
      onCreateAllDay?.(dateStr);
      return;
    }
    composerSessionRef.current += 1;
    composerClosingRef.current = false;
    setComposer({ kind: 'allday', date: dateStr });
    setComposerTitle('');
  };

  const closeComposer = () => {
    composerSessionRef.current += 1;
    composerClosingRef.current = true;
    setComposer(null);
    setComposerTitle('');
  };

  const commitComposer = async () => {
    if (!composer || composerClosingRef.current) return;
    composerClosingRef.current = true;
    const session = composerSessionRef.current;
    const activeComposer = composer;
    const title = composerTitle.trim();
    setComposer(null);
    setComposerTitle('');
    if (!title) {
      return;
    }
    if (onQuickCreate) {
      try {
        await onQuickCreate({
          title,
          date: activeComposer.date,
          startTime: activeComposer.kind === 'timed' && typeof activeComposer.startMin === 'number'
            ? formatMinutes(activeComposer.startMin)
            : undefined,
          endTime: activeComposer.kind === 'timed' && typeof activeComposer.endMin === 'number'
            ? formatEdgeMinutes(activeComposer.endMin)
            : undefined,
        });
      } catch (error) {
        console.error('Quick create failed:', error);
        if (mountedRef.current && composerSessionRef.current === session) {
          composerClosingRef.current = false;
          setComposer(activeComposer);
          setComposerTitle(title);
        }
      }
    } else if (activeComposer.kind === 'timed' && typeof activeComposer.startMin === 'number' && typeof activeComposer.endMin === 'number') {
      onCreateRange?.(activeComposer.date, formatMinutes(activeComposer.startMin), formatEdgeMinutes(activeComposer.endMin));
    } else {
      onCreateAllDay?.(activeComposer.date);
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      draftCleanupRef.current?.();
      resizeCleanupRef.current?.();
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
        suppressClickTimerRef.current = null;
      }
      suppressNextClickRef.current = false;
      clearActiveTaskDragPayload();
      isResizingRef.current = false;
      document.body.classList.remove('is-cal-resizing');
      document.body.classList.remove('is-cal-dragging');
    };
  }, []);

  const startResize = (
    event: React.PointerEvent<HTMLSpanElement>,
    task: Task,
    direction: 'top' | 'bottom',
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (!onTaskResize || !task.startTime) return;
    const range = resolveEffectiveTimeRange(task.startTime, task.endTime, task.estimatedTime);
    if (!range || range.isOvernight) return;
    const activePointerId = event.pointerId;
    const originY = event.clientY;
    const scrollContainer = gridRef.current?.closest('.cal-grid-scroll') as HTMLElement | null;
    const originScrollTop = scrollContainer?.scrollTop ?? 0;
    const start0 = range.startMin;
    const end0 = range.endMin;
    const minBound = Math.max(0, Math.min(displayStartHour * 60, start0));
    const maxBound = Math.min(24 * 60, Math.max(displayEndHour * 60, end0));
    const effectiveEndForSnap = end0 >= END_OF_DAY_MINUTES ? 24 * 60 : end0;
    const topMax = Math.max(minBound, Math.min(end0, Math.max(start0, effectiveEndForSnap - SNAP_MINUTES)));
    const bottomMin = Math.min(maxBound, start0 + SNAP_MINUTES);
    const origStartStr = formatEdgeMinutes(start0);
    const origEndStr = formatEdgeMinutes(end0);
    let nextStart = start0;
    let nextEnd = end0;
    let finished = false;
    isResizingRef.current = true;
    suppressNextClickRef.current = true;
    if (suppressClickTimerRef.current !== null) {
      window.clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
    }
    document.body.classList.add('is-cal-resizing');
    setResizingPreview({ taskId: task.id, startMin: start0, endMin: end0 });

    const isForeignPointer = (pointerEvent: PointerEvent) => (
      typeof activePointerId === 'number'
      && typeof pointerEvent.pointerId === 'number'
      && pointerEvent.pointerId !== activePointerId
    );

    const onMove = (moveEvent: PointerEvent) => {
      if (isForeignPointer(moveEvent)) return;
      if (!Number.isFinite(moveEvent.clientY)) return;
      const scrollDelta = (scrollContainer?.scrollTop ?? originScrollTop) - originScrollTop;
      const delta = snapMinutes((((moveEvent.clientY - originY) + scrollDelta) / HOUR_HEIGHT) * 60);
      if (delta === 0) {
        nextStart = start0;
        nextEnd = end0;
        setResizingPreview({ taskId: task.id, startMin: start0, endMin: end0 });
        return;
      }
      if (direction === 'top') {
        nextStart = clamp(start0 + delta, minBound, topMax);
      } else {
        const rawEnd = clamp(effectiveEndForSnap + delta, bottomMin, maxBound);
        nextEnd = rawEnd >= 24 * 60 ? END_OF_DAY_MINUTES : rawEnd;
      }
      setResizingPreview({ taskId: task.id, startMin: nextStart, endMin: nextEnd });
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('blur', onCancel);
      window.removeEventListener('keydown', onKeyDown);
      isResizingRef.current = false;
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
      }
      suppressClickTimerRef.current = window.setTimeout(() => {
        suppressNextClickRef.current = false;
        suppressClickTimerRef.current = null;
      }, 0);
      document.body.classList.remove('is-cal-resizing');
      setResizingPreview(null);
      if (resizeCleanupRef.current === cleanup) {
        resizeCleanupRef.current = null;
      }
    };

    const onCancel = () => {
      if (finished) return;
      finished = true;
      cleanup();
    };

    const onPointerCancel = (cancelEvent: PointerEvent) => {
      if (isForeignPointer(cancelEvent)) return;
      onCancel();
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape') {
        onCancel();
      }
    };

    const onUp = (upEvent: PointerEvent) => {
      if (isForeignPointer(upEvent)) return;
      if (finished) return;
      finished = true;
      cleanup();
      const nextStartStr = formatEdgeMinutes(nextStart);
      const nextEndStr = formatEdgeMinutes(nextEnd);
      if (nextStartStr !== origStartStr || nextEndStr !== origEndStr) {
        onTaskResize(task.id, nextStartStr, nextEndStr);
      }
    };

    resizeCleanupRef.current?.();
    resizeCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('blur', onCancel);
    window.addEventListener('keydown', onKeyDown);
  };

  const nowMinutes = (now.hour() * 60) + now.minute();
  const hasWallTodayInWeek = days.some((day) => day.isWallToday);
  const showNow = hasWallTodayInWeek && nowMinutes >= displayStartHour * 60 && nowMinutes <= displayEndHour * 60;
  const nowTop = ((nowMinutes - (displayStartHour * 60)) / 60) * HOUR_HEIGHT;

  return (
    <div
      ref={gridRef}
      className={`cal-grid-inner${isWeekEntering ? ' is-week-in' : ''}`}
      data-testid="week-view-shell"
      role="grid"
      aria-label="周历时间轴"
    >
      <div
        ref={stickySentinelRef}
        className="cal-sticky-sentinel"
        aria-hidden="true"
      />
      <div
        ref={stickyRef}
        id="cal-sticky-container"
        className={`cal-sticky-container${isStickyStuck ? ' is-stuck' : ''}`}
      >
        <div className="cal-week-head" data-testid="week-view-header-days" role="row">
          <div className="cal-corner-cell" aria-hidden="true">时段</div>
          {days.map((day) => (
            <div
              key={day.dateStr}
              className={`cal-day-col-head${day.isWeekend ? ' is-weekend' : ''}${day.isToday ? ' is-today' : ''}`}
              data-testid="calendar-paper-weekday-header"
              data-calendar-weekday-key={day.dowShort}
              role="columnheader"
              aria-label={`${day.monthNum}月${day.dayNum}日 ${day.dow}`}
            >
              <span className="cal-dow">{day.dow}</span>
              <span className="cal-dom" data-testid="calendar-paper-date-badge" aria-current={day.isToday ? 'date' : undefined}>
                {day.dayNum}
              </span>
            </div>
          ))}
        </div>

        <div className="cal-allday-strip" data-testid="week-view-all-day-row" role="row">
          <div className="cal-allday-label" aria-hidden="true">全天</div>
          {days.map((day) => {
            const tasks = allDayTasks.filter((task) => taskMatchesDate(task, day.dateStr));
            const expanded = expandedDays.has(day.dateStr);
            const visibleTasks = expanded ? tasks : tasks.slice(0, 2);
            return (
              <div
                key={day.dateStr}
                className={`cal-allday-col${day.isToday ? ' is-today' : ''}`}
                data-date={day.dateStr}
                role="gridcell"
                onDragOver={(event) => {
                  const types = Array.from(event.dataTransfer.types);
                  if (!types.includes(TASK_DRAG_MIME) && !getActiveTaskDragPayload()) return;
                  event.preventDefault();
                  event.currentTarget.classList.add('is-drop-target');
                }}
                onDragLeave={(event) => {
                  if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                  event.currentTarget.classList.remove('is-drop-target');
                }}
                onDrop={(event) => {
                  event.currentTarget.classList.remove('is-drop-target');
                  document.body.classList.remove('is-cal-dragging');
                  const activePayload = getActiveTaskDragPayload();
                  const raw = event.dataTransfer.getData(TASK_DRAG_MIME);
                  clearActiveTaskDragPayload();
                  if (!raw && !activePayload) return;
                  event.preventDefault();
                  if (raw) {
                    try {
                      const payload = JSON.parse(raw) as { taskId?: unknown } | null;
                      if (typeof payload?.taskId === 'string' && payload.taskId.trim()) {
                        onTaskDrop(payload.taskId.trim(), day.dateStr);
                        return;
                      }
                    } catch {
                      // 忽略非法 JSON，回退至应用内拖拽载荷。
                    }
                  }
                  if (activePayload?.taskId) {
                    onTaskDrop(activePayload.taskId, day.dateStr);
                  }
                }}
              >
                {visibleTasks.map((task) => {
                  const isAllDaySelected = Boolean(
                    selected && selected.type === 'task' && selected.id === task.id,
                  );
                  return (
                    <button
                      key={task.id}
                      type="button"
                      draggable
                      className={[
                        'cal-allpill',
                        task.status === 'completed' ? 'is-completed' : '',
                        isAllDaySelected ? 'is-selected' : '',
                      ].filter(Boolean).join(' ')}
                      style={{ '--ev-color': sceneColor(task) } as React.CSSProperties}
                      title={task.title}
                      onClick={() => onTaskClick(task)}
                      onDoubleClick={() => onTaskEdit?.(task)}
                      onDragStart={(event) => {
                        const duration = clamp(
                          snapMinutes(
                            typeof task.estimatedTime === 'number' && task.estimatedTime > 0
                              ? task.estimatedTime
                              : DEFAULT_CALENDAR_TASK_MINUTES,
                          ),
                          15,
                          (24 * 60) - 15,
                        );
                        const dragPayload = {
                          taskId: task.id,
                          duration,
                          title: task.title,
                        };
                        setActiveTaskDragPayload(dragPayload);
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData(TASK_DRAG_MIME, JSON.stringify(dragPayload));
                        event.dataTransfer.setData('text/plain', task.id);
                        event.currentTarget.classList.add('is-dragging-ev');
                        document.body.classList.add('is-cal-dragging');
                      }}
                      onDragEnd={(event) => {
                        clearActiveTaskDragPayload();
                        event.currentTarget.classList.remove('is-dragging-ev');
                        document.body.classList.remove('is-cal-dragging');
                      }}
                    >
                      <span>{task.title}</span>
                    </button>
                  );
                })}
                {tasks.length > 2 ? (
                  <button
                    type="button"
                    className="cal-allday-more"
                    onClick={() => {
                      setExpandedDays((previous) => {
                        const next = new Set(previous);
                        if (next.has(day.dateStr)) next.delete(day.dateStr);
                        else next.add(day.dateStr);
                        return next;
                      });
                    }}
                  >
                    {expanded ? (
                      <>
                        <FigmaIcon name="chevron-up" size={14} className="i" />
                        <span>收起</span>
                      </>
                    ) : <span>还有 {tasks.length - 2} 项</span>}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="cal-allday-plus"
                  aria-label={`为 ${day.monthNum}月${day.dayNum}日 添加全天事项`}
                  title="添加全天事项"
                  onClick={() => openAllDayComposer(day.dateStr)}
                >
                  <FigmaIcon name="plus" size={11} className="i" />
                </button>
                {composer?.kind === 'allday' && composer.date === day.dateStr ? (
                  <div className="cal-composer is-allday">
                    <input
                      autoFocus
                      type="text"
                      maxLength={60}
                      placeholder="全天事项"
                      aria-label="全天事项标题"
                      value={composerTitle}
                      onChange={(event) => setComposerTitle(event.target.value)}
                      onBlur={() => { void commitComposer(); }}
                      onKeyDown={(event) => {
                        if (isImeComposingEvent(event)) return;
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void commitComposer();
                        }
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          event.stopPropagation();
                          closeComposer();
                        }
                      }}
                    />
                    <span className="cal-composer__hint">{day.monthNum}/{day.dayNum} · 回车添加 · Esc 取消</span>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {outOfHoursSummary.earlyCount > 0 ? (
        <div
          data-testid="week-view-early-hours-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '4px 8px',
            borderBottom: '1px solid var(--cal-line, var(--lm-paper-line))',
            background: 'var(--cal-subtle, var(--lm-paper-bg))',
          }}
        >
          <DSGhostButton
            size="sm"
            icon={<FigmaIcon name={expandBeforeHours ? 'chevron-up' : 'chevron-down'} size={13} />}
            data-testid="week-view-early-hours-toggle"
            aria-expanded={expandBeforeHours}
            onClick={() => setExpandBeforeHours((prev) => !prev)}
          >
            {expandBeforeHours
              ? `已展开 ${formatCalendarHourTick(startHour, timeFormat)} 前时段（点击收起）`
              : `${formatCalendarHourTick(startHour, timeFormat)} 前另有 ${outOfHoursSummary.earlyCount} 项日程（点击展开）`}
          </DSGhostButton>
        </div>
      ) : null}

      <div className="cal-time-body" style={{ height: (displayEndHour - displayStartHour) * HOUR_HEIGHT }}>
        <div className="cal-hours-col">
          {Array.from({ length: displayEndHour - displayStartHour + 1 }, (_, index) => displayStartHour + index).map((hour) => (
            <span
              key={hour}
              className="cal-hour-label"
              style={{ top: hour === displayEndHour ? ((hour - displayStartHour) * HOUR_HEIGHT) - 12 : ((hour - displayStartHour) * HOUR_HEIGHT) + 5 }}
            >
              {formatCalendarHourTick(hour, timeFormat)}
            </span>
          ))}
          {showNow ? (
            <span className="cal-now-pill" style={{ top: nowTop }}>{formatCalendarTime(now.format('HH:mm'), timeFormat)}</span>
          ) : null}
        </div>

        <div ref={daysOverlayRef} className="cal-days-overlay" role="row">
          {dayLayoutList.map(({ day, laidOut, crowdedClusters }) => {
            const isItemSelected = (item: (typeof laidOut)[number]) => Boolean(selected) && (
              (item.kind === 'course'
                && selected?.type === 'course'
                && selected.id === item.course?.id
                && (!selected.scheduleId || selected.scheduleId === item.schedule?.id)
                && (!selected.sessionDate || selected.sessionDate === (item.sessionDate ?? item.date)))
              || (item.kind === 'task' && selected?.type === 'task' && selected.id === item.task?.id)
            );
            const collapsedHiddenIds = new Set<string>();
            const collapsedPrimaryIds = new Set<string>();
            if (dayLaneWidth > 0) {
              crowdedClusters.forEach((cluster) => {
                const maxColsInCluster = cluster.items.reduce((acc, entry) => Math.max(acc, entry.colCount), 1);
                if ((dayLaneWidth / maxColsInCluster) >= MIN_CLUSTER_BLOCK_WIDTH_PX) {
                  return;
                }
                const primaryEntry = cluster.items.find(isItemSelected) ?? cluster.items[0];
                collapsedPrimaryIds.add(primaryEntry.id);
                cluster.items.forEach((entry) => {
                  if (entry.id !== primaryEntry.id) {
                    collapsedHiddenIds.add(entry.id);
                  }
                });
              });
            }
            return (
              <div
                key={day.dateStr}
                className={`cal-day-lane${day.isToday ? ' is-today' : ''}`}
                data-date={day.dateStr}
                data-testid="calendar-day-lane"
                role="gridcell"
                aria-label={`${day.monthNum}月${day.dayNum}日 ${day.dow}`}
                onPointerDown={(event) => handleLanePointerDown(event, day.dateStr)}
                onDragOver={(event) => handleLaneDragOver(event, day.dateStr)}
                onDragLeave={(event) => {
                  if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                  event.currentTarget.classList.remove('is-drop-target');
                  setDropGhost(null);
                }}
                onDrop={(event) => handleLaneDrop(event, day.dateStr)}
              >
                {showNow && day.isWallToday ? (
                  <div className="cal-now-line" style={{ top: nowTop }} data-testid="calendar-paper-current-time" />
                ) : null}
                {showNow && !day.isWallToday ? (
                  <div className="cal-now-ghost" style={{ top: nowTop }} />
                ) : null}

                <>
                      {laidOut.map((item) => {
                  if (collapsedHiddenIds.has(item.id)) {
                    return null;
                  }
                  const isClusterPrimary = collapsedPrimaryIds.has(item.id);
                  const height = Math.max(20, ((item.endMin - item.startMin) / 60) * HOUR_HEIGHT);
                  const width = isClusterPrimary ? 100 : (100 / item.colCount);
                  const left = isClusterPrimary ? 0 : (width * item.col);
                  const duration = item.endMin - item.startMin;
                  const compact = duration <= 45 && height >= 26;
                  const micro = height < 26;
                  const crowded = !isClusterPrimary && item.colCount >= 3;
                  const completed = item.task?.status === 'completed';
                  const gap = !isClusterPrimary && item.colCount > 1 ? 3 : 4;
                  const style = {
                    top: ((item.startMin - (displayStartHour * 60)) / 60) * HOUR_HEIGHT,
                    height,
                    '--ev-color': item.color,
                    left: `calc(${left}% + 1.5px)`,
                    width: `calc(${width}% - ${gap}px)`,
                  } as React.CSSProperties & { '--ev-color': string };

                  const handleBlockClick = () => {
                    if (isResizingRef.current || suppressNextClickRef.current) return;
                    if (item.kind === 'course' && item.course && item.schedule) {
                      onCourseClick(item.course, item.schedule, item.sessionDate ?? day.dateStr);
                    } else if (item.task) {
                      onTaskClick(item.task);
                    }
                  };
                  const isSelected = isItemSelected(item);

                  const ariaRange = item.overnightLabel
                    ? `${item.overnightLabel}，当日 ${item.displayTimeText}`
                    : (item.displayTimeText
                      ? item.displayTimeText.replace(' – ', ' 到 ')
                      : `${formatCalendarTime(formatEdgeMinutes(item.startMin), timeFormat)} 到 ${formatCalendarTime(formatEdgeMinutes(item.endMin), timeFormat)}`);

                  return (
                    <div
                      key={item.id}
                      className={[
                        'cal-event-block',
                        item.kind === 'course' ? 'is-course' : 'is-event',
                        item.isOvernight ? 'is-overnight' : '',
                        compact ? 'is-compact' : '',
                        micro ? 'is-micro' : '',
                        crowded ? 'is-crowded' : '',
                        isClusterPrimary ? 'is-cluster-primary' : '',
                        completed ? 'is-completed' : '',
                        isSelected ? 'is-selected' : '',
                      ].filter(Boolean).join(' ')}
                      style={style}
                      role="button"
                      tabIndex={0}
                      title={`${item.title} · ${ariaRange}`}
                      aria-label={`${item.title}，${ariaRange}`}
                      data-overnight-segment={item.overnightSegment}
                      data-overnight-range={item.isOvernight && item.task ? `${item.task.startTime}-${item.task.endTime}` : undefined}
                      draggable={item.kind === 'task'}
                      onDragStart={(event) => {
                        if (item.kind !== 'task' || !item.task) return;
                        if (isResizingRef.current || (event.target as HTMLElement | null)?.closest('.cal-ev__resize')) {
                          event.preventDefault();
                          return;
                        }
                        const taskDuration = item.task.startTime
                          ? Math.max(15, computeTimeRangeDurationMinutes(
                              item.task.startTime,
                              item.task.endTime,
                              item.task.estimatedTime && item.task.estimatedTime > 0 ? item.task.estimatedTime : 60,
                            ))
                          : Math.max(15, item.endMin - item.startMin);
                        const dragPayload = {
                          taskId: item.task.id,
                          duration: taskDuration,
                          title: item.task.title,
                        };
                        setActiveTaskDragPayload(dragPayload);
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData(TASK_DRAG_MIME, JSON.stringify(dragPayload));
                        event.dataTransfer.setData('text/plain', item.task.id);
                        event.currentTarget.classList.add('is-dragging-ev');
                        document.body.classList.add('is-cal-dragging');
                      }}
                      onDragEnd={(event) => {
                        clearActiveTaskDragPayload();
                        event.currentTarget.classList.remove('is-dragging-ev');
                        document.body.classList.remove('is-cal-dragging');
                      }}
                      onClick={handleBlockClick}
                      onDoubleClick={() => {
                        if (item.task) onTaskEdit?.(item.task);
                      }}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return;
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          handleBlockClick();
                        }
                      }}
                    >
                      {compact ? (
                        <>
                          {item.kind === 'course' ? <span className="cal-ev__dot" aria-hidden="true" /> : (
                            <button
                              type="button"
                              className="cal-ev__check"
                              role="checkbox"
                              aria-checked={completed}
                              aria-label="标记完成"
                              onClick={(event) => {
                                event.stopPropagation();
                                if (item.task) onTaskCheck(item.task.id, !completed);
                              }}
                            />
                          )}
                          <span className="cal-ev__title">{item.title}</span>
                          {item.kind === 'course' && item.weekTag ? <span className="cal-ev__tag">{item.weekTag}</span> : null}
                          {item.overnightLabel ? <span className="cal-ev__tag">{item.overnightLabel}</span> : null}
                          {item.colCount === 1 && !item.overnightLabel ? (
                            <span className="cal-ev__meta">{item.compactTimeText ?? formatCalendarTime(formatMinutes(item.startMin), timeFormat)}</span>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <span className="cal-ev__head">
                            {item.kind === 'course' ? <span className="cal-ev__dot" aria-hidden="true" /> : (
                              <button
                                type="button"
                                className="cal-ev__check"
                                role="checkbox"
                                aria-checked={completed}
                                aria-label="标记完成"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  if (item.task) onTaskCheck(item.task.id, !completed);
                                }}
                              />
                            )}
                            <span className="cal-ev__title">{item.title}</span>
                            {item.kind === 'course' && item.weekTag ? <span className="cal-ev__tag">{item.weekTag}</span> : null}
                            {item.overnightLabel ? <span className="cal-ev__tag">{item.overnightLabel}</span> : null}
                          </span>
                          <span className="cal-ev__meta">{item.displayTimeText ?? `${formatCalendarTime(formatMinutes(item.startMin), timeFormat)} – ${formatCalendarTime(formatMinutes(item.endMin), timeFormat)}`}</span>
                          {item.kind === 'course' && item.sub && height >= 52 ? <span className="cal-ev__room">{item.sub}</span> : null}
                        </>
                      )}

                      {item.task && !item.isOvernight ? (
                        <>
                          <span
                            className="cal-ev__resize"
                            data-resize="top"
                            draggable={false}
                            onMouseDown={(event) => event.stopPropagation()}
                            onDragStart={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                            }}
                            onClick={(event) => event.stopPropagation()}
                            onPointerDown={(event) => startResize(event, item.task as Task, 'top')}
                          />
                          <span
                            className="cal-ev__resize"
                            data-resize="bottom"
                            draggable={false}
                            onMouseDown={(event) => event.stopPropagation()}
                            onDragStart={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                            }}
                            onClick={(event) => event.stopPropagation()}
                            onPointerDown={(event) => startResize(event, item.task as Task, 'bottom')}
                          />
                        </>
                      ) : null}
                    </div>
                  );
                })}
                      {crowdedClusters.map((cluster) => (
                        <PaperPopover
                          key={cluster.key}
                          trigger="click"
                          placement="bottomRight"
                          open={openOverlapClusterKey === cluster.key}
                          onOpenChange={(nextOpen) => {
                            if (nextOpen) {
                              setActiveOverlapClusterKey(cluster.key);
                            } else if (openOverlapClusterKeyRef.current === cluster.key) {
                              setActiveOverlapClusterKey(null);
                            }
                          }}
                          content={(
                            <div className="cal-overlap-popover" data-testid="calendar-overlap-popover">
                              {cluster.items.map((entry) => (
                                <button
                                  key={entry.id}
                                  type="button"
                                  className="cal-overlap-popover__item"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setActiveOverlapClusterKey(null);
                                    if (entry.kind === 'course' && entry.course && entry.schedule) {
                                      onCourseClick(entry.course, entry.schedule, entry.sessionDate ?? day.dateStr);
                                    } else if (entry.task) {
                                      onTaskClick(entry.task);
                                    }
                                  }}
                                >
                                  <span
                                    className="cal-overlap-popover__dot"
                                    style={{ backgroundColor: entry.color }}
                                    aria-hidden="true"
                                  />
                                  <span className="cal-overlap-popover__copy">
                                    <strong>{entry.title}</strong>
                                    <span>{entry.displayTimeText}</span>
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        >
                          <button
                            type="button"
                            className="cal-overlap-trigger"
                            style={{ top: cluster.top }}
                            data-testid="calendar-overlap-trigger"
                            aria-label={`查看同时间段 ${cluster.items.length} 项重叠日程`}
                            title={`同时间段 ${cluster.items.length} 项重叠，点击展开列表`}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => event.stopPropagation()}
                          >
                            +{cluster.items.length}
                          </button>
                        </PaperPopover>
                      ))}
                    </>

                {composer?.kind === 'timed' && composer.date === day.dateStr ? (() => {
                  const gridHeight = (displayEndHour - displayStartHour) * HOUR_HEIGHT;
                  const composerHeight = Math.max(46, (((composer.endMin ?? 0) - (composer.startMin ?? 0)) / 60) * HOUR_HEIGHT);
                  const rawTop = (((composer.startMin ?? 0) - (displayStartHour * 60)) / 60) * HOUR_HEIGHT;
                  const composerTop = clamp(rawTop, 0, Math.max(0, gridHeight - composerHeight));
                  return (
                    <div
                      className="cal-composer"
                      style={{
                        top: composerTop,
                        minHeight: composerHeight,
                      }}
                    >
                      <input
                        autoFocus
                        type="text"
                        maxLength={60}
                        placeholder="新建日程"
                        aria-label="日程标题"
                        value={composerTitle}
                        onChange={(event) => setComposerTitle(event.target.value)}
                        onBlur={() => { void commitComposer(); }}
                        onKeyDown={(event) => {
                          if (isImeComposingEvent(event)) return;
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            void commitComposer();
                          }
                          if (event.key === 'Escape') {
                            event.preventDefault();
                            event.stopPropagation();
                            closeComposer();
                          }
                        }}
                      />
                      <span className="cal-composer__hint">
                        {formatCalendarTime(formatMinutes(composer.startMin ?? 0), timeFormat)}–{formatCalendarTime(formatEdgeMinutes(composer.endMin ?? 0), timeFormat)} · 回车保存 · Esc 取消
                      </span>
                    </div>
                  );
                })() : null}
                {draftGhost?.date === day.dateStr ? (
                  <div
                    className="cal-ghost is-draft"
                    style={{
                      top: ((draftGhost.start - (displayStartHour * 60)) / 60) * HOUR_HEIGHT,
                      height: Math.max(18, ((draftGhost.end - draftGhost.start) / 60) * HOUR_HEIGHT),
                    }}
                  >
                    <span className="cal-ghost__title">新建日程</span>
                    <span className="cal-ghost__time">{formatCalendarTime(formatMinutes(draftGhost.start), timeFormat)} – {formatCalendarTime(formatEdgeMinutes(draftGhost.end), timeFormat)}</span>
                  </div>
                ) : null}
                {dropGhost?.date === day.dateStr ? (
                  <div
                    className="cal-ghost is-drop"
                    style={{
                      top: ((dropGhost.start - (displayStartHour * 60)) / 60) * HOUR_HEIGHT,
                      height: Math.max(18, ((dropGhost.end - dropGhost.start) / 60) * HOUR_HEIGHT),
                    }}
                  >
                    <span className="cal-ghost__title">{dropGhost.title}</span>
                    <span className="cal-ghost__time">
                      {formatCalendarTime(formatMinutes(dropGhost.start), timeFormat)}
                      {' – '}
                      {dropGhost.isOvernight ? '次日 ' : ''}
                      {formatCalendarTime(dropGhost.endLabel ?? formatMinutes(dropGhost.end), timeFormat)}
                      {dropGhost.isOvernight ? '（跨夜）' : dropGhost.crossesLogicalDayBoundary ? '（跨换日点）' : ''}
                    </span>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {outOfHoursSummary.lateCount > 0 ? (
        <div
          data-testid="week-view-late-hours-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '4px 8px',
            borderTop: '1px solid var(--cal-line, var(--lm-paper-line))',
            background: 'var(--cal-subtle, var(--lm-paper-bg))',
          }}
        >
          <DSGhostButton
            size="sm"
            icon={<FigmaIcon name={expandAfterHours ? 'chevron-up' : 'chevron-down'} size={13} />}
            data-testid="week-view-late-hours-toggle"
            aria-expanded={expandAfterHours}
            onClick={() => setExpandAfterHours((prev) => !prev)}
          >
            {expandAfterHours
              ? `已展开 ${formatCalendarHourTick(endHour, timeFormat)} 后时段（点击收起）`
              : `${formatCalendarHourTick(endHour, timeFormat)} 后另有 ${outOfHoursSummary.lateCount} 项日程（点击展开）`}
          </DSGhostButton>
        </div>
      ) : null}
    </div>
  );
};

export default WeekView;
export type { CalendarLayerKey, CalendarSelection };
