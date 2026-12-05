import React, { useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import type { Course, CourseSchedule, DBData, Task } from '../../../../types';
import { resolveTasksForDateRange } from '../../../../services/recurringTasks';
import { getSemesterWeek, getWeekRange, isCourseActiveInWeek } from '../../utils';

dayjs.extend(isoWeek);

const HOUR_HEIGHT = 52;
const GUTTER_WIDTH = 56;
const SNAP_MINUTES = 15;
const PROTOTYPE_START_HOUR = 8;
const PROTOTYPE_END_HOUR = 22;
const TASK_DRAG_MIME = 'application/x-lifemanager-task';

type CalendarLayerKey = 'courses' | 'study' | 'work' | 'life';

type CalendarSelection = {
  type: 'course' | 'task';
  id: string;
  scheduleId?: string;
};

type QuickComposer = {
  kind: 'timed' | 'allday';
  date: string;
  startMin?: number;
  endMin?: number;
};

type LayeredTask = Task & { layerKey: CalendarLayerKey };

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
};

const parseMinutes = (value: string): number => {
  const [hour, minute] = value.split(':').map(Number);
  return (hour * 60) + minute;
};

const formatMinutes = (value: number): string => {
  const safe = Math.max(0, Math.min((23 * 60) + 59, Math.round(value)));
  const hour = Math.floor(safe / 60);
  const minute = safe % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
};

const snapMinutes = (value: number): number => Math.round(value / SNAP_MINUTES) * SNAP_MINUTES;
const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const layerOfTask = (task: Task): CalendarLayerKey => {
  if (task.scene === 'study') return 'study';
  if (task.scene === 'internship' || task.scene === 'club') return 'work';
  return 'life';
};

const sceneColor = (task: Task): string => {
  if (task.color) return task.color;
  const layer = layerOfTask(task);
  if (layer === 'study') return '#2a8851';
  if (layer === 'work') return '#1688be';
  return '#5e6c7d';
};

const layoutItems = (items: BlockItem[]): BlockItem[] => {
  const sorted = items.slice().sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const clusters: Array<{ end: number; items: BlockItem[] }> = [];
  let cluster: { end: number; items: BlockItem[] } | null = null;

  sorted.forEach((item) => {
    if (!cluster || item.startMin >= cluster.end) {
      cluster = { end: item.endMin, items: [] };
      clusters.push(cluster);
    }
    cluster.items.push(item);
    cluster.end = Math.max(cluster.end, item.endMin);
  });

  clusters.forEach((group) => {
    const columnEnds: number[] = [];
    group.items.forEach((item) => {
      let column = columnEnds.findIndex((end) => end <= item.startMin);
      if (column === -1) {
        columnEnds.push(item.endMin);
        column = columnEnds.length - 1;
      } else {
        columnEnds[column] = item.endMin;
      }
      item.col = column;
    });
    group.items.forEach((item) => {
      item.colCount = columnEnds.length;
    });
  });

  return sorted;
};

