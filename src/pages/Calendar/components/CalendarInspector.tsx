import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DatePicker, Popconfirm } from 'antd';
import dayjs from 'dayjs';
import { paperFloatingPanelClassNames } from '../../../components/paper/paperFloatingPanel';
import type { Course, CourseException, Semester, Task, TaskOccurrenceRecord, TaskQuadrant, TaskScene } from '../../../types';
import { CAL_LAYERS, type CalendarLayerKey, layerOfTask, SCENE_COLOR, sceneColor } from './calendarLayers';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import { isValidCalendarDate, resolveLogicalDate } from '../../../utils/logicalDate';
import { resolveSemesterForWeek } from '../../../shared/courseVisibility';
import { resolveTasksForDateRange } from '../../../services/recurringTasks';
import {
  DEFAULT_CALENDAR_TASK_MINUTES,
  classifyCrossDayClockRange,
  computeWrappedEndTime,
  findFirstAvailableSlot,
  formatCalendarTime,
  getSemesterWeek,
  isCourseScheduleActiveInSemesterWeek,
  isOvernightTimeRange,
  normalizeSemesterTotalWeeks,
  parseTimeToMinutes,
  parseTimeToMinutesStrict,
  resolveActiveCourseSessionsForWeek,
  resolveCourseExceptionsForDate,
  resolveCourseSessionAnchorForWeek,
  resolveEffectiveTimeRange,
  resolveQuickSlotMinStartMinutes,
  resolveTaskIntervalsOnDate,
  taskMatchesDate,
} from '../utils';
import {
  DSCheckbox,
  DSGhostButton,
  DSWeeklySummaryCard,
  DSTimeDivider,
  FigmaIcon,
} from '../../../components/design-system';

export type CalendarInspectorSelection = {
  type: 'summary' | 'course' | 'task';
  id?: string;
  scheduleId?: string;
  sessionDate?: string;
};

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const QUADRANT_LABELS: Record<TaskQuadrant, string> = {
  q1: '重要且紧急',
  q2: '重要不紧急',
  q3: '紧急不重要',
  q4: '不重要不紧急',
  someday: '以后/待定',
};

type CalendarInspectorProps = {
  open: boolean;
  weekDays: dayjs.Dayjs[];
  weekNum: number;
  startHour: number;
  endHour: number;
  currentSemester?: Semester;
  semesters?: Semester[] | null;
  allCourses?: Course[];
  startOfWeek?: 0 | 1;
  dayStartHour?: number;
  logicalToday?: dayjs.Dayjs;
  now?: dayjs.Dayjs;
  timeFormat?: '12h' | '24h';
  courses: Course[];
  weekTasks: Task[];
  allTasks: Task[];
  taskOccurrences?: TaskOccurrenceRecord[];
  courseExceptions: CourseException[];
  layers: Record<CalendarLayerKey, boolean>;
  selected: CalendarInspectorSelection;
  onClose: () => void;
  onSelect: (selection: CalendarInspectorSelection) => void;
  onCourseEdit: (course: Course) => void;
  onCourseDetail: (course: Course) => void;
  onCourseUpdate: (course: Course) => void;
  onCoursePatch?: (courseId: string, updater: (latest: Course) => Course) => Promise<void> | void;
  courseUpdating?: boolean;
  courseSkipPendingKeys?: Set<string>;
  quickSchedulingIds?: Set<string>;
  onToggleCourseSkip: (
    course: Course,
    date: string,
    skipped: boolean,
    exception?: CourseException,
    originalStartTime?: string,
  ) => void;
  onStartFocusCourse: (course: Course) => void;
  onTaskEdit: (task: Task) => void;
  onTaskOpen: (task: Task) => void;
  onTaskCheck: (taskId: string, checked: boolean) => void;
  onTaskRename: (task: Task, title: string) => void;
  onTaskSceneChange: (task: Task, scene: TaskScene) => void;
  onTaskDateTimeUpdate?: (
    task: Task,
    next: { date?: string; startTime?: string; endTime?: string },
  ) => boolean | void | Promise<boolean | void>;
  onTaskDelete?: (task: Task) => boolean | void | Promise<boolean | void>;
  onTaskUnslot: (task: Task) => void;
  onOpenTaskInManager?: (taskId: string) => void;
  onStartFocus: (task: Task) => void;
  onQuickSchedule: (task: Task) => void;
  onOpenWeeklyReview: () => void;
  onOpenAIAssistant?: () => void;
};

const sceneLabel = (task: Task): string => {
  if (task.scene === 'study') return '学习';
  if (task.scene === 'internship') return '实习';
  if (task.scene === 'club') return '社团';
  if (task.scene === 'self_growth') return '自我成长';
  if (task.scene === 'finance') return '财务';
  return '生活';
};