const taskMatchesDate = (task: Task, date: string): boolean => {
  if (task.dateMode === 'range' && task.startDate && task.endDate) {
    return date >= task.startDate && date <= task.endDate;
  }
  return (task.startDate || task.planDate) === date;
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
  hiddenLayers = [],
  showTasks = true,
  onCreateRange,
  onCreateAllDay,
  onQuickCreate,
  selected = null,
}) => {
  const [expandedDays, setExpandedDays] = useState<Set<string>>(() => new Set());
  const [now, setNow] = useState(() => dayjs());
  const [draftGhost, setDraftGhost] = useState<{ date: string; start: number; end: number } | null>(null);
  const [dropGhost, setDropGhost] = useState<{ date: string; start: number; end: number; title: string } | null>(null);
  const [composer, setComposer] = useState<QuickComposer | null>(null);
  const [composerTitle, setComposerTitle] = useState('');
  const [isWeekEntering, setIsWeekEntering] = useState(false);
  const [resizingPreview, setResizingPreview] = useState<{ taskId: string; startMin: number; endMin: number } | null>(null);
  const composerClosingRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(dayjs()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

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
      isToday: day.isSame(now, 'day'),
      isWeekend: jsDay === 0 || jsDay === 6,
    };
  }), [startOfWeek, now]);

  useEffect(() => {
    setIsWeekEntering(true);
    const timer = window.setTimeout(() => setIsWeekEntering(false), 220);
    return () => window.clearTimeout(timer);
  }, [startOfWeekKey]);

  const currentSemester = useMemo(() => (
    data.semesters.find((semester) => semester.isCurrent) || data.semesters[0]
  ), [data.semesters]);
  const weekNumber = useMemo(() => getSemesterWeek(startOfWeek, currentSemester, weekStartDay), [startOfWeek, currentSemester, weekStartDay]);

  const visibleLayers = useMemo(() => new Set(
    (['courses', 'study', 'work', 'life'] as CalendarLayerKey[]).filter((key) => !hiddenLayers.includes(key)),
  ), [hiddenLayers]);

  const tasksInWeek = useMemo(() => {
    if (!showTasks) return [];
    const startStr = startOfWeek.format('YYYY-MM-DD');
    const endStr = startOfWeek.add(6, 'day').format('YYYY-MM-DD');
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
    const recurring = resolveTasksForDateRange(data, { startDate: startStr, endDate: endStr });
    return [...baseTasks, ...recurring].filter((task) => visibleLayers.has(layerOfTask(task)));
  }, [data, startOfWeek, showTasks, visibleLayers]);

  const timedTasks = useMemo(() => tasksInWeek.filter((task) => Boolean(task.startTime)), [tasksInWeek]);
  const allDayTasks = useMemo(() => tasksInWeek.filter((task) => !task.startTime), [tasksInWeek]);

  const courseItems = useMemo(() => {
    if (!visibleLayers.has('courses')) return [];
    return data.courses.flatMap((course) => (
      course.deletedAt ? [] : course.schedule
        .filter((schedule) => !currentSemester || isCourseActiveInWeek(schedule, weekNumber))
        .map((schedule) => ({ course, schedule }))
    ));
  }, [data.courses, currentSemester, weekNumber, visibleLayers]);

  const minutesFromY = (lane: HTMLElement, clientY: number): number => {
    const rect = lane.getBoundingClientRect();
    const y = clamp(clientY - rect.top, 0, rect.height);
    return (startHour * 60) + ((y / HOUR_HEIGHT) * 60);
  };

  const handleLaneDrop = (event: React.DragEvent<HTMLDivElement>, dateStr: string) => {
    event.preventDefault();
    setDropGhost(null);
    event.currentTarget.classList.remove('is-drop-target');
    const raw = event.dataTransfer.getData(TASK_DRAG_MIME) || event.dataTransfer.getData('text/plain');
    if (!raw) return;
    let payload: { taskId?: string; duration?: number } | null = null;
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = { taskId: raw };
    }
    const taskId = payload?.taskId;
    if (!taskId) return;
    const duration = clamp(snapMinutes(Number(payload?.duration) || 45), 15, 240);
    const anchor = snapMinutes(minutesFromY(event.currentTarget, event.clientY));
    const start = clamp(anchor, startHour * 60, (endHour * 60) - duration);
    const end = start + duration;
    if (onTaskMove) {
      onTaskMove(taskId, dateStr, formatMinutes(start), formatMinutes(end));
    } else {
      onTaskDrop(taskId, dateStr, formatMinutes(start));
    }
  };

  const handleLaneDragOver = (event: React.DragEvent<HTMLDivElement>, dateStr: string) => {
    const types = Array.from(event.dataTransfer.types);
    if (!types.includes(TASK_DRAG_MIME) && !types.includes('text/plain')) return;
    event.preventDefault();
    event.currentTarget.classList.add('is-drop-target');
    let duration = 45;
    let title = '任务';
    try {
      const payload = JSON.parse(event.dataTransfer.getData(TASK_DRAG_MIME));
      duration = clamp(snapMinutes(Number(payload.duration) || 45), 15, 240);
      title = payload.title || title;
    } catch {
      // 拖拽数据在 dragover 阶段可能不可读，使用默认值。
    }
    const anchor = snapMinutes(minutesFromY(event.currentTarget, event.clientY));
    const start = clamp(anchor, startHour * 60, (endHour * 60) - duration);
    setDropGhost({ date: dateStr, start, end: start + duration, title });
  };

  const handleLanePointerDown = (event: React.PointerEvent<HTMLDivElement>, dateStr: string) => {
    if (event.button !== 0) return;
    if (!onCreateRange && !onQuickCreate) return;
    const target = event.target as HTMLElement;
    if (target.closest('.cal-event-block, .cal-ghost, .cal-composer')) return;

    const lane = event.currentTarget;
    const originY = event.clientY;
    const anchor = snapMinutes(minutesFromY(lane, event.clientY));
    let drafting = false;
    let currentDraft: { start: number; end: number } | null = null;

    const onMove = (moveEvent: PointerEvent) => {
      if (!drafting && Math.abs(moveEvent.clientY - originY) < 6) return;
      drafting = true;
      const current = snapMinutes(minutesFromY(lane, moveEvent.clientY));
      const start = clamp(Math.min(anchor, current), startHour * 60, (endHour * 60) - SNAP_MINUTES);
      const end = clamp(Math.max(anchor, current), start + SNAP_MINUTES, endHour * 60);
      currentDraft = { start, end };
      setDraftGhost({ date: dateStr, start, end });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (drafting && currentDraft) {
        if (onQuickCreate) {
          composerClosingRef.current = false;
          setComposer({ kind: 'timed', date: dateStr, startMin: currentDraft.start, endMin: currentDraft.end });
          setComposerTitle('');
        } else {
          onCreateRange?.(dateStr, formatMinutes(currentDraft.start), formatMinutes(currentDraft.end));
        }
      }
      setDraftGhost(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  };

  const openAllDayComposer = (dateStr: string) => {
    if (!onQuickCreate) {
      onCreateAllDay?.(dateStr);
      return;
    }
    composerClosingRef.current = false;
    setComposer({ kind: 'allday', date: dateStr });
    setComposerTitle('');
  };

  const closeComposer = () => {
    composerClosingRef.current = true;
    setComposer(null);
    setComposerTitle('');
  };

  const commitComposer = async () => {
    if (!composer || composerClosingRef.current) return;
    composerClosingRef.current = true;
    const activeComposer = composer;
    const title = composerTitle.trim();
    setComposer(null);
    setComposerTitle('');
    if (!title) {
      return;
    }
    if (onQuickCreate) {
      await onQuickCreate({
        title,
        date: activeComposer.date,
        startTime: activeComposer.kind === 'timed' && typeof activeComposer.startMin === 'number'
          ? formatMinutes(activeComposer.startMin)
          : undefined,
        endTime: activeComposer.kind === 'timed' && typeof activeComposer.endMin === 'number'
          ? formatMinutes(activeComposer.endMin)
          : undefined,
      });
    } else if (activeComposer.kind === 'timed' && typeof activeComposer.startMin === 'number' && typeof activeComposer.endMin === 'number') {
      onCreateRange?.(activeComposer.date, formatMinutes(activeComposer.startMin), formatMinutes(activeComposer.endMin));
    } else {
      onCreateAllDay?.(activeComposer.date);
    }
  };

  const startResize = (
    event: React.PointerEvent<HTMLSpanElement>,
    task: Task,
    direction: 'top' | 'bottom',
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (!onTaskResize || !task.startTime) return;
    const originY = event.clientY;
    const start0 = parseMinutes(task.startTime);
    const end0 = task.endTime ? parseMinutes(task.endTime) : start0 + 60;
    let nextStart = start0;
    let nextEnd = end0;
    document.body.classList.add('is-cal-resizing');
    setResizingPreview({ taskId: task.id, startMin: start0, endMin: end0 });

    const onMove = (moveEvent: PointerEvent) => {
      const delta = snapMinutes(((moveEvent.clientY - originY) / HOUR_HEIGHT) * 60);
      if (direction === 'top') {
        nextStart = clamp(start0 + delta, startHour * 60, end0 - SNAP_MINUTES);
      } else {
        nextEnd = clamp(end0 + delta, start0 + SNAP_MINUTES, endHour * 60);
      }
      setResizingPreview({ taskId: task.id, startMin: nextStart, endMin: nextEnd });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.classList.remove('is-cal-resizing');
      setResizingPreview(null);
      onTaskResize(task.id, formatMinutes(nextStart), formatMinutes(nextEnd));
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  };

  const nowMinutes = (now.hour() * 60) + now.minute();
  const showNow = nowMinutes >= startHour * 60 && nowMinutes <= endHour * 60;
  const nowTop = ((nowMinutes - (startHour * 60)) / 60) * HOUR_HEIGHT;

  return (
    <div className={`cal-grid-inner${isWeekEntering ? ' is-week-in' : ''}`} data-testid="week-view-shell">
      <div className="cal-sticky-container">
        <div className="cal-week-head" data-testid="week-view-header-days">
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

        <div className="cal-allday-strip" data-testid="week-view-all-day-row">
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
                onDragOver={(event) => {
                  if (Array.from(event.dataTransfer.types).includes(TASK_DRAG_MIME)) event.preventDefault();
                }}
                onDrop={(event) => {
                  const raw = event.dataTransfer.getData(TASK_DRAG_MIME) || event.dataTransfer.getData('text/plain');
                  if (!raw) return;
                  event.preventDefault();
                  try {
                    const payload = JSON.parse(raw);
                    onTaskDrop(payload.taskId, day.dateStr);
                  } catch {
                    onTaskDrop(raw, day.dateStr);
                  }
                }}
              >
                {visibleTasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    className={`cal-allpill${task.status === 'completed' ? ' is-completed' : ''}`}
                    style={{ '--ev-color': sceneColor(task) } as React.CSSProperties}
                    title={task.title}
                    onClick={() => onTaskClick(task)}
                  >
                    <span>{task.title}</span>
                  </button>
                ))}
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
                        <svg className="i" viewBox="0 0 96 96" aria-hidden="true" focusable="false"><path d="M30 60L48 40L66 60" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" /></svg>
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
                  +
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
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void commitComposer();
                        }
                        if (event.key === 'Escape') {
                          event.preventDefault();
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

      <div className="cal-time-body" style={{ height: (endHour - startHour) * HOUR_HEIGHT }}>
        <div className="cal-hours-col">
          {Array.from({ length: endHour - startHour + 1 }, (_, index) => startHour + index).map((hour) => (
            <span
              key={hour}
              className="cal-hour-label"
              style={{ top: hour === endHour ? ((hour - startHour) * HOUR_HEIGHT) - 12 : ((hour - startHour) * HOUR_HEIGHT) + 5 }}
            >
              {String(hour).padStart(2, '0')}:00
            </span>
          ))}
          {showNow ? (
            <span className="cal-now-pill" style={{ top: nowTop }}>{now.format('HH:mm')}</span>
          ) : null}
        </div>

        <div className="cal-days-overlay">
          {days.map((day) => {
            const dayTasks = timedTasks.filter((task) => taskMatchesDate(task, day.dateStr));
            const items: BlockItem[] = [];

            courseItems.forEach(({ course, schedule }) => {
              const scheduleIso = schedule.dayOfWeek;
              if (scheduleIso !== day.isoDay) return;
              const exception = (data.courseExceptions || []).find((item) => (
                !item.deletedAt
                && item.courseId === course.id
                && item.originalDate === day.dateStr
              ));
              if (exception?.type === 'cancel') return;
              const startTime = exception?.type === 'modify' && exception.newStartTime
                ? exception.newStartTime
                : schedule.startTime;
              const endTime = exception?.type === 'modify' && exception.newEndTime
                ? exception.newEndTime
                : schedule.endTime;
              items.push({
                kind: 'course',
                id: `${course.id}-${schedule.startTime}-${schedule.dayOfWeek}`,
                title: course.name,
                color: course.color || '#5B8DEF',
                startMin: parseMinutes(startTime),
                endMin: parseMinutes(endTime),
                sub: exception?.newLocation || schedule.location || course.defaultLocation || '',
                weekTag: schedule.weekType === 'odd' ? '单周' : schedule.weekType === 'even' ? '双周' : '',
                course,
                schedule,
                date: day.dateStr,
                col: 0,
                colCount: 1,
              });
            });

            dayTasks.forEach((task) => {
              const isResizing = resizingPreview?.taskId === task.id;
              const startMin = isResizing ? resizingPreview.startMin : parseMinutes(task.startTime || '09:00');
              const endMin = isResizing
                ? resizingPreview.endMin
                : task.endTime
                  ? parseMinutes(task.endTime)
                  : startMin + (task.estimatedTime && task.estimatedTime > 0 ? task.estimatedTime : 60);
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

            const gridStart = startHour * 60;
            const gridEnd = endHour * 60;
            const visibleItems = items
              .filter((item) => item.endMin > gridStart && item.startMin < gridEnd)
              .map((item) => ({
                ...item,
                startMin: Math.max(gridStart, item.startMin),
                endMin: Math.min(gridEnd, item.endMin),
              }));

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
                {showNow && day.isToday ? (
                  <div className="cal-now-line" style={{ top: nowTop }} data-testid="calendar-paper-current-time" />
                ) : null}
                {showNow && !day.isToday ? (
                  <div className="cal-now-ghost" style={{ top: nowTop }} />
                ) : null}

                {layoutItems(visibleItems).map((item) => {
                  const height = Math.max(20, ((item.endMin - item.startMin) / 60) * HOUR_HEIGHT);
                  const width = 100 / item.colCount;
                  const left = width * item.col;
                  const duration = item.endMin - item.startMin;
                  const compact = item.kind === 'task' && duration <= 45 && height >= 26;
                  const micro = height < 26;
                  const completed = item.task?.status === 'completed';
                  const gap = item.colCount > 1 ? 3 : 4;
                  const style = {
                    top: ((item.startMin - (startHour * 60)) / 60) * HOUR_HEIGHT,
                    height,
                    '--ev-color': item.color,
                    left: `calc(${left}% + 1.5px)`,
                    width: `calc(${width}% - ${gap}px)`,
                  } as React.CSSProperties & { '--ev-color': string };

                  const handleBlockClick = () => {
                    if (item.kind === 'course' && item.course && item.schedule) {
                      onCourseClick(item.course, item.schedule, day.dateStr);
                    } else if (item.task) {
                      onTaskClick(item.task);
                    }
                  };
                  const isSelected = Boolean(selected) && (
                    (item.kind === 'course'
                      && selected?.type === 'course'
                      && selected.id === item.course?.id
                      && (!selected.scheduleId || selected.scheduleId === item.schedule?.id))
                    || (item.kind === 'task' && selected?.type === 'task' && selected.id === item.task?.id)
                  );

                  return (
                    <div
                      key={item.id}
                      className={[
                        'cal-event-block',
                        item.kind === 'course' ? 'is-course' : 'is-event',
                        compact ? 'is-compact' : '',
                        micro ? 'is-micro' : '',
                        completed ? 'is-completed' : '',
                        isSelected ? 'is-selected' : '',
                      ].filter(Boolean).join(' ')}
                      style={style}
                      role="button"
                      tabIndex={0}
                      aria-label={`${item.title}，${formatMinutes(item.startMin)} 到 ${formatMinutes(item.endMin)}`}
                      draggable={item.kind === 'task'}
                      onDragStart={(event) => {
                        if (item.kind !== 'task' || !item.task) return;
                        const duration = Math.max(15, item.endMin - item.startMin);
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData(TASK_DRAG_MIME, JSON.stringify({
                          taskId: item.task.id,
                          duration,
                          title: item.task.title,
                        }));
                        event.dataTransfer.setData('text/plain', item.task.id);
                        event.currentTarget.classList.add('is-dragging-ev');
                      }}
                      onDragEnd={(event) => event.currentTarget.classList.remove('is-dragging-ev')}
                      onClick={handleBlockClick}
                      onDoubleClick={() => {
                        if (item.task) onTaskEdit?.(item.task);
                      }}
                      onKeyDown={(event) => {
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
                          {item.colCount === 1 ? <span className="cal-ev__meta">{formatMinutes(item.startMin)}</span> : null}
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
                          </span>
                          <span className="cal-ev__meta">{formatMinutes(item.startMin)} – {formatMinutes(item.endMin)}</span>
                          {item.kind === 'course' && item.sub && height >= 52 ? <span className="cal-ev__room">{item.sub}</span> : null}
                        </>
                      )}

                      {item.task ? (
                        <>
                          <span
                            className="cal-ev__resize"
                            data-resize="top"
                            onPointerDown={(event) => startResize(event, item.task as Task, 'top')}
                          />
                          <span
                            className="cal-ev__resize"
                            data-resize="bottom"
                            onPointerDown={(event) => startResize(event, item.task as Task, 'bottom')}
                          />
                        </>
                      ) : null}
                    </div>
                  );
                })}

                {composer?.kind === 'timed' && composer.date === day.dateStr ? (
                  <div
                    className="cal-composer"
                    style={{
                      top: (((composer.startMin ?? 0) - (startHour * 60)) / 60) * HOUR_HEIGHT,
                      height: Math.max(46, (((composer.endMin ?? 0) - (composer.startMin ?? 0)) / 60) * HOUR_HEIGHT),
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
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void commitComposer();
                        }
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          closeComposer();
                        }
                      }}
                    />
                    <span className="cal-composer__hint">
                      {formatMinutes(composer.startMin ?? 0)} – {formatMinutes(composer.endMin ?? 0)} · 回车添加 · Esc 取消
                    </span>
                  </div>
                ) : null}
                {draftGhost?.date === day.dateStr ? (
                  <div
                    className="cal-ghost is-draft"
                    style={{
                      top: ((draftGhost.start - (startHour * 60)) / 60) * HOUR_HEIGHT,
                      height: Math.max(18, ((draftGhost.end - draftGhost.start) / 60) * HOUR_HEIGHT),
                    }}
                  >
                    <span className="cal-ghost__title">新建日程</span>
                    <span className="cal-ghost__time">{formatMinutes(draftGhost.start)} – {formatMinutes(draftGhost.end)}</span>
                  </div>
                ) : null}
                {dropGhost?.date === day.dateStr ? (
                  <div
                    className="cal-ghost is-drop"
                    style={{
                      top: ((dropGhost.start - (startHour * 60)) / 60) * HOUR_HEIGHT,
                      height: Math.max(18, ((dropGhost.end - dropGhost.start) / 60) * HOUR_HEIGHT),
                    }}
                  >
                    <span className="cal-ghost__title">{dropGhost.title}</span>
                    <span className="cal-ghost__time">{formatMinutes(dropGhost.start)} – {formatMinutes(dropGhost.end)}</span>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default WeekView;
export type { CalendarLayerKey, CalendarSelection };