const CalendarInspector: React.FC<CalendarInspectorProps> = ({
  open,
  weekDays,
  weekNum,
  startHour,
  endHour,
  currentSemester,
  semesters,
  allCourses,
  startOfWeek = 1,
  dayStartHour,
  logicalToday: logicalTodayProp,
  now: nowProp,
  timeFormat,
  courses,
  weekTasks,
  allTasks,
  taskOccurrences = [],
  courseExceptions,
  layers,
  selected,
  onClose,
  onSelect: _onSelect,
  onCourseEdit,
  onCourseDetail,
  onCourseUpdate,
  onCoursePatch,
  courseUpdating = false,
  courseSkipPendingKeys,
  quickSchedulingIds,
  onToggleCourseSkip,
  onStartFocusCourse,
  onTaskEdit,
  onTaskOpen,
  onTaskCheck,
  onTaskRename,
  onTaskSceneChange,
  onTaskDateTimeUpdate,
  onTaskDelete,
  onTaskUnslot,
  onOpenTaskInManager,
  onStartFocus,
  onQuickSchedule,
  onOpenWeeklyReview,
  onOpenAIAssistant,
}) => {
  const [courseNote, setCourseNote] = useState('');
  const [linkedTaskId, setLinkedTaskId] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [editingField, setEditingField] = useState<'date' | 'time' | null>(null);
  const [dateDraft, setDateDraft] = useState('');
  const [startTimeDraft, setStartTimeDraft] = useState('');
  const [endTimeDraft, setEndTimeDraft] = useState('');
  const [endIs24Hour, setEndIs24Hour] = useState(false);
  const [timeEditError, setTimeEditError] = useState<string | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const savingScheduleRef = useRef(false);
  const scheduleSaveSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const courseNoteId = useId();
  const skipTitleBlurRef = useRef(false);
  const activeSemester = currentSemester && !currentSemester.deletedAt ? currentSemester : undefined;
  const effectiveNow = nowProp ?? dayjs();
  const logicalToday = logicalTodayProp ?? resolveLogicalDate(effectiveNow, dayStartHour);
  const logicalTodayStr = logicalToday.format('YYYY-MM-DD');
  const course = selected.type === 'course'
    ? courses.find((item) => item.id === selected.id) ?? null
    : null;

  const prevWeekDayStr = useMemo(
    () => (weekDays[0] ? weekDays[0].subtract(1, 'day').format('YYYY-MM-DD') : ''),
    [weekDays],
  );
  const allScheduleTasks = useMemo(() => {
    const byId = new Map<string, Task>();
    weekTasks.forEach((item) => {
      if (!item.deletedAt) byId.set(item.id, item);
    });
    allTasks.forEach((item) => {
      if (!item.deletedAt && item.dateMode !== 'recurring' && !byId.has(item.id)) {
        byId.set(item.id, item);
      }
    });
    if (prevWeekDayStr) {
      const prevRecurring = resolveTasksForDateRange(
        { tasks: allTasks, taskOccurrences },
        { startDate: prevWeekDayStr, endDate: prevWeekDayStr, startOfWeek },
      );
      prevRecurring.forEach((item) => {
        if (
          !item.deletedAt
          && Boolean(resolveEffectiveTimeRange(item.startTime, item.endTime, item.estimatedTime)?.isOvernight)
          && !byId.has(item.id)
        ) {
          byId.set(item.id, item);
        }
      });
    }
    return Array.from(byId.values());
  }, [allTasks, prevWeekDayStr, startOfWeek, taskOccurrences, weekTasks]);
  const task = selected.type === 'task'
    ? (allScheduleTasks.find((item) => item.id === selected.id && !item.deletedAt) ?? null)
    : null;
  const visibleScheduleTimedTasks = useMemo(
    () => allScheduleTasks.filter((item) => Boolean(item.startTime) && layers[layerOfTask(item)]),
    [allScheduleTasks, layers],
  );
  const courseSlots = useMemo(() => (
    layers.courses
      ? resolveActiveCourseSessionsForWeek(
          courses,
          weekDays,
          weekNum,
          courseExceptions,
          activeSemester,
          semesters,
          startOfWeek,
        )
      : []
  ), [courses, weekDays, weekNum, courseExceptions, layers.courses, activeSemester, semesters, startOfWeek]);
  const prevWeekOvernightCourseSlots = useMemo(() => {
    if (!weekDays[0]) return [];
    const prevDateObj = weekDays[0].subtract(1, 'day');
    const prevDateStr = prevDateObj.format('YYYY-MM-DD');
    const prevSemester = semesters
      ? resolveSemesterForWeek(semesters, prevDateStr, startOfWeek)
      : activeSemester;
    const prevWeekNum = getSemesterWeek(prevDateObj, prevSemester, startOfWeek);
    const prevSourceCourses = allCourses ?? courses;
    return resolveActiveCourseSessionsForWeek(
      prevSourceCourses,
      [prevDateObj],
      prevWeekNum,
      courseExceptions,
      prevSemester,
      semesters,
      startOfWeek,
    ).filter((session) => (
      isOvernightTimeRange(session.startTime, session.endTime)
      && parseTimeToMinutes(session.endTime) > 0
    ));
  }, [activeSemester, allCourses, courseExceptions, courses, semesters, startOfWeek, weekDays]);
  const summaryCourseSlots = useMemo(
    () => (layers.courses ? [...courseSlots, ...prevWeekOvernightCourseSlots] : []),
    [courseSlots, layers.courses, prevWeekOvernightCourseSlots],
  );

  const summary = useMemo(() => {
    const mixMinutes: Record<CalendarLayerKey, number> = {
      courses: 0,
      study: 0,
      work: 0,
      life: 0,
    };
    const activeWeekTimedTaskIds = new Set<string>();
    const loads = weekDays.map((day) => {
      const dateStr = day.format('YYYY-MM-DD');
      const prevDateStr = day.subtract(1, 'day').format('YYYY-MM-DD');
      let minutes = 0;
      summaryCourseSlots.forEach((session) => {
        if (session.dateStr === dateStr) {
          const start = parseTimeToMinutes(session.startTime);
          const end = isOvernightTimeRange(session.startTime, session.endTime)
            ? 24 * 60
            : parseTimeToMinutes(session.endTime);
          const delta = Math.max(0, end - start);
          minutes += delta;
          mixMinutes.courses += delta;
        } else if (session.dateStr === prevDateStr && isOvernightTimeRange(session.startTime, session.endTime)) {
          const delta = Math.max(0, parseTimeToMinutes(session.endTime));
          minutes += delta;
          mixMinutes.courses += delta;
        }
      });
      visibleScheduleTimedTasks.forEach((item) => {
        const layerKey = layerOfTask(item);
        resolveTaskIntervalsOnDate(item, dateStr, prevDateStr).forEach(([intervalStart, intervalEnd]) => {
          const delta = Math.max(0, intervalEnd - intervalStart);
          if (delta > 0) {
            activeWeekTimedTaskIds.add(item.id);
          }
          minutes += delta;
          mixMinutes[layerKey] += delta;
        });
      });
      return { dateStr, minutes };
    });
    const scheduledTimedTasks = visibleScheduleTimedTasks.filter((item) => activeWeekTimedTaskIds.has(item.id));
    const totalMins = loads.reduce((sum, item) => sum + item.minutes, 0);
    const completed = scheduledTimedTasks.filter((item) => item.status === 'completed').length;
    const peak = Math.max(60, ...loads.map((item) => item.minutes));
    const peakValue = Math.max(...loads.map((item) => item.minutes));
    const peakIndex = loads.findIndex((item) => item.minutes === peakValue);
    const mix = CAL_LAYERS.map((layer) => ({
      label: layer.name,
      color: layer.color,
      minutes: mixMinutes[layer.key],
    }));
    return {
      loads,
      totalMins,
      completed,
      total: scheduledTimedTasks.length,
      peak,
      peakIndex,
      peakValue,
      mix,
      averageHours: totalMins / 7 / 60,
    };
  }, [weekDays, summaryCourseSlots, visibleScheduleTimedTasks]);

  const inspectorColor = course?.color || (task ? sceneColor(task) : undefined);

  const weekDateStrSet = useMemo(
    () => new Set(weekDays.map((day) => day.format('YYYY-MM-DD'))),
    [weekDays],
  );
  const weekScheduledTaskIdSet = useMemo(() => {
    const ids = new Set<string>();
    weekTasks.forEach((item) => {
      if (item.deletedAt) return;
      const matchesThisWeek = weekDays.some((day) => taskMatchesDate(item, day.format('YYYY-MM-DD')));
      if (matchesThisWeek) {
        ids.add(item.id);
        if (item.occurrenceMeta?.taskId) {
          ids.add(item.occurrenceMeta.taskId);
        }
      }
    });
    return ids;
  }, [weekDays, weekTasks]);
  const courseAnchor = useMemo(() => (
    course
      ? resolveCourseSessionAnchorForWeek({
          course,
          scheduleId: selected.scheduleId,
          sessionDate: selected.sessionDate,
          weekDays,
          weekNum,
          courseExceptions,
          semester: activeSemester,
          semesters,
          startOfWeek,
        })
      : { schedule: undefined, sessionDate: undefined }
  ), [activeSemester, course, courseExceptions, selected.scheduleId, selected.sessionDate, semesters, startOfWeek, weekDays, weekNum]);
  const activeSchedule = courseAnchor.schedule;
  const scheduleDate = courseAnchor.sessionDate;
  const resolvedCourseException = useMemo(() => {
    if (!course || !scheduleDate) return undefined;
    return resolveCourseExceptionsForDate(
      courseExceptions,
      course.id,
      scheduleDate.format('YYYY-MM-DD'),
      activeSchedule?.startTime,
    );
  }, [activeSchedule?.startTime, course, courseExceptions, scheduleDate]);
  const skipException = resolvedCourseException?.cancel;
  const modifyException = resolvedCourseException?.modify;
  const noteException = resolvedCourseException?.note;
  const linkedTasks = useMemo(() => (
    (course?.linkedTaskIds ?? [])
      .map((taskId) => allTasks.find((item) => item.id === taskId && !item.deletedAt))
      .filter((item): item is Task => Boolean(item))
  ), [allTasks, course?.linkedTaskIds]);
  const availableLinkTasks = useMemo(() => {
    const linkedSet = new Set(course?.linkedTaskIds ?? []);
    const isScheduledInCurrentWeek = (item: Task): boolean => {
      if (weekScheduledTaskIdSet.has(item.id)) return true;
      return weekDays.some((day) => taskMatchesDate(item, day.format('YYYY-MM-DD')));
    };
    return allTasks
      .filter((item) => (
        !item.deletedAt
        && !linkedSet.has(item.id)
        && item.status !== 'completed'
      ))
      .sort((a, b) => {
        const aInWeek = isScheduledInCurrentWeek(a) ? 1 : 0;
        const bInWeek = isScheduledInCurrentWeek(b) ? 1 : 0;
        if (aInWeek !== bInWeek) return bInWeek - aInWeek;
        return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''));
      });
  }, [allTasks, course?.linkedTaskIds, weekDays, weekScheduledTaskIdSet]);

  const isViewingPastWeek = Boolean(weekDays[6] && weekDays[6].format('YYYY-MM-DD') < logicalTodayStr);
  const quickTargetDate = useMemo(() => {
    const plannedDateStr = task?.occurrenceMeta
      ? (task.planDate || task.startDate || task.occurrenceMeta.effectiveDate || task.occurrenceMeta.occurrenceDate)
      : (task ? (task.startDate || task.planDate) : undefined);
    const canUsePlannedDate = Boolean(
      plannedDateStr
      && isValidCalendarDate(plannedDateStr)
      && weekDateStrSet.has(plannedDateStr)
      && (task?.occurrenceMeta || plannedDateStr >= logicalTodayStr),
    );
    if (canUsePlannedDate && plannedDateStr) {
      return dayjs(plannedDateStr);
    }
    if (weekDays.some((day) => day.isSame(logicalToday, 'day')) || isViewingPastWeek) {
      return logicalToday;
    }
    return weekDays[0];
  }, [isViewingPastWeek, logicalToday, logicalTodayStr, task, weekDateStrSet, weekDays]);
  const quickTargetDateStr = quickTargetDate.format('YYYY-MM-DD');
  const isQuickTargetLogicalToday = quickTargetDateStr === logicalTodayStr;

  const quickSlot = useMemo(() => {
    if (!task || task.startTime) return null;
    const duration = Math.max(15, Math.min(180, Math.round(task.estimatedTime || DEFAULT_CALENDAR_TASK_MINUTES)));
    let activeSessions: ReturnType<typeof resolveActiveCourseSessionsForWeek>;
    let targetTasks: Task[];
    if (isQuickTargetLogicalToday && isViewingPastWeek) {
      const sourceCourses = allCourses ?? courses;
      const targetSemester = semesters
        ? resolveSemesterForWeek(semesters, quickTargetDateStr, startOfWeek)
        : activeSemester;
      const targetWeekNum = getSemesterWeek(quickTargetDate, targetSemester, startOfWeek);
      const targetSessions = resolveActiveCourseSessionsForWeek(
        sourceCourses,
        [quickTargetDate],
        targetWeekNum,
        courseExceptions,
        targetSemester,
        semesters,
        startOfWeek,
      );
      const prevDayObj = quickTargetDate.subtract(1, 'day');
      const prevDateStr = prevDayObj.format('YYYY-MM-DD');
      const prevSemester = semesters
        ? resolveSemesterForWeek(semesters, prevDateStr, startOfWeek)
        : activeSemester;
      const prevWeekNum = getSemesterWeek(prevDayObj, prevSemester, startOfWeek);
      const prevOvernightSessions = resolveActiveCourseSessionsForWeek(
        sourceCourses,
        [prevDayObj],
        prevWeekNum,
        courseExceptions,
        prevSemester,
        semesters,
        startOfWeek,
      ).filter((session) => (
        isOvernightTimeRange(session.startTime, session.endTime)
        && parseTimeToMinutes(session.endTime) > 0
      ));
      activeSessions = [...targetSessions, ...prevOvernightSessions];
      const nonRecurring = allTasks.filter((item) => !item.deletedAt && item.dateMode !== 'recurring');
      const recurringForTarget = resolveTasksForDateRange(
        { tasks: allTasks, taskOccurrences },
        { startDate: prevDateStr, endDate: quickTargetDateStr, startOfWeek },
      );
      targetTasks = Array.from(
        new Map([...nonRecurring, ...recurringForTarget].map((item) => [item.id, item])).values(),
      );
    } else {
      activeSessions = [
        ...resolveActiveCourseSessionsForWeek(
          courses,
          weekDays,
          weekNum,
          courseExceptions,
          activeSemester,
          semesters,
          startOfWeek,
        ),
        ...prevWeekOvernightCourseSlots,
      ];
      targetTasks = allScheduleTasks;
    }
    const minStartMinutes = resolveQuickSlotMinStartMinutes({
      dateStr: quickTargetDateStr,
      logicalTodayStr,
      now: effectiveNow,
      startHour,
    });
    return findFirstAvailableSlot({
      dateStr: quickTargetDateStr,
      durationMinutes: duration,
      startHour,
      endHour,
      courseSessions: activeSessions,
      tasks: targetTasks,
      minStartMinutes,
    });
  }, [
    activeSemester,
    allCourses,
    allScheduleTasks,
    allTasks,
    courseExceptions,
    courses,
    effectiveNow,
    endHour,
    isQuickTargetLogicalToday,
    isViewingPastWeek,
    logicalTodayStr,
    prevWeekOvernightCourseSlots,
    quickTargetDate,
    quickTargetDateStr,
    semesters,
    startHour,
    startOfWeek,
    task,
    taskOccurrences,
    weekDays,
    weekNum,
  ]);

  useEffect(() => {
    setCourseNote(course?.note ?? '');
    setLinkedTaskId('');
  }, [course?.id, course?.note]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scheduleSaveSeqRef.current += 1;
      savingScheduleRef.current = false;
    };
  }, []);

  useEffect(() => {
    scheduleSaveSeqRef.current += 1;
    setTaskTitle(task?.title ?? '');
    setEditingField(null);
    setEndIs24Hour(false);
    setTimeEditError(null);
    savingScheduleRef.current = false;
    setSavingSchedule(false);
  }, [task?.id, task?.title]);

  const renderSummary = () => (
    <>
      <div className="cal-insp-eyebrow">
        {weekDays[0].format('M/D')} – {weekDays[6].format('M/D')} 排期汇总
      </div>
      <div className="cal-ov-stats">
        <div className="cal-ov-stat"><strong>{courseSlots.length}</strong><span>本周课节</span></div>
        <div className="cal-ov-stat"><strong>{summary.completed}/{summary.total}</strong><span>定时日程完成</span></div>
        <div className="cal-ov-stat"><strong>{(summary.totalMins / 60).toFixed(1)}h</strong><span>总排期</span></div>
      </div>
      <div className="cal-ov-block">
        <div className="cal-insp-eyebrow">每日时长分布</div>
        <div className="cal-ov-chart" role="img" aria-label="每日排期时长分布">
          {weekDays.map((day, index) => (
            <div
              key={day.format('YYYY-MM-DD')}
              className={`cal-ov-bar${day.isSame(logicalToday, 'day') ? ' is-today' : ''}`}
              title={`${WEEKDAY_LABELS[day.day()]}：${(summary.loads[index].minutes / 60).toFixed(1)} 小时`}
            >
              <span className="cal-ov-bar__val">{summary.loads[index].minutes ? (summary.loads[index].minutes / 60).toFixed(1) : '0'}</span>
              <span
                className="cal-ov-bar__fill"
                style={{ height: Math.max(4, Math.round((summary.loads[index].minutes / summary.peak) * 52)) }}
              />
              <span className="cal-ov-bar__label">{WEEKDAY_LABELS[day.day()].slice(1)}</span>
            </div>
          ))}
        </div>
        <div className="cal-ov-legend">
          <span>日均 {summary.averageHours.toFixed(1)} 小时</span>
          <span>{summary.peakValue > 0 ? `峰值 ${WEEKDAY_LABELS[weekDays[summary.peakIndex].day()]} ${(summary.peakValue / 60).toFixed(1)}h` : '本周暂无排期'}</span>
        </div>
      </div>
      <div className="cal-ov-block">
        <div className="cal-insp-eyebrow">本周分类时长</div>
        <div className="cal-ov-mix">
          {summary.mix.map((item) => {
            const percent = summary.totalMins > 0 ? Math.round((item.minutes / summary.totalMins) * 100) : 0;
            return (
              <div key={item.label} className="cal-ov-mix-row">
                <div className="cal-ov-mix-head">
                  <span>{item.label}</span>
                  <span>{(item.minutes / 60).toFixed(1)}h · {percent}%</span>
                </div>
                <div className="cal-ov-mix-track">
                  <div className="cal-ov-mix-fill" style={{ width: `${percent}%`, '--mix-color': item.color } as React.CSSProperties} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="cal-insp-actions cal-insp-actions--footer">
        <DSWeeklySummaryCard
          title="打开本周总结"
          subtitle="手写周回顾与 AI 复盘"
          size={20}
          aria-label="打开本周总结"
          data-testid="cal-insp-weekly-summary"
          onClick={onOpenWeeklyReview}
        />
        {onOpenAIAssistant ? (
          <DSGhostButton
            size="sm"
            icon={<FigmaIcon name="assistant" size={13} />}
            onClick={onOpenAIAssistant}
          >
            AI 分析本周
          </DSGhostButton>
        ) : null}
      </div>
    </>
  );

  const renderCourse = () => {
    if (!course) return renderSummary();
    const schedule = activeSchedule;
    const effectiveStartTime = modifyException?.newStartTime || schedule?.startTime;
    const effectiveEndTime = modifyException?.newEndTime || schedule?.endTime;
    const effectiveLocation = modifyException?.newLocation
      || noteException?.newLocation
      || schedule?.location
      || course.defaultLocation
      || '未填写';
    const weekStatusLabel = activeSemester
      ? (weekNum >= 1 && weekNum <= normalizeSemesterTotalWeeks(activeSemester.totalWeeks) ? `第 ${weekNum} 周` : '学期外')
      : '本周';
    const isRescheduledIntoThisWeek = Boolean(
      modifyException?.newDate
      && isValidCalendarDate(modifyException.newDate)
      && weekDateStrSet.has(modifyException.newDate),
    );
    const isMovedToOtherDate = Boolean(
      modifyException?.newDate
      && isValidCalendarDate(modifyException.newDate)
      && scheduleDate
      && modifyException.newDate !== scheduleDate.format('YYYY-MM-DD'),
    );
    const isScheduleActiveThisWeek = schedule
      ? (isCourseScheduleActiveInSemesterWeek(schedule, weekNum, activeSemester) || isRescheduledIntoThisWeek)
      : false;
    const scheduleStatusText = !isScheduleActiveThisWeek
      ? '本周无课'
      : skipException
        ? '已调休'
        : modifyException && effectiveStartTime && effectiveEndTime
          ? (isMovedToOtherDate
              ? `已调课（${modifyException.newDate!.slice(5).replace('-', '/')} ${formatCalendarTime(effectiveStartTime, timeFormat)}–${formatCalendarTime(effectiveEndTime, timeFormat)}）`
              : `已调课（${formatCalendarTime(effectiveStartTime, timeFormat)}–${formatCalendarTime(effectiveEndTime, timeFormat)}）`)
          : '正常行课';
    const scheduleLabel = schedule
      ? `每${WEEKDAY_LABELS[((schedule.dayOfWeek % 7) + 7) % 7]} · ${formatCalendarTime(effectiveStartTime ?? '', timeFormat)} – ${formatCalendarTime(effectiveEndTime ?? '', timeFormat)} · 第 ${schedule.startWeek}–${schedule.endWeek} 周`
      : '未设置上课时段';
    return (
      <>
        <div className="cal-insp-title-row">
          <div className="cal-insp-title">{course.name}</div>
          <div className="cal-insp-sub">{scheduleLabel}</div>
        </div>
        <button type="button" className="cal-cta" onClick={() => onStartFocusCourse(course)}>
          <FigmaIcon name="bolt" size={14} className="i" />
          开始专注
        </button>
        <div className="cal-props">
          <div className="cal-prop"><span className="cal-prop__label">地点</span><span className="cal-prop__value">{effectiveLocation}</span></div>
          <div className="cal-prop"><span className="cal-prop__label">教师</span><span className="cal-prop__value">{course.teacher || '未填写'}</span></div>
          <div className="cal-prop"><span className="cal-prop__label">全部时段</span><span className="cal-prop__value">{course.schedule.map((item) => `${WEEKDAY_LABELS[((item.dayOfWeek % 7) + 7) % 7]} ${formatCalendarTime(item.startTime, timeFormat)}`).join(' / ') || '未填写'}</span></div>
          <div className="cal-prop"><span className="cal-prop__label">{weekStatusLabel}</span><span className={`cal-prop__value${skipException || !isScheduleActiveThisWeek ? ' is-muted' : ''}`}>{scheduleStatusText}</span></div>
        </div>
        <div className="cal-insp-field">
          <label htmlFor={courseNoteId} className="cal-insp-eyebrow">课程长期备注</label>
          <textarea
            id={courseNoteId}
            value={courseNote}
            onChange={(event) => setCourseNote(event.target.value)}
            placeholder="记录该课程通用重点或长期要求"
          />
        </div>
        {noteException?.note ? (
          <div className="cal-insp-field">
            <span className="cal-insp-eyebrow">本节课堂备注</span>
            <div className="cal-insp-sub">{noteException.note}</div>
          </div>
        ) : null}
        <div className="cal-insp-field">
          <span className="cal-insp-eyebrow">关联任务（{linkedTasks.length}/3）</span>
          <div className="cal-course-tasks">
            {linkedTasks.length ? linkedTasks.map((item) => (
              <div key={item.id} className="cal-course-task-row">
                <span>{item.title}</span>
                <button
                  type="button"
                  className="cal-mini-btn"
                  aria-label="移除任务"
                  disabled={courseUpdating}
                  onClick={() => {
                    const existingIdSet = new Set(allTasks.map((t) => t.id));
                    if (onCoursePatch) {
                      void onCoursePatch(course.id, (latest) => ({
                        ...latest,
                        linkedTaskIds: (latest.linkedTaskIds ?? []).filter((id) => id !== item.id && existingIdSet.has(id)),
                      }));
                    } else {
                      onCourseUpdate({
                        ...course,
                        linkedTaskIds: (course.linkedTaskIds ?? []).filter((id) => id !== item.id && existingIdSet.has(id)),
                      });
                    }
                  }}
                >
                  移除
                </button>
              </div>
            )) : <span className="cal-insp-sub">暂无关联任务</span>}
          </div>
          {linkedTasks.length < 3 ? (
            <div className="cal-course-task-add">
              <select
                aria-label="选择要关联的任务"
                value={linkedTaskId}
                onChange={(event) => setLinkedTaskId(event.target.value)}
              >
                <option value="">选择要关联的任务（本周优先）</option>
                {availableLinkTasks.map((item) => (
                  <option key={item.id} value={item.id}>{item.title}</option>
                ))}
              </select>
              <button
                type="button"
                className="cal-mini-btn"
                disabled={!linkedTaskId || courseUpdating}
                onClick={() => {
                  if (!linkedTaskId) return;
                  const targetTaskId = linkedTaskId;
                  const existingIdSet = new Set(allTasks.map((t) => t.id));
                  const activeIdSet = new Set(allTasks.filter((t) => !t.deletedAt).map((t) => t.id));
                  setLinkedTaskId('');
                  if (onCoursePatch) {
                    void onCoursePatch(course.id, (latest) => {
                      const currentIds = (latest.linkedTaskIds ?? []).filter((id) => existingIdSet.has(id));
                      const activeCount = currentIds.filter((id) => activeIdSet.has(id)).length;
                      if (currentIds.includes(targetTaskId) || activeCount >= 3) {
                        return currentIds.length !== (latest.linkedTaskIds?.length ?? 0)
                          ? { ...latest, linkedTaskIds: currentIds }
                          : latest;
                      }
                      return { ...latest, linkedTaskIds: [...currentIds, targetTaskId] };
                    });
                  } else {
                    const currentIds = (course.linkedTaskIds ?? []).filter((id) => existingIdSet.has(id));
                    const activeCount = currentIds.filter((id) => activeIdSet.has(id)).length;
                    if (currentIds.includes(targetTaskId) || activeCount >= 3) {
                      return;
                    }
                    onCourseUpdate({
                      ...course,
                      linkedTaskIds: [...currentIds, targetTaskId],
                    });
                  }
                }}
              >
                添加
              </button>
            </div>
          ) : null}
        </div>
        <div className="cal-insp-actions">
          <button
            type="button"
            className="cal-mini-btn cal-mini-btn--primary"
            disabled={courseUpdating}
            onClick={() => {
              const trimmed = courseNote.trim();
              if (onCoursePatch) {
                void onCoursePatch(course.id, (latest) => (
                  (latest.note ?? '') === trimmed
                    ? latest
                    : { ...latest, note: trimmed }
                ));
              } else if ((course.note ?? '') !== trimmed) {
                onCourseUpdate({ ...course, note: trimmed });
              }
            }}
          >
            保存备注
          </button>
          <button type="button" className="cal-mini-btn" onClick={() => onCourseEdit(course)}>编辑课程</button>
          <button
            type="button"
            className="cal-mini-btn"
            disabled={
              !scheduleDate
              || !isScheduleActiveThisWeek
              || Boolean(
                scheduleDate && (
                  courseSkipPendingKeys?.has(`${course.id}::${scheduleDate.format('YYYY-MM-DD')}::${schedule?.startTime ?? ''}`)
                  || courseSkipPendingKeys?.has(`${course.id}::${scheduleDate.format('YYYY-MM-DD')}`)
                ),
              )
            }
            onClick={() => {
              if (!scheduleDate || !isScheduleActiveThisWeek) return;
              onToggleCourseSkip(
                course,
                scheduleDate.format('YYYY-MM-DD'),
                Boolean(skipException),
                skipException,
                schedule?.startTime,
              );
            }}
          >
            {skipException ? '恢复本周行课' : '本周调休'}
          </button>
          <button type="button" className="cal-mini-btn" onClick={() => onCourseDetail(course)}>完整详情</button>
        </div>
      </>
    );
  };

  const renderTask = () => {
    if (!task) return renderSummary();
    const isBacklog = !task.startTime;
    const isAllDayOnlyTask = Boolean(
      task.occurrenceMeta || task.dateMode === 'recurring' || task.dateMode === 'progress',
    );
    const dateStr = task.startDate || task.planDate;
    const isRecurringTemplate = task.dateMode === 'recurring' && !task.occurrenceMeta;
    const isRecurringOccurrence = Boolean(task.occurrenceMeta);
    const canEditSchedule = Boolean(onTaskDateTimeUpdate && !isRecurringTemplate);
    const activeLayer = layerOfTask(task);
    const timeSummaryText = task.startTime && task.endTime
      ? `${formatCalendarTime(task.startTime, timeFormat)}–${formatCalendarTime(task.endTime, timeFormat)}`
      : (task.startTime ? formatCalendarTime(task.startTime, timeFormat) : (isAllDayOnlyTask ? '全天' : '未定时'));

    const handleSaveDate = async () => {
      if (!dateDraft || !isValidCalendarDate(dateDraft)) {
        setTimeEditError('请选择有效日期');
        return;
      }
      if (!onTaskDateTimeUpdate || savingScheduleRef.current) return;
      const saveSeq = ++scheduleSaveSeqRef.current;
      savingScheduleRef.current = true;
      setSavingSchedule(true);
      try {
        const res = await onTaskDateTimeUpdate(task, { date: dateDraft });
        if (res !== false && mountedRef.current && saveSeq === scheduleSaveSeqRef.current) {
          setEditingField(null);
          setTimeEditError(null);
        }
      } finally {
        if (mountedRef.current && saveSeq === scheduleSaveSeqRef.current) {
          savingScheduleRef.current = false;
          setSavingSchedule(false);
        }
      }
    };

    const handleSaveTime = async () => {
      const startMin = parseTimeToMinutesStrict(startTimeDraft);
      const effectiveEndTime = endIs24Hour ? '24:00' : endTimeDraft;
      const endMin = endIs24Hour ? 1440 : parseTimeToMinutesStrict(endTimeDraft);
      if (!startTimeDraft || (!endIs24Hour && !endTimeDraft) || startMin === null || endMin === null || startMin >= 1440) {
        setTimeEditError('请填写完整的开始和结束时间');
        return;
      }
      if (endMin === startMin) {
        setTimeEditError('结束时间不能与开始时间相同');
        return;
      }
      const durationMinutes = endMin < startMin
        ? (1440 - startMin) + endMin
        : endMin - startMin;
      if (durationMinutes < 15) {
        setTimeEditError('任务时长需至少 15 分钟');
        return;
      }
      if (!onTaskDateTimeUpdate || savingScheduleRef.current) return;
      const saveSeq = ++scheduleSaveSeqRef.current;
      savingScheduleRef.current = true;
      setSavingSchedule(true);
      try {
        const res = await onTaskDateTimeUpdate(task, {
          date: dateStr || logicalTodayStr,
          startTime: startTimeDraft,
          endTime: effectiveEndTime,
        });
        if (res !== false && mountedRef.current && saveSeq === scheduleSaveSeqRef.current) {
          setEditingField(null);
          setEndIs24Hour(false);
          setTimeEditError(null);
        }
      } finally {
        if (mountedRef.current && saveSeq === scheduleSaveSeqRef.current) {
          savingScheduleRef.current = false;
          setSavingSchedule(false);
        }
      }
    };
    const sceneChips: Array<{ key: TaskScene; layer: CalendarLayerKey; label: string }> = [
      { key: 'study', layer: 'study', label: '学习' },
      { key: 'internship', layer: 'work', label: '工作' },
      { key: 'life', layer: 'life', label: '生活' },
    ];
    return (
      <>
        <div className="cal-insp-title-row">
          <input
            className="cal-insp-title-input"
            value={taskTitle}
            aria-label="日程标题"
            onChange={(event) => setTaskTitle(event.target.value)}
            onBlur={() => {
              if (skipTitleBlurRef.current) {
                skipTitleBlurRef.current = false;
                return;
              }
              const nextTitle = taskTitle.trim();
              if (nextTitle && nextTitle !== task.title) onTaskRename(task, nextTitle);
              else setTaskTitle(task.title);
            }}
            onKeyDown={(event) => {
              if (isImeComposingEvent(event)) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                skipTitleBlurRef.current = true;
                setTaskTitle(task.title);
                event.currentTarget.blur();
              }
            }}
          />
          <div className="cal-insp-sub">
            <span>{sceneLabel(task)}</span>
            <span aria-hidden="true">·</span>
            {isBacklog ? (
              <span>{`预计 ${task.estimatedTime || DEFAULT_CALENDAR_TASK_MINUTES} 分钟`}</span>
            ) : (
              <>
                <span data-testid="cal-insp-task-date">{dateStr || '未排期'}</span>
                {task.startTime && task.endTime ? (
                  <DSTimeDivider
                    size={12}
                    start={formatCalendarTime(task.startTime, timeFormat)}
                    end={formatCalendarTime(task.endTime, timeFormat)}
                    data-testid="cal-insp-task-time"
                  />
                ) : (
                  <span>{task.startTime ? formatCalendarTime(task.startTime, timeFormat) : ''}</span>
                )}
              </>
            )}
          </div>
        </div>
        <button type="button" className="cal-cta" onClick={() => onStartFocus(task)}>
          <FigmaIcon name="bolt" size={14} className="i" />
          开始专注
        </button>
        <div className="cal-props">
          <div className="cal-prop">
            <span className="cal-prop__label">分类</span>
            <span className="cal-scene-chips">
              {sceneChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  className={`cal-scene-chip${activeLayer === chip.layer ? ' is-on' : ''}`}
                  style={{ '--chip-color': SCENE_COLOR[chip.key] } as React.CSSProperties}
                  onClick={() => onTaskSceneChange(task, chip.key)}
                >
                  {chip.label}
                </button>
              ))}
            </span>
          </div>
          <div className="cal-prop"><span className="cal-prop__label">预计</span><span className="cal-prop__value">{task.estimatedTime || DEFAULT_CALENDAR_TASK_MINUTES} 分钟</span></div>
          <div className="cal-prop"><span className="cal-prop__label">已投入</span><span className={`cal-prop__value${task.timeSpent ? '' : ' is-muted'}`}>{task.timeSpent || 0} 分钟</span></div>
          <div className="cal-prop"><span className="cal-prop__label">优先级</span><span className="cal-prop__value">{QUADRANT_LABELS[task.quadrant ?? 'q3']}</span></div>
          {editingField === 'date' ? (
            <div className="cal-prop-edit" data-testid="cal-insp-date-editor">
              <DatePicker
                size="small"
                allowClear={false}
                value={dateDraft && isValidCalendarDate(dateDraft) ? dayjs(dateDraft) : null}
                aria-label="选择日程日期"
                classNames={{ popup: { root: paperFloatingPanelClassNames.datePicker } }}
                onChange={(nextDate) => {
                  setDateDraft(nextDate ? nextDate.format('YYYY-MM-DD') : '');
                  setTimeEditError(null);
                }}
              />
              <button
                type="button"
                className="cal-mini-btn cal-mini-btn--primary"
                disabled={savingSchedule}
                onClick={() => void handleSaveDate()}
              >
                保存
              </button>
              <button
                type="button"
                className="cal-mini-btn"
                disabled={savingSchedule}
                onClick={() => {
                  setEditingField(null);
                  setTimeEditError(null);
                }}
              >
                取消
              </button>
              {timeEditError ? <span className="cal-prop-edit__error" role="alert">{timeEditError}</span> : null}
            </div>
          ) : (
            <button
              type="button"
              className="cal-prop"
              data-testid="cal-insp-date-btn"
              disabled={!canEditSchedule}
              title={canEditSchedule ? '点击修改日期' : undefined}
              onClick={() => {
                setDateDraft(dateStr || logicalTodayStr);
                setTimeEditError(null);
                setEditingField('date');
              }}
            >
              <span className="cal-prop__label">日期</span>
              <span className="cal-prop__value">{dateStr || '未排期'}</span>
            </button>
          )}
          {editingField === 'time' ? (
            <div className="cal-prop-edit" data-testid="cal-insp-time-editor">
              <div className="cal-prop-edit__time">
                <input
                  type="time"
                  className="cal-prop-edit__input"
                  aria-label="开始时间"
                  value={startTimeDraft}
                  onChange={(event) => {
                    setStartTimeDraft(event.target.value);
                    setTimeEditError(null);
                  }}
                />
                <span aria-hidden="true">–</span>
                <input
                  type="time"
                  className="cal-prop-edit__input"
                  aria-label="结束时间"
                  value={endTimeDraft}
                  onChange={(event) => {
                    setEndIs24Hour(false);
                    setEndTimeDraft(event.target.value);
                    setTimeEditError(null);
                  }}
                />
                {(() => {
                  const clockRangeInfo = classifyCrossDayClockRange(
                    startTimeDraft,
                    endIs24Hour ? '24:00' : endTimeDraft,
                    dayStartHour ?? 0,
                  );
                  if (!clockRangeInfo.isOvernight && !clockRangeInfo.crossesLogicalDayBoundary) {
                    return null;
                  }
                  return (
                    <span
                      data-testid="cal-insp-cross-day-badge"
                      style={{
                        fontSize: 11,
                        padding: '1px 5px',
                        borderRadius: 4,
                        background: 'var(--lm-paper-accent-soft)',
                        color: 'var(--lm-paper-accent-strong)',
                        flexShrink: 0,
                      }}
                    >
                      {clockRangeInfo.isOvernight ? '次日' : '跨换日点'}
                    </span>
                  );
                })()}
              </div>
              <div style={{ inlineSize: '100%' }}>
                <DSCheckbox
                  checked={endIs24Hour}
                  disabled={savingSchedule}
                  data-testid="cal-insp-end-24-checkbox"
                  onChange={(checked) => {
                    setEndIs24Hour(checked);
                    if (checked) {
                      setEndTimeDraft('23:59');
                    }
                    setTimeEditError(null);
                  }}
                >
                  结束为 24:00
                </DSCheckbox>
              </div>
              <button
                type="button"
                className="cal-mini-btn cal-mini-btn--primary"
                disabled={savingSchedule}
                onClick={() => void handleSaveTime()}
              >
                保存
              </button>
              <button
                type="button"
                className="cal-mini-btn"
                disabled={savingSchedule}
                onClick={() => {
                  setEditingField(null);
                  setEndIs24Hour(false);
                  setTimeEditError(null);
                }}
              >
                取消
              </button>
              {timeEditError ? <span className="cal-prop-edit__error" role="alert">{timeEditError}</span> : null}
            </div>
          ) : (
            <button
              type="button"
              className="cal-prop"
              data-testid="cal-insp-time-btn"
              disabled={!canEditSchedule}
              title={canEditSchedule ? '点击修改时间段' : undefined}
              onClick={() => {
                const isEnd24 = task.endTime === '24:00';
                setStartTimeDraft(task.startTime || '09:00');
                const normalizedEnd = isEnd24 ? '23:59' : task.endTime;
                const fallbackDuration = typeof task.estimatedTime === 'number' && task.estimatedTime > 0
                  ? task.estimatedTime
                  : 60;
                setEndTimeDraft(
                  normalizedEnd
                  || (task.startTime ? computeWrappedEndTime(task.startTime, fallbackDuration) : '10:00'),
                );
                setEndIs24Hour(isEnd24);
                setTimeEditError(null);
                setEditingField('time');
              }}
            >
              <span className="cal-prop__label">时段</span>
              <span className={`cal-prop__value${task.startTime ? '' : ' is-muted'}`}>{timeSummaryText}</span>
            </button>
          )}
          <div className="cal-prop"><span className="cal-prop__label">状态</span><span className="cal-prop__value">{task.status === 'completed' ? '已完成' : '待完成'}</span></div>
        </div>
        <div className="cal-insp-actions">
          {isBacklog ? (
            quickSlot ? (
              <button
                type="button"
                className="cal-mini-btn cal-mini-btn--primary"
                disabled={Boolean(quickSchedulingIds?.has(task.id))}
                onClick={() => onQuickSchedule(task)}
              >
                {isViewingPastWeek && isQuickTargetLogicalToday
                  ? `排入今天 ${formatCalendarTime(quickSlot.start, timeFormat)}–${formatCalendarTime(quickSlot.end, timeFormat)}`
                  : `排入 ${quickSlot.date.slice(5).replace('-', '/')} ${formatCalendarTime(quickSlot.start, timeFormat)}–${formatCalendarTime(quickSlot.end, timeFormat)}`}
              </button>
            ) : (
              <button
                type="button"
                className="cal-mini-btn"
                disabled={Boolean(quickSchedulingIds?.has(task.id))}
                onClick={() => onQuickSchedule(task)}
              >
                {isQuickTargetLogicalToday ? '今日剩余时段已排满' : '当日已排满'}
              </button>
            )
          ) : (
            <button type="button" className="cal-mini-btn cal-mini-btn--primary" onClick={() => onTaskEdit(task)}>编辑任务</button>
          )}
          <button type="button" className="cal-mini-btn" onClick={() => onTaskCheck(task.id, task.status !== 'completed')}>
            {task.status === 'completed' ? '标为未完成' : '标记完成'}
          </button>
          {!isBacklog ? (
            <button
              type="button"
              className="cal-mini-btn"
              title={isAllDayOnlyTask ? '清除具体时段，放入全天行' : undefined}
              onClick={() => onTaskUnslot(task)}
            >
              {isAllDayOnlyTask ? '设为全天' : '移回待排'}
            </button>
          ) : null}
          {isBacklog ? <button type="button" className="cal-mini-btn" onClick={() => onTaskEdit(task)}>编辑任务</button> : null}
          <button type="button" className="cal-mini-btn" onClick={() => onTaskOpen(task)}>完整详情</button>
          {onOpenTaskInManager ? (
            <button
              type="button"
              className="cal-mini-btn"
              data-testid="cal-insp-open-in-manager"
              onClick={() => onOpenTaskInManager(task.occurrenceMeta?.taskId ?? task.id)}
            >
              去任务管理
            </button>
          ) : null}
          {onTaskDelete ? (
            <Popconfirm
              title={isRecurringOccurrence ? '确定跳过此次重复日程吗？' : '确定删除该日程吗？'}
              okText={isRecurringOccurrence ? '跳过此次' : '删除'}
              cancelText="取消"
              okButtonProps={{ danger: true }}
              classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
              onConfirm={() => onTaskDelete(task)}
            >
              <button
                type="button"
                className="cal-mini-btn cal-mini-btn--danger"
                data-testid="cal-insp-delete-task"
              >
                {isRecurringOccurrence ? '跳过此次' : '删除日程'}
              </button>
            </Popconfirm>
          ) : null}
        </div>
      </>
    );
  };

  return (
    <aside
      className={`cal-inspector${open ? ' is-open' : ''}`}
      id="cal-inspector"
      aria-label="日程详情"
      aria-hidden={!open}
      inert={!open}
      style={inspectorColor ? ({ '--ev-color': inspectorColor } as React.CSSProperties) : undefined}
    >
      <header className="cal-insp-head">
        <span className="cal-insp-kind" id="cal-insp-kind">
          {course
            ? '课程详情'
            : task
              ? (task.startTime
                  ? '已排时段'
                  : (task.occurrenceMeta || task.dateMode === 'recurring' || task.dateMode === 'progress'
                      ? '全天事项'
                      : '待排任务'))
              : '本周概览'}
        </span>
        <button type="button" className="cal-icon-btn" id="cal-insp-close-btn" aria-label="收起面板" title="收起面板" onClick={onClose}>
          <FigmaIcon name="close" size={15} className="i" />
        </button>
      </header>
      <div className="cal-insp-body scroll-hint-y" id="cal-insp-body">
        {selected.type === 'course' ? renderCourse() : selected.type === 'task' ? renderTask() : renderSummary()}
      </div>
    </aside>
  );
};

export default CalendarInspector;
